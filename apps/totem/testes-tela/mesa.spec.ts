import { expect, test, type Page } from "@playwright/test";
import { abrir, irAoCardapio, pedirUmCheddar } from "./ajudas";

/**
 * Número da mesa no Comer aqui (H90 da 0066; pedido do responsável em 26/12/2026): o cliente escolhe a mesa ao tocar
 * "Comer aqui" e confirma antes de pagar ("Sua mesa: 4. Está certo?"). Levar não pergunta. Fonte fictícia: mesas 1 a 11.
 */

const grade = (page: Page) => page.getByRole("list", { name: "Mesas" });
const tituloDaGrade = (page: Page) => page.getByRole("heading", { level: 1, name: "Em qual mesa você está?" });
const comoPagar = (page: Page) => page.getByRole("heading", { name: "Como você quer pagar?" });

/** Pedido → nome (pula). */
async function fecharPedido(page: Page) {
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Pular, só a senha" }).click();
}

test("Comer aqui: pergunta a mesa numa grade de números grandes e segue para o cardápio", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  // No início já diz que o atendente leva (nada de "chamamos" nem "balcão").
  await expect(page.getByRole("button", { name: /^Comer aqui/ })).toContainText("O atendente leva até a sua mesa");
  await page.getByRole("button", { name: /^Comer aqui/ }).click();
  await expect(tituloDaGrade(page)).toBeVisible();
  await expect(grade(page).getByRole("button")).toHaveCount(11);
  await expect(grade(page).getByRole("button", { name: "Mesa 9 (Mesão)" })).toContainText("Mesão");
  // Números grandes e fáceis de tocar.
  const caixa = (await grade(page).getByRole("button", { name: "Mesa 7" }).boundingBox())!;
  expect(caixa.width).toBeGreaterThanOrEqual(180);
  expect(caixa.height).toBeGreaterThanOrEqual(180);
  const letra = await grade(page).getByRole("button", { name: "Mesa 7" }).locator("b").evaluate((e) => Number(getComputedStyle(e).fontSize.replace("px", "")));
  expect(letra).toBeGreaterThanOrEqual(90);
  await expect(page.locator(".totem")).not.toContainText(/balc[aã]o/i);

  await grade(page).getByRole("button", { name: "Mesa 7" }).click();
  await expect(page.getByRole("navigation", { name: "Categorias" })).toBeVisible();
});

test("Voltar na grade leva de volta para \"Onde você vai comer?\"", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: /^Comer aqui/ }).click();
  await expect(tituloDaGrade(page)).toBeVisible();
  await page.getByRole("button", { name: "‹ Voltar" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Onde você vai comer?" })).toBeVisible();
});

test("antes de pagar: \"Sua mesa: 7. Está certo?\"; Sim vai para o pagamento e Voltar do pagamento volta à confirmação", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: /^Comer aqui/ }).click();
  await grade(page).getByRole("button", { name: "Mesa 7" }).click();
  await pedirUmCheddar(page);
  await fecharPedido(page);
  await expect(page.getByRole("heading", { level: 1, name: "Sua mesa: 7. Está certo?" })).toBeVisible();
  await expect(page.getByText("Quando ficar pronto, o atendente leva o pedido até a mesa 7.")).toBeVisible();
  // "Sim" e "Trocar mesa" do mesmo tamanho.
  const sim = (await page.getByRole("button", { name: "Sim", exact: true }).boundingBox())!;
  const trocar = (await page.getByRole("button", { name: "Trocar mesa" }).boundingBox())!;
  expect(Math.round(sim.width)).toBe(Math.round(trocar.width));
  expect(Math.round(sim.height)).toBe(Math.round(trocar.height));
  await page.getByRole("button", { name: "Sim", exact: true }).click();
  await expect(comoPagar(page)).toBeVisible();
  await page.getByRole("button", { name: "‹ Voltar" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sua mesa: 7. Está certo?" })).toBeVisible();
});

test("Trocar mesa na confirmação: a grade mostra a atual, a nova segue direto para pagar e vai para o confirmado", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: /^Comer aqui/ }).click();
  await grade(page).getByRole("button", { name: "Mesa 7" }).click();
  await pedirUmCheddar(page);
  await fecharPedido(page);
  await page.getByRole("button", { name: "Trocar mesa" }).click();
  await expect(tituloDaGrade(page)).toBeVisible();
  await expect(grade(page).getByRole("button", { name: "Mesa 7" })).toHaveAttribute("aria-pressed", "true");
  await expect(grade(page).getByRole("button", { name: "Mesa 2" })).toHaveAttribute("aria-pressed", "false");
  await grade(page).getByRole("button", { name: "Mesa 2" }).click();
  await expect(comoPagar(page)).toBeVisible();
  await page.getByRole("button", { name: /^Pix/ }).click();
  await page.clock.fastForward(11_000);
  await expect(page.getByRole("heading", { name: "Pedido confirmado!" })).toBeVisible();
  await expect(page.getByText("Quando ficar pronto, o atendente leva até a mesa 2")).toBeVisible();
});

test("Voltar na grade aberta pelo Trocar mesa volta para a confirmação, com a mesa de antes", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: /^Comer aqui/ }).click();
  await grade(page).getByRole("button", { name: "Mesa 7" }).click();
  await pedirUmCheddar(page);
  await fecharPedido(page);
  await page.getByRole("button", { name: "Trocar mesa" }).click();
  await page.getByRole("button", { name: "‹ Voltar" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sua mesa: 7. Está certo?" })).toBeVisible();
});

test("Levar não pergunta mesa: nem no início nem antes de pagar", async ({ page }) => {
  await abrir(page);
  await irAoCardapio(page, "Levar");
  await expect(tituloDaGrade(page)).toHaveCount(0);
  await pedirUmCheddar(page);
  await fecharPedido(page);
  await expect(comoPagar(page)).toBeVisible();
  await expect(page.getByText(/Sua mesa/)).toHaveCount(0);
  await page.getByRole("button", { name: "‹ Voltar" }).click();
  await expect(page.getByRole("heading", { name: "Como podemos te chamar?" })).toBeVisible();
});

test("começou no Levar e trocou para Comer aqui: escolhe a mesa antes de pagar", async ({ page }) => {
  await abrir(page);
  await irAoCardapio(page, "Levar");
  await pedirUmCheddar(page);
  await page.getByRole("button", { name: "Levar: toque para trocar" }).click();
  await fecharPedido(page);
  await expect(tituloDaGrade(page)).toBeVisible();
  await grade(page).getByRole("button", { name: "Mesa 5" }).click();
  await expect(comoPagar(page)).toBeVisible();
  await page.getByRole("button", { name: "‹ Voltar" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sua mesa: 5. Está certo?" })).toBeVisible();
});

test("inatividade (H8) também vale na grade de mesas e na confirmação", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: /^Comer aqui/ }).click();
  await expect(tituloDaGrade(page)).toBeVisible();
  await page.clock.fastForward(76_000);
  await expect(page.getByRole("alertdialog", { name: "Ainda está aí?" })).toBeVisible();
  await page.clock.runFor(16_000);
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();

  // Começa de novo: a mesa escolhida antes não fica (o pedido foi apagado).
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: /^Comer aqui/ }).click();
  await expect(grade(page).getByRole("button", { pressed: true })).toHaveCount(0);
  await grade(page).getByRole("button", { name: "Mesa 3" }).click();
  await pedirUmCheddar(page);
  await fecharPedido(page);
  await expect(page.getByRole("heading", { level: 1, name: "Sua mesa: 3. Está certo?" })).toBeVisible();
  await page.clock.fastForward(76_000);
  await expect(page.getByRole("alertdialog", { name: "Ainda está aí?" })).toBeVisible();
});

test("unidade sem mesas cadastradas: o Comer aqui segue sem perguntar", async ({ page }) => {
  await abrir(page, { busca: "?simular=semmesas" });
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: /^Comer aqui/ }).click();
  await expect(page.getByRole("navigation", { name: "Categorias" })).toBeVisible();
  await pedirUmCheddar(page);
  await fecharPedido(page);
  await expect(comoPagar(page)).toBeVisible();
});
