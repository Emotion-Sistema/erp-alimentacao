/**
 * Limite simples de pedidos por endereço (IP), numa janela de 1 minuto em memória (um processo só,
 * como na homologação). A conta (LimitePorMinuto) mora em packages/dominio/src/limite-por-minuto.ts, para a loja online usar
 * a mesma (fotos do cardápio); testada em apps/site/testes/limite.teste.ts.
 */
export { LimitePorMinuto } from "@erp/dominio/limite-por-minuto";

/** O endereço de quem pediu: o primeiro do X-Forwarded-For (o Caddy põe o de verdade) ou "local". */
// Atenção: só é confiável porque o Caddy (sem `trusted_proxies`) troca o X-Forwarded-For de fora pelo IP
// real e a porta do site não é publicada. Se puser Cloudflare ou outro proxy na frente, revise isto.
// IPv6 conta pelo bloco /64 (uma pessoa tem um bloco inteiro e trocaria de endereço a cada pedido).
export function enderecoDe(cabecalhos: Headers): string {
  const ip = cabecalhos.get("x-forwarded-for")?.split(",")[0]?.trim() || cabecalhos.get("x-real-ip") || "local";
  return ip.includes(":") ? blocoV6(ip) : ip;
}

/** Os 4 primeiros grupos (/64) de um IPv6, já expandindo o "::". */
export function blocoV6(ip: string): string {
  const [esq = "", dir] = ip.toLowerCase().split("::");
  const a = esq ? esq.split(":") : [];
  const b = dir !== undefined && dir !== "" ? dir.split(":") : [];
  const meio = dir !== undefined ? Array(Math.max(0, 8 - a.length - b.length)).fill("0") : [];
  return [...a, ...meio, ...b].slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}
