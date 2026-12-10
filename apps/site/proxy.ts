/**
 * Limite de pedidos por endereço (IP) no site (regra: tudo que é público tem limite de requisições).
 * Padrão 300 por minuto (uma pessoa navegando faz bem menos); SITE_LIMITE_POR_MINUTO troca. Arquivos
 * fixos (fotos da casa, marca, scripts do Next) ficam de fora: o navegador os guarda.
 */
import { NextResponse, type NextRequest } from "next/server";
import { LimitePorMinuto, enderecoDe } from "./app/_partes/limite";

const g = globalThis as unknown as { __limiteDoSite?: LimitePorMinuto; __limiteDaPrevia?: LimitePorMinuto };
const limite = (g.__limiteDoSite ??= new LimitePorMinuto(Math.max(1, Number(process.env.SITE_LIMITE_POR_MINUTO ?? 300) || 300)));
/**
 * Prévia de rascunho do painel (E25.4, decisão 0052): limite próprio e menor (padrão 30 por minuto por endereço;
 * SITE_LIMITE_DA_PREVIA_POR_MINUTO troca). Quem abre a prévia de verdade faz poucos pedidos; quem tenta adivinhar o link
 * é barrado cedo. A prévia também tem a conexão dela com o banco.
 */
const limiteDaPrevia = (g.__limiteDaPrevia ??= new LimitePorMinuto(Math.max(1, Number(process.env.SITE_LIMITE_DA_PREVIA_POR_MINUTO ?? 30) || 30)));

export function proxy(req: NextRequest) {
  const endereco = enderecoDe(req.headers);
  const daPrevia = req.nextUrl.pathname.startsWith("/previa/");
  if (limite.permitir(endereco) && (!daPrevia || limiteDaPrevia.permitir(endereco))) return NextResponse.next();
  return new NextResponse("Muitos pedidos em pouco tempo. Tente de novo em 1 minuto.", {
    status: 429,
    headers: { "Retry-After": "60", "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|fotos/|marca/|compartilhar/|favicon.ico).*)"],
};
