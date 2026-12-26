/**
 * Memória curta do servidor da loja (faxina, item 38): guarda o resultado de uma leitura pesada por alguns segundos. Quem
 * chega enquanto a leitura anda espera a MESMA leitura; a que falhou não fica guardada (a próxima tenta de novo). O prazo
 * conta do começo da leitura. Usada pelo cardápio (o da loja online e o da mesa), pela lista das fotos e pela fila da cozinha.
 */

/** Segundos na memória (LOJA_CACHE_SEGUNDOS; 0 = sem memória, como nos testes de tela), em milissegundos. */
export const cacheMs = () => {
  const s = Number(process.env.LOJA_CACHE_SEGUNDOS ?? 5);
  return Number.isFinite(s) && s >= 0 ? Math.min(s, 60) * 1000 : 5000;
};

export class MemoriaCurta<K, V> {
  private readonly guardadas = new Map<K, { em: number; dados: Promise<V> }>();

  /** O que está guardado e ainda vale, ou a leitura de agora. `fresco`: lê agora de qualquer jeito (e guarda). */
  ler(chave: K, calcular: () => Promise<V>, fresco = false): Promise<V> {
    const agora = Date.now();
    const g = this.guardadas.get(chave);
    if (!fresco && g && agora - g.em < cacheMs()) return g.dados;
    const dados = calcular();
    if (cacheMs() > 0) {
      this.guardadas.set(chave, { em: agora, dados });
      dados.catch(() => {
        if (this.guardadas.get(chave)?.dados === dados) this.guardadas.delete(chave);
      });
    }
    return dados;
  }

  limpar(): void {
    this.guardadas.clear();
  }
}
