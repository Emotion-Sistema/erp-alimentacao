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
 *
 * E28 parte 3 (decisão 0071), avisos no celular (Web Push):
 * - **Chegou um aviso** (`push`): mostra o título e o texto que vieram cifrados para este aparelho (só o primeiro nome e a
 *   etapa). A etiqueta é da inscrição e da etapa: o mesmo aviso repetido substitui o anterior sem tocar de novo; uma etapa
 *   nova toca e tira da bandeja a etapa anterior do mesmo pedido.
 * - **Aviso de pedido da CONTA depois do "Sair"** (revisão do PR 363, item 5): antes de mostrar, confere se este aparelho
 *   ainda tem a ligação da conta para aquela inscrição, na geração de agora (a página apaga a ligação e grava a geração
 *   nova no cache dos avisos a cada saída da conta). Se não tem, NÃO mostra o nome nem a etapa: mostra só "Você tem uma
 *   atualização de pedido" (o Chrome exige mostrar algo a cada aviso que chega; sem isso, ele mesmo mostra um aviso
 *   genérico dele e pode cortar os avisos do site). O aviso de pedido de convidado não muda (o link dele fica no aparelho).
 * - **Tocou no aviso** (`notificationclick`): abre o link do pedido, que só ESTE aparelho sabe (a página guardou a ligação
 *   "inscrição -> link" no cache dos avisos, quando o cliente ligou os avisos). Sem a ligação (apagada ao sair da conta):
 *   "Meu pedido". Se a página já está aberta, só a traz para a frente. Só abre caminho da própria loja (`/pedido/<segredo>`).
 */
import { BOTAO_PARAR_OFERTAS, CAMINHO_DO_DESCADASTRO, OFERTAS_PARADAS, OFERTAS_PARAR_NAO_DEU, TITULO_DAS_OFERTAS } from "@erp/dominio/clube-campanhas";
import { ABRIR_SEM_LIGACAO, AVISO_SEM_LIGACAO, CACHE_DOS_AVISOS, CAMINHO_DA_GERACAO, caminhoDoAviso, ETIQUETA_SEM_LIGACAO, TITULO_DO_AVISO } from "@erp/dominio/loja-avisos";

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

// ---------------------------------------------------------------- avisos no celular (decisão 0071)

const AVISOS = ${JSON.stringify(CACHE_DOS_AVISOS)};
const CAMINHO_DO_AVISO = ${JSON.stringify(caminhoDoAviso(""))};
const SEM_LIGACAO = ${JSON.stringify(ABRIR_SEM_LIGACAO)};
const GERACAO = ${JSON.stringify(CAMINHO_DA_GERACAO)};
const TITULO = ${JSON.stringify(TITULO_DO_AVISO)};
const GENERICO = ${JSON.stringify(AVISO_SEM_LIGACAO)};
const ETIQUETA_GENERICA = ${JSON.stringify(ETIQUETA_SEM_LIGACAO)};
const REF = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const texto = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

/** A ligação "inscrição -> link" guardada pela página neste aparelho (nula: não há, ou fora do formato). */
async function ligacaoGuardada(ref) {
  if (typeof ref !== "string" || !REF.test(ref)) return null;
  const r = await (await caches.open(AVISOS)).match(CAMINHO_DO_AVISO + ref);
  if (!r) return null;
  const j = await r.json().catch(() => null);
  // O link do pedido online (0071) ou o do Acompanhe sem conta (o aviso da senha, plano da senha PR 10): só caminho da loja.
  return j && typeof j.url === "string" && /^\\/(pedido|acompanhe)\\/[A-Za-z0-9_-]{43}$/.test(j.url) ? j : null;
}

/**
 * Aviso de pedido da conta: só com a ligação DA CONTA para esta inscrição, gravada na geração de agora (sem a marca da
 * geração, que a página grava a cada saída da conta, vale a ligação). Na dúvida (erro ao ler), não.
 */
async function contaAindaNoAparelho(ref) {
  const l = await ligacaoGuardada(ref);
  if (!l || l.daConta !== true) return false;
  const marca = await (await caches.open(AVISOS)).match(GERACAO);
  if (!marca) return true;
  const g = await marca.json().catch(() => null);
  return !!g && typeof g.g === "string" && g.g === l.g;
}

self.addEventListener("push", (e) => {
  let d = null;
  try {
    d = e.data ? e.data.json() : null;
  } catch (erro) {
    d = null;
  }
  if (d && d.tipo === "clube") {
    e.waitUntil(mostrarOferta(d));
    return;
  }
  const ref = d && REF.test(d.ref) ? d.ref : null;
  const corpo = texto(d && d.texto, 120) || "Tem novidade no seu pedido.";
  const etiqueta = ref ? texto(d.etiqueta, 80) || ref : "pedido";
  e.waitUntil((async () => {
    // Pedido da conta que saiu deste aparelho (aviso atrasado no servidor de push): nada do nome nem da etapa.
    if (d && d.conta && !(await contaAindaNoAparelho(ref).catch(() => false))) {
      await self.registration.showNotification(TITULO, {
        body: GENERICO,
        tag: ETIQUETA_GENERICA,
        icon: "/marca/icone-192.png",
        badge: "/marca/icone-192.png",
        lang: "pt-BR",
        data: { ref: null, conta: false },
      });
      return;
    }
    // A etapa anterior do mesmo pedido sai da bandeja (fica só a de agora).
    if (ref) {
      const antigos = await self.registration.getNotifications();
      for (const n of antigos) if (n.data && n.data.ref === ref && n.tag !== etiqueta) n.close();
    }
    await self.registration.showNotification(texto(d && d.titulo, 40) || TITULO, {
      body: corpo,
      tag: etiqueta,
      icon: "/marca/icone-192.png",
      badge: "/marca/icone-192.png",
      lang: "pt-BR",
      data: { ref, conta: !!(d && d.conta) },
    });
  })());
});

/** O link do pedido desta inscrição, guardado pela página neste aparelho (nulo: não há). Só caminho da própria loja. */
async function linkDoAviso(ref) {
  const l = await ligacaoGuardada(ref);
  return l ? l.url : null;
}

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const dados = e.notification.data || {};
  if (dados.clube) {
    e.waitUntil((async () => {
      const codigo = typeof dados.parar === "string" && CODIGO.test(dados.parar) ? dados.parar : null;
      if (e.action === "parar") return codigo ? pararOfertas(codigo) : undefined;
      // O aparelho que não mostra botões (o iPhone): o toque abre a página com o botão de descadastro (o código no fragmento).
      if (codigo && !mostraBotoes()) return self.clients.openWindow(DESCADASTRO + "#" + codigo);
      const abertas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of abertas) if ("focus" in c) return c.focus();
      return self.clients.openWindow("/cardapio");
    })());
    return;
  }
  e.waitUntil((async () => {
    const destino = (await linkDoAviso(e.notification.data && e.notification.data.ref).catch(() => null)) || SEM_LIGACAO;
    const abertas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of abertas) {
      if (new URL(c.url).pathname === destino && "focus" in c) return c.focus();
    }
    return self.clients.openWindow(destino);
  })());
});

// ---------------------------------------------------------------- ofertas do Clube (decisão 0072, parte 6b)

// As ofertas do Clube (decisão 0072, parte 6b): o título e o texto da campanha, com o botão "Não quero mais ofertas"
// (descadastro em um toque, H134). Tocar no aviso abre o cardápio; tocar no botão desliga as ofertas da conta. No aparelho
// sem botões (o iPhone), tocar no aviso abre a página do descadastro (revisão do PR 412, M2).
const TITULO_CLUBE = ${JSON.stringify(TITULO_DAS_OFERTAS)};
const BOTAO_PARAR = ${JSON.stringify(BOTAO_PARAR_OFERTAS)};
const PARADAS = ${JSON.stringify(OFERTAS_PARADAS)};
const NAO_DEU = ${JSON.stringify(OFERTAS_PARAR_NAO_DEU)};
const DESCADASTRO = ${JSON.stringify(CAMINHO_DO_DESCADASTRO)};
const CODIGO = /^[0-9a-f]{64}$/;
/** Se este aparelho mostra os botões da notificação (o Safari do iPhone não mostra: sem maxActions). */
function mostraBotoes() {
  const N = self.Notification;
  return !!N && typeof N.maxActions === "number" && N.maxActions > 0;
}
function mostrarOferta(d) {
  const parar = typeof d.parar === "string" && CODIGO.test(d.parar) ? d.parar : null;
  return self.registration.showNotification(texto(d.titulo, 50) || TITULO_CLUBE, {
    body: texto(d.texto, 180),
    tag: texto(d.etiqueta, 80) || "clube",
    icon: "/marca/icone-192.png",
    badge: "/marca/icone-192.png",
    lang: "pt-BR",
    actions: parar ? [{ action: "parar", title: BOTAO_PARAR }] : [],
    data: { clube: true, parar },
  });
}
// O resultado sempre aparece (nunca falha em silêncio): pronto, ou "não deu: desligue na sua conta".
async function pararOfertas(codigo) {
  let ok = false;
  try {
    const r = await fetch("/api/loja/ofertas/parar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ codigo }), credentials: "omit" });
    ok = r.ok;
  } catch {
    ok = false;
  }
  await self.registration.showNotification(TITULO_CLUBE, { body: ok ? PARADAS : NAO_DEU, tag: "clube:parou", icon: "/marca/icone-192.png", lang: "pt-BR", data: { clube: true, parar: null } });
}
`;
}
