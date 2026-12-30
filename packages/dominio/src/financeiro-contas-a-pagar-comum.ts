/**
 * Contas a pagar, lançar (E30 PR 2; RC-15; decisão 0079; migração 0197): o que a tela e o servidor dividem. Sem banco.
 */

/**
 * A aprovar, aprovada (a versão que vale foi aprovada; mudou depois, volta a "a aprovar"), paga em parte (há pagamento em vigor
 * e falta pagar), paga (todas as parcelas pagas) ou cancelada.
 */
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
  contaFinanceiraId: number;
  contaFinanceira: string;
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
};

/**
 * As visões da tela Contas a pagar (E30 PR 5; agenda do plano: hoje, semana, atrasadas, a aprovar; hipótese D26 da 0079),
 * pelo vencimento da próxima parcela que falta pagar e pelo dia da loja (`hoje`, AAAA-MM-DD):
 * - a pagar: tudo que falta pagar (a aprovar, aprovada e paga em parte);
 * - atrasadas: falta pagar e o vencimento já passou;
 * - hoje: falta pagar e vence hoje;
 * - semana: falta pagar e vence de hoje até daqui a 6 dias;
 * - a aprovar, pagas e canceladas: pela situação.
 */
export const VISOES_DAS_CONTAS_A_PAGAR = ["a_pagar", "atrasadas", "hoje", "semana", "a_aprovar", "pagas", "canceladas"] as const;
export type VisaoDasContasAPagar = (typeof VISOES_DAS_CONTAS_A_PAGAR)[number];
export const NOME_DA_VISAO_DAS_CONTAS_A_PAGAR: Readonly<Record<VisaoDasContasAPagar, string>> = {
  a_pagar: "A pagar",
  atrasadas: "Atrasadas",
  hoje: "Vence hoje",
  semana: "Próximos 7 dias",
  a_aprovar: "A aprovar",
  pagas: "Pagas",
  canceladas: "Canceladas",
};

/** O dia `dias` depois de `dia` (AAAA-MM-DD), sem fuso (as datas da loja já são do dia dela). */
export function somarDias(dia: string, dias: number): string {
  const d = new Date(`${dia}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export function naVisaoDaContaAPagar(c: Pick<ContaAPagarNaLista, "situacao" | "proximoVencimento">, visao: VisaoDasContasAPagar, hoje: string): boolean {
  const falta = c.proximoVencimento !== null && c.situacao !== "paga" && c.situacao !== "cancelada";
  switch (visao) {
    case "a_pagar":
      return falta;
    case "atrasadas":
      return falta && c.proximoVencimento! < hoje;
    case "hoje":
      return falta && c.proximoVencimento === hoje;
    case "semana":
      return falta && c.proximoVencimento! >= hoje && c.proximoVencimento! <= somarDias(hoje, 6);
    case "a_aprovar":
      return c.situacao === "a_aprovar";
    case "pagas":
      return c.situacao === "paga";
    case "canceladas":
      return c.situacao === "cancelada";
  }
}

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
  origem: "manual";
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
  /** Aviso do servidor sobre o envio (ex.: o reenvio de um pagamento que já foi estornado). A tela mostra a situação de agora. */
  aviso?: string;
};
