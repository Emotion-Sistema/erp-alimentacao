import { expect, test, type Page } from "@playwright/test";
import { ServidorImitado } from "./servidor-imitado";

/** O totem reinicia (ou a página recarrega) com o Pix aberto: quem pagou ainda vê a senha (defeito 11 da faxina). */
const descanso = (page: Page) => page.getByRole("button", { name: "Toque para começar o seu pedido" });
const guardado = (page: Page) => page.evaluate(() => ({ ...localStorage }));

test("reiniciou com o Pix aberto: volta ao mesmo Pix; paga, aparece a senha; e o aparelho esquece", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  // No aparelho, só a referência da cobrança.
  expect(await guardado(page)).toEqual({ erp_totem_cobranca: JSON.stringify({ cobrancaId: "1", modo: "levar" }) });
  await s.reiniciar();
  await expect(s.tela("Pague com Pix")).toBeVisible();
  await expect(page.locator(".pix-valor")).toHaveText("R$ 30,00");
  await expect(page.getByRole("img", { name: "QR Code do Pix" })).toHaveCount(1);
  s.pagarNoBanco();
  await s.passar(3_000);
  await expect(page.getByLabel("Senha 047")).toBeVisible();
  await expect(page.locator(".pronto-info")).toContainText("Para levar");
  expect(s.cobrancas).toHaveLength(1);
  await s.passar(21_000);
  await expect(descanso(page)).toBeVisible();
  expect(await guardado(page)).toEqual({});
});

test("pagou enquanto o totem reiniciava, ou reiniciou com a senha na tela: aparece a senha", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.pagarNoBanco();
  await s.reiniciar();
  await expect(page.getByLabel("Senha 047")).toBeVisible();
  await s.reiniciar();
  await expect(page.getByLabel("Senha 047")).toBeVisible();
  await page.getByRole("button", { name: "Novo pedido" }).click();
  await expect(descanso(page)).toBeVisible();
  await s.reiniciar();
  await expect(descanso(page)).toBeVisible();
});

test("reiniciou sem servidor: fora do ar; o servidor volta, aparece a senha", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.foraDoAr = true;
  await s.reiniciar();
  await expect(s.tela("Este totem está fora do ar agora")).toBeVisible();
  s.pagarNoBanco();
  s.foraDoAr = false;
  await s.passar(16_000);
  await expect(page.getByLabel("Senha 047")).toBeVisible();
});

test("reiniciou e o Pix venceu ou o cliente cancela: nada cobrado, e o próximo cliente pede normalmente", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  await s.reiniciar();
  await expect(s.tela("Pague com Pix")).toBeVisible();
  s.cobrancas[0]!.estado = "vencido";
  await s.passar(3_000);
  await expect(s.tela("Pedido cancelado")).toBeVisible();
  await page.getByRole("button", { name: "Voltar ao início" }).click();
  await s.irAoPix();
  await s.reiniciar();
  await page.getByRole("button", { name: "‹ Trocar a forma de pagar" }).click();
  await expect(s.tela("Pedido cancelado")).toBeVisible();
  expect(s.cobrancas.map((c) => c.estado)).toEqual(["vencido", "cancelado"]);
  expect(await guardado(page)).toEqual({});
});

test("a senha de horas atrás não aparece para o próximo cliente", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.pagarNoBanco();
  await page.goto("about:blank");
  await page.clock.setSystemTime(new Date("2026-12-21T20:01:00-03:00"));
  await s.reiniciar();
  await expect(descanso(page)).toBeVisible();
  await expect.poll(() => guardado(page)).toEqual({});
});
