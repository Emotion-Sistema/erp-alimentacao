import { pagamento } from "../../../../../servidor/rotas";

// A situação do pagamento (começa por exigirTotem; só lê).
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return pagamento(req, (await params).id);
}
