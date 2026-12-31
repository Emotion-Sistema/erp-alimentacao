/**
 * Financeiro básico (E21 parte 1; RC-15; decisão 0044): o que a tela e o servidor dividem. Sem banco.
 *
 * - Faturamento: vem SOZINHO dos fechamentos de caixa conferidos e, sem caixa, do que a loja online e o totem receberam pelo
 *   provedor (o dia sem caixa, E30 PR 10, a T6a; lançamentos com origem e versão).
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

/**
 * De onde vem o lançamento: o fechamento do caixa, o dia da sorveteria (decisão 0046) ou o dia sem caixa (o que a loja online
 * ou o totem receberam pelo provedor num dia da loja; E30 PR 10, migração 0224).
 */
export const ORIGENS_DO_LANCAMENTO = ["caixa_fechamento", "sorveteria_dia", "sem_caixa_dia"] as const;
export type OrigemDoLancamento = (typeof ORIGENS_DO_LANCAMENTO)[number];

/**
 * Canal da venda: os do Histórico e do Relatório de vendas (o totem entra pelo dia sem caixa: ele recebe pelo provedor, nunca
 * pelo caixa) e a sorveteria (na outra parte da E21).
 */
export type CanalDoLancamento = CanalDoHistorico | "sorveteria";
export const CANAIS_DO_LANCAMENTO = ["mesa", "balcao", "retirada", "totem", "delivery", "sorveteria"] as const satisfies readonly CanalDoLancamento[];
export const NOME_DO_CANAL_DO_LANCAMENTO: Readonly<Record<CanalDoLancamento, string>> = {
  mesa: "Mesa",
  balcao: "Balcão",
  retirada: "Retirada",
  totem: "Totem",
  delivery: "Delivery",
  sorveteria: "Sorveteria",
};

/** O canal do dia sem caixa (a chave do lançamento, com a loja e o dia): a loja online ou o totem. */
export const CANAIS_SEM_CAIXA = ["online", "totem"] as const;
export type CanalSemCaixa = (typeof CANAIS_SEM_CAIXA)[number];
export const NOME_DO_CANAL_SEM_CAIXA: Readonly<Record<CanalSemCaixa, string>> = { online: "Loja online", totem: "Totem" };
/** "do online" / "do totem", para os textos ("o dia do totem"). */
export const DO_CANAL_SEM_CAIXA: Readonly<Record<CanalSemCaixa, string>> = { online: "da loja online", totem: "do totem" };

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
  /** Vendas menos estornos, todas as formas (inclusive a conta do funcionário), dos caixas e sem caixa (online e totem). */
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
  /**
   * O que entrou de fato: faturamento - conta do funcionário - fatura das empresas + quitações + diferença. É a soma do recebido
   * nos caixas, do recebido pela loja online e do recebido pelo totem (os três abaixo).
   */
  recebidoCentavos: number;
  /** O que entrou nos caixas (os fechamentos conferidos). */
  nosCaixasCentavos: number;
  /** O que a loja online recebeu pelo provedor (Pix e cartão), menos as devoluções confirmadas; sem a fatura das empresas. */
  onlineCentavos: number;
  /** O que o totem recebeu pelo provedor (Pix e cartão presencial), menos as devoluções confirmadas. */
  totemCentavos: number;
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

/**
 * O dia do online ou do totem que entrou (E30 PR 10): o que a loja online ou o totem receberam pelo provedor num dia da loja,
 * sem passar por nenhum caixa, ao lado dos fechamentos (o totem não entra no fechamento cego do operador).
 */
export type DiaSemCaixaLancado = {
  dia: string;
  canal: CanalSemCaixa;
  /** Vendas menos devoluções, todas as formas (inclusive a fatura das empresas, no convênio online). */
  faturamentoCentavos: number;
  /** As devoluções confirmadas neste dia (negativo ou zero). */
  devolucoesCentavos: number;
  /** A parte na fatura das empresas (convênio online): entra no faturamento, não no recebido. */
  naFaturaCentavos: number;
  /** O que entrou pelo provedor: o faturamento sem a fatura das empresas. */
  recebidoCentavos: number;
  pagamentos: number;
  devolucoes: number;
  /** Quantas compensações (o que entrou depois do lançamento do dia). */
  compensacoes: number;
};

/**
 * O dia do online ou do totem do período com pagamento ou devolução que ainda não entrou: o de hoje (entra depois que o dia
 * termina) ou um dia que já terminou e está entrando (o sistema lança sozinho; nada se lança à mão).
 */
export type DiaSemCaixaEsperando = { dia: string; canal: CanalSemCaixa; quantidade: number; situacao: "dia_aberto" | "lancando" };

export type Faturamento = {
  de: string;
  ate: string;
  totais: TotaisDoFaturamento;
  porForma: FormaDoFaturamento[];
  porCanal: CanalDoFaturamento[];
  porDia: DiaDoFaturamento[];
  fechamentos: FechamentoLancado[];
  esperando: FechamentoEsperando[];
  /** Os dias do online e do totem que entraram no período, do mais antigo para o mais novo. */
  diasSemCaixa: DiaSemCaixaLancado[];
  /** Os dias do online e do totem com algo que ainda não entrou. */
  semCaixaEsperando: DiaSemCaixaEsperando[];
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
  /** O fechamento do caixa (nulo no que veio sem caixa, do online ou do totem). */
  sessaoId: number | null;
  /** Sem caixa: a loja online ou o totem (nulo no que veio do caixa). */
  semCaixa: CanalSemCaixa | null;
  /** O nome do caixa, ou "Loja online" ou "Totem". */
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
