/**
 * O service worker do aplicativo instalável (E26 parte 2, decisão 0053; RC-08 "sem conexão: mostra o cardápio em cache e
 * avisa que não dá para pedir"), servido em /sw.js com a VERSÃO DA MONTAGEM no nome do cache: cada montagem nova cria um
 * cache novo e, ao ativar, apaga todos os anteriores (nada de arquivo velho servido depois de publicar).
 *
 * Só GUARDA o que é público e igual para todos: a página do cardápio, os arquivos dela (/_next/static) e a resposta do
 * cardápio. Nunca a conta, a revisão do pedido, o "pagar" nem nada com cookie: essas vão sempre à rede (e nem passam por
 * aqui: só GET da própria origem nos caminhos da lista).
 */

/** Caminhos que o service worker guarda (o teste confere que nada mais entra no cache). */
export const PAGINAS_GUARDADAS = ["/cardapio"] as const;
export const CARDAPIO_GUARDADO = "/api/loja/cardapio";

/** A versão desta montagem (carimbada pelo next.config.ts). */
export const versaoDoApp = () => process.env.ERP_VERSAO_DO_APP_DA_LOJA || "desenvolvimento";

export function scriptDoServiceWorker(versao: string): string {
  const prefixo = "emotion-loja-";
  const nome = `${prefixo}${versao.replace(/[^A-Za-z0-9._-]/g, "")}`;
  return `/* Aplicativo instalável da loja online (decisão 0053). Gerado em /sw.js: não edite à mão. */
const VERSAO = ${JSON.stringify(nome)};
const PREFIXO = ${JSON.stringify(prefixo)};
const PAGINAS = ${JSON.stringify(PAGINAS_GUARDADAS)};
const CARDAPIO = ${JSON.stringify(CARDAPIO_GUARDADO)};

async function guardarOEssencial() {
  const cache = await caches.open(VERSAO);
  for (const caminho of PAGINAS) {
    const r = await fetch(caminho, { cache: "no-store", credentials: "omit" });
    if (!r.ok) continue;
    const html = await r.clone().text();
    await cache.put(caminho, r);
    const arquivos = [...new Set(html.match(/\\/_next\\/static\\/[^"'\\s)]+/g) || [])];
    await Promise.all(arquivos.map((a) => cache.add(a).catch(() => undefined)));
  }
  const c = await fetch(CARDAPIO, { cache: "no-store", credentials: "omit" }).catch(() => null);
  if (c && c.ok) await cache.put(CARDAPIO, c);
}

self.addEventListener("install", (e) => {
  e.waitUntil(guardarOEssencial().catch(() => undefined).then(() => self.skipWaiting()));
});

// Ao ativar: apaga os caches das montagens anteriores e assume as páginas abertas.
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((nomes) => Promise.all(nomes.filter((n) => n.startsWith(PREFIXO) && n !== VERSAO).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

async function primeiroARede(req, chave) {
  const cache = await caches.open(VERSAO);
  try {
    const r = await fetch(req);
    if (r.ok) await cache.put(chave, r.clone());
    return r;
  } catch (erro) {
    const guardada = await cache.match(chave);
    if (guardada) return guardada;
    throw erro;
  }
}

async function primeiroOGuardado(req) {
  const cache = await caches.open(VERSAO);
  const guardada = await cache.match(req);
  if (guardada) return guardada;
  const r = await fetch(req);
  if (r.ok) await cache.put(req, r.clone());
  return r;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === "navigate" && PAGINAS.includes(url.pathname)) e.respondWith(primeiroARede(req, url.pathname));
  else if (url.pathname === CARDAPIO) e.respondWith(primeiroARede(req, CARDAPIO));
  else if (url.pathname.startsWith("/_next/static/")) e.respondWith(primeiroOGuardado(req));
});
`;
}
