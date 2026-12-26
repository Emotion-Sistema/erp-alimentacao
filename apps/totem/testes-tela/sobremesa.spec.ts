import { expect, test, type Page } from "@playwright/test";
import { abrir, abrirProduto, comerAqui, irAoPix, pedirUmCheddar } from "./ajudas";

/**
 * A sobremesa no fim do pedido (PR T2c; decisão 0066, H17 a H23), com a fonte fictícia: "Agora" ou "Depois de comer" só aparece
 * na sobremesa, com a conta do app conectada e no Comer aqui; o aviso diz o que acontece; trocar para Levar desfaz sozinho; o
 * pedido pago lembra do "Pode preparar a sobremesa" no app. Nos tamanhos do totem (1080 x 1920 e a tela encolhida pela metade).
 * Nenhum dado real.
 */

/** "Tenho o app" no início → o QR de exemplo conecta Ana sozinho em 6 s → "Sou eu". */
async function conectarAna(page: Page) {
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("region", { name: "Tem o app?" }).getByRole("button", { name: "Tenho o app" }).click();
  await page.clock.fastForward(7_000);
  await page.getByRole("alertdialog", { name: "Você é Ana?" }).getByRole("button", { name: "Sou eu", exact: true }).click();
  await expect(page.getByRole("region", { name: "Conta do app conectada" })).toBeVisible();
}

/** Do pedido com o Cheddar, mais um Brownie (sobremesa), de volta ao "Seu pedido". */
async function maisUmBrownie(page: Page) {
  await page.getByRole("button", { name: "‹ Pedir mais" }).click();
  await abrirProduto(page, "Brownie com Nutella");
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Seu pedido" })).toBeVisible();
}

const quando = (page: Page) => page.getByRole("group", { name: /^Quando receber/ });

/** Tudo do grupo "Quando receber" dentro da tela do totem (nada para fora, na largura do aparelho). */
async function cabeNaTela(page: Page, largura: number) {
  const g = (await quando(page).boundingBox())!;
  const t = (await page.locator(".totem").boundingBox())!;
  expect(g.x).toBeGreaterThanOrEqual(t.x - 0.5);
  expect(g.x + g.width).toBeLessThanOrEqual(t.x + t.width + 0.5);
  expect(t.x + t.width).toBeLessThanOrEqual(largura + 0.5);
  // Botões grandes para tocar (no tamanho desenhado do totem, ao menos 80 px de altura).
  const escala = await page.locator(".totem").evaluate((e) => Number((e as HTMLElement).style.getPropertyValue("--escala")) || 1);
  for (const b of await quando(page).getByRole("button").all()) expect((await b.boundingBox())!.height / escala).toBeGreaterThanOrEqual(80);
}

test("sem a conta do app: a sobremesa não oferece \"depois\" (H17)", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await comerAqui(page);
  await pedirUmCheddar(page);
  await maisUmBrownie(page);
  await expect(page.locator(".linha")).toHaveCount(2);
  await expect(quando(page)).toHaveCount(0);
  await expect(page.getByTestId("aviso-sobremesa-depois")).toHaveCount(0);
});

for (const [nome, viewport] of [
  ["1080 x 1920", { width: 1080, height: 1920 }],
  ["tela encolhida (540 x 960)", { width: 540, height: 960 }],
] as const)
  test(`com a conta, no Comer aqui (${nome}): "Agora" ou "Depois de comer" só na sobremesa; o aviso; Levar desfaz; o pago lembra do app`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await abrir(page);
    await conectarAna(page);
    await comerAqui(page);
    await pedirUmCheddar(page);
    await maisUmBrownie(page);
    // Só a linha do Brownie tem a escolha; começa em "Agora".
    await expect(quando(page)).toHaveCount(1);
    await expect(page.locator(".linha").nth(1).getByRole("group", { name: /^Quando receber Brownie com Nutella/ })).toBeVisible();
    await expect(quando(page).getByRole("button", { name: "Agora" })).toHaveAttribute("aria-pressed", "true");
    await cabeNaTela(page, viewport.width);
    await quando(page).getByRole("button", { name: "Depois de comer" }).click();
    await expect(quando(page).getByRole("button", { name: "Depois de comer" })).toHaveAttribute("aria-pressed", "true");
    const aviso = page.getByTestId("aviso-sobremesa-depois");
    await expect(aviso).toContainText("A sobremesa fica guardada e já paga.");
    await expect(aviso).toContainText("Pode preparar a sobremesa");
    await expect(aviso).toContainText("45 minutos");
    // O total não muda: ela é paga junto (H19).
    await expect(page.locator(".contas .total").last()).toHaveText("R$ 47,40");
    await cabeNaTela(page, viewport.width);
    // Trocou para levar: nada de "depois" (resposta do responsável de 25/12, item 4); a escolha some e volta para "agora".
    await page.getByRole("button", { name: "trocar para levar" }).click();
    await expect(quando(page)).toHaveCount(0);
    await expect(aviso).toHaveCount(0);
    await page.getByRole("button", { name: "trocar para comer aqui" }).click();
    await expect(quando(page).getByRole("button", { name: "Agora" })).toHaveAttribute("aria-pressed", "true");
    await quando(page).getByRole("button", { name: "Depois de comer" }).click();
    await expect(aviso).toBeVisible();
    // Paga: a tela final lembra do "Pode preparar a sobremesa" no app.
    await irAoPix(page);
    await page.clock.fastForward(11_000);
    await expect(page.getByRole("heading", { name: "Pedido confirmado!" })).toBeVisible();
    const pronto = page.getByTestId("pronto-sobremesa-depois");
    await expect(pronto).toContainText("Sua sobremesa está guardada.");
    await expect(pronto).toContainText("Seus pedidos");
    const b = (await pronto.boundingBox())!;
    expect(b.x + b.width).toBeLessThanOrEqual(viewport.width + 0.5);
  });
