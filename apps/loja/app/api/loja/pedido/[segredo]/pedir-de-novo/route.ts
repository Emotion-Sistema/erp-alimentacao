import { pedirDeNovo } from "../../../../../../src/servidor/loja-online";

// "Pedir de novo" pelo link do pedido (E28 parte 2, decisão 0070): só leitura; os itens conferidos agora pelo servidor.
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: Promise<{ segredo: string }> }) {
  return pedirDeNovo(req, (await params).segredo);
}
