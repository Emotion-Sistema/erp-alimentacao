/**
 * Memória curta do servidor da loja (faxina, item 38): guarda o resultado de uma leitura pesada por alguns segundos. Quem
 * chega enquanto a leitura anda espera a MESMA leitura; a que falhou não fica guardada (a próxima tenta de novo). O prazo
 * conta do começo da leitura. Usada pelo cardápio (o da loja online e o da mesa), pela comanda da mesa (prazo próprio, menor),
 * pela lista das fotos e pela fila da cozinha.
 */

/** Segundos na memória (LOJA_CACHE_SEGUNDOS; 0 = sem memória, como nos testes de tela), em milissegundos. */
export const cacheMs = () => {
  const s = Number(process.env.LOJA_CACHE_SEGUNDOS ?? 5);
  return Number.isFinite(s) && s >= 0 ? Math.min(s, 60) * 1000 : 5000;
};

/** Acima de tantas chaves guardadas, cada gravação nova tira primeiro as vencidas (chave por comanda: muitas no dia). */
const VARRER_ACIMA_DE = 200;

export class MemoriaCurta<K, V> {
  private readonly guardadas = new Map<K, { em: number; dados: Promise<V> }>();

  /** `prazoMs`: quanto cada leitura vale (padrão: LOJA_CACHE_SEGUNDOS; 0 = sem memória). */
  constructor(private readonly prazoMs: () => number = cacheMs) {}

  /** O que está guardado e ainda vale, ou a leitura de agora. `fresco`: lê agora de qualquer jeito (e guarda). */
  ler(chave: K, calcular: () => Promise<V>, fresco = false): Promise<V> {
    const agora = Date.now();
    const prazo = this.prazoMs();
    const g = this.guardadas.get(chave);
    if (!fresco && g && agora - g.em < prazo) return g.dados;
    const dados = calcular();
    if (prazo > 0) {
      if (this.guardadas.size >= VARRER_ACIMA_DE) for (const [k, v] of this.guardadas) if (agora - v.em >= prazo) this.guardadas.delete(k);
      this.guardadas.set(chave, { em: agora, dados });
      dados.catch(() => {
        if (this.guardadas.get(chave)?.dados === dados) this.guardadas.delete(chave);
      });
    }
    return dados;
  }

  /** Esquece uma chave: a próxima leitura dela calcula de novo (depois de uma gravação que a muda). */
  esquecer(chave: K): void {
    this.guardadas.delete(chave);
  }

  limpar(): void {
    this.guardadas.clear();
  }
}
