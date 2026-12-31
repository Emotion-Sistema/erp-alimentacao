/**
 * Contas a pagar, lançar (E30 PR 2; RC-15; decisão 0079; migração 0197): o que a tela e o servidor dividem. Sem banco.
 */

/**
 * A aprovar, aprovada (a versão que vale foi aprovada; mudou depois, volta a "a aprovar"), paga em parte (há pagamento em vigor
 * e falta pagar), paga (todas as parcelas pagas) ou cancelada.
 */
import type { DespesaFixaDaConta } from "./financeiro-despesas-fixas-comum";
import type { FaturaDoCartao } from "./financeiro-faturas-comum";
import { somarDias } from "./empresas-comum";
export { somarDias };

export type SituacaoDaContaAPagar = "a_aprovar" | "aprovada" | "paga_em_parte" | "paga" | "cancelada";

/**
 * A situação da conta pelo que está pago em cada parcela da versão MOSTRADA (só os pagamentos em vigor, sem os estornados).
 * Pagamento só existe em versão aprovada (o banco confere): com pagamento, a conta está paga ou paga em parte.
 */
export function situacaoDaContaAPagar(c: { cancelada: boolean; aprovada: boolean; parcelas: readonly { valorCentavos: number; pagoCentavos: number }[] }): SituacaoDaContaAPagar {
  if (c.cancelada) return "cancelada";
  if (c.parcelas.length > 0 && c.parcelas.every((p) => p.pagoCentavos >= p.valorCentavos)) return "paga";
  if (c.parcelas.some((p) => p.pagoCentavos > 0)) return "paga_em_parte";
  return c.aprovada ? "aprovada" : "a_aprovar";
}

/** A categoria fixa da fatura do cartão (E30 PR 6b): só a conta que nasce da fatura a usa (revisão do PR 813, B2). */
export const CATEGORIA_DA_FATURA = "financeiras.fatura_cartao";
export const MENSAGEM_DA_FATURA_SEM_CANCELAR = "A fatura não se cancela; corrija o valor (desconto ou acréscimo) ao pagar";

export const LIMITES_DA_CONTA_A_PAGAR = {
  parcelasMaximo: 60,
  descricaoMinima: 3,
  descricaoMaxima: 200,
  motivoMinimo: 3,
  motivoMaximo: 300,
  /** R$ 1 bilhão. */
  valorMaximoCentavos: 100_000_000_000,
  /** Até 10 anos à frente. */
  anosAFrente: 10,
  anexosPorConta: 5,
  /** PDF guardado como veio (H5). */
  pdfBytesMaximo: 5 * 1024 * 1024,
  nomeDoArquivoMaximo: 120,
} as const;

export type ParcelaDaConta = {
  numero: number;
  vencimento: string;
  valorCentavos: number;
  linhaDigitavel: string | null;
};

/** O que está pago e o que falta de cada parcela da versão que vale (só os pagamentos em vigor). */
export type PagoDaParcela = { numero: number; valorCentavos: number; pagoCentavos: number; faltaCentavos: number };

/** Um pagamento registrado (a baixa), com o estorno se houver. Total = coberto + juros + multa − desconto. */
export type BaixaDaConta = {
  id: number;
  versao: number;
  parcela: number;
  /** De onde saiu o dinheiro (null no pagamento pelo sócio: o dinheiro não passou pela empresa; E30 PR 6b). */
  contaFinanceiraId: number | null;
  /** O nome da conta do financeiro, ou "Dinheiro do sócio Fulano" no pagamento pelo sócio. */
  contaFinanceira: string;
  /** O sócio que pagou (o aporte que pagou a conta; D58 fechada pelo PR 6b). Desfaz-se estornando o aporte. */
  socio: string | null;
  /** Informado na entrada de mercadoria ("já pago"; a conta da compra nasceu paga; E30 PR 6b). */
  naEntrada: boolean;
  /** A fatura do cartão em que o pagamento entrou (só no cartão de crédito da empresa; E30 PR 6b). */
  fatura: { id: number; fechamento: string; fechada: boolean } | null;
  dia: string;
  principalCentavos: number;
  jurosCentavos: number;
  multaCentavos: number;
  descontoCentavos: number;
  totalCentavos: number;
  comprovante: { tipo: "image/webp" | "application/pdf"; nome: string } | null;
  por: string;
  em: string;
  estorno: { motivo: string; por: string; em: string } | null;
  /** Quem está vendo pode estornar este pagamento (em vigor; quem registrou, os sócios ou o programador; D23). */
  podeEstornar: boolean;
};

export type VersaoDaContaAPagar = {
  versao: number;
  fornecedorId: number | null;
  fornecedor: string | null;
  categoriaId: number;
  categoria: string;
  grupo: string;
  descricao: string;
  /** AAAA-MM. */
  competencia: string;
  valorCentavos: number;
  parcelas: ParcelaDaConta[];
  motivo: string | null;
  por: string;
  em: string;
};

export type AnexoDaConta = { id: number; tipo: "image/webp" | "application/pdf"; nome: string | null; bytes: number; por: string; em: string };

export type ContaAPagarNaLista = {
  id: number;
  situacao: SituacaoDaContaAPagar;
  versao: number;
  fornecedor: string | null;
  categoria: string;
  descricao: string;
  competencia: string;
  valorCentavos: number;
  parcelas: number;
  /** O vencimento da primeira parcela. */
  primeiroVencimento: string;
  anexos: number;
  /** Quanto já está pago (pagamentos em vigor, só o que cobre as parcelas). */
  pagoCentavos: number;
  /** Quanto falta pagar (0 na paga e na cancelada). */
  faltaCentavos: number;
  /** O vencimento da primeira parcela que ainda falta pagar (null na paga e na cancelada). */
  proximoVencimento: string | null;
  /** As parcelas que ainda faltam pagar (vazio na paga e na cancelada), na ordem: a agenda é por parcela (revisão do PR 748, B2). */
  emAberto: ParcelaEmAberto[];
  /** Paga com o dinheiro do sócio (aporte em vigor; D58, com o pagamento gravado na conta pelo PR 6b). Não entra em atrasadas, hoje e semana. */
  pagaPeloSocio: PagaPeloSocio | null;
};

/** A conta paga com o dinheiro do sócio (E30 PR 9, D58): quem e em que dia. */
export type PagaPeloSocio = { socio: string; dia: string };
/**
 * "Paga pelo sócio Fulano em 30/12/2026 (aporte do sócio)." O aporte grava o pagamento na própria conta (D58 fechada pelo PR 6b):
 * a conta está paga; para desfazer, um sócio estorna o aporte.
 */
export const textoDaPagaPeloSocio = (p: PagaPeloSocio) => `Paga pelo sócio ${p.socio} em ${p.dia.split("-").reverse().join("/")} (aporte do sócio).`;

/** Uma parcela que ainda falta pagar (o que falta, sem os pagamentos estornados). */
export type ParcelaEmAberto = {
  numero: number;
  vencimento: string;
  faltaCentavos: number;
};

/**
 * As visões da tela Contas a pagar (E30 PR 5; agenda do plano: hoje, semana, atrasadas, a aprovar; D27 corrigida na revisão do
 * PR 748, B2). A classificação é POR PARCELA EM ABERTO, pelo dia da loja (`hoje`, AAAA-MM-DD): a conta aparece em toda visão em
 * que tiver alguma parcela, e o número de cada visão soma só as parcelas daquela visão (`parcelasDaVisao`).
 * - a pagar: toda parcela que falta pagar (a aprovar, aprovada e paga em parte);
 * - atrasadas: as que venceram antes de hoje; vence hoje: as de hoje; próximos 7 dias: de hoje até daqui a 6 dias;
 * - a aprovar: as que faltam pagar da conta a aprovar; pagas e canceladas: pela situação (sem parcela em aberto).
 */
export const VISOES_DAS_CONTAS_A_PAGAR = [
  "a_pagar",
  "atrasadas",
  "hoje",
  "semana",
  "a_aprovar",
  "pagas",
  "canceladas",
] as const;
export type VisaoDasContasAPagar = (typeof VISOES_DAS_CONTAS_A_PAGAR)[number];
export const NOME_DA_VISAO_DAS_CONTAS_A_PAGAR: Readonly<
  Record<VisaoDasContasAPagar, string>
> = {
  a_pagar: "A pagar",
  atrasadas: "Atrasadas",
  hoje: "Vence hoje",
  semana: "Próximos 7 dias",
  a_aprovar: "A aprovar",
  pagas: "Pagas",
  canceladas: "Canceladas",
};

type ContaDaVisao = Pick<ContaAPagarNaLista, "situacao" | "emAberto"> & { pagaPeloSocio?: PagaPeloSocio | null };

/** As parcelas em aberto da conta que entram na visão (vazio nas pagas e nas canceladas). */
export function parcelasDaVisao(
  c: ContaDaVisao,
  visao: VisaoDasContasAPagar,
  hoje: string,
): ParcelaEmAberto[] {
  const abertas =
    c.situacao === "paga" || c.situacao === "cancelada"
      ? []
      : c.emAberto.filter((p) => p.faltaCentavos > 0);
  // A conta paga pelo sócio (D58) não parece devida: fica fora de atrasadas, hoje e semana.
  if (c.pagaPeloSocio && (visao === "atrasadas" || visao === "hoje" || visao === "semana")) return [];
  switch (visao) {
    case "a_pagar":
      return abertas;
    case "atrasadas":
      return abertas.filter((p) => p.vencimento < hoje);
    case "hoje":
      return abertas.filter((p) => p.vencimento === hoje);
    case "semana": {
      const fim = somarDias(hoje, 6);
      return abertas.filter((p) => p.vencimento >= hoje && p.vencimento <= fim);
    }
    case "a_aprovar":
      return c.situacao === "a_aprovar" ? abertas : [];
    case "pagas":
    case "canceladas":
      return [];
  }
}

export function naVisaoDaContaAPagar(
  c: ContaDaVisao,
  visao: VisaoDasContasAPagar,
  hoje: string,
): boolean {
  if (visao === "pagas") return c.situacao === "paga";
  if (visao === "canceladas") return c.situacao === "cancelada";
  return parcelasDaVisao(c, visao, hoje).length > 0;
}

/** O que falta pagar nas parcelas da visão (o número do topo de cada visão soma só elas). */
export const faltaNaVisao = (
  c: ContaDaVisao,
  visao: VisaoDasContasAPagar,
  hoje: string,
): number =>
  parcelasDaVisao(c, visao, hoje).reduce((t, p) => t + p.faltaCentavos, 0);

/**
 * O vencimento da parcela seguinte ("Mais uma parcela", D30): o mesmo dia no mês seguinte; quando o dia não existe nele, o
 * último dia do mês (31/01 vira 28/02, ou 29/02 no ano bissexto; revisão do PR 748, L1).
 */
export function vencimentoDoMesSeguinte(dia: string): string {
  const [a, m, d] = dia.split("-").map(Number) as [number, number, number];
  const ano = m === 12 ? a + 1 : a;
  const mes = m === 12 ? 1 : m + 1;
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  return `${ano}-${String(mes).padStart(2, "0")}-${String(Math.min(d, ultimo)).padStart(2, "0")}`;
}

/**
 * Os códigos do 409 das contas a pagar (revisão do PR 748, L1), em `dados.codigo` da resposta: a tela decide por eles, nunca
 * pelo texto. `ja_gravado`: a chave do envio já entrou (com outros dados); `versao_mudou`: a conta mudou enquanto a pessoa
 * olhava (nada foi gravado; abra a conta de novo). O 409 sem código ("este envio já foi usado em outra conta") não diz o que
 * houve com a chave.
 */
export const CODIGO_JA_GRAVADO = "ja_gravado";
export const CODIGO_VERSAO_MUDOU = "versao_mudou";

export const NOME_DA_SITUACAO_DA_CONTA_A_PAGAR: Readonly<Record<SituacaoDaContaAPagar, string>> = {
  a_aprovar: "A aprovar",
  aprovada: "Aprovada",
  paga_em_parte: "Paga em parte",
  paga: "Paga",
  cancelada: "Cancelada",
};

export type DetalheDaContaAPagar = {
  id: number;
  situacao: SituacaoDaContaAPagar;
  /**
   * De onde veio: lançada à mão, a compra recebida (E30 PR 6), a despesa fixa (PR 7), a prestação do motoboy (PR 8) ou a fatura
   * do cartão de crédito da empresa (PR 6b).
   */
  origem: "manual" | "compra" | "despesa_fixa" | "motoboy" | "fatura";
  /** A fatura do cartão que virou esta conta, com o que entrou nela (só na origem "fatura"). */
  fatura: FaturaDoCartao | null;
  /** A entrada de mercadoria que gerou a conta (só na origem "compra"). */
  entradaId: number | null;
  /** A despesa fixa e o mês da conta, com o rateio por frente (só na origem "despesa_fixa"). */
  despesaFixa: DespesaFixaDaConta | null;
  /** A prestação de contas do motoboy que gerou a conta (só na origem "motoboy"; E30 PR 8). */
  prestacao: { id: number; motoboy: string } | null;
  atual: VersaoDaContaAPagar;
  /** As anteriores, da mais nova para a mais antiga (nada se apaga). */
  anteriores: VersaoDaContaAPagar[];
  anexos: AnexoDaConta[];
  cancelamento: { motivo: string; por: string; em: string } | null;
  criadoPor: string;
  criadoEm: string;
  podeMudar: boolean;
  /** A aprovação da versão que vale (null = a aprovar ou cancelada). */
  aprovacao: { versao: number; por: string; em: string } | null;
  /** Todas, da versão mais nova para a mais antiga (nada se apaga). */
  aprovacoes: { versao: number; por: string; em: string }[];
  /** Quem está vendo pode aprovar agora (tem a ação, a conta está a aprovar e não foi a pessoa que a lançou ou mudou). */
  podeAprovar: boolean;
  /** Os pagamentos registrados (com os estornados), do mais novo para o mais antigo (nada se apaga). */
  baixas: BaixaDaConta[];
  /** O que está pago e o que falta de cada parcela da versão que vale. */
  pagoPorParcela: PagoDaParcela[];
  /** Quem está vendo pode registrar um pagamento agora (tem a ação, a conta está aprovada e falta pagar). */
  podePagar: boolean;
  /** Paga com o dinheiro do sócio (aporte em vigor; D58). */
  pagaPeloSocio: PagaPeloSocio | null;
  /** Aviso do servidor sobre o envio (ex.: o reenvio de um pagamento que já foi estornado). A tela mostra a situação de agora. */
  aviso?: string;
};
