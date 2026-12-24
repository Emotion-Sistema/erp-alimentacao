/**
 * Prestação de contas do motoboy (E29 parte 3, decisão 0073; RC-14) e a regra de quanto ele recebe. Regra crítica de
 * DINHEIRO: tudo em centavos inteiros, só de inserção, com quem e quando (RC-17).
 *
 * - A regra (H19, respondida em 24/12/2026: os sócios decidem na gestão): nasce "a definir". Só os sócios (e o programador) cadastram (`motoboys.regra_pagamento`): valor
 *   fixo por entrega, valor por bairro ou diária. Cada salvar é uma versão nova que vale desde aquele instante.
 * - A prestação (`motoboys.organizar`, a tela Motoboys do caixa): por saída (a saída inteira terminou) ou no fim do turno
 *   (tudo o que o motoboy terminou e ainda não prestou). Mostra as entregas (feitas, não entregues, canceladas com ele na
 *   rua), o valor de cada uma pela regra vigente e o total; a conferência pode registrar uma diferença, só com
 *   justificativa. O fechamento grava a versão da regra, o valor de cada entrega, o total, a diferença, o devido, quem e
 *   quando. "A definir": a prestação fecha (a conferência das entregas), mas o valor fica "a definir" e nada é lançado.
 * - Idempotência: a chave do toque (repetir devolve a mesma prestação); uma entrega entra numa prestação só (chave primária
 *   no banco). Dois caixas ao mesmo tempo: o primeiro fecha; o segundo ouve quem fechou.
 * - Ordem única de travas (revisão do PR 399): pedido, saída, entrega; a prestação (a trava do motoboy) depois.
 * - O lançamento: a prestação com valor devido é o que a casa deve ao motoboy; quem tem o financeiro vê em "A pagar aos
 *   motoboys" (`financeiro.ver`). O caixa só registra a prestação; não paga da gaveta e não vê o financeiro.
 * - Não marca Pago de pedido nenhum (pagar na entrega está desligado; o dinheiro com o motoboy é a parte 5).
 * - Horas: só as do servidor (o `em` dos passos e o `fechada_em`), nunca a hora vinda do aparelho do motoboy.
 * - Ninguém confere nem fecha a própria prestação (a mesma pessoa pode ter os cargos Motoboy e Caixa): recusado aqui e no
 *   banco (restrição `entrega_prestacao_nao_a_propria`).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { NOME_DO_MOTIVO, type MotivoNaoEntregue } from "./entregas-comum";
import {
  DIAS_PARA_PRESTAR,
  ENTREGAS_POR_PRESTACAO,
  FORMATOS_DA_REGRA,
  JUSTIFICATIVA_MAXIMA,
  JUSTIFICATIVA_MINIMA,
  MAXIMO_DA_DIARIA_CENTAVOS,
  MAXIMO_DA_DIFERENCA_CENTAVOS,
  MAXIMO_POR_ENTREGA_CENTAVOS,
  REGRA_A_DEFINIR,
  descreverRegra,
  valorDaEntrega,
  type APagarAosMotoboys,
  type DiariaNaPrestacao,
  type EntregaNaPrestacao,
  type FormatoDaRegra,
  type ModoDaPrestacao,
  type MotoboyParaPrestar,
  type PrestacaoFechada,
  type PreviaDaPrestacao,
  type RegraDoMotoboy,
  type ResultadoDoFechamento,
  type ResultadoNaPrestacao,
  type TelaDaPrestacao,
  type TelaDaRegraDoMotoboy,
} from "./entregas-prestacao-comum";
import { ErroDeRegra } from "./erros";
import { primeiroNome } from "./loja-acompanhar-comum";
import { exigir, type Ator } from "./sessao";

export * from "./entregas-prestacao-comum";

const MAIOR_ID = 2_147_483_647;
/** Até 90 dias no "A pagar aos motoboys". */
const DIAS_DO_FINANCEIRO = 90;

function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const r = esquema.safeParse(dados);
  if (!r.success) throw new ErroDeRegra("dados_invalidos", [...new Set(r.error.issues.map((i) => i.message))].join(" "));
  return r.data;
}

async function daUnidade(db: Banco, ator: Ator | null, acao: "motoboys.organizar" | "motoboys.regra_pagamento" | "financeiro.ver", tipo: string) {
  const quem = await exigir(db, ator, acao, { tipo });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

/**
 * O gatilho do banco recusou (migração 0105), a chave única pegou uma corrida, ou o banco desfez a transação por impasse de
 * travas (40P01, que não deve acontecer: a ordem é a mesma em todo caminho): vira um aviso claro, sem detalhe técnico.
 */
async function noBanco<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const codigo = (e as { code?: string }).code;
    const msg = String((e as Error).message);
    if (codigo === "40P01") throw new ErroDeRegra("conflito", "A prestação mudou agora mesmo. Atualize a tela.");
    if (codigo === "23505" && /entrega_prestacao/.test(msg)) throw new ErroDeRegra("conflito", "Estas entregas já entraram numa prestação de contas. Atualize a tela.");
    if (codigo === "23514" && /entrega_prestacao_nao_a_propria/.test(msg)) throw new ErroDeRegra("sem_permissao", "Você não pode conferir a sua própria prestação de contas.");
    if (codigo === "23514" && /entrega_prestacao: a regra/.test(msg)) throw new ErroDeRegra("conflito", "A regra do motoboy mudou agora mesmo. Confira a prestação de novo.");
    if (codigo === "23514" && /entrega_(prestacao|regra)/.test(msg)) throw new ErroDeRegra("conflito", "A prestação não confere com as entregas e a regra. Atualize a tela.");
    throw e;
  }
}

// ---------------------------------------------------------------- a regra

type LinhaDaRegra = {
  id: number;
  formato: FormatoDaRegra;
  por_entrega_centavos: number | null;
  diaria_centavos: number | null;
  conta_nao_entregue: boolean | null;
  por: string;
  criada_em: Date;
};

async function bairrosDasVersoes(db: Banco, ids: number[]): Promise<Map<number, RegraDoMotoboy["bairros"]>> {
  const saida = new Map<number, RegraDoMotoboy["bairros"]>();
  if (!ids.length) return saida;
  const r = await sql<{ versao_id: number; bairro_id: number; valor_centavos: number; nome: string }>`
    SELECT b.versao_id, b.bairro_id, b.valor_centavos,
      (SELECT v.nome FROM loja_online_bairro_versao v WHERE v.bairro_id = b.bairro_id ORDER BY v.id DESC LIMIT 1) AS nome
    FROM entrega_regra_bairro b WHERE b.versao_id = ANY(${ids}::int[]) ORDER BY nome, b.bairro_id`.execute(db);
  for (const l of r.rows) saida.set(l.versao_id, [...(saida.get(l.versao_id) ?? []), { bairroId: l.bairro_id, nome: l.nome, valorCentavos: l.valor_centavos }]);
  return saida;
}

const daLinha = (l: LinhaDaRegra, bairros: RegraDoMotoboy["bairros"]): RegraDoMotoboy => ({
  versaoId: l.id,
  formato: l.formato,
  porEntregaCentavos: l.por_entrega_centavos,
  diariaCentavos: l.diaria_centavos,
  contaNaoEntregue: l.conta_nao_entregue,
  bairros,
  por: l.por,
  em: l.criada_em.toISOString(),
});

const LER_REGRA = sql`
  SELECT v.id, v.formato, v.por_entrega_centavos, v.diaria_centavos, v.conta_nao_entregue, u.nome AS por, v.criada_em
  FROM entrega_regra_versao v JOIN usuario u ON u.id = v.criada_por`;

/** A regra que vale agora na unidade (sem nenhuma versão: "a definir"). */
export async function regraVigente(db: Banco, unidadeId: number): Promise<RegraDoMotoboy> {
  const l = (await sql<LinhaDaRegra>`${LER_REGRA} WHERE v.unidade_id = ${unidadeId} ORDER BY v.id DESC LIMIT 1`.execute(db)).rows[0];
  if (!l) return REGRA_A_DEFINIR;
  return daLinha(l, (await bairrosDasVersoes(db, [l.id])).get(l.id) ?? []);
}

async function regraDaVersao(db: Banco, versaoId: number | null): Promise<RegraDoMotoboy> {
  if (versaoId === null) return REGRA_A_DEFINIR;
  const l = (await sql<LinhaDaRegra>`${LER_REGRA} WHERE v.id = ${versaoId}`.execute(db)).rows[0];
  if (!l) return REGRA_A_DEFINIR;
  return daLinha(l, (await bairrosDasVersoes(db, [l.id])).get(l.id) ?? []);
}

async function bairrosDaLoja(db: Banco, unidadeId: number): Promise<TelaDaRegraDoMotoboy["bairros"]> {
  const r = await sql<{ id: number; nome: string; ativo: boolean }>`
    SELECT b.id, v.nome, v.ativo FROM loja_online_bairro b
    JOIN LATERAL (SELECT x.nome, x.ativo FROM loja_online_bairro_versao x WHERE x.bairro_id = b.id ORDER BY x.id DESC LIMIT 1) v ON true
    WHERE b.unidade_id = ${unidadeId} ORDER BY v.nome, b.id`.execute(db);
  return r.rows.map((b) => ({ bairroId: b.id, nome: b.nome, ativo: b.ativo }));
}

async function telaDaRegra(db: Banco, unidadeId: number): Promise<TelaDaRegraDoMotoboy> {
  const linhas = (await sql<LinhaDaRegra>`${LER_REGRA} WHERE v.unidade_id = ${unidadeId} ORDER BY v.id DESC LIMIT 30`.execute(db)).rows;
  const bairros = await bairrosDasVersoes(db, linhas.map((l) => l.id));
  const historico = linhas.map((l) => {
    const r = daLinha(l, bairros.get(l.id) ?? []);
    return { ...r, descricao: descreverRegra(r) };
  });
  return { vigente: historico[0] ?? REGRA_A_DEFINIR, historico, bairros: await bairrosDaLoja(db, unidadeId) };
}

/** A tela da regra (só os sócios e o programador). */
export async function verRegraDoMotoboy(db: Banco, ator: Ator | null): Promise<TelaDaRegraDoMotoboy> {
  const quem = await daUnidade(db, ator, "motoboys.regra_pagamento", "entrega_regra");
  return telaDaRegra(db, quem.unidadeId);
}

const centavos = (max: number, nome: string) =>
  z.number({ error: `${nome}: valor inválido.` }).int(`${nome}: em centavos, sem vírgula.`).min(1, `${nome}: maior que zero.`).max(max, `${nome}: valor alto demais.`);

const esquemaRegra = z
  .object({
    formato: z.enum(FORMATOS_DA_REGRA, { error: "Escolha o formato." }),
    porEntregaCentavos: centavos(MAXIMO_POR_ENTREGA_CENTAVOS, "Valor por entrega").nullable().optional(),
    diariaCentavos: centavos(MAXIMO_DA_DIARIA_CENTAVOS, "Diária").nullable().optional(),
    contaNaoEntregue: z.boolean({ error: "Diga se a não entregue conta." }).nullable().optional(),
    bairros: z
      .array(z.object({ bairroId: z.number({ error: "Bairro inválido." }).int().positive().max(MAIOR_ID), valorCentavos: centavos(MAXIMO_POR_ENTREGA_CENTAVOS, "Valor do bairro") }).strict(), { error: "Bairros inválidos." })
      .max(200, "No máximo 200 bairros.")
      .refine((l) => new Set(l.map((b) => b.bairroId)).size === l.length, "O mesmo bairro apareceu duas vezes.")
      .optional(),
  })
  .strict()
  .superRefine((d, c) => {
    const falta = (m: string) => c.addIssue({ code: "custom", message: m });
    const temEntrega = d.porEntregaCentavos != null;
    const temDiaria = d.diariaCentavos != null;
    const temConta = d.contaNaoEntregue != null;
    const temBairros = (d.bairros ?? []).length > 0;
    if (d.formato === "a_definir" && (temEntrega || temDiaria || temConta || temBairros)) falta("Com o formato A definir, nenhum valor é gravado.");
    if (d.formato === "por_entrega") {
      if (!temEntrega) falta("Escreva o valor por entrega.");
      if (!temConta) falta("Diga se a tentativa não entregue também conta.");
      if (temDiaria || temBairros) falta("No valor por entrega, só o valor e a não entregue.");
    }
    if (d.formato === "por_bairro") {
      if (!temBairros) falta("Escreva o valor de cada bairro.");
      if (!temConta) falta("Diga se a tentativa não entregue também conta.");
      if (temEntrega || temDiaria) falta("No valor por bairro, só os bairros e a não entregue.");
    }
    if (d.formato === "diaria") {
      if (!temDiaria) falta("Escreva o valor da diária.");
      if (temEntrega || temConta || temBairros) falta("Na diária, só o valor da diária.");
    }
  });

const mesmaRegra = (a: RegraDoMotoboy, b: { formato: FormatoDaRegra; porEntregaCentavos: number | null; diariaCentavos: number | null; contaNaoEntregue: boolean | null; bairros: { bairroId: number; valorCentavos: number }[] }) =>
  a.formato === b.formato &&
  a.porEntregaCentavos === b.porEntregaCentavos &&
  a.diariaCentavos === b.diariaCentavos &&
  a.contaNaoEntregue === b.contaNaoEntregue &&
  JSON.stringify([...a.bairros].map((x) => [x.bairroId, x.valorCentavos]).sort((x, y) => x[0]! - y[0]!)) ===
    JSON.stringify([...b.bairros].map((x) => [x.bairroId, x.valorCentavos]).sort((x, y) => x[0]! - y[0]!));

/**
 * Salvar a regra (só os sócios e o programador): uma versão nova, que vale desde agora. Igual à vigente: nada muda (nenhuma
 * versão nova). Por bairro: todo bairro ativo da área de entrega precisa de valor (senão a entrega dele ficaria "a definir").
 */
export async function salvarRegraDoMotoboy(db: Banco, ator: Ator | null, dados: unknown): Promise<TelaDaRegraDoMotoboy> {
  const quem = await daUnidade(db, ator, "motoboys.regra_pagamento", "entrega_regra");
  const d = validar(esquemaRegra, dados);
  const nova = {
    formato: d.formato,
    porEntregaCentavos: d.porEntregaCentavos ?? null,
    diariaCentavos: d.diariaCentavos ?? null,
    contaNaoEntregue: d.contaNaoEntregue ?? null,
    bairros: d.bairros ?? [],
  };
  return noBanco(() =>
    db.transaction().execute(async (trx) => {
      // Dois sócios salvando ao mesmo tempo: um depois do outro (a regra da unidade; nada mais trava isto).
      await sql`SELECT pg_advisory_xact_lock(hashtext('entrega_regra'), ${quem.unidadeId})`.execute(trx);
      const antes = await regraVigente(trx, quem.unidadeId);
      if (mesmaRegra(antes, nova)) return telaDaRegra(trx, quem.unidadeId);
      if (nova.formato === "por_bairro") {
        const daLoja = await bairrosDaLoja(trx, quem.unidadeId);
        const ids = new Set(daLoja.map((b) => b.bairroId));
        if (nova.bairros.some((b) => !ids.has(b.bairroId))) throw new ErroDeRegra("dados_invalidos", "Um dos bairros não é da área de entrega desta loja.");
        const faltam = daLoja.filter((b) => b.ativo && !nova.bairros.some((x) => x.bairroId === b.bairroId));
        if (faltam.length) throw new ErroDeRegra("dados_invalidos", `Falta o valor ${faltam.length === 1 ? "do bairro" : "dos bairros"} ${faltam.map((b) => b.nome).join(", ")}.`);
      }
      const versaoId = (
        await sql<{ id: number }>`
          INSERT INTO entrega_regra_versao (unidade_id, formato, por_entrega_centavos, diaria_centavos, conta_nao_entregue, criada_por)
          VALUES (${quem.unidadeId}, ${nova.formato}, ${nova.porEntregaCentavos}, ${nova.diariaCentavos}, ${nova.contaNaoEntregue}, ${quem.usuarioId})
          RETURNING id`.execute(trx)
      ).rows[0]!.id;
      for (const b of nova.bairros) await sql`INSERT INTO entrega_regra_bairro (versao_id, bairro_id, valor_centavos) VALUES (${versaoId}, ${b.bairroId}, ${b.valorCentavos})`.execute(trx);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "motoboys.regra_pagamento",
        resultado: "permitido",
        alvoTipo: "entrega_regra",
        alvoId: versaoId,
        detalhes: { operacao: "salvar", antes: { versaoId: antes.versaoId, descricao: descreverRegra(antes) }, depois: { versaoId, descricao: descreverRegra({ ...nova, bairros: nova.bairros.map((b) => ({ ...b, nome: "" })) }) } },
        ip: quem.ip,
      });
      return telaDaRegra(trx, quem.unidadeId);
    }),
  );
}

// ---------------------------------------------------------------- as entregas para prestar

type LinhaParaPrestar = {
  entrega_id: number;
  saida_id: number;
  saida_em: Date;
  pedido_id: number;
  motoboy_id: number;
  motoboy: string;
  cliente: string | null;
  bairro_id: number | null;
  bairro: string | null;
  saiu: Date | null;
  fim_tipo: "entregue" | "nao_entregue" | "tirada" | null;
  fim_em: Date | null;
  motivo: MotivoNaoEntregue | null;
  observacao: string | null;
  cancelado: boolean;
  cancelado_em: Date | null;
};

/**
 * As entregas da unidade (de um motoboy, de uma saída) ainda sem prestação, das saídas dos últimos 30 dias (a saída
 * pedida pelo id, inteira). O resultado de
 * cada uma é o mesmo do gatilho do banco: entregue, não entregue, ou o pedido cancelado com o motoboy já na rua. As
 * tiradas pelo caixa e as canceladas antes do Saí não entram (ele não saiu).
 */
async function entregasSemPrestacao(db: Banco, unidadeId: number, filtro: { motoboyId?: number; saidaId?: number; entregaIds?: number[] } = {}): Promise<LinhaParaPrestar[]> {
  const r = await sql<LinhaParaPrestar>`
    SELECT e.id AS entrega_id, e.saida_id, s.criada_em AS saida_em, e.pedido_id, s.motoboy_id, u.nome AS motoboy, p.nome AS cliente, o.bairro_id,
      coalesce((SELECT v.nome FROM loja_online_bairro_versao v WHERE v.bairro_id = o.bairro_id AND v.em <= o.criado_em ORDER BY v.id DESC LIMIT 1),
               (SELECT v.nome FROM loja_online_bairro_versao v WHERE v.bairro_id = o.bairro_id ORDER BY v.id DESC LIMIT 1)) AS bairro,
      (SELECT x.em FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo = 'saiu') AS saiu,
      f.tipo AS fim_tipo, f.em AS fim_em, f.motivo, f.observacao,
      (pf.situacao = 'cancelado') IS TRUE AS cancelado, CASE WHEN pf.situacao = 'cancelado' THEN pf.em END AS cancelado_em
    FROM entrega e
    JOIN entrega_saida s ON s.id = e.saida_id
    JOIN usuario u ON u.id = s.motoboy_id
    JOIN pedido p ON p.id = e.pedido_id
    LEFT JOIN loja_pedido o ON o.pedido_id = e.pedido_id
    LEFT JOIN pedido_fim pf ON pf.pedido_id = e.pedido_id
    LEFT JOIN LATERAL (SELECT x.tipo, x.em, x.motivo, x.observacao FROM entrega_evento x
                       WHERE x.entrega_id = e.id AND x.tipo IN ('entregue', 'nao_entregue', 'tirada') LIMIT 1) f ON true
    WHERE s.unidade_id = ${unidadeId}
      ${filtro.entregaIds ? sql`AND e.id = ANY(${filtro.entregaIds}::int[])` : filtro.saidaId !== undefined ? sql`` : sql`AND s.criada_em > now() - make_interval(days => ${DIAS_PARA_PRESTAR})`}
      ${filtro.motoboyId !== undefined ? sql`AND s.motoboy_id = ${filtro.motoboyId}` : sql``}
      ${filtro.saidaId !== undefined ? sql`AND e.saida_id = ${filtro.saidaId}` : sql``}
      AND NOT EXISTS (SELECT 1 FROM entrega_prestacao_item i WHERE i.entrega_id = e.id)
    ORDER BY e.saida_id, e.ordem, e.id`.execute(db);
  return r.rows;
}

/** O resultado para a prestação (nulo: não entra; `na_rua`: ainda não terminou). A mesma conta do gatilho do banco. */
function resultadoDe(l: LinhaParaPrestar): ResultadoNaPrestacao | "na_rua" | null {
  if (l.fim_tipo === "entregue" || l.fim_tipo === "nao_entregue") return l.fim_tipo;
  if (l.fim_tipo === "tirada") return null;
  if (l.cancelado) return l.saiu ? "cancelada" : null;
  return "na_rua";
}

const textoDoMotivo = (l: Pick<LinhaParaPrestar, "motivo" | "observacao">) => (l.motivo ? (l.motivo === "outro" && l.observacao ? l.observacao : NOME_DO_MOTIVO[l.motivo]) : null);

/** O dia da loja (fuso da unidade) de cada Saí, para a diária. */
async function diasDaLoja(db: Banco, unidadeId: number, instantes: Date[]): Promise<string[]> {
  if (!instantes.length) return [];
  const r = await sql<{ dia: string }>`
    SELECT DISTINCT to_char(t AT TIME ZONE u.fuso_horario, 'YYYY-MM-DD') AS dia
    FROM unnest(${instantes.map((x) => x.toISOString())}::timestamptz[]) AS t, unidade u WHERE u.id = ${unidadeId} ORDER BY dia`.execute(db);
  return r.rows.map((x) => x.dia);
}

/** A prévia (e a conta do fechamento): as entregas terminadas, o valor de cada uma pela regra vigente, as diárias e o total. */
async function calcular(db: Banco, unidadeId: number, motoboyId: number, modo: ModoDaPrestacao, saidaId: number | null): Promise<PreviaDaPrestacao> {
  const motoboy = (await sql<{ nome: string }>`
    SELECT u.nome FROM usuario u WHERE u.id = ${motoboyId}
      AND EXISTS (SELECT 1 FROM entrega_saida s WHERE s.motoboy_id = u.id AND s.unidade_id = ${unidadeId})`.execute(db)).rows[0];
  if (!motoboy) throw new ErroDeRegra("nao_encontrado", "Motoboy não encontrado.");
  if (modo === "saida") {
    const s = (await sql<{ id: number }>`SELECT id FROM entrega_saida WHERE id = ${saidaId} AND unidade_id = ${unidadeId} AND motoboy_id = ${motoboyId}`.execute(db)).rows[0];
    if (!s) throw new ErroDeRegra("nao_encontrado", "Saída não encontrada.");
  }
  // A saída inteira, mesmo a de mais de 30 dias; no fim do turno, as dos últimos 30 dias.
  const linhas = await entregasSemPrestacao(db, unidadeId, modo === "saida" ? { motoboyId, saidaId: saidaId! } : { motoboyId });
  const regra = await regraVigente(db, unidadeId);
  const entregas: EntregaNaPrestacao[] = [];
  let naRua = 0;
  const semValor = new Set<string>();
  for (const l of linhas) {
    const res = resultadoDe(l);
    if (res === "na_rua") {
      naRua++;
      continue;
    }
    if (!res) continue;
    const valor = valorDaEntrega(regra, res, l.bairro_id);
    if (valor === null && regra.formato === "por_bairro") semValor.add(l.bairro ?? "sem bairro");
    entregas.push({
      entregaId: l.entrega_id,
      saidaId: l.saida_id,
      pedidoId: l.pedido_id,
      rotulo: `Entrega: ${primeiroNome(l.cliente) ?? l.pedido_id}`,
      bairro: l.bairro ?? "",
      resultado: res,
      motivo: res === "nao_entregue" ? textoDoMotivo(l) : null,
      saiuEm: l.saiu!.toISOString(),
      fimEm: (l.fim_em ?? l.cancelado_em)?.toISOString() ?? null,
      valorCentavos: valor,
    });
  }
  let diarias: DiariaNaPrestacao[] = [];
  if (regra.formato === "diaria" && entregas.length) {
    const dias = await diasDaLoja(db, unidadeId, entregas.map((e) => new Date(e.saiuEm)));
    const pagos = new Set(
      (await sql<{ dia: string }>`SELECT to_char(dia, 'YYYY-MM-DD') AS dia FROM entrega_prestacao_diaria WHERE unidade_id = ${unidadeId} AND motoboy_id = ${motoboyId} AND dia = ANY(${dias}::date[])`.execute(db)).rows.map(
        (x) => x.dia,
      ),
    );
    diarias = dias.filter((x) => !pagos.has(x)).map((dia) => ({ dia, valorCentavos: regra.diariaCentavos! }));
  }
  const aDefinir = regra.versaoId === null || regra.formato === "a_definir" || entregas.some((e) => e.valorCentavos === null);
  const pelaRegraCentavos = aDefinir ? null : entregas.reduce((s, e) => s + e.valorCentavos!, 0) + diarias.reduce((s, x) => s + x.valorCentavos, 0);
  const motivoADefinir = !aDefinir
    ? null
    : regra.formato === "a_definir"
      ? "A regra de quanto o motoboy recebe ainda não foi definida pelos sócios."
      : `Sem valor na regra para ${semValor.size === 1 ? "o bairro" : "os bairros"} ${[...semValor].join(", ")}: peça aos sócios.`;
  return {
    motoboyId,
    motoboy: motoboy.nome,
    modo,
    saidaId: modo === "saida" ? saidaId : null,
    regra: { versaoId: regra.versaoId, formato: regra.formato, descricao: descreverRegra(regra) },
    entregas,
    diarias,
    pelaRegraCentavos,
    motivoADefinir,
    naRua,
    dinheiro: { pagarNaEntrega: false, aReceberCentavos: 0 },
  };
}

// ---------------------------------------------------------------- a tela do caixa

type LinhaFechada = {
  id: number;
  motoboy_id: number;
  motoboy: string;
  modo: ModoDaPrestacao;
  saida_id: number | null;
  entregas: number;
  entregues: number;
  regra_versao_id: number | null;
  pela_regra_centavos: number | null;
  diferenca_centavos: number;
  devido_centavos: number | null;
  justificativa: string | null;
  fechada_por: string;
  fechada_em: Date;
};

const LER_FECHADAS = sql`
  SELECT p.id, p.motoboy_id, m.nome AS motoboy, p.modo, p.saida_id, p.regra_versao_id, p.pela_regra_centavos, p.diferenca_centavos,
    p.devido_centavos, p.justificativa, f.nome AS fechada_por, p.fechada_em,
    (SELECT count(*)::int FROM entrega_prestacao_item i WHERE i.prestacao_id = p.id) AS entregas,
    (SELECT count(*)::int FROM entrega_prestacao_item i WHERE i.prestacao_id = p.id AND i.resultado = 'entregue') AS entregues
  FROM entrega_prestacao p JOIN usuario m ON m.id = p.motoboy_id JOIN usuario f ON f.id = p.fechada_por`;

async function daLinhaFechada(db: Banco, linhas: LinhaFechada[]): Promise<PrestacaoFechada[]> {
  const ids = [...new Set(linhas.map((l) => l.regra_versao_id).filter((x): x is number => x !== null))];
  const regras = new Map<number, string>();
  for (const id of ids) regras.set(id, descreverRegra(await regraDaVersao(db, id)));
  return linhas.map((l) => ({
    prestacaoId: l.id,
    motoboyId: l.motoboy_id,
    motoboy: l.motoboy,
    modo: l.modo,
    saidaId: l.saida_id,
    entregas: l.entregas,
    entregues: l.entregues,
    regra: l.regra_versao_id === null ? descreverRegra(REGRA_A_DEFINIR) : (regras.get(l.regra_versao_id) ?? ""),
    pelaRegraCentavos: l.pela_regra_centavos,
    diferencaCentavos: l.diferenca_centavos,
    devidoCentavos: l.devido_centavos,
    justificativa: l.justificativa,
    fechadaPor: l.fechada_por,
    fechadaEm: l.fechada_em.toISOString(),
  }));
}

/** A prestação de contas na tela Motoboys: quem tem entregas para prestar (por saída e no total) e as fechadas nas últimas 24 h. */
export async function verPrestacoes(db: Banco, ator: Ator | null): Promise<TelaDaPrestacao> {
  const quem = await daUnidade(db, ator, "motoboys.organizar", "entrega_prestacao");
  const agora = (await sql<{ agora: Date }>`SELECT now() AS agora`.execute(db)).rows[0]!.agora;
  const linhas = await entregasSemPrestacao(db, quem.unidadeId);
  const porMotoboy = new Map<number, MotoboyParaPrestar>();
  for (const l of linhas) {
    const res = resultadoDe(l);
    if (!res) continue;
    const m = porMotoboy.get(l.motoboy_id) ?? { motoboyId: l.motoboy_id, nome: l.motoboy, paraPrestar: 0, naRua: 0, saidas: [] };
    porMotoboy.set(l.motoboy_id, m);
    const s = m.saidas.find((x) => x.saidaId === l.saida_id) ?? m.saidas[m.saidas.push({ saidaId: l.saida_id, criadaEm: l.saida_em.toISOString(), paraPrestar: 0, naRua: 0 }) - 1]!;
    if (res === "na_rua") {
      m.naRua++;
      s.naRua++;
    } else {
      m.paraPrestar++;
      s.paraPrestar++;
    }
  }
  // Só quem tem algo para prestar aparece (o que está só na rua aparece quando voltar).
  const motoboys = [...porMotoboy.values()]
    // A própria prestação não aparece para quem também é motoboy (outra pessoa do caixa confere).
    .filter((m) => m.paraPrestar > 0 && m.motoboyId !== quem.usuarioId)
    // Por saída, só a que terminou inteira (a que ainda tem entrega na rua entra no Fim do turno ou espera ele voltar).
    .map((m) => ({ ...m, saidas: m.saidas.filter((s) => s.paraPrestar > 0 && s.naRua === 0) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR") || a.motoboyId - b.motoboyId);
  const fechadas = await daLinhaFechada(
    db,
    (await sql<LinhaFechada>`${LER_FECHADAS} WHERE p.unidade_id = ${quem.unidadeId} AND p.fechada_em > now() - interval '24 hours' ORDER BY p.fechada_em DESC, p.id DESC LIMIT 100`.execute(db)).rows,
  );
  const regra = await regraVigente(db, quem.unidadeId);
  return { agora: agora.toISOString(), regra: { versaoId: regra.versaoId, formato: regra.formato, descricao: descreverRegra(regra) }, motoboys, fechadas };
}

/** Quem tem os cargos Motoboy e Caixa não confere nem fecha a própria prestação: chame outra pessoa do caixa. */
function naoAPropria(quem: number, motoboyId: number) {
  if (quem === motoboyId) throw new ErroDeRegra("sem_permissao", "Você não pode conferir a sua própria prestação de contas: chame outra pessoa do caixa.");
}

const esquemaPrevia = z
  .object({
    motoboyId: z.number({ error: "Escolha o motoboy." }).int().positive().max(MAIOR_ID),
    modo: z.enum(["saida", "turno"], { error: "Escolha: por saída ou fim do turno." }),
    saidaId: z.number({ error: "Saída inválida." }).int().positive().max(MAIOR_ID).nullable().optional(),
  })
  .strict()
  .superRefine((d, c) => {
    if (d.modo === "saida" && d.saidaId == null) c.addIssue({ code: "custom", message: "Escolha a saída." });
    if (d.modo === "turno" && d.saidaId != null) c.addIssue({ code: "custom", message: "No fim do turno, sem saída." });
  });

/** A prévia da prestação (o caixa confere antes de fechar). Só leitura. */
export async function previaDaPrestacao(db: Banco, ator: Ator | null, dados: unknown): Promise<PreviaDaPrestacao> {
  const quem = await daUnidade(db, ator, "motoboys.organizar", "entrega_prestacao");
  const d = validar(esquemaPrevia, dados);
  naoAPropria(quem.usuarioId, d.motoboyId);
  const p = await calcular(db, quem.unidadeId, d.motoboyId, d.modo, d.saidaId ?? null);
  if (!p.entregas.length) throw new ErroDeRegra("conflito", p.naRua ? `${p.motoboy} ainda está na rua: nada terminado para prestar.` : "Nada para prestar: estas entregas já foram prestadas.");
  return p;
}

const esquemaFechar = z
  .object({
    chave: z.uuid({ error: "Toque inválido. Atualize a tela." }),
    motoboyId: z.number({ error: "Escolha o motoboy." }).int().positive().max(MAIOR_ID),
    modo: z.enum(["saida", "turno"], { error: "Escolha: por saída ou fim do turno." }),
    saidaId: z.number({ error: "Saída inválida." }).int().positive().max(MAIOR_ID).nullable().optional(),
    /** As entregas que o caixa conferiu na tela (o servidor confere que são as mesmas). */
    entregaIds: z
      .array(z.number({ error: "Entrega inválida." }).int().positive().max(MAIOR_ID), { error: "Entregas inválidas." })
      .min(1, "Nenhuma entrega para prestar.")
      .max(ENTREGAS_POR_PRESTACAO, `No máximo ${ENTREGAS_POR_PRESTACAO} entregas numa prestação.`)
      .refine((l) => new Set(l).size === l.length, "A mesma entrega apareceu duas vezes."),
    /** A versão da regra e o total que o caixa viu (nulo: "a definir"). */
    regraVersaoId: z.number({ error: "Regra inválida." }).int().positive().max(MAIOR_ID).nullable(),
    pelaRegraVistaCentavos: z.number({ error: "Total inválido." }).int("Total em centavos.").min(0).max(10_000_000).nullable(),
    diferencaCentavos: z
      .number({ error: "Diferença inválida." })
      .int("A diferença em centavos, sem vírgula.")
      .min(-MAXIMO_DA_DIFERENCA_CENTAVOS, "Diferença alta demais.")
      .max(MAXIMO_DA_DIFERENCA_CENTAVOS, "Diferença alta demais.")
      .default(0),
    justificativa: z
      .string({ error: "Justificativa inválida." })
      .trim()
      .max(JUSTIFICATIVA_MAXIMA, `No máximo ${JUSTIFICATIVA_MAXIMA} letras.`)
      .regex(/^[^\p{Cc}]*$/u, "Texto com caractere inválido.")
      .optional()
      .transform((v) => (v ? v : undefined)),
  })
  .strict()
  .superRefine((d, c) => {
    if (d.modo === "saida" && d.saidaId == null) c.addIssue({ code: "custom", message: "Escolha a saída." });
    if (d.modo === "turno" && d.saidaId != null) c.addIssue({ code: "custom", message: "No fim do turno, sem saída." });
    if (d.diferencaCentavos !== 0 && !d.justificativa) c.addIssue({ code: "custom", message: "A diferença precisa de justificativa." });
    if (d.justificativa && d.justificativa.length < JUSTIFICATIVA_MINIMA) c.addIssue({ code: "custom", message: `Justificativa com ao menos ${JUSTIFICATIVA_MINIMA} letras.` });
  });

const horaCurta = (d: Date) => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

/**
 * Fechar a prestação (o caixa, depois de conferir). Grava a versão da regra, o valor de cada entrega, as diárias, o total,
 * a diferença (só com justificativa) e o devido, com quem e quando. Repetir o mesmo toque (a mesma chave) devolve a mesma
 * prestação. As travas: os pedidos, as saídas e as entregas (nesta ordem, cada grupo pelo id) e, depois, a do motoboy.
 */
export async function fecharPrestacao(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDoFechamento> {
  const quem = await daUnidade(db, ator, "motoboys.organizar", "entrega_prestacao");
  const d = validar(esquemaFechar, dados);
  naoAPropria(quem.usuarioId, d.motoboyId);
  const jaFeita = async (trx: Banco): Promise<ResultadoDoFechamento | null> => {
    const p = (await sql<{ id: number; unidade_id: number; motoboy_id: number; devido_centavos: number | null }>`
      SELECT id, unidade_id, motoboy_id, devido_centavos FROM entrega_prestacao WHERE chave = ${d.chave}::uuid`.execute(trx)).rows[0];
    if (!p) return null;
    if (p.unidade_id !== quem.unidadeId || p.motoboy_id !== d.motoboyId) throw new ErroDeRegra("conflito", "Toque inválido. Atualize a tela.");
    return { prestacaoId: p.id, repetida: true, devidoCentavos: p.devido_centavos };
  };
  return noBanco(() =>
    db.transaction().execute(async (trx) => {
      const antes = await jaFeita(trx);
      if (antes) return antes;
      // As travas na ordem única: pedido, saída, entrega (das entregas que o caixa conferiu; entrega -> pedido e entrega ->
      // saída não mudam depois de gravadas), e a prestação do motoboy depois.
      const donos = (await sql<{ id: number; pedido_id: number; saida_id: number }>`
        SELECT e.id, e.pedido_id, e.saida_id FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id
        WHERE e.id = ANY(${d.entregaIds}::int[]) AND s.unidade_id = ${quem.unidadeId} AND s.motoboy_id = ${d.motoboyId}`.execute(trx)).rows;
      if (donos.length !== d.entregaIds.length) throw new ErroDeRegra("nao_encontrado", "Entrega não encontrada.");
      if (d.modo === "saida" && donos.some((x) => x.saida_id !== d.saidaId)) throw new ErroDeRegra("conflito", "Uma das entregas não é desta saída. Atualize a tela.");
      const pedidos = [...new Set(donos.map((x) => x.pedido_id))];
      const saidas = [...new Set([...donos.map((x) => x.saida_id), ...(d.saidaId ? [d.saidaId] : [])])];
      await sql`SELECT id FROM pedido WHERE id = ANY(${pedidos}::int[]) ORDER BY id FOR UPDATE`.execute(trx);
      await sql`SELECT id FROM entrega_saida WHERE id = ANY(${saidas}::int[]) ORDER BY id FOR UPDATE`.execute(trx);
      await sql`SELECT id FROM entrega WHERE id = ANY(${d.entregaIds}::int[]) ORDER BY id FOR UPDATE`.execute(trx);
      await sql`SELECT pg_advisory_xact_lock(hashtext('entrega_prestacao'), ${d.motoboyId})`.execute(trx);
      // O mesmo toque que chegou duas vezes ao mesmo tempo: o primeiro fechou enquanto este esperava.
      const corrida = await jaFeita(trx);
      if (corrida) return corrida;
      const outra = (await sql<{ fechada_por: string; fechada_em: Date }>`
        SELECT u.nome AS fechada_por, p.fechada_em FROM entrega_prestacao_item i JOIN entrega_prestacao p ON p.id = i.prestacao_id
        JOIN usuario u ON u.id = p.fechada_por WHERE i.entrega_id = ANY(${d.entregaIds}::int[]) ORDER BY p.id LIMIT 1`.execute(trx)).rows[0];
      if (outra) throw new ErroDeRegra("conflito", `Estas entregas já foram prestadas por ${outra.fechada_por} às ${horaCurta(outra.fechada_em)}. Atualize a tela.`);
      const previa = await calcular(trx, quem.unidadeId, d.motoboyId, d.modo, d.saidaId ?? null);
      const vistas = [...d.entregaIds].sort((a, b) => a - b).join(",");
      const agora = previa.entregas.map((e) => e.entregaId).sort((a, b) => a - b).join(",");
      if (vistas !== agora) throw new ErroDeRegra("conflito", "As entregas mudaram desde que você abriu (outra terminou ou voltou). Confira de novo.");
      if (d.modo === "saida" && previa.naRua > 0) throw new ErroDeRegra("conflito", "Esta saída ainda tem entrega na rua: preste contas quando ele voltar.");
      if (previa.regra.versaoId !== d.regraVersaoId || previa.pelaRegraCentavos !== d.pelaRegraVistaCentavos)
        throw new ErroDeRegra("conflito", "A regra do motoboy mudou desde que você abriu. Confira a prestação de novo.");
      if (previa.pelaRegraCentavos === null && d.diferencaCentavos !== 0) throw new ErroDeRegra("dados_invalidos", "Com o valor a definir, não há diferença a registrar.");
      const devido = previa.pelaRegraCentavos === null ? null : previa.pelaRegraCentavos + d.diferencaCentavos;
      if (devido !== null && devido < 0) throw new ErroDeRegra("dados_invalidos", "A diferença deixa o valor devido abaixo de zero.");
      const prestacaoId = (
        await sql<{ id: number }>`
          INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, saida_id, regra_versao_id, pela_regra_centavos, diferenca_centavos,
            devido_centavos, justificativa, chave, fechada_por)
          VALUES (${quem.unidadeId}, ${d.motoboyId}, ${d.modo}, ${d.modo === "saida" ? d.saidaId! : null}, ${previa.regra.versaoId}, ${previa.pelaRegraCentavos},
            ${d.diferencaCentavos}, ${devido}, ${d.justificativa ?? null}, ${d.chave}::uuid, ${quem.usuarioId})
          RETURNING id`.execute(trx)
      ).rows[0]!.id;
      const bairroDe = new Map(
        (await sql<{ pedido_id: number; bairro_id: number | null }>`SELECT pedido_id, bairro_id FROM loja_pedido WHERE pedido_id = ANY(${pedidos}::int[])`.execute(trx)).rows.map((x) => [x.pedido_id, x.bairro_id]),
      );
      for (const e of [...previa.entregas].sort((a, b) => a.entregaId - b.entregaId))
        await sql`INSERT INTO entrega_prestacao_item (entrega_id, prestacao_id, resultado, bairro_id, valor_centavos)
                  VALUES (${e.entregaId}, ${prestacaoId}, ${e.resultado}, ${bairroDe.get(e.pedidoId) ?? null}, ${e.valorCentavos})`.execute(trx);
      for (const x of previa.diarias)
        await sql`INSERT INTO entrega_prestacao_diaria (unidade_id, motoboy_id, dia, prestacao_id, valor_centavos)
                  VALUES (${quem.unidadeId}, ${d.motoboyId}, ${x.dia}::date, ${prestacaoId}, ${x.valorCentavos})`.execute(trx);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "motoboys.organizar",
        resultado: "permitido",
        alvoTipo: "entrega_prestacao",
        alvoId: prestacaoId,
        detalhes: {
          operacao: "fechar_prestacao",
          motoboyId: d.motoboyId,
          modo: d.modo,
          saidaId: d.saidaId ?? null,
          entregas: previa.entregas.length,
          regraVersaoId: previa.regra.versaoId,
          pelaRegraCentavos: previa.pelaRegraCentavos,
          diferencaCentavos: d.diferencaCentavos,
          devidoCentavos: devido,
        },
        ip: quem.ip,
      });
      return { prestacaoId, repetida: false, devidoCentavos: devido };
    }),
  );
}

// ---------------------------------------------------------------- o financeiro

const esquemaPeriodo = z
  .object({
    dias: z.number({ error: "Período inválido." }).int().min(1).max(DIAS_DO_FINANCEIRO, `No máximo ${DIAS_DO_FINANCEIRO} dias.`).optional(),
  })
  .strict();

/**
 * O que a casa deve aos motoboys (quem tem financeiro.ver): as prestações fechadas no período, com o devido de cada uma e o
 * total por motoboy. As "a definir" aparecem à parte e não entram no total. Só leitura: pagar o motoboy ainda é fora do
 * sistema (contas a pagar não existe no financeiro; pendência da decisão 0073).
 */
export async function aPagarAosMotoboys(db: Banco, ator: Ator | null, dados: unknown = {}): Promise<APagarAosMotoboys> {
  const quem = await daUnidade(db, ator, "financeiro.ver", "entrega_prestacao");
  const d = validar(esquemaPeriodo, dados ?? {});
  const dias = d.dias ?? 30;
  const periodo = (await sql<{ de: Date; ate: Date }>`SELECT now() - make_interval(days => ${dias}) AS de, now() AS ate`.execute(db)).rows[0]!;
  const prestacoes = await daLinhaFechada(
    db,
    (await sql<LinhaFechada>`${LER_FECHADAS} WHERE p.unidade_id = ${quem.unidadeId} AND p.fechada_em > ${periodo.de} ORDER BY p.fechada_em DESC, p.id DESC LIMIT 2000`.execute(db)).rows,
  );
  const porMotoboy = new Map<number, APagarAosMotoboys["motoboys"][number]>();
  for (const p of prestacoes) {
    const m = porMotoboy.get(p.motoboyId) ?? { motoboyId: p.motoboyId, nome: p.motoboy, devidoCentavos: 0, prestacoes: 0, aDefinir: 0, comDiferenca: 0 };
    porMotoboy.set(p.motoboyId, m);
    m.prestacoes++;
    if (p.devidoCentavos === null) m.aDefinir++;
    else m.devidoCentavos += p.devidoCentavos;
    if (p.diferencaCentavos !== 0) m.comDiferenca++;
  }
  const motoboys = [...porMotoboy.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR") || a.motoboyId - b.motoboyId);
  return {
    de: periodo.de.toISOString(),
    ate: periodo.ate.toISOString(),
    totalCentavos: motoboys.reduce((s, m) => s + m.devidoCentavos, 0),
    aDefinir: motoboys.reduce((s, m) => s + m.aDefinir, 0),
    motoboys,
    prestacoes,
  };
}
