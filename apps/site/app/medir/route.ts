/**
 * Medição própria (E25.7, decisão 0056): recebe do script da página uma visita ou um clique e só soma na memória
 * (medicao.ts). Responde sempre 204, sem corpo e sem cookie; o que não passa na regra é ignorado em silêncio. Passa pelo
 * limite de pedidos por endereço (proxy.ts), como todo o site. O endereço de quem pediu não é lido aqui.
 */
import { lerAnotacao, REGRA_DE_ROBO } from "../_partes/medicao-comum";
import { anotar } from "../_partes/medicao";

const NADA = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
const TAMANHO_MAXIMO = 512;

export async function POST(req: Request) {
  // Quem pediu para não ser acompanhado, robôs e corpo grande: nada é contado.
  if (req.headers.get("dnt") === "1" || req.headers.get("sec-gpc") === "1") return NADA();
  if (REGRA_DE_ROBO.test(req.headers.get("user-agent") ?? "")) return NADA();
  if (Number(req.headers.get("content-length") ?? 0) > TAMANHO_MAXIMO) return NADA();
  let texto: string;
  try {
    texto = await req.text();
  } catch {
    return NADA();
  }
  if (texto.length > TAMANHO_MAXIMO) return NADA();
  let dados: unknown;
  try {
    dados = JSON.parse(texto);
  } catch {
    return NADA();
  }
  const a = lerAnotacao(dados);
  if (a) anotar(a);
  return NADA();
}
