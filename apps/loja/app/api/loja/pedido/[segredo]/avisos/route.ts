import { inscreverAvisos } from "../../../../../../src/servidor/loja-online";

// "Avisar no celular" (E28 parte 3, decisão 0071): liga os avisos deste aparelho ao pedido do link.
export const dynamic = "force-dynamic";
export async function POST(req: Request, { params }: { params: Promise<{ segredo: string }> }) {
  return inscreverAvisos(req, (await params).segredo);
}
