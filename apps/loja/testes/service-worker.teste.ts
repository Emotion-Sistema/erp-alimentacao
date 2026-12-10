/**
 * Aplicativo instalável (E26 parte 2, decisão 0053): o service worker servido em /sw.js. A versão do cache é a da
 * montagem (muda a cada montagem e apaga os caches antigos) e só caminhos públicos entram no cache.
 */
import { describe, expect, it } from "vitest";
import { GET } from "../app/sw.js/route";
import { CARDAPIO_GUARDADO, PAGINAS_GUARDADAS, scriptDoServiceWorker } from "../src/servidor/service-worker";

describe("service worker da loja", () => {
  it("o nome do cache leva a versão da montagem; ao ativar, apaga os caches das montagens anteriores", () => {
    const a = scriptDoServiceWorker("abc-123");
    const b = scriptDoServiceWorker("abc-124");
    expect(a).toContain('const VERSAO = "emotion-loja-abc-123";');
    expect(b).toContain('const VERSAO = "emotion-loja-abc-124";');
    expect(a).toMatch(/n\.startsWith\(PREFIXO\) && n !== VERSAO/);
    expect(a).toMatch(/caches\.delete/);
    // Nada estranho entra no nome (só letras, números, ponto, traço e sublinhado).
    expect(scriptDoServiceWorker('x"; alert(1); "')).toContain('const VERSAO = "emotion-loja-xalert1";');
  });

  it("só o cardápio público é guardado: nunca a conta, a revisão nem o pagar; só GET da própria origem", () => {
    expect([...PAGINAS_GUARDADAS]).toEqual(["/cardapio"]);
    expect(CARDAPIO_GUARDADO).toBe("/api/loja/cardapio");
    const s = scriptDoServiceWorker("v");
    expect(s).not.toMatch(/\/api\/loja\/(conta|revisar|pedir)/);
    expect(s).toContain('if (req.method !== "GET") return;');
    expect(s).toContain("if (url.origin !== self.location.origin) return;");
  });

  it("a rota /sw.js responde JavaScript sem guardar em cache do navegador", async () => {
    const r = GET();
    expect(r.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(r.headers.get("cache-control")).toBe("no-cache");
    expect(await r.text()).toContain("emotion-loja-");
  });
});
