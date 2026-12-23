import { verFoto } from "../../../../../src/servidor/loja-online";

// A foto do produto no cardápio da loja online (ideia 27): só a que o site também pode mostrar.
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: Promise<{ produto: string }> }) {
  return verFoto(req, (await params).produto);
}
