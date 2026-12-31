/**
 * Resultado do mês (E30 PR 18; RC-15; decisão 0079, adendo do PR 18; H2, H14, H15 e H19 do plano). SÓ LEITURA: não grava nada,
 * não tem tabela nem migração. Um resultado GERENCIAL, nunca contábil nem fiscal.
 *
 * Cada número sai de REGISTROS DE ORIGEM (os "fatos"): cada fato tem a linha, o dia, o valor (com sinal: entra +, sai −) e a
 * parte de cada frente (cozinha, cafeteria, delivery e comum), que soma exatamente o valor (`repartir`). A linha é a soma dos
 * fatos dela; a origem é a lista deles (todo número abre a origem). A mesma função monta os dois.
 *
 * As fontes (todas já gravadas por outras partes; nada é recalculado à parte):
 * - Vendas: os pagamentos e as devoluções dos fechamentos de caixa JÁ LANÇADOS no Faturamento e dos dias sem caixa (loja
 *   online e totem) já lançados (`fin_lancamento`, E21 e PR 10). A frente da venda: delivery = o pedido do canal delivery; na
 *   loja, pelos itens do pedido (a área do tipo de produção, cozinha ou cafeteria; H14, D113).
 * - Taxas do cartão: o previsto de cada venda no cartão (`fin_recebivel_previsto`, PR 11), na frente da venda.
 * - Custo das vendas (só competência, H15): o custo gravado na baixa por ficha técnica de cada pedido (`estoque_movimento`
 *   consumo e a volta no cancelamento) e as perdas do estoque, em linha própria.
 * - Despesas: as contas a pagar pelo plano de contas (PRs 2 a 6), com o rateio da despesa fixa (PR 7) ou "comum"; os pagamentos
 *   (baixas, PR 4) no caixa; juros, multa e desconto do pagamento; o motoboy (PR 8) no delivery.
 * - Pró-labore (PR 9), abaixo do resultado da operação (H19); aportes e retiradas ficam FORA. Só quem tem `financeiro.socios`
 *   vê o sócio de cada pró-labore e abre a origem dele (R6).
 * - Sorveteria (E21, decisão 0046): à parte, fora de todos os números da casa.
 *
 * Permissões: `financeiro.ver` (os sócios, o administrador, o financeiro e o programador). Gerente que não é sócio, caixa,
 * supervisor e os outros: recusados, com a recusa na auditoria (decisão 0041). Sem ação nova (H26).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { NOME_DA_FORMA, type FormaDePagamento } from "./caixa-comum";
import { reais } from "./dinheiro-comum";
import { ErroDeRegra } from "./erros";
import { DATA_MINIMA_DO_FATURAMENTO, NOME_DO_CANAL_SEM_CAIXA, nomeDoMes, type CanalSemCaixa } from "./financeiro-comum";
import type { Frente } from "./financeiro-despesas-fixas-comum";
import {
  diasDoMes,
  FRENTES_DO_RESULTADO,
  LINHAS_DO_REGIME,
  LINHAS_FIXAS,
  linhaDaCategoria,
  NOME_DA_LINHA_FIXA,
  ORIGEM_DO_RESULTADO_NO_MAXIMO,
  PADRAO_DA_LINHA,
  REGIMES_DO_RESULTADO,
  repartirEntreFrentes,
  SECAO_DA_LINHA_FIXA,
  SECOES_DO_RESULTADO,
  SEM_VALOR,
  somarPorFrente,
  type ComoReparte,
  type FrenteDoResultado,
  type ItemDaOrigem,
  type LinhaDoResultadoDoMes,
  type LinhaFixa,
  type OrigemDoResultado,
  type PendenciasDoResultado,
  type PorFrente,
  type ProLaboreDoSocio,
  type RegimeDoResultado,
  type ResultadoDoMes,
  type SecaoDoResultado,
  type TipoDaOrigem,
  type TotalDoResultado,
} from "./financeiro-resultado-comum";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

export * from "./financeiro-resultado-comum";

/** As formas que viram valor a receber (o dinheiro cai depois, pela maquininha; PR 11, D80). */
const FORMAS_DO_CARTAO = ["debito", "credito", "vale_refeicao", "vale_alimentacao"] as const;
const ehCartao = (forma: string) => (FORMAS_DO_CARTAO as readonly string[]).includes(forma);
/** No caixa, o dinheiro destas entra no dia; o cartão, no dia em que cai; a conta do funcionário e a fatura, quando são pagas. */
const FORMAS_NO_DIA = ["dinheiro", "pix"] as const;

// ---------------------------------------------------------------- fatos

/** Como o fato se reparte: pelos itens do pedido, pelo rateio (centésimos de ponto) ou numa frente só. */
type RepartePronto = { como: "rateio"; pesos: Partial<Record<Frente, number>> } | { como: "frente"; frente: FrenteDoResultado; texto: ComoReparte };
type Reparte = { como: "pedido"; pedidoId: number } | RepartePronto;

type Fato = {
  linha: string;
  tipo: TipoDaOrigem;
  dia: string;
  valor: number;
  descricao: string;
  pedidoId: number | null;
  contaPagarId: number | null;
  sessaoId: number | null;
  /** Para a ordem estável da lista. */
  ref: number;
  reparte: Reparte;
};

type Contexto = {
  db: Banco;
  unidadeId: number;
  fuso: string;
  mes: string;
  de: string;
  ate: string;
  regime: RegimeDoResultado;
  veSocios: boolean;
};

const COMUM: Reparte = { como: "frente", frente: "comum", texto: "comum" };
const texto = (dia: string) => dia.split("-").reverse().join("/");

/** O instante em que o mês começa e o seguinte começa, no fuso da loja (o dia da loja, como no Faturamento). */
const inicio = (c: Contexto) => sql`((${c.de}::date)::timestamp AT TIME ZONE ${c.fuso})`;
const fim = (c: Contexto) => sql`(((${c.ate}::date + 1))::timestamp AT TIME ZONE ${c.fuso})`;
const diaDe = (c: Contexto, col: string) => sql`to_char((${sql.ref(col)} AT TIME ZONE ${c.fuso})::date, 'YYYY-MM-DD')`;

/** Os fechamentos de caixa lançados com alguma linha no mês (o dia da linha é o dia do fato, a mesma conta daqui). */
const SESSOES_LANCADAS = (c: Contexto) => sql`
  SELECT cs.id FROM caixa_sessao cs
  WHERE cs.unidade_id = ${c.unidadeId}
    AND EXISTS (SELECT 1 FROM fin_lancamento l JOIN fin_lancamento_linha li ON li.lancamento_id = l.id
                WHERE l.origem_tipo = 'caixa_fechamento' AND l.origem_id = cs.id::text AND li.competencia BETWEEN ${c.de}::date AND ${c.ate}::date)`;

type VendaSql = { tipo: "venda" | "devolucao"; ref: number; pedido_id: number; sessao_id: number | null; sem_caixa: CanalSemCaixa | null; forma: FormaDePagamento; bandeira: string | null; dia: string; valor: string; recebivel: boolean };

/**
 * Os pagamentos e as devoluções que entraram no Faturamento com o dia no mês: dos fechamentos de caixa lançados e dos dias sem
 * caixa lançados (o que cada um levou ao lançamento). A soma é a das linhas de venda e estorno do Faturamento (o teste confere).
 */
async function vendasLancadas(c: Contexto): Promise<VendaSql[]> {
  return (
    await sql<VendaSql>`
      WITH s AS (${SESSOES_LANCADAS(c)}),
      sc AS (
        SELECT DISTINCT l.id FROM fin_lancamento l JOIN fin_lancamento_linha li ON li.lancamento_id = l.id
        WHERE l.unidade_id = ${c.unidadeId} AND l.origem_tipo = 'sem_caixa_dia' AND li.competencia BETWEEN ${c.de}::date AND ${c.ate}::date
      ), itens AS (
        SELECT 'venda' AS tipo, p.id AS ref, p.pedido_id, p.sessao_id, NULL::text AS sem_caixa, p.forma, p.bandeira, p.em, p.valor_centavos::bigint AS valor
        FROM s JOIN pedido_pagamento p ON p.sessao_id = s.id
        UNION ALL
        SELECT 'devolucao', p.id, p.pedido_id, e.sessao_id, NULL, p.forma, p.bandeira, e.em, -p.valor_centavos::bigint
        FROM s JOIN pedido_pagamento_estorno e ON e.sessao_id = s.id JOIN pedido_pagamento p ON p.id = e.pagamento_id
        UNION ALL
        SELECT CASE k.tipo WHEN 'pagamento' THEN 'venda' ELSE 'devolucao' END, k.pagamento_id, f.pedido_id, NULL, f.canal_do_dia, k.forma, NULL, f.em, k.valor_centavos
        FROM sc JOIN fin_lancamento_sem_caixa k ON k.lancamento_id = sc.id
        JOIN fin_sem_caixa_fato f ON f.tipo = k.tipo AND f.pagamento_id = k.pagamento_id
      )
      SELECT i.tipo, i.ref, i.pedido_id, i.sessao_id, i.sem_caixa, i.forma, i.bandeira, ${diaDe(c, "i.em")} AS dia, i.valor::text AS valor,
        EXISTS (SELECT 1 FROM fin_recebivel r WHERE r.fato = CASE i.tipo WHEN 'venda' THEN 'pagamento' ELSE 'devolucao' END AND r.fato_id = i.ref) AS recebivel
      FROM itens i
      WHERE (i.em AT TIME ZONE ${c.fuso})::date BETWEEN ${c.de}::date AND ${c.ate}::date`.execute(c.db)
  ).rows;
}

const deOnde = (sessaoId: number | null, semCaixa: CanalSemCaixa | null) => (sessaoId !== null ? `fechamento nº ${sessaoId}` : NOME_DO_CANAL_SEM_CAIXA[semCaixa ?? "online"].toLocaleLowerCase("pt-BR"));
const formaComBandeira = (forma: string, bandeira: string | null) => `${NOME_DA_FORMA[forma as FormaDePagamento] ?? forma}${bandeira ? ` ${bandeira}` : ""}`;

function fatoDaVenda(v: VendaSql): Fato {
  return {
    linha: "vendas",
    tipo: v.tipo,
    dia: v.dia,
    valor: Number(v.valor),
    descricao: `${formaComBandeira(v.forma, v.bandeira)}, pedido ${v.pedido_id}, ${deOnde(v.sessao_id, v.sem_caixa)}`,
    pedidoId: v.pedido_id,
    contaPagarId: null,
    sessaoId: v.sessao_id,
    ref: v.ref,
    reparte: { como: "pedido", pedidoId: v.pedido_id },
  };
}

type RecebivelSql = { fato: "pagamento" | "devolucao" | "quitacao" | "estorno_quitacao"; fato_id: number; forma: string; bandeira: string | null; maquininha: string; pedido_id: number | null; dia: string | null; bruto: string; taxa: string | null };

/** O previsto que vale de cada valor a receber com o dia do FATO no mês (a venda, a devolução, a quitação): competência. */
async function recebiveisPeloFato(c: Contexto): Promise<RecebivelSql[]> {
  return (
    await sql<RecebivelSql>`
      SELECT r.fato, r.fato_id, r.forma, r.bandeira, r.maquininha, p.pedido_id, to_char(r.dia_do_fato, 'YYYY-MM-DD') AS dia,
        r.bruto_centavos::text AS bruto, a.taxa_centavos::text AS taxa
      FROM fin_recebivel r
      CROSS JOIN LATERAL (SELECT x.taxa_centavos FROM fin_recebivel_previsto x WHERE x.recebivel_id = r.id ORDER BY x.versao DESC LIMIT 1) a
      LEFT JOIN pedido_pagamento p ON r.fato IN ('pagamento', 'devolucao') AND p.id = r.fato_id
      WHERE r.unidade_id = ${c.unidadeId} AND r.dia_do_fato BETWEEN ${c.de}::date AND ${c.ate}::date`.execute(c.db)
  ).rows;
}

/** O previsto que vale de cada valor a receber que CAI no mês (a data prevista): caixa. O sem taxa não tem data e não cai. */
async function recebiveisPelaData(c: Contexto): Promise<RecebivelSql[]> {
  return (
    await sql<RecebivelSql>`
      SELECT r.fato, r.fato_id, r.forma, r.bandeira, r.maquininha, p.pedido_id, to_char(a.data_prevista, 'YYYY-MM-DD') AS dia,
        r.bruto_centavos::text AS bruto, a.taxa_centavos::text AS taxa
      FROM fin_recebivel_previsto a JOIN fin_recebivel r ON r.id = a.recebivel_id
      LEFT JOIN pedido_pagamento p ON r.fato IN ('pagamento', 'devolucao') AND p.id = r.fato_id
      WHERE r.unidade_id = ${c.unidadeId} AND a.data_prevista BETWEEN ${c.de}::date AND ${c.ate}::date
        AND NOT EXISTS (SELECT 1 FROM fin_recebivel_previsto b WHERE b.recebivel_id = a.recebivel_id AND b.versao > a.versao)`.execute(c.db)
  ).rows;
}

const ehDaVenda = (r: RecebivelSql) => r.fato === "pagamento" || r.fato === "devolucao";
const maquininha = (m: string) => (m === "caixa" ? "maquininha do caixa" : m === "totem" ? "totem" : "loja online");

function fatoDaTaxa(r: RecebivelSql): Fato {
  const taxa = Number(r.taxa);
  return {
    linha: "taxas_cartao",
    tipo: "taxa",
    dia: r.dia!,
    // A taxa sai (−); na devolução, a taxa volta (+, D79 do PR 11).
    valor: -taxa,
    descricao: `${formaComBandeira(r.forma, r.bandeira)} de ${reais(Number(r.bruto))}, ${r.fato === "devolucao" ? "devolução" : r.fato === "pagamento" ? "venda" : r.fato === "quitacao" ? "funcionário pagou a conta" : "estorno do pagamento da conta"}${r.pedido_id ? `, pedido ${r.pedido_id}` : ""}, ${maquininha(r.maquininha)}`,
    pedidoId: r.pedido_id,
    contaPagarId: null,
    sessaoId: null,
    ref: r.fato_id,
    reparte: ehDaVenda(r) && r.pedido_id ? { como: "pedido", pedidoId: r.pedido_id } : COMUM,
  };
}

function fatoDoCartaoNoCaixa(r: RecebivelSql): Fato {
  const venda = ehDaVenda(r);
  return {
    linha: venda ? "vendas" : "conta_funcionarios",
    tipo: venda ? (r.fato === "pagamento" ? "venda" : "devolucao") : r.fato === "quitacao" ? "quitacao_funcionario" : "estorno_quitacao",
    dia: r.dia!,
    valor: Number(r.bruto),
    descricao: `${formaComBandeira(r.forma, r.bandeira)}, cai em ${texto(r.dia!)}${r.pedido_id ? `, pedido ${r.pedido_id}` : ""}, ${maquininha(r.maquininha)}`,
    pedidoId: r.pedido_id,
    contaPagarId: null,
    sessaoId: null,
    ref: r.fato_id,
    reparte: venda && r.pedido_id ? { como: "pedido", pedidoId: r.pedido_id } : COMUM,
  };
}

/** As quitações da conta do funcionário em dinheiro ou Pix (e os estornos delas) dos fechamentos lançados: caixa, no dia. */
async function quitacoesNoDia(c: Contexto): Promise<Fato[]> {
  const r = await sql<{ tipo: "quitacao_funcionario" | "estorno_quitacao"; ref: number; sessao_id: number; forma: string; funcionario: string; dia: string; valor: string }>`
    WITH s AS (${SESSOES_LANCADAS(c)}), itens AS (
      SELECT 'quitacao_funcionario' AS tipo, q.id AS ref, q.sessao_id, q.forma, u.nome AS funcionario, q.em, q.valor_centavos::bigint AS valor
      FROM s JOIN funcionario_conta_quitacao q ON q.sessao_id = s.id JOIN usuario u ON u.id = q.funcionario_id
      UNION ALL
      SELECT 'estorno_quitacao', q.id, e.sessao_id, q.forma, u.nome, e.em, -q.valor_centavos::bigint
      FROM s JOIN funcionario_quitacao_estorno e ON e.sessao_id = s.id JOIN funcionario_conta_quitacao q ON q.id = e.quitacao_id JOIN usuario u ON u.id = q.funcionario_id
    )
    SELECT i.tipo, i.ref, i.sessao_id, i.forma, i.funcionario, ${diaDe(c, "i.em")} AS dia, i.valor::text AS valor FROM itens i
    WHERE i.forma = ANY(${[...FORMAS_NO_DIA]}::text[]) AND (i.em AT TIME ZONE ${c.fuso})::date BETWEEN ${c.de}::date AND ${c.ate}::date`.execute(c.db);
  return r.rows.map((q) => ({
    linha: "conta_funcionarios",
    tipo: q.tipo,
    dia: q.dia,
    valor: Number(q.valor),
    descricao: `${formaComBandeira(q.forma, null)}, ${q.funcionario}, fechamento nº ${q.sessao_id}`,
    pedidoId: null,
    contaPagarId: null,
    sessaoId: q.sessao_id,
    ref: q.ref,
    reparte: COMUM,
  }));
}

/** O que as empresas conveniadas pagaram das faturas (no dia do recebimento) e os estornos disso (no dia do estorno): caixa. */
async function faturasPagas(c: Contexto): Promise<Fato[]> {
  const r = await sql<{ tipo: "fatura_empresa" | "estorno_fatura"; ref: number; empresa: string; mes: string; dia: string; valor: string }>`
    WITH q AS (
      SELECT q.*, f.mes, (SELECT v.empresa FROM convenio_versao v WHERE v.convenio_id = f.convenio_id ORDER BY v.versao DESC LIMIT 1) AS empresa
      FROM convenio_fatura_quitacao q JOIN convenio_fatura f ON f.id = q.fatura_id JOIN convenio cv ON cv.id = f.convenio_id
      WHERE cv.unidade_id = ${c.unidadeId}
    )
    SELECT 'fatura_empresa' AS tipo, q.id AS ref, q.empresa, q.mes, to_char(q.recebido_em, 'YYYY-MM-DD') AS dia, q.valor_centavos::text AS valor
    FROM q WHERE q.recebido_em BETWEEN ${c.de}::date AND ${c.ate}::date
    UNION ALL
    SELECT 'estorno_fatura', q.id, q.empresa, q.mes, ${diaDe(c, "e.em")}, (-q.valor_centavos)::text
    FROM q JOIN convenio_fatura_quitacao_estorno e ON e.quitacao_id = q.id
    WHERE e.em >= ${inicio(c)} AND e.em < ${fim(c)}`.execute(c.db);
  return r.rows.map((x) => ({
    linha: "faturas_empresas",
    tipo: x.tipo,
    dia: x.dia,
    valor: Number(x.valor),
    descricao: `Fatura de ${nomeDoMes(x.mes)}, ${x.empresa ?? "empresa"}`,
    pedidoId: null,
    contaPagarId: null,
    sessaoId: null,
    ref: x.ref,
    reparte: COMUM,
  }));
}

/** A sobra ou a falta de cada fechamento lançado (a linha do Faturamento), no dia do fechamento: os dois regimes. */
async function diferencasDosCaixas(c: Contexto): Promise<Fato[]> {
  const r = await sql<{ sessao: string; dia: string; valor: string }>`
    SELECT l.origem_id AS sessao, to_char(li.competencia, 'YYYY-MM-DD') AS dia, sum(li.valor_centavos)::text AS valor
    FROM fin_lancamento l JOIN fin_lancamento_linha li ON li.lancamento_id = l.id
    WHERE l.unidade_id = ${c.unidadeId} AND l.origem_tipo = 'caixa_fechamento' AND li.tipo = 'diferenca_caixa'
      AND li.competencia BETWEEN ${c.de}::date AND ${c.ate}::date
    GROUP BY 1, 2 HAVING sum(li.valor_centavos) <> 0`.execute(c.db);
  return r.rows.map((x) => ({
    linha: "diferenca_caixa",
    tipo: "diferenca_caixa",
    dia: x.dia,
    valor: Number(x.valor),
    descricao: `${Number(x.valor) > 0 ? "Sobra" : "Falta"} no fechamento nº ${x.sessao}`,
    pedidoId: null,
    contaPagarId: null,
    sessaoId: Number(x.sessao),
    ref: Number(x.sessao),
    reparte: COMUM,
  }));
}

/**
 * O custo do estoque no mês (só competência, H15): a baixa por ficha técnica de cada pedido (o consumo, com o custo médio
 * gravado na hora) e a volta dela no cancelamento; as perdas, em linha própria. O que foi desfeito não conta.
 */
async function custoDoEstoque(c: Contexto, linhas: readonly LinhaFixa[]): Promise<Fato[]> {
  const r = await sql<{ id: string; tipo: "consumo" | "devolucao" | "perda"; pedido_id: number | null; motivo: string | null; dia: string; valor: string; areas: string[] }>`
    SELECT m.id::text AS id, m.tipo, x.id AS pedido_id, m.motivo, ${diaDe(c, "m.criado_em")} AS dia,
      (SELECT coalesce(sum(mi.valor_centavos), 0) FROM estoque_movimento_item mi WHERE mi.movimento_id = m.id)::text AS valor,
      (SELECT array_agg(DISTINCT l.area ORDER BY l.area) FROM estoque_movimento_linha l WHERE l.movimento_id = m.id) AS areas
    FROM estoque_movimento m
    LEFT JOIN pedido x ON m.origem_tipo = 'pedido' AND m.origem_id ~ '^[0-9]{1,9}$' AND x.id = m.origem_id::int
    WHERE m.criado_em >= ${inicio(c)} AND m.criado_em < ${fim(c)}
      AND NOT EXISTS (SELECT 1 FROM estoque_movimento d WHERE d.estorno_de = m.id)
      AND (
        (m.tipo IN ('consumo', 'devolucao') AND m.origem_tipo = 'pedido' AND x.unidade_id = ${c.unidadeId})
        OR m.tipo = 'perda'
      )`.execute(c.db);
  const fatos: Fato[] = [];
  for (const m of r.rows) {
    const valor = Number(m.valor);
    if (valor === 0) continue;
    const linha: LinhaFixa = m.pedido_id !== null ? "custo_baixa" : "perdas";
    if (!linhas.includes(linha)) continue;
    // Perda (D115): a área do estoque, quando o movimento é todo de uma área de frente; senão, comum.
    const areas = m.areas ?? [];
    const area: FrenteDoResultado = areas.length === 1 && (areas[0] === "cozinha" || areas[0] === "cafeteria") ? areas[0] : "comum";
    fatos.push({
      linha,
      tipo: m.pedido_id !== null ? (m.tipo === "devolucao" ? "volta_estoque" : "baixa_estoque") : "perda",
      dia: m.dia,
      valor,
      descricao: m.pedido_id !== null ? `Pedido ${m.pedido_id}, movimento nº ${m.id}` : `${m.motivo ?? "Sem motivo"}, movimento nº ${m.id}`,
      pedidoId: m.pedido_id,
      contaPagarId: null,
      sessaoId: null,
      ref: Number(m.id),
      reparte: m.pedido_id !== null ? { como: "pedido", pedidoId: m.pedido_id } : area === "comum" ? COMUM : { como: "frente", frente: area, texto: "area" },
    });
  }
  return fatos;
}

type Categoria = { id: number; chave: string | null; nome: string; tipo: "receita" | "custo" | "despesa" | "investimento" | "socios"; grupo: string; grupoChave: string | null; ordemDoGrupo: number; ordem: number };

async function categorias(db: Banco): Promise<Map<number, Categoria>> {
  const r = await sql<{ id: number; chave: string | null; nome: string; tipo: Categoria["tipo"]; grupo: string; grupo_chave: string | null; ordem_grupo: number; ordem: number }>`
    SELECT c.id, c.chave, c.nome, c.tipo, g.nome AS grupo, g.chave AS grupo_chave, g.ordem AS ordem_grupo, c.ordem
    FROM fin_categoria c JOIN fin_categoria g ON g.id = c.pai_id`.execute(db);
  return new Map(r.rows.map((x) => [x.id, { id: x.id, chave: x.chave, nome: x.nome, tipo: x.tipo, grupo: x.grupo, grupoChave: x.grupo_chave, ordemDoGrupo: x.ordem_grupo, ordem: x.ordem }]));
}

/** Como a conta se reparte: a despesa fixa pelo rateio da versão que a gerou (sem rateio, comum); o motoboy no delivery (D116); o resto, comum (D46). */
function reparteDaConta(origem: string, rateio: { frente: Frente; centesimos: number }[] | null): Reparte {
  if (origem === "motoboy") return { como: "frente", frente: "delivery", texto: "delivery" };
  if (rateio && rateio.length) return { como: "rateio", pesos: Object.fromEntries(rateio.map((x) => [x.frente, x.centesimos])) };
  return COMUM;
}

type RateioSql = { frente: Frente; centesimos: number }[] | null;
const RATEIO = sql`(SELECT json_agg(json_build_object('frente', r.frente, 'centesimos', r.centesimos) ORDER BY r.frente) FROM fin_despesa_fixa_rateio r WHERE r.versao_id = d.despesa_versao_id)`;

/**
 * As contas a pagar com a competência no mês (a versão que vale, sem as canceladas), pelo plano de contas: só competência. As
 * contas das compras recebidas no estoque ficam SEMPRE fora (D114, 2ª revisão do PR 798), qualquer que seja a categoria: o que
 * entrou no estoque só entra no resultado pela saída dele (a baixa por ficha técnica ou a perda); somar a conta seria contar duas vezes.
 */
async function contasDoMes(c: Contexto): Promise<{ fatos: Fato[]; compras: { totalCentavos: number; contas: number } }> {
  const r = await sql<{ id: number; origem: string; categoria_id: number; descricao: string; fornecedor: string | null; dia: string; valor: string; rateio: RateioSql }>`
    SELECT cp.id, cp.origem, v.categoria_id, v.descricao, fo.nome AS fornecedor, to_char(v.competencia, 'YYYY-MM-DD') AS dia, v.valor_centavos::text AS valor,
      ${RATEIO} AS rateio
    FROM fin_conta_pagar cp
    CROSS JOIN LATERAL (SELECT * FROM fin_conta_pagar_versao x WHERE x.conta_id = cp.id ORDER BY x.versao DESC LIMIT 1) v
    LEFT JOIN fornecedor fo ON fo.id = v.fornecedor_id
    LEFT JOIN fin_conta_pagar_despesa_fixa d ON d.conta_id = cp.id
    WHERE cp.unidade_id = ${c.unidadeId} AND v.competencia BETWEEN ${c.de}::date AND ${c.ate}::date
      AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento k WHERE k.conta_id = cp.id)`.execute(c.db);
  const fatos: Fato[] = [];
  let compras = 0;
  let contas = 0;
  for (const x of r.rows) {
    if (x.origem === "compra") {
      compras += Number(x.valor);
      contas++;
      continue;
    }
    fatos.push({
      linha: linhaDaCategoria(x.categoria_id),
      tipo: "conta",
      dia: x.dia,
      valor: -Number(x.valor),
      descricao: `${x.descricao}${x.fornecedor ? `, ${x.fornecedor}` : ""}, conta nº ${x.id}`,
      pedidoId: null,
      contaPagarId: x.id,
      sessaoId: null,
      ref: x.id,
      reparte: reparteDaConta(x.origem, x.rateio),
    });
  }
  return { fatos, compras: { totalCentavos: compras, contas } };
}

/**
 * Os pagamentos registrados (as baixas em vigor, sem as estornadas) com o dia no mês. No caixa, o valor coberto vai para a
 * categoria da conta; nos dois regimes, os juros, a multa e o desconto vão para as categorias fixas Juros, Multas e Descontos
 * obtidos (H20, D117), na frente da conta.
 */
async function pagamentosDoMes(c: Contexto, cats: Map<number, Categoria>): Promise<Fato[]> {
  const r = await sql<{ id: string; conta_id: number; origem: string; categoria_id: number; descricao: string; fornecedor: string | null; dia: string; principal: string; juros: string; multa: string; desconto: string; rateio: RateioSql }>`
    SELECT b.id::text AS id, b.conta_id, cp.origem, v.categoria_id, v.descricao, fo.nome AS fornecedor, to_char(b.dia, 'YYYY-MM-DD') AS dia,
      b.principal_centavos::text AS principal, b.juros_centavos::text AS juros, b.multa_centavos::text AS multa, b.desconto_centavos::text AS desconto,
      ${RATEIO} AS rateio
    FROM fin_conta_pagar_baixa b JOIN fin_conta_pagar cp ON cp.id = b.conta_id
    JOIN fin_conta_pagar_versao v ON v.conta_id = b.conta_id AND v.versao = b.versao
    LEFT JOIN fornecedor fo ON fo.id = v.fornecedor_id
    LEFT JOIN fin_conta_pagar_despesa_fixa d ON d.conta_id = cp.id
    WHERE cp.unidade_id = ${c.unidadeId} AND b.dia BETWEEN ${c.de}::date AND ${c.ate}::date
      AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)`.execute(c.db);
  const porChave = new Map([...cats.values()].filter((x) => x.chave).map((x) => [x.chave!, x.id]));
  const fixa = (chave: string) => {
    const id = porChave.get(chave);
    if (!id) throw new Error(`Categoria fixa ${chave} não encontrada.`);
    return id;
  };
  const fatos: Fato[] = [];
  for (const x of r.rows) {
    const base = {
      dia: x.dia,
      descricao: `${x.descricao}${x.fornecedor ? `, ${x.fornecedor}` : ""}, conta nº ${x.conta_id}`,
      pedidoId: null,
      contaPagarId: x.conta_id,
      sessaoId: null,
      ref: Number(x.id),
      reparte: reparteDaConta(x.origem, x.rateio),
    };
    if (c.regime === "caixa" && Number(x.principal) !== 0) fatos.push({ ...base, linha: linhaDaCategoria(x.categoria_id), tipo: "pagamento_conta", valor: -Number(x.principal) });
    if (Number(x.juros) !== 0) fatos.push({ ...base, linha: linhaDaCategoria(fixa("financeiras.juros")), tipo: "juros", valor: -Number(x.juros) });
    if (Number(x.multa) !== 0) fatos.push({ ...base, linha: linhaDaCategoria(fixa("financeiras.multas")), tipo: "multa", valor: -Number(x.multa) });
    if (Number(x.desconto) !== 0) fatos.push({ ...base, linha: linhaDaCategoria(fixa("financeiras.descontos")), tipo: "desconto", valor: Number(x.desconto) });
  }
  return fatos;
}

/**
 * Caixa: a conta paga com o dinheiro do sócio (o aporte em vigor que pagou a conta, PR 9, D58) sai no dia do aporte, na
 * categoria da conta (D118). O aporte em si fica fora do resultado (H19). Quem não tem `financeiro.socios` não vê o nome.
 */
async function pagasPeloSocio(c: Contexto): Promise<Fato[]> {
  const r = await sql<{ id: number; conta_id: number; origem: string; categoria_id: number; descricao: string; socio: string; dia: string; valor: string; rateio: RateioSql }>`
    SELECT m.id, m.conta_pagar_id AS conta_id, cp.origem, v.categoria_id, v.descricao, s.nome AS socio, to_char(m.dia, 'YYYY-MM-DD') AS dia, m.valor_centavos::text AS valor,
      ${RATEIO} AS rateio
    FROM fin_socio_movimento m JOIN fin_conta_pagar cp ON cp.id = m.conta_pagar_id JOIN usuario s ON s.id = m.socio_id
    CROSS JOIN LATERAL (SELECT * FROM fin_conta_pagar_versao x WHERE x.conta_id = cp.id ORDER BY x.versao DESC LIMIT 1) v
    LEFT JOIN fin_conta_pagar_despesa_fixa d ON d.conta_id = cp.id
    WHERE m.unidade_id = ${c.unidadeId} AND m.tipo = 'aporte' AND m.dia BETWEEN ${c.de}::date AND ${c.ate}::date
      AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno e WHERE e.movimento_id = m.id)`.execute(c.db);
  return r.rows.map((x) => ({
    linha: linhaDaCategoria(x.categoria_id),
    tipo: "pago_pelo_socio",
    dia: x.dia,
    valor: -Number(x.valor),
    descricao: `${x.descricao}, conta nº ${x.conta_id}, ${c.veSocios ? `paga pelo sócio ${x.socio}` : "paga com o dinheiro de um sócio"}`,
    pedidoId: null,
    contaPagarId: x.conta_id,
    sessaoId: null,
    ref: x.id,
    reparte: reparteDaConta(x.origem, x.rateio),
  }));
}

type ProLaboreSql = { id: number; socio_id: number; socio: string; dia: string; valor: string; descricao: string };

/** O pró-labore em vigor (sem os estornados) com o dia no mês: os dois regimes, comum, abaixo do resultado da operação (H19). */
async function proLabores(c: Contexto): Promise<ProLaboreSql[]> {
  return (
    await sql<ProLaboreSql>`
      SELECT m.id, m.socio_id, s.nome AS socio, to_char(m.dia, 'YYYY-MM-DD') AS dia, m.valor_centavos::text AS valor, m.descricao
      FROM fin_socio_movimento m JOIN usuario s ON s.id = m.socio_id
      WHERE m.unidade_id = ${c.unidadeId} AND m.tipo = 'pro_labore' AND m.dia BETWEEN ${c.de}::date AND ${c.ate}::date
        AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno e WHERE e.movimento_id = m.id)`.execute(c.db)
  ).rows;
}

const fatoDoProLabore = (p: ProLaboreSql): Fato => ({
  linha: "pro_labore",
  tipo: "pro_labore",
  dia: p.dia,
  valor: -Number(p.valor),
  descricao: `${p.socio}: ${p.descricao}`,
  pedidoId: null,
  contaPagarId: null,
  sessaoId: null,
  ref: p.id,
  reparte: COMUM,
});

// ---------------------------------------------------------------- a frente de cada pedido

/**
 * Os pesos de cada pedido (D113; revisão do PR 798, B1 e L2): o pedido do canal delivery vai inteiro para o delivery; o da loja
 * (mesa, balcão, retirada, totem), pelo valor dos itens de cada área, como a conta do caixa: os itens enviados, com o preço
 * gravado no envio, vezes a quantidade que NÃO foi cancelada (`pedido_item_cancelamento`, como em caixa-conta.ts). O pedido todo
 * cancelado usa todos os itens (a venda e a devolução dele se desfazem com os mesmos pesos, em qualquer mês e regime).
 * A área de cada item é a do tipo de produção do TICKET em que ele foi para a produção (o tipo da época da venda, mesmo que o
 * produto mude de tipo depois); o item sem ticket (a bebida da geladeira, que não vai para a produção) ou com tickets de áreas
 * diferentes (o combo) segue o resto do pedido; o pedido sem nenhum item com área vai para a cozinha.
 */
async function pesosDosPedidos(db: Banco, ids: number[]): Promise<Map<number, RepartePronto>> {
  const m = new Map<number, RepartePronto>();
  if (!ids.length) return m;
  const r = await sql<{ id: number; canal: string; coz_vivo: string; caf_vivo: string; vivos: number; coz_todos: string; caf_todos: string }>`
    -- Pelos índices que existem: as rodadas do pedido, os tickets da rodada e os itens do ticket (o item do ticket não tem
    -- índice próprio: a busca item por item lia a tabela inteira para cada item; medido com 109.500 pedidos).
    WITH r AS (SELECT r.id, r.pedido_id FROM pedido_rodada r WHERE r.pedido_id = ANY(${ids}::int[]) AND r.estado = 'enviada'),
    area AS (
      SELECT ti.pedido_item_id AS item, CASE WHEN count(DISTINCT t.area) = 1 THEN min(t.area) END AS area
      FROM r JOIN producao_ticket pt ON pt.rodada_id = r.id JOIN producao_ticket_item ti ON ti.ticket_id = pt.id
      JOIN tipo_producao t ON t.id = pt.tipo_producao_id
      GROUP BY ti.pedido_item_id
    ), canc AS (
      SELECT c.pedido_item_id AS item, sum(c.quantidade) AS q
      FROM r JOIN pedido_item i ON i.rodada_id = r.id JOIN pedido_item_cancelamento c ON c.pedido_item_id = i.id
      GROUP BY c.pedido_item_id
    ), it AS (
      SELECT x.id AS pedido, x.canal, i.id AS item, i.unitario_centavos::bigint AS unitario, i.quantidade AS q, coalesce(cc.q, 0) AS cancelado, a.area
      FROM pedido x
      LEFT JOIN r ON r.pedido_id = x.id
      LEFT JOIN pedido_item i ON i.rodada_id = r.id AND i.unitario_centavos IS NOT NULL
      LEFT JOIN area a ON a.item = i.id
      LEFT JOIN canc cc ON cc.item = i.id
      WHERE x.id = ANY(${ids}::int[])
    )
    SELECT pedido AS id, canal,
      coalesce(sum(unitario * (q - cancelado)) FILTER (WHERE area = 'cozinha' AND q > cancelado), 0)::text AS coz_vivo,
      coalesce(sum(unitario * (q - cancelado)) FILTER (WHERE area = 'cafeteria' AND q > cancelado), 0)::text AS caf_vivo,
      (count(*) FILTER (WHERE item IS NOT NULL AND q > cancelado))::int AS vivos,
      coalesce(sum(unitario * q) FILTER (WHERE area = 'cozinha'), 0)::text AS coz_todos,
      coalesce(sum(unitario * q) FILTER (WHERE area = 'cafeteria'), 0)::text AS caf_todos
    FROM it GROUP BY pedido, canal`.execute(db);
  for (const x of r.rows) {
    const [coz, caf] = x.vivos > 0 ? [Number(x.coz_vivo), Number(x.caf_vivo)] : [Number(x.coz_todos), Number(x.caf_todos)];
    if (x.canal === "delivery") m.set(x.id, { como: "frente", frente: "delivery", texto: "delivery" });
    else if (coz + caf > 0) m.set(x.id, { como: "rateio", pesos: { cozinha: coz, cafeteria: caf } });
    else m.set(x.id, { como: "frente", frente: "cozinha", texto: "pedido" });
  }
  return m;
}

/** A parte de cada frente de cada fato (soma exatamente o valor do fato). */
async function repartirOsFatos(db: Banco, fatos: Fato[]): Promise<(Fato & { porFrente: PorFrente; como: ComoReparte })[]> {
  const ids = [...new Set(fatos.flatMap((f) => (f.reparte.como === "pedido" ? [f.reparte.pedidoId] : [])))];
  const pesos = await pesosDosPedidos(db, ids);
  return fatos.map((f) => {
    const doPedido = f.reparte.como === "pedido";
    const r: RepartePronto = f.reparte.como === "pedido" ? (pesos.get(f.reparte.pedidoId) ?? { como: "frente", frente: "cozinha", texto: "pedido" }) : f.reparte;
    // O pedido da loja reparte pelos itens ("pedido"); o do delivery vai inteiro ("delivery"); o rateio da despesa fixa, "rateio".
    const como: ComoReparte = r.como === "frente" ? r.texto : doPedido ? "pedido" : "rateio";
    const porFrente = r.como === "frente" ? repartirEntreFrentes(f.valor, { [r.frente]: 1 }) : repartirEntreFrentes(f.valor, r.pesos);
    return { ...f, porFrente, como };
  });
}

// ---------------------------------------------------------------- o mês

const esquemaMes = z
  .object({
    mes: z.string({ error: "Mês inválido." }).regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mês no formato 2026-12.").optional(),
    regime: z.enum(REGIMES_DO_RESULTADO, { error: "Escolha competência ou caixa." }).optional(),
  })
  .strict();

const esquemaOrigem = z
  .object({
    mes: z.string({ error: "Mês inválido." }).regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mês no formato 2026-12."),
    regime: z.enum(REGIMES_DO_RESULTADO, { error: "Escolha competência ou caixa." }),
    linha: z.string({ error: "Linha inválida." }).regex(PADRAO_DA_LINHA, "Linha inválida.").or(z.literal("sorveteria")),
    frente: z.enum(FRENTES_DO_RESULTADO, { error: "Frente inválida." }).optional(),
  })
  .strict();

/** A permissão ANTES de ler o pedido: quem não pode recebe 403 (com a recusa na auditoria), não um erro do filtro. */
async function quemVe(db: Banco, ator: Ator | null): Promise<Ator & { unidadeId: number }> {
  const quem = await exigir(db, ator, "financeiro.ver", { tipo: "fin_resultado" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

async function contexto(db: Banco, quem: Ator & { unidadeId: number }, mes: string | undefined, regime: RegimeDoResultado): Promise<Contexto & { mesAberto: boolean; quem: Ator }> {
  const u = (await sql<{ fuso: string; mes: string }>`SELECT fuso_horario AS fuso, to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM') AS mes FROM unidade WHERE id = ${quem.unidadeId}`.execute(db)).rows[0];
  if (!u) throw new ErroDeRegra("nao_encontrado", "Loja não encontrada.");
  const m = mes ?? u.mes;
  if (m < DATA_MINIMA_DO_FATURAMENTO.slice(0, 7)) throw new ErroDeRegra("dados_invalidos", "O mês não pode ser antes de 2020.");
  if (m > u.mes) throw new ErroDeRegra("dados_invalidos", "O mês ainda não começou.");
  const { de, ate } = diasDoMes(m);
  return { db, unidadeId: quem.unidadeId, fuso: u.fuso, mes: m, de, ate, regime, veSocios: pode(quem.cargoAtivo, "financeiro.socios"), mesAberto: m === u.mes, quem };
}

/** Os fatos de uma linha (ou de todas): só as fontes que a linha usa são lidas. */
async function fatosDoMes(c: Contexto, linha: string | null, cats: Map<number, Categoria>): Promise<{ fatos: Fato[]; vendas: VendaSql[] | null; recebiveisDoMes: RecebivelSql[] | null; compras: { totalCentavos: number; contas: number } | null; proLabores: ProLaboreSql[] }> {
  const quer = (l: string) => linha === null || linha === l;
  const doRegime = LINHAS_DO_REGIME[c.regime];
  const fatos: Fato[] = [];
  let vendas: VendaSql[] | null = null;
  let recebiveisDoMes: RecebivelSql[] | null = null;
  let compras: { totalCentavos: number; contas: number } | null = null;
  let pls: ProLaboreSql[] = [];
  const ehCat = linha === null || linha.startsWith("cat.");
  // Vendas: competência, todas no dia; caixa, o dinheiro e o Pix no dia, o cartão no dia em que cai (D111).
  if (quer("vendas") || quer("conta_funcionarios") || quer("taxas_cartao")) {
    if (quer("vendas")) {
      vendas = await vendasLancadas(c);
      for (const v of vendas) if (c.regime === "competencia" || (FORMAS_NO_DIA as readonly string[]).includes(v.forma)) fatos.push(fatoDaVenda(v));
    }
    if (c.regime === "competencia") {
      if (quer("taxas_cartao") || linha === null) {
        recebiveisDoMes = await recebiveisPeloFato(c);
        for (const r of recebiveisDoMes) if (r.taxa !== null && Number(r.taxa) !== 0) fatos.push(fatoDaTaxa(r));
      }
    } else {
      const caem = await recebiveisPelaData(c);
      for (const r of caem) {
        const f = fatoDoCartaoNoCaixa(r);
        if (quer(f.linha)) fatos.push(f);
        if (quer("taxas_cartao") && r.taxa !== null && Number(r.taxa) !== 0) fatos.push(fatoDaTaxa(r));
      }
      if (quer("conta_funcionarios")) fatos.push(...(await quitacoesNoDia(c)));
    }
  }
  if (c.regime === "caixa" && quer("faturas_empresas")) fatos.push(...(await faturasPagas(c)));
  if (quer("diferenca_caixa")) fatos.push(...(await diferencasDosCaixas(c)));
  if (c.regime === "competencia" && (quer("custo_baixa") || quer("perdas"))) fatos.push(...(await custoDoEstoque(c, linha === null ? doRegime : [linha as LinhaFixa])));
  if (ehCat) {
    if (c.regime === "competencia") {
      const r = await contasDoMes(c);
      fatos.push(...r.fatos);
      compras = r.compras;
    }
    fatos.push(...(await pagamentosDoMes(c, cats)));
    if (c.regime === "caixa") fatos.push(...(await pagasPeloSocio(c)));
  }
  if (quer("pro_labore")) {
    pls = await proLabores(c);
    fatos.push(...pls.map(fatoDoProLabore));
  }
  return { fatos: fatos.filter((f) => linha === null || f.linha === linha), vendas, recebiveisDoMes, compras, proLabores: pls };
}

/** Onde a linha entra (seção, grupo, nome e ordem). */
function ondeEntra(chave: string, cats: Map<number, Categoria>): { nome: string; secao: SecaoDoResultado; grupo: string; ordem: number } {
  if ((LINHAS_FIXAS as readonly string[]).includes(chave)) {
    const l = chave as LinhaFixa;
    const doGrupo = (k: string) => [...cats.values()].find((x) => x.grupoChave === k);
    const grupo = l === "taxas_cartao" ? (doGrupo("taxas")?.grupo ?? "Taxas e tarifas") : SECAO_DA_LINHA_FIXA[l] === "custo" ? (doGrupo("custo")?.grupo ?? "Custo das vendas") : l === "pro_labore" ? "Sócios" : (doGrupo("receitas")?.grupo ?? "Receitas");
    const ordemDoGrupo = l === "taxas_cartao" ? (doGrupo("taxas")?.ordemDoGrupo ?? 0) : 0;
    return { nome: NOME_DA_LINHA_FIXA[l], secao: SECAO_DA_LINHA_FIXA[l], grupo, ordem: ordemDoGrupo * 1_000_000 + LINHAS_FIXAS.indexOf(l) };
  }
  const cat = cats.get(Number(chave.slice(4)));
  if (!cat) return { nome: "Categoria", secao: "despesas", grupo: "Outras", ordem: 999_999_999 };
  const secao: SecaoDoResultado = cat.tipo === "custo" ? "custo" : cat.tipo === "investimento" ? "abaixo" : "despesas";
  return { nome: cat.nome, secao, grupo: cat.grupo, ordem: cat.ordemDoGrupo * 1_000_000 + 1000 + cat.ordem };
}

const total = (linhas: readonly { porFrente: PorFrente; totalCentavos: number }[]): TotalDoResultado => ({
  porFrente: linhas.reduce((a, l) => somarPorFrente(a, l.porFrente), SEM_VALOR),
  totalCentavos: linhas.reduce((a, l) => a + l.totalCentavos, 0),
});

/**
 * O resultado do mês, por competência (padrão) ou por caixa (H2), por frente (H14). Cada linha é a soma dos registros de origem
 * dela, e a soma das frentes é exatamente o total (o teste confere contra as tabelas de origem, por força bruta).
 */
export async function resultadoDoMes(db: Banco, ator: Ator | null, dados: unknown = {}): Promise<ResultadoDoMes> {
  const quem = await quemVe(db, ator);
  const d = validar(esquemaMes, dados ?? {});
  // Todas as leituras numa foto só do banco (revisão do PR 798, L6): os números conversam entre si mesmo com a loja gravando.
  return db.transaction().setIsolationLevel("repeatable read").setAccessMode("read only").execute((trx) => montarOResultado(trx, quem, d.mes, d.regime ?? "competencia"));
}

async function montarOResultado(db: Banco, quem: Ator & { unidadeId: number }, mes: string | undefined, regime: RegimeDoResultado): Promise<ResultadoDoMes> {
  const c = await contexto(db, quem, mes, regime);
  const cats = await categorias(db);
  const { fatos, vendas, recebiveisDoMes, compras, proLabores: pls } = await fatosDoMes(c, null, cats);
  const repartidos = await repartirOsFatos(db, fatos);
  const porLinha = new Map<string, { porFrente: PorFrente; totalCentavos: number; registros: number }>();
  for (const f of repartidos) {
    const a = porLinha.get(f.linha) ?? { porFrente: SEM_VALOR, totalCentavos: 0, registros: 0 };
    porLinha.set(f.linha, { porFrente: somarPorFrente(a.porFrente, f.porFrente), totalCentavos: a.totalCentavos + f.valor, registros: a.registros + 1 });
  }
  // As linhas fixas do regime aparecem sempre (mesmo zeradas); as do plano, só com algum registro.
  for (const l of LINHAS_DO_REGIME[c.regime]) if (!porLinha.has(l)) porLinha.set(l, { porFrente: SEM_VALOR, totalCentavos: 0, registros: 0 });
  const linhas: (LinhaDoResultadoDoMes & { ordem: number })[] = [...porLinha.entries()].map(([chave, v]) => ({ chave, ...ondeEntra(chave, cats), ...v }));
  linhas.sort((a, b) => SECOES_DO_RESULTADO.indexOf(a.secao) - SECOES_DO_RESULTADO.indexOf(b.secao) || a.ordem - b.ordem || a.chave.localeCompare(b.chave));
  const secoes = Object.fromEntries(SECOES_DO_RESULTADO.map((s) => [s, total(linhas.filter((l) => l.secao === s))])) as Record<SecaoDoResultado, TotalDoResultado>;
  const operacao = total([secoes.receitas, secoes.custo, secoes.despesas]);
  const resultado = total([operacao, secoes.abaixo]);
  // Quem não tem financeiro.socios (R6, decisão 0011; revisão do PR 798, B2) recebe só até o resultado da operação: as linhas de
  // baixo (o pró-labore e os investimentos), o total delas e o resultado do mês nem vêm (nenhum número dá para calcular o pró-labore).
  const visiveis = c.veSocios ? linhas : linhas.filter((l) => l.secao !== "abaixo");
  // A conta lançada à mão na categoria "Taxas de cartão" pode somar com a taxa calculada nas vendas (L7).
  const taxaDeCartao = [...cats.values()].find((x) => x.chave === "taxas.cartao");
  const contaNaTaxaDeCartao = !!taxaDeCartao && (porLinha.get(linhaDaCategoria(taxaDeCartao.id))?.registros ?? 0) > 0;

  // O pró-labore de cada sócio, só para quem tem financeiro.socios (R6).
  let proLaborePorSocio: ProLaboreDoSocio[] | null = null;
  if (c.veSocios) {
    const m = new Map<number, ProLaboreDoSocio>();
    for (const p of pls) {
      const a = m.get(p.socio_id) ?? { socioId: p.socio_id, socio: p.socio, totalCentavos: 0 };
      m.set(p.socio_id, { ...a, totalCentavos: a.totalCentavos - Number(p.valor) });
    }
    proLaborePorSocio = [...m.values()].sort((a, b) => a.socio.localeCompare(b.socio, "pt-BR") || a.socioId - b.socioId);
  }

  const sorveteria = (
    await sql<{ total: string; dias: number }>`
      SELECT coalesce(sum(t), 0)::text AS total, count(*)::int AS dias FROM (
        SELECT li.competencia, sum(li.valor_centavos) AS t FROM fin_lancamento l JOIN fin_lancamento_linha li ON li.lancamento_id = l.id
        WHERE l.unidade_id = ${c.unidadeId} AND l.origem_tipo = 'sorveteria_dia' AND li.competencia BETWEEN ${c.de}::date AND ${c.ate}::date
        GROUP BY li.competencia HAVING sum(li.valor_centavos) <> 0) x`.execute(db)
  ).rows[0]!;

  const pendencias = await pendenciasDoMes(c, vendas ?? [], recebiveisDoMes);
  return {
    mes: c.mes,
    regime: c.regime,
    de: c.de,
    ate: c.ate,
    mesAberto: c.mesAberto,
    linhas: visiveis.map(({ ordem: _o, ...l }) => l),
    secoes: { ...secoes, abaixo: c.veSocios ? secoes.abaixo : null },
    operacao,
    resultado: c.veSocios ? resultado : null,
    contaNaTaxaDeCartao,
    proLaborePorSocio,
    sorveteria: { totalCentavos: Number(sorveteria.total), dias: sorveteria.dias },
    comprasDoEstoque: c.regime === "competencia" ? (compras ?? { totalCentavos: 0, contas: 0 }) : null,
    pendencias,
    veSocios: c.veSocios,
  };
}

/** O que ainda não entrou: fechamentos esperando, vendas no cartão sem taxa (D121) e as que o sistema ainda está calculando. */
async function pendenciasDoMes(c: Contexto, vendas: VendaSql[], recebiveisDoMes: RecebivelSql[] | null): Promise<PendenciasDoResultado> {
  const esperando = (
    await sql<{ n: number }>`
      SELECT count(*)::int AS n FROM caixa_sessao s
      WHERE s.unidade_id = ${c.unidadeId} AND s.fechada_em IS NOT NULL AND s.fechada_em >= ${inicio(c)} AND s.fechada_em < ${fim(c)}
        AND NOT EXISTS (SELECT 1 FROM fin_lancamento l WHERE l.origem_tipo = 'caixa_fechamento' AND l.origem_id = s.id::text)`.execute(c.db)
  ).rows[0]!.n;
  const rec = recebiveisDoMes ?? (await recebiveisPeloFato(c));
  const semTaxa = rec.filter((r) => r.taxa === null);
  return {
    fechamentosEsperando: esperando,
    cartaoSemTaxa: { quantidade: semTaxa.length, brutoCentavos: semTaxa.reduce((a, r) => a + Number(r.bruto), 0) },
    cartaoCalculando: vendas.filter((v) => ehCartao(v.forma) && !v.recebivel).length,
  };
}

/**
 * A origem de um número do resultado (todo número abre a origem): os registros que formam a linha (ou só a parte de uma frente),
 * com o dia, o que é, o pedido ou a conta, o valor e a parte de cada frente. O total vem sempre inteiro (até 500 itens na lista).
 * O pró-labore e os investimentos só abrem com `financeiro.socios` (R6); a sorveteria abre os dias dela (à parte, fora do resultado).
 */
export async function origemDoResultado(db: Banco, ator: Ator | null, dados: unknown): Promise<OrigemDoResultado> {
  const quem = await quemVe(db, ator);
  const d = validar(esquemaOrigem, dados);
  // As linhas abaixo do resultado da operação (o pró-labore e os investimentos) só abrem com financeiro.socios (R6; B2 da revisão
  // do PR 798), com a recusa na auditoria, antes da leitura.
  const doPlano = d.linha.startsWith("cat.") ? (await categorias(db)).get(Number(d.linha.slice(4))) : undefined;
  if (d.linha === "pro_labore" || doPlano?.tipo === "investimento") await exigir(db, quem, "financeiro.socios", { tipo: "fin_socio_movimento" });
  return db.transaction().setIsolationLevel("repeatable read").setAccessMode("read only").execute((trx) => montarAOrigem(trx, quem, d));
}

async function montarAOrigem(db: Banco, quem: Ator & { unidadeId: number }, d: z.infer<typeof esquemaOrigem>): Promise<OrigemDoResultado> {
  const c = await contexto(db, quem, d.mes, d.regime);
  const cats = await categorias(db);
  let fatos: Fato[];
  let nome: string;
  if (d.linha === "sorveteria") {
    nome = "Sorveteria 60 Sabores (à parte)";
    const r = await sql<{ dia: string; valor: string }>`
      SELECT to_char(li.competencia, 'YYYY-MM-DD') AS dia, sum(li.valor_centavos)::text AS valor
      FROM fin_lancamento l JOIN fin_lancamento_linha li ON li.lancamento_id = l.id
      WHERE l.unidade_id = ${c.unidadeId} AND l.origem_tipo = 'sorveteria_dia' AND li.competencia BETWEEN ${c.de}::date AND ${c.ate}::date
      GROUP BY 1 HAVING sum(li.valor_centavos) <> 0`.execute(db);
    fatos = r.rows.map((x, i) => ({ linha: "sorveteria", tipo: "sorveteria", dia: x.dia, valor: Number(x.valor), descricao: "Fechamento do dia (sistema da franquia)", pedidoId: null, contaPagarId: null, sessaoId: null, ref: i, reparte: COMUM }));
  } else {
    if ((LINHAS_FIXAS as readonly string[]).includes(d.linha) && !LINHAS_DO_REGIME[c.regime].includes(d.linha as LinhaFixa))
      throw new ErroDeRegra("dados_invalidos", `Esta linha não existe no resultado por ${c.regime === "caixa" ? "caixa" : "competência"}.`);
    if (d.linha.startsWith("cat.") && !cats.has(Number(d.linha.slice(4)))) throw new ErroDeRegra("nao_encontrado", "Categoria não encontrada.");
    nome = ondeEntra(d.linha, cats).nome;
    fatos = (await fatosDoMes(c, d.linha, cats)).fatos;
  }
  const repartidos = await repartirOsFatos(db, fatos);
  const daFrente = d.frente ? repartidos.filter((f) => f.porFrente[d.frente!] !== 0) : repartidos;
  daFrente.sort((a, b) => a.dia.localeCompare(b.dia) || a.tipo.localeCompare(b.tipo) || a.ref - b.ref || (a.pedidoId ?? 0) - (b.pedidoId ?? 0));
  const porFrente = repartidos.reduce((a, f) => somarPorFrente(a, f.porFrente), SEM_VALOR);
  const itens: ItemDaOrigem[] = daFrente.slice(0, ORIGEM_DO_RESULTADO_NO_MAXIMO).map((f) => ({
    tipo: f.tipo,
    dia: f.dia,
    descricao: f.descricao,
    pedidoId: f.pedidoId,
    contaPagarId: f.contaPagarId,
    sessaoId: f.sessaoId,
    valorCentavos: f.valor,
    porFrente: f.porFrente,
    reparte: f.como,
  }));
  return {
    mes: c.mes,
    regime: c.regime,
    linha: d.linha,
    nome,
    frente: d.frente ?? null,
    itens,
    totalCentavos: d.frente ? porFrente[d.frente] : repartidos.reduce((a, f) => a + f.valor, 0),
    porFrente,
    registros: daFrente.length,
    cortado: daFrente.length > ORIGEM_DO_RESULTADO_NO_MAXIMO,
  };
}
