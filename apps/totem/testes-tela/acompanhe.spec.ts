import { expect, test, type Page } from "@playwright/test";
import { QUANDO } from "./ajudas";

/**
 * "Acompanhe pelo celular" (T4): a página do QR da tela final, num celular em pé. Fonte fictícia: o pedido anda sozinho
 * (Recebido até 10 s, Preparando até 40 s, Pronto até 3 min e, depois, retirado). A página lê a cada 5 s.
 */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const CODIGO = "exemplo-7Qm2xV9cLp4RtZ8a";
const etapaAtual = (page: Page) => page.getByRole("list", { name: "Etapas do pedido" }).locator('[aria-current="step"]');

async function abrirAcompanhe(page: Page, codigo = CODIGO, busca = "") {
  await page.clock.install({ time: new Date(QUANDO.noite) });
  await page.goto(`/acompanhe/${codigo}${busca}`);
}

test("mostra todas as etapas até o Pronto e para de atualizar depois de retirado", async ({ page }) => {
  await abrirAcompanhe(page);
  await expect(page.getByLabel(/^Senha \d{3}$/)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Recebido" })).toBeVisible();
  await expect(etapaAtual(page)).toHaveText("1Recebido");
  await expect(page.getByText(/Fica pronto por volta de \d{2}:\d{2}/)).toBeVisible();
  await expect(page.getByText("A página se atualiza sozinha.", { exact: false })).toBeVisible();

  await page.clock.fastForward(10_500);
  await expect(page.getByRole("heading", { level: 1, name: "Preparando" })).toBeVisible();
  await expect(etapaAtual(page)).toHaveText("2Preparando");

  // O código de exemplo é Comer aqui, mesa 5: o atendente leva até a mesa.
  await page.clock.fastForward(30_000);
  await expect(page.getByRole("heading", { level: 1, name: "Pronto! O atendente já vai levar até a mesa 5." })).toBeVisible();
  await expect(page.getByText("É só aguardar na sua mesa.")).toBeVisible();
  await expect(etapaAtual(page)).toContainText("Pronto");
  await expect(page.getByText(/Fica pronto por volta/)).toHaveCount(0);

  await page.clock.fastForward(140_000);
  await expect(page.getByRole("heading", { level: 1, name: "Pedido entregue" })).toBeVisible();
  await expect(page.getByText("Esta página não atualiza mais.")).toBeVisible();
  await expect(etapaAtual(page)).toHaveCount(0);
});

test("Comer aqui: pronto diz que o atendente leva até a mesa (com o número); depois, pedido entregue", async ({ page }) => {
  await abrirAcompanhe(page, CODIGO, "?modo=aqui&mesa=12&etapa=pronto");
  await expect(page.getByRole("heading", { level: 1, name: "Pronto! O atendente já vai levar até a mesa 12." })).toBeVisible();
  await expect(page.locator(".ac-situacao")).toHaveAttribute("data-modo", "aqui");
  await expect(page.locator("main")).not.toContainText(/balc[aã]o|caixa/i);
  // Sem número de mesa: o mesmo recado, sem o número.
  await page.goto(`/acompanhe/${CODIGO}?modo=aqui&mesa=nenhuma&etapa=pronto`);
  await expect(page.getByRole("heading", { level: 1, name: "Pronto! O atendente já vai levar até a sua mesa." })).toBeVisible();
  await page.goto(`/acompanhe/${CODIGO}?modo=aqui&etapa=retirado`);
  await expect(page.getByRole("heading", { level: 1, name: "Pedido entregue" })).toBeVisible();
});

test("Levar: pronto manda retirar no caixa; depois, pedido retirado", async ({ page }) => {
  await abrirAcompanhe(page, CODIGO, "?modo=levar&mesa=12&etapa=pronto");
  await expect(page.getByRole("heading", { level: 1, name: "Pronto! Retire no caixa." })).toBeVisible();
  await expect(page.getByText("Mostre a sua senha no caixa.")).toBeVisible();
  await expect(page.locator(".ac-situacao")).toHaveAttribute("data-modo", "levar");
  await expect(page.locator("main")).not.toContainText(/balc[aã]o|mesa/i);
  await page.goto(`/acompanhe/${CODIGO}?modo=levar&etapa=retirado`);
  await expect(page.getByRole("heading", { level: 1, name: "Pedido retirado" })).toBeVisible();
});

test("nenhum dado pessoal nem interno: só senha, etapa e previsão", async ({ page }) => {
  await abrirAcompanhe(page);
  await expect(page.getByRole("heading", { level: 1, name: "Recebido" })).toBeVisible();
  const texto = await page.locator("main").innerText();
  expect(texto).not.toMatch(/R\$|@|CPF|\(\d{2}\)|Pedido de|telefone|endereço/i);
  // Nada de nome: o painel mostra o primeiro nome; esta página, nem isso.
  expect(texto).not.toMatch(/\b(Ana|Bruno|Carla|Davi)\b/);
  // O código do endereço não aparece na página.
  expect(texto).not.toContain(CODIGO);
});

test("código desconhecido: não encontrado, sem dizer mais nada", async ({ page }) => {
  await abrirAcompanhe(page, "abc");
  await expect(page.getByRole("heading", { level: 1, name: "Não encontramos este pedido" })).toBeVisible();
  await expect(page.getByLabel(/^Senha/)).toHaveCount(0);
});

test("sem conexão: avisa e tenta de novo sem apagar a senha", async ({ page, context }) => {
  await abrirAcompanhe(page);
  await expect(page.getByRole("heading", { level: 1, name: "Recebido" })).toBeVisible();
  await context.setOffline(true);
  await page.clock.fastForward(5_500);
  await expect(page.getByRole("alert").filter({ hasText: "Sem conexão" })).toHaveText("Sem conexão. Tentando de novo…");
  await expect(page.getByLabel(/^Senha \d{3}$/)).toBeVisible();
  await context.setOffline(false);
  await page.clock.fastForward(10_500);
  await expect(page.getByRole("alert").filter({ hasText: "Sem conexão" })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Preparando" })).toBeVisible();
});

test("a página rola e aceita zoom no celular", async ({ page }) => {
  await abrirAcompanhe(page, CODIGO, "?etapa=pronto");
  await expect(page.getByRole("heading", { level: 1, name: "Pronto! O atendente já vai levar até a mesa 5." })).toBeVisible();
  const viewport = await page.locator('meta[name="viewport"]').getAttribute("content");
  expect(viewport).not.toContain("user-scalable=no");
  expect(await page.evaluate(() => getComputedStyle(document.body).overflowY)).toBe("auto");
});
