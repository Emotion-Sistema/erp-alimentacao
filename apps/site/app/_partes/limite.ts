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
    // Ainda cheio (muitos endereços de uma vez): começa de novo em vez de crescer sem fim.
    if (this.janelas.size > this.teto) this.janelas.clear();
  }
}

/** O endereço de quem pediu: o primeiro do X-Forwarded-For (o Caddy põe o de verdade) ou "local". */
export function enderecoDe(cabecalhos: Headers): string {
  return cabecalhos.get("x-forwarded-for")?.split(",")[0]?.trim() || cabecalhos.get("x-real-ip") || "local";
}
