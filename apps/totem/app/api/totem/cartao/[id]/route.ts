import { situacaoDoCartao } from "../../../../../servidor/rotas-cartao";

// A situação do pagamento no cartão (começa por exigirTotem; só lê; T5-2c).
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return situacaoDoCartao(req, (await params).id);
}
