import { ligarAvisoDoAcompanhe } from "../../../../../../src/servidor/loja-online";

// "Avisar no celular" no Acompanhe (plano da senha, PR 10): liga o aviso "Senha 047 pronta" deste aparelho.
export const dynamic = "force-dynamic";
export async function POST(req: Request, { params }: { params: Promise<{ segredo: string }> }) {
  return ligarAvisoDoAcompanhe(req, (await params).segredo);
}
