/**
 * Aplicativo instalável (E26 parte 2, decisão 0053; E28 parte 2, decisão 0070): o service worker servido em /sw.js. A versão
 * do cache é a da montagem (muda a cada montagem e apaga os caches antigos) e só caminhos públicos entram no cache. O
 * comportamento de verdade (sem rede, rede lenta, a página "Sem internet") é conferido no navegador
 * (apps/gestao/testes-tela/loja-aplicativo.spec.ts).
 */
import { describe, expect, it } from "vitest";
import { GET } from "../app/sw.js/route";
import manifest from "../app/manifest";
import { CABECALHO_DO_APARELHO, CARDAPIO_GUARDADO, ESPERA_DA_REDE_MS, PAGINA_SEM_INTERNET, PAGINAS_GUARDADAS, scriptDoServiceWorker } from "../src/servidor/service-worker";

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

  it("só o cardápio público e a página 'Sem internet' são guardados: nunca a conta, a revisão, o pagar nem o link; só GET da própria origem", () => {
    expect([...PAGINAS_GUARDADAS]).toEqual(["/cardapio", "/sem-internet"]);
    expect(PAGINA_SEM_INTERNET).toBe("/sem-internet");
    expect(CARDAPIO_GUARDADO).toBe("/api/loja/cardapio");
    const s = scriptDoServiceWorker("v");
    expect(s).not.toMatch(/\/api\/loja\/(conta|revisar|pedir|pedido)/);
    expect(s).not.toMatch(/meu-pedido|entrar|\/pedido\//);
    expect(s).toContain('if (req.method !== "GET") return;');
    expect(s).toContain("if (url.origin !== self.location.origin) return;");
    // As outras páginas vão à rede e, sem rede, mostram a "Sem internet" (nunca são guardadas: têm dado pessoal).
    expect(s).toContain('else if (req.mode === "navigate") e.respondWith(paginaOuSemInternet(req));');
    expect(s).not.toMatch(/paginaOuSemInternet[\s\S]*?cache\.put/);
  });

  it("abertura rápida: a rede tem alguns segundos; depois, o guardado (o cardápio sai marcado como 'do aparelho')", () => {
    expect(ESPERA_DA_REDE_MS).toBe(3500);
    expect(CABECALHO_DO_APARELHO).toBe("x-loja-do-aparelho");
    const s = scriptDoServiceWorker("v");
    expect(s).toContain(`const ESPERA = ${ESPERA_DA_REDE_MS};`);
    expect(s).toContain('else if (url.pathname === CARDAPIO) e.respondWith(primeiroARede(e, CARDAPIO, true));');
    // A página do cardápio não leva a marca (só a resposta do cardápio).
    expect(s).toContain("e.respondWith(primeiroARede(e, url.pathname, false))");
    // O script gerado é JavaScript válido.
    expect(() => new Function(s)).not.toThrow();
  });

  it("a rota /sw.js responde JavaScript sem guardar em cache do navegador", async () => {
    const r = GET();
    expect(r.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(r.headers.get("cache-control")).toBe("no-cache");
    expect(await r.text()).toContain("emotion-loja-");
  });
});

describe("manifesto do aplicativo (E28 parte 2, decisão 0070)", () => {
  it("ícone, tela cheia e abertura no cardápio, com os ícones da marca que já existem", () => {
    const m = manifest();
    expect(m).toMatchObject({ id: "/cardapio", start_url: "/cardapio", scope: "/", display: "standalone", lang: "pt-BR", short_name: "E-MOTION" });
    expect(m.icons?.map((i) => [i.src, i.sizes, i.purpose])).toEqual([
      ["/marca/icone-192.png", "192x192", "any"],
      ["/marca/icone-512.png", "512x512", "any"],
      ["/marca/icone-maskable-512.png", "512x512", "maskable"],
    ]);
    expect(m.shortcuts?.map((x) => x.url)).toEqual(["/cardapio", "/meu-pedido"]);
  });
});
