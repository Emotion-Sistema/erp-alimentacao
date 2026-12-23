/**
 * Memória de fotos de um processo (site e loja online): guarda o arquivo pela chave (produto e versão), até um teto de
 * bytes; passou do teto, sai a foto usada há mais tempo. Era a memória do site (lerFoto, E25.2); a loja online usa a mesma
 * (ideia 27, revisão do PR 394). Sem banco e sem relógio: conta pura, testada em packages/dominio/testes/memoria-de-fotos.teste.ts.
 */
export class MemoriaDeFotos {
  private fotos = new Map<string, Buffer>();
  private bytes = 0;

  /** `teto`: bytes guardados no máximo (padrão 32 MB: umas 200 fotos de 150 KB). */
  constructor(private readonly teto = 32 * 1024 * 1024) {}

  get bytesGuardados(): number {
    return this.bytes;
  }

  get quantas(): number {
    return this.fotos.size;
  }

  /** A foto guardada com esta chave (e ela passa a ser a usada agora) ou nada. */
  pegar(chave: string): Buffer | undefined {
    const f = this.fotos.get(chave);
    if (f) {
      // Volta para o fim da fila (usada agora).
      this.fotos.delete(chave);
      this.fotos.set(chave, f);
    }
    return f;
  }

  /**
   * Guarda a foto. Maior que o teto: não guarda. A mesma chave guardada de novo (dois pedidos ao mesmo tempo da mesma foto)
   * troca e soma uma vez só (revisor, E25.2). Passou do teto: saem as usadas há mais tempo.
   */
  guardar(chave: string, conteudo: Buffer): void {
    if (conteudo.length > this.teto) return;
    const antes = this.fotos.get(chave);
    if (antes) {
      this.bytes -= antes.length;
      this.fotos.delete(chave);
    }
    this.fotos.set(chave, conteudo);
    this.bytes += conteudo.length;
    for (const [k, x] of this.fotos) {
      if (this.bytes <= this.teto) break;
      this.fotos.delete(k);
      this.bytes -= x.length;
    }
  }

  /** Esquece tudo (troca de banco, testes). */
  limpar(): void {
    this.fotos.clear();
    this.bytes = 0;
  }
}
