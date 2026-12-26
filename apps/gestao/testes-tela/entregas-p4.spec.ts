import { createECDH, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";
import { BANCO, CODIGO_DO_SIMULADOR, URL_GESTAO, URL_LOJA } from "./playwright.config";

/**
 * Entregas, parte 4 (E29, decisão 0073; RC-14, RC-18; ideia nº 23), pela tela e pelo caminho de verdade: o caixa vê a ordem
 * sugerida das paradas (o bairro mais perto primeiro) e usa; o motoboy vê a previsão de cada parada e da volta, avisa um
 * "Problema na entrega" (o caixa recebe um aviso só) e vê o "Meu dia"; o caixa vê a volta estimada; a retirada do iFood
 * registrada e anulada; o motoboy liga "Avisar neste celular" e a saída nova chega como aviso na bandeja (o worker de
 * verdade, com o servidor de push falso; o Chromium inteiro).
 */
test.describe.configure({ mode: "serial" });

let usados = 0;
const numeroNovo = () => test.info().workerIndex * 64 + ++usados;
const ipNovo = () => `198.51.100.${30 + (numeroNovo() % 100)}`;
const telefoneNovo = () => {
  const d = String(83_000_000 + ((Date.now() / 1000) % 900_000 | 0) + numeroNovo());
  return `(32) 9${d.slice(0, 4)}-${d.slice(4)}`;
};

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

const raiz = join(import.meta.dirname, "..", "..", "..");
const dados = (...args: string[]) => execFileSync("pnpm", ["exec", "tsx", "apps/gestao/testes-tela/loja-acompanhar-dados.ts", ...args], { cwd: raiz, env: { ...process.env, DATABASE_URL: BANCO }, encoding: "utf8" });

/** O cliente pede um X-Bacon para entrega no bairro dado e paga com o Pix de simulação. */
async function pedirParaEntrega(browser: Browser, nome: string, bairro: string): Promise<{ cliente: Page; pedidoId: number }> {
  const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": ipNovo() }, viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto(URL_LOJA + "/cardapio");
  const produto = page.locator(".lo-produto", { has: page.getByText("X-Bacon", { exact: true }) });
  await produto.getByRole("button", { name: "Adicionar X-Bacon" }).click();
  const janela = page.getByRole("dialog", { name: "X-Bacon" });
  await janela.getByLabel("Ao ponto").check();
  await janela.getByRole("button", { name: /^Adicionar/ }).click();
  await expect(janela).toBeHidden();
  await page.getByTestId("barra-do-carrinho").click();
  await page.getByLabel("Bairro").selectOption({ label: bairro });
  await page.getByLabel("Rua", { exact: true }).fill("Rua Fictícia da Parte Quatro");
  await page.getByLabel("Número (ou S/N)").fill("44");
  await page.getByLabel("Seu nome").fill(`${nome} Sobrenome`);
  await page.getByLabel("Telefone com DDD").fill(telefoneNovo());
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  await page.getByTestId("botao-pagar").click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await page.getByTestId("codigo-de-teste").fill(CODIGO_DO_SIMULADOR);
  await page.getByTestId("simular-pagamento").click();
  await expect(page.getByTestId("etapa-do-pedido")).toHaveText("Recebido", { timeout: 15_000 });
  const segredo = page.url().split("/").at(-1)!;
  const pedidoId = Number(
    consultar(`SELECT o.pedido_id FROM loja_pedido o JOIN loja_pedido_link l ON l.loja_pedido_id = o.id
      WHERE l.resumo = sha256(convert_to('loja-acompanhar:${segredo}', 'UTF8'))`),
  );
  dados("cozinha", String(pedidoId), "pronto");
  dados("entregar", String(pedidoId));
  return { cliente: page, pedidoId };
}

async function motoboyNoCelular(browser: Browser): Promise<{ page: Page; ctx: BrowserContext }> {
  const ctx = await browser.newContext({ baseURL: URL_GESTAO, viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await entrar(page, "motoboy");
  await expect(page).toHaveURL(/\/entregas$/);
  return { page, ctx };
}

async function caixaNoComputador(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "caixa");
  await page.goto("/caixa/motoboys");
  await expect(page.getByRole("heading", { name: "Motoboys", level: 1 })).toBeAttached();
}

const marcar = async (caixa: Page, pedidoId: number, rotulo: string) => {
  const linha = caixa.getByTestId(`entrega-${pedidoId}`);
  await expect(linha).toContainText("Para sair", { timeout: 15_000 });
  await linha.getByRole("button", { name: `Marcar ${rotulo} para a saída` }).click();
};
const escolherMotoboy = async (caixa: Page) => {
  await expect(caixa.getByLabel("Motoboy", { exact: true }).locator("option", { hasText: "Teste motoboy" })).toHaveCount(1, { timeout: 15_000 });
  await caixa.getByLabel("Motoboy", { exact: true }).selectOption({ label: "Teste motoboy" });
};
/**
 * Termina as entregas do motoboy que ficaram (os testes seguintes, deste arquivo e de entregas.spec.ts, começam sem nada com
 * ele, mesmo se um teste daqui falhar no meio): na rua, "não entregue"; antes do Saí, tirada pelo caixa.
 */
const terminarAsDoMotoboy = () => {
  const abertas = `FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id JOIN usuario u ON u.id = s.motoboy_id
       WHERE u.login = 'motoboy'
         AND NOT EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo IN ('entregue', 'nao_entregue', 'tirada'))
         AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = e.pedido_id)`;
  sql(`INSERT INTO entrega_evento (entrega_id, tipo, motivo, por) SELECT e.id, 'nao_entregue', 'ausente', s.motoboy_id ${abertas}
         AND EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo = 'saiu')`);
  sql(`INSERT INTO entrega_evento (entrega_id, tipo, por) SELECT e.id, 'tirada', (SELECT id FROM usuario WHERE login = 'caixa') ${abertas}`);
};
/**
 * Encerra os avisos no celular que ficaram ligados para o motoboy (um teste do aviso que falhou antes do "Parar"): a saída nova
 * cria um envio para CADA inscrição ativa dele, e o servidor de push falso da rodada seguinte não conhece o aparelho de antes
 * ("aparelho desconhecido" nos erros da volta do worker).
 */
const pararOsAvisosDoMotoboy = () =>
  sql(`UPDATE equipe_aviso_inscricao SET fim_em = clock_timestamp(), fim_motivo = 'parou'
       WHERE fim_em IS NULL AND usuario_id = (SELECT id FROM usuario WHERE login = 'motoboy')`);
test.afterAll(() => {
  terminarAsDoMotoboy();
  pararOsAvisosDoMotoboy();
});

test("ordem sugerida, previsão de cada parada, Problema na entrega (um aviso só), Meu dia e a volta estimada", async ({ page, browser }) => {
  test.setTimeout(180_000);
  terminarAsDoMotoboy();
  const { page: motoboy } = await motoboyNoCelular(browser);
  const longe = await pedirParaEntrega(browser, "Vera", "Vila Exemplo (R$ 9,00)");
  // O Jardim (20 min) e a Vila (30 min) são só deste arquivo, e aqui nunca há Entregue neles: o tempo é sempre o cadastrado
  // (sem tempo real pelo histórico), e a conta das paradas é exata (revisão do PR 415, 2ª rodada).
  const perto = await pedirParaEntrega(browser, "Caio", "Jardim Exemplo (R$ 7,00)");
  await caixaNoComputador(page);
  // O caixa marca o mais longe primeiro; a ordem sugerida põe o Jardim (20 min) antes da Vila (30 min).
  await marcar(page, longe.pedidoId, "Entrega: Vera");
  await marcar(page, perto.pedidoId, "Entrega: Caio");
  const ordem = page.getByTestId("ordem-sugerida");
  await expect(ordem).toContainText("Ordem sugerida");
  await expect(ordem.locator("li").first()).toContainText("Entrega: Caio");
  await expect(ordem.locator("li").first()).toContainText("+20 min");
  await expect(ordem.locator("li").nth(1)).toContainText("Entrega: Vera");
  // A 2ª parada soma a 1ª: 20 + 30 min; a volta, mais 30.
  await expect(ordem.locator("li").nth(1)).toContainText("+50 min");
  const segunda = 50;
  await expect(page.getByTestId("ordem-volta")).toContainText("Volta à loja em cerca de 80 min depois do Saí.");
  await expect(page.getByTestId(`entrega-${perto.pedidoId}`)).toContainText("20 min (cadastrado)");
  await expect(page.getByTestId(`entrega-${longe.pedidoId}`)).toContainText("30 min (cadastrado)");
  await ordem.getByRole("button", { name: "Usar a ordem sugerida" }).click();
  await expect(page.getByTestId(`entrega-${perto.pedidoId}`).getByRole("button", { name: /Desmarcar/ })).toHaveText("1º, desmarcar");
  await expect(ordem.getByRole("button", { name: "Usar a ordem sugerida" })).toHaveCount(0);
  await escolherMotoboy(page);
  await page.getByRole("button", { name: "Montar a saída" }).click();
  await expect(page.getByRole("status")).toContainText("Saída montada para Teste motoboy: 2 pedidos.");

  // O motoboy: a previsão de cada parada e a volta; aceita e sai.
  const saida = motoboy.locator("[data-testid^='saida-']", { hasText: "Caio" }).first();
  await expect(saida.locator("[data-testid^='previsao-']").first()).toContainText("Previsão de chegada:", { timeout: 15_000 });
  await expect(saida.locator("[data-testid^='volta-']")).toContainText("Volta prevista à loja:");
  await saida.getByRole("button", { name: "Aceitar a saída" }).click();
  await saida.getByRole("button", { name: "Saí", exact: true }).click();
  await expect(perto.cliente.getByTestId("etapa-do-pedido")).toHaveText("Saiu para entrega", { timeout: 15_000 });
  // A página do cliente da 2ª parada: a previsão soma a 1ª (Saí + 20 + 30 = 50 min), com o arredondamento de 5 em 5 minutos
  // da página e o minuto do Saí. A conta antiga (Saí + o bairro dele, 30 min) daria de 30 a 35: fica vermelha.
  await expect(longe.cliente.getByTestId("etapa-do-pedido")).toHaveText("Saiu para entrega", { timeout: 30_000 });
  await expect(longe.cliente.getByTestId("previsto-para")).toBeVisible({ timeout: 20_000 });
  const [h, m] = (await longe.cliente.getByTestId("previsto-para").textContent())!.trim().split(":").map(Number);
  const saiuEm = Number(consultar(`SELECT extract(epoch FROM x.em)::bigint FROM entrega_evento x JOIN entrega e ON e.id = x.entrega_id WHERE e.pedido_id = ${longe.pedidoId} AND x.tipo = 'saiu'`));
  const local = new Date(new Date(saiuEm * 1000).toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
  const depoisDoSai = (h! * 60 + m! - (local.getHours() * 60 + local.getMinutes()) + 1440) % 1440;
  expect(depoisDoSai).toBeGreaterThanOrEqual(segunda);
  expect(depoisDoSai).toBeLessThanOrEqual(segunda + 7);

  // Problema na entrega: um toque duplo avisa uma vez só.
  const caio = saida.locator("[data-testid^='entrega-']", { hasText: "Caio" });
  await caio.getByRole("button", { name: "Problema na entrega de Caio" }).click();
  const form = motoboy.getByRole("form", { name: "Problema na entrega de Caio" });
  await form.getByLabel("Qual o problema").selectOption({ label: "Não acho o endereço" });
  await form.getByRole("button", { name: "Avisar o caixa" }).dblclick();
  await expect(motoboy.getByRole("status")).toContainText(/Avisamos o caixa e o supervisor|O caixa já recebeu este aviso/);
  expect(Number(consultar(`SELECT count(*) FROM aviso WHERE tipo = 'entrega.problema' AND (dados->>'pedidoId')::int = ${perto.pedidoId}`))).toBe(1);
  expect(Number(consultar(`SELECT count(*) FROM entrega_problema p JOIN entrega e ON e.id = p.entrega_id WHERE e.pedido_id = ${perto.pedidoId}`))).toBe(1);

  // As duas não entregues: o Meu dia conta e o caixa vê a volta estimada.
  for (const nome of ["Caio", "Vera"]) {
    const e = saida.locator("[data-testid^='entrega-']", { hasText: nome });
    await e.getByRole("button", { name: "Não entregue", exact: true }).click();
    const f = motoboy.getByRole("form", { name: `Por que não entregou para ${nome}` });
    await f.getByLabel("Motivo").selectOption({ label: "Cliente ausente" });
    await f.getByRole("button", { name: "Confirmar" }).click();
    await expect(motoboy.getByRole("status")).toContainText(`Não entregue: ${nome}.`);
  }
  const dia = motoboy.getByTestId("meu-dia");
  await expect(dia.getByTestId("dia-nao-entregues")).not.toHaveText("0");
  await expect(dia).toContainText("Tempo médio");
  await semEstouroDeLargura(motoboy);
  const motoboyId = consultar("SELECT id FROM usuario WHERE login = 'motoboy'");
  await expect(page.getByTestId(`volta-${motoboyId}`)).toContainText("Volta por volta das", { timeout: 15_000 });
  await expect(page.getByTestId("motoboys-no-turno")).toContainText("Voltando");
});

test("motoboys do iFood: o caixa registra a retirada e anula a feita por engano, com o motivo", async ({ page }) => {
  await caixaNoComputador(page);
  const caixa = page.getByTestId("retiradas-ifood");
  const codigo = `IF${Date.now().toString(36).slice(-6).toUpperCase()}`;
  await caixa.getByLabel("Código do pedido no iFood").fill(codigo);
  await caixa.getByLabel("Quem retirou").fill("Marcos do iFood");
  await caixa.getByRole("button", { name: "Registrar a retirada" }).click();
  await expect(caixa.getByRole("status")).toContainText(`Retirada do pedido ${codigo} registrada.`);
  const linha = caixa.locator("li", { hasText: codigo });
  await expect(linha).toContainText("Marcos do iFood");
  await linha.getByRole("button", { name: `Anular a retirada ${codigo}` }).click();
  await linha.getByLabel("Motivo").fill("Registrei o código errado");
  await linha.getByRole("button", { name: "Confirmar" }).click();
  await expect(caixa.getByRole("status")).toContainText("Registro anulado");
  await expect(linha).toContainText("Anulado");
  expect(consultar(`SELECT a.motivo FROM entrega_ifood_retirada r JOIN entrega_ifood_retirada_anulada a ON a.retirada_id = r.id WHERE r.codigo = '${codigo}'`)).toBe("Registrei o código errado");
});

/** Um aparelho de mentira: o par de chaves e o segredo `auth` que o navegador teria, num endereço do FCM. */
function aparelhoDeMentira() {
  const e = createECDH("prime256v1");
  e.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/equipe-${randomBytes(10).toString("base64url")}`,
    p256dh: e.getPublicKey().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
    privada: e.getPrivateKey().toString("base64url"),
  };
}
type Aparelho = ReturnType<typeof aparelhoDeMentira>;

/** Troca a inscrição do navegador pela do aparelho de mentira (o resto é o Chromium: service worker e notificações). */
async function prepararNavegador(context: BrowserContext, a: Aparelho) {
  await context.addInitScript((a) => {
    const w = window as unknown as { __chaveUsada: string | null };
    const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0)).buffer;
    const chave = () => {
      const k = localStorage.getItem("__chave_equipe");
      return k ? b64(k) : null;
    };
    const inscricao = () => ({
      endpoint: a.endpoint,
      expirationTime: null,
      options: { applicationServerKey: chave(), userVisibleOnly: true },
      getKey: (n: string) => b64(n === "p256dh" ? a.p256dh : a.auth),
      toJSON: () => ({ endpoint: a.endpoint, expirationTime: null, keys: { p256dh: a.p256dh, auth: a.auth } }),
      unsubscribe: async () => (localStorage.removeItem("__chave_equipe"), true),
    });
    PushManager.prototype.getSubscription = async function () {
      return (localStorage.getItem("__chave_equipe") ? inscricao() : null) as unknown as PushSubscription;
    };
    PushManager.prototype.subscribe = async function (o?: PushSubscriptionOptionsInit) {
      const k = o?.applicationServerKey as Uint8Array;
      w.__chaveUsada = btoa(String.fromCharCode(...k)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      localStorage.setItem("__chave_equipe", w.__chaveUsada);
      return inscricao() as unknown as PushSubscription;
    };
  }, a);
}

function voltaDoWorker(a: Aparelho): { recebidos: { conteudo: Record<string, unknown>; vapidOk: boolean }[]; erros: string[] } {
  const saida = execFileSync("pnpm", ["exec", "tsx", "apps/gestao/testes-tela/equipe-avisos-dados.ts"], {
    cwd: raiz,
    env: { ...process.env, DATABASE_URL: BANCO, AVISO_APARELHO: JSON.stringify({ endpoint: a.endpoint, privada: a.privada, auth: a.auth }) },
    encoding: "utf8",
  });
  return JSON.parse(saida.trim().split("\n").at(-1)!) as ReturnType<typeof voltaDoWorker>;
}

type EventoDoPush = { backgroundServiceEvent: { serviceWorkerRegistrationId: string; eventName: string; eventMetadata: { key: string; value: string }[] } };
/** Entrega o aviso ao service worker da gestão (protocolo de depuração do Chromium) e espera o `push` terminar. */
async function entregarAoServiceWorker(page: Page, conteudo: unknown) {
  const cdp = await page.context().newCDPSession(page);
  const registro = new Promise<string>((ok) =>
    cdp.on("ServiceWorker.workerRegistrationUpdated", (e: { registrations: { registrationId: string; scopeURL: string; isDeleted: boolean }[] }) => {
      const r = e.registrations.find((x) => x.scopeURL.startsWith(URL_GESTAO) && !x.isDeleted);
      if (r) ok(r.registrationId);
    }),
  );
  await cdp.send("ServiceWorker.enable");
  const registrationId = await registro;
  const dadosDoAviso = JSON.stringify(conteudo);
  await cdp.send("BackgroundService.setRecording", { shouldRecord: true, service: "pushMessaging" });
  await cdp.send("BackgroundService.clearEvents", { service: "pushMessaging" });
  let despachado = false;
  const terminou = new Promise<string>((ok) =>
    cdp.on("BackgroundService.backgroundServiceEventReceived", ({ backgroundServiceEvent: e }: EventoDoPush) => {
      if (e.serviceWorkerRegistrationId !== registrationId) return;
      const valor = (k: string) => e.eventMetadata.find((m) => m.key === k)?.value;
      if (e.eventName === "Push event dispatched" && valor("Payload") === dadosDoAviso) despachado = true;
      else if (e.eventName === "Push event completed" && despachado) ok(valor("Status") ?? "");
    }),
  );
  await cdp.send("BackgroundService.startObserving", { service: "pushMessaging" });
  await cdp.send("ServiceWorker.deliverPushMessage", { origin: URL_GESTAO, registrationId, data: dadosDoAviso });
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const situacao = await Promise.race([terminou, new Promise<string>((ok) => (relogio = setTimeout(() => ok("o service worker não terminou o aviso em 10 s"), 10_000)))]).finally(() =>
    clearTimeout(relogio),
  );
  await cdp.send("BackgroundService.stopObserving", { service: "pushMessaging" });
  await cdp.detach();
  expect(situacao, "o evento push do service worker terminou sem erro").toBe("Success");
}

test("aviso no celular: o motoboy liga, a saída nova chega como aviso na bandeja (uma vez); parar desliga", async ({ page, browser }) => {
  test.setTimeout(180_000);
  terminarAsDoMotoboy();
  pararOsAvisosDoMotoboy();
  const ctx = await browser.newContext({ baseURL: URL_GESTAO, viewport: { width: 390, height: 844 } });
  await ctx.grantPermissions(["notifications"], { origin: URL_GESTAO });
  const aparelho = aparelhoDeMentira();
  await prepararNavegador(ctx, aparelho);
  const motoboy = await ctx.newPage();
  await entrar(motoboy, "motoboy");
  await expect(motoboy).toHaveURL(/\/entregas$/);
  const cartao = motoboy.getByTestId("avisos-no-celular");
  await cartao.getByRole("button", { name: "Avisar neste celular" }).click();
  await expect(cartao.getByTestId("avisos-ligados")).toBeVisible();
  expect(await motoboy.evaluate(() => (window as unknown as { __chaveUsada: string | null }).__chaveUsada)).toBe(process.env.ERP_WEB_PUSH_CHAVE_PUBLICA);
  // Recarregou: continua ligado (o servidor confirma esta inscrição para esta sessão).
  await motoboy.reload();
  await expect(motoboy.getByTestId("avisos-ligados")).toBeVisible();
  expect(voltaDoWorker(aparelho).recebidos).toEqual([]);

  const p = await pedirParaEntrega(browser, "Nina", "Centro (exemplo) (R$ 5,00)");
  await caixaNoComputador(page);
  await marcar(page, p.pedidoId, "Entrega: Nina");
  await escolherMotoboy(page);
  await page.getByRole("button", { name: "Montar a saída" }).click();
  await expect(page.getByRole("status")).toContainText("Saída montada para Teste motoboy: 1 pedido.");
  const r = voltaDoWorker(aparelho);
  expect(r.erros).toEqual([]);
  expect(r.recebidos).toHaveLength(1);
  expect(r.recebidos[0]!.vapidOk).toBe(true);
  expect(r.recebidos[0]!.conteudo).toMatchObject({ titulo: "E-MOTION Entregas", texto: "Saída nova: 1 entrega. Abra Minhas entregas e toque em Aceitar a saída.", abrir: "/entregas" });
  expect(JSON.stringify(r.recebidos[0]!.conteudo)).not.toContain("Nina");
  expect(voltaDoWorker(aparelho).recebidos).toEqual([]);
  await entregarAoServiceWorker(motoboy, r.recebidos[0]!.conteudo);
  // Na bandeja: o aviso do push (etiqueta "saida:<id>"), uma vez. A central de avisos da própria página (o sino, etiqueta
  // "avisos") também põe "Aviso novo" ali quando a consulta dela (a cada 15 s) cai entre a saída montada e esta conferência:
  // a saída nova é também um aviso urgente na central do motoboy. É outra parte (a página aberta), e às vezes chegava antes
  // desta conferência ("Há aviso urgente", um a mais na bandeja). Fica de fora da conta; só não pode dizer o nome do cliente.
  const bandeja = () =>
    motoboy.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ titulo: n.title, texto: n.body, etiqueta: n.tag })));
  await expect
    .poll(async () => (await bandeja()).filter((n) => n.etiqueta !== "avisos"))
    .toEqual([{ titulo: "E-MOTION Entregas", texto: "Saída nova: 1 entrega. Abra Minhas entregas e toque em Aceitar a saída.", etiqueta: String(r.recebidos[0]!.conteudo.etiqueta) }]);
  expect(JSON.stringify(await bandeja())).not.toContain("Nina");
  // Parar: o servidor encerra a inscrição deste aparelho.
  await motoboy.getByRole("button", { name: "Parar os avisos" }).click();
  await expect(motoboy.getByTestId("avisos-mensagem")).toHaveText("Os avisos deste celular foram desligados.");
  expect(consultar(`SELECT fim_motivo FROM equipe_aviso_inscricao WHERE endpoint_resumo = sha256(convert_to('equipe-aviso:${aparelho.endpoint}', 'UTF8'))`)).toBe("parou");
  await ctx.close();
  sql(`INSERT INTO entrega_evento (entrega_id, tipo, por) SELECT e.id, 'tirada', (SELECT id FROM usuario WHERE login = 'caixa') FROM entrega e WHERE e.pedido_id = ${p.pedidoId}
       AND NOT EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo IN ('saiu', 'tirada'))`);
});
