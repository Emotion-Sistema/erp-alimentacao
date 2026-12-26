import { contaConfirmacaoSituacao } from "../../../../../../servidor/rotas";

// A situação da confirmação no celular (começa por exigirTotem; só lê).
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return contaConfirmacaoSituacao(req, (await params).id);
}
