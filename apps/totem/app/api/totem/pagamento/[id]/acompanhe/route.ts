import { acompanheDoPagamento } from "../../../../../../servidor/rotas-acompanhe";

// O QR do "Acompanhe" do pedido pago (começa por exigirTotem; só lê, e grava o sal do link na primeira vez). Só a imagem.
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return acompanheDoPagamento(req, (await params).id);
}
