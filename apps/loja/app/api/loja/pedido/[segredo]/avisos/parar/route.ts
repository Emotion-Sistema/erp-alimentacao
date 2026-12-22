import { pararAvisosDoAparelho } from "../../../../../../../src/servidor/loja-online";

// "Parar os avisos" deste aparelho (E28 parte 3, decisão 0071).
export const dynamic = "force-dynamic";
export async function POST(req: Request, { params }: { params: Promise<{ segredo: string }> }) {
  return pararAvisosDoAparelho(req, (await params).segredo);
}
