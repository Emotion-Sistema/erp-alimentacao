/**
 * Foto da prévia (E25.4): só a foto usada na versão do link, e só enquanto o link vale. Não fica guardada em
 * cache público (é de um rascunho).
 */
import { lerFotoDaPrevia } from "../../../../_partes/conteudo-do-site";
import { registrarFalhaDaFoto } from "../../../../_partes/registro";

const CODIGO = /^[0-9a-f]{20}$/;

export async function GET(_req: Request, { params }: { params: Promise<{ token: string; codigo: string }> }) {
  const { token, codigo } = await params;
  const sem = () => new Response("Foto não encontrada.", { status: 404, headers: { "Cache-Control": "no-store" } });
  if (!CODIGO.test(codigo)) return sem();
  let conteudo: Buffer | null;
  try {
    conteudo = await lerFotoDaPrevia(token, codigo);
  } catch (e) {
    registrarFalhaDaFoto("previa-foto", e);
    return new Response("Foto indisponível agora.", { status: 503, headers: { "Retry-After": "60", "Cache-Control": "no-store" } });
  }
  if (!conteudo) return sem();
  return new Response(new Uint8Array(conteudo), {
    headers: { "Content-Type": "image/webp", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" },
  });
}
