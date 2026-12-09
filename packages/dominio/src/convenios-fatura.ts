/**
 * Fatura mensal da empresa conveniada (E21 parte 4; S9; decisão 0047): conta a receber no financeiro.
 *
 * - A ORIGEM é própria: o consumo vem dos pagamentos na forma "fatura da empresa" (o caixa marca Pago; o pedido fica pago
 *   para a loja) e dos estornos deles. Cada movimento conta no mês da loja em que aconteceu (como a competência do
 *   financeiro, decisão 0044 H2): estorno de um pedido de mês já fechado entra como crédito (negativo) no mês do estorno.
 * - Fechar o mês grava a fatura (um por convênio e mês: chave única no banco; fechar de novo devolve a mesma, sem
 *   duplicar). Só mês que já terminou. Depois de fechada, o mês não recebe mais pagamento nem estorno na fatura (o caixa e
 *   o banco recusam; trava consultiva por convênio, a mesma do caixa): o valor fechado não muda.
 * - Quitação (a empresa pagou: Pix, transferência, boleto...), por inteiro ou em partes, nunca mais do que a fatura (o banco
 *   confere com a fatura travada); estorno da quitação lançada errada, com motivo. Nada se apaga (RC-17).
 * - Ver: `financeiro.ver` (sócios, administrador e financeiro); fechar e quitar: `financeiro.gerenciar`. O gerente que não é
 *   sócio, o caixa e o supervisor são recusados (decisão 0041). Ver o extrato fica na auditoria.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { reais } from "./caixa-comum";
import {
  FORMAS_DA_QUITACAO_DA_FATURA,
  descontoDoConvenio,
  situacaoDaFatura,
  type ExtratoDaFatura,
  type FaturaNaLista,
  type FaturasDoMes,
  type FormaDaQuitacaoDaFatura,
  type LinhaDaFatura,
  type QuitacaoDaFatura,
} from "./convenios-comum";
import { agoraNaLoja } from "./convenios";
import { ErroDeRegra } from "./erros";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";

const MAIOR_ID = 2_147_483_647;
const LINHAS_NO_MAXIMO = 2000;

function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const r = esquema.safeParse(dados);
  if (!r.success) throw new ErroDeRegra("dados_invalidos", [...new Set(r.error.issues.map((i) => i.message))].join(" "));
  return r.data;
}
const id = (rotulo: string) => z.coerce.number({ error: `${rotulo} inválido.` }).int(`${rotulo} inválido.`).positive(`${rotulo} inválido.`).max(MAIOR_ID, `${rotulo} inválido.`);
const mes = z.string({ error: "Mês inválido." }).regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mês no formato 2026-12.").refine((v) => v >= "2020-01", "Mês inválido.");

async function daUnidade(db: Banco, ator: Ator | null, acao: "financeiro.ver" | "financeiro.gerenciar") {
  const quem = await exigir(db, ator, acao, { tipo: "convenio_fatura" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

/** O intervalo do mês da loja (para os índices por data). */
const intervalo = (m: string) => ({
  ini: sql`(${`${m}-01`}::date)::timestamp AT TIME ZONE u.fuso_horario`,
  fim: sql`((${`${m}-01`}::date + interval '1 month')::timestamp) AT TIME ZONE u.fuso_horario`,
});

type Movimento = { tipo: "compra" | "estorno"; em: Date; pedido_id: number; pessoa_id: number; valor: number; pagamento_id: number };

/** Os movimentos da fatura de um convênio num mês: pagamentos na fatura (+) e estornos deles (-), cada um no mês em que aconteceu. */
async function movimentosDoMes(db: Banco, convenioId: number, m: string): Promise<Movimento[]> {
  const { ini, fim } = intervalo(m);
  return (
    await sql<Movimento>`
      WITH c AS (SELECT c.id, u.fuso_horario FROM convenio c JOIN unidade u ON u.id = c.unidade_id WHERE c.id = ${convenioId})
      SELECT 'compra' AS tipo, p.em, p.pedido_id, p.convenio_pessoa_id AS pessoa_id, p.valor_centavos AS valor, p.id AS pagamento_id
      FROM c u JOIN pedido_pagamento p ON p.convenio_id = u.id WHERE p.em >= ${ini} AND p.em < ${fim}
      UNION ALL
      SELECT 'estorno', e.em, p.pedido_id, p.convenio_pessoa_id, -p.valor_centavos, p.id
      FROM c u JOIN pedido_pagamento p ON p.convenio_id = u.id JOIN pedido_pagamento_estorno e ON e.pagamento_id = p.id
      WHERE e.em >= ${ini} AND e.em < ${fim}
      ORDER BY 2, 6
      LIMIT ${LINHAS_NO_MAXIMO + 1}`.execute(db)
  ).rows;
}

const totalDe = (ms: Movimento[]) => ms.reduce((t, x) => t + x.valor, 0);
const pedidosDe = (ms: Movimento[]) => new Set(ms.filter((x) => x.tipo === "compra").map((x) => x.pedido_id)).size;

type LinhaDaFaturaFechada = { id: number; total: string; pedidos: number; em: Date; por: string; quitado: string };

async function faturaFechada(db: Banco, convenioId: number, m: string): Promise<LinhaDaFaturaFechada | undefined> {
  return (
    await sql<LinhaDaFaturaFechada>`
      SELECT f.id, f.total_centavos::text AS total, f.pedidos, f.em, u.nome AS por,
        (SELECT coalesce(sum(q.valor_centavos), 0) FROM convenio_fatura_quitacao q
          WHERE q.fatura_id = f.id AND NOT EXISTS (SELECT 1 FROM convenio_fatura_quitacao_estorno e WHERE e.quitacao_id = q.id))::text AS quitado
      FROM convenio_fatura f JOIN usuario u ON u.id = f.por WHERE f.convenio_id = ${convenioId} AND f.mes = ${m}`.execute(db)
  ).rows[0];
}

/** Empresa (o nome na versão atual) dos convênios da unidade que já tiveram "a empresa paga" ou movimento na fatura. */
async function conveniosComFatura(db: Banco, unidadeId: number): Promise<{ id: number; empresa: string }[]> {
  return (
    await sql<{ id: number; empresa: string }>`
      SELECT c.id, (SELECT v.empresa FROM convenio_versao v WHERE v.convenio_id = c.id ORDER BY v.versao DESC LIMIT 1) AS empresa
      FROM convenio c WHERE c.unidade_id = ${unidadeId}
        AND (EXISTS (SELECT 1 FROM convenio_versao v WHERE v.convenio_id = c.id AND v.quem_paga = 'empresa')
          OR EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.convenio_id = c.id))
      ORDER BY 2, 1`.execute(db)
  ).rows;
}

async function montarFatura(db: Banco, convenio: { id: number; empresa: string }, m: string, mesAtual: string): Promise<{ fatura: FaturaNaLista; movimentos: Movimento[]; fechada: LinhaDaFaturaFechada | undefined }> {
  const movimentos = await movimentosDoMes(db, convenio.id, m);
  const fechada = await faturaFechada(db, convenio.id, m);
  const consumo = totalDe(movimentos);
  const total = fechada ? Number(fechada.total) : null;
  const quitado = fechada ? Number(fechada.quitado) : 0;
  const mesAberto = m >= mesAtual;
  return {
    movimentos,
    fechada,
    fatura: {
      convenioId: convenio.id,
      empresa: convenio.empresa,
      mes: m,
      situacao: situacaoDaFatura({ mesAberto, fechada: !!fechada, totalCentavos: total ?? consumo, quitadoCentavos: quitado }),
      consumoCentavos: consumo,
      pedidos: pedidosDe(movimentos),
      pessoas: new Set(movimentos.map((x) => x.pessoa_id)).size,
      faturaId: fechada?.id ?? null,
      totalCentavos: total,
      quitadoCentavos: quitado,
      emAbertoCentavos: total === null ? Math.max(0, consumo) : Math.max(0, total - quitado),
      fechadaEm: fechada?.em.toISOString() ?? null,
    },
  };
}

/** As faturas de um mês (padrão: o mês de agora), uma por empresa com convênio pago pela empresa. */
export async function faturasDoMes(db: Banco, ator: Ator | null, dados: unknown = {}): Promise<FaturasDoMes> {
  const quem = await daUnidade(db, ator, "financeiro.ver");
  const d = validar(z.object({ mes: mes.optional() }).strict(), dados);
  const atual = (await agoraNaLoja(db, quem.unidadeId)).mes;
  const m = d.mes ?? atual;
  if (m > atual) throw new ErroDeRegra("dados_invalidos", "Esse mês ainda não chegou.");
  const faturas: FaturaNaLista[] = [];
  for (const c of await conveniosComFatura(db, quem.unidadeId)) faturas.push((await montarFatura(db, c, m, atual)).fatura);
  return { mes: m, mesAberto: m >= atual, faturas, podeGerenciar: pode(quem.cargoAtivo, "financeiro.gerenciar") };
}

async function montarExtrato(db: Banco, quem: { unidadeId: number; cargoAtivo: string | null }, convenioId: number, m: string): Promise<ExtratoDaFatura> {
  const convenio = (await conveniosComFatura(db, quem.unidadeId)).find((c) => c.id === convenioId);
  if (!convenio) throw new ErroDeRegra("nao_encontrado", "Convênio com fatura não encontrado.");
  const atual = (await agoraNaLoja(db, quem.unidadeId)).mes;
  if (m > atual) throw new ErroDeRegra("dados_invalidos", "Esse mês ainda não chegou.");
  const { fatura, movimentos, fechada } = await montarFatura(db, convenio, m, atual);
  const pedidos = [...new Set(movimentos.map((x) => x.pedido_id))];
  // Por pedido: os itens, o nome da pessoa na época e o desconto do convênio (sobre os itens que valiam quando entrou).
  const info = pedidos.length
    ? (
        await sql<{ pedido_id: number; itens: string[] | null; porcento: number | null; valor: number | null; elegivel: string | null; pessoa: string | null }>`
          SELECT x.id AS pedido_id,
            (SELECT array_agg((i.quantidade - coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0)) || 'x ' || pr.nome ORDER BY i.id)
               FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id AND r.estado = 'enviada' JOIN produto pr ON pr.id = i.produto_id
               WHERE r.pedido_id = x.id AND i.unitario_centavos IS NOT NULL) AS itens,
            d.porcento, d.valor_centavos AS valor,
            (SELECT sum(i.unitario_centavos * (e ->> 'quantidade')::int) FROM jsonb_array_elements(d.itens) e JOIN pedido_item i ON i.id = (e ->> 'itemId')::int)::text AS elegivel,
            (SELECT pv.nome FROM convenio_pessoa_versao pv WHERE pv.pessoa_id = d.convenio_pessoa_id AND pv.em <= d.em ORDER BY pv.id DESC LIMIT 1) AS pessoa
          FROM pedido x
          LEFT JOIN LATERAL (SELECT * FROM pedido_desconto y WHERE y.pedido_id = x.id AND y.tipo = 'convenio' ORDER BY y.id DESC LIMIT 1) d ON true
          WHERE x.id = ANY(${pedidos}::int[])`.execute(db)
      ).rows
    : [];
  const nomes = new Map(
    (
      await sql<{ pessoa_id: number; nome: string }>`
        SELECT DISTINCT ON (pv.pessoa_id) pv.pessoa_id, pv.nome FROM convenio_pessoa_versao pv
        WHERE pv.pessoa_id = ANY(${[...new Set(movimentos.map((x) => x.pessoa_id))]}::int[]) ORDER BY pv.pessoa_id, pv.id DESC`.execute(db)
    ).rows.map((x) => [x.pessoa_id, x.nome]),
  );
  const porPedido = new Map(info.map((x) => [x.pedido_id, x]));
  const linhas: LinhaDaFatura[] = movimentos.slice(0, LINHAS_NO_MAXIMO).map((x) => {
    const p = porPedido.get(x.pedido_id);
    const elegivel = Number(p?.elegivel ?? 0);
    const desconto = p && (p.porcento !== null || p.valor !== null) ? descontoDoConvenio(elegivel, p.porcento !== null ? { tipo: "porcento", porcento: p.porcento } : { tipo: "valor", valorCentavos: p.valor! }) : 0;
    return {
      tipo: x.tipo,
      em: x.em.toISOString(),
      pedidoId: x.pedido_id,
      pessoa: p?.pessoa ?? nomes.get(x.pessoa_id) ?? "",
      itens: (p?.itens ?? []).filter((t) => !t.startsWith("0x ")),
      descontoCentavos: x.tipo === "compra" ? desconto : 0,
      valorCentavos: x.valor,
    };
  });
  const porPessoa = new Map<number, { pessoaId: number; nome: string; pedidos: Set<number>; totalCentavos: number }>();
  for (const x of movimentos) {
    const a = porPessoa.get(x.pessoa_id) ?? { pessoaId: x.pessoa_id, nome: nomes.get(x.pessoa_id) ?? "", pedidos: new Set<number>(), totalCentavos: 0 };
    if (x.tipo === "compra") a.pedidos.add(x.pedido_id);
    a.totalCentavos += x.valor;
    porPessoa.set(x.pessoa_id, a);
  }
  const quitacoes: QuitacaoDaFatura[] = fechada
    ? (
        await sql<{ id: number; forma: FormaDaQuitacaoDaFatura; valor: string; recebido_em: string; observacao: string | null; por: string; em: Date; e_motivo: string | null; e_por: string | null; e_em: Date | null }>`
          SELECT q.id, q.forma, q.valor_centavos::text AS valor, to_char(q.recebido_em, 'YYYY-MM-DD') AS recebido_em, q.observacao, u.nome AS por, q.em,
            e.motivo AS e_motivo, ue.nome AS e_por, e.em AS e_em
          FROM convenio_fatura_quitacao q JOIN usuario u ON u.id = q.por
          LEFT JOIN convenio_fatura_quitacao_estorno e ON e.quitacao_id = q.id LEFT JOIN usuario ue ON ue.id = e.por
          WHERE q.fatura_id = ${fechada.id} ORDER BY q.id`.execute(db)
      ).rows.map((q) => ({
        id: q.id,
        forma: q.forma,
        valorCentavos: Number(q.valor),
        recebidoEm: q.recebido_em,
        observacao: q.observacao,
        por: q.por,
        em: q.em.toISOString(),
        estorno: q.e_em ? { motivo: q.e_motivo!, por: q.e_por!, em: q.e_em.toISOString() } : null,
      }))
    : [];
  return {
    ...fatura,
    porPessoa: [...porPessoa.values()].map((x) => ({ pessoaId: x.pessoaId, nome: x.nome, pedidos: x.pedidos.size, totalCentavos: x.totalCentavos })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    linhas,
    quitacoes,
    fechadaPor: fechada?.por ?? null,
    podeGerenciar: pode(quem.cargoAtivo, "financeiro.gerenciar"),
  };
}

const esquemaExtrato = z.object({ convenioId: id("Convênio"), mes }).strict();

/** O extrato da fatura de uma empresa num mês: por pessoa e por pedido, e as quitações. A leitura fica na auditoria. */
export async function extratoDaFatura(db: Banco, ator: Ator | null, dados: unknown): Promise<ExtratoDaFatura> {
  const quem = await daUnidade(db, ator, "financeiro.ver");
  const d = validar(esquemaExtrato, dados);
  const e = await montarExtrato(db, quem, d.convenioId, d.mes);
  await auditar(db, { usuarioId: quem.usuarioId, acao: "financeiro.ver", resultado: "permitido", alvoTipo: "convenio_fatura", alvoId: d.convenioId, detalhes: { operacao: "ver_fatura_convenio", mes: d.mes }, ip: quem.ip });
  return e;
}

/**
 * Fecha a fatura do mês (só mês que já terminou): grava o total e o número de pedidos. Idempotente: fechar de novo (toque
 * duplo, duas pessoas) devolve a mesma fatura, sem duplicar (chave única convênio + mês e trava por convênio).
 */
export async function fecharFatura(db: Banco, ator: Ator | null, dados: unknown): Promise<ExtratoDaFatura> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar");
  const d = validar(esquemaExtrato, dados);
  const convenio = (await conveniosComFatura(db, quem.unidadeId)).find((c) => c.id === d.convenioId);
  if (!convenio) throw new ErroDeRegra("nao_encontrado", "Convênio com fatura não encontrado.");
  if (d.mes >= (await agoraNaLoja(db, quem.unidadeId)).mes) throw new ErroDeRegra("conflito", "O mês ainda não terminou: a fatura fecha depois do último dia.");
  await db.transaction().execute(async (trx) => {
    // A mesma trava do pagamento e do estorno na fatura (caixa-conta.ts, travarMesDoConvenio).
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`convenio_fatura:${d.convenioId}`}))`.execute(trx);
    if (await faturaFechada(trx, d.convenioId, d.mes)) return;
    const ms = await movimentosDoMes(trx, d.convenioId, d.mes);
    if (ms.length > LINHAS_NO_MAXIMO) throw new ErroDeRegra("conflito", "Fatura grande demais para fechar por aqui: fale com o suporte.");
    const total = totalDe(ms);
    await sql`INSERT INTO convenio_fatura (convenio_id, mes, total_centavos, pedidos, por) VALUES (${d.convenioId}, ${d.mes}, ${total}, ${pedidosDe(ms)}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "financeiro.gerenciar",
      resultado: "permitido",
      alvoTipo: "convenio_fatura",
      alvoId: d.convenioId,
      detalhes: { operacao: "fechar_fatura_convenio", mes: d.mes, totalCentavos: total, pedidos: pedidosDe(ms) },
      ip: quem.ip,
    });
  });
  return montarExtrato(db, quem, d.convenioId, d.mes);
}

const esquemaQuitar = z
  .object({
    faturaId: id("Fatura"),
    forma: z.enum(FORMAS_DA_QUITACAO_DA_FATURA, { error: "Escolha como a empresa pagou." }),
    valorCentavos: z.number({ error: "Valor inválido." }).int("Valor inválido.").min(1, "Digite o valor recebido.").max(100_000_000_000, "Valor grande demais."),
    recebidoEm: z.iso.date({ error: "Data do recebimento inválida." }).refine((v) => v >= "2020-01-01", "Data do recebimento inválida."),
    observacao: z
      .string()
      .trim()
      .max(200, "Observação: no máximo 200 letras.")
      .refine((v) => !/\p{Cc}/u.test(v), "Observação com caractere inválido.")
      .nullish()
      .transform((v) => (v ? v : null)),
    chave: z.string().min(8).max(100).regex(/^[\x20-\x7e]+$/, "Chave inválida."),
  })
  .strict();

async function faturaDaUnidade(db: Banco, unidadeId: number, faturaId: number): Promise<{ convenio_id: number; mes: string }> {
  const f = (
    await sql<{ convenio_id: number; mes: string }>`SELECT f.convenio_id, f.mes FROM convenio_fatura f JOIN convenio c ON c.id = f.convenio_id WHERE f.id = ${faturaId} AND c.unidade_id = ${unidadeId}`.execute(db)
  ).rows[0];
  if (!f) throw new ErroDeRegra("nao_encontrado", "Fatura não encontrada.");
  return f;
}

/** Registra que a empresa pagou a fatura (inteira ou parte). Nunca mais do que falta; toque duplo não duplica (chave). */
export async function quitarFatura(db: Banco, ator: Ator | null, dados: unknown): Promise<ExtratoDaFatura> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar");
  const d = validar(esquemaQuitar, dados);
  const f = await faturaDaUnidade(db, quem.unidadeId, d.faturaId);
  const hoje = (await agoraNaLoja(db, quem.unidadeId)).data;
  if (d.recebidoEm > hoje) throw new ErroDeRegra("dados_invalidos", "A data do recebimento não pode ser depois de hoje.");
  const repetida = (await sql<{ fatura_id: number; por: number }>`SELECT fatura_id, por FROM convenio_fatura_quitacao WHERE chave = ${d.chave}`.execute(db)).rows[0];
  if (repetida) {
    if (repetida.fatura_id !== d.faturaId || repetida.por !== quem.usuarioId) throw new ErroDeRegra("conflito", "Chave já usada.");
    return montarExtrato(db, quem, f.convenio_id, f.mes);
  }
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`convenio_fatura:${f.convenio_id}`}))`.execute(trx);
    if ((await sql`SELECT 1 FROM convenio_fatura_quitacao WHERE chave = ${d.chave}`.execute(trx)).rows.length) return;
    const atual = (await faturaFechada(trx, f.convenio_id, f.mes))!;
    const falta = Number(atual.total) - Number(atual.quitado);
    if (falta <= 0) throw new ErroDeRegra("conflito", "Esta fatura não tem nada a receber.");
    if (d.valorCentavos > falta) throw new ErroDeRegra("conflito", `O valor é maior do que falta receber (${reais(falta)}).`);
    await sql`INSERT INTO convenio_fatura_quitacao (fatura_id, forma, valor_centavos, recebido_em, observacao, chave, por)
      VALUES (${d.faturaId}, ${d.forma}, ${d.valorCentavos}, ${d.recebidoEm}::date, ${d.observacao}, ${d.chave}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "financeiro.gerenciar",
      resultado: "permitido",
      alvoTipo: "convenio_fatura",
      alvoId: f.convenio_id,
      detalhes: { operacao: "quitar_fatura_convenio", faturaId: d.faturaId, mes: f.mes, forma: d.forma, valorCentavos: d.valorCentavos, faltavaCentavos: falta, recebidoEm: d.recebidoEm },
      ip: quem.ip,
    });
  });
  return montarExtrato(db, quem, f.convenio_id, f.mes);
}

const esquemaEstorno = z
  .object({
    quitacaoId: id("Quitação"),
    motivo: z
      .string({ error: "Escreva o motivo." })
      .trim()
      .min(3, "Motivo: escreva pelo menos 3 letras.")
      .max(200, "Motivo: no máximo 200 letras.")
      .refine((v) => !/\p{Cc}/u.test(v), "Motivo com caractere inválido."),
  })
  .strict();

/** Estorna uma quitação da fatura lançada errada (o registro fica; o valor volta a faltar). Uma vez só. */
export async function estornarQuitacaoDaFatura(db: Banco, ator: Ator | null, dados: unknown): Promise<ExtratoDaFatura> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar");
  const d = validar(esquemaEstorno, dados);
  const q = (await sql<{ fatura_id: number; valor: string; forma: string }>`SELECT fatura_id, valor_centavos::text AS valor, forma FROM convenio_fatura_quitacao WHERE id = ${d.quitacaoId}`.execute(db)).rows[0];
  if (!q) throw new ErroDeRegra("nao_encontrado", "Quitação não encontrada.");
  const f = await faturaDaUnidade(db, quem.unidadeId, q.fatura_id);
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`convenio_fatura:${f.convenio_id}`}))`.execute(trx);
    if ((await sql`SELECT 1 FROM convenio_fatura_quitacao_estorno WHERE quitacao_id = ${d.quitacaoId}`.execute(trx)).rows.length)
      throw new ErroDeRegra("conflito", "Esta quitação já foi estornada.");
    await sql`INSERT INTO convenio_fatura_quitacao_estorno (quitacao_id, motivo, por) VALUES (${d.quitacaoId}, ${d.motivo}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "financeiro.gerenciar",
      resultado: "permitido",
      alvoTipo: "convenio_fatura",
      alvoId: f.convenio_id,
      detalhes: { operacao: "estornar_quitacao_fatura_convenio", quitacaoId: d.quitacaoId, mes: f.mes, forma: q.forma, valorCentavos: Number(q.valor), motivo: d.motivo },
      ip: quem.ip,
    });
  });
  return montarExtrato(db, quem, f.convenio_id, f.mes);
}
