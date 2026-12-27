import { combina } from "../../../../../servidor/rotas-combina";

// O "Combina com" do produto aberto (A4; começa por exigirTotem; só lê, só ids).
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: Promise<{ produto: string }> }) {
  return combina(req, (await params).produto);
}
