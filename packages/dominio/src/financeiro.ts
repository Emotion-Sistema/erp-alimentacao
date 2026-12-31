/**
 * Financeiro básico (E21 parte 1; RC-15 critérios 2, 3 e 5; RC-13 §3a; decisão 0044).
 *
 * Lançamentos vindos do fechamento, sem digitação:
 * - O fechamento conferido (pelo sistema ou pelo gerente) gera o evento `caixa.fechamento_conferido` na outbox (decisão
 *   0039). O worker (`lancarFechamentosConferidos`) lê esse evento e grava UM lançamento com origem no fechamento: as
 *   linhas por dia de competência (o dia da loja em que o dinheiro entrou ou saiu), tipo, forma de pagamento, bandeira e
 *   canal. A conta é a mesma do relatório do fechamento: o recebido bruto da sessão, os estornos feitos nela (negativos),
 *   as quitações da conta do funcionário, os estornos delas e a diferença apurada (sobra ou falta do dinheiro).
 * - Idempotente: o mesmo fechamento lançado de novo (evento repetido, reprocessado, dois workers) não duplica. Quem lança
 *   compara o que a origem diz com o que já está lançado e grava só a diferença: na primeira vez, o original (versão 1);
 *   sem diferença, nada. A chave única (origem, versão) no banco garante um lançamento só por versão.
 * - Nada se apaga (RC-17): se a origem mudar (correção), entra uma versão nova só com a diferença (compensação), com
 *   motivo. Hoje um fechamento conferido não muda (decisão 0039), então a compensação fica pronta para as correções que
 *   vierem (e para o dia da sorveteria, outra origem: `lancarOrigem`).
 * - Fechamento não conferido não entra (o banco também recusa): a tela mostra "esperando conferência".
 *
 * Contas a receber dos funcionários: só leitura da conta do funcionário da E17 (a mesma fonte, sem duplicar), com o
 * fechamento do mês, o desligado com saldo em destaque e o aviso ao gerente acima de um valor (worker).
 *
 * Permissões (matriz, sem ação nova): faturamento com `faturamento.ver`; contas a receber com `financeiro.ver`; o limite
 * do aviso com `caixa.configurar` (o gerente define, RC-13 §3a). Gerente que não é sócio, caixa e supervisor: recusados.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { CARGOS_AVISADOS_DA_TOLERANCIA, reais, type ExtratoDoFuncionario, type FormaDePagamento } from "./caixa-comum";
import { extratoDoFuncionario } from "./caixa-funcionario";
import { ErroDeRegra } from "./erros";
import { alertarRegistroInvalido } from "./operacao";
import { CONSUMIDOR_DO_FINANCEIRO, DESDE_DA_VOLTA, FALHAS_DO_FINANCEIRO_NO_MAXIMO, FECHAMENTO_A_LANCAR } from "./financeiro-fila";
/** Erros seguidos de um evento antes de desistir e alertar (contados desde a volta, se houve: financeiro-fila.ts). */
export { FALHAS_DO_FINANCEIRO_NO_MAXIMO };
import { anotarFalhaDoEvento, textoDoErro } from "./outbox-falha";
import { ItensComErro } from "./itens-com-erro";
import {
  CANAIS_DO_LANCAMENTO,
  CANAIS_SEM_CAIXA,
  DATA_MINIMA_DO_FATURAMENTO,
  NOME_DO_CANAL_SEM_CAIXA,
  DIAS_MAXIMOS_DO_FATURAMENTO,
  LIMITE_DO_AVISO_PADRAO,
  ORIGEM_NO_MAXIMO,
  TIPOS_DE_LINHA,
  type CanalDoFaturamento,
  type CanalDoLancamento,
  type ContaAReceber,
  type ContasAReceber,
  type DiaDoFaturamento,
  type Faturamento,
  type CanalSemCaixa,
  type DiaSemCaixaEsperando,
  type DiaSemCaixaLancado,
  type FechamentoEsperando,
  type FechamentoLancado,
  type FormaDoFaturamento,
  type LinhaDoLancamento,
  type OrigemDoFaturamento,
  type OrigemDoLancamento,
  type TipoDeLinha,
  type TotaisDoFaturamento,
} from "./financeiro-comum";
import { pode } from "./permissoes";
import { resultadoDaSorveteria } from "./sorveteria-leitura";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

export * from "./financeiro-comum";

const MAIOR_ID = 2_147_483_647;
const CONSUMIDOR = CONSUMIDOR_DO_FINANCEIRO;
const LOTE = 200;

const chaveDaLinha = (l: Pick<LinhaDoLancamento, "competencia" | "tipo" | "forma" | "bandeira" | "canal">) => [l.competencia, l.tipo, l.forma, l.bandeira ?? "", l.canal ?? ""].join("|");

// ---------------------------------------------------------------- lançar

type LinhaSql = { competencia: string; tipo: TipoDeLinha; forma: FormaDePagamento; bandeira: string | null; canal: CanalDoLancamento | null; quantidade: string; valor: string };
const daLinhaSql = (x: LinhaSql): LinhaDoLancamento => ({
  competencia: x.competencia,
  tipo: x.tipo,
  forma: x.forma,
  bandeira: x.bandeira,
  canal: x.canal,
  quantidade: Number(x.quantidade),
  valorCentavos: Number(x.valor),
});

/**
 * O que o fechamento diz, em linhas (a mesma conta do relatório do fechamento): pagamentos recebidos na sessão (bruto),
 * estornos feitos nela, quitações e estornos de quitação, e a diferença apurada. Competência = o dia da loja em que cada
 * coisa aconteceu (o fechamento, para a diferença). Depois de fechada, a sessão não recebe mais nada (travas da E17).
 */
export async function linhasDoFechamento(db: Banco, sessaoId: number): Promise<LinhaDoLancamento[]> {
  const dia = (col: string) => sql`to_char((${sql.ref(col)} AT TIME ZONE s.fuso)::date, 'YYYY-MM-DD')`;
  const canal = sql`CASE WHEN x.canal = 'delivery' THEN 'delivery' ELSE x.tipo END`;
  const r = await sql<LinhaSql>`
    WITH s AS (SELECT cs.id, u.fuso_horario AS fuso, cs.fechada_em FROM caixa_sessao cs JOIN unidade u ON u.id = cs.unidade_id WHERE cs.id = ${sessaoId})
    SELECT ${dia("p.em")} AS competencia, 'venda' AS tipo, p.forma, p.bandeira, ${canal} AS canal,
      count(*)::text AS quantidade, sum(p.valor_centavos)::text AS valor
    FROM s JOIN pedido_pagamento p ON p.sessao_id = s.id JOIN pedido x ON x.id = p.pedido_id
    GROUP BY 1, 2, 3, 4, 5
    UNION ALL
    SELECT ${dia("e.em")}, 'estorno_venda', p.forma, p.bandeira, ${canal}, count(*)::text, (-sum(p.valor_centavos))::text
    FROM s JOIN pedido_pagamento_estorno e ON e.sessao_id = s.id JOIN pedido_pagamento p ON p.id = e.pagamento_id JOIN pedido x ON x.id = p.pedido_id
    GROUP BY 1, 2, 3, 4, 5
    UNION ALL
    SELECT ${dia("q.em")}, 'quitacao_funcionario', q.forma, q.bandeira, NULL, count(*)::text, sum(q.valor_centavos)::text
    FROM s JOIN funcionario_conta_quitacao q ON q.sessao_id = s.id
    GROUP BY 1, 2, 3, 4, 5
    UNION ALL
    SELECT ${dia("e.em")}, 'estorno_quitacao', q.forma, q.bandeira, NULL, count(*)::text, (-sum(q.valor_centavos))::text
    FROM s JOIN funcionario_quitacao_estorno e ON e.sessao_id = s.id JOIN funcionario_conta_quitacao q ON q.id = e.quitacao_id
    GROUP BY 1, 2, 3, 4, 5
    UNION ALL
    SELECT ${dia("s.fechada_em")}, 'diferenca_caixa', 'dinheiro', NULL, NULL, '1', a.diferenca_centavos::text
    FROM s JOIN caixa_apuracao a ON a.sessao_id = s.id WHERE a.diferenca_centavos <> 0
    ORDER BY 1, 2, 3, 4, 5`.execute(db);
  return r.rows.map(daLinhaSql);
}

export type ResultadoDoLancamento = { lancamentoId: number | null; versao: number | null; criado: boolean };

const esquemaOrigem = z
  .object({
    unidadeId: z.number().int().positive().max(MAIOR_ID),
    origemTipo: z.enum(["caixa_fechamento", "sorveteria_dia"]),
    origemId: z.string().regex(/^[0-9A-Za-z_-]{1,60}$/),
    eventoId: z.string().regex(/^\d{1,19}$/).nullable().optional(),
    motivo: z.string().trim().min(3).max(300).optional(),
    linhas: z
      .array(
        z
          .object({
            competencia: z.iso.date().refine((v) => v >= DATA_MINIMA_DO_FATURAMENTO),
            tipo: z.enum(TIPOS_DE_LINHA),
            forma: z.enum(["dinheiro", "pix", "debito", "credito", "vale_refeicao", "vale_alimentacao", "conta_funcionario", "fatura_empresa"]),
            bandeira: z.string().min(2).max(30).nullable(),
            canal: z.enum(["mesa", "balcao", "retirada", "delivery", "sorveteria"]).nullable(),
            quantidade: z.number().int(),
            valorCentavos: z.number().int().refine((v) => Number.isSafeInteger(v)),
          })
          .strict(),
      )
      .max(5000),
  })
  .strict();

/**
 * Lança uma origem (o fechamento do caixa; depois, o dia da sorveteria), dentro da transação `trx`: compara as linhas que
 * a origem diz com o que já está lançado e grava só a diferença. Primeira vez: o original (versão 1). Sem diferença:
 * nada (idempotente). Com diferença: compensação (versão seguinte, com motivo). Uma origem por vez (trava consultiva);
 * a chave única (origem, versão) é a garantia final no banco.
 *
 * USO INTERNO, SEM PERMISSÃO: só o worker (e a parte da sorveteria) chamam. Nenhuma rota pode chamar esta função nem
 * `lancarOrigem`, `lancarFechamento` ou `lancarFechamentosConferidos` (o teste `financeiro-rotas.teste.ts` confere).
 */
export async function lancarOrigemNa(
  trx: Banco,
  dados: { unidadeId: number; origemTipo: OrigemDoLancamento; origemId: string; eventoId?: string | null; motivo?: string; linhas: LinhaDoLancamento[] },
): Promise<ResultadoDoLancamento> {
  const d = validar(esquemaOrigem, dados);
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_lancamento:${d.origemTipo}:${d.origemId}`}))`.execute(trx);
  const ja = (
    await sql<LinhaSql & { versao: number }>`
      SELECT to_char(l.competencia, 'YYYY-MM-DD') AS competencia, l.tipo, l.forma, l.bandeira, l.canal,
        sum(l.quantidade)::text AS quantidade, sum(l.valor_centavos)::text AS valor, max(f.versao) AS versao
      FROM fin_lancamento f JOIN fin_lancamento_linha l ON l.lancamento_id = f.id
      WHERE f.origem_tipo = ${d.origemTipo} AND f.origem_id = ${d.origemId}
      GROUP BY 1, 2, 3, 4, 5`.execute(trx)
  ).rows;
  const ultima = (await sql<{ v: number | null }>`SELECT max(versao) AS v FROM fin_lancamento WHERE origem_tipo = ${d.origemTipo} AND origem_id = ${d.origemId}`.execute(trx)).rows[0]!.v ?? 0;
  // Diferença por chave: o que a origem diz menos o que já foi lançado.
  const saldo = new Map<string, LinhaDoLancamento>();
  for (const l of d.linhas) {
    const k = chaveDaLinha(l);
    const a = saldo.get(k);
    saldo.set(k, a ? { ...a, quantidade: a.quantidade + l.quantidade, valorCentavos: a.valorCentavos + l.valorCentavos } : { ...l });
  }
  for (const x of ja.map(daLinhaSql)) {
    const k = chaveDaLinha(x);
    const a = saldo.get(k) ?? { ...x, quantidade: 0, valorCentavos: 0 };
    saldo.set(k, { ...a, quantidade: a.quantidade - x.quantidade, valorCentavos: a.valorCentavos - x.valorCentavos });
  }
  const novas = [...saldo.values()].filter((l) => l.quantidade !== 0 || l.valorCentavos !== 0);
  if (novas.length === 0 && ultima > 0) {
    const o = (await sql<{ id: string }>`SELECT id::text AS id FROM fin_lancamento WHERE origem_tipo = ${d.origemTipo} AND origem_id = ${d.origemId} AND versao = 1`.execute(trx)).rows[0];
    return { lancamentoId: o ? Number(o.id) : null, versao: null, criado: false };
  }
  const versao = ultima + 1;
  const motivo = versao === 1 ? null : (d.motivo ?? "A origem mudou depois do lançamento: entra só a diferença.");
  const cab = (
    await sql<{ id: string }>`
      INSERT INTO fin_lancamento (unidade_id, origem_tipo, origem_id, versao, natureza, evento_id, motivo)
      VALUES (${d.unidadeId}, ${d.origemTipo}, ${d.origemId}, ${versao}, ${versao === 1 ? "original" : "compensacao"}, ${d.eventoId ?? null}::bigint, ${motivo})
      RETURNING id::text AS id`.execute(trx)
  ).rows[0]!;
  for (const l of novas)
    await sql`INSERT INTO fin_lancamento_linha (lancamento_id, competencia, tipo, forma, bandeira, canal, quantidade, valor_centavos)
      VALUES (${cab.id}::bigint, ${l.competencia}::date, ${l.tipo}, ${l.forma}, ${l.bandeira}, ${l.canal}, ${l.quantidade}, ${l.valorCentavos})`.execute(trx);
  return { lancamentoId: Number(cab.id), versao, criado: true };
}

/** `lancarOrigemNa` na própria transação. */
export async function lancarOrigem(db: Banco, dados: Parameters<typeof lancarOrigemNa>[1]): Promise<ResultadoDoLancamento> {
  return db.transaction().execute((trx) => lancarOrigemNa(trx, dados));
}

/** Lança (ou confere de novo) um fechamento conferido. Não conferido: recusado (e o banco também recusa). */
async function lancarFechamentoNa(trx: Banco, sessaoId: number, eventoId: string | null): Promise<ResultadoDoLancamento> {
  const s = (
    await sql<{ unidade_id: number; conferido: boolean }>`
      SELECT s.unidade_id, EXISTS (SELECT 1 FROM caixa_conferencia c WHERE c.sessao_id = s.id) AS conferido
      FROM caixa_sessao s WHERE s.id = ${sessaoId}`.execute(trx)
  ).rows[0];
  if (!s) throw new ErroDeRegra("nao_encontrado", "Fechamento não encontrado.");
  if (!s.conferido) throw new ErroDeRegra("conflito", "O fechamento ainda não foi conferido: não entra no financeiro.");
  return lancarOrigemNa(trx, { unidadeId: s.unidade_id, origemTipo: "caixa_fechamento", origemId: String(sessaoId), eventoId, linhas: await linhasDoFechamento(trx, sessaoId) });
}

export async function lancarFechamento(db: Banco, sessaoId: number, eventoId: string | null = null): Promise<ResultadoDoLancamento> {
  if (!Number.isInteger(sessaoId) || sessaoId < 1 || sessaoId > MAIOR_ID) throw new ErroDeRegra("dados_invalidos", "Fechamento inválido.");
  return db.transaction().execute((trx) => lancarFechamentoNa(trx, sessaoId, eventoId));
}

/**
 * Worker: lança os fechamentos conferidos que ainda não estão no financeiro (todos, de qualquer data: o financeiro não
 * pode perder nenhum), do mais antigo para o mais novo, um por transação. Dois workers juntos: cada evento fica travado
 * por quem o pegou (SKIP LOCKED) e o lançamento confere de novo, sob a trava da origem. Evento com erro volta depois de
 * 2, 4, 8, 16 s; no 5º erro, desiste e alerta os sócios, o administrador e o financeiro. O evento com o número do fechamento
 * inválido também conta tentativa (`sessaoId` nulo): não fica para sempre na frente da fila, segurando os outros.
 */
export async function lancarFechamentosConferidos(db: Banco, opcoes: { limite?: number } = {}): Promise<{ lancados: number; falhas: number; desistidos: number }> {
  const limite = Math.min(opcoes.limite ?? LOTE, LOTE);
  const r = { lancados: 0, falhas: 0, desistidos: 0 };
  const pular: string[] = [];
  for (let i = 0; i < limite; i++) {
    let evento = null as { id: string; sessaoId: number | null } | null;
    let achou = false as boolean;
    try {
      await db.transaction().execute(async (trx) => {
        const e = (
          await sql<{ id: string; agregado_id: string }>`
            SELECT e.id::text AS id, e.agregado_id FROM outbox_evento e
            -- O caixa ainda não conferido espera a conferência; o desistido antes dela volta, com as tentativas contadas desde a
            -- conferência (financeiro-fila.ts).
            WHERE ${FECHAMENTO_A_LANCAR}
              AND NOT (e.id = ANY(${pular}::bigint[]))
              AND coalesce((SELECT max(f.em) + make_interval(secs => 2 ^ count(*)) FROM outbox_falha f
                            WHERE f.consumidor = ${CONSUMIDOR} AND f.evento_id = e.id AND f.em > coalesce(${DESDE_DA_VOLTA}, '-infinity')), '-infinity')
                  <= clock_timestamp()
            ORDER BY e.id LIMIT 1
            FOR UPDATE OF e SKIP LOCKED`.execute(trx)
        ).rows[0];
        if (!e) return;
        achou = true;
        const sessaoId = /^\d{1,10}$/.test(e.agregado_id) && Number(e.agregado_id) <= MAIOR_ID ? Number(e.agregado_id) : null;
        evento = { id: e.id, sessaoId };
        if (sessaoId === null) throw new Error(`Evento ${e.id} com fechamento inválido.`);
        const feito = await lancarFechamentoNa(trx, sessaoId, e.id);
        await sql`INSERT INTO outbox_tratado (consumidor, evento_id, resultado) VALUES (${CONSUMIDOR}, ${e.id}::bigint, 'entregue')
          ON CONFLICT (consumidor, evento_id) DO NOTHING`.execute(trx);
        if (feito.criado) r.lancados++;
      });
    } catch (erro) {
      if (!achou || evento === null) throw erro; // nem achou o evento (banco fora?): o worker registra e tenta de novo
      r.falhas++;
      pular.push((evento as { id: string }).id);
      if (await registrarFalha(db, evento, erro)) r.desistidos++;
      continue;
    }
    if (!achou) break;
  }
  return r;
}

async function registrarFalha(db: Banco, evento: { id: string; sessaoId: number | null }, erro: unknown): Promise<boolean> {
  // A volta do evento desistido antes da conferência (financeiro-fila.ts): as tentativas contam de novo desde a conferência.
  const desde = (await sql<{ desde: string | null }>`SELECT ${DESDE_DA_VOLTA}::text AS desde FROM outbox_evento e WHERE e.id = ${evento.id}::bigint`.execute(db)).rows[0]?.desde ?? null;
  return anotarFalhaDoEvento(db, { consumidor: CONSUMIDOR, eventoId: evento.id, erro: textoDoErro(erro), maximo: FALHAS_DO_FINANCEIRO_NO_MAXIMO, desde }, async (trx) => {
    const u = evento.sessaoId === null ? undefined : (await sql<{ unidade_id: number }>`SELECT unidade_id FROM caixa_sessao WHERE id = ${evento.sessaoId}`.execute(trx)).rows[0];
    // Número inválido ou de um caixa que não existe: sem loja para avisar, o alerta vai a quem cuida da operação.
    if (!u)
      await alertarRegistroInvalido(trx, { tipo: "operacao.evento_financeiro", oQue: "Um fechamento de caixa conferido não entrou no financeiro", eventoId: evento.id });
    else
      await criarAlerta(trx, {
        unidadeId: u.unidade_id,
        paraCargos: ["dono", "gerente_geral", "administrador", "financeiro"],
        tipo: "financeiro.lancamento_falhou",
        prioridade: "urgente",
        texto: `O fechamento ${evento.sessaoId} não entrou no financeiro (${FALHAS_DO_FINANCEIRO_NO_MAXIMO} tentativas com erro). Chame o suporte.`,
        dados: { eventoId: evento.id, sessaoId: evento.sessaoId },
      });
  });
}

// ---------------------------------------------------------------- faturamento (leitura)

const data = z.iso.date({ error: "Data em formato inválido (use AAAA-MM-DD)." });
const esquemaPeriodo = z
  .object({ de: data, ate: data })
  .strict()
  .superRefine((d, ctx) => {
    if (d.de < DATA_MINIMA_DO_FATURAMENTO) return ctx.addIssue({ code: "custom", message: "A data inicial não pode ser antes de 01/01/2020." });
    if (d.de > d.ate) return ctx.addIssue({ code: "custom", message: "A data inicial vem antes da final." });
    const dias = (Date.parse(d.ate) - Date.parse(d.de)) / 86_400_000 + 1;
    if (dias > DIAS_MAXIMOS_DO_FATURAMENTO) ctx.addIssue({ code: "custom", message: `Período de no máximo ${DIAS_MAXIMOS_DO_FATURAMENTO} dias.` });
  });

async function daUnidade(db: Banco, ator: Ator | null, acao: "faturamento.ver" | "financeiro.ver", alvo: string) {
  const quem = await exigir(db, ator, acao, { tipo: alvo });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

type LinhaDoPeriodo = LinhaSql & { origem_tipo: OrigemDoLancamento; origem_id: string };

const ehFaturamento = (t: TipoDeLinha) => t === "venda" || t === "estorno_venda";
const ehQuitacao = (t: TipoDeLinha) => t === "quitacao_funcionario" || t === "estorno_quitacao";

/** O canal do dia sem caixa de uma origem ("1-2026-12-30-totem" é do totem); nulo nas outras origens. */
const canalSemCaixaDa = (origemTipo: OrigemDoLancamento, origemId: string): CanalSemCaixa | null =>
  origemTipo === "sem_caixa_dia" ? (origemId.endsWith("-totem") ? "totem" : "online") : null;

/**
 * Soma as linhas lançadas em totais (a mesma conta para o período inteiro, um dia, um fechamento ou um dia sem caixa). Com
 * `semCaixa` (o canal do dia sem caixa da linha), o recebido se divide entre os caixas, a loja online e o totem.
 */
export function totaisDasLinhas(linhas: readonly (Pick<LinhaDoLancamento, "tipo" | "forma" | "valorCentavos"> & { semCaixa?: CanalSemCaixa | null })[]): TotaisDoFaturamento {
  let vendas = 0;
  let estornos = 0;
  let naConta = 0;
  let naFatura = 0;
  let quitacoes = 0;
  let diferenca = 0;
  let online = 0;
  let totem = 0;
  for (const l of linhas) {
    if (l.tipo === "venda") vendas += l.valorCentavos;
    if (l.tipo === "estorno_venda") estornos += l.valorCentavos;
    if (ehFaturamento(l.tipo) && l.forma === "conta_funcionario") naConta += l.valorCentavos;
    // Convênio (decisão 0047): vendido na fatura da empresa; o dinheiro vem quando a empresa paga a fatura.
    if (ehFaturamento(l.tipo) && l.forma === "fatura_empresa") naFatura += l.valorCentavos;
    if (ehQuitacao(l.tipo)) quitacoes += l.valorCentavos;
    if (l.tipo === "diferenca_caixa") diferenca += l.valorCentavos;
    // Sem caixa (E30 PR 10): o que o provedor recebeu (Pix e cartão), menos as devoluções; a fatura do convênio online, não.
    if (l.semCaixa && ehFaturamento(l.tipo) && l.forma !== "fatura_empresa" && l.forma !== "conta_funcionario") {
      if (l.semCaixa === "online") online += l.valorCentavos;
      else totem += l.valorCentavos;
    }
  }
  const faturamento = vendas + estornos;
  const recebido = faturamento - naConta - naFatura + quitacoes + diferenca;
  return {
    faturamentoCentavos: faturamento,
    vendasCentavos: vendas,
    estornosCentavos: estornos,
    naContaCentavos: naConta,
    naFaturaCentavos: naFatura,
    quitacoesCentavos: quitacoes,
    diferencaCentavos: diferenca,
    recebidoCentavos: recebido,
    nosCaixasCentavos: recebido - online - totem,
    onlineCentavos: online,
    totemCentavos: totem,
  };
}

/**
 * Faturamento do período (dias inteiros da loja), só com o que já entrou no financeiro: por forma e bandeira, por canal,
 * por dia e por fechamento. A sorveteria 60 Sabores vem à parte (`sorveteria`), sem se misturar com a casa. Os fechamentos do período que ainda esperam conferência (ou o lançamento) vêm à parte.
 */
export async function faturamentoDoPeriodo(db: Banco, ator: Ator | null, dados: unknown): Promise<Faturamento> {
  const quem = await daUnidade(db, ator, "faturamento.ver", "financeiro_faturamento");
  const p = validar(esquemaPeriodo, dados);
  const linhas = (
    await sql<LinhaDoPeriodo>`
      SELECT to_char(l.competencia, 'YYYY-MM-DD') AS competencia, l.tipo, l.forma, l.bandeira, l.canal, f.origem_tipo, f.origem_id,
        sum(l.quantidade)::text AS quantidade, sum(l.valor_centavos)::text AS valor
      FROM fin_lancamento_linha l JOIN fin_lancamento f ON f.id = l.lancamento_id
      WHERE f.unidade_id = ${quem.unidadeId} AND l.competencia BETWEEN ${p.de}::date AND ${p.ate}::date
        -- A sorveteria é linha própria (RC-11, RC-15; decisão 0046): não entra nos números da casa.
        AND f.origem_tipo <> 'sorveteria_dia'
      GROUP BY 1, 2, 3, 4, 5, 6, 7
      ORDER BY 1, 2, 3, 4, 5`.execute(db)
  ).rows.map((x) => ({ ...daLinhaSql(x), origemTipo: x.origem_tipo, origemId: x.origem_id, semCaixa: canalSemCaixaDa(x.origem_tipo, x.origem_id) }));
  const totais = totaisDasLinhas(linhas);

  const formas = new Map<string, FormaDoFaturamento>();
  const canais = new Map<string, CanalDoFaturamento>();
  const dias = new Map<string, typeof linhas>();
  for (const l of linhas) {
    if (ehFaturamento(l.tipo)) {
      const sinal = l.tipo === "venda" ? 1 : -1;
      const kf = `${l.forma}|${l.bandeira ?? ""}`;
      const f = formas.get(kf) ?? { forma: l.forma, bandeira: l.bandeira, quantidade: 0, centavos: 0 };
      formas.set(kf, { ...f, quantidade: f.quantidade + sinal * l.quantidade, centavos: f.centavos + l.valorCentavos });
      if (l.canal) {
        const c = canais.get(l.canal) ?? { canal: l.canal, quantidade: 0, centavos: 0 };
        canais.set(l.canal, { ...c, quantidade: c.quantidade + sinal * l.quantidade, centavos: c.centavos + l.valorCentavos });
      }
    }
    dias.set(l.competencia, [...(dias.get(l.competencia) ?? []), l]);
  }
  const ORDEM_FORMA = ["dinheiro", "pix", "debito", "credito", "vale_refeicao", "vale_alimentacao", "conta_funcionario", "fatura_empresa"];
  const ORDEM_CANAL: readonly string[] = CANAIS_DO_LANCAMENTO;
  const porForma = [...formas.values()]
    .filter((f) => f.centavos !== 0 || f.quantidade !== 0)
    .sort((a, b) => ORDEM_FORMA.indexOf(a.forma) - ORDEM_FORMA.indexOf(b.forma) || (a.bandeira ?? "").localeCompare(b.bandeira ?? "", "pt-BR"));
  const porCanal = [...canais.values()].filter((c) => c.centavos !== 0 || c.quantidade !== 0).sort((a, b) => ORDEM_CANAL.indexOf(a.canal) - ORDEM_CANAL.indexOf(b.canal));
  const porDia: DiaDoFaturamento[] = [...dias.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dia, ls]) => {
      const t = totaisDasLinhas(ls);
      return { dia, faturamentoCentavos: t.faturamentoCentavos, quitacoesCentavos: t.quitacoesCentavos, diferencaCentavos: t.diferencaCentavos, recebidoCentavos: t.recebidoCentavos };
    });

  // Por fechamento (origem): o que cada um pôs no período.
  const porOrigem = new Map<string, typeof linhas>();
  for (const l of linhas) if (l.origemTipo === "caixa_fechamento") porOrigem.set(l.origemId, [...(porOrigem.get(l.origemId) ?? []), l]);
  const ids = [...porOrigem.keys()].map(Number);
  const info = ids.length
    ? (
        await sql<{ id: number; terminal: string; operador: string; fechada_em: Date; automatica: boolean; versoes: number }>`
          SELECT s.id, t.nome AS terminal, u.nome AS operador, s.fechada_em, c.automatica,
            (SELECT max(f.versao) FROM fin_lancamento f WHERE f.origem_tipo = 'caixa_fechamento' AND f.origem_id = s.id::text) AS versoes
          FROM caixa_sessao s JOIN caixa_terminal t ON t.id = s.terminal_id JOIN usuario u ON u.id = s.operador_id
          JOIN caixa_conferencia c ON c.sessao_id = s.id
          WHERE s.id = ANY(${ids}::int[])`.execute(db)
      ).rows
    : [];
  const fechamentos: FechamentoLancado[] = info
    .map((s) => {
      const ls = porOrigem.get(String(s.id)) ?? [];
      const t = totaisDasLinhas(ls);
      return {
        sessaoId: s.id,
        terminal: s.terminal,
        operador: s.operador,
        fechadaEm: s.fechada_em.toISOString(),
        conferidoPeloGerente: !s.automatica,
        totalCentavos: t.recebidoCentavos,
        faturamentoCentavos: t.faturamentoCentavos,
        diferencaCentavos: t.diferencaCentavos,
        compensacoes: Math.max(0, s.versoes - 1),
      };
    })
    .sort((a, b) => a.fechadaEm.localeCompare(b.fechadaEm) || a.sessaoId - b.sessaoId);

  const esperando: FechamentoEsperando[] = (
    await sql<{ id: number; terminal: string; operador: string; fechada_em: Date; conferido: boolean }>`
      SELECT s.id, t.nome AS terminal, u.nome AS operador, s.fechada_em,
        -- "Lançando" só com o evento do financeiro: a conferência guardada de um sócio (decisão 0069, H12) espera o caixa
        -- deixar de estar cego, e até lá aparece como "para conferir".
        EXISTS (SELECT 1 FROM outbox_evento e WHERE e.tipo = 'caixa.fechamento_conferido' AND e.agregado = 'caixa_sessao' AND e.agregado_id = s.id::text) AS conferido
      FROM caixa_sessao s JOIN caixa_terminal t ON t.id = s.terminal_id JOIN usuario u ON u.id = s.operador_id
      JOIN unidade un ON un.id = s.unidade_id
      WHERE s.unidade_id = ${quem.unidadeId} AND s.fechada_em IS NOT NULL
        AND (s.fechada_em AT TIME ZONE un.fuso_horario)::date BETWEEN ${p.de}::date AND ${p.ate}::date
        AND NOT EXISTS (SELECT 1 FROM fin_lancamento l WHERE l.origem_tipo = 'caixa_fechamento' AND l.origem_id = s.id::text)
      ORDER BY s.fechada_em, s.id`.execute(db)
  ).rows.map((s) => ({ sessaoId: s.id, terminal: s.terminal, operador: s.operador, fechadaEm: s.fechada_em.toISOString(), situacao: s.conferido ? "lancando" : "para_conferir" }));
  const caixasAbertos = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM caixa_sessao WHERE unidade_id = ${quem.unidadeId} AND fechada_em IS NULL`.execute(db)).rows[0]!.n;

  // Os dias do online e do totem (E30 PR 10): cada um como origem própria, ao lado dos fechamentos.
  const porDiaSemCaixa = new Map<string, typeof linhas>();
  for (const l of linhas) if (l.origemTipo === "sem_caixa_dia") porDiaSemCaixa.set(l.origemId, [...(porDiaSemCaixa.get(l.origemId) ?? []), l]);
  const versoesSemCaixa = porDiaSemCaixa.size
    ? new Map(
        (
          await sql<{ origem_id: string; versoes: number }>`
            SELECT origem_id, max(versao) AS versoes FROM fin_lancamento
            WHERE unidade_id = ${quem.unidadeId} AND origem_tipo = 'sem_caixa_dia' AND origem_id = ANY(${[...porDiaSemCaixa.keys()]}::text[])
            GROUP BY 1`.execute(db)
        ).rows.map((x) => [x.origem_id, x.versoes]),
      )
    : new Map<string, number>();
  const diasSemCaixa: DiaSemCaixaLancado[] = [...porDiaSemCaixa.entries()]
    .map(([origemId, ls]) => {
      const t = totaisDasLinhas(ls);
      const canal = canalSemCaixaDa("sem_caixa_dia", origemId)!;
      return {
        dia: ls[0]!.competencia,
        canal,
        faturamentoCentavos: t.faturamentoCentavos,
        devolucoesCentavos: t.estornosCentavos,
        naFaturaCentavos: t.naFaturaCentavos,
        recebidoCentavos: canal === "online" ? t.onlineCentavos : t.totemCentavos,
        pagamentos: ls.filter((l) => l.tipo === "venda").reduce((a, l) => a + l.quantidade, 0),
        devolucoes: ls.filter((l) => l.tipo === "estorno_venda").reduce((a, l) => a + l.quantidade, 0),
        compensacoes: Math.max(0, (versoesSemCaixa.get(origemId) ?? 1) - 1),
      };
    })
    .sort((a, b) => a.dia.localeCompare(b.dia) || CANAIS_SEM_CAIXA.indexOf(a.canal) - CANAIS_SEM_CAIXA.indexOf(b.canal));
  // O que ainda não entrou: o dia de hoje (entra depois que termina) ou um dia que já terminou e está entrando.
  const semCaixaEsperando: DiaSemCaixaEsperando[] = (
    await sql<{ dia: string; canal: CanalSemCaixa; quantidade: number; aberto: boolean }>`
      SELECT to_char(f.dia, 'YYYY-MM-DD') AS dia, f.canal_do_dia AS canal, count(*)::int AS quantidade,
        f.dia >= (clock_timestamp() AT TIME ZONE u.fuso_horario)::date AS aberto
      FROM fin_sem_caixa_fato f JOIN unidade u ON u.id = f.unidade_id
      WHERE f.unidade_id = ${quem.unidadeId} AND f.dia BETWEEN ${p.de}::date AND ${p.ate}::date
        AND NOT EXISTS (SELECT 1 FROM fin_lancamento_sem_caixa k WHERE k.tipo = f.tipo AND k.pagamento_id = f.pagamento_id)
      GROUP BY 1, 2, 4 ORDER BY 1, 2`.execute(db)
  ).rows.map((x) => ({ dia: x.dia, canal: x.canal, quantidade: x.quantidade, situacao: x.aberto ? "dia_aberto" : "lancando" }));

  // A sorveteria 60 Sabores à parte, com a origem e a data de cada dia (decisão 0046).
  const sorveteria = await resultadoDaSorveteria(db, quem, { de: p.de, ate: p.ate });

  return { de: p.de, ate: p.ate, totais, porForma, porCanal, porDia, fechamentos, esperando, diasSemCaixa, semCaixaEsperando, caixasAbertos, sorveteria };
}

/**
 * Qual número abrir: o grupo (como os totais) e, se quiser, o dia, a forma, a bandeira, o canal, o fechamento ou o dia sem caixa
 * (online ou totem). "recebido" é tudo o que entrou; "caixas", só nos caixas; "online" e "totem", só o que o provedor recebeu
 * naquele canal (sem a fatura das empresas).
 */
export const GRUPOS_DA_ORIGEM = ["faturamento", "conta", "fatura", "quitacoes", "diferenca", "recebido", "caixas", "online", "totem"] as const;
export type GrupoDaOrigem = (typeof GRUPOS_DA_ORIGEM)[number];

const esquemaOrigemDoNumero = z
  .object({
    de: data,
    ate: data,
    grupo: z.enum(GRUPOS_DA_ORIGEM, { error: "Número inválido." }),
    dia: data.optional(),
    forma: z.enum(["dinheiro", "pix", "debito", "credito", "vale_refeicao", "vale_alimentacao", "conta_funcionario", "fatura_empresa"], { error: "Forma inválida." }).optional(),
    // "" = sem bandeira (dinheiro, Pix, conta).
    bandeira: z.string().max(30).optional(),
    canal: z.enum(CANAIS_DO_LANCAMENTO, { error: "Canal inválido." }).optional(),
    sessaoId: z.number().int().positive().max(MAIOR_ID).optional(),
    semCaixa: z.enum(CANAIS_SEM_CAIXA, { error: "Canal inválido." }).optional(),
  })
  .strict()
  .refine((d) => d.sessaoId === undefined || d.semCaixa === undefined, { message: "Escolha um fechamento ou um dia sem caixa, não os dois." });

/**
 * A origem de um número do faturamento (RC-15: "todo número abre a origem"): os pagamentos, estornos, quitações e
 * diferenças dos fechamentos JÁ LANÇADOS e os pagamentos e devoluções sem caixa (online e totem) JÁ LANÇADOS que compõem aquele
 * número, com o pedido e o fechamento (ou o canal) de cada um. A soma é a mesma do número (o teste confere). Traz até 500
 * itens; o total vem sempre inteiro.
 */
export async function origemDoFaturamento(db: Banco, ator: Ator | null, dados: unknown): Promise<OrigemDoFaturamento> {
  const quem = await daUnidade(db, ator, "faturamento.ver", "financeiro_faturamento");
  const d = validar(esquemaOrigemDoNumero, dados);
  validar(esquemaPeriodo, { de: d.de, ate: d.ate });
  const de = d.dia ?? d.de;
  const ate = d.dia ?? d.ate;
  const tipos: Record<GrupoDaOrigem, TipoDeLinha[]> = {
    faturamento: ["venda", "estorno_venda"],
    conta: ["venda", "estorno_venda"],
    fatura: ["venda", "estorno_venda"],
    quitacoes: ["quitacao_funcionario", "estorno_quitacao"],
    diferenca: ["diferenca_caixa"],
    recebido: [...TIPOS_DE_LINHA],
    caixas: [...TIPOS_DE_LINHA],
    online: ["venda", "estorno_venda"],
    totem: ["venda", "estorno_venda"],
  };
  const forma = d.grupo === "conta" ? "conta_funcionario" : d.grupo === "fatura" ? "fatura_empresa" : (d.forma ?? null);
  const semConta = d.grupo === "recebido" || d.grupo === "caixas" || d.grupo === "online" || d.grupo === "totem";
  // De onde: só os caixas (o grupo "caixas" ou um fechamento), ou só um canal sem caixa (o grupo dele ou o dia dele).
  const soCaixas = d.grupo === "caixas" || d.sessaoId !== undefined;
  const soSemCaixa: CanalSemCaixa | null = d.grupo === "online" || d.grupo === "totem" ? d.grupo : (d.semCaixa ?? null);
  const r = await sql<{
    tipo: TipoDeLinha;
    em: Date;
    competencia: string;
    sessao_id: number | null;
    sem_caixa: CanalSemCaixa | null;
    terminal: string;
    pedido_id: number | null;
    funcionario: string | null;
    forma: FormaDePagamento;
    bandeira: string | null;
    canal: CanalDoLancamento | null;
    valor: string;
    total: string;
    n: number;
  }>`
    WITH s AS (
      SELECT cs.id, cs.fechada_em, t.nome AS terminal, un.fuso_horario AS fuso
      FROM caixa_sessao cs JOIN caixa_terminal t ON t.id = cs.terminal_id JOIN unidade un ON un.id = cs.unidade_id
      WHERE cs.unidade_id = ${quem.unidadeId}
        -- Só os fechamentos lançados que têm linha no período (o dia da linha é a mesma conta do dia daqui): sem isto, um dia
        -- só lia os pagamentos de todos os caixas da história.
        AND EXISTS (SELECT 1 FROM fin_lancamento l JOIN fin_lancamento_linha li ON li.lancamento_id = l.id
                    WHERE l.origem_tipo = 'caixa_fechamento' AND l.origem_id = cs.id::text AND li.competencia BETWEEN ${de}::date AND ${ate}::date)
        ${d.sessaoId ? sql`AND cs.id = ${d.sessaoId}` : sql``}
        ${soSemCaixa ? sql`AND false` : sql``}
    ), itens AS (
      SELECT 'venda' AS tipo, p.em, s.id AS sessao_id, NULL::text AS sem_caixa, s.terminal, s.fuso, p.pedido_id, NULL::text AS funcionario, p.forma, p.bandeira,
        CASE WHEN x.canal = 'delivery' THEN 'delivery' ELSE x.tipo END AS canal, p.valor_centavos::bigint AS valor
      FROM s JOIN pedido_pagamento p ON p.sessao_id = s.id JOIN pedido x ON x.id = p.pedido_id
      UNION ALL
      SELECT 'estorno_venda', e.em, s.id, NULL, s.terminal, s.fuso, p.pedido_id, NULL, p.forma, p.bandeira,
        CASE WHEN x.canal = 'delivery' THEN 'delivery' ELSE x.tipo END, -p.valor_centavos::bigint
      FROM s JOIN pedido_pagamento_estorno e ON e.sessao_id = s.id JOIN pedido_pagamento p ON p.id = e.pagamento_id JOIN pedido x ON x.id = p.pedido_id
      UNION ALL
      SELECT 'quitacao_funcionario', q.em, s.id, NULL, s.terminal, s.fuso, NULL, u.nome, q.forma, q.bandeira, NULL, q.valor_centavos::bigint
      FROM s JOIN funcionario_conta_quitacao q ON q.sessao_id = s.id JOIN usuario u ON u.id = q.funcionario_id
      UNION ALL
      SELECT 'estorno_quitacao', e.em, s.id, NULL, s.terminal, s.fuso, NULL, u.nome, q.forma, q.bandeira, NULL, -q.valor_centavos::bigint
      FROM s JOIN funcionario_quitacao_estorno e ON e.sessao_id = s.id JOIN funcionario_conta_quitacao q ON q.id = e.quitacao_id JOIN usuario u ON u.id = q.funcionario_id
      UNION ALL
      SELECT 'diferenca_caixa', s.fechada_em, s.id, NULL, s.terminal, s.fuso, NULL, NULL, 'dinheiro', NULL, NULL, a.diferenca_centavos::bigint
      FROM s JOIN caixa_apuracao a ON a.sessao_id = s.id WHERE a.diferenca_centavos <> 0
      UNION ALL
      -- Sem caixa (E30 PR 10): os pagamentos e as devoluções que entraram, com o que cada um levou ao lançamento (a soma é a do
      -- lançado), só dos dias sem caixa com linha no período.
      SELECT CASE k.tipo WHEN 'pagamento' THEN 'venda' ELSE 'estorno_venda' END, f.em, NULL, f.canal_do_dia,
        CASE f.canal_do_dia WHEN 'totem' THEN ${NOME_DO_CANAL_SEM_CAIXA.totem} ELSE ${NOME_DO_CANAL_SEM_CAIXA.online} END, un.fuso_horario, f.pedido_id, NULL, k.forma, NULL, k.canal, k.valor_centavos
      FROM fin_lancamento l JOIN fin_lancamento_sem_caixa k ON k.lancamento_id = l.id
      JOIN fin_sem_caixa_fato f ON f.tipo = k.tipo AND f.pagamento_id = k.pagamento_id
      JOIN unidade un ON un.id = l.unidade_id
      WHERE l.unidade_id = ${quem.unidadeId} AND l.origem_tipo = 'sem_caixa_dia'
        AND l.id IN (SELECT li.lancamento_id FROM fin_lancamento_linha li WHERE li.competencia BETWEEN ${de}::date AND ${ate}::date)
        ${soCaixas ? sql`AND false` : sql``}
        ${soSemCaixa ? sql`AND f.canal_do_dia = ${soSemCaixa}` : sql``}
    ), f AS (
      SELECT i.*, to_char((i.em AT TIME ZONE i.fuso)::date, 'YYYY-MM-DD') AS competencia FROM itens i
      WHERE (i.em AT TIME ZONE i.fuso)::date BETWEEN ${de}::date AND ${ate}::date
        AND i.tipo = ANY(${tipos[d.grupo]}::text[])
        ${forma ? sql`AND i.forma = ${forma}` : sql``}
        ${semConta ? sql`AND NOT (i.tipo IN ('venda', 'estorno_venda') AND i.forma IN ('conta_funcionario', 'fatura_empresa'))` : sql``}
        ${d.bandeira !== undefined ? (d.bandeira === "" ? sql`AND i.bandeira IS NULL` : sql`AND i.bandeira = ${d.bandeira}`) : sql``}
        ${d.canal ? sql`AND i.canal = ${d.canal}` : sql``}
    )
    SELECT f.tipo, f.em, f.competencia, f.sessao_id, f.sem_caixa, f.terminal, f.pedido_id, f.funcionario, f.forma, f.bandeira, f.canal, f.valor::text AS valor,
      (sum(f.valor) OVER ())::text AS total, (count(*) OVER ())::int AS n
    FROM f ORDER BY f.em, f.sessao_id NULLS LAST, f.pedido_id LIMIT ${ORIGEM_NO_MAXIMO}`.execute(db);
  const primeira = r.rows[0];
  return {
    itens: r.rows.map((x) => ({
      tipo: x.tipo,
      em: x.em.toISOString(),
      competencia: x.competencia,
      sessaoId: x.sessao_id,
      semCaixa: x.sem_caixa,
      terminal: x.terminal,
      pedidoId: x.pedido_id,
      funcionario: x.funcionario,
      forma: x.forma,
      bandeira: x.bandeira,
      canal: x.canal,
      valorCentavos: Number(x.valor),
    })),
    totalCentavos: primeira ? Number(primeira.total) : 0,
    cortado: primeira ? primeira.n > ORIGEM_NO_MAXIMO : false,
  };
}

// ---------------------------------------------------------------- contas a receber dos funcionários

const esquemaMes = z.object({ mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mês no formato 2026-12.").optional() }).strict();

/** O limite do aviso da conta do funcionário (o último gravado; sem nenhum, a hipótese da decisão 0044). */
export async function limiteDoAvisoDaConta(db: Banco): Promise<number> {
  const r = (await sql<{ limite: number }>`SELECT limite_centavos AS limite FROM funcionario_conta_aviso_config ORDER BY id DESC LIMIT 1`.execute(db)).rows[0];
  return r?.limite ?? LIMITE_DO_AVISO_PADRAO;
}

/**
 * Movimentos da conta de cada funcionário, cada um no instante em que aconteceu: compra (+), estorno da compra (-),
 * quitação (-) e estorno da quitação (+). A soma de tudo é o saldo de hoje, o mesmo de `saldoDoFuncionario` (E17); a
 * soma até um instante é o saldo naquele instante (o fechamento do mês).
 */
const movimentosDaConta = sql`
  SELECT p.funcionario_id AS f, p.em, p.valor_centavos::bigint AS v, 'compra' AS k FROM pedido_pagamento p WHERE p.funcionario_id IS NOT NULL
  UNION ALL
  SELECT p.funcionario_id, e.em, -p.valor_centavos::bigint, 'compra' FROM pedido_pagamento_estorno e JOIN pedido_pagamento p ON p.id = e.pagamento_id WHERE p.funcionario_id IS NOT NULL
  UNION ALL
  SELECT q.funcionario_id, q.em, -q.valor_centavos::bigint, 'pagou' FROM funcionario_conta_quitacao q
  UNION ALL
  SELECT q.funcionario_id, e.em, q.valor_centavos::bigint, 'pagou' FROM funcionario_quitacao_estorno e JOIN funcionario_conta_quitacao q ON q.id = e.quitacao_id`;

/**
 * Contas a receber dos funcionários (RC-13 §3a; RC-15 "valores a receber"): o saldo de cada um hoje, o fechamento do mês
 * (o mês fecha no último dia; hipótese da decisão 0044: saldo no início, comprou, pagou e o que ficou em aberto), o
 * desligado com saldo em destaque e quem passou do limite do aviso. Só leitura da conta da E17.
 */
export async function contasAReceberDosFuncionarios(db: Banco, ator: Ator | null, dados: unknown = {}): Promise<ContasAReceber> {
  const quem = await daUnidade(db, ator, "financeiro.ver", "funcionario_conta");
  const d = validar(esquemaMes, dados);
  // O mês é o da loja (o mesmo fuso do Faturamento).
  const u = (await sql<{ fuso: string; mes: string }>`SELECT fuso_horario AS fuso, to_char(now() AT TIME ZONE fuso_horario, 'YYYY-MM') AS mes FROM unidade WHERE id = ${quem.unidadeId}`.execute(db)).rows[0];
  if (!u) throw new ErroDeRegra("nao_encontrado", "Loja não encontrada.");
  const mes = d.mes ?? u.mes;
  if (mes < DATA_MINIMA_DO_FATURAMENTO.slice(0, 7)) throw new ErroDeRegra("dados_invalidos", "O mês não pode ser antes de 2020.");
  if (mes > u.mes) throw new ErroDeRegra("dados_invalidos", "O mês ainda não começou.");
  const limite = await limiteDoAvisoDaConta(db);
  const r = await sql<{
    id: number;
    nome: string;
    login: string;
    desligado: boolean;
    desligado_em: Date | null;
    saldo: string;
    inicio: string;
    compras: string;
    pagou: string;
    fim: string;
    ultima: Date | null;
    aberto: boolean;
  }>`
    WITH periodo AS (
      SELECT (${`${mes}-01`}::date)::timestamp AT TIME ZONE ${u.fuso} AS ini,
             least(((${`${mes}-01`}::date + interval '1 month')::timestamp) AT TIME ZONE ${u.fuso}, clock_timestamp()) AS fim,
             ((${`${mes}-01`}::date + interval '1 month')::timestamp) AT TIME ZONE ${u.fuso} > clock_timestamp() AS aberto
    ), m AS (${movimentosDaConta})
    SELECT u.id, u.nome, u.login, (NOT u.ativo OR u.desligado_em IS NOT NULL) AS desligado, u.desligado_em,
      sum(m.v)::text AS saldo,
      coalesce(sum(m.v) FILTER (WHERE m.em < pe.ini), 0)::text AS inicio,
      coalesce(sum(m.v) FILTER (WHERE m.k = 'compra' AND m.em >= pe.ini AND m.em < pe.fim), 0)::text AS compras,
      coalesce(-sum(m.v) FILTER (WHERE m.k = 'pagou' AND m.em >= pe.ini AND m.em < pe.fim), 0)::text AS pagou,
      coalesce(sum(m.v) FILTER (WHERE m.em < pe.fim), 0)::text AS fim,
      max(m.em) FILTER (WHERE m.k = 'compra' AND m.v > 0) AS ultima,
      bool_or(pe.aberto) AS aberto
    FROM m JOIN usuario u ON u.id = m.f CROSS JOIN periodo pe
    GROUP BY u.id
    ORDER BY u.nome, u.id`.execute(db);
  const contas: ContaAReceber[] = r.rows.map((x) => ({
    funcionarioId: x.id,
    nome: x.nome,
    login: x.login,
    desligado: x.desligado,
    desligadoEm: x.desligado_em ? x.desligado_em.toISOString() : null,
    saldoCentavos: Number(x.saldo),
    inicioDoMesCentavos: Number(x.inicio),
    comprasNoMesCentavos: Number(x.compras),
    pagouNoMesCentavos: Number(x.pagou),
    fimDoMesCentavos: Number(x.fim),
    ultimaCompraEm: x.ultima ? x.ultima.toISOString() : null,
    acimaDoAviso: Number(x.saldo) > limite,
  }));
  const mesAberto = r.rows[0]?.aberto ?? mes === u.mes;
  return { mes, mesAberto, limiteDoAvisoCentavos: limite, contas };
}

/** O extrato de um funcionário para o financeiro (o mesmo da E17: compras com itens e pagamentos). A leitura fica na auditoria. */
export async function extratoParaOFinanceiro(db: Banco, ator: Ator | null, dados: unknown): Promise<ExtratoDoFuncionario> {
  await daUnidade(db, ator, "financeiro.ver", "funcionario_conta");
  const d = validar(z.object({ funcionarioId: z.number({ error: "Funcionário inválido." }).int().positive().max(MAIOR_ID) }).strict(), dados);
  const u = (await sql<{ login: string }>`SELECT login FROM usuario WHERE id = ${d.funcionarioId}`.execute(db)).rows[0];
  if (!u) throw new ErroDeRegra("nao_encontrado", "Funcionário não encontrado.");
  // O mesmo extrato da E17, pela função dela (que confere funcionarios.consumo, que quem tem financeiro.ver também tem,
  // e grava a leitura na auditoria). Assim nenhuma função sem permissão fica exportada.
  return extratoDoFuncionario(db, ator, { login: u.login });
}

// ---------------------------------------------------------------- aviso acima de um valor (RC-13 §3a)

export type AvisoDaConta = { limiteCentavos: number; podeMudar: boolean };

/**
 * O limite do aviso. Vê quem configura o caixa (a seção Caixa das Configurações); muda só quem tem
 * `funcionarios.aviso_conta`: os sócios (responsável, 08/12/2026; decisão 0044).
 */
export async function verAvisoDaConta(db: Banco, ator: Ator | null): Promise<AvisoDaConta> {
  const quem = await exigir(db, ator, "caixa.configurar", { tipo: "funcionario_conta_aviso" });
  return { limiteCentavos: await limiteDoAvisoDaConta(db), podeMudar: pode(quem.cargoAtivo, "funcionarios.aviso_conta") };
}

const esquemaLimite = z
  .object({
    limiteCentavos: z.number({ error: "Valor inválido." }).int("Valor inválido.").min(100, "O aviso é de pelo menos R$ 1,00.").max(100_000_000, "Valor grande demais."),
  })
  .strict();

export async function mudarAvisoDaConta(db: Banco, ator: Ator | null, dados: unknown): Promise<AvisoDaConta> {
  const quem = await exigir(db, ator, "funcionarios.aviso_conta", { tipo: "funcionario_conta_aviso" });
  const d = validar(esquemaLimite, dados);
  const antes = await limiteDoAvisoDaConta(db);
  if (antes !== d.limiteCentavos) {
    await db.transaction().execute(async (trx) => {
      await sql`INSERT INTO funcionario_conta_aviso_config (limite_centavos, por) VALUES (${d.limiteCentavos}, ${quem.usuarioId})`.execute(trx);
      await auditar(trx, { usuarioId: quem.usuarioId, acao: "caixa.configurar", resultado: "permitido", alvoTipo: "funcionario_conta_aviso", detalhes: { antes, depois: d.limiteCentavos }, ip: quem.ip });
      // Como a tolerância do caixa (decisões 0039 e 0041): o gerente não muda o aviso sem os sócios e o administrador saberem.
      if (quem.unidadeId)
        await criarAlerta(trx, {
          unidadeId: quem.unidadeId,
          paraCargos: [...CARGOS_AVISADOS_DO_LIMITE],
          tipo: "funcionario.conta_limite",
          prioridade: "normal",
          texto: `${quem.nome} mudou o aviso da conta do funcionário de ${reais(antes)} para ${reais(d.limiteCentavos)}.`,
          dados: { de: antes, para: d.limiteCentavos, por: quem.usuarioId },
        });
    });
  }
  return { limiteCentavos: d.limiteCentavos, podeMudar: true };
}

/** Quem é avisado quando o limite do aviso muda: os sócios e o administrador (como a tolerância do caixa). */
export const CARGOS_AVISADOS_DO_LIMITE = CARGOS_AVISADOS_DA_TOLERANCIA;

/**
 * Quem recebe o aviso: os sócios, o administrador e o financeiro, que cobra. O gerente (não sócio) não: a conta do
 * funcionário é dado do financeiro (responsável, 08/12/2026; decisão 0044).
 */
export const CARGOS_DO_AVISO_DA_CONTA = ["dono", "gerente_geral", "administrador", "financeiro"] as const;

/**
 * Worker: avisa quando a conta de um funcionário passa do limite. Uma vez só por funcionário até a próxima quitação
 * (se ele pagar uma parte e continuar acima, avisa de novo). A chave primária de `funcionario_conta_aviso`, sob uma trava
 * por funcionário, garante um aviso só, também com dois workers. O erro de um não segura os seguintes: sobe no fim.
 */
export async function avisarContasDosFuncionarios(db: Banco): Promise<{ avisados: number }> {
  const limite = await limiteDoAvisoDaConta(db);
  // Quem já foi avisado desde a última quitação nem entra na lista (a volta é a cada 5 minutos); a conferência que vale é a
  // de dentro da trava, em avisarUm.
  const acima = (
    await sql<{ f: number }>`
      WITH m AS (${movimentosDaConta})
      SELECT m.f FROM m GROUP BY m.f
      HAVING sum(m.v) > ${limite}
        AND NOT EXISTS (SELECT 1 FROM funcionario_conta_aviso a WHERE a.funcionario_id = m.f
          AND a.desde_quitacao_id = coalesce((SELECT max(q.id) FROM funcionario_conta_quitacao q WHERE q.funcionario_id = m.f), 0))`.execute(db)
  ).rows;
  let avisados = 0;
  const erros = new ItensComErro();
  const avisarUm = async (a: (typeof acima)[number]) => {
    const feito = await db.transaction().execute(async (trx) => {
      // A mesma trava da quitação (E17): o saldo e a última quitação são lidos de novo depois dela, sem corrida.
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`conta_funcionario:${a.f}`}))`.execute(trx);
      const agora = (
        await sql<{ saldo: string; desde: number }>`
          WITH m AS (${movimentosDaConta})
          SELECT coalesce((SELECT sum(m.v) FROM m WHERE m.f = ${a.f}), 0)::text AS saldo,
            coalesce((SELECT max(q.id) FROM funcionario_conta_quitacao q WHERE q.funcionario_id = ${a.f}), 0) AS desde`.execute(trx)
      ).rows[0]!;
      const saldo = Number(agora.saldo);
      if (saldo <= limite) return false;
      if ((await sql`SELECT 1 FROM funcionario_conta_aviso WHERE funcionario_id = ${a.f} AND desde_quitacao_id = ${agora.desde}`.execute(trx)).rows.length) return false;
      const u = (
        await sql<{ nome: string; unidade_id: number | null }>`
          SELECT u.nome, (SELECT x.unidade_id FROM pedido_pagamento p JOIN pedido x ON x.id = p.pedido_id WHERE p.funcionario_id = u.id ORDER BY p.id DESC LIMIT 1) AS unidade_id
          FROM usuario u WHERE u.id = ${a.f}`.execute(trx)
      ).rows[0];
      if (!u?.unidade_id) return false;
      const avisoId = await criarAlerta(trx, {
        unidadeId: u.unidade_id,
        paraCargos: CARGOS_DO_AVISO_DA_CONTA,
        tipo: "funcionario.conta_acima",
        prioridade: "normal",
        texto: `A conta de ${u.nome} passou de ${reais(limite)}: deve ${reais(saldo)}. Veja em Consumo dos funcionários.`,
        dados: { funcionarioId: a.f, saldoCentavos: saldo, limiteCentavos: limite },
      });
      await sql`INSERT INTO funcionario_conta_aviso (funcionario_id, desde_quitacao_id, saldo_centavos, limite_centavos, aviso_id)
        VALUES (${a.f}, ${agora.desde}, ${saldo}, ${limite}, ${avisoId}::bigint)`.execute(trx);
      return true;
    });
    if (feito) avisados++;
  };
  for (const a of acima) await erros.tentar(`funcionário ${a.f}`, () => avisarUm(a));
  erros.conferir();
  return { avisados };
}
