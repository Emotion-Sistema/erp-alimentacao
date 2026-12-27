import { expect, test } from "@playwright/test";
import { ServidorImitado } from "./servidor-imitado";

/**
 * O modo quiosque apagou o armazenamento do navegador (lista "Para o T3a, da faxina", item 1; H270 a H274), com a fonte REAL
 * (respostas imitadas) e a tela do totem (1080 x 1920): ao abrir, o totem pergunta ao servidor pela última cobrança dele e volta
 * ao Pix aberto, com o MESMO valor e sem gerar outro, ou à senha de quem pagou. Nada da pessoa aparece.
 */
const descanso = (s: ServidorImitado) => s.page.getByRole("button", { name: "Toque para começar o seu pedido" });

test("apagado no meio do Pix: volta o mesmo Pix, com o mesmo valor, e quem paga vê a senha", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  await expect(page.locator(".pix-valor")).toHaveText("R$ 30,00");
  await s.apagarEReiniciar();
  await expect(s.tela("Pague com Pix")).toBeVisible();
  await expect(page.locator(".pix-valor")).toHaveText("R$ 30,00");
  await expect(page.getByRole("img", { name: "QR Code do Pix" })).toBeVisible();
  // Nenhum Pix novo: a mesma cobrança.
  expect(s.chamadas("pagar")).toBe(1);
  expect(s.cobrancas).toHaveLength(1);
  expect(s.chamadas("ultima")).toBeGreaterThan(0);
  s.pagarNoBanco();
  await s.passar(3_000);
  await expect(s.tela("Pedido confirmado!")).toBeVisible();
  await expect(page.getByLabel("Senha 047")).toBeVisible();
  await expect(page.getByText("Quando ficar pronto, retire no caixa")).toBeVisible();
});

test("apagado depois do pagamento: a senha volta; vista, o reinício seguinte (sem apagar) abre no descanso", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.pagarNoBanco();
  await s.passar(3_000);
  await expect(s.tela("Pedido confirmado!")).toBeVisible();
  await s.apagarEReiniciar();
  await expect(s.tela("Pedido confirmado!")).toBeVisible();
  await expect(page.getByLabel("Senha 047")).toBeVisible();
  expect(s.chamadas("pagar")).toBe(1);
  // A senha fica os 20 s e sai: vista, o aparelho guarda que já usou o armazenamento e não pergunta de novo.
  await s.passar(21_000);
  await expect(descanso(s)).toBeVisible();
  const antes = s.chamadas("ultima");
  await s.reiniciar();
  await expect(descanso(s)).toBeVisible();
  await s.passar(6_000);
  await expect(s.tela("Pedido confirmado!")).toHaveCount(0);
  expect(s.chamadas("ultima")).toBe(antes);
});

test("apagado sem cobrança nenhuma: abre no descanso e o Pagar gera o Pix normalmente", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.apagarEReiniciar();
  await expect(descanso(s)).toBeVisible();
  await s.irAoPix();
  expect(s.cobrancas).toHaveLength(1);
});
