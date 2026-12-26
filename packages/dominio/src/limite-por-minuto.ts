/**
 * Limite simples de pedidos por chave (IP), numa janela de 1 minuto em memória (um processo só, como na homologação). Era do
 * site (apps/site/app/_partes/limite.ts, testado em apps/site/testes/limite.teste.ts); a rota das fotos da loja online usa o
 * mesmo (ideia 27, revisão do PR 394). Sem banco: conta pura.
 *
 * Custo por pedido constante (revisão de segurança do Portão 3, B6): o Map fica na ordem em que cada janela começou (janela
 * nova vai para o fim). As vencidas estão sempre no começo: a limpeza tira do começo e para na primeira que ainda vale. Cheio
 * (muitos endereços de uma vez), sai só a mais antiga. Antes, com mais de `teto` endereços, cada pedido percorria o mapa
 * inteiro.
 */
const JANELA_MS = 60_000;

export class LimitePorMinuto {
  private janelas = new Map<string, { inicio: number; pedidos: number }>();

  constructor(
    private readonly porMinuto: number,
    /** Teto de endereços guardados (proteção da memória). */
    private readonly teto = 50_000,
    /** Tamanho da janela. O padrão é o minuto; a auditoria das recusas do totem usa 10 minutos (totens.ts). */
    private readonly janelaMs = JANELA_MS,
  ) {}

  /** true = pode seguir; false = passou do limite nesta janela. */
  permitir(chave: string, agora = Date.now()): boolean {
    this.tirarVencidas(agora);
    const j = this.janelas.get(chave);
    if (j && agora - j.inicio < this.janelaMs) {
      j.pedidos++;
      return j.pedidos <= this.porMinuto;
    }
    // Janela nova: vai para o fim da fila (o delete tira a posição antiga).
    if (j) this.janelas.delete(chave);
    this.janelas.set(chave, { inicio: agora, pedidos: 1 });
    // Cheio: tira só a mais antiga (a que vence primeiro); quem está no limite numa janela recente continua contado.
    if (this.janelas.size > this.teto) {
      const maisAntiga = this.janelas.keys().next().value;
      if (maisAntiga !== undefined) this.janelas.delete(maisAntiga);
    }
    return true;
  }

  /** Quantos endereços estão guardados agora (para os testes e o diagnóstico). */
  get tamanho(): number {
    return this.janelas.size;
  }

  private tirarVencidas(agora: number) {
    for (const [k, j] of this.janelas) {
      if (agora - j.inicio < this.janelaMs) break;
      this.janelas.delete(k);
    }
  }
}

// ---------------------------------------------------------------- o endereço que conta no limite (loja e totem)

/** IPv4 como veio; IPv4 escrito como IPv6 ("::ffff:203.0.113.9") conta como o IPv4; IPv6 pela faixa /64 (ou /56). */
export function enderecoDoLimite(ip: string, faixa: 64 | 56 = 64): string {
  const mapeado = /^(?:0{0,4}:){0,5}:?ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip.trim());
  if (mapeado) return mapeado[1]!;
  return ip.includes(":") ? blocoV6(ip, faixa) : ip;
}

/** Os 4 primeiros grupos (/64) de um IPv6, já expandindo o "::"; com 56, o 4º grupo fica só com os 2 primeiros dígitos. */
export function blocoV6(ip: string, faixa: 64 | 56 = 64): string {
  const [esq = "", dir] = ip.toLowerCase().split("::");
  const a = esq ? esq.split(":") : [];
  const b = dir !== undefined && dir !== "" ? dir.split(":") : [];
  const meio = dir !== undefined ? Array(Math.max(0, 8 - a.length - b.length)).fill("0") : [];
  const g = [...a, ...meio, ...b].slice(0, 4);
  if (faixa === 56) g[3] = `${(g[3] ?? "0").padStart(4, "0").slice(0, 2)}00`;
  return g.map((x) => x.replace(/^0+(?=.)/, "")).join(":") + `::/${faixa}`;
}
