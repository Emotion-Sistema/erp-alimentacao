/**
 * Foto do painel do site (E25.4). Só sai foto usada numa página publicada e no ar (vitrine_site_foto): a que está só
 * no rascunho responde 404. O código é o resumo do arquivo: o mesmo endereço é sempre a mesma foto, nunca outra.
 * Guarda no navegador por 1 hora e depois confere de novo (ETag, resposta 304 sem a foto): a foto que SAI do site (ex.:
 * a pessoa retirou a autorização de imagem) deixa de ser servida em até 1 minuto e some dos aparelhos em até 1 hora
 * (decisão 0052; antes era guardada por 1 ano). A foto que veio com o site manda para o arquivo fixo (public/fotos).
 */
import { lerConteudoDoSite, lerFotoDoSite } from "../../_partes/conteudo-do-site";
import { registrarFalhaDaFoto } from "../../_partes/registro";

const CODIGO = /^[0-9a-f]{20}$/;
const SEM_FOTO = () => new Response("Foto não encontrada.", { status: 404, headers: { "Cache-Control": "public, max-age=60" } });
const FORA = () => new Response("Foto indisponível agora.", { status: 503, headers: { "Retry-After": "60", "Cache-Control": "no-store" } });

export async function GET(req: Request, { params }: { params: Promise<{ codigo: string }> }) {
  const { codigo } = await params;
  if (!CODIGO.test(codigo)) return SEM_FOTO();
  const lido = await lerConteudoDoSite();
  if (!lido) return FORA();
  const info = lido.fotos.get(codigo);
  if (!info) return SEM_FOTO();
  // Relativo: vale atrás do proxy (Caddy).
  if (info.arquivo) return new Response(null, { status: 308, headers: { Location: `/fotos/${info.arquivo}.webp`, "Cache-Control": "public, max-age=3600" } });
  let conteudo: Buffer | null;
  try {
    conteudo = await lerFotoDoSite(codigo);
  } catch (e) {
    registrarFalhaDaFoto("site-foto", e);
    return FORA();
  }
  if (!conteudo) return SEM_FOTO();
  const etag = `"${codigo}"`;
  const cabecalhos = { ETag: etag, "Cache-Control": "public, max-age=3600" };
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: cabecalhos });
  return new Response(new Uint8Array(conteudo), { headers: { ...cabecalhos, "Content-Type": "image/webp", "X-Content-Type-Options": "nosniff" } });
}
