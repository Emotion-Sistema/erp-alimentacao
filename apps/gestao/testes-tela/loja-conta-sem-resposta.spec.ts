import { randomInt } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { URL_LOJA } from "./playwright.config";
import { semEstouroDeLargura } from "./ajudas";

/**
 * A loja com a rede travada na leitura da conta (revisões dos PRs 806 e 814). Antes a tela ficava em "Carregando…" para
 * sempre; agora, passado o tempo limite, o aviso e o botão. E quando uma AÇÃO deu certo e só a releitura travou, a tela diz
 * "Deu certo, mas não conseguimos atualizar a tela" e tira o que já não vale (B1); "Meu pedido" nunca diz "Nenhum pedido" sem
 * a resposta do servidor (B2). O relógio da página é o do Playwright (avança na hora, sem esperar os 15 segundos de verdade).
 * No celular (360 de largura). Só dados fictícios.
 */

/**
 * O tempo limite da leitura da loja (`LIMITE_DA_LEITURA_MS`, apps/loja/app/entrar/chamar.ts), repetido aqui: as suítes de tela
 * não importam do código da loja (scripts/ci/areas.teste.sh). Se o da loja mudar, este teste fica vermelho dos dois lados: com
 * um limite menor, a tela sai do "Carregando…" antes; com um maior, não sai depois.
 */
const LIMITE_DA_LEITURA_MS = 15_000;
const LEITURA = "**/api/loja/conta";

/** Um endereço de teste novo por teste (os limites do "Receber o código" contam por endereço). */
const ipNovo = () => `203.0.113.${randomInt(1, 255)}`;
const telefoneNovo = () => `(32) 9${randomInt(8000, 9999)}-${randomInt(1000, 9999)}`;

/**
 * Trava a leitura da conta (só o GET de /api/loja/conta; as ações vão a /api/loja/conta/...): o pedido chega ao navegador do
 * teste e fica sem resposta. `soltar` tira a trava.
 */
async function travarALeitura(page: Page) {
  let liberar = () => {};
  const travada = new Promise<void>((ok) => (liberar = ok));
  const estado = { leituras: 0 };
  await page.route(LEITURA, async (r) => {
    estado.leituras++;
    await travada;
    await r.abort().catch(() => {});
  });
  return {
    estado,
    soltar: async () => {
      await page.unroute(LEITURA);
      liberar();
    },
  };
}

async function noCelular(page: Page) {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.setExtraHTTPHeaders({ "x-forwarded-for": ipNovo() });
  await page.clock.install();
}

/** Entra numa conta nova pela tela; `antesDeCriar` roda antes do "Criar a conta" (para travar a releitura que vem depois). */
async function criarConta(page: Page, antesDeCriar: () => Promise<void> = async () => {}) {
  await page.goto(URL_LOJA + "/entrar");
  await page.getByLabel("E-mail").fill(`tela.sem.resposta.${Date.now()}.${randomInt(1000)}@exemplo.com`);
  await page.getByRole("button", { name: "Receber o código" }).click();
  const codigo = (await page.getByTestId("codigo-de-teste").locator("strong").textContent())!.trim();
  await page.getByLabel("Código").fill(codigo);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.getByRole("textbox", { name: "Nome", exact: true }).fill("Cliente Sem Resposta");
  await page.getByLabel("Telefone com DDD").fill(telefoneNovo());
  await page.getByRole("checkbox", { name: /Autorizo a E-MOTION/ }).check();
  await antesDeCriar();
  await page.getByRole("button", { name: "Criar a conta" }).click();
}

for (const esquema of ["light", "dark"] as const) {
  test(`conta com a rede travada: sem "Carregando…" para sempre; "Tentar de novo" carrega e leva o foco (${esquema})`, async ({ page }) => {
    await noCelular(page);
    await page.emulateMedia({ colorScheme: esquema });
    const trava = await travarALeitura(page);
    await page.goto(URL_LOJA + "/entrar");
    await expect(page.getByRole("status").getByText("Carregando…")).toBeVisible();
    await expect.poll(() => trava.estado.leituras).toBe(1);

    // Um pouco antes do limite, ainda carregando; passado o limite, o aviso e o botão.
    await page.clock.runFor(LIMITE_DA_LEITURA_MS - 1_000);
    await expect(page.getByText("Carregando…")).toBeVisible();
    await page.clock.runFor(2_000);
    const aviso = page.getByTestId("conta-sem-carregar");
    await expect(aviso.getByRole("alert")).toHaveText("Não conseguimos carregar. Tente de novo.");
    await expect(page.getByText("Carregando…")).toHaveCount(0);
    await semEstouroDeLargura(page);

    // A rede volta: "Tentar de novo" (pelo teclado) lê a conta de novo, mostra o "Entrar" e leva o foco ao título.
    await trava.soltar();
    const botao = aviso.getByRole("button", { name: "Tentar de novo" });
    await botao.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("E-mail")).toBeVisible();
    await expect(page.getByTestId("conta-sem-carregar")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Entrar ou criar conta" })).toBeFocused();
    await semEstouroDeLargura(page);
  });
}

test(`B1, entrar: a conta foi criada e a releitura travou: "Deu certo, mas não conseguimos atualizar a tela", sem o formulário do código; "Atualizar" mostra a conta`, async ({ page }) => {
  await noCelular(page);
  let trava: Awaited<ReturnType<typeof travarALeitura>> | null = null;
  await criarConta(page, async () => {
    trava = await travarALeitura(page);
  });
  await expect.poll(() => trava!.estado.leituras).toBe(1);
  await page.clock.runFor(LIMITE_DA_LEITURA_MS + 1_000);
  const cartao = page.getByTestId("conta-desatualizada");
  await expect(cartao.getByRole("heading", { name: "Deu certo, mas não conseguimos atualizar a tela" })).toBeVisible();
  // O que já não vale saiu da tela: o formulário do código e o "Criar a conta" (a pessoa não repete o que deu certo).
  await expect(page.getByLabel("Código")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Criar a conta|^Entrar$/ })).toHaveCount(0);
  await expect(page.getByText("Não conseguimos carregar. Tente de novo.")).toHaveCount(0);
  await semEstouroDeLargura(page);

  await trava!.soltar();
  await cartao.getByRole("button", { name: "Atualizar" }).click();
  await expect(page.getByTestId("conta-dados")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Olá, Cliente Sem Resposta" })).toBeFocused();
});

test(`B1, apagar: a conta foi apagada e a releitura travou: "Sua conta foi apagada" e sem o botão de apagar; "Atualizar" mostra o "Entrar"`, async ({ page }) => {
  await noCelular(page);
  await criarConta(page);
  await expect(page.getByTestId("conta-dados")).toBeVisible();
  await page.getByTestId("confirmar-apagar").check();
  const trava = await travarALeitura(page);
  await page.getByRole("button", { name: "Apagar a minha conta" }).click();
  await expect.poll(() => trava.estado.leituras).toBe(1);
  await page.clock.runFor(LIMITE_DA_LEITURA_MS + 1_000);
  const cartao = page.getByTestId("conta-desatualizada");
  await expect(cartao.getByRole("heading", { name: "Deu certo, mas não conseguimos atualizar a tela" })).toBeVisible();
  await expect(cartao.getByRole("status")).toHaveText("Sua conta foi apagada.");
  await expect(page.getByRole("button", { name: "Apagar a minha conta" })).toHaveCount(0);
  await expect(page.getByTestId("conta-dados")).toHaveCount(0);

  await trava.soltar();
  await cartao.getByRole("button", { name: "Atualizar" }).click();
  await expect(page.getByLabel("E-mail")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Entrar ou criar conta" })).toBeFocused();
});

test(`B2, "Meu pedido" logado com a rede travada: o aviso com "Tentar de novo" e os pedidos de convidado embaixo, nunca "Nenhum pedido"`, async ({ page }) => {
  await noCelular(page);
  await criarConta(page);
  await expect(page.getByTestId("conta-dados")).toBeVisible();
  // Um pedido de convidado guardado neste aparelho (só o link, fictício).
  await page.evaluate(() =>
    localStorage.setItem("emotion-loja-pedidos-v1", JSON.stringify([{ segredo: "a".repeat(43), em: new Date().toISOString() }])),
  );
  const trava = await travarALeitura(page);
  await page.goto(URL_LOJA + "/meu-pedido");
  await expect(page.getByRole("status").getByText("Carregando…")).toBeVisible();
  await expect.poll(() => trava.estado.leituras).toBe(1);
  await page.clock.runFor(LIMITE_DA_LEITURA_MS + 1_000);
  const aviso = page.getByTestId("pedidos-sem-leitura");
  await expect(aviso.getByRole("alert")).toHaveText("Não conseguimos carregar os seus pedidos. Tente de novo.");
  await expect(page.getByTestId("pedidos-deste-aparelho").getByRole("listitem")).toHaveCount(1);
  await expect(page.getByTestId("sem-pedidos")).toHaveCount(0);
  await expect(page.getByText("Carregando…")).toHaveCount(0);
  await semEstouroDeLargura(page);

  // Sem o pedido de convidado: só o aviso, ainda sem "Nenhum pedido".
  await page.evaluate(() => localStorage.removeItem("emotion-loja-pedidos-v1"));
  await aviso.getByRole("button", { name: "Tentar de novo" }).click();
  await expect.poll(() => trava.estado.leituras).toBe(2);
  // Durante a nova tentativa: o botão desligado e "Carregando…" (L2 da 2ª revisão).
  await expect(aviso.getByRole("button", { name: "Tentar de novo" })).toBeDisabled();
  await expect(aviso.getByRole("status")).toHaveText("Carregando…");
  await page.clock.runFor(LIMITE_DA_LEITURA_MS + 1_000);
  await expect(aviso.getByRole("button", { name: "Tentar de novo" })).toBeEnabled();
  await expect(aviso.getByRole("alert")).toBeFocused();
  await expect(page.getByTestId("sem-pedidos")).toHaveCount(0);

  // A rede volta: o servidor responde (a conta nova, sem pedidos) e só então "Nenhum pedido".
  await trava.soltar();
  await aviso.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByTestId("sem-pedidos")).toBeVisible();
  await expect(page.getByTestId("pedidos-sem-leitura")).toHaveCount(0);
  await expect(page.getByTestId("sem-pedidos")).toBeFocused();
});

test(`/totem com a rede travada: o aviso com "Tentar de novo", que carrega`, async ({ page }) => {
  await noCelular(page);
  const trava = await travarALeitura(page);
  await page.goto(URL_LOJA + "/totem");
  await expect(page.getByRole("status").getByText("Carregando…")).toBeVisible();
  await expect.poll(() => trava.estado.leituras).toBe(1);
  await page.clock.runFor(LIMITE_DA_LEITURA_MS + 1_000);
  const aviso = page.getByTestId("totem-sem-carregar");
  await expect(aviso.getByRole("alert")).toHaveText("Não conseguimos carregar. Tente de novo.");
  await semEstouroDeLargura(page);
  await trava.soltar();
  await aviso.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByRole("region", { name: "Entrar para conectar" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Entrar para conectar" })).toBeFocused();
});

/** Os toques nas ações da conta (POST a /api/loja/conta/ACAO), para contar quantos chegaram ao servidor. */
function contarAcoes(page: Page, acao: string) {
  const n = { toques: 0 };
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === `/api/loja/conta/${acao}`) n.toques++;
  });
  return n;
}

test(`B1, segundo toque no "Criar a conta" durante a releitura: o botão espera ocupado com "Carregando…"; um só envio; o cartão sem erro`, async ({ page }) => {
  await noCelular(page);
  const envios = contarAcoes(page, "entrar");
  let trava: Awaited<ReturnType<typeof travarALeitura>> | null = null;
  await criarConta(page, async () => {
    trava = await travarALeitura(page);
  });
  await expect.poll(() => trava!.estado.leituras).toBe(1);
  // A releitura no ar: o botão continua ocupado e a tela diz "Carregando…".
  await expect(page.getByRole("button", { name: "Criar a conta" })).toBeDisabled();
  await expect(page.getByRole("status").getByText("Carregando…")).toBeVisible();
  // O segundo envio do formulário (o toque duplo rápido, antes de a tela se redesenhar) não sai daqui.
  const enviosAntes = envios.toques;
  await page.locator("form").filter({ has: page.getByLabel("Código") }).evaluate((f) => (f as HTMLFormElement).requestSubmit());
  await page.waitForTimeout(300);
  expect(envios.toques).toBe(enviosAntes);
  await page.clock.runFor(LIMITE_DA_LEITURA_MS + 1_000);
  const cartao = page.getByTestId("conta-desatualizada");
  await expect(cartao.getByRole("heading", { name: "Deu certo, mas não conseguimos atualizar a tela" })).toBeVisible();
  await expect(cartao.getByRole("alert")).toHaveCount(0);
  await expect(page.getByText(/vencid|Entre na sua conta de novo/)).toHaveCount(0);
  expect(envios.toques).toBe(enviosAntes);
  await trava!.soltar();
});

test(`B1, segundo toque no "Apagar a minha conta" durante a releitura: o botão espera ocupado; um só envio; o cartão sem "entre de novo"`, async ({ page }) => {
  await noCelular(page);
  await criarConta(page);
  await expect(page.getByTestId("conta-dados")).toBeVisible();
  await page.getByTestId("confirmar-apagar").check();
  const envios = contarAcoes(page, "apagar");
  const trava = await travarALeitura(page);
  const apagar = page.getByRole("button", { name: "Apagar a minha conta" });
  await apagar.click();
  await expect.poll(() => trava.estado.leituras).toBe(1);
  await expect(apagar).toBeDisabled();
  await expect(page.getByRole("status").getByText("Carregando…")).toBeVisible();
  await apagar.click({ force: true });
  await page.waitForTimeout(300);
  expect(envios.toques).toBe(1);
  await page.clock.runFor(LIMITE_DA_LEITURA_MS + 1_000);
  const cartao = page.getByTestId("conta-desatualizada");
  await expect(cartao.getByRole("status")).toHaveText("Sua conta foi apagada.");
  await expect(cartao.getByRole("alert")).toHaveCount(0);
  await expect(page.getByText(/Entre na sua conta de novo/)).toHaveCount(0);
  expect(envios.toques).toBe(1);
  await trava.soltar();
});
