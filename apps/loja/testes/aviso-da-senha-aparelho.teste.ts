/**
 * O aviso da senha NESTE aparelho (plano da senha, PR 10; revisão do PR 684, L2): a ligação "inscrição -> link do Acompanhe"
 * guardada no cache dos avisos. Depois que o pedido passa da espera, ela fica marcada como usada: a página não diz mais "Aviso
 * ligado" (numa rodada nova, oferece "Avisar no celular" de novo), mas o toque no aviso ainda acha o link. Cache de mentira em
 * memória (o mesmo formato que o service worker lê).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { caminhoDoAviso } from "@erp/dominio/loja-avisos";
import { esquecerLigacaoDaSenha, guardarLigacaoDaSenha, ligacaoDaSenha, marcarLigacaoDaSenhaUsada } from "../app/meu-pedido/avisos";

const BASE = "https://loja.exemplo";
class CacheDeMentira {
  readonly m = new Map<string, string>();
  private chave = (k: Request | string) => new URL(typeof k === "string" ? k : k.url, BASE).pathname;
  async put(k: Request | string, r: Response) {
    this.m.set(this.chave(k), await r.text());
  }
  async match(k: Request | string) {
    const v = this.m.get(this.chave(k));
    return v === undefined ? undefined : new Response(v);
  }
  async keys() {
    return [...this.m.keys()].map((p) => new Request(BASE + p));
  }
  async delete(k: Request | string) {
    return this.m.delete(this.chave(k));
  }
}
let cache: CacheDeMentira;
beforeEach(() => {
  cache = new CacheDeMentira();
  (globalThis as unknown as { caches: unknown }).caches = { open: async () => cache };
});

const SEGREDO = "a".repeat(43);
const REF = "0b7c1f6e-1d2a-4c3b-9e8f-1234567890ab";

describe("a ligação do aviso da senha neste aparelho", () => {
  it("ligado até o pedido passar da espera; depois, usada: a página não diz 'ligado', mas o toque ainda acha o Acompanhe", async () => {
    await guardarLigacaoDaSenha(REF, SEGREDO);
    expect(await ligacaoDaSenha(SEGREDO)).toBe(REF);
    await marcarLigacaoDaSenhaUsada(SEGREDO);
    expect(await ligacaoDaSenha(SEGREDO)).toBeNull();
    // O que o service worker lê pela ref: o link do Acompanhe continua lá.
    expect(JSON.parse(cache.m.get(caminhoDoAviso(REF))!)).toMatchObject({ url: `/acompanhe/${SEGREDO}`, daConta: false, usada: true });
    // Rodada nova: ligar de novo cria outra ligação, que vale.
    const outra = "1b7c1f6e-1d2a-4c3b-9e8f-1234567890ab";
    await guardarLigacaoDaSenha(outra, SEGREDO);
    expect(await ligacaoDaSenha(SEGREDO)).toBe(outra);
    await esquecerLigacaoDaSenha(SEGREDO);
    expect(cache.m.size).toBe(0);
  });
});
