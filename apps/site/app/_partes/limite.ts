/**
 * Limite simples de pedidos por endereço (IP), numa janela de 1 minuto em memória (um processo só,
 * como na homologação). A conta (LimitePorMinuto) mora em packages/dominio/src/limite-por-minuto.ts, para a loja online usar
 * a mesma (fotos do cardápio); testada em apps/site/testes/limite.teste.ts.
 */
export { LimitePorMinuto } from "@erp/dominio/limite-por-minuto";

/**
 * O endereço de quem pediu: o primeiro do X-Forwarded-For, SÓ com CONFIAR_PROXY=1 (o mesmo padrão da gestão e da loja,
 * ipDaRequisicao). Sem a trava, "local" (todos contam juntos). O cabeçalho pode ser inventado por quem pede: só vale atrás
 * do proxy nosso (o Caddy, sem `trusted_proxies`, troca o X-Forwarded-For de fora pelo IP real, e a porta do site não é
 * publicada). Com Cloudflare ou outro proxy na frente, revise isto e o Caddyfile. O X-Real-IP não é mais lido (o Caddy não
 * o sobrescreve). IPv6 conta pelo bloco /64 (uma pessoa tem um bloco inteiro e trocaria de endereço a cada pedido).
 */
export function enderecoDe(cabecalhos: Headers, confiarProxy = process.env.CONFIAR_PROXY === "1"): string {
  if (!confiarProxy) {
    avisarSemProxy();
    return "local";
  }
  const ip = cabecalhos.get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 64) || "local";
  return ip.includes(":") ? blocoV6(ip) : ip;
}

let avisado = false;
/** Em produção sem CONFIAR_PROXY=1, os limites por endereço viram um só para todo mundo: uma linha no registro, uma vez. */
function avisarSemProxy() {
  if (avisado || process.env.NODE_ENV !== "production") return;
  avisado = true;
  console.error(JSON.stringify({ processo: "site", nivel: "erro", mensagem: "sem CONFIAR_PROXY=1: os limites por endereço contam todos juntos (confira o compose)" }));
}

/** Os 4 primeiros grupos (/64) de um IPv6, já expandindo o "::". */
export function blocoV6(ip: string): string {
  const [esq = "", dir] = ip.toLowerCase().split("::");
  const a = esq ? esq.split(":") : [];
  const b = dir !== undefined && dir !== "" ? dir.split(":") : [];
  const meio = dir !== undefined ? Array(Math.max(0, 8 - a.length - b.length)).fill("0") : [];
  return [...a, ...meio, ...b].slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}
