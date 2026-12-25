import { cancelar } from "../../../../../../servidor/rotas";

// Cancelar o pedido que ainda não foi pago (começa por exigirTotem).
export const dynamic = "force-dynamic";
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return cancelar(req, (await params).id);
}
