import { conferirAvisosDoAparelho } from "../../../../../../../src/servidor/loja-online";

// "Os avisos estão ligados neste aparelho para este pedido?" (E28 parte 3, decisão 0071; revisão do PR 363, rodada 2).
export const dynamic = "force-dynamic";
export async function POST(req: Request, { params }: { params: Promise<{ segredo: string }> }) {
  return conferirAvisosDoAparelho(req, (await params).segredo);
}
