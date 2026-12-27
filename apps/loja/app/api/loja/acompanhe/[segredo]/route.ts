import { verAcompanhe } from "../../../../../src/servidor/loja-online";

// O "Acompanhe" público sem conta (decisão 0076): só leitura; só a senha, a situação, a posição e a previsão.
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: Promise<{ segredo: string }> }) {
  return verAcompanhe(req, (await params).segredo);
}
