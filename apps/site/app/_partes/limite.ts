/**
 * Limite simples de pedidos por endereço (IP), numa janela de 1 minuto em memória (um processo só,
 * como na homologação). Conta pura, testada em apps/site/testes/limite.teste.ts.
 */
export class LimitePorMinuto {
  private janelas = new Map<string, { inicio: number; pedidos: number }>();
  private ultimaLimpeza = 0;

  constructor(
    private readonly porMinuto: number,
    /** Teto de endereços guardados (proteção da memória). */
    private readonly teto = 50_000,
  ) {}

  /** true = pode seguir; false = passou do limite nesta janela. */
  permitir(chave: string, agora = Date.now()): boolean {
    if (agora - this.ultimaLimpeza > 60_000 || this.janelas.size > this.teto) this.limpar(agora);
    const j = this.janelas.get(chave);
    if (!j || agora - j.inicio >= 60_000) {
      this.janelas.set(chave, { inicio: agora, pedidos: 1 });
      return true;
    }
    j.pedidos++;
    return j.pedidos <= this.porMinuto;
  }

  private limpar(agora: number) {
    this.ultimaLimpeza = agora;
    for (const [k, j] of this.janelas) if (agora - j.inicio >= 60_000) this.janelas.delete(k);
    // Ainda cheio (muitos endereços de uma vez): tira os mais antigos (o Map guarda a ordem de entrada),
    // sem zerar a contagem de quem já está no limite.
    for (const k of this.janelas.keys()) {
      if (this.janelas.size <= this.teto) break;
      this.janelas.delete(k);
    }
  }
}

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
