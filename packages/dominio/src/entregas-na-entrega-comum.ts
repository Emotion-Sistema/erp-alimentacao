/**
 * Pagar na entrega (E29 parte 5, decisão 0073, H60 a H72; RC-14, RC-13 e RC-08): as partes sem banco, usadas pela loja do
 * cliente, pelo aplicativo do motoboy, pela tela do caixa e pelo servidor. Dinheiro sempre em centavos inteiros.
 *
 * Só o caixa marca Pago (regra inegociável): o cliente escolhe a forma, o motoboy registra o que recebeu e o CAIXA, na volta,
 * recebe o dinheiro (ou confere o comprovante da maquininha) e marca Pago. Nada disso fala com a maquininha (não há API nem
 * modelo definidos).
 */

/** As formas de pagar na entrega (resposta do responsável à H21, 24/12/2026): dinheiro, cartão e Pix, os dois na maquininha. */
export const FORMAS_NA_ENTREGA = ["dinheiro", "cartao", "pix"] as const;
export type FormaNaEntrega = (typeof FORMAS_NA_ENTREGA)[number];
export const NOME_DA_FORMA_NA_ENTREGA: Readonly<Record<FormaNaEntrega, string>> = {
  dinheiro: "Dinheiro",
  cartao: "Cartão na maquininha",
  pix: "Pix na maquininha",
};

/** O troco que o motoboy leva ou devolve num pedido (H63): no máximo R$ 200,00. */
export const TROCO_MAXIMO_CENTAVOS = 20_000;
/** O padrão da casa (H62): pedidos de até R$ 150,00 e a conta com ao menos 1 pedido concluído antes. */
export const NA_ENTREGA_PADRAO = { maximoCentavos: 15_000, pedidosAntes: 1 } as const;
/** Os limites que os sócios podem escolher (o banco confere os mesmos). */
export const NA_ENTREGA_LIMITES = { maximoMin: 1_000, maximoMax: 100_000, pedidosAntesMax: 20 } as const;

/** O pedido para pagar na entrega, como o cliente, o motoboy e o caixa veem. */
export type PagarNaEntregaDoPedido = {
  forma: FormaNaEntrega;
  /** O total do pedido (a receber do cliente). */
  valorCentavos: number;
  /** Só no dinheiro: a nota do cliente ("troco para quanto"); nulo: sem troco. */
  trocoParaCentavos: number | null;
  /** O troco que o motoboy leva (0 sem troco). */
  trocoCentavos: number;
};

export const trocoDe = (valorCentavos: number, trocoParaCentavos: number | null) => (trocoParaCentavos === null ? 0 : trocoParaCentavos - valorCentavos);

/** O que o motoboy registrou no Entregue (não é Pago). */
export type RecebimentoDoMotoboy = {
  forma: FormaNaEntrega;
  valorCentavos: number;
  /** Só no dinheiro: quanto o cliente deu. */
  recebidoCentavos: number | null;
  /** O troco que o motoboy devolveu (0 fora do dinheiro). */
  trocoCentavos: number;
  em: string;
};

/** O recebimento como o caixa vê, para receber e marcar Pago (H66): o dinheiro dos clientes que o motoboy trouxe. */
export type SituacaoDoRecebimento = "a_receber" | "pago" | "falta";
export const NOME_DA_SITUACAO_DO_RECEBIMENTO: Readonly<Record<SituacaoDoRecebimento, string>> = {
  a_receber: "A receber do motoboy",
  pago: "Pago",
  falta: "Falta registrada",
};
export type RecebimentoNoCaixa = {
  entregaId: number;
  pedidoId: number;
  /** "Entrega: Ana" (o primeiro nome do cliente). */
  rotulo: string;
  motoboyId: number;
  motoboy: string;
  /** A forma que o motoboy registrou (o cliente pode ter mudado de ideia na porta). */
  forma: FormaNaEntrega;
  valorCentavos: number;
  recebidoCentavos: number | null;
  trocoCentavos: number;
  /** A hora do Entregue (do servidor). */
  entregueEm: string;
  situacao: SituacaoDoRecebimento;
  /** Pago: quem marcou e quando. */
  pago: { por: string; em: string; forma: FormaDoCaixaNaEntrega } | null;
  /** A falta registrada pelo caixa (o dinheiro não veio ou não bate). */
  falta: { justificativa: string; por: string; em: string } | null;
};

/**
 * Como o caixa marca Pago (as formas do caixa; RC-13, maquininha avulsa: no cartão, débito ou crédito, a bandeira e o número
 * do comprovante que o motoboy trouxe).
 */
export const FORMAS_DO_CAIXA_NA_ENTREGA = ["dinheiro", "pix", "debito", "credito"] as const;
export type FormaDoCaixaNaEntrega = (typeof FORMAS_DO_CAIXA_NA_ENTREGA)[number];
/** A forma do caixa que corresponde ao que o motoboy registrou (o caixa confere e pode corrigir pelo comprovante). */
export const FORMA_DO_CAIXA_SUGERIDA: Readonly<Record<FormaNaEntrega, FormaDoCaixaNaEntrega>> = { dinheiro: "dinheiro", cartao: "credito", pix: "pix" };

/** Quem é avisado da falta de dinheiro do motoboy (H68): a gerência, os sócios, o administrador e o financeiro. */
export const AVISADOS_DA_FALTA = ["gerente", "gerente_geral", "dono", "administrador", "financeiro"] as const;

/** A frase do que o motoboy recebe, para o aplicativo dele (H65). */
export function textoDoReceber(p: PagarNaEntregaDoPedido, reais: (c: number) => string): string {
  if (p.forma === "dinheiro")
    return p.trocoCentavos > 0
      ? `Receber ${reais(p.valorCentavos)} em dinheiro. Troco para ${reais(p.trocoParaCentavos!)}: leve ${reais(p.trocoCentavos)} de troco.`
      : `Receber ${reais(p.valorCentavos)} em dinheiro (sem troco).`;
  return `Receber ${reais(p.valorCentavos)} no ${p.forma === "cartao" ? "cartão" : "Pix"}, na maquininha.`;
}

/** Um pedido para pagar na entrega não entregue ou cancelado, que suspende a conta e o telefone até um sócio liberar (H74). */
export type SuspensaoDoPagarNaEntrega = {
  lojaPedidoId: number;
  pedidoId: number;
  /** "Entrega: Ana" (o primeiro nome; nada mais do cliente). */
  rotulo: string;
  bairro: string | null;
  /** "Não entregue: Cliente ausente" ou "Cancelado". */
  porque: string;
  em: string;
};

/** Quem é avisado do Não entregue com "Outro motivo" num pedido para pagar na entrega (H79): a gerência e os sócios. */
export const AVISADOS_DO_OUTRO_MOTIVO = ["gerente", "gerente_geral", "dono", "administrador"] as const;

/** Um Não entregue com "Outro motivo" de um pedido para pagar na entrega, esperando os sócios decidirem se suspendem (H79). */
export type ParaDecidirDoPagarNaEntrega = {
  lojaPedidoId: number;
  pedidoId: number;
  rotulo: string;
  bairro: string | null;
  /** O que o motoboy escreveu no "Outro motivo". */
  observacao: string | null;
  motoboy: string;
  em: string;
};
