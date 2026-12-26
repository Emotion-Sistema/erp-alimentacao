import { pagar } from "../../../../servidor/rotas";

// "Pagar com Pix" (começa por exigirTotem): o pedido aguarda o Pix; só o provedor confirma.
export const dynamic = "force-dynamic";
export const POST = pagar;
