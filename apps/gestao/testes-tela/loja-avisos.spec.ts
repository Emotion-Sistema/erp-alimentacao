import { createECDH, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  AVISO_SEM_LIGACAO,
  AVISOS_ACABARAM,
  AVISOS_BLOQUEADOS,
  AVISOS_LIGADOS,
  AVISOS_NAO_PERMITIDOS,
  AVISOS_NO_IPHONE,
  AVISOS_PARADOS,
  ETIQUETA_SEM_LIGACAO,
} from "../../../packages/dominio/src/loja-avisos-comum";
import { BANCO, CODIGO_DO_SIMULADOR, URL_LOJA } from "./playwright.config";
import { abrirLojaParaOTeste, consultar, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * Avisos no celular (E28 parte 3, decisão 0071) na página do link do pedido, no navegador de verdade (Chromium):
 * - abrir a página NUNCA pede permissão; só o toque em "Avisar no celular";
 * - permissão negada pelo navegador: a mensagem certa, nada inscrito;
 * - permitida: o navegador se inscreve com a chave pública DESTE servidor, a loja grava a inscrição, o aparelho guarda a
 *   ligação "inscrição -> link"; o worker (uma volta de verdade, com o servidor de push falso que decifra) manda
 *   "Pedido de X: pagamento confirmado"; entregue ao service worker do navegador (pelo protocolo de depuração do Chromium,
 *   como o servidor de push faria), o aviso aparece na bandeja com o texto e a etiqueta; "Parar os avisos" encerra;
 * - pedido da conta: "Sair deste aparelho" tira a ligação e o aviso da conta da bandeja, e o servidor para os avisos; um
 *   aviso atrasado da conta que chega depois aparece sem nome nem etapa (revisão do PR 363, item 5);
 * - a inscrição do navegador feita com outra chave do servidor (servidor restaurado sem o kit): ao abrir, a página oferece
 *   de novo "Avisar no celular" (revisão do PR 363, item 3);
 * - a inscrição do navegador refeita com OUTRO endereço (ligada a outro pedido), ou terminada no servidor: a página do
 *   pedido não diz "ligado" (pergunta ao servidor; revisão do PR 363, rodada 2, item 7);
 * - iPhone sem o aplicativo na Tela de Início: só a explicação.
 * O servidor de push de verdade (FCM etc.) não existe aqui: a inscrição do navegador é trocada por uma de mentira, com as
 * chaves de um aparelho gerado pelo teste (o resto é o caminho de verdade).
 */
test.describe.configure({ mode: "serial" });

let usados = 0;
const numeroNovo = () => test.info().workerIndex * 4096 + 2048 + ++usados;
const ipNovo = () => {
  const n = numeroNovo();
  return `198.${18 + ((n >> 16) & 1)}.${(n >> 8) & 255}.${n & 255}`;
};
const telefoneNovo = () => {
  const d = String(71_000_000 + numeroNovo());
  return `(32) 9${d.slice(0, 4)}-${d.slice(4)}`;
};
test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": ipNovo() });
  // Nenhuma inscrição de antes fica pendente (a volta do worker só conhece o aparelho deste teste).
  sql(`INSERT INTO loja_aviso_inscricao_fim (inscricao_id, motivo) SELECT i.id, 'cliente' FROM loja_aviso_inscricao i
       WHERE NOT EXISTS (SELECT 1 FROM loja_aviso_inscricao_fim f WHERE f.inscricao_id = i.id)`);
});
const ligarPagamento = (ligado: boolean) =>
  sql(`INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa,
         faixa_minutos, prazo_extra_min, pagamento_online, por)
       SELECT * FROM (
         SELECT unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa, faixa_minutos,
           prazo_extra_min, ${ligado}, por FROM loja_online_config ORDER BY id DESC LIMIT 1) atual
       UNION ALL
       SELECT (SELECT id FROM site_unidade LIMIT 1), true, true, 0, NULL, NULL, 30, 0, ${ligado}, (SELECT id FROM usuario WHERE login = 'gerente')
       WHERE NOT EXISTS (SELECT 1 FROM loja_online_config)`);
test.beforeAll(() => {
  abrirLojaParaOTeste();
  ligarPagamento(true);
});
test.afterAll(() => {
  ligarPagamento(false);
  voltarHorarioDaLoja();
});

const produto = (page: Page, nome: string) => page.locator(".lo-produto", { has: page.getByText(nome, { exact: true }) });
/** Monta o pedido (X-Bacon ao ponto, retirada) e vai até a página do link, esperando o Pix. Devolve o segredo. */
async function pedir(page: Page, nome: string): Promise<string> {
  await page.goto(URL_LOJA + "/cardapio");
  await produto(page, "X-Bacon").getByRole("button", { name: "Adicionar X-Bacon" }).click();
  const janela = page.getByRole("dialog", { name: "X-Bacon" });
  await janela.getByLabel("Ao ponto").check();
  await janela.getByRole("button", { name: /^Adicionar/ }).click();
  await expect(janela).toBeHidden();
  if ((page.viewportSize()?.width ?? 1440) < 1000) await page.getByTestId("barra-do-carrinho").click();
  await page.getByLabel("Retirar na loja").check();
  const campoNome = page.getByLabel("Seu nome");
  if (await campoNome.count()) {
    await campoNome.fill(nome);
    await page.getByLabel("Telefone com DDD").fill(telefoneNovo());
  }
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  await page.getByTestId("botao-pagar").click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Aguardando o pagamento");
  return page.url().split("/").at(-1)!;
}
async function simularPagamento(page: Page) {
  await page.getByTestId("codigo-de-teste").fill(CODIGO_DO_SIMULADOR);
  await page.getByTestId("simular-pagamento").click();
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
}

/** Um aparelho de mentira: o par de chaves e o segredo `auth` que o navegador teria, num endereço do FCM. */
function aparelhoDeMentira() {
  const e = createECDH("prime256v1");
  e.generateKeys();
  const auth = randomBytes(16).toString("base64url");
  return { endpoint: `https://fcm.googleapis.com/fcm/send/tela-${randomBytes(10).toString("base64url")}`, p256dh: e.getPublicKey().toString("base64url"), auth, privada: e.getPrivateKey().toString("base64url") };
}
type Aparelho = ReturnType<typeof aparelhoDeMentira>;

/**
 * Conta as perguntas de permissão e troca a inscrição do navegador pela do aparelho de mentira (o resto é o Chromium: o
 * service worker, o cache, as notificações). `negar`: o navegador diz "não" na pergunta.
 */
async function prepararNavegador(context: BrowserContext, aparelho: Aparelho | null) {
  await context.addInitScript((a) => {
    const w = window as unknown as { __perguntas: number; __chaveUsada: string | null; __inscrito: boolean };
    w.__perguntas = 0;
    w.__chaveUsada = null;
    const original = Notification.requestPermission.bind(Notification);
    Notification.requestPermission = ((...args: Parameters<typeof Notification.requestPermission>) => {
      w.__perguntas++;
      return original(...args);
    }) as typeof Notification.requestPermission;
    if (!a) return;
    const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0)).buffer;
    // A chave com que o navegador se inscreveu: o navegador de verdade guarda (sobrevive à recarga da página).
    const chave = () => {
      const k = localStorage.getItem("__chave_teste");
      return k ? b64(k) : null;
    };
    // O endereço da inscrição (o teste troca, como o navegador faria ao refazer a inscrição).
    const endereco = () => localStorage.getItem("__endpoint_teste") ?? a.endpoint;
    const inscricao = () => ({
      endpoint: endereco(),
      expirationTime: null,
      options: { applicationServerKey: chave(), userVisibleOnly: true },
      getKey: (n: string) => b64(n === "p256dh" ? a.p256dh : a.auth),
      toJSON: () => ({ endpoint: endereco(), expirationTime: null, keys: { p256dh: a.p256dh, auth: a.auth } }),
      unsubscribe: async () => {
        w.__inscrito = false;
        localStorage.removeItem("__inscrito_teste");
        localStorage.removeItem("__chave_teste");
        return true;
      },
    });
    PushManager.prototype.getSubscription = async function () {
      return (w.__inscrito || localStorage.getItem("__inscrito_teste") === "1" ? inscricao() : null) as unknown as PushSubscription;
    };
    PushManager.prototype.subscribe = async function (o?: PushSubscriptionOptionsInit) {
      const k = o?.applicationServerKey as Uint8Array;
      w.__chaveUsada = btoa(String.fromCharCode(...k)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      w.__inscrito = true;
      localStorage.setItem("__inscrito_teste", "1");
      localStorage.setItem("__chave_teste", w.__chaveUsada);
      return inscricao() as unknown as PushSubscription;
    };
  }, aparelho);
}

/** Uma volta do worker dos avisos (de verdade), com o servidor de push falso. O que chegou ao aparelho. */
function voltaDoWorker(aparelho: Aparelho): { recebidos: { conteudo: Record<string, unknown>; vapidOk: boolean }[]; erros: string[] } {
  const saida = execFileSync("pnpm", ["exec", "tsx", "apps/gestao/testes-tela/loja-avisos-dados.ts"], {
    cwd: join(import.meta.dirname, "..", "..", ".."),
    env: { ...process.env, DATABASE_URL: BANCO, AVISO_APARELHO: JSON.stringify({ endpoint: aparelho.endpoint, privada: aparelho.privada, auth: aparelho.auth }) },
    encoding: "utf8",
  });
  return JSON.parse(saida.trim().split("\n").at(-1)!) as ReturnType<typeof voltaDoWorker>;
}
const inscricaoDoBanco = (endpoint: string) =>
  consultar(`SELECT coalesce(f.motivo, 'ativa') || '|' || (i.endpoint IS NULL) FROM loja_aviso_inscricao i LEFT JOIN loja_aviso_inscricao_fim f ON f.inscricao_id = i.id
    WHERE i.endpoint_resumo = sha256(convert_to('loja-aviso:${endpoint}', 'UTF8')) ORDER BY i.id DESC LIMIT 1`);
const ligacoesNoAparelho = (page: Page) =>
  page.evaluate(async () => {
    const c = await caches.open("emotion-avisos-v1");
    const ligacoes = (await c.keys()).filter((k) => new URL(k.url).pathname !== "/__avisos/geracao");
    return Promise.all(ligacoes.map(async (k) => ({ chave: new URL(k.url).pathname, ...((await (await c.match(k))!.json()) as { url: string; daConta: boolean }) })));
  });
/** A geração do aparelho que a página copiou para o cache dos avisos (nula: a conta nunca saiu deste aparelho). */
const geracaoNoCacheDosAvisos = (page: Page) =>
  page.evaluate(async () => {
    const r = await (await caches.open("emotion-avisos-v1")).match("/__avisos/geracao");
    return r ? ((await r.json()) as { g: string }).g : null;
  });
const naBandeja = (page: Page) =>
  page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ titulo: n.title, texto: n.body, etiqueta: n.tag, conta: (n.data as { conta: boolean }).conta })));
type EventoDoPush = { backgroundServiceEvent: { serviceWorkerRegistrationId: string; eventName: string; eventMetadata: { key: string; value: string }[] } };
/**
 * Entrega o aviso ao service worker do navegador, como o servidor de push faria (protocolo de depuração do Chromium), e
 * ESPERA o service worker terminar o evento `push` (o aviso já mostrado) antes de devolver.
 *
 * Por que esperar (falha intermitente do CI de 22/12/2026, PR 384): `deliverPushMessage` responde na hora, antes de o
 * service worker rodar o `push`. Se a página pergunta a bandeja (`getNotifications`) enquanto o `showNotification` do
 * service worker ainda está a caminho, o Chromium confere o banco dos avisos com os avisos "na tela" (o novo ainda não
 * está) e APAGA o aviso novo do banco: ele nunca mais aparece em `getNotifications`, embora o `showNotification` tenha
 * dado certo (reproduzido à parte: perguntar durante o mostrar perde ~1 em 4 avisos; perguntar depois, nenhum). O fim do
 * evento vem do próprio Chromium, pelo registro dos serviços em segundo plano (BackgroundService, "Push event completed");
 * o evento só termina quando o `waitUntil` do `push` (que espera o `showNotification`) termina.
 */
async function entregarAoServiceWorker(page: Page, conteudo: unknown) {
  const cdp = await page.context().newCDPSession(page);
  const registro = new Promise<string>((ok) =>
    cdp.on("ServiceWorker.workerRegistrationUpdated", (e: { registrations: { registrationId: string; scopeURL: string; isDeleted: boolean }[] }) => {
      const r = e.registrations.find((x) => x.scopeURL.startsWith(URL_LOJA) && !x.isDeleted);
      if (r) ok(r.registrationId);
    }),
  );
  await cdp.send("ServiceWorker.enable");
  const registrationId = await registro;
  const dados = JSON.stringify(conteudo);
  // O registro do push deste perfil começa limpo (uma entrega anterior não conta como o fim desta).
  await cdp.send("BackgroundService.setRecording", { shouldRecord: true, service: "pushMessaging" });
  await cdp.send("BackgroundService.clearEvents", { service: "pushMessaging" });
  let despachado = false;
  const terminou = new Promise<string>((ok) =>
    cdp.on("BackgroundService.backgroundServiceEventReceived", ({ backgroundServiceEvent: e }: EventoDoPush) => {
      if (e.serviceWorkerRegistrationId !== registrationId) return;
      const valor = (k: string) => e.eventMetadata.find((m) => m.key === k)?.value;
      if (e.eventName === "Push event dispatched" && valor("Payload") === dados) despachado = true;
      else if (e.eventName === "Push event completed" && despachado) ok(valor("Status") ?? "");
    }),
  );
  await cdp.send("BackgroundService.startObserving", { service: "pushMessaging" });
  await cdp.send("ServiceWorker.deliverPushMessage", { origin: URL_LOJA, registrationId, data: dados });
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const situacao = await Promise.race([
    terminou,
    new Promise<string>((ok) => (relogio = setTimeout(() => ok("o service worker não terminou o aviso em 10 s"), 10_000))),
  ]).finally(() => clearTimeout(relogio));
  await cdp.send("BackgroundService.stopObserving", { service: "pushMessaging" });
  await cdp.detach();
  expect(situacao, "o evento push do service worker terminou sem erro").toBe("Success");
}

test("abrir a página não pede permissão; o navegador nega: a mensagem certa e nada inscrito", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepararNavegador(context, aparelhoDeMentira());
  const segredo = await pedir(page, "Olga Negada");
  const cartao = page.getByTestId("avisos-no-celular");
  await expect(cartao).toBeVisible();
  await expect(page.getByTestId("avisar-no-celular")).toBeEnabled();
  // A página leu de novo várias vezes (o Pix pergunta a cada 3 s) e recarregou: nenhuma pergunta de permissão.
  await page.reload();
  await expect(cartao).toBeVisible();
  await page.waitForTimeout(3500);
  expect(await page.evaluate(() => (window as unknown as { __perguntas: number }).__perguntas)).toBe(0);
  expect(await page.evaluate(() => Notification.permission)).not.toBe("granted");
  // O toque: o navegador (sem permissão dada neste perfil) nega.
  await page.getByTestId("avisar-no-celular").click();
  await expect(page.getByTestId("avisos-mensagem")).toHaveText(new RegExp(`^(${AVISOS_BLOQUEADOS.replace(/[.()]/g, "\\$&")}|${AVISOS_NAO_PERMITIDOS.replace(/[.()]/g, "\\$&")})$`));
  await expect(page.getByTestId("avisar-no-celular")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __chaveUsada: string | null }).__chaveUsada)).toBeNull();
  expect(Number(consultar(`SELECT count(*) FROM loja_aviso_inscricao i JOIN loja_pedido_link l ON l.loja_pedido_id = i.loja_pedido_id
    WHERE l.resumo = sha256(convert_to('loja-acompanhar:${segredo}', 'UTF8'))`))).toBe(0);
});

test("permitido: inscreve com a chave deste servidor; o worker manda o aviso cifrado; o service worker mostra na bandeja; parar encerra", async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await context.grantPermissions(["notifications"], { origin: URL_LOJA });
  const aparelho = aparelhoDeMentira();
  await prepararNavegador(context, aparelho);
  const segredo = await pedir(page, "Paula Avisada Sobrenome");
  await page.getByTestId("avisar-no-celular").click();
  await expect(page.getByTestId("avisos-ligados")).toBeVisible();
  await expect(page.getByTestId("avisos-mensagem")).toHaveText(AVISOS_LIGADOS);
  // A permissão já estava dada (o navegador não perguntou de novo) e a chave usada é a pública deste servidor.
  expect(await page.evaluate(() => (window as unknown as { __chaveUsada: string | null }).__chaveUsada)).toBe(process.env.ERP_WEB_PUSH_CHAVE_PUBLICA);
  expect(inscricaoDoBanco(aparelho.endpoint)).toBe("ativa|false");
  // O aparelho guarda a ligação com o link (para o toque no aviso abrir o pedido); pedido de convidado.
  const ligacoes = await ligacoesNoAparelho(page);
  expect(ligacoes).toEqual([{ chave: expect.stringMatching(/^\/__avisos\/[0-9a-f-]{36}$/), url: `/pedido/${segredo}`, daConta: false, g: null, em: expect.any(String) }]);
  // Recarregou: continua "ligado" (a página acha a ligação).
  await page.reload();
  await expect(page.getByTestId("avisos-ligados")).toBeVisible();

  // Antes de pagar, o worker não manda nada; pago, manda "pagamento confirmado", cifrado e assinado com a chave do servidor.
  expect(voltaDoWorker(aparelho).recebidos).toEqual([]);
  await simularPagamento(page);
  const r = voltaDoWorker(aparelho);
  expect(r.erros).toEqual([]);
  expect(r.recebidos).toHaveLength(1);
  expect(r.recebidos[0]!.vapidOk).toBe(true);
  const conteudo = r.recebidos[0]!.conteudo;
  expect(conteudo).toMatchObject({ titulo: "E-MOTION", texto: "Pedido de Paula: pagamento confirmado", etapa: "pago", conta: false, ref: ligacoes[0]!.chave.split("/").at(-1) });
  // Outra volta: nada repetido.
  expect(voltaDoWorker(aparelho).recebidos).toEqual([]);

  // O que o servidor de push entregaria ao navegador: o service worker mostra na bandeja.
  await entregarAoServiceWorker(page, conteudo);
  await expect.poll(() => naBandeja(page)).toEqual([{ titulo: "E-MOTION", texto: "Pedido de Paula: pagamento confirmado", etiqueta: `${conteudo.ref}:pago`, conta: false }]);

  // Parar: só este aparelho e este pedido.
  await page.getByTestId("parar-avisos").click();
  await expect(page.getByTestId("avisos-mensagem")).toHaveText(AVISOS_PARADOS);
  await expect(page.getByTestId("avisar-no-celular")).toBeVisible();
  expect(inscricaoDoBanco(aparelho.endpoint)).toMatch(/^cliente\|/);
  expect(await ligacoesNoAparelho(page)).toEqual([]);
});

test("pedido da conta: 'Sair deste aparelho' tira a ligação e o aviso da conta da bandeja; o servidor para os avisos", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await context.grantPermissions(["notifications"], { origin: URL_LOJA });
  const aparelho = aparelhoDeMentira();
  await prepararNavegador(context, aparelho);
  // Entra numa conta nova (o código de entrada vem pelo simulador da homologação, na tela).
  const email = `tela.avisos.${Date.now()}@exemplo.com`;
  await page.goto(URL_LOJA + "/entrar");
  await page.getByLabel("E-mail").fill(email);
  await page.getByRole("button", { name: "Receber o código" }).click();
  const codigo = (await page.getByTestId("codigo-de-teste").locator("strong").textContent())!.trim();
  await page.getByLabel("Código").fill(codigo);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.getByRole("textbox", { name: "Nome", exact: true }).fill("Quitéria Conta");
  await page.getByLabel("Telefone com DDD").fill(telefoneNovo());
  await page.getByRole("checkbox", { name: /Autorizo a E-MOTION/ }).check();
  await page.getByRole("button", { name: "Criar a conta" }).click();
  await expect(page.getByTestId("conta-dados")).toBeVisible();
  await pedir(page, "Quitéria Conta");
  await page.getByTestId("avisar-no-celular").click();
  await expect(page.getByTestId("avisos-ligados")).toBeVisible();
  expect((await ligacoesNoAparelho(page)).map((l) => l.daConta)).toEqual([true]);
  await simularPagamento(page);
  const { recebidos } = voltaDoWorker(aparelho);
  expect(recebidos.map((x) => [x.conteudo.texto, x.conteudo.conta])).toEqual([["Pedido de Quitéria: pagamento confirmado", true]]);
  await entregarAoServiceWorker(page, recebidos[0]!.conteudo);
  await expect.poll(async () => (await naBandeja(page)).length).toBe(1);

  await page.goto(URL_LOJA + "/entrar");
  await page.getByRole("button", { name: "Sair deste aparelho" }).click();
  await expect(page.getByRole("button", { name: "Receber o código" })).toBeVisible();
  await expect.poll(() => ligacoesNoAparelho(page)).toEqual([]);
  await expect.poll(() => naBandeja(page)).toEqual([]);
  expect(inscricaoDoBanco(aparelho.endpoint)).toMatch(/^saiu_da_conta\|/);
  // A geração nova foi copiada para o service worker.
  await expect.poll(() => geracaoNoCacheDosAvisos(page)).toBe(await page.evaluate(() => localStorage.getItem("emotion-loja-geracao-v1")));

  // Um aviso atrasado no servidor de push (saiu antes do "Sair") chega agora: sem o nome nem a etapa (revisão do PR 363,
  // item 5). O Chrome exige mostrar algo; o toque abre "Meu pedido".
  await entregarAoServiceWorker(page, recebidos[0]!.conteudo);
  await expect.poll(() => naBandeja(page)).toEqual([{ titulo: "E-MOTION", texto: AVISO_SEM_LIGACAO, etiqueta: ETIQUETA_SEM_LIGACAO, conta: false }]);
});

test("a inscrição do navegador é de outra chave do servidor (servidor restaurado sem o kit): ao abrir, a página oferece de novo 'Avisar no celular'", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await context.grantPermissions(["notifications"], { origin: URL_LOJA });
  const aparelho = aparelhoDeMentira();
  await prepararNavegador(context, aparelho);
  const segredo = await pedir(page, "Sara Chave Trocada");
  await page.getByTestId("avisar-no-celular").click();
  await expect(page.getByTestId("avisos-ligados")).toBeVisible();
  // Recarregou com a mesma chave: continua ligado.
  await page.reload();
  await expect(page.getByTestId("avisos-ligados")).toBeVisible();
  // A inscrição do navegador foi feita com a chave ANTIGA do servidor (o servidor agora tem outro par).
  const antiga = createECDH("prime256v1");
  antiga.generateKeys();
  await page.evaluate((k) => localStorage.setItem("__chave_teste", k), antiga.getPublicKey().toString("base64url"));
  await page.reload();
  await expect(page.getByTestId("avisar-no-celular")).toBeVisible();
  await expect(page.getByTestId("avisos-mensagem")).toHaveText(AVISOS_ACABARAM);
  expect(await ligacoesNoAparelho(page)).toEqual([]);
  // Ligar de novo: refaz a inscrição do navegador com a chave de agora e liga.
  await page.getByTestId("avisar-no-celular").click();
  await expect(page.getByTestId("avisos-ligados")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __chaveUsada: string | null }).__chaveUsada)).toBe(process.env.ERP_WEB_PUSH_CHAVE_PUBLICA);
  expect((await ligacoesNoAparelho(page)).map((l) => l.url)).toEqual([`/pedido/${segredo}`]);
  // O navegador sem inscrição nenhuma (desfeita por fora): o mesmo.
  await page.evaluate(() => localStorage.removeItem("__inscrito_teste"));
  await page.reload();
  await expect(page.getByTestId("avisar-no-celular")).toBeVisible();
  await expect(page.getByTestId("avisos-mensagem")).toHaveText(AVISOS_ACABARAM);
});

test("a inscrição do navegador foi refeita com outro endereço (outro pedido) ou terminou no servidor: a página do pedido não diz 'ligado'", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await context.grantPermissions(["notifications"], { origin: URL_LOJA });
  const aparelho = aparelhoDeMentira();
  await prepararNavegador(context, aparelho);
  const segredoA = await pedir(page, "Tânia Pedido A");
  await page.getByTestId("avisar-no-celular").click();
  await expect(page.getByTestId("avisos-ligados")).toBeVisible();
  // Outro pedido no mesmo navegador; a inscrição do navegador é refeita (mesma chave, OUTRO endereço) e ligada a ele.
  const outroEndereco = `https://fcm.googleapis.com/fcm/send/tela-refeita-${randomBytes(8).toString("base64url")}`;
  await page.evaluate((e) => localStorage.setItem("__endpoint_teste", e), outroEndereco);
  const segredoB = await pedir(page, "Tânia Pedido B");
  await page.getByTestId("avisar-no-celular").click();
  await expect(page.getByTestId("avisos-ligados")).toBeVisible();
  expect(inscricaoDoBanco(outroEndereco)).toBe("ativa|false");
  // De volta ao pedido A: a ligação guardada e a chave batem, mas a inscrição de agora do navegador não é a do pedido A.
  await page.goto(`${URL_LOJA}/pedido/${segredoA}`);
  await expect(page.getByTestId("avisar-no-celular")).toBeVisible();
  await expect(page.getByTestId("avisos-mensagem")).toHaveText(AVISOS_ACABARAM);
  expect((await ligacoesNoAparelho(page)).map((l) => l.url)).toEqual([`/pedido/${segredoB}`]);
  // O pedido B continua ligado (a inscrição de agora é a dele).
  await page.goto(`${URL_LOJA}/pedido/${segredoB}`);
  await expect(page.getByTestId("avisos-ligados")).toBeVisible();
  // A inscrição do pedido B terminou no servidor (o servidor de push recusou a chave duas vezes): ao abrir, não diz "ligado".
  sql(`INSERT INTO loja_aviso_inscricao_fim (inscricao_id, motivo) SELECT i.id, 'chave_recusada' FROM loja_aviso_inscricao i
       WHERE i.endpoint_resumo = sha256(convert_to('loja-aviso:${outroEndereco}', 'UTF8')) ON CONFLICT DO NOTHING`);
  await page.reload();
  await expect(page.getByTestId("avisar-no-celular")).toBeVisible();
  await expect(page.getByTestId("avisos-mensagem")).toHaveText(AVISOS_ACABARAM);
  // Ligar de novo: uma inscrição nova no servidor, e "ligado".
  await page.getByTestId("avisar-no-celular").click();
  await expect(page.getByTestId("avisos-ligados")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("avisos-ligados")).toBeVisible();
});

test("iPhone sem o aplicativo na Tela de Início (o Safari não dá avisos ao site): só a explicação, sem botão", async ({ browser }) => {
  const context = await browser.newContext({
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    viewport: { width: 390, height: 844 },
    locale: "pt-BR",
    extraHTTPHeaders: { "x-forwarded-for": ipNovo() },
  });
  await context.addInitScript(() => {
    delete (window as unknown as { PushManager?: unknown }).PushManager;
  });
  const page = await context.newPage();
  try {
    await pedir(page, "Rita iPhone");
    await expect(page.getByTestId("avisos-iphone")).toHaveText(AVISOS_NO_IPHONE);
    await expect(page.getByTestId("avisar-no-celular")).toHaveCount(0);
  } finally {
    await context.close();
  }
});
