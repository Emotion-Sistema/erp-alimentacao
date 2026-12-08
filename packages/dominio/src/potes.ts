/**
 * Potes de sorvete da 60 Sabores (E21 parte 2; RC-11, aba "Potes de sorvete"; migração 0061; decisão 0045).
 *
 * SEPARADO do estoque de ingredientes (estoque.ts): o sorvete fica fora do RC-01 (a venda e o peso são do sistema da
 * franquia) e não tem baixa por venda. O consumo da sorveteria é a TROCA de pote: "abri um pote novo de morango".
 * Nada aqui escreve no sistema da franquia.
 *
 * - Todo lançamento é um movimento imutável com autor, horário e CHAVE obrigatória (toque duplo ou reenvio devolve o
 *   mesmo movimento; a mesma chave com outro conteúdo é recusada).
 * - Concorrência: cada lançamento trava as linhas dos sabores (FOR UPDATE, em ordem de id). A troca e o "acabou"
 *   dizem qual pote a tela via em uso (`poteEmUsoId`): se outra pessoa trocou antes, a segunda é recusada; assim duas
 *   trocas ao mesmo tempo nunca abrem dois potes. O banco também só aceita um pote em uso por sabor.
 * - A troca abre o pote guardado que vence primeiro (hipótese, decisão 0045); nunca um vencido.
 * - Linhas de reposição e avisos com a mesma lógica do RC-09 (decisão 0029): um aviso por cruzamento, só quando piora;
 *   recuperar rearma. A avaliação roda na mesma transação do movimento, com o sabor travado.
 * - Permissão: operar a aba = `estoque.salao` (o supervisor cuida dos potes, RC-11; e a gerência); a lista do pedido
 *   à franquia = `compras.gerenciar` (sócio gerente e gerente; hipóteses na decisão 0045). Conferida aqui, no servidor.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { criarAviso, type Prioridade } from "./avisos";
import { ErroDeRegra } from "./erros";
import { quemCuidaDaArea } from "./estoque-reposicao-estado";
import { pode, type Cargo } from "./permissoes";
import {
  DIAS_DO_RECEBIMENTO_ATRASADO,
  DIAS_MAXIMOS_DA_VALIDADE,
  somarDiasAoDia,
  DIAS_PERTO_DO_VENCIMENTO_DO_POTE,
  gravidadeDoSabor,
  MOTIVOS_DE_PERDA_DO_POTE,
  NOME_DA_SOBRA,
  NOME_DO_MOTIVO_DO_POTE,
  POTES_POR_LANCAMENTO,
  potesParaRepor,
  quartosEmPotes,
  SABORES_POR_LANCAMENTO,
  situacaoDoSabor,
  type HistoricoDeConsumo,
  type ItemDoPedidoAFranquia,
  type MotivoDePerdaDoPote,
  type MovimentoDoSabor,
  type PainelDosPotes,
  type PedidoAFranquia,
  type PeriodoDoHistorico,
  type PoteNoPainel,
  type SaborNoPainel,
  type SituacaoDoSabor,
  type TipoDeMovimentoDoPote,
} from "./potes-comum";
import { exigir, type Ator } from "./sessao";

type Trx = Banco;
const MAIOR_ID = 2_147_483_647;
const ALVO = { tipo: "estoque_area", id: "sorvete" } as const;

/** Tipos dos avisos dos potes na central (cada um com a tela de destino em central-de-alertas-comum.ts). */
export const TIPOS_DE_AVISO_DOS_POTES = {
  repor: "sorvete.repor",
  emergencia: "sorvete.emergencia",
  semGuardado: "sorvete.sem_guardado",
  semReposicao: "sorvete.sem_reposicao",
  vencimento: "sorvete.vencimento",
} as const;

/**
 * Quem compra (pedido à franquia): sócio gerente e gerente, como no estoque (decisão 0029, item 4). Os avisos de linha
 * vão também a quem cuida dos potes (RC-11, critério de aceite: "cruzar a linha gera aviso ao supervisor").
 */
const COMPRAS: readonly Cargo[] = ["gerente_geral", "gerente"];
/** Quem cuida dos potes sem ser da gestão de compras: o supervisor (RC-09 seção 4; RC-11). */
const quemCuida = (): Cargo[] => quemCuidaDaArea("sorvete");

export type LancamentoDoPote = {
  movimentoId: string;
  repetido: boolean;
  /** Troca: o pote que foi aberto (validade e lote, para a tela dizer "abra o de validade X"). */
  aberto?: { poteId: string; lote: string | null; validade: string } | null;
};

// ---------------------------------------------------------------- validação

function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const p = esquema.safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", p.error.issues.map((i) => i.message).join(" "));
  return p.data;
}

const idDe = (msg: string) => z.number({ error: msg }).int(msg).positive(msg).max(MAIOR_ID, msg);
const poteId = z
  .union([z.string(), z.number()], { error: "Pote não encontrado." })
  .transform((v, ctx) => {
    const t = String(v);
    if (!/^[1-9]\d{0,17}$/.test(t)) {
      ctx.addIssue({ code: "custom", message: "Pote não encontrado." });
      return z.NEVER;
    }
    return t;
  });
const saborId = idDe("Sabor não encontrado.");
const chave = z
  .string({ error: "Chave do lançamento em formato inválido." })
  .min(8, "Chave do lançamento em formato inválido.")
  .max(200, "Chave do lançamento em formato inválido.")
  .refine((v) => !/\p{Cc}/u.test(v), "Chave do lançamento em formato inválido.");
const textoLivre = (rotulo: string, max: number) =>
  z
    .string({ error: `${rotulo} em formato inválido.` })
    .trim()
    .max(max, `${rotulo} com no máximo ${max} letras.`)
    .refine((v) => !/[^\P{Cc}\n\r\t]/u.test(v), `${rotulo} com caractere inválido.`)
    .transform((v) => (v === "" ? null : v));
const textoCurto = (rotulo: string, max: number) =>
  z
    .string({ error: `${rotulo} em formato inválido.` })
    .trim()
    .max(max, `${rotulo} com no máximo ${max} letras.`)
    .refine((v) => !/\p{Cc}/u.test(v), `${rotulo} com caractere inválido.`)
    .transform((v) => (v === "" ? null : v));
const data = z.iso.date({ error: "Data em formato inválido (use AAAA-MM-DD)." });
const sobra = z.number({ error: "Sobra inválida." }).int("Sobra inválida.").min(0, "Sobra inválida.").max(3, "Sobra inválida.");
const linha = z.number({ error: "Linha: um número inteiro de potes, de 0 a 999." }).int("Linha: um número inteiro de potes, de 0 a 999.").min(0, "Linha: um número inteiro de potes, de 0 a 999.").max(999, "Linha: um número inteiro de potes, de 0 a 999.");

/** Assinatura do conteúdo (sem o autor e sem a chave): o reenvio de outro aparelho é o mesmo lançamento. */
const assinar = (tipo: string, dados: Record<string, unknown>) => createHash("sha256").update(JSON.stringify([tipo, { ...dados, chave: undefined }])).digest("hex");

/** Trava a chave; se já foi gravada, devolve o movimento (mesmo conteúdo) ou recusa (conteúdo diferente). */
async function jaLancado(trx: Trx, ch: string, assinatura: string): Promise<LancamentoDoPote | null> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${"sorvete:" + ch}))`.execute(trx);
  const m = await trx.selectFrom("sorvete_movimento").select(["id", "assinatura"]).where("chave", "=", ch).executeTakeFirst();
  if (!m) return null;
  if (m.assinatura !== assinatura) throw new ErroDeRegra("conflito", "Este lançamento já foi gravado com outros dados. Abra a tela de novo.");
  return { movimentoId: String(m.id), repetido: true, aberto: await poteAbertoPor(trx, String(m.id)) };
}

async function poteAbertoPor(trx: Trx, movimentoId: string): Promise<LancamentoDoPote["aberto"]> {
  const r = await sql<{ id: string; lote: string | null; validade: string }>`
    SELECT p.id::text AS id, p.lote, to_char(p.validade, 'YYYY-MM-DD') AS validade
    FROM sorvete_movimento_pote mp JOIN sorvete_pote p ON p.id = mp.pote_id
    WHERE mp.movimento_id = ${movimentoId}::bigint AND mp.para = 'em_uso'`.execute(trx);
  const p = r.rows[0];
  return p ? { poteId: p.id, lote: p.lote, validade: p.validade } : null;
}

/** Cuida dos potes (supervisor e gerência). A recusa fica na auditoria. */
const exigirPotes = (db: Banco, ator: Ator | null) => exigir(db, ator, "estoque.salao", ALVO);

type SaborTravado = { id: number; nome: string; ativo: boolean; saudavel: number | null; emergencia: number | null };

/** Trava as linhas dos sabores em ordem de id (sem impasse) e devolve os dados. Sabor que não existe: recusa. */
async function travarSabores(trx: Trx, ids: readonly number[]): Promise<Map<number, SaborTravado>> {
  const unicos = [...new Set(ids)].sort((a, b) => a - b);
  const r = await sql<SaborTravado>`
    SELECT id, nome, ativo, saudavel, emergencia FROM sorvete_sabor WHERE id = ANY(${unicos}::int[]) ORDER BY id FOR UPDATE`.execute(trx);
  const mapa = new Map(r.rows.map((s) => [s.id, s]));
  for (const id of unicos) if (!mapa.has(id)) throw new ErroDeRegra("nao_encontrado", "Sabor não encontrado.");
  return mapa;
}

async function hojeNaLoja(trx: Trx): Promise<string> {
  const r = await sql<{ dia: string }>`SELECT to_char(hoje_na_loja(), 'YYYY-MM-DD') AS dia`.execute(trx);
  return r.rows[0]!.dia;
}

async function novoMovimento(
  trx: Trx,
  m: { tipo: TipoDeMovimentoDoPote; saborId: number | null; autorId: number; chave: string; assinatura: string; recebidoEm?: string | null; motivo?: MotivoDePerdaDoPote | null; observacao?: string | null },
): Promise<string> {
  const r = await trx
    .insertInto("sorvete_movimento")
    .values({
      tipo: m.tipo,
      sabor_id: m.saborId,
      autor_id: m.autorId,
      chave: m.chave,
      assinatura: m.assinatura,
      recebido_em: m.recebidoEm ?? null,
      motivo: m.motivo ?? null,
      observacao: m.observacao ?? null,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return String(r.id);
}

/** Muda o pote de lugar e grava a linha do movimento. */
async function mover(trx: Trx, movimentoId: string, pote: string, de: "guardado" | "em_uso", para: "em_uso" | "consumido" | "perdido" | "baixado", sobraQuartos: number | null = null) {
  const r = await sql`UPDATE sorvete_pote SET local = ${para}, atualizado_em = clock_timestamp() WHERE id = ${pote}::bigint AND local = ${de}`.execute(trx);
  if (Number(r.numAffectedRows ?? 0) !== 1) throw new ErroDeRegra("conflito", "O pote mudou de lugar agora há pouco. Abra a tela de novo.");
  await trx.insertInto("sorvete_movimento_pote").values({ movimento_id: movimentoId, pote_id: pote, de, para, sobra_quartos: sobraQuartos }).execute();
}

async function novoPote(trx: Trx, movimentoId: string, p: { saborId: number; lote: string | null; validade: string; recebidoEm: string }): Promise<string> {
  const r = await trx
    .insertInto("sorvete_pote")
    .values({ sabor_id: p.saborId, lote: p.lote, validade: p.validade, recebido_em: p.recebidoEm, movimento_id: movimentoId, local: "guardado" })
    .returning("id")
    .executeTakeFirstOrThrow();
  const id = String(r.id);
  await trx.insertInto("sorvete_movimento_pote").values({ movimento_id: movimentoId, pote_id: id, de: null, para: "guardado", sobra_quartos: null }).execute();
  return id;
}

type PoteGuardado = { id: string; lote: string | null; validade: string; vencido: boolean };

/** Potes guardados do sabor, o que vence primeiro antes (empate: o mais antigo). */
async function guardados(trx: Trx, sabor: number, hoje: string): Promise<PoteGuardado[]> {
  const r = await sql<PoteGuardado>`
    SELECT id::text AS id, lote, to_char(validade, 'YYYY-MM-DD') AS validade, coalesce(validade < ${hoje}::date, false) AS vencido
    FROM sorvete_pote WHERE sabor_id = ${sabor} AND local = 'guardado'
    ORDER BY validade, id`.execute(trx);
  return r.rows;
}

async function emUsoDo(trx: Trx, sabor: number): Promise<{ id: string } | null> {
  const r = await sql<{ id: string }>`SELECT id::text AS id FROM sorvete_pote WHERE sabor_id = ${sabor} AND local = 'em_uso'`.execute(trx);
  return r.rows[0] ?? null;
}

// ---------------------------------------------------------------- estado e avisos (mesma lógica da decisão 0029)

/**
 * Avalia a situação de reposição de cada sabor (quem chama já travou os sabores) e manda os avisos de quem cruzou
 * uma linha para pior. Começo calado: a primeira avaliação, sem movimento, de um sabor que nunca teve pote (cadastro
 * novo com linha) só registra o estado. Sabor inativo não é avaliado (o estado fica como estava).
 */
async function avaliarSabores(trx: Trx, ids: readonly number[], movimentoId: string | null, dia: string | null = null): Promise<void> {
  if (ids.length === 0) return;
  let unidadeId: number | null | undefined;
  const unidade = async () => {
    if (unidadeId === undefined) unidadeId = (await trx.selectFrom("unidade").select("id").orderBy("id").limit(1).executeTakeFirst())?.id ?? null;
    return unidadeId;
  };
  for (const id of [...new Set(ids)].sort((a, b) => a - b)) {
    const r = await sql<{
      nome: string;
      ativo: boolean;
      saudavel: number | null;
      emergencia: number | null;
      situacao: SituacaoDoSabor | null;
      sem_reposicao: boolean | null;
      guardado: number;
      em_uso: number;
      ja_teve: boolean;
      dia: string;
    }>`
      SELECT s.nome, s.ativo, s.saudavel, s.emergencia, st.situacao, st.sem_reposicao,
        (SELECT count(*) FROM sorvete_pote p WHERE p.sabor_id = s.id AND p.local = 'guardado' AND coalesce(p.validade >= d.dia, true))::int AS guardado,
        (SELECT count(*) FROM sorvete_pote p WHERE p.sabor_id = s.id AND p.local = 'em_uso')::int AS em_uso,
        EXISTS (SELECT 1 FROM sorvete_pote p WHERE p.sabor_id = s.id) AS ja_teve,
        to_char(d.dia, 'YYYY-MM-DD') AS dia
      FROM sorvete_sabor s CROSS JOIN (SELECT coalesce(${dia}::date, hoje_na_loja()) AS dia) d
      LEFT JOIN sorvete_estado st ON st.sabor_id = s.id
      WHERE s.id = ${id}`.execute(trx);
    const a = r.rows[0];
    if (!a || !a.ativo) continue;
    const situacao = situacaoDoSabor(a.guardado, a);
    const semReposicao = a.em_uso > 0 && a.guardado === 0;
    const antes = { situacao: a.situacao ?? "saudavel", semReposicao: a.sem_reposicao ?? false };
    const silencioso = a.situacao === null && movimentoId === null && !a.ja_teve;
    const pedir = potesParaRepor(a.guardado, a.saudavel);
    const dados = {
      saborId: id,
      area: "sorvete",
      estado: situacao,
      guardado: a.guardado,
      emUso: a.em_uso,
      saudavel: a.saudavel,
      emergencia: a.emergencia,
      paraRepor: pedir,
      movimentoId,
    };
    const avisar = async (tipo: string, prioridade: Prioridade, paraCargos: readonly Cargo[], texto: string, acao: string) => {
      if (silencioso) return null;
      const u = await unidade();
      if (u === null) return null;
      return criarAviso(trx, { unidadeId: u, paraCargos: [...new Set(paraCargos)], tipo, prioridade, texto, dados: { ...dados, acao } });
    };
    const evento = async (tipo: "situacao" | "sem_reposicao", de: string, para: string, avisoId: string | null) => {
      if (silencioso) return;
      await trx.insertInto("sorvete_estado_evento").values({ sabor_id: id, tipo, de, para, guardado: a.guardado, em_uso: a.em_uso, movimento_id: movimentoId, aviso_id: avisoId }).execute();
    };
    const potes = (n: number) => (n === 1 ? "1 pote guardado" : `${n} potes guardados`);
    let avisouSemReposicao = false;

    if (situacao !== antes.situacao) {
      let avisoId: string | null = null;
      // Só avisa quando piora (cruzou uma linha para baixo). Recuperar não avisa: rearma.
      if (gravidadeDoSabor(situacao) > gravidadeDoSabor(antes.situacao)) {
        if (situacao === "repor")
          avisoId = await avisar(
            TIPOS_DE_AVISO_DOS_POTES.repor,
            "normal",
            [...COMPRAS, ...quemCuida()],
            `Sorvete "${a.nome}" entrou em reposição: ${potes(a.guardado)}, linha saudável ${a.saudavel}. Entra no pedido à franquia.`,
            "pedido_a_franquia",
          );
        else if (situacao === "emergencia")
          avisoId = await avisar(
            TIPOS_DE_AVISO_DOS_POTES.emergencia,
            "urgente",
            [...COMPRAS, ...quemCuida()],
            `Emergência: sorvete "${a.nome}" abaixo da linha de emergência: ${potes(a.guardado)}, linha ${a.emergencia}. Peça à franquia agora.`,
            "pedido_a_franquia",
          );
        else if (semReposicao) {
          avisouSemReposicao = true;
          avisoId = await avisar(
            TIPOS_DE_AVISO_DOS_POTES.semReposicao,
            "urgente",
            [...COMPRAS, ...quemCuida()],
            `Sorvete "${a.nome}" em exposição sem reposição: não há pote guardado. Quando o pote aberto acabar, o sabor sai do buffet. Peça à franquia.`,
            "pedido_a_franquia",
          );
        } else
          avisoId = await avisar(
            TIPOS_DE_AVISO_DOS_POTES.semGuardado,
            "urgente",
            [...COMPRAS, ...quemCuida()],
            `Sorvete "${a.nome}" sem pote guardado. Peça à franquia ou registre o recebimento.`,
            "pedido_a_franquia",
          );
      }
      await evento("situacao", antes.situacao, situacao, avisoId);
    }

    if (semReposicao !== antes.semReposicao) {
      let avisoId: string | null = null;
      // Começou a ficar sem reposição sem mudar a situação (já estava sem guardado): avisa uma vez.
      if (semReposicao && !avisouSemReposicao)
        avisoId = await avisar(
          TIPOS_DE_AVISO_DOS_POTES.semReposicao,
          "urgente",
          [...COMPRAS, ...quemCuida()],
          `Sorvete "${a.nome}" em exposição sem reposição: não há pote guardado. Quando o pote aberto acabar, o sabor sai do buffet. Peça à franquia.`,
          "pedido_a_franquia",
        );
      await evento("sem_reposicao", antes.semReposicao ? "sim" : "nao", semReposicao ? "sim" : "nao", avisoId);
    }

    await sql`
      INSERT INTO sorvete_estado (sabor_id, situacao, sem_reposicao, guardado, em_uso, dia, movimento_id, atualizado_em)
      VALUES (${id}, ${situacao}, ${semReposicao}, ${a.guardado}, ${a.em_uso}, ${a.dia}::date, ${movimentoId}::bigint, clock_timestamp())
      ON CONFLICT (sabor_id) DO UPDATE SET situacao = EXCLUDED.situacao, sem_reposicao = EXCLUDED.sem_reposicao, guardado = EXCLUDED.guardado,
        em_uso = EXCLUDED.em_uso, dia = EXCLUDED.dia, movimento_id = coalesce(EXCLUDED.movimento_id, sorvete_estado.movimento_id),
        atualizado_em = EXCLUDED.atualizado_em`.execute(trx);
  }
}

// ---------------------------------------------------------------- sabores

const esquemaSabor = z.object(
  {
    id: saborId.optional(),
    nome: z
      .string({ error: "Escreva o nome do sabor." })
      .trim()
      .min(1, "Escreva o nome do sabor.")
      .max(60, "Nome do sabor com no máximo 60 letras.")
      .refine((v) => !/\p{Cc}/u.test(v), "Nome do sabor com caractere inválido.")
      .optional(),
    ativo: z.boolean({ error: "Ativo: sim ou não." }).optional(),
    saudavel: linha.nullable().optional(),
    emergencia: linha.nullable().optional(),
  },
  { error: "Sabor em formato inválido." },
);

/**
 * Cria ou muda um sabor (nome, ativo, linhas de reposição). Cadastro simples, só para o controle (RC-11): não mexe
 * no sistema da franquia. Inativar só sem pote guardado nem em uso. Mudar a linha reavalia o sabor (avisa se piorou).
 */
export async function salvarSabor(db: Banco, ator: Ator | null, dados: unknown): Promise<{ saborId: number }> {
  const a = await exigirPotes(db, ator);
  const d = validar(esquemaSabor, dados);
  if (d.id === undefined && !d.nome) throw new ErroDeRegra("dados_invalidos", "Escreva o nome do sabor.");
  return db.transaction().execute(async (trx) => {
    let id: number;
    let atual: SaborTravado | null = null;
    if (d.id !== undefined) atual = (await travarSabores(trx, [d.id])).get(d.id)!;
    const nome = d.nome ?? atual?.nome ?? "";
    const saudavel = d.saudavel !== undefined ? d.saudavel : (atual?.saudavel ?? null);
    const emergencia = d.emergencia !== undefined ? d.emergencia : (atual?.emergencia ?? null);
    const ativo = d.ativo ?? atual?.ativo ?? true;
    if (saudavel !== null && emergencia !== null && emergencia > saudavel) throw new ErroDeRegra("dados_invalidos", "A linha de emergência não pode ser maior que a saudável.");
    const repetido = await sql<{ id: number }>`SELECT id FROM sorvete_sabor WHERE lower(btrim(nome)) = lower(btrim(${nome})) AND id <> ${atual?.id ?? 0}`.execute(trx);
    if (repetido.rows.length > 0) throw new ErroDeRegra("conflito", `Já existe o sabor "${nome}".`);
    if (atual && atual.ativo && !ativo) {
      const tem = await sql<{ n: number }>`SELECT count(*)::int AS n FROM sorvete_pote WHERE sabor_id = ${atual.id} AND local IN ('guardado', 'em_uso')`.execute(trx);
      if (tem.rows[0]!.n > 0) throw new ErroDeRegra("conflito", `"${atual.nome}" ainda tem pote guardado ou em uso. Registre o fim, a perda ou a contagem antes de inativar.`);
    }
    try {
      if (atual) {
        await trx.updateTable("sorvete_sabor").set({ nome, ativo, saudavel, emergencia, alterado_por: a.usuarioId, alterado_em: sql`clock_timestamp()` }).where("id", "=", atual.id).execute();
        id = atual.id;
      } else {
        const r = await trx.insertInto("sorvete_sabor").values({ nome, ativo, saudavel, emergencia, alterado_por: a.usuarioId }).returning("id").executeTakeFirstOrThrow();
        id = r.id;
      }
    } catch (e) {
      // Duas pessoas criando o mesmo nome ao mesmo tempo: a segunda esbarra no índice único.
      if ((e as { code?: string }).code === "23505") throw new ErroDeRegra("conflito", `Já existe o sabor "${nome}".`);
      throw e;
    }
    await avaliarSabores(trx, [id], null);
    return { saborId: id };
  });
}

// ---------------------------------------------------------------- recebimento

const esquemaRecebimento = z.object(
  {
    chave,
    recebidoEm: data.optional(),
    itens: z
      .array(
        z.object(
          {
            saborId,
            quantidade: z.number({ error: "Quantidade: de 1 a 50 potes." }).int("Quantidade: de 1 a 50 potes.").min(1, "Quantidade: de 1 a 50 potes.").max(POTES_POR_LANCAMENTO, "Quantidade: de 1 a 50 potes."),
            lote: textoCurto("Lote", 40).optional(),
            validade: data,
          },
          { error: "Sabor do recebimento em formato inválido." },
        ),
        { error: "Escolha pelo menos um sabor." },
      )
      .min(1, "Escolha pelo menos um sabor.")
      .max(SABORES_POR_LANCAMENTO, `No máximo ${SABORES_POR_LANCAMENTO} linhas por recebimento.`),
  },
  { error: "Recebimento em formato inválido." },
);

/** Potes recebidos por sabor, com data, lote e validade (RC-11). Entram no guardado. */
export async function receberPotes(db: Banco, ator: Ator | null, dados: unknown): Promise<LancamentoDoPote> {
  const a = await exigirPotes(db, ator);
  const d = validar(esquemaRecebimento, dados);
  return db.transaction().execute(async (trx) => {
    const assinatura = assinar("recebimento", d);
    const ja = await jaLancado(trx, d.chave, assinatura);
    if (ja) return ja;
    const sabores = await travarSabores(trx, d.itens.map((i) => i.saborId));
    const hoje = await hojeNaLoja(trx);
    const recebidoEm = d.recebidoEm ?? hoje;
    if (recebidoEm > hoje) throw new ErroDeRegra("dados_invalidos", "A data do recebimento não pode ser depois de hoje.");
    // Hipótese (decisão 0045, H5): até 7 dias para trás (o recebimento esquecido no fim de semana); mais antigo é engano.
    const limite = somarDiasAoDia(hoje, -DIAS_DO_RECEBIMENTO_ATRASADO);
    if (recebidoEm < limite) throw new ErroDeRegra("dados_invalidos", `A data do recebimento pode ser de até ${DIAS_DO_RECEBIMENTO_ATRASADO} dias atrás. Confira a data.`);
    for (const i of d.itens) {
      const s = sabores.get(i.saborId)!;
      if (!s.ativo) throw new ErroDeRegra("conflito", `"${s.nome}" está inativo. Reative o sabor antes de receber.`);
      if (i.validade < hoje) throw new ErroDeRegra("dados_invalidos", `A validade de "${s.nome}" (${i.validade.split("-").reverse().join("/")}) já passou. Pote vencido não entra.`);
      if (i.validade > somarDiasAoDia(hoje, DIAS_MAXIMOS_DA_VALIDADE))
        throw new ErroDeRegra("dados_invalidos", `A validade de "${s.nome}" (${i.validade.split("-").reverse().join("/")}) passa de 2 anos. Confira a data.`);
    }
    const total = d.itens.reduce((n, i) => n + i.quantidade, 0);
    if (total > POTES_POR_LANCAMENTO * 10) throw new ErroDeRegra("dados_invalidos", "Potes demais num recebimento: divida em partes.");
    const mov = await novoMovimento(trx, { tipo: "recebimento", saborId: null, autorId: a.usuarioId, chave: d.chave, assinatura, recebidoEm });
    for (const i of d.itens) for (let k = 0; k < i.quantidade; k++) await novoPote(trx, mov, { saborId: i.saborId, lote: i.lote ?? null, validade: i.validade, recebidoEm });
    await avaliarSabores(trx, [...sabores.keys()], mov);
    return { movimentoId: mov, repetido: false };
  });
}

// ---------------------------------------------------------------- troca e "acabou"

const esquemaTroca = z.object(
  {
    chave,
    saborId,
    // O pote que a tela via em uso (nulo = nenhum). Se mudou, outra pessoa trocou antes: recusa.
    poteEmUsoId: poteId.nullable(),
    sobraQuartos: sobra.optional(),
  },
  { error: "Troca em formato inválido." },
);

async function conferirEmUso(trx: Trx, s: SaborTravado, esperado: string | null): Promise<{ id: string } | null> {
  const atual = await emUsoDo(trx, s.id);
  if ((atual?.id ?? null) !== esperado) {
    const quem = await sql<{ nome: string; hora: string }>`
      SELECT u.nome, to_char(m.em AT TIME ZONE coalesce((SELECT fuso_horario FROM unidade ORDER BY id LIMIT 1), 'America/Sao_Paulo'), 'HH24:MI') AS hora
      FROM sorvete_movimento m JOIN usuario u ON u.id = m.autor_id
      WHERE m.sabor_id = ${s.id} AND m.tipo IN ('abertura', 'troca', 'fim', 'perda') ORDER BY m.id DESC LIMIT 1`.execute(trx);
    const q = quem.rows[0];
    const por = q ? ` (${q.nome}, às ${q.hora})` : "";
    throw new ErroDeRegra("conflito", `O pote de "${s.nome}" já foi trocado agora há pouco${por}. Confira o buffet antes de trocar de novo.`);
  }
  return atual;
}

/**
 * Troca de pote em um toque (RC-11): "abri um pote novo de morango". O pote em uso vira consumido (com a sobra
 * registrada, em quartos) e o guardado que vence primeiro vai para o em uso. Sem pote em uso, só abre. Sem guardado
 * (ou só vencido), recusa com a mensagem do que fazer.
 */
export async function trocarPote(db: Banco, ator: Ator | null, dados: unknown): Promise<LancamentoDoPote> {
  const a = await exigirPotes(db, ator);
  const d = validar(esquemaTroca, dados);
  return db.transaction().execute(async (trx) => {
    const assinatura = assinar("troca", d);
    const ja = await jaLancado(trx, d.chave, assinatura);
    if (ja) return ja;
    const s = (await travarSabores(trx, [d.saborId])).get(d.saborId)!;
    if (!s.ativo) throw new ErroDeRegra("conflito", `"${s.nome}" está inativo.`);
    const atual = await conferirEmUso(trx, s, d.poteEmUsoId);
    if (atual === null && d.sobraQuartos !== undefined && d.sobraQuartos > 0) throw new ErroDeRegra("dados_invalidos", "Sem pote em uso, não há sobra para registrar.");
    const hoje = await hojeNaLoja(trx);
    const lista = await guardados(trx, s.id, hoje);
    const proximo = lista.find((p) => !p.vencido);
    if (!proximo) {
      if (lista.length > 0) throw new ErroDeRegra("conflito", `Os potes guardados de "${s.nome}" estão vencidos. Registre a perda deles e receba potes novos.`);
      throw new ErroDeRegra(
        "conflito",
        atual
          ? `Não há pote guardado de "${s.nome}" para abrir. Registre o recebimento ou, se o pote do buffet acabou, toque em "Acabou".`
          : `Não há pote guardado de "${s.nome}" para abrir. Registre o recebimento primeiro.`,
      );
    }
    const mov = await novoMovimento(trx, { tipo: atual ? "troca" : "abertura", saborId: s.id, autorId: a.usuarioId, chave: d.chave, assinatura });
    if (atual) await mover(trx, mov, atual.id, "em_uso", "consumido", d.sobraQuartos ?? 0);
    await mover(trx, mov, proximo.id, "guardado", "em_uso");
    await avaliarSabores(trx, [s.id], mov);
    return { movimentoId: mov, repetido: false, aberto: { poteId: proximo.id, lote: proximo.lote, validade: proximo.validade } };
  });
}

const esquemaFim = z.object(
  { chave, saborId, poteEmUsoId: poteId, sobraQuartos: sobra.optional() },
  { error: "Pote em formato inválido." },
);

/** O pote do buffet acabou e não vai outro no lugar (o sabor sai do buffet). Vira consumido, com a sobra. */
export async function poteAcabou(db: Banco, ator: Ator | null, dados: unknown): Promise<LancamentoDoPote> {
  const a = await exigirPotes(db, ator);
  const d = validar(esquemaFim, dados);
  return db.transaction().execute(async (trx) => {
    const assinatura = assinar("fim", d);
    const ja = await jaLancado(trx, d.chave, assinatura);
    if (ja) return ja;
    const s = (await travarSabores(trx, [d.saborId])).get(d.saborId)!;
    const atual = (await conferirEmUso(trx, s, d.poteEmUsoId))!;
    const mov = await novoMovimento(trx, { tipo: "fim", saborId: s.id, autorId: a.usuarioId, chave: d.chave, assinatura });
    await mover(trx, mov, atual.id, "em_uso", "consumido", d.sobraQuartos ?? 0);
    await avaliarSabores(trx, [s.id], mov);
    return { movimentoId: mov, repetido: false };
  });
}

// ---------------------------------------------------------------- perda

const esquemaPerda = z
  .object(
    {
      chave,
      saborId,
      lugar: z.enum(["guardado", "em_uso"], { error: "De onde: guardado ou em uso." }),
      // Guardado: quantos (o que vence primeiro sai antes) OU um pote escolhido. Em uso: o pote que a tela via.
      quantidade: z.number({ error: "Quantidade: de 1 a 50 potes." }).int("Quantidade: de 1 a 50 potes.").min(1, "Quantidade: de 1 a 50 potes.").max(POTES_POR_LANCAMENTO, "Quantidade: de 1 a 50 potes.").optional(),
      poteId: poteId.optional(),
      motivo: z.enum(MOTIVOS_DE_PERDA_DO_POTE, { error: "Escolha o motivo da perda." }),
      observacao: textoLivre("Observação", 500).optional(),
    },
    { error: "Perda em formato inválido." },
  )
  .refine((p) => p.motivo !== "outro" || !!p.observacao, "Escreva o motivo na observação.")
  .refine((p) => (p.lugar === "em_uso" ? p.poteId !== undefined && p.quantidade === undefined : (p.poteId === undefined) !== (p.quantidade === undefined)), "Diga quantos potes (ou qual pote) foram perdidos.");

/** Perda (validade, derretimento, contaminação...), com motivo. Do guardado sai primeiro o que vence antes. */
export async function perderPotes(db: Banco, ator: Ator | null, dados: unknown): Promise<LancamentoDoPote> {
  const a = await exigirPotes(db, ator);
  const d = validar(esquemaPerda, dados);
  return db.transaction().execute(async (trx) => {
    const assinatura = assinar("perda", d);
    const ja = await jaLancado(trx, d.chave, assinatura);
    if (ja) return ja;
    const s = (await travarSabores(trx, [d.saborId])).get(d.saborId)!;
    let potes: string[];
    let de: "guardado" | "em_uso";
    if (d.lugar === "em_uso") {
      await conferirEmUso(trx, s, d.poteId!);
      potes = [d.poteId!];
      de = "em_uso";
    } else {
      const lista = await guardados(trx, s.id, await hojeNaLoja(trx));
      if (d.poteId !== undefined) {
        if (!lista.some((p) => p.id === d.poteId)) throw new ErroDeRegra("conflito", `Este pote de "${s.nome}" não está mais guardado. Abra a tela de novo.`);
        potes = [d.poteId];
      } else {
        if (lista.length < d.quantidade!) throw new ErroDeRegra("conflito", `Há só ${lista.length} ${lista.length === 1 ? "pote guardado" : "potes guardados"} de "${s.nome}".`);
        potes = lista.slice(0, d.quantidade!).map((p) => p.id);
      }
      de = "guardado";
    }
    const mov = await novoMovimento(trx, { tipo: "perda", saborId: s.id, autorId: a.usuarioId, chave: d.chave, assinatura, motivo: d.motivo, observacao: d.observacao ?? null });
    for (const p of potes) await mover(trx, mov, p, de, "perdido");
    await avaliarSabores(trx, [s.id], mov);
    return { movimentoId: mov, repetido: false };
  });
}

// ---------------------------------------------------------------- contagem

const versao = z
  .string({ error: "Abra a contagem de novo (falta a versão do sabor)." })
  .regex(/^\d{1,18}$/, "Abra a contagem de novo (falta a versão do sabor).");

const esquemaContagem = z
  .object(
    {
      chave,
      itens: z
        .array(
          z.object(
            {
              saborId,
              // O que a pessoa viu ao começar a contar (`versao` do painel): se o sabor mudou depois, recusa.
              versao,
              contado: z.number({ error: "Contado: um número inteiro de potes, de 0 a 999." }).int("Contado: um número inteiro de potes, de 0 a 999.").min(0, "Contado: um número inteiro de potes, de 0 a 999.").max(999, "Contado: um número inteiro de potes, de 0 a 999."),
              justificativa: textoLivre("Justificativa", 500).optional(),
              // Pote a mais achado no freezer: a validade escrita nele (a mais próxima, se forem vários).
              validadeDaSobra: data.optional(),
            },
            { error: "Sabor da contagem em formato inválido." },
          ),
          { error: "Conte pelo menos um sabor." },
        )
        .min(1, "Conte pelo menos um sabor.")
        .max(SABORES_POR_LANCAMENTO, `No máximo ${SABORES_POR_LANCAMENTO} sabores por contagem.`),
    },
    { error: "Contagem em formato inválido." },
  )
  .refine((c) => new Set(c.itens.map((i) => i.saborId)).size === c.itens.length, "Cada sabor aparece uma vez só na contagem.");

/**
 * Versão do sabor: o último movimento que mexeu nos potes dele ou o contou. Muda a cada recebimento, troca, fim,
 * perda ou contagem; não muda com a virada do dia (a contagem conta também os vencidos, que continuam no freezer).
 */
const SQL_DA_VERSAO = (saborId: unknown) => sql<string>`greatest(
  coalesce((SELECT max(mp.movimento_id) FROM sorvete_movimento_pote mp JOIN sorvete_pote p ON p.id = mp.pote_id WHERE p.sabor_id = ${saborId}), 0),
  coalesce((SELECT max(cl.movimento_id) FROM sorvete_contagem_linha cl WHERE cl.sabor_id = ${saborId}), 0))::text`;

/**
 * Contagem rápida dos potes GUARDADOS por sabor (RC-11). Como a contagem do estoque (decisão 0027), ela leva a versão
 * de cada sabor que a pessoa viu ao começar: se algo mudou nele depois (uma troca, um recebimento, outra contagem), o
 * servidor recusa e pede para contar de novo; assim uma troca no meio nunca apaga uma falta nem cria uma falsa.
 * Diferença exige justificativa. Faltou: saem os NÃO vencidos, o que vence primeiro antes (quem pegou sem registrar
 * pegou o da frente); vencido só sai por perda. Sobrou: entram potes com a validade informada (`validadeDaSobra`).
 */
export async function contarPotes(db: Banco, ator: Ator | null, dados: unknown): Promise<LancamentoDoPote & { diferencas: { saborId: number; nome: string; esperado: number; contado: number }[] }> {
  const a = await exigirPotes(db, ator);
  const d = validar(esquemaContagem, dados);
  return db.transaction().execute(async (trx) => {
    const assinatura = assinar("contagem", d);
    const ja = await jaLancado(trx, d.chave, assinatura);
    if (ja) {
      const r = await sql<{ sabor_id: number; nome: string; esperado: number; contado: number }>`
        SELECT l.sabor_id, s.nome, l.esperado, l.contado FROM sorvete_contagem_linha l JOIN sorvete_sabor s ON s.id = l.sabor_id
        WHERE l.movimento_id = ${ja.movimentoId}::bigint AND l.esperado <> l.contado ORDER BY s.nome`.execute(trx);
      return { ...ja, diferencas: r.rows.map((x) => ({ saborId: x.sabor_id, nome: x.nome, esperado: x.esperado, contado: x.contado })) };
    }
    const sabores = await travarSabores(trx, d.itens.map((i) => i.saborId));
    const hoje = await hojeNaLoja(trx);
    // Com os sabores travados: quem mexeu neles depois que a pessoa começou a contar?
    const mudaram: string[] = [];
    for (const item of d.itens) {
      const v = await sql<{ versao: string }>`SELECT ${SQL_DA_VERSAO(item.saborId)} AS versao`.execute(trx);
      if (v.rows[0]!.versao !== item.versao) mudaram.push(`"${sabores.get(item.saborId)!.nome}"`);
    }
    if (mudaram.length > 0)
      throw new ErroDeRegra("conflito", `Os potes de ${mudaram.join(", ")} mudaram enquanto você contava (troca, recebimento, perda ou outra contagem). Confira o número do sistema e conte esse sabor de novo.`);
    const planos: { item: (typeof d.itens)[number]; s: SaborTravado; lista: PoteGuardado[] }[] = [];
    const problemas: string[] = [];
    for (const item of d.itens) {
      const s = sabores.get(item.saborId)!;
      const lista = await guardados(trx, s.id, hoje);
      const esperado = lista.length;
      if (!s.ativo && item.contado > 0) throw new ErroDeRegra("conflito", `"${s.nome}" está inativo. Reative o sabor antes de contar potes dele.`);
      if (esperado !== item.contado && !item.justificativa) problemas.push(`Escreva a justificativa de "${s.nome}": o sistema tem ${esperado} e a contagem deu ${item.contado}`);
      if (item.contado > esperado && !item.validadeDaSobra) problemas.push(`Escreva a validade dos potes a mais de "${s.nome}"`);
      // A validade do pote achado pode já ter passado (entra vencido, para a perda); mais de 2 anos à frente é engano.
      if (item.contado > esperado && item.validadeDaSobra && item.validadeDaSobra > somarDiasAoDia(hoje, DIAS_MAXIMOS_DA_VALIDADE))
        problemas.push(`A validade dos potes a mais de "${s.nome}" passa de 2 anos. Confira a data`);
      const vencidos = lista.filter((p) => p.vencido).length;
      if (item.contado < vencidos)
        problemas.push(`"${s.nome}" tem ${vencidos} ${vencidos === 1 ? "pote vencido" : "potes vencidos"} no sistema: registre a perda deles (motivo Venceu) antes de contar`);
      planos.push({ item, s, lista });
    }
    if (problemas.length > 0) throw new ErroDeRegra("dados_invalidos", `${problemas.join(". ")}.`);
    const mov = await novoMovimento(trx, { tipo: "contagem", saborId: null, autorId: a.usuarioId, chave: d.chave, assinatura });
    const diferencas: { saborId: number; nome: string; esperado: number; contado: number }[] = [];
    for (const { item, s, lista } of planos) {
      const esperado = lista.length;
      await trx
        .insertInto("sorvete_contagem_linha")
        .values({ movimento_id: mov, sabor_id: s.id, esperado, contado: item.contado, justificativa: esperado === item.contado ? null : item.justificativa! })
        .execute();
      // Falta: só os não vencidos, o que vence primeiro antes (a lista já vem nessa ordem).
      if (item.contado < esperado) for (const p of lista.filter((x) => !x.vencido).slice(0, esperado - item.contado)) await mover(trx, mov, p.id, "guardado", "baixado");
      if (item.contado > esperado)
        for (let k = 0; k < item.contado - esperado; k++) await novoPote(trx, mov, { saborId: s.id, lote: null, validade: item.validadeDaSobra!, recebidoEm: hoje });
      if (item.contado !== esperado) diferencas.push({ saborId: s.id, nome: s.nome, esperado, contado: item.contado });
    }
    await avaliarSabores(trx, [...sabores.keys()], mov);
    return { movimentoId: mov, repetido: false, diferencas };
  });
}

// ---------------------------------------------------------------- consultas

/** A aba inteira: cada sabor com guardado, em uso, situação, validade e os potes guardados. */
export async function painelDosPotes(db: Banco, ator: Ator | null): Promise<PainelDosPotes> {
  const a = await exigirPotes(db, ator);
  const hoje = (await sql<{ dia: string }>`SELECT to_char(hoje_na_loja(), 'YYYY-MM-DD') AS dia`.execute(db)).rows[0]!.dia;
  const sabores = await sql<{ id: number; nome: string; ativo: boolean; saudavel: number | null; emergencia: number | null; versao: string }>`
    SELECT s.id, s.nome, s.ativo, s.saudavel, s.emergencia, ${SQL_DA_VERSAO(sql.ref("s.id"))} AS versao
    FROM sorvete_sabor s ORDER BY lower(s.nome), s.id`.execute(db);
  const potes = await sql<{
    id: string;
    sabor_id: number;
    lote: string | null;
    validade: string;
    recebido_em: string;
    local: "guardado" | "em_uso";
    vencido: boolean;
    perto: boolean;
    aberto_em: Date | null;
    aberto_por: string | null;
  }>`
    SELECT p.id::text AS id, p.sabor_id, p.lote, to_char(p.validade, 'YYYY-MM-DD') AS validade, to_char(p.recebido_em, 'YYYY-MM-DD') AS recebido_em, p.local,
      coalesce(p.validade < ${hoje}::date, false) AS vencido,
      coalesce(p.validade >= ${hoje}::date AND p.validade <= ${hoje}::date + ${DIAS_PERTO_DO_VENCIMENTO_DO_POTE}::int, false) AS perto,
      ab.em AS aberto_em, ab.nome AS aberto_por
    FROM sorvete_pote p
    LEFT JOIN LATERAL (
      SELECT m.em, u.nome FROM sorvete_movimento_pote mp JOIN sorvete_movimento m ON m.id = mp.movimento_id JOIN usuario u ON u.id = m.autor_id
      WHERE mp.pote_id = p.id AND mp.para = 'em_uso' LIMIT 1) ab ON p.local = 'em_uso'
    WHERE p.local IN ('guardado', 'em_uso')
    ORDER BY p.validade, p.id`.execute(db);
  const porSabor = new Map<number, typeof potes.rows>();
  for (const p of potes.rows) porSabor.set(p.sabor_id, [...(porSabor.get(p.sabor_id) ?? []), p]);
  const pote = (p: (typeof potes.rows)[number]): PoteNoPainel => ({ id: p.id, lote: p.lote, validade: p.validade, recebidoEm: p.recebido_em, vencido: p.vencido, perto: p.perto });
  const lista: SaborNoPainel[] = sabores.rows.map((s) => {
    const dele = porSabor.get(s.id) ?? [];
    const guardadosDele = dele.filter((p) => p.local === "guardado");
    const emUso = dele.find((p) => p.local === "em_uso");
    const guardado = guardadosDele.filter((p) => !p.vencido).length;
    return {
      id: s.id,
      nome: s.nome,
      ativo: s.ativo,
      versao: s.versao,
      saudavel: s.saudavel,
      emergencia: s.emergencia,
      guardado,
      vencidos: guardadosDele.filter((p) => p.vencido).length,
      emUso: emUso ? { ...pote(emUso), abertoEm: emUso.aberto_em!.toISOString(), abertoPor: emUso.aberto_por! } : null,
      potes: guardadosDele.map(pote),
      situacao: situacaoDoSabor(guardado, s),
      semReposicao: !!emUso && guardado === 0,
      pertoDoVencimento: dele.filter((p) => p.perto).length,
    };
  });
  return { hoje, sabores: lista, podePedido: pode(a.cargoAtivo, "compras.gerenciar") };
}

/**
 * Lista de reposição sugerida por sabor, para o gerente geral fazer o pedido à franquia (RC-11). Não grava pedido
 * nenhum (como a Reposição da decisão 0042, parte 6): só mostra e a tela baixa a planilha. Só `compras.gerenciar`.
 */
export async function pedidoAFranquia(db: Banco, ator: Ator | null): Promise<PedidoAFranquia> {
  await exigir(db, ator, "compras.gerenciar", { tipo: "sorvete_pedido" });
  const r = await sql<{ id: number; nome: string; saudavel: number | null; emergencia: number | null; guardado: number; em_uso: boolean; hoje: string }>`
    SELECT s.id, s.nome, s.saudavel, s.emergencia,
      (SELECT count(*) FROM sorvete_pote p WHERE p.sabor_id = s.id AND p.local = 'guardado' AND coalesce(p.validade >= hoje_na_loja(), true))::int AS guardado,
      EXISTS (SELECT 1 FROM sorvete_pote p WHERE p.sabor_id = s.id AND p.local = 'em_uso') AS em_uso,
      to_char(hoje_na_loja(), 'YYYY-MM-DD') AS hoje
    FROM sorvete_sabor s WHERE s.ativo ORDER BY lower(s.nome), s.id`.execute(db);
  const itens: ItemDoPedidoAFranquia[] = r.rows
    .map((s) => {
      const situacao = situacaoDoSabor(s.guardado, s);
      return {
        saborId: s.id,
        nome: s.nome,
        situacao,
        semReposicao: s.em_uso && s.guardado === 0,
        guardado: s.guardado,
        emUso: s.em_uso,
        saudavel: s.saudavel,
        emergencia: s.emergencia,
        pedir: potesParaRepor(s.guardado, s.saudavel),
      };
    })
    .filter((i) => i.situacao !== "saudavel")
    .sort((x, y) => Number(y.semReposicao) - Number(x.semReposicao) || gravidadeDoSabor(y.situacao) - gravidadeDoSabor(x.situacao) || x.nome.localeCompare(y.nome, "pt-BR"));
  const hoje = r.rows[0]?.hoje ?? (await sql<{ dia: string }>`SELECT to_char(hoje_na_loja(), 'YYYY-MM-DD') AS dia`.execute(db)).rows[0]!.dia;
  return { hoje, itens, totalPotes: itens.reduce((n, i) => n + (i.pedir ?? 0), 0), semLinha: itens.filter((i) => i.pedir === null).length };
}

const esquemaHistorico = z.object(
  {
    periodo: z.enum(["dia", "semana"], { error: "Período: dia ou semana." }).optional(),
    ate: data.optional(),
  },
  { error: "Filtro em formato inválido." },
);

/**
 * Histórico do consumo de potes por sabor, por dia (os últimos 14) ou por semana (as últimas 8, de segunda a
 * domingo), no fuso da loja: os sabores que mais saem primeiro. Consumo = potes que saíram do buffet (troca ou
 * "acabou"), menos a sobra registrada; em quartos de pote (exato). Perda fica à parte.
 */
export async function historicoDeConsumo(db: Banco, ator: Ator | null, filtro: unknown): Promise<HistoricoDeConsumo> {
  await exigirPotes(db, ator);
  const f = validar(esquemaHistorico, filtro ?? {});
  const periodo: PeriodoDoHistorico = f.periodo ?? "dia";
  const quantos = periodo === "dia" ? 14 : 8;
  const r = await sql<{ inicio: string; fim: string; fuso: string }>`
    WITH d AS (SELECT coalesce(${f.ate ?? null}::date, hoje_na_loja()) AS ate)
    SELECT to_char(CASE WHEN ${periodo} = 'dia' THEN d.ate - ${quantos - 1}::int ELSE date_trunc('week', d.ate)::date - ${(quantos - 1) * 7}::int END, 'YYYY-MM-DD') AS inicio,
      to_char(d.ate, 'YYYY-MM-DD') AS fim, coalesce((SELECT fuso_horario FROM unidade ORDER BY id LIMIT 1), 'America/Sao_Paulo') AS fuso
    FROM d`.execute(db);
  const { inicio, fim, fuso } = r.rows[0]!;
  const passo = periodo === "dia" ? 1 : 7;
  const periodos: string[] = [];
  for (let i = 0; i < quantos; i++) {
    const dt = new Date(`${inicio}T12:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + i * passo);
    periodos.push(dt.toISOString().slice(0, 10));
  }
  const linhas = await sql<{ sabor_id: number; nome: string; inicio: string | null; quartos: number; perdas: number }>`
    WITH mp AS (
      SELECT p.sabor_id, (m.em AT TIME ZONE ${fuso})::date AS dia, mp.para, mp.sobra_quartos
      FROM sorvete_movimento m JOIN sorvete_movimento_pote mp ON mp.movimento_id = m.id JOIN sorvete_pote p ON p.id = mp.pote_id
      WHERE mp.para IN ('consumido', 'perdido') AND (m.em AT TIME ZONE ${fuso})::date BETWEEN ${inicio}::date AND ${fim}::date
    )
    SELECT s.id AS sabor_id, s.nome,
      to_char(CASE WHEN ${periodo} = 'dia' THEN mp.dia ELSE date_trunc('week', mp.dia)::date END, 'YYYY-MM-DD') AS inicio,
      coalesce(sum(4 - mp.sobra_quartos) FILTER (WHERE mp.para = 'consumido'), 0)::int AS quartos,
      (count(*) FILTER (WHERE mp.para = 'perdido'))::int AS perdas
    FROM mp JOIN sorvete_sabor s ON s.id = mp.sabor_id
    GROUP BY s.id, s.nome, 3`.execute(db);
  const mapa = new Map<number, HistoricoDeConsumo["sabores"][number]>();
  for (const l of linhas.rows) {
    const item = mapa.get(l.sabor_id) ?? { saborId: l.sabor_id, nome: l.nome, total: 0, porPeriodo: periodos.map(() => 0), perdas: 0 };
    const i = periodos.indexOf(l.inicio ?? "");
    if (i >= 0) item.porPeriodo[i] = (item.porPeriodo[i] ?? 0) + l.quartos;
    item.total += l.quartos;
    item.perdas += l.perdas;
    mapa.set(l.sabor_id, item);
  }
  const sabores = [...mapa.values()].sort((x, y) => y.total - x.total || x.nome.localeCompare(y.nome, "pt-BR"));
  return { periodo, periodos, sabores };
}

const esquemaDoSabor = z.object({ saborId: z.coerce.number({ error: "Sabor não encontrado." }).pipe(saborId) }, { error: "Sabor não encontrado." });

/** Os últimos 50 movimentos que mexeram no sabor (com autor e horário), para a gaveta do sabor. */
export async function movimentosDoSabor(db: Banco, ator: Ator | null, filtro: unknown): Promise<MovimentoDoSabor[]> {
  await exigirPotes(db, ator);
  const { saborId: id } = validar(esquemaDoSabor, filtro);
  const r = await sql<{
    id: string;
    tipo: TipoDeMovimentoDoPote;
    em: Date;
    autor: string;
    motivo: keyof typeof NOME_DO_MOTIVO_DO_POTE | null;
    observacao: string | null;
    recebido_em: string | null;
    potes: number;
    sobra: number | null;
    lotes: string | null;
    esperado: number | null;
    contado: number | null;
    justificativa: string | null;
  }>`
    SELECT m.id::text AS id, m.tipo, m.em, u.nome AS autor, m.motivo, m.observacao, to_char(m.recebido_em, 'DD/MM') AS recebido_em,
      (SELECT count(*) FROM sorvete_movimento_pote mp JOIN sorvete_pote p ON p.id = mp.pote_id WHERE mp.movimento_id = m.id AND p.sabor_id = ${id})::int AS potes,
      (SELECT max(mp.sobra_quartos) FROM sorvete_movimento_pote mp JOIN sorvete_pote p ON p.id = mp.pote_id WHERE mp.movimento_id = m.id AND p.sabor_id = ${id} AND mp.para = 'consumido')::int AS sobra,
      (SELECT string_agg(DISTINCT coalesce('lote ' || p.lote || ', ', '') || 'vence ' || to_char(p.validade, 'DD/MM/YYYY'), '; ')
         FROM sorvete_movimento_pote mp JOIN sorvete_pote p ON p.id = mp.pote_id WHERE mp.movimento_id = m.id AND p.sabor_id = ${id} AND mp.para IN ('guardado', 'em_uso')) AS lotes,
      cl.esperado, cl.contado, cl.justificativa
    FROM sorvete_movimento m JOIN usuario u ON u.id = m.autor_id
    LEFT JOIN sorvete_contagem_linha cl ON cl.movimento_id = m.id AND cl.sabor_id = ${id}
    WHERE m.sabor_id = ${id}
       OR (m.sabor_id IS NULL AND (cl.sabor_id IS NOT NULL OR EXISTS (
            SELECT 1 FROM sorvete_movimento_pote mp JOIN sorvete_pote p ON p.id = mp.pote_id WHERE mp.movimento_id = m.id AND p.sabor_id = ${id})))
    ORDER BY m.id DESC LIMIT 50`.execute(db);
  const plural = (n: number) => (n === 1 ? "1 pote" : `${n} potes`);
  return r.rows.map((m) => {
    let detalhe: string;
    if (m.tipo === "recebimento") detalhe = `${plural(m.potes)} recebido${m.potes === 1 ? "" : "s"} em ${m.recebido_em}${m.lotes ? ` (${m.lotes})` : ""}`;
    else if (m.tipo === "abertura") detalhe = `Abriu o pote (${m.lotes})`;
    else if (m.tipo === "troca") detalhe = `Pote anterior: ${NOME_DA_SOBRA[m.sobra ?? 0]!.toLowerCase()}. Abriu o pote (${m.lotes})`;
    else if (m.tipo === "fim") detalhe = `${NOME_DA_SOBRA[m.sobra ?? 0]}. O sabor saiu do buffet`;
    else if (m.tipo === "perda") detalhe = `${plural(m.potes)}: ${NOME_DO_MOTIVO_DO_POTE[m.motivo!].replace(" (escreva o motivo)", "")}${m.observacao ? ` (${m.observacao})` : ""}`;
    else detalhe = m.esperado === m.contado ? `Contou ${m.contado}: bateu` : `Sistema ${m.esperado}, contou ${m.contado}: ${m.justificativa}`;
    return { id: m.id, tipo: m.tipo, em: m.em.toISOString(), autor: m.autor, potes: m.potes, detalhe };
  });
}

// ---------------------------------------------------------------- worker: virada do dia e validade

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/**
 * Roda no worker de hora em hora (e ao subir). (1) Reavalia os sabores ativos: pote guardado que venceu sai da
 * conta das linhas sem movimento nenhum (a virada do dia; decisão 0029, item 13). (2) Com a loja em turno (o aviso
 * vale até o fim do turno), manda UM aviso por sabor e validade para os potes guardados ou em uso que vencem até
 * DIAS_PERTO_DO_VENCIMENTO_DO_POTE dias, ou que já venceram e continuam lá; cada pote avisa uma vez de cada tipo, perto e vencido (chave
 * primária, sob uma trava: duas execuções ao mesmo tempo não repetem). `dia` e `agora` só para testes.
 */
export async function avisarPotes(db: Banco, opcoes: { dia?: string; agora?: Date } = {}): Promise<{ reavaliados: number; avisos: number; foraDoTurno: boolean }> {
  return db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('sorvete:avisos'))`.execute(trx);
    const ativos = await sql<{ id: number }>`SELECT id FROM sorvete_sabor WHERE ativo ORDER BY id FOR UPDATE`.execute(trx);
    const dia = opcoes.dia ?? (await hojeNaLoja(trx));
    await avaliarSabores(
      trx,
      ativos.rows.map((s) => s.id),
      null,
      dia,
    );
    const u = await sql<{ id: number; no_turno: boolean }>`
      SELECT u.id, EXISTS (SELECT 1 FROM turno_em(u.id, coalesce(${opcoes.agora ?? null}::timestamptz, now()))) AS no_turno
      FROM unidade u ORDER BY u.id LIMIT 1`.execute(trx);
    const unidade = u.rows[0];
    if (!unidade) return { reavaliados: ativos.rows.length, avisos: 0, foraDoTurno: false };
    if (!unidade.no_turno) return { reavaliados: ativos.rows.length, avisos: 0, foraDoTurno: true };
    const r = await sql<{ sabor_id: number; nome: string; validade: string; vencido: boolean; dias: number; potes: string[]; em_uso: boolean }>`
      SELECT p.sabor_id, s.nome, to_char(p.validade, 'YYYY-MM-DD') AS validade, p.validade < ${dia}::date AS vencido, (p.validade - ${dia}::date) AS dias,
        array_agg(p.id::text ORDER BY p.id) AS potes, bool_or(p.local = 'em_uso') AS em_uso
      FROM sorvete_pote p JOIN sorvete_sabor s ON s.id = p.sabor_id
      WHERE p.local IN ('guardado', 'em_uso') AND p.validade <= ${dia}::date + ${DIAS_PERTO_DO_VENCIMENTO_DO_POTE}::int
        -- Um aviso de cada tipo por pote: "perto" (ainda não venceu) e, depois, "vencido" (como os lotes do estoque).
        AND NOT EXISTS (SELECT 1 FROM sorvete_pote_aviso a WHERE a.pote_id = p.id
          AND a.tipo = CASE WHEN p.validade < ${dia}::date THEN 'vencido' ELSE 'perto' END)
      GROUP BY p.sabor_id, s.nome, p.validade
      ORDER BY p.validade, s.nome`.execute(trx);
    let avisos = 0;
    for (const x of r.rows) {
      const n = x.potes.length;
      const quantos = n === 1 ? (x.em_uso ? "O pote aberto" : "1 pote") : `${n} potes`;
      const quando = x.dias === 0 ? `hoje (${ddmm(x.validade)})` : x.dias === 1 ? `amanhã (${ddmm(x.validade)})` : `em ${x.dias} dias (${ddmm(x.validade)})`;
      const texto = x.vencido
        ? `Pote vencido: ${quantos} de "${x.nome}" ${n === 1 ? "venceu" : "venceram"} em ${ddmm(x.validade)} e ${n === 1 ? "continua" : "continuam"} na loja. Registre a perda com o motivo "Venceu".`
        : `Perto do vencimento: ${quantos} de "${x.nome}" ${n === 1 ? "vence" : "vencem"} ${quando}. Abra ${n === 1 ? "esse" : "esses"} primeiro ou registre a perda.`;
      const avisoId = await criarAviso(trx, {
        unidadeId: unidade.id,
        paraCargos: [...new Set([...quemCuida(), ...COMPRAS])],
        tipo: TIPOS_DE_AVISO_DOS_POTES.vencimento,
        prioridade: "normal",
        texto,
        dados: { saborId: x.sabor_id, area: "sorvete", validade: x.validade, potes: n, vencido: x.vencido, acao: x.vencido ? "registrar_perda" : "usar_primeiro" },
      });
      for (const p of x.potes) await trx.insertInto("sorvete_pote_aviso").values({ pote_id: p, tipo: x.vencido ? "vencido" : "perto", aviso_id: avisoId }).execute();
      avisos++;
    }
    return { reavaliados: ativos.rows.length, avisos, foraDoTurno: false };
  });
}

/**
 * Conferência (para os testes e para quem investiga): o lugar de cada pote é o "para" da última linha dele; todo pote
 * nasceu numa linha do próprio movimento; no máximo um em uso por sabor; o estado de cada sabor ativo bate com os
 * potes (pelo dia da avaliação) e com as linhas de agora.
 */
export async function conferirPotes(db: Banco): Promise<string[]> {
  const problemas: string[] = [];
  const lugar = await sql<{ id: string; local: string; ultimo: string | null; nasceu: boolean }>`
    SELECT p.id::text AS id, p.local,
      (SELECT mp.para FROM sorvete_movimento_pote mp WHERE mp.pote_id = p.id ORDER BY mp.movimento_id DESC LIMIT 1) AS ultimo,
      EXISTS (SELECT 1 FROM sorvete_movimento_pote mp WHERE mp.pote_id = p.id AND mp.movimento_id = p.movimento_id AND mp.de IS NULL AND mp.para = 'guardado') AS nasceu
    FROM sorvete_pote p`.execute(db);
  for (const p of lugar.rows) {
    if (p.ultimo !== p.local) problemas.push(`pote ${p.id} em ${p.local}, mas o último movimento diz ${p.ultimo}`);
    if (!p.nasceu) problemas.push(`pote ${p.id} sem a linha de entrada`);
  }
  const dois = await sql<{ sabor_id: number }>`SELECT sabor_id FROM sorvete_pote WHERE local = 'em_uso' GROUP BY sabor_id HAVING count(*) > 1`.execute(db);
  for (const s of dois.rows) problemas.push(`sabor ${s.sabor_id} com mais de um pote em uso`);
  const estados = await sql<{ sabor_id: number; situacao: SituacaoDoSabor; sem_reposicao: boolean; guardado: number; em_uso: number; guardado_agora: number; em_uso_agora: number; saudavel: number | null; emergencia: number | null }>`
    SELECT st.sabor_id, st.situacao, st.sem_reposicao, st.guardado, st.em_uso, s.saudavel, s.emergencia,
      (SELECT count(*) FROM sorvete_pote p WHERE p.sabor_id = st.sabor_id AND p.local = 'guardado' AND coalesce(p.validade >= st.dia, true))::int AS guardado_agora,
      (SELECT count(*) FROM sorvete_pote p WHERE p.sabor_id = st.sabor_id AND p.local = 'em_uso')::int AS em_uso_agora
    FROM sorvete_estado st JOIN sorvete_sabor s ON s.id = st.sabor_id WHERE s.ativo`.execute(db);
  for (const e of estados.rows) {
    if (e.guardado !== e.guardado_agora || e.em_uso !== e.em_uso_agora) problemas.push(`estado do sabor ${e.sabor_id} difere dos potes`);
    if (situacaoDoSabor(e.guardado_agora, e) !== e.situacao) problemas.push(`estado do sabor ${e.sabor_id} com situação diferente das linhas`);
    if ((e.em_uso_agora > 0 && e.guardado_agora === 0) !== e.sem_reposicao) problemas.push(`estado do sabor ${e.sabor_id} com "sem reposição" errado`);
  }
  return problemas;
}

/** Texto do consumo (para quem lê o histórico): 11 quartos = "2,75 potes". */
export const potesEmTexto = (quartos: number) => `${quartosEmPotes(quartos)} ${quartos === 4 ? "pote" : "potes"}`;
