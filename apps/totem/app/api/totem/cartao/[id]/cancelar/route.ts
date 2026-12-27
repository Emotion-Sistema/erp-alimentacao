import { cancelarCartao } from "../../../../../../servidor/rotas-cartao";

// Cancelar o pagamento no cartão: pergunta à maquininha (começa por exigirTotem; T5-2c).
export const dynamic = "force-dynamic";
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return cancelarCartao(req, (await params).id);
}
