/**
 * Foto de um cartão da equipe (E25.6, decisão 0055). Só sai a foto de quem tem a autorização de imagem valendo e está
 * ativo na casa (vitrine_equipe_foto). Cada pedido confere no banco (sem memória no site): retirou a autorização ou
 * desligou, a foto para de ser servida no pedido seguinte; o navegador guarda por no máximo 1 hora (e confere de novo
 * pelo ETag, que também passa por essa conferência).
 */
import { REGRA_DO_CODIGO_DA_EQUIPE, lerFotoDaEquipe } from "../../_partes/conteudo-do-site";
import { registrarFalhaDaFoto } from "../../_partes/registro";

const SEM_FOTO = () => new Response("Foto não encontrada.", { status: 404, headers: { "Cache-Control": "no-store" } });
const FORA = () => new Response("Foto indisponível agora.", { status: 503, headers: { "Retry-After": "60", "Cache-Control": "no-store" } });

export async function GET(req: Request, { params }: { params: Promise<{ codigo: string }> }) {
  const { codigo } = await params;
  if (!REGRA_DO_CODIGO_DA_EQUIPE.test(codigo)) return SEM_FOTO();
  let conteudo: Buffer | null;
  try {
    conteudo = await lerFotoDaEquipe(codigo);
  } catch (e) {
    registrarFalhaDaFoto("equipe-foto", e);
    return FORA();
  }
  if (!conteudo) return SEM_FOTO();
  const etag = `"${codigo}"`;
  // private: só o navegador da pessoa guarda (revisão do Portão 3, B7). Com um CDN na frente, "public" deixaria a foto de
  // quem retirou a autorização num cache compartilhado por até 1 hora.
  const cabecalhos = { ETag: etag, "Cache-Control": "private, max-age=3600" };
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: cabecalhos });
  return new Response(new Uint8Array(conteudo), { headers: { ...cabecalhos, "Content-Type": "image/webp", "X-Content-Type-Options": "nosniff" } });
}
