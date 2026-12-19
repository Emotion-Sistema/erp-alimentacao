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
    const todo = scriptDoServiceWorker("v");
    // A parte dos avisos no celular (decisão 0071) só ABRE o link ao tocar no aviso: não guarda nem busca nada.
    const [s, avisos] = todo.split("// ---------------------------------------------------------------- avisos no celular") as [string, string];
    expect(avisos).toBeTruthy();
    expect(avisos).not.toMatch(/cache\.put|cache\.add|fetch\(/);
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

describe("avisos no celular no service worker (E28 parte 3, decisão 0071)", () => {
  /** O service worker rodando num "navegador" de mentira: o cache, as notificações e as janelas. */
  function montar(ligacoes: Record<string, unknown> = {}, abertas: { url: string; focus: () => Promise<unknown> }[] = []) {
    const ouvintes: Record<string, (e: unknown) => void> = {};
    const mostradas: { titulo: string; opcoes: { body: string; tag: string; data: { ref: string | null; conta: boolean } }; fechada: boolean; close: () => void }[] = [];
    const abriu: string[] = [];
    const caches = {
      open: async (nome: string) => ({
        match: async (chave: string) => {
          expect(nome).toBe("emotion-avisos-v1");
          const v = ligacoes[chave];
          return v === undefined ? undefined : { json: async () => v };
        },
      }),
    };
    const self = {
      location: { origin: "https://loja.exemplo" },
      addEventListener: (tipo: string, fn: (e: unknown) => void) => (ouvintes[tipo] = fn),
      registration: {
        showNotification: async (titulo: string, opcoes: (typeof mostradas)[number]["opcoes"]) => {
          const n = { titulo, opcoes, fechada: false, close: () => (n.fechada = true), get data() { return opcoes.data; }, get tag() { return opcoes.tag; } };
          mostradas.push(n);
        },
        getNotifications: async () => mostradas.filter((m) => !m.fechada),
      },
      clients: {
        matchAll: async () => abertas,
        openWindow: async (url: string) => abriu.push(url),
      },
    };
    new Function("self", "caches", scriptDoServiceWorker("v"))(self, caches);
    const disparar = async (tipo: string, e: Record<string, unknown>) => {
      let espera: Promise<unknown> = Promise.resolve();
      ouvintes[tipo]!({ ...e, waitUntil: (p: Promise<unknown>) => (espera = p) });
      await espera;
    };
    return { disparar, mostradas, abriu };
  }
  const ref = "0a1b2c3d-1111-4222-8333-444455556666";
  const segredo = "S".repeat(43);

  it("o aviso que chega mostra o título e o texto; a etapa anterior do mesmo pedido sai da bandeja; o repetido usa a mesma etiqueta", async () => {
    const sw = montar();
    const dados = (etapa: string, texto: string) => ({ data: { json: () => ({ titulo: "E-MOTION", texto, etapa, ref, conta: false, etiqueta: `${ref}:${etapa}` }) } });
    await sw.disparar("push", dados("pago", "Pedido de Ana: pagamento confirmado"));
    await sw.disparar("push", dados("em_preparo", "Pedido de Ana: em preparo"));
    expect(sw.mostradas.map((m) => [m.titulo, m.opcoes.body, m.opcoes.tag, m.fechada])).toEqual([
      ["E-MOTION", "Pedido de Ana: pagamento confirmado", `${ref}:pago`, true],
      ["E-MOTION", "Pedido de Ana: em preparo", `${ref}:em_preparo`, false],
    ]);
    expect(sw.mostradas[1]!.opcoes.data).toEqual({ ref, conta: false });
    // Conteúdo estranho (sem dados, texto enorme, ref inventada): um aviso genérico, curto, sem ref.
    await sw.disparar("push", { data: { json: () => ({ texto: "x".repeat(500), ref: "../../conta" }) } });
    await sw.disparar("push", { data: null });
    const [a, b] = sw.mostradas.slice(-2);
    expect(a!.opcoes.body).toHaveLength(120);
    expect(a!.opcoes.data.ref).toBeNull();
    expect(b!.opcoes.body).toBe("Tem novidade no seu pedido.");
  });

  it("o toque abre o link do pedido guardado neste aparelho; sem a ligação, 'Meu pedido'; só caminho da loja; a página já aberta vem para a frente", async () => {
    const tocar = async (ligacoes: Record<string, unknown>, dataRef: unknown, abertas: { url: string; focus: () => Promise<unknown> }[] = []) => {
      const sw = montar(ligacoes, abertas);
      let fechou = false;
      await sw.disparar("notificationclick", { notification: { data: { ref: dataRef }, close: () => (fechou = true) } });
      expect(fechou).toBe(true);
      return sw.abriu;
    };
    expect(await tocar({ [`/__avisos/${ref}`]: { url: `/pedido/${segredo}` } }, ref)).toEqual([`/pedido/${segredo}`]);
    expect(await tocar({}, ref)).toEqual(["/meu-pedido"]);
    expect(await tocar({ [`/__avisos/${ref}`]: { url: "https://outro.exemplo/pedido/x" } }, ref)).toEqual(["/meu-pedido"]);
    expect(await tocar({ [`/__avisos/${ref}`]: { url: "/conta" } }, ref)).toEqual(["/meu-pedido"]);
    expect(await tocar({ "/__avisos/../x": { url: `/pedido/${segredo}` } }, "../x")).toEqual(["/meu-pedido"]);
    let focou = 0;
    const aberta = { url: `https://loja.exemplo/pedido/${segredo}`, focus: async () => focou++ };
    expect(await tocar({ [`/__avisos/${ref}`]: { url: `/pedido/${segredo}` } }, ref, [aberta])).toEqual([]);
    expect(focou).toBe(1);
  });
});
