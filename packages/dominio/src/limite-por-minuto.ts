/**
 * Limite simples de pedidos por chave (IP), numa janela de 1 minuto em memória (um processo só, como na homologação). Era do
 * site (apps/site/app/_partes/limite.ts, testado em apps/site/testes/limite.teste.ts); a rota das fotos da loja online usa o
 * mesmo (ideia 27, revisão do PR 394). Sem banco: conta pura.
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
