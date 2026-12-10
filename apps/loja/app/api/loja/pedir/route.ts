import { pedir } from "../../../../src/servidor/loja-online";

// "Pagar" (E27, decisão 0057): grava o pedido aguardando pagamento com a reserva e gera o Pix. Só a confirmação
// autenticada do provedor libera o pedido para a cozinha.
export const POST = pedir;
