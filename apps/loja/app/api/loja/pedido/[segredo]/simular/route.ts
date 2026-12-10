import { simularPagamento } from "../../../../../../src/servidor/loja-online";

// "Simular pagamento (teste)": só com o provedor de simulação (homologação e treino; nunca em produção).
export async function POST(req: Request, { params }: { params: Promise<{ segredo: string }> }) {
  return simularPagamento(req, (await params).segredo);
}
