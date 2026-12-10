/**
 * Pagamento online da loja (E27, decisão 0057): as partes sem banco, usadas pela loja do cliente e pelo servidor.
 * Dinheiro sempre em centavos inteiros.
 */

/** Como o cliente vê o pedido online (pelo link de acompanhamento). */
export type SituacaoDoPedidoOnline =
  | "gerando" // o pedido e a reserva estão gravados; a cobrança está sendo gerada
  | "aguardando_pagamento"
  | "pago" // a confirmação do provedor chegou: o pedido foi para a cozinha
  | "expirado" // o tempo de pagar acabou (nada foi cobrado)
  | "falhou" // o provedor não gerou a cobrança (nada foi cobrado)
  | "a_devolver"; // o dinheiro entrou, mas o pedido não pôde ser feito: será devolvido

export type PedidoOnlinePublico = {
  situacao: SituacaoDoPedidoOnline;
  /** A frase para o cliente. */
  texto: string;
  receber: "entrega" | "retirada";
  itens: { nome: string; quantidade: number; totalCentavos: number }[];
  subtotalCentavos: number;
  taxaEntregaCentavos: number;
  descontoCentavos: number;
  totalCentavos: number;
  /** Só aguardando o pagamento: o "copia e cola" e até quando vale. */
  pix: { copiaECola: string; expiraEm: string } | null;
  /** O provedor é o de simulação (homologação e treino): a tela avisa e mostra "Simular pagamento (teste)". */
  simulacao: boolean;
  /** Na homologação, "Simular pagamento" pede o código de teste (no treino e no desenvolvimento, não). */
  simulacaoPedeCodigo: boolean;
};

/** A resposta do "Pagar": o pedido e o segredo do link de acompanhamento (o cliente guarda; vale como senha do pedido). */
export type RespostaDoPagar = { acompanhar: string; pedido: PedidoOnlinePublico };

export const TEXTO_DA_SITUACAO: Record<SituacaoDoPedidoOnline, string> = {
  gerando: "Estamos gerando o seu Pix. Só um instante.",
  aguardando_pagamento: "Pague o Pix para confirmar o pedido. Ele só vai para a cozinha quando o banco confirmar o pagamento.",
  pago: "Pagamento confirmado. O seu pedido já foi para a cozinha.",
  expirado: "O tempo para pagar acabou e nada foi cobrado. O seu carrinho continua aqui: é só pagar de novo.",
  falhou: "Não deu para gerar o Pix agora e nada foi cobrado. O seu carrinho continua aqui: tente de novo em instantes.",
  a_devolver: "Recebemos o seu pagamento, mas não conseguimos fazer o pedido agora. O valor será devolvido para você.",
};

/** Falta de estoque no "Pagar": sem número e sem nome de ingrediente (nada do estoque é revelado). */
export const SEM_ESTOQUE_PARA_O_CARRINHO = "Não temos o suficiente para todo o carrinho agora. Diminua a quantidade ou troque um item.";
export const PIX_NAO_GERADO = "Não deu para gerar o Pix agora e nada foi cobrado. Tente de novo em instantes.";
