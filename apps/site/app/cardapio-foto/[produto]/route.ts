/**
 * Foto de um produto do cardápio (WebP refeito pelo servidor na gravação, sem dados da câmera).
 * O endereço leva a versão da foto (?v=, tirada da vitrine): com a versão certa, o navegador guarda
 * para sempre (immutable); sem ela ou com outra, manda para o endereço certo. A foto fica na memória
 * do site (lerFoto) e a leitura do banco faz fila numa conexão só.
 */
import { siteDaVisita } from "../../_partes/site";
import { lerFoto } from "../../_partes/vitrine";
import { lerVitrineDoSite } from "../../_partes/vitrine-do-site";
import { registrarFalhaDaFoto } from "../../_partes/registro";

const SLUG = /^[a-z0-9-]{1,80}$/;
const SEM_FOTO = () => new Response("Foto não encontrada.", { status: 404, headers: { "Cache-Control": "public, max-age=60" } });
const FORA = () => new Response("Foto indisponível agora.", { status: 503, headers: { "Retry-After": "60", "Cache-Control": "no-store" } });

export async function GET(req: Request, { params }: { params: Promise<{ produto: string }> }) {
  const { produto } = await params;
  if (!SLUG.test(produto)) return SEM_FOTO();
  // Produto escondido só no site (painel): a foto também some (404), como a página dele.
  const v = await lerVitrineDoSite(await siteDaVisita());
  if (!v) return FORA();
  const p = v.produtos.find((x) => x.slug === produto);
  if (!p?.foto) return SEM_FOTO();
  const versao = p.foto.versao;
  const url = new URL(req.url);
  if (url.searchParams.get("v") !== versao) {
    // Só o endereço com a versão certa é guardado para sempre. Relativo: vale atrás do proxy (Caddy).
    return new Response(null, { status: 308, headers: { Location: `/cardapio-foto/${produto}?v=${versao}`, "Cache-Control": "no-store" } });
  }
  let foto: Awaited<ReturnType<typeof lerFoto>>;
  try {
    foto = await lerFoto(produto, versao);
  } catch (e) {
    registrarFalhaDaFoto("cardapio-foto", e);
    return FORA();
  }
  if (!foto) return SEM_FOTO();
  const etag = `"${versao}"`;
  const cabecalhos = { ETag: etag, "Cache-Control": "public, max-age=31536000, immutable" };
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: cabecalhos });
  return new Response(new Uint8Array(foto.conteudo), { headers: { ...cabecalhos, "Content-Type": "image/webp", "X-Content-Type-Options": "nosniff" } });
}
