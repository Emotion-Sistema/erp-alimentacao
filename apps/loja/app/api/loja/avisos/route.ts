import { verChaveDosAvisos } from "../../../../src/servidor/loja-online";

// A chave pública do Web Push (E28 parte 3, decisão 0071): a única que a loja recebe.
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  return verChaveDosAvisos(req);
}
