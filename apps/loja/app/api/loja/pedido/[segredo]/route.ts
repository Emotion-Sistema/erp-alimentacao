import { verPedido } from "../../../../../src/servidor/loja-online";

// O pedido online pelo link de acompanhamento (E27, decisão 0057): só leitura, nunca libera o pedido.
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: Promise<{ segredo: string }> }) {
  return verPedido(req, (await params).segredo);
}
