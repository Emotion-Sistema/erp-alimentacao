/**
 * O service worker do aplicativo instalável (E26 parte 2, decisão 0053; E28 parte 2, decisão 0070; RC-08 "sem conexão:
 * mostra o cardápio em cache e avisa que não dá para pedir"), servido em /sw.js com a VERSÃO DA MONTAGEM no nome do cache:
 * cada montagem nova cria um cache novo e, ao ativar, apaga todos os anteriores (nada de arquivo velho servido depois de
 * publicar).
 *
 * Só GUARDA o que é público e igual para todos: a página do cardápio, a página "Sem internet", os arquivos delas
 * (/_next/static e as imagens da marca, /marca) e a resposta do cardápio. Nunca a conta, a revisão do pedido, o "pagar", o link do pedido nem nada com
 * cookie: essas vão sempre à rede (e nem passam por aqui: só GET da própria origem nos caminhos da lista).
 *
 * E28 parte 2 (decisão 0070):
 * - **Abertura rápida:** a página do cardápio e o cardápio ainda vêm primeiro da rede, mas, se a rede não responder em
 *   alguns segundos (sinal fraco), o guardado aparece na hora (a resposta da rede, quando chegar, atualiza o guardado).
 * - **"Pode estar desatualizado":** o cardápio que veio do aparelho (sem rede, ou rede lenta) vai MARCADO com um cabeçalho;
 *   a loja mostra o aviso e não deixa pagar até o cardápio voltar da rede.
 * - **Outras páginas sem internet:** "Meu pedido", "Sua conta", o link do pedido... não são guardados (têm dado pessoal); sem
 *   rede, aparece a página "Sem internet", com o caminho para o cardápio guardado.
 */

/** Caminhos que o service worker guarda (o teste confere que nada mais entra no cache). */
export const PAGINAS_GUARDADAS = ["/cardapio", "/sem-internet"] as const;
export const CARDAPIO_GUARDADO = "/api/loja/cardapio";
/** A página que aparece no lugar das outras quando não há rede. */
export const PAGINA_SEM_INTERNET = "/sem-internet";
/** Quanto a página do cardápio e o cardápio esperam pela rede antes de mostrar o guardado (hipótese H4 da decisão 0070). */
export const ESPERA_DA_REDE_MS = 3500;
/** O cabeçalho que marca o cardápio que veio do aparelho (não da rede agora). */
export const CABECALHO_DO_APARELHO = "x-loja-do-aparelho";

/** A versão desta montagem (carimbada pelo next.config.ts). */
export const versaoDoApp = () => process.env.ERP_VERSAO_DO_APP_DA_LOJA || "desenvolvimento";

export function scriptDoServiceWorker(versao: string): string {
  const prefixo = "emotion-loja-";
  const nome = `${prefixo}${versao.replace(/[^A-Za-z0-9._-]/g, "")}`;
  return `/* Aplicativo instalável da loja online (decisões 0053 e 0070). Gerado em /sw.js: não edite à mão. */
const VERSAO = ${JSON.stringify(nome)};
const PREFIXO = ${JSON.stringify(prefixo)};
const PAGINAS = ${JSON.stringify(PAGINAS_GUARDADAS)};
const CARDAPIO = ${JSON.stringify(CARDAPIO_GUARDADO)};
const SEM_INTERNET = ${JSON.stringify(PAGINA_SEM_INTERNET)};
const ESPERA = ${ESPERA_DA_REDE_MS};
const DO_APARELHO = ${JSON.stringify(CABECALHO_DO_APARELHO)};

async function guardarOEssencial() {
  const cache = await caches.open(VERSAO);
  for (const caminho of PAGINAS) {
    const r = await fetch(caminho, { cache: "no-store", credentials: "omit" });
    if (!r.ok) continue;
    const html = await r.clone().text();
    await cache.put(caminho, r);
    const arquivos = [...new Set(html.match(/\\/(_next\\/static|marca)\\/[^"'\\\\\\s)?]+/g) || [])];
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

/** A resposta guardada, com a marca "veio do aparelho" (só o cardápio: a loja avisa e não deixa pagar). */
async function doAparelho(cache, chave, marcar) {
  const g = await cache.match(chave);
  if (!g || !marcar) return g;
  const cabecalhos = new Headers(g.headers);
  cabecalhos.set(DO_APARELHO, "1");
  return new Response(g.body, { status: g.status, statusText: g.statusText, headers: cabecalhos });
}

/**
 * Primeiro a rede. Sem rede: o guardado. Rede lenta (passou de ESPERA): o guardado na hora, e a resposta da rede, quando
 * chegar, só atualiza o guardado.
 */
async function primeiroARede(e, chave, marcar) {
  const cache = await caches.open(VERSAO);
  const rede = fetch(e.request).then(async (r) => {
    if (r.ok) await cache.put(chave, r.clone());
    return r;
  });
  e.waitUntil(rede.then(() => undefined, () => undefined));
  let relogio;
  const demorou = new Promise((ok) => { relogio = setTimeout(ok, ESPERA); }).then(async () => (await doAparelho(cache, chave, marcar)) || rede);
  try {
    return await Promise.race([rede, demorou]);
  } catch (erro) {
    const guardada = await doAparelho(cache, chave, marcar);
    if (guardada) return guardada;
    throw erro;
  } finally {
    clearTimeout(relogio);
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

/** As outras páginas vão sempre à rede (nada delas é guardado); sem rede, a página "Sem internet". */
async function paginaOuSemInternet(req) {
  try {
    return await fetch(req);
  } catch (erro) {
    const reserva = await (await caches.open(VERSAO)).match(SEM_INTERNET);
    if (reserva) return reserva;
    throw erro;
  }
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === "navigate" && PAGINAS.includes(url.pathname)) e.respondWith(primeiroARede(e, url.pathname, false));
  else if (req.mode === "navigate") e.respondWith(paginaOuSemInternet(req));
  else if (url.pathname === CARDAPIO) e.respondWith(primeiroARede(e, CARDAPIO, true));
  else if (url.pathname.startsWith("/_next/static/")) e.respondWith(primeiroOGuardado(req));
  // As imagens da marca (o logo da casca): da rede, com o guardado sem rede.
  else if (url.pathname.startsWith("/marca/")) e.respondWith(primeiroARede(e, url.pathname, false));
});
`;
}
