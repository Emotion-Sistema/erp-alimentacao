import { pararAvisoDoAcompanhe } from "../../../../../../../src/servidor/loja-online";

// "Parar o aviso" no Acompanhe (plano da senha, PR 10): desliga o aviso da senha deste aparelho.
export const dynamic = "force-dynamic";
export async function POST(req: Request, { params }: { params: Promise<{ segredo: string }> }) {
  return pararAvisoDoAcompanhe(req, (await params).segredo);
}
