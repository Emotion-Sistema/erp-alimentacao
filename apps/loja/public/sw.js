/* global self, caches, fetch, URL */
/*
 * Aplicativo instalável da loja online (E26 parte 2, decisão 0053; RC-08 "sem conexão: mostra o cardápio em cache e
 * avisa que não dá para pedir"). Só GUARDA o que é público e igual para todos: a página do cardápio, os arquivos dela e
 * a resposta do cardápio. Nunca a conta, a revisão do pedido nem nada com cookie: essas vão sempre à rede.
 *
 * - Página do cardápio e resposta do cardápio: primeiro a rede (sempre o mais novo); sem rede, a última guardada.
 * - Arquivos /_next/static (nome muda a cada versão): guardados na primeira vez.
 */
const VERSAO = "emotion-loja-v1";
const PAGINAS = ["/cardapio"];
const CARDAPIO = "/api/loja/cardapio";

async function guardarOEssencial() {
  const cache = await caches.open(VERSAO);
  for (const caminho of PAGINAS) {
    const r = await fetch(caminho, { cache: "no-store", credentials: "omit" });
    if (!r.ok) continue;
    const html = await r.clone().text();
    await cache.put(caminho, r);
    // Os arquivos que a página usa (scripts e estilos com o nome da versão).
    const arquivos = [...new Set(html.match(/\/_next\/static\/[^"'\s)]+/g) || [])];
    await Promise.all(arquivos.map((a) => cache.add(a).catch(() => undefined)));
  }
  const c = await fetch(CARDAPIO, { cache: "no-store", credentials: "omit" }).catch(() => null);
  if (c && c.ok) await cache.put(CARDAPIO, c);
}

self.addEventListener("install", (e) => {
  e.waitUntil(guardarOEssencial().catch(() => undefined).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((nomes) => Promise.all(nomes.filter((n) => n !== VERSAO).map((n) => caches.delete(n))))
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
