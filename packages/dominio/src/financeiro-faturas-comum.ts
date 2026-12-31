/**
 * A fatura do cartão de crédito da empresa (E30 PR 6b; migração 0243): o que a tela e o servidor dividem. Sem banco.
 */

/** Um valor da fatura: o pagamento de uma conta no cartão, a retirada ou o pró-labore de sócio, ou o estorno de um deles (negativo). */
export type ItemDaFatura = {
  id: number;
  tipo: "pagamento" | "pagamento_estorno" | "socio" | "socio_estorno" | "credito";
  /** A conta a pagar paga no cartão (no pagamento e no estorno dele). */
  contaPagarId: number | null;
  /** A descrição da conta; no movimento de sócio, "Movimento de sócio" para quem não vê o movimento dos sócios (R6). */
  descricao: string;
  valorCentavos: number;
  dia: string;
  /** Quem registrou (sem o nome no movimento de sócio para quem não vê o movimento dos sócios). */
  por: string | null;
};

export type FaturaDoCartao = {
  id: number;
  cartaoId: number;
  cartao: string;
  /** O dia em que a fatura fecha (as compras até a véspera entram nela). */
  fechamento: string;
  vencimento: string;
  fechada: boolean;
  /** A conta a pagar da fatura (só a fechada com total acima de zero). */
  contaPagarId: number | null;
  totalCentavos: number;
  itens: ItemDaFatura[];
};

export const NOME_DO_ITEM_DA_FATURA: Readonly<Record<ItemDaFatura["tipo"], string>> = {
  pagamento: "Pagamento no cartão",
  pagamento_estorno: "Estorno do pagamento",
  socio: "Movimento de sócio",
  socio_estorno: "Estorno do movimento de sócio",
  credito: "Crédito da fatura anterior",
};
