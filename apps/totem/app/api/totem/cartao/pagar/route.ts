import { pagarComCartao } from "../../../../../servidor/rotas-cartao";

// "Pagar com cartão": grava o pedido e manda o valor à maquininha deste totem (começa por exigirTotem; T5-2c).
export const dynamic = "force-dynamic";
export const POST = pagarComCartao;
