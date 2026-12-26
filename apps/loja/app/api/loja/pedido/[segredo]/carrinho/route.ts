import { carrinhoDoPedido } from "../../../../../../src/servidor/loja-online";

// "Este pedido é o do carrinho deste aparelho?" (faxina, defeito 3).
export const dynamic = "force-dynamic";
export async function POST(req: Request, { params }: { params: Promise<{ segredo: string }> }) {
  return carrinhoDoPedido(req, (await params).segredo);
}
