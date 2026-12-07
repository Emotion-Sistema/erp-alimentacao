/**
 * Relatório de vendas (decisão 0042, parte 10): vendas, pedidos e tíquete médio do período com a
 * comparação, a linha por hora ou por dia, os mais vendidos e as vendas por canal. Tudo do banco, com as
 * somas feitas lá (bigint), no fuso da loja.
 *
 * "Vendas" é a mesma definição da tela Hoje (`itensVendidos`): Hoje, Ontem, 7 dias e Mês usam os mesmos
 * limites (`intervalosDoPainel`), então o número de hoje é o mesmo nas duas telas (o teste confere).
 *
 * Permissão no servidor (ver `relatorio-vendas-comum.ts`): a tela pede `caixa.fechamentos_ver`; Mês e
 * Personalizado pedem `faturamento.ver`. Recusa vai para a auditoria (`exigir`).
 *
 * O lucro bruto e a margem por categoria NÃO estão aqui: falta a regra de qual custo usar (pendência da
 * parte 10 para o responsável). A permissão deles já está decidida (`podeVerLucroBruto`).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { ErroDeRegra } from "./erros";
import { intervalosDoPainel, type IntervalosDoPainel } from "./painel-hoje";
import { ticketMedio, type NumeroComparado } from "./painel-hoje-comum";
import { pode } from "./permissoes";
import {
  ACAO_DO_RELATORIO_DE_VENDAS,
  CANAIS_DO_RELATORIO,
  DATA_MINIMA_DO_RELATORIO,
  DIAS_MAXIMOS_DO_RELATORIO,
  MAIS_VENDIDOS_NO_DETALHE,
  NOME_DO_CANAL_DO_RELATORIO,
  PERIODOS_DO_RELATORIO,
  acaoDoPeriodoDoRelatorio,
  diaCurto,
  diaLongo,
  participacaoEmDecimos,
  periodosDoRelatorio,
  type CanalDoRelatorio,
  type LinhaDoCanal,
  type MaisVendido,
  type PeriodoDoRelatorio,
  type PontoDoRelatorio,
  type RelatorioDeVendas,
} from "./relatorio-vendas-comum";
import { exigir, type Ator } from "./sessao";
import { itensVendidos } from "./vendas-itens";

export * from "./relatorio-vendas-comum";

const DIAS_DA_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"] as const;
const diaPassado = (dow: number) => `${DIAS_DA_SEMANA[dow]} ${dow === 0 || dow === 6 ? "passado" : "passada"}`;

const data = z.iso.date({ error: "Data em formato inválido (use AAAA-MM-DD)." });
const esquema = z
  .strictObject(
    {
      periodo: z.enum(PERIODOS_DO_RELATORIO, { error: "Período inválido." }).optional(),
      de: data.optional(),
      ate: data.optional(),
    },
    { error: "Período inválido." },
  )
  .superRefine((d, ctx) => {
    if (d.periodo !== "personalizado") {
      if (d.de !== undefined || d.ate !== undefined) ctx.addIssue({ code: "custom", message: "Datas só no período personalizado." });
      return;
    }
    if (!d.de || !d.ate) return ctx.addIssue({ code: "custom", message: "Escolha a data inicial e a final." });
    if (d.de < DATA_MINIMA_DO_RELATORIO) return ctx.addIssue({ code: "custom", message: `A data inicial não pode ser antes de ${diaLongo(DATA_MINIMA_DO_RELATORIO)}.` });
    if (d.de > d.ate) return ctx.addIssue({ code: "custom", message: "A data inicial vem antes da final." });
    const dias = (Date.parse(d.ate) - Date.parse(d.de)) / 86_400_000 + 1;
    if (dias > DIAS_MAXIMOS_DO_RELATORIO) ctx.addIssue({ code: "custom", message: `Período de no máximo ${DIAS_MAXIMOS_DO_RELATORIO} dias.` });
  });

/** Os limites do período personalizado (dias inteiros) e dos mesmos tantos dias logo antes. */
async function intervalosPersonalizados(db: Banco, unidadeId: number, de: string, ate: string, agora: Date): Promise<IntervalosDoPainel & { hoje: string }> {
  const r = await sql<{ fuso: string; de: Date; ate: Date; ant_de: Date; ant_ate: Date; dias: number; hoje: string; ant_dia_de: string; ant_dia_ate: string }>`
    WITH b AS (SELECT u.fuso_horario AS fuso, ${de}::date AS de, ${ate}::date AS ate FROM unidade u WHERE u.id = ${unidadeId})
    SELECT fuso, de::timestamp AT TIME ZONE fuso AS de, (ate + 1)::timestamp AT TIME ZONE fuso AS ate,
      (de - (ate - de + 1))::timestamp AT TIME ZONE fuso AS ant_de, de::timestamp AT TIME ZONE fuso AS ant_ate,
      (ate - de + 1)::int AS dias, to_char((${agora}::timestamptz AT TIME ZONE fuso)::date, 'YYYY-MM-DD') AS hoje,
      to_char(de - (ate - de + 1), 'YYYY-MM-DD') AS ant_dia_de, to_char(de - 1, 'YYYY-MM-DD') AS ant_dia_ate
    FROM b`.execute(db);
  const x = r.rows[0];
  if (!x) throw new ErroDeRegra("nao_encontrado", "Loja não encontrada.");
  return {
    fuso: x.fuso,
    de: x.de,
    ate: x.ate,
    antDe: x.ant_de,
    antAte: x.ant_ate,
    antAteGrafico: x.ant_ate,
    diaDe: de,
    diaAte: ate,
    antDiaDe: x.ant_dia_de,
    antDiaAte: x.ant_dia_ate,
    dowAnterior: 0,
    horaAgora: -1,
    dias: x.dias,
    hoje: x.hoje,
  };
}

type Linha = { tipo: "total" | "balde" | "canal" | "produto"; serie: "atual" | "anterior"; chave: string | null; centavos: string; pedidos: number; quantidade: number };

/**
 * Tudo numa consulta só, sobre as mesmas linhas vendidas: os totais do período e do anterior, a linha do
 * gráfico (por hora num dia só; senão por dia), os canais e os produtos do período.
 * `ate` fecha os números; `ate_g` fecha o gráfico (em Hoje, o dia comparado inteiro).
 */
async function somas(db: Banco, unidadeId: number, i: IntervalosDoPainel, porHora: boolean, comProdutos: boolean): Promise<Linha[]> {
  const balde = porHora
    ? sql`extract(hour FROM v.enviada_em AT TIME ZONE ${i.fuso})::int`
    : sql`((v.enviada_em AT TIME ZONE ${i.fuso})::date - (v.de AT TIME ZONE ${i.fuso})::date)::int`;
  const r = await sql<Linha>`
    WITH v AS MATERIALIZED (
      SELECT s.serie, s.de, s.ate, x.pedido_id, x.canal, x.tipo, x.enviada_em, x.produto_id, x.quantidade, x.valor
      FROM (VALUES ('atual', ${i.de}::timestamptz, ${i.ate}::timestamptz, ${i.ate}::timestamptz),
                   ('anterior', ${i.antDe}::timestamptz, ${i.antAte}::timestamptz, ${i.antAteGrafico}::timestamptz)) AS s(serie, de, ate, ate_g)
      JOIN LATERAL (${itensVendidos(unidadeId, sql`s.de`, sql`s.ate_g`)}) x ON true
    ), n AS (SELECT * FROM v WHERE v.enviada_em < v.ate)
    SELECT 'total' AS tipo, t.serie, NULL::text AS chave, coalesce(sum(n.valor), 0)::text AS centavos,
      count(DISTINCT n.pedido_id)::int AS pedidos, coalesce(sum(n.quantidade), 0)::int AS quantidade
    FROM (VALUES ('atual'), ('anterior')) AS t(serie) LEFT JOIN n ON n.serie = t.serie
    GROUP BY t.serie
    UNION ALL
    SELECT 'balde', v.serie, (${balde})::text, sum(v.valor)::text, 0, 0 FROM v GROUP BY 2, 3
    UNION ALL
    SELECT 'canal', n.serie, CASE WHEN n.canal = 'delivery' THEN 'delivery' ELSE n.tipo END, sum(n.valor)::text, count(DISTINCT n.pedido_id)::int, 0
    FROM n WHERE n.serie = 'atual' GROUP BY 2, 3
    ${comProdutos ? sql`UNION ALL
    SELECT 'produto', n.serie, n.produto_id::text, sum(n.valor)::text, 0, sum(n.quantidade)::int
    FROM n WHERE n.serie = 'atual' GROUP BY 2, 3` : sql``}`.execute(db);
  return r.rows;
}

/**
 * Monta o Relatório de vendas. `dados`: `{ periodo?, de?, ate? }` (o personalizado com as duas datas).
 * `opcoes.agora` só para testes (o instante de "agora"; sem ele, o relógio do banco).
 */
export async function relatorioDeVendas(db: Banco, ator: Ator | null, dados: unknown = {}, opcoes: { agora?: Date; tempoMaximoMs?: number } = {}): Promise<RelatorioDeVendas> {
  const quem = await exigir(db, ator, ACAO_DO_RELATORIO_DE_VENDAS, { tipo: "relatorio_vendas" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const unidadeId = quem.unidadeId;
  const d = esquema.safeParse(dados ?? {});
  if (!d.success) throw new ErroDeRegra("dados_invalidos", [...new Set(d.error.issues.map((x) => x.message))].join(" "));
  const periodo: PeriodoDoRelatorio = d.data.periodo ?? "hoje";
  // Mês e Personalizado são faturamento: quem não tem é recusado (e fica na auditoria).
  if (acaoDoPeriodoDoRelatorio(periodo) !== ACAO_DO_RELATORIO_DE_VENDAS) await exigir(db, quem, acaoDoPeriodoDoRelatorio(periodo), { tipo: "relatorio_vendas" });

  // Quantidades (pedidos, tíquete, mais vendidos e pedidos por canal): a mesma regra da tela Hoje, só com
  // `pedidos.ver_todos`. O financeiro vê o dinheiro, mas não a contagem dos pedidos.
  const verPedidos = pode(quem.cargoAtivo, "pedidos.ver_todos");

  // Só leitura, com tempo máximo: um período pesado não segura o banco (vira o aviso "tente um menor").
  const tempo = Math.max(1, Math.floor(opcoes.tempoMaximoMs ?? TEMPO_MAXIMO_MS));
  try {
    return await db.transaction().execute(async (trx) => {
      await sql`SET TRANSACTION READ ONLY`.execute(trx);
      await sql.raw(`SET LOCAL statement_timeout = ${tempo}`).execute(trx);
      return montar(trx, { unidadeId, cargoAtivo: quem.cargoAtivo }, periodo, d.data, verPedidos, opcoes.agora);
    });
  } catch (e) {
    if ((e as { code?: string })?.code === "57014") throw new ErroDeRegra("dados_invalidos", "O período é grande demais para ler agora. Tente um período menor.");
    throw e;
  }
}

/** Tempo máximo das consultas do relatório (15 s). */
const TEMPO_MAXIMO_MS = 15_000;

async function montar(
  db: Banco,
  quem: { unidadeId: number; cargoAtivo: string | null },
  periodo: PeriodoDoRelatorio,
  pedido: { de?: string; ate?: string },
  verPedidos: boolean,
  agoraDoTeste: Date | undefined,
): Promise<RelatorioDeVendas> {
  const unidadeId = quem.unidadeId;
  const d = { data: pedido };
  const agora = agoraDoTeste ?? (await sql<{ agora: Date }>`SELECT now() AS agora`.execute(db)).rows[0]!.agora;
  let i: IntervalosDoPainel;
  let hoje: string;
  if (periodo === "personalizado") {
    const p = await intervalosPersonalizados(db, unidadeId, d.data.de!, d.data.ate!, agora);
    if (p.diaAte > p.hoje) throw new ErroDeRegra("dados_invalidos", "A data final não pode passar de hoje.");
    i = p;
    hoje = p.hoje;
  } else {
    i = await intervalosDoPainel(db, unidadeId, periodo, agora);
    hoje = periodo === "hoje" || periodo === "7dias" || periodo === "mes" ? i.diaAte : (await intervalosDoPainel(db, unidadeId, "hoje", agora)).diaAte;
  }

  const porHora = i.dias === 1;
  const linhas = await somas(db, unidadeId, i, porHora, verPedidos);
  const total = (serie: "atual" | "anterior") => linhas.find((x) => x.tipo === "total" && x.serie === serie)!;
  const a = total("atual");
  const b = total("anterior");
  const vendasCentavos: NumeroComparado = { atual: Number(a.centavos), anterior: Number(b.centavos) };
  const pedidos: NumeroComparado = { atual: a.pedidos, anterior: b.pedidos };

  const baldes = linhas.filter((x) => x.tipo === "balde");
  const valor = (serie: "atual" | "anterior", k: number) => Number(baldes.find((x) => x.serie === serie && Number(x.chave) === k)?.centavos ?? 0);
  const pontos: PontoDoRelatorio[] = [];
  if (porHora) {
    // Das horas com venda (do período ou da comparação, mais a hora de agora em Hoje); sem venda, 9h às 22h.
    const horas = baldes.map((x) => Number(x.chave));
    if (horas.length && periodo === "hoje") horas.push(i.horaAgora);
    const de = horas.length ? Math.min(...horas) : 9;
    const ate = horas.length ? Math.max(...horas) : 22;
    for (let h = de; h <= ate; h++) pontos.push({ rotulo: `${h}h`, atual: periodo === "hoje" && h > i.horaAgora ? null : valor("atual", h), anterior: valor("anterior", h) });
  } else {
    const [ano, mes, dia] = i.diaDe.split("-").map(Number) as [number, number, number];
    for (let k = 0; k < i.dias; k++) {
      const iso = new Date(Date.UTC(ano, mes - 1, dia + k)).toISOString().slice(0, 10);
      pontos.push({ rotulo: diaCurto(iso), atual: valor("atual", k), anterior: valor("anterior", k) });
    }
  }

  const doCanal = new Map(linhas.filter((x) => x.tipo === "canal").map((x) => [x.chave as CanalDoRelatorio, x]));
  const canais: LinhaDoCanal[] = CANAIS_DO_RELATORIO.filter((c) => doCanal.has(c)).map((c) => {
    const x = doCanal.get(c)!;
    const v = Number(x.centavos);
    return {
      canal: c,
      nome: NOME_DO_CANAL_DO_RELATORIO[c],
      pedidos: verPedidos ? x.pedidos : null,
      valorCentavos: v,
      participacaoDecimos: participacaoEmDecimos(v, vendasCentavos.atual),
      ticketCentavos: verPedidos ? ticketMedio(v, x.pedidos) : null,
    };
  });

  const produtos = linhas
    .filter((x) => x.tipo === "produto")
    .map((x) => ({ produtoId: Number(x.chave), quantidade: x.quantidade, valorCentavos: Number(x.centavos) }))
    .sort((p, q) => q.quantidade - p.quantidade || q.valorCentavos - p.valorCentavos || p.produtoId - q.produtoId)
    .slice(0, MAIS_VENDIDOS_NO_DETALHE);
  const nomes = produtos.length
    ? (
        await sql<{ id: number; nome: string; categoria: string }>`
          SELECT p.id, p.nome, c.nome AS categoria FROM produto p JOIN categoria c ON c.id = p.categoria_id WHERE p.id = ANY(${produtos.map((p) => p.produtoId)}::int[])`.execute(db)
      ).rows
    : [];
  const nomeDe = new Map(nomes.map((x) => [x.id, x]));
  const maisVendidos: MaisVendido[] = produtos.map((p) => ({ ...p, nome: nomeDe.get(p.produtoId)?.nome ?? "Produto", categoria: nomeDe.get(p.produtoId)?.categoria ?? "" }));

  const comparacao =
    periodo === "hoje" || periodo === "ontem" ? diaPassado(i.dowAnterior) : periodo === "7dias" ? "7 dias antes" : periodo === "mes" ? "mês passado" : i.dias === 1 ? "o dia antes" : `os ${i.dias} dias antes`;

  return {
    periodo,
    periodos: periodosDoRelatorio(quem.cargoAtivo),
    de: i.diaDe,
    ate: i.diaAte,
    anteriorDe: i.antDiaDe,
    anteriorAte: i.antDiaAte,
    comparacao,
    agora: agora.toISOString(),
    fuso: i.fuso,
    hoje,
    vendasCentavos,
    pedidos: verPedidos ? pedidos : null,
    ticketCentavos: verPedidos ? { atual: ticketMedio(vendasCentavos.atual, pedidos.atual), anterior: ticketMedio(vendasCentavos.anterior, pedidos.anterior) } : null,
    grafico: { tipo: porHora ? "hora" : "dia", pontos },
    maisVendidos: verPedidos ? maisVendidos : null,
    canais,
  };
}
