/**
 * Relatório de vendas (decisão 0042, parte 10): o que o servidor devolve, quem vê cada parte e as contas
 * pequenas que a tela faz. Sem banco: serve à tela e ao servidor. Dinheiro sempre em centavos inteiros;
 * porcentagem em décimos de ponto (inteiro), para não perder precisão.
 *
 * Quem vê (RC-12, decisões 0039, 0041 e 0042; nenhuma permissão nova):
 * - a tela: `caixa.fechamentos_ver`, a mesma ação das vendas da tela Hoje (sócios, administrador, gerente
 *   e financeiro). O supervisor não vê valor em dinheiro e não abre a tela (hipótese reversível da parte 10);
 * - Mês e Personalizado: `faturamento.ver` (sócios, administrador e financeiro), como o Mês da tela Hoje;
 * - lucro bruto e margem: `custos.ver` E `faturamento.ver` (a combinação que deixa só o gerente de fora,
 *   como o RC-16 pede: ele não vê margem nem nada que revele o faturamento da empresa).
 */
import { CANAIS_DO_HISTORICO, NOME_DO_CANAL_DO_HISTORICO, type CanalDoHistorico } from "./pedidos-comum";
import { pode, type Acao } from "./permissoes";
import type { NumeroComparado } from "./painel-hoje-comum";

export const PERIODOS_DO_RELATORIO = ["hoje", "ontem", "7dias", "mes", "personalizado"] as const;
export type PeriodoDoRelatorio = (typeof PERIODOS_DO_RELATORIO)[number];

export const NOME_DO_PERIODO_DO_RELATORIO: Readonly<Record<PeriodoDoRelatorio, string>> = {
  hoje: "Hoje",
  ontem: "Ontem",
  "7dias": "7 dias",
  mes: "Mês",
  personalizado: "Personalizado",
};

/** O período personalizado não começa antes desta data (antes dela não há venda no sistema). */
export const DATA_MINIMA_DO_RELATORIO = "2020-01-01";

/** O período personalizado tem no máximo este número de dias (um ano, com o dia 29 de fevereiro). */
export const DIAS_MAXIMOS_DO_RELATORIO = 366;

/** Quantos produtos a lista dos mais vendidos traz (o bloco mostra os 5 primeiros; o detalhe, todos). */
export const MAIS_VENDIDOS_NO_DETALHE = 20;
export const MAIS_VENDIDOS_NO_BLOCO = 5;

/** Ação que abre a tela: o dinheiro do dia, como nas vendas da tela Hoje. */
export const ACAO_DO_RELATORIO_DE_VENDAS: Acao = "caixa.fechamentos_ver";

/** Ação de cada período: Mês e Personalizado são faturamento (decisão 0041); os outros, o dinheiro do dia. */
export function acaoDoPeriodoDoRelatorio(periodo: PeriodoDoRelatorio): Acao {
  return periodo === "mes" || periodo === "personalizado" ? "faturamento.ver" : ACAO_DO_RELATORIO_DE_VENDAS;
}

/** As ações que o lucro bruto e a margem pedem, todas juntas. */
export const ACOES_DO_LUCRO_BRUTO: readonly Acao[] = ["custos.ver", "faturamento.ver"];

/** O cargo vê o lucro bruto e a margem por categoria (os dois sócios, o administrador e o financeiro). */
export function podeVerLucroBruto(cargoAtivo: string | null | undefined): boolean {
  return ACOES_DO_LUCRO_BRUTO.every((a) => pode(cargoAtivo, a));
}

/** Os botões de período que o cargo pode usar. */
export function periodosDoRelatorio(cargoAtivo: string | null | undefined): PeriodoDoRelatorio[] {
  if (!pode(cargoAtivo, ACAO_DO_RELATORIO_DE_VENDAS)) return [];
  return PERIODOS_DO_RELATORIO.filter((p) => pode(cargoAtivo, acaoDoPeriodoDoRelatorio(p)));
}

export function ehPeriodoDoRelatorio(v: unknown): v is PeriodoDoRelatorio {
  return typeof v === "string" && (PERIODOS_DO_RELATORIO as readonly string[]).includes(v);
}

export type CanalDoRelatorio = CanalDoHistorico;
export const CANAIS_DO_RELATORIO = CANAIS_DO_HISTORICO;
/** Os mesmos nomes da busca de pedidos (Histórico): mesa, balcão e retirada da loja, e o delivery. */
export const NOME_DO_CANAL_DO_RELATORIO = NOME_DO_CANAL_DO_HISTORICO;

/** Um ponto do gráfico: hora do dia ("11h") ou dia ("29/11"). `atual` nulo = ainda não chegou. */
export type PontoDoRelatorio = { rotulo: string; atual: number | null; anterior: number };

export type LinhaDoCanal = {
  canal: CanalDoRelatorio;
  nome: string;
  /** Nulo para quem não tem `pedidos.ver_todos` (a regra das quantidades da tela Hoje). */
  pedidos: number | null;
  valorCentavos: number;
  /** Participação nas vendas, em décimos de ponto (395 = 39,5%). */
  participacaoDecimos: number;
  /** Nulo junto com `pedidos`. */
  ticketCentavos: number | null;
};

export type MaisVendido = { produtoId: number; nome: string; categoria: string; quantidade: number; valorCentavos: number };

export type RelatorioDeVendas = {
  periodo: PeriodoDoRelatorio;
  /** Os botões de período que o cargo pode usar. */
  periodos: PeriodoDoRelatorio[];
  /** Primeiro e último dia do período e do anterior, no fuso da loja (AAAA-MM-DD). */
  de: string;
  ate: string;
  anteriorDe: string;
  anteriorAte: string;
  /** Com o que se compara ("sábado passado", "7 dias antes", "mês passado", "os 30 dias antes"). */
  comparacao: string;
  /** Agora, no relógio do servidor (ISO), e o fuso da loja. */
  agora: string;
  fuso: string;
  /** Hoje no fuso da loja (AAAA-MM-DD): o limite do período personalizado. */
  hoje: string;
  vendasCentavos: NumeroComparado;
  /**
   * Pedidos e tíquete médio (que revela a quantidade de pedidos): só com `pedidos.ver_todos`, como na tela Hoje.
   * Nulos para quem vê o dinheiro sem ver os pedidos (o financeiro).
   */
  pedidos: NumeroComparado | null;
  ticketCentavos: NumeroComparado | null;
  /** Linha por hora (um dia só) ou por dia, em centavos. */
  grafico: { tipo: "hora" | "dia"; pontos: PontoDoRelatorio[] };
  /** Os mais vendidos (em unidades), do maior para o menor; até MAIS_VENDIDOS_NO_DETALHE. Nulo sem `pedidos.ver_todos`. */
  maisVendidos: MaisVendido[] | null;
  /** Vendas por canal, só os canais com venda, na ordem do catálogo. */
  canais: LinhaDoCanal[];
};

/** Variação em décimos de ponto percentual (62 = +6,2%); nulo quando o anterior é zero (sem base). */
export function variacaoEmDecimos(n: NumeroComparado): number | null {
  if (n.anterior === 0) return null;
  const x = ((n.atual - n.anterior) * 1000) / n.anterior;
  // Arredonda a metade para longe do zero, igual para subida e descida.
  return Math.sign(x) * Math.round(Math.abs(x));
}

/** Parte de um total em décimos de ponto percentual (zero quando o total é zero). */
export function participacaoEmDecimos(parte: number, total: number): number {
  return total > 0 ? Math.round((parte * 1000) / total) : 0;
}

/**
 * Uma célula da planilha (o Excel brasileiro lê como número), só com inteiros: centavos viram "12,50" e décimos de
 * ponto viram "39,5"; o sinal vai na frente quando é negativo ("-0,05"). Nada de divisão com vírgula flutuante.
 */
function inteiroNaPlanilha(n: number, casas: 1 | 2): string {
  const base = casas === 2 ? 100 : 10;
  const a = Math.abs(Math.trunc(n));
  return `${n < 0 ? "-" : ""}${Math.trunc(a / base)},${String(a % base).padStart(casas, "0")}`;
}
export const centavosNaPlanilha = (centavos: number) => inteiroNaPlanilha(centavos, 2);
export const decimosNaPlanilha = (decimos: number) => inteiroNaPlanilha(decimos, 1);

/** "39,5%"; com sinal: "+6,2%" e "−1,3%". */
export function textoDecimos(decimos: number, comSinal = false): string {
  const t = (Math.abs(decimos) / 10).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (!comSinal) return `${decimos < 0 ? "−" : ""}${t}%`;
  return `${decimos > 0 ? "+" : decimos < 0 ? "−" : ""}${t}%`;
}

/** "29/11" a partir de "2026-11-29". */
export const diaCurto = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
/** "29/11/2026" a partir de "2026-11-29". */
export const diaLongo = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
/** "29/11 a 05/12/2026" ou "05/12/2026" (um dia só). */
export function textoDoIntervalo(de: string, ate: string): string {
  if (de === ate) return diaLongo(de);
  return de.slice(0, 4) === ate.slice(0, 4) ? `${diaCurto(de)} a ${diaLongo(ate)}` : `${diaLongo(de)} a ${diaLongo(ate)}`;
}

/** O endereço da tela para um período (o que a tela usa nos botões e no formulário). */
export function enderecoDoRelatorio(periodo: PeriodoDoRelatorio, dias?: { de: string; ate: string }): string {
  if (periodo === "hoje") return "/relatorios/vendas";
  if (periodo === "personalizado" && dias) return `/relatorios/vendas?periodo=personalizado&de=${dias.de}&ate=${dias.ate}`;
  return `/relatorios/vendas?periodo=${periodo}`;
}
