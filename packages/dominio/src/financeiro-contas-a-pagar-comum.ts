/**
 * Contas a pagar, lançar (E30 PR 2; RC-15; decisão 0079; migração 0197): o que a tela e o servidor dividem. Sem banco.
 */

/** Hoje: aberta ou cancelada. A aprovação (PR 3) e o pagamento (PR 4) acrescentam as outras. */
export type SituacaoDaContaAPagar = "aberta" | "cancelada";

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
};
