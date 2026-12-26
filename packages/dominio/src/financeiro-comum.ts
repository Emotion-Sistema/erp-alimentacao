/**
 * Financeiro básico (E21 parte 1; RC-15; decisão 0044): o que a tela e o servidor dividem. Sem banco.
 *
 * - Faturamento: vem SOZINHO dos fechamentos de caixa conferidos (lançamentos com origem e versão).
 * - Contas a receber dos funcionários: lidas da conta do funcionário da E17 (a fonte é uma só).
 */
import type { FormaDePagamento } from "./caixa-comum";
import type { CanalDoHistorico } from "./pedidos-comum";
import type { ResultadoDaSorveteria } from "./sorveteria-comum";

/** Tipos de linha de um lançamento. Estornos e falta do caixa entram com valor negativo. */
export const TIPOS_DE_LINHA = ["venda", "estorno_venda", "quitacao_funcionario", "estorno_quitacao", "diferenca_caixa"] as const;
export type TipoDeLinha = (typeof TIPOS_DE_LINHA)[number];

export const NOME_DO_TIPO_DE_LINHA: Readonly<Record<TipoDeLinha, string>> = {
  venda: "Venda",
  estorno_venda: "Estorno de venda",
  quitacao_funcionario: "Funcionário pagou a conta",
  estorno_quitacao: "Estorno do pagamento da conta",
  diferenca_caixa: "Diferença do caixa",
};

/** De onde vem o lançamento: o fechamento do caixa ou o dia da sorveteria (decisão 0046). */
export const ORIGENS_DO_LANCAMENTO = ["caixa_fechamento", "sorveteria_dia"] as const;
export type OrigemDoLancamento = (typeof ORIGENS_DO_LANCAMENTO)[number];

/**
 * Canal da venda: os do Histórico e do Relatório de vendas (e a sorveteria, na outra parte da E21). Sem o totem: o
 * lançamento vem do fechamento do caixa, e o totem recebe pelo provedor, sem caixa (decisão 0066, item 10: os pagamentos
 * sem caixa, do online e do totem, entram no financeiro no PR T6).
 */
export type CanalDoLancamento = Exclude<CanalDoHistorico, "totem"> | "sorveteria";
export const NOME_DO_CANAL_DO_LANCAMENTO: Readonly<Record<CanalDoLancamento, string>> = {
  mesa: "Mesa",
  balcao: "Balcão",
  retirada: "Retirada",
  delivery: "Delivery",
  sorveteria: "Sorveteria",
};

/** Uma linha a lançar (ou já lançada). Dinheiro em centavos inteiros, com sinal. */
export type LinhaDoLancamento = {
  competencia: string;
  tipo: TipoDeLinha;
  forma: FormaDePagamento;
  bandeira: string | null;
  canal: CanalDoLancamento | null;
  quantidade: number;
  valorCentavos: number;
};

/** Hipótese da decisão 0044: o limite do aviso da conta do funcionário, até o gerente definir outro. */
export const LIMITE_DO_AVISO_PADRAO = 20_000;

/** Período máximo do faturamento (como o Relatório de vendas). */
export const DIAS_MAXIMOS_DO_FATURAMENTO = 366;
export const DATA_MINIMA_DO_FATURAMENTO = "2020-01-01";

export type TotaisDoFaturamento = {
  /** Vendas menos estornos, todas as formas (inclusive a conta do funcionário). */
  faturamentoCentavos: number;
  vendasCentavos: number;
  /** Estornos de venda (negativo ou zero). */
  estornosCentavos: number;
  /** O que foi vendido na conta do funcionário (já com os estornos): entra no faturamento, mas não no caixa. */
  naContaCentavos: number;
  /** O que foi vendido na fatura das empresas conveniadas (já com os estornos; decisão 0047): entra no faturamento, não no caixa. */
  naFaturaCentavos: number;
  /** Funcionários pagando a conta no caixa (já com os estornos dessas quitações). */
  quitacoesCentavos: number;
  /** Sobra (+) ou falta (-) do dinheiro contado nos fechamentos. */
  diferencaCentavos: number;
  /** O que entrou de fato nos caixas: faturamento - conta do funcionário - fatura das empresas + quitações + diferença. */
  recebidoCentavos: number;
};

export type FormaDoFaturamento = { forma: FormaDePagamento; bandeira: string | null; quantidade: number; centavos: number };
export type CanalDoFaturamento = { canal: CanalDoLancamento; quantidade: number; centavos: number };
export type DiaDoFaturamento = { dia: string; faturamentoCentavos: number; quitacoesCentavos: number; diferencaCentavos: number; recebidoCentavos: number };

export type FechamentoLancado = {
  sessaoId: number;
  terminal: string;
  operador: string;
  fechadaEm: string;
  conferidoPeloGerente: boolean;
  /** Soma das linhas deste fechamento dentro do período (todas as versões). */
  totalCentavos: number;
  faturamentoCentavos: number;
  diferencaCentavos: number;
  /** Quantas compensações (versões depois da original). */
  compensacoes: number;
};

/** Fechamento do período que ainda não entrou: espera a conferência do gerente, ou o lançamento (segundos). */
export type FechamentoEsperando = { sessaoId: number; terminal: string; operador: string; fechadaEm: string; situacao: "para_conferir" | "lancando" };

export type Faturamento = {
  de: string;
  ate: string;
  totais: TotaisDoFaturamento;
  porForma: FormaDoFaturamento[];
  porCanal: CanalDoFaturamento[];
  porDia: DiaDoFaturamento[];
  fechamentos: FechamentoLancado[];
  esperando: FechamentoEsperando[];
  /** Caixas ainda abertos na loja agora (o movimento deles entra depois do fechamento conferido). */
  caixasAbertos: number;
  /**
   * A sorveteria 60 Sabores como linha PRÓPRIA (RC-11, RC-15; decisão 0046): o fechamento do dia copiado do sistema da
   * franquia, com a origem e a data. Fica fora dos totais, das formas, dos canais e dos dias acima (que são da casa).
   */
  sorveteria: ResultadoDaSorveteria;
};

/** Um pagamento, estorno, quitação ou diferença que compõe um número do faturamento (a origem). */
export type OrigemDoNumero = {
  tipo: TipoDeLinha;
  em: string;
  competencia: string;
  sessaoId: number;
  terminal: string;
  pedidoId: number | null;
  funcionario: string | null;
  forma: FormaDePagamento;
  bandeira: string | null;
  canal: CanalDoLancamento | null;
  valorCentavos: number;
};

export type OrigemDoFaturamento = { itens: OrigemDoNumero[]; totalCentavos: number; cortado: boolean };

/** Até quantos itens a origem traz (o total vem sempre inteiro). */
export const ORIGEM_NO_MAXIMO = 500;

// ---------------------------------------------------------------- contas a receber dos funcionários

export type ContaAReceber = {
  funcionarioId: number;
  nome: string;
  login: string;
  /** Desligado (inativo): o saldo aberto aparece em destaque para o financeiro (RC-13 §3a). */
  desligado: boolean;
  desligadoEm: string | null;
  /** O que deve hoje: o mesmo número da conta do funcionário (E17). */
  saldoCentavos: number;
  /** Fechamento do mês escolhido: saldo no início, o que comprou, o que pagou e o que ficou em aberto no fim. */
  inicioDoMesCentavos: number;
  comprasNoMesCentavos: number;
  pagouNoMesCentavos: number;
  fimDoMesCentavos: number;
  ultimaCompraEm: string | null;
  acimaDoAviso: boolean;
};

export type ContasAReceber = {
  mes: string;
  /** O mês ainda não terminou: o "fim" é o saldo de agora. */
  mesAberto: boolean;
  limiteDoAvisoCentavos: number;
  contas: ContaAReceber[];
};

/** "2026-12" vira "dezembro de 2026". */
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export const nomeDoMes = (mes: string) => `${MESES[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`;
