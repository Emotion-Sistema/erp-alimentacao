/**
 * Aplicativo instalável (E26 parte 2, decisão 0053; E28 parte 2, decisão 0070): o service worker servido em /sw.js. A versão
 * do cache é a da montagem (muda a cada montagem e apaga os caches antigos) e só caminhos públicos entram no cache. O
 * comportamento de verdade (sem rede, rede lenta, a página "Sem internet") é conferido no navegador
 * (apps/gestao/testes-tela/loja-aplicativo.spec.ts).
 */
import { describe, expect, it, vi } from "vitest";
import { GET } from "../app/sw.js/route";
import manifest from "../app/manifest";
import { BOTAO_PARAR_OFERTAS, CAMINHO_DO_DESCADASTRO, OFERTAS_PARADAS, OFERTAS_PARAR_NAO_DEU } from "@erp/dominio/clube-campanhas";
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
    // As ofertas do Clube (parte 6b da 0072), por último: o único pedido é o "Não quero mais ofertas" (POST, sem cookie);
    // nada é guardado.
    const [doPedido, clube] = avisos.split("// ---------------------------------------------------------------- ofertas do Clube") as [string, string];
    expect(clube).toBeTruthy();
    expect(doPedido).not.toMatch(/cache\.put|cache\.add|fetch\(/);
    expect(clube).not.toMatch(/cache\.put|cache\.add/);
    expect(clube.match(/fetch\(/g)).toHaveLength(1);
    expect(clube).toContain('fetch("/api/loja/ofertas/parar", { method: "POST"');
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
  function montar(ligacoes: Record<string, unknown> = {}, abertas: { url: string; focus: () => Promise<unknown> }[] = [], notificacao: { maxActions?: number } | null = { maxActions: 2 }) {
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
      Notification: notificacao,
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

  it("aviso de pedido da CONTA: só com a ligação da conta neste aparelho, na geração de agora; sem ela, um aviso genérico sem nome nem etapa (revisão do PR 363, item 5)", async () => {
    const conteudo = (conta: boolean) => ({ titulo: "E-MOTION", texto: "Pedido de Bruna: em preparo", etapa: "em_preparo", ref, conta, etiqueta: `${ref}:em_preparo` });
    const chegar = async (ligacoes: Record<string, unknown>, conta = true) => {
      const sw = montar(ligacoes);
      await sw.disparar("push", { data: { json: () => conteudo(conta) } });
      return sw.mostradas.map((m) => [m.titulo, m.opcoes.body, m.opcoes.tag, m.opcoes.data]);
    };
    const daConta = { url: `/pedido/${segredo}`, daConta: true, g: "3" };
    const comNome = [["E-MOTION", "Pedido de Bruna: em preparo", `${ref}:em_preparo`, { ref, conta: true }]];
    const generico = [["E-MOTION", "Você tem uma atualização de pedido.", "pedido-sem-ligacao", { ref: null, conta: false }]];
    // A ligação da conta está aqui: na geração de agora, ou sem a marca da geração (a conta nunca saiu deste aparelho).
    expect(await chegar({ [`/__avisos/${ref}`]: daConta, "/__avisos/geracao": { g: "3" } })).toEqual(comNome);
    expect(await chegar({ [`/__avisos/${ref}`]: daConta })).toEqual(comNome);
    // A conta saiu ("Sair"): a ligação foi apagada, ou ficou de uma geração antiga, ou não é da conta, ou está fora do formato.
    expect(await chegar({})).toEqual(generico);
    expect(await chegar({ "/__avisos/geracao": { g: "4" } })).toEqual(generico);
    expect(await chegar({ [`/__avisos/${ref}`]: daConta, "/__avisos/geracao": { g: "4" } })).toEqual(generico);
    expect(await chegar({ [`/__avisos/${ref}`]: { ...daConta, g: null }, "/__avisos/geracao": { g: "3" } })).toEqual(generico);
    expect(await chegar({ [`/__avisos/${ref}`]: { ...daConta, daConta: false } })).toEqual(generico);
    expect(await chegar({ [`/__avisos/${ref}`]: { ...daConta, url: "/conta" } })).toEqual(generico);
    expect(await chegar({ [`/__avisos/${ref}`]: daConta, "/__avisos/geracao": { g: 3 } })).toEqual(generico);
    // O genérico não tira da bandeja os avisos de outros pedidos e o toque nele abre "Meu pedido".
    const sw = montar({});
    await sw.disparar("push", { data: { json: () => conteudo(true) } });
    await sw.disparar("notificationclick", { notification: { data: sw.mostradas[0]!.opcoes.data, close: () => undefined } });
    expect(sw.abriu).toEqual(["/meu-pedido"]);
    // Pedido de convidado: não depende da ligação (o link dele fica no aparelho depois do "Sair").
    expect(await chegar({}, false)).toEqual([["E-MOTION", "Pedido de Bruna: em preparo", `${ref}:em_preparo`, { ref, conta: false }]]);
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
    // O aviso da senha (plano da senha, PR 10): o toque abre o Acompanhe guardado; outro caminho da loja, não.
    expect(await tocar({ [`/__avisos/${ref}`]: { url: `/acompanhe/${segredo}` } }, ref)).toEqual([`/acompanhe/${segredo}`]);
    expect(await tocar({ [`/__avisos/${ref}`]: { url: `/conta/${segredo}` } }, ref)).toEqual(["/meu-pedido"]);
    expect(await tocar({ [`/__avisos/${ref}`]: { url: "/conta" } }, ref)).toEqual(["/meu-pedido"]);
    expect(await tocar({ "/__avisos/../x": { url: `/pedido/${segredo}` } }, "../x")).toEqual(["/meu-pedido"]);
    let focou = 0;
    const aberta = { url: `https://loja.exemplo/pedido/${segredo}`, focus: async () => focou++ };
    expect(await tocar({ [`/__avisos/${ref}`]: { url: `/pedido/${segredo}` } }, ref, [aberta])).toEqual([]);
    expect(focou).toBe(1);
  });

  it("as ofertas do Clube (parte 6b da 0072): o título e o texto, o botão 'Não quero mais ofertas'; o botão desliga pelo código; o toque abre o cardápio", async () => {
    const codigo = "a1".repeat(32);
    const chamadas: { url: string; corpo: unknown }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
      chamadas.push({ url, corpo: JSON.parse(init.body) });
      return { ok: true };
    });
    try {
      const sw = montar({});
      await sw.disparar("push", { data: { json: () => ({ tipo: "clube", titulo: "Natal do Clube", texto: "Panetone com 20%.", etiqueta: "clube:9", parar: codigo }) } });
      const n = sw.mostradas[0]!;
      expect([n.titulo, n.opcoes.body, n.opcoes.tag]).toEqual(["Natal do Clube", "Panetone com 20%.", "clube:9"]);
      expect((n.opcoes as unknown as { actions: { action: string; title: string }[] }).actions).toEqual([{ action: "parar", title: BOTAO_PARAR_OFERTAS }]);
      // O botão: desliga pelo código e avisa; nenhuma janela abre.
      await sw.disparar("notificationclick", { action: "parar", notification: { data: n.opcoes.data, close: () => undefined } });
      expect(chamadas).toEqual([{ url: "/api/loja/ofertas/parar", corpo: { codigo } }]);
      expect(sw.mostradas.at(-1)!.opcoes.body).toBe(OFERTAS_PARADAS);
      expect(sw.abriu).toEqual([]);
      // O toque no aviso: o cardápio (nunca o descadastro).
      await sw.disparar("notificationclick", { action: "", notification: { data: n.opcoes.data, close: () => undefined } });
      expect(sw.abriu).toEqual(["/cardapio"]);
      expect(chamadas).toHaveLength(1);
      // Código fora do formato: sem o botão, e o toque no "parar" forjado não chama nada.
      const outro = montar({});
      await outro.disparar("push", { data: { json: () => ({ tipo: "clube", titulo: "X", texto: "Y", parar: "../../conta" }) } });
      expect((outro.mostradas[0]!.opcoes as unknown as { actions: unknown[] }).actions).toEqual([]);
      await outro.disparar("notificationclick", { action: "parar", notification: { data: outro.mostradas[0]!.opcoes.data, close: () => undefined } });
      expect(chamadas).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("revisão do PR 412 (M2): sem botões na notificação (iPhone), o toque abre a página do descadastro com o código; o pedido que falha avisa, nunca em silêncio", async () => {
    const codigo = "b2".repeat(32);
    const oferta = { data: { json: () => ({ tipo: "clube", titulo: "Natal", texto: "Panetone.", etiqueta: "clube:7", parar: codigo }) } };
    for (const semBotoes of [null, { maxActions: 0 }, {}]) {
      const sw = montar({}, [{ url: "https://loja.exemplo/cardapio", focus: async () => undefined }], semBotoes);
      await sw.disparar("push", oferta);
      await sw.disparar("notificationclick", { action: "", notification: { data: sw.mostradas[0]!.opcoes.data, close: () => undefined } });
      // Mesmo com o cardápio aberto: a página do descadastro (o código no fragmento, que não vai ao servidor).
      expect(sw.abriu).toEqual([`${CAMINHO_DO_DESCADASTRO}#${codigo}`]);
    }
    // Sem código válido e sem botões: o cardápio, como antes.
    const semCodigo = montar({}, [], null);
    await semCodigo.disparar("push", { data: { json: () => ({ tipo: "clube", titulo: "X", texto: "Y", parar: "zz" }) } });
    await semCodigo.disparar("notificationclick", { action: "", notification: { data: semCodigo.mostradas[0]!.opcoes.data, close: () => undefined } });
    expect(semCodigo.abriu).toEqual(["/cardapio"]);
    // O botão com o servidor recusando (4xx/5xx) ou sem internet: a notificação "não deu", nunca em silêncio.
    for (const falha of [async () => ({ ok: false }), async () => Promise.reject(new TypeError("Failed to fetch"))]) {
      vi.stubGlobal("fetch", falha);
      try {
        const sw = montar({});
        await sw.disparar("push", oferta);
        await sw.disparar("notificationclick", { action: "parar", notification: { data: sw.mostradas[0]!.opcoes.data, close: () => undefined } });
        expect(sw.mostradas.at(-1)!.opcoes.body).toBe(OFERTAS_PARAR_NAO_DEU);
        expect(sw.abriu).toEqual([]);
      } finally {
        vi.unstubAllGlobals();
      }
    }
  });
});
