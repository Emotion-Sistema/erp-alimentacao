import { procurar } from "../../../../../servidor/rotas";

// Achar a cobrança deste totem pela chave do "Pagar" cuja resposta se perdeu (começa por exigirTotem; só lê).
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  return procurar(req);
}
