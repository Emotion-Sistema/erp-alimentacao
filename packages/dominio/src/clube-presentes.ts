/**
 * O presente de desconto em produto do Clube E-MOTION (parte 6a da decisão 0072; migração 0107; H120 a H128). Os sócios
 * (e o programador, `clube.gerenciar`) criam presentes que dão um PERCENTUAL em uma unidade de um produto (ou de um produto
 * de uma categoria), com data para acabar; nunca valor em reais (H45: "Desconto em R$ é proibido para sempre"). Vale para
 * todos os membros ativos, uma vez por conta, só em pedido para retirar na loja (nunca na entrega). Entra no "vale o maior"
 * do pedido como quarto candidato (`descontoDaConta`): nunca soma com o desconto do Clube, de funcionário ou de convênio.
 * O banco confere tudo de novo no "Pagar" e grava o uso (gatilhos da 0107); o pedido que não chega a ser feito devolve o
 * presente; o pedido feito e depois cancelado ou devolvido não.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import {
  descontoDoPresente,
  PRAZO_MAXIMO_DO_PRESENTE_DIAS,
  PRESENTE_NAO_DISPONIVEL,
  PRESENTE_SO_NA_LOJA,
  PRESENTE_SO_PARA_MEMBRO,
  presenteSemItem,
  textoDoPresenteDeDesconto,
  type ItemParaPresente,
  type PresenteDeDesconto,
  type PresenteDeDescontoNaConta,
} from "./clube-presentes-comum";
import type { FormaDeReceber } from "./loja-online-comum";
import { exigir, type Ator } from "./sessao";

export * from "./clube-presentes-comum";

type LinhaDoPresente = {
  id: number;
  nome: string;
  alvo: "produto" | "categoria";
  produto_id: number | null;
  categoria_id: number | null;
  percentual_pb: number;
  vale_ate_dia: string;
  nome_do_alvo: string;
};

/** O presente que vale agora (não encerrado e dentro do prazo), com o nome do produto ou da categoria. */
async function presentesQueValem(db: Banco, ids?: number[]): Promise<LinhaDoPresente[]> {
  return (
    await sql<LinhaDoPresente>`
      SELECT x.id, x.nome, x.alvo, x.produto_id, x.categoria_id, x.percentual_pb,
        to_char((x.vale_ate - interval '1 microsecond') AT TIME ZONE coalesce((SELECT fuso_horario FROM unidade ORDER BY id LIMIT 1), 'America/Sao_Paulo'), 'YYYY-MM-DD') AS vale_ate_dia,
        coalesce(p.nome, c.nome) AS nome_do_alvo
      FROM clube_presente_desconto x
      LEFT JOIN produto p ON p.id = x.produto_id
      LEFT JOIN categoria c ON c.id = x.categoria_id
      WHERE x.criado_em <= now() AND x.vale_ate > now()
        AND NOT EXISTS (SELECT 1 FROM clube_presente_desconto_fim f WHERE f.presente_id = x.id)
        -- O produto (e a categoria dele) ou a categoria desativados: o presente não aparece como utilizável (revisão do PR
        -- 411, B2). Voltando a ativar, ele volta (dentro do prazo).
        AND (CASE WHEN x.alvo = 'produto' THEN p.ativo AND EXISTS (SELECT 1 FROM categoria pc WHERE pc.id = p.categoria_id AND pc.ativo) ELSE c.ativo END)
        ${ids ? sql`AND x.id = ANY(${ids}::int[])` : sql``}
      ORDER BY x.vale_ate, x.id`.execute(db)
  ).rows;
}

async function clubeLigado(db: Banco): Promise<boolean> {
  return (await sql<{ ligado: boolean }>`SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()`.execute(db)).rows[0]?.ligado === true;
}

async function usadosPelaConta(db: Banco, contaId: number): Promise<Set<number>> {
  return new Set(
    (await sql<{ presente_id: number }>`SELECT presente_id FROM clube_presente_uso WHERE conta_id = ${contaId} AND desfeito_em IS NULL`.execute(db)).rows.map((r) => r.presente_id),
  );
}

const naConta = (p: LinhaDoPresente): PresenteDeDescontoNaConta => ({
  id: p.id,
  nome: p.nome,
  texto: textoDoPresenteDeDesconto({ alvo: p.alvo, percentualPb: p.percentual_pb }, p.nome_do_alvo),
  ate: p.vale_ate_dia,
});

/** Os presentes que a conta pode usar agora (membro ativo, Clube ligado, que valem e que ela ainda não usou). */
export async function presentesDaConta(db: Banco, contaId: number, membroAtivo: boolean): Promise<PresenteDeDescontoNaConta[]> {
  if (!membroAtivo || !(await clubeLigado(db))) return [];
  const usados = await usadosPelaConta(db, contaId);
  return (await presentesQueValem(db)).filter((p) => !usados.has(p.id)).map(naConta);
}

/**
 * Um presente para mostrar (o escolhido ou o usado pelo celular da mesa, H198), valendo ou não agora: o nome e o texto, com
 * o alvo e o percentual para a prévia. Nulo se não existe.
 */
export async function presenteParaMostrar(
  db: Banco,
  id: number,
): Promise<{ id: number; nome: string; texto: string; alvo: "produto" | "categoria"; produtoId: number | null; categoriaId: number | null; percentualPb: number; nomeDoAlvo: string } | null> {
  const p = (
    await sql<LinhaDoPresente>`
      SELECT x.id, x.nome, x.alvo, x.produto_id, x.categoria_id, x.percentual_pb, '' AS vale_ate_dia, coalesce(p.nome, c.nome) AS nome_do_alvo
      FROM clube_presente_desconto x LEFT JOIN produto p ON p.id = x.produto_id LEFT JOIN categoria c ON c.id = x.categoria_id
      WHERE x.id = ${id}`.execute(db)
  ).rows[0];
  if (!p) return null;
  return {
    id: p.id,
    nome: p.nome,
    texto: textoDoPresenteDeDesconto({ alvo: p.alvo, percentualPb: p.percentual_pb }, p.nome_do_alvo),
    alvo: p.alvo,
    produtoId: p.produto_id,
    categoriaId: p.categoria_id,
    percentualPb: p.percentual_pb,
    nomeDoAlvo: p.nome_do_alvo,
  };
}

/** O que o carrinho manda: só o id do presente (o desconto é do servidor). Um por pedido. */
export const esquemaPresenteDoCarrinho = z
  .object({ presenteId: z.number({ error: "Presente inválido." }).int("Presente inválido.").positive("Presente inválido.").max(2_147_483_647, "Presente inválido.") }, { error: "Presente inválido." })
  .strict();

/** O candidato do presente no "vale o maior" (ou por que não entra). */
export type PresenteNoPedido = {
  candidato: { presenteId: number; centavos: number; texto: string; nome: string } | null;
  impedimentos: string[];
  avisos: string[];
};

/**
 * O presente escolhido no carrinho: só membro ativo com o Clube ligado, só na retirada (H126), o presente que vale e que a
 * conta ainda não usou, e um item do pedido em que ele vale (a unidade de maior preço; os prêmios ficam de fora porque
 * `itens` são só os pagos). O presente indisponível ou na entrega IMPEDE o pedido (a pessoa tira ou troca para retirada);
 * o carrinho sem item em que ele vale só avisa.
 */
export async function presenteNoPedido(
  db: Banco,
  contaId: number | null,
  presenteId: number | undefined,
  receber: FormaDeReceber,
  itens: readonly ItemParaPresente[],
): Promise<PresenteNoPedido> {
  if (presenteId === undefined) return { candidato: null, impedimentos: [], avisos: [] };
  if (contaId === null) return { candidato: null, impedimentos: [PRESENTE_SO_PARA_MEMBRO], avisos: [] };
  const membro = (await sql<{ m: number | null }>`SELECT clube_membro_ativo(${contaId}) AS m`.execute(db)).rows[0]?.m ?? null;
  if (membro === null || !(await clubeLigado(db))) return { candidato: null, impedimentos: [PRESENTE_SO_PARA_MEMBRO], avisos: [] };
  if (receber !== "retirada") return { candidato: null, impedimentos: [PRESENTE_SO_NA_LOJA], avisos: [] };
  const [p] = await presentesQueValem(db, [presenteId]);
  if (!p || (await usadosPelaConta(db, contaId)).has(p.id)) return { candidato: null, impedimentos: [PRESENTE_NAO_DISPONIVEL], avisos: [] };
  const d = descontoDoPresente(itens, { alvo: p.alvo, produtoId: p.produto_id, categoriaId: p.categoria_id, percentualPb: p.percentual_pb });
  if (!d) return { candidato: null, impedimentos: [], avisos: [presenteSemItem(p.nome_do_alvo, p.alvo)] };
  const texto = textoDoPresenteDeDesconto({ alvo: p.alvo, percentualPb: p.percentual_pb }, p.nome_do_alvo);
  return { candidato: { presenteId: p.id, centavos: d.descontoCentavos, texto, nome: p.nome }, impedimentos: [], avisos: [] };
}

/** A recusa do banco ao presente no "Pagar" (usado em outro pedido agora, vencido, encerrado, ou o desconto não confere). */
export const presenteRecusado = (e: unknown): boolean => {
  if (!e || typeof e !== "object") return false;
  const x = e as { code?: unknown; hint?: unknown; constraint?: unknown };
  return (x.code === "23514" && x.hint === "presente_mudou") || (x.code === "23505" && x.constraint === "clube_presente_um_uso");
};
/** A recusa do banco ao presente num pedido de entrega (o servidor já recusa antes, na revisão). */
export const presenteNaEntregaRecusado = (e: unknown): boolean =>
  !!e && typeof e === "object" && (e as { code?: unknown }).code === "23514" && (e as { hint?: unknown }).hint === "presente_so_na_loja";

// ---------------------------------------------------------------- gestão

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const esquemaCriar = z
  .object(
    {
      nome: z
        .string({ error: "Nome do presente inválido." })
        .trim()
        .transform((v) => v.replace(/\s+/g, " "))
        .pipe(z.string().min(2, "Nome do presente: pelo menos 2 letras.").max(60, "Nome do presente: no máximo 60 letras.").refine((v) => !/\p{Cc}/u.test(v), "Nome do presente: caractere inválido.")),
      alvo: z.enum(["produto", "categoria"], { error: "Escolha se o presente vale num produto ou numa categoria." }),
      produtoId: z.number({ error: "Produto inválido." }).int("Produto inválido.").positive("Produto inválido.").max(2_147_483_647, "Produto inválido.").nullable().optional(),
      categoriaId: z.number({ error: "Categoria inválida." }).int("Categoria inválida.").positive("Categoria inválida.").max(2_147_483_647, "Categoria inválida.").nullable().optional(),
      percentualPb: z.number({ error: "Percentual inválido." }).int("Percentual inválido.").min(1, "Percentual de 0,01% a 100%.").max(10_000, "Percentual de 0,01% a 100%."),
      valeAte: z
        .string({ error: "Data inválida." })
        .regex(DIA, "Data inválida (AAAA-MM-DD).")
        .refine((v) => {
          const [a, m, d] = v.split("-").map(Number) as [number, number, number];
          const x = new Date(Date.UTC(a, m - 1, d));
          return x.getUTCFullYear() === a && x.getUTCMonth() === m - 1 && x.getUTCDate() === d;
        }, "Data inválida (AAAA-MM-DD)."),
    },
    { error: "Presente em formato inválido." },
  )
  .strict();

const esquemaEncerrar = z
  .object(
    {
      id: z.number({ error: "Presente não encontrado." }).int("Presente não encontrado.").positive("Presente não encontrado.").max(2_147_483_647, "Presente não encontrado."),
      motivo: z
        .string({ error: "Motivo inválido." })
        .trim()
        .transform((v) => v.replace(/\s+/g, " "))
        .pipe(
          z
            .string()
            .max(120, "Motivo: no máximo 120 letras.")
            .refine((v) => v.length === 0 || v.length >= 2, "Motivo: pelo menos 2 letras (ou deixe vazio).")
            .refine((v) => !/\p{Cc}/u.test(v), "Motivo: caractere inválido."),
        )
        .optional()
        .transform((v) => (v ? v : undefined)),
    },
    { error: "Pedido em formato inválido." },
  )
  .strict();

/** O banco recusou por uma regra dele (CHECK): o pedido é que está fora do formato; nunca um erro do sistema (500). */
function recusaDoBanco(e: unknown): never {
  if (e && typeof e === "object" && (e as { code?: unknown }).code === "23514") throw new ErroDeRegra("dados_invalidos", "Dados do presente fora do formato. Confira e tente de novo.");
  throw e;
}

function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const r = esquema.safeParse(dados);
  if (!r.success) throw new ErroDeRegra("dados_invalidos", [...new Set(r.error.issues.map((i) => i.message))].join(" "));
  return r.data;
}

/** Todos os presentes de desconto (os de agora primeiro), com quantos usos (só o número). */
export async function presentesDeDescontoNaGestao(db: Banco): Promise<PresenteDeDesconto[]> {
  const linhas = (
    await sql<{
      id: number;
      nome: string;
      alvo: "produto" | "categoria";
      produto_id: number | null;
      categoria_id: number | null;
      percentual_pb: number;
      vale_ate: Date;
      vale_ate_dia: string;
      criado_em: Date;
      criado_por: string;
      fim_em: Date | null;
      fim_por: string | null;
      motivo: string | null;
      nome_do_alvo: string;
      usos: number;
    }>`
      SELECT x.id, x.nome, x.alvo, x.produto_id, x.categoria_id, x.percentual_pb, x.vale_ate,
        to_char((x.vale_ate - interval '1 microsecond') AT TIME ZONE coalesce((SELECT fuso_horario FROM unidade ORDER BY id LIMIT 1), 'America/Sao_Paulo'), 'YYYY-MM-DD') AS vale_ate_dia,
        x.criado_em, uc.nome AS criado_por, f.em AS fim_em, uf.nome AS fim_por, f.motivo, coalesce(p.nome, c.nome) AS nome_do_alvo,
        (SELECT count(*)::int FROM clube_presente_uso u WHERE u.presente_id = x.id AND u.desfeito_em IS NULL) AS usos
      FROM clube_presente_desconto x
      JOIN usuario uc ON uc.id = x.criado_por
      LEFT JOIN clube_presente_desconto_fim f ON f.presente_id = x.id
      LEFT JOIN usuario uf ON uf.id = f.por
      LEFT JOIN produto p ON p.id = x.produto_id
      LEFT JOIN categoria c ON c.id = x.categoria_id
      ORDER BY (f.presente_id IS NULL AND x.vale_ate > now()) DESC, x.vale_ate DESC, x.id DESC
      LIMIT 200`.execute(db)
  ).rows;
  const agora = Date.now();
  return linhas.map((l) => ({
    id: l.id,
    nome: l.nome,
    alvo: l.alvo,
    produtoId: l.produto_id,
    categoriaId: l.categoria_id,
    nomeDoAlvo: l.nome_do_alvo,
    percentualPb: l.percentual_pb,
    valeAteDia: l.vale_ate_dia,
    criadoEm: new Date(l.criado_em).toISOString(),
    criadoPor: l.criado_por,
    situacao: l.fim_em ? "encerrado" : new Date(l.vale_ate).getTime() <= agora ? "vencido" : "valendo",
    encerradoEm: l.fim_em ? new Date(l.fim_em).toISOString() : null,
    encerradoPor: l.fim_por,
    motivo: l.motivo,
    usos: l.usos,
  }));
}

/**
 * Cria um presente de desconto (só `clube.gerenciar`). O percentual em pontos-base (nunca valor em reais: o formato nem tem
 * esse campo); o produto ou a categoria precisam existir e estar ativos; a data, de hoje (no relógio da loja) até 90 dias à
 * frente, vale até o fim desse dia. O presente nunca muda depois (é a versão que o pedido grava): para mudar, encerre e crie
 * outro. Vai para a auditoria.
 */
export async function criarPresenteDeDesconto(db: Banco, ator: Ator | null, dados: unknown): Promise<PresenteDeDesconto> {
  const quem = await exigir(db, ator, "clube.gerenciar", { tipo: "clube_presente_desconto" });
  const d = validar(esquemaCriar, dados);
  const produtoId = d.alvo === "produto" ? (d.produtoId ?? null) : null;
  const categoriaId = d.alvo === "categoria" ? (d.categoriaId ?? null) : null;
  if (d.alvo === "produto" && (produtoId === null || d.categoriaId != null)) throw new ErroDeRegra("dados_invalidos", "Escolha o produto do presente.");
  if (d.alvo === "categoria" && (categoriaId === null || d.produtoId != null)) throw new ErroDeRegra("dados_invalidos", "Escolha a categoria do presente.");
  const id = await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('clube_regras'))`.execute(trx);
    const ok = (
      await sql<{ alvo: boolean; cedo: boolean; longe: boolean }>`
        SELECT ${
          produtoId !== null
            ? sql`EXISTS (SELECT 1 FROM produto p JOIN categoria c ON c.id = p.categoria_id WHERE p.id = ${produtoId} AND p.ativo AND c.ativo)`
            : sql`EXISTS (SELECT 1 FROM categoria c WHERE c.id = ${categoriaId} AND c.ativo)`
        } AS alvo,
          ${d.valeAte}::date < hoje_na_loja() AS cedo,
          ${d.valeAte}::date > hoje_na_loja() + ${PRAZO_MAXIMO_DO_PRESENTE_DIAS}::int AS longe`.execute(trx)
    ).rows[0]!;
    if (!ok.alvo) throw new ErroDeRegra("dados_invalidos", produtoId !== null ? "Produto não encontrado ou desativado." : "Categoria não encontrada ou desativada.");
    if (ok.cedo || ok.longe) throw new ErroDeRegra("dados_invalidos", `O presente vale de hoje até no máximo ${PRAZO_MAXIMO_DO_PRESENTE_DIAS} dias à frente.`);
    const novo = (
      await sql<{ id: number }>`
        INSERT INTO clube_presente_desconto (nome, alvo, produto_id, categoria_id, percentual_pb, vale_ate, criado_por)
        VALUES (${d.nome}, ${d.alvo}, ${produtoId}, ${categoriaId}, ${d.percentualPb}, clube_fim_do_dia_na_loja(${d.valeAte}::date), ${quem.usuarioId})
        RETURNING id`.execute(trx)
    ).rows[0]!.id;
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "clube.gerenciar",
      resultado: "permitido",
      alvoTipo: "clube_presente_desconto",
      alvoId: novo,
      detalhes: { operacao: "criar", nome: d.nome, alvo: d.alvo, produtoId, categoriaId, percentualPb: d.percentualPb, valeAte: d.valeAte },
      ip: quem.ip,
    });
    return novo;
  }).catch(recusaDoBanco);
  return (await presentesDeDescontoNaGestao(db)).find((p) => p.id === id)!;
}

/**
 * Encerra um presente antes da data (só `clube.gerenciar`; motivo opcional, até 120 letras). Quem já usou não perde nada;
 * a partir daqui ninguém mais usa. Pega a trava exclusiva das regras do Clube: um "Pagar" no meio termina antes (ou vê o
 * presente encerrado e recusa sem gravar). Encerrar de novo é recusado. Vai para a auditoria.
 */
export async function encerrarPresenteDeDesconto(db: Banco, ator: Ator | null, dados: unknown): Promise<PresenteDeDesconto> {
  const quem = await exigir(db, ator, "clube.gerenciar", { tipo: "clube_presente_desconto" });
  const d = validar(esquemaEncerrar, dados);
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('clube_regras'))`.execute(trx);
    const p = (
      await sql<{ id: number; fim: boolean }>`
        SELECT x.id, EXISTS (SELECT 1 FROM clube_presente_desconto_fim f WHERE f.presente_id = x.id) AS fim FROM clube_presente_desconto x WHERE x.id = ${d.id}`.execute(trx)
    ).rows[0];
    if (!p) throw new ErroDeRegra("nao_encontrado", "Presente não encontrado.");
    if (p.fim) throw new ErroDeRegra("conflito", "Este presente já foi encerrado.");
    await sql`INSERT INTO clube_presente_desconto_fim (presente_id, por, motivo) VALUES (${d.id}, ${quem.usuarioId}, ${d.motivo ?? null})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "clube.gerenciar",
      resultado: "permitido",
      alvoTipo: "clube_presente_desconto",
      alvoId: d.id,
      detalhes: { operacao: "encerrar", motivo: d.motivo ?? null },
      ip: quem.ip,
    });
  }).catch(recusaDoBanco);
  return (await presentesDeDescontoNaGestao(db)).find((p) => p.id === d.id)!;
}
