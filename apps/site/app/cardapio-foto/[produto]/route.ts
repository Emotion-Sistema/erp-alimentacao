/**
 * Foto de um produto do cardápio (WebP refeito pelo servidor na gravação, sem dados da câmera). Lida da
 * visão vitrine_foto pelo papel erp_site. O endereço leva a versão (?v=): foto nova, endereço novo,
 * então o navegador pode guardar a foto por muito tempo.
 */
import { lerFoto } from "../../_partes/vitrine";

const SLUG = /^[a-z0-9-]{1,80}$/;

export async function GET(req: Request, { params }: { params: Promise<{ produto: string }> }) {
  const { produto } = await params;
  if (!SLUG.test(produto)) return new Response("Foto não encontrada.", { status: 404 });
  let foto: Awaited<ReturnType<typeof lerFoto>>;
  try {
    foto = await lerFoto(produto);
  } catch {
    return new Response("Foto indisponível agora.", { status: 503, headers: { "Retry-After": "60" } });
  }
  if (!foto) return new Response("Foto não encontrada.", { status: 404 });
  const etag = `"${foto.versao}"`;
  const pedida = new URL(req.url).searchParams.get("v");
  const cache = pedida === foto.versao ? "public, max-age=31536000, immutable" : "public, max-age=60";
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": cache } });
  return new Response(new Uint8Array(foto.conteudo), {
    headers: { "Content-Type": "image/webp", "Cache-Control": cache, ETag: etag, "X-Content-Type-Options": "nosniff" },
  });
}
