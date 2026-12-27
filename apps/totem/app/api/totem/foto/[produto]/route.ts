import { foto } from "../../../../../servidor/rotas-vitrine";

// A foto do produto no cardápio e no descanso do totem (PR A3): só a que o totem pode mostrar (começa por exigirTotem).
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: Promise<{ produto: string }> }) {
  return foto(req, (await params).produto);
}
