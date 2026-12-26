/**
 * Pagamento online da loja (E27, decisão 0057): as partes sem banco, usadas pela loja do cliente e pelo servidor.
 * Dinheiro sempre em centavos inteiros.
 */
import { reais } from "./dinheiro-comum";
import type { AcompanhamentoDoPedido } from "./loja-acompanhar-comum";
import type { PagarNaEntregaDoPedido } from "./entregas-na-entrega-comum";

/** Como o cliente vê o pedido online (pelo link de acompanhamento). */
export type SituacaoDoPedidoOnline =
  | "gerando" // o pedido e a reserva estão gravados; a cobrança está sendo gerada
  | "aguardando_pagamento"
  | "pago" // a confirmação do provedor chegou: o pedido foi para a cozinha
  | "expirado" // o tempo de pagar acabou (nada foi cobrado)
  | "falhou" // o provedor não gerou a cobrança (nada foi cobrado)
  | "recusado" // cartão: a operadora recusou (nada foi cobrado; E27 parte 2)
  | "sem_confirmacao" // cartão: a operadora não confirmou nem negou; o pedido não foi feito e, se cobrado, o valor volta
  | "a_devolver" // o dinheiro entrou, mas o pedido não pôde ser feito (ou a gerência cancelou): será devolvido sozinho
  | "devolvido" // o provedor confirmou a devolução (E27 parte 2)
  | "na_fatura" // convênio: a empresa paga tudo na fatura do mês; o pedido foi para a cozinha sem cobrança online (parte 3)
  | "cancelado"; // convênio sem cobrança online cancelado pela gerência: a parte da empresa saiu da fatura (parte 3)

export type FormaOnline = "pix" | "cartao";

/**
 * O que a página do link mostra (decisão 0068: o mínimo). Do cliente, só o primeiro nome; da entrega, o endereço (rua,
 * número, complemento e bairro; H3 respondida em 17/12/2026), nunca o telefone; os valores são os DESTE pedido (o mesmo
 * link é a tela do pagamento e o recibo).
 * Nenhum id interno, nome de funcionário ou dado de outro pedido.
 */
export type PedidoOnlinePublico = {
  situacao: SituacaoDoPedidoOnline;
  /** O primeiro nome de quem pediu ("Pedido de Ana"). */
  nome: string | null;
  /** Entrega: o nome do bairro. Retirada: nulo. */
  bairro: string | null;
  /**
   * Entrega: o endereço que importa para receber (rua, número e complemento; o bairro fica em `bairro`). Resposta do
   * responsável à H3 (17/12/2026): "mostra o que é fundamental". Nunca o telefone. Retirada: nulo.
   */
  endereco: { rua: string; numero: string; complemento: string | null } | null;
  /** Etapas, itens, fila e previsão (E28): só depois de confirmado (pago, ou na fatura do convênio). */
  acompanhamento: AcompanhamentoDoPedido | null;
  /**
   * A senha do dia ("047"; decisão 0066, H130 a H137): o pedido do app para RETIRAR ganha a senha na confirmação do pagamento
   * pelo provedor (ou, pago inteiro pela empresa do convênio, na liberação no "Pagar": H133), na mesma sequência do totem, e é
   * chamado por ela no balcão e na TV. Nula no delivery, antes de confirmar e no pedido sem senha (pago antes da 0147, ou
   * passado o teto do dia).
   */
  senha: string | null;
  /**
   * O pedido ficou ligado a uma conta. A página do link só guarda no aparelho o link de pedido de CONVIDADO; o da conta é
   * guardado pelo "Pagar" (com a conta) ou pela lista da conta, e sai com ela (revisão do PR 353, item 1).
   */
  logado: boolean;
  /** Pix ou cartão (E27 parte 2). Nulo: sem cobrança online (a empresa do convênio paga tudo; parte 3; ou pagar na entrega). */
  forma: FormaOnline | null;
  /**
   * Pagar na entrega (E29 parte 5, decisão 0073): a forma, o valor e o troco; `pago`: o caixa já marcou Pago (depois da
   * entrega). Nulo: o pedido não é para pagar na entrega. A situação continua "na_fatura" (confirmado sem cobrança online).
   */
  naEntrega: (PagarNaEntregaDoPedido & { pago: boolean }) | null;
  /** A frase para o cliente. */
  texto: string;
  receber: "entrega" | "retirada";
  /** `premio`: o item é um prêmio do Clube trocado por pontos (parte 4 da 0072), coberto pela linha da troca. */
  itens: { nome: string; quantidade: number; totalCentavos: number; premio: boolean }[];
  subtotalCentavos: number;
  /** A troca por prêmios (parte 4 da 0072): os pontos usados e o valor dos prêmios no cardápio (zero sem troca). */
  resgatePontos: number;
  resgateCentavos: number;
  taxaEntregaCentavos: number;
  descontoCentavos: number;
  totalCentavos: number;
  /** Convênio (E27 parte 3, decisão 0059): a parte da empresa na fatura do mês, e o que o cliente paga online. */
  faturaEmpresaCentavos: number;
  aPagarCentavos: number;
  /** Só aguardando o pagamento: o "copia e cola" e até quando vale. */
  pix: { copiaECola: string; expiraEm: string } | null;
  /** O provedor é o de simulação (homologação e treino): a tela avisa e mostra "Simular pagamento (teste)". */
  simulacao: boolean;
  /** Na homologação, "Simular pagamento" pede o código de teste (no treino e no desenvolvimento, não). */
  simulacaoPedeCodigo: boolean;
};

/**
 * A resposta do "Pagar": o pedido e o segredo do link de acompanhamento (o cliente guarda; vale como senha do pedido).
 * `logado`: ESTE "Pagar" veio com uma conta logada (o cookie), para a tela marcar que uma conta esteve no aparelho; o
 * link é guardado como da conta por `pedido.logado` (o pedido é de uma conta). Nunca pelo que a tela achava ao abrir
 * (3ª rodada da revisão do PR 344, item 3). Separados (revisão do PR 353, item 5a): repetir sem login a chave de um
 * pedido da conta não marca o aparelho.
 */
export type RespostaDoPagar = { acompanhar: string; pedido: PedidoOnlinePublico; logado: boolean };

export const TEXTO_DA_SITUACAO: Record<SituacaoDoPedidoOnline, string> = {
  gerando: "Estamos gerando o seu Pix. Só um instante.",
  aguardando_pagamento: "Pague o Pix para confirmar o pedido. Ele só vai para a cozinha quando o banco confirmar o pagamento.",
  pago: "Pagamento confirmado. O seu pedido já foi para a cozinha.",
  expirado: "O tempo para pagar acabou e nada foi cobrado. O seu carrinho continua aqui: é só pagar de novo.",
  falhou: "Não deu para gerar o Pix agora e nada foi cobrado. O seu carrinho continua aqui: tente de novo em instantes.",
  recusado: "O cartão foi recusado e nada foi cobrado. O seu carrinho continua aqui: tente outro cartão ou o Pix.",
  sem_confirmacao: "Não conseguimos confirmar o pagamento e o pedido não foi feito. Se for cobrado, o valor volta automaticamente para você.",
  a_devolver: "Recebemos o seu pagamento, mas não conseguimos fazer o pedido. O valor está sendo devolvido para você, sozinho, pelo mesmo meio do pagamento.",
  devolvido: "O valor deste pedido foi devolvido para você, pelo mesmo meio do pagamento.",
  na_fatura: "Pedido confirmado. A empresa do seu convênio paga na fatura do mês, e o pedido já foi para a cozinha.",
  cancelado: "A loja cancelou este pedido. Nada foi cobrado de você, e a parte da empresa saiu da fatura.",
};

/** No cartão, as frases que mudam (o resto é igual ao Pix). */
export const TEXTO_DA_SITUACAO_NO_CARTAO: Partial<Record<SituacaoDoPedidoOnline, string>> = {
  gerando: "Estamos confirmando o pagamento com a operadora do cartão. Só um instante.",
  aguardando_pagamento: "Estamos confirmando o pagamento com a operadora do cartão. O pedido só vai para a cozinha com a confirmação.",
  expirado: "A operadora não confirmou o pagamento a tempo e nada foi cobrado. O seu carrinho continua aqui: é só pagar de novo.",
  falhou: "Não conseguimos confirmar o pagamento e o pedido não foi feito. Se for cobrado, o valor volta automaticamente para você.",
};
export const textoDoPedidoOnline = (s: SituacaoDoPedidoOnline, forma: FormaOnline | null) => (forma === "cartao" ? (TEXTO_DA_SITUACAO_NO_CARTAO[s] ?? TEXTO_DA_SITUACAO[s]) : TEXTO_DA_SITUACAO[s]);

/** A frase do pedido para pagar na entrega (E29 parte 5): confirmado sem cobrança; cancelado sem nada cobrado; pago no caixa. */
export function textoDoPagarNaEntrega(s: SituacaoDoPedidoOnline, p: PagarNaEntregaDoPedido, pago: boolean): string {
  if (s === "cancelado") return "A loja cancelou este pedido. Nada foi cobrado de você.";
  if (pago) return "Pedido entregue e pago. Obrigado!";
  const como =
    p.forma === "dinheiro"
      ? p.trocoParaCentavos !== null
        ? `em dinheiro (troco para ${reais(p.trocoParaCentavos)}: o entregador leva ${reais(p.trocoCentavos)} de troco)`
        : "em dinheiro (sem troco)"
      : p.forma === "cartao"
        ? "no cartão, na maquininha do entregador"
        : "no Pix, na maquininha do entregador";
  return `Pedido confirmado e já na cozinha. Você paga ${reais(p.valorCentavos)} na entrega, ${como}. Nada foi cobrado agora.`;
}

/** Cartão sem confirmação nem recusa da operadora (revisão da parte 2): nunca "nada foi cobrado" sem o provedor dizer. */
export const CARTAO_NAO_CONFIRMADO = "Não conseguimos confirmar o pagamento. Se for cobrado, o valor volta automaticamente.";
/** Nunca o número do cartão: só o token do provedor (decisão 0058). */
export const NUMERO_DE_CARTAO_RECUSADO = "Por segurança, o número do cartão nunca vem para o nosso sistema. Atualize a página e tente de novo.";

/** Falta de estoque no "Pagar": sem número e sem nome de ingrediente (nada do estoque é revelado). */
export const SEM_ESTOQUE_PARA_O_CARRINHO = "Não temos o suficiente para todo o carrinho agora. Diminua a quantidade ou troque um item.";
export const PIX_NAO_GERADO = "Não deu para gerar o Pix agora e nada foi cobrado. Tente de novo em instantes.";
