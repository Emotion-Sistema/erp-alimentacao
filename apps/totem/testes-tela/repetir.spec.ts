import { expect, test, type Page } from "@playwright/test";
import { abrir, comerAqui, irAoPix } from "./ajudas";

/**
 * "Repetir o último pedido" (PR T3b parte 2c), com a fonte fictícia, na tela de 1080 x 1920: só depois do "Sou eu"; a lista sem
 * valor nenhum; ao tocar, o que está à venda vai para o pedido (o preço aparece no "Seu pedido", o de hoje) e a tela diz o que
 * não entrou. A conta de exemplo (Ana) repete o Cheddar, a limonada e 2 bolinhos de feijoada (esgotados). Nenhum dado real.
 */
const FOTOS = process.env.FOTOS_TOTEM;

async function conectar(page: Page, { souEu = true } = {}) {
  await page.getByRole("region", { name: "Tem o app?" }).getByRole("button", { name: "Tenho o app" }).click();
  await page.clock.fastForward(7_000);
  const pergunta = page.getByRole("alertdialog", { name: "Você é Ana?" });
  await expect(pergunta).toBeVisible();
  if (souEu) {
    await pergunta.getByRole("button", { name: "Sou eu", exact: true }).click();
    await expect(page.getByRole("region", { name: "Conta do app conectada" })).toBeVisible();
  }
  return pergunta;
}

test("sem o app, ou antes do \"Sou eu\", o cardápio não mostra o cartão de repetir", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await comerAqui(page);
  await expect(page.locator(".repetir")).toHaveCount(0);
});

test("com a conta confirmada: a lista sem valores; Repetir põe no pedido o que está à venda e diz o que não entrou", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await conectar(page);
  await comerAqui(page);
  const cartao = page.locator(".repetir");
  await expect(cartao).toContainText("Ana, repetir seu último pedido?");
  await expect(cartao).toContainText("1× Cheddar E-MOTION Bacon");
  await expect(cartao).toContainText("1× Limonada suíça");
  await expect(cartao).toContainText("2× Bolinho de feijoada · Acabou por hoje.");
  // Sem valor nenhum na lista (o preço é o de hoje, no pedido).
  await expect(cartao).not.toContainText("R$");
  if (FOTOS) await page.screenshot({ path: `${FOTOS}/repetir-cartao.png` });
  await cartao.getByRole("button", { name: "Repetir" }).click();
  const aviso = page.locator(".repetir--aviso");
  await expect(aviso).toContainText("Seu último pedido foi para o pedido, menos:");
  await expect(aviso).toContainText("2× Bolinho de feijoada · Acabou por hoje.");
  if (FOTOS) await page.screenshot({ path: `${FOTOS}/repetir-aviso.png` });
  await expect(page.locator(".barra")).toContainText("2 itens");
  await aviso.getByRole("button", { name: "Entendi" }).click();
  // Uma vez por pedido: o cartão não volta.
  await expect(page.locator(".repetir")).toHaveCount(0);
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await expect(page.locator(".linhas")).toContainText("Cheddar E-MOTION Bacon");
  await expect(page.locator(".linhas")).toContainText("Limonada suíça");
  await expect(page.locator(".linhas")).not.toContainText("Bolinho de feijoada");
});

test("a conta que espera o \"Sou eu\" não vê o último pedido", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  const pergunta = await conectar(page, { souEu: false });
  await expect(pergunta).toBeVisible();
  await expect(page.locator(".repetir")).toHaveCount(0);
});

test("depois de \"Sair\", a lista da conta anterior some (e o aviso do que não entrou também)", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await conectar(page);
  await comerAqui(page);
  await expect(page.locator(".repetir")).toContainText("Ana, repetir seu último pedido?");
  await page.locator(".repetir").getByRole("button", { name: "Repetir" }).click();
  await expect(page.locator(".repetir--aviso")).toContainText("Bolinho de feijoada");
  await page.getByRole("button", { name: "Conta de Ana: toque para sair" }).click();
  await page.getByRole("dialog", { name: "Sair da sua conta?" }).getByRole("button", { name: "Sair", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Você saiu da sua conta" })).toBeVisible();
  await expect(page.locator(".repetir")).toHaveCount(0);
});

test("depois da inatividade, quem vem depois não vê a lista da conta anterior", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await conectar(page);
  await comerAqui(page);
  await page.locator(".repetir").getByRole("button", { name: "Repetir" }).click();
  await expect(page.locator(".repetir--aviso")).toContainText("Bolinho de feijoada");
  await page.clock.fastForward(76_000);
  await expect(page.getByRole("alertdialog", { name: "Ainda está aí?" })).toBeVisible();
  await page.clock.runFor(16_000);
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await comerAqui(page);
  await expect(page.locator(".repetir")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Conta de / })).toHaveCount(0);
  await expect(page.getByText("repetir seu último pedido")).toHaveCount(0);
});

test("o total cobrado é o que a pessoa viu: os itens repetidos passam pelo \"Seu pedido\" e o Pix tem o mesmo valor", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await conectar(page);
  await comerAqui(page);
  await page.locator(".repetir").getByRole("button", { name: "Repetir" }).click();
  await expect(page.locator(".repetir--aviso")).toBeVisible();
  // O preço de hoje aparece só depois do "Revisar" (Cheddar R$ 34,90 + limonada R$ 13,90 na fonte de exemplo).
  await expect(page.locator(".barra")).toContainText("R$ 48,80");
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Seu pedido" })).toBeVisible();
  await expect(page.locator(".totem")).toContainText("R$ 48,80");
  await irAoPix(page);
  await expect(page.locator(".totem")).toContainText("R$ 48,80");
});
