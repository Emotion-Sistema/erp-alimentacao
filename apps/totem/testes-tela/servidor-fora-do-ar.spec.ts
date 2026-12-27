import { expect, test } from "@playwright/test";
import { ServidorImitado } from "./servidor-imitado";

/** Fora do ar, descanso parado e erro passageiro na revisão, com a fonte REAL (defeito 12 da faxina). */
const FORA = "Este totem está fora do ar agora";

test("loja fechada ao ligar: quando abre, o totem volta sozinho em até 15 s", async ({ page }) => {
  const s = new ServidorImitado(page);
  s.aberta = false;
  await s.abrir();
  await expect(s.tela(FORA)).toBeVisible();
  await expect(page.getByText("avisamos a equipe")).toHaveCount(0);
  await s.passar(16_000);
  await expect(s.tela(FORA)).toBeVisible();
  s.aberta = true;
  await s.passar(16_000);
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
  await s.irAoProduto();
});

test("erro do servidor ao ligar: volta sozinho", async ({ page }) => {
  const s = new ServidorImitado(page);
  s.foraDoAr = true;
  await s.abrir();
  await expect(s.tela(FORA)).toBeVisible();
  s.foraDoAr = false;
  await s.passar(16_000);
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
});

test("descanso parado: o turno, o cardápio e a loja são lidos de novo sozinhos", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await expect(page.getByText("Noite – Conheça nossos hambúrgueres e porções")).toBeVisible();
  s.item.nome = "Cheddar da manhã";
  await page.clock.setSystemTime(new Date("2026-12-22T09:00:00-03:00"));
  s.agora = Date.parse("2026-12-22T09:00:00-03:00");
  await s.passar(121_000);
  await expect(page.getByText("Manhã – Conheça nossos cafés e salgados")).toBeVisible();
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: /^Levar/ }).click();
  await expect(page.locator(".produto", { hasText: "Cheddar da manhã" })).toBeVisible();
});

test("'muitos toques' na revisão: o pedido fica, a tela avisa e confere de novo sozinha", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoProduto();
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await expect(page.locator(".contas")).toContainText("R$ 30,00");
  s.errosDaRevisao = [{ status: 429, mensagem: "Muitos toques seguidos. Espere um minuto e tente de novo." }];
  await page.getByRole("button", { name: "Mais", exact: true }).click();
  await expect(page.locator(".aviso[role=alert]")).toHaveText("Muitos toques seguidos. Espere um pouco: seu pedido está guardado.");
  await expect(s.tela("Seu pedido")).toBeVisible();
  // Espera antes de perguntar de novo: repetir já seria mais um toque seguido.
  const perguntas = s.chamadas("revisar");
  await s.passar(8_000);
  expect(s.chamadas("revisar")).toBe(perguntas);
  // Sem o total conferido, não segue para pagar.
  await expect(page.getByRole("button", { name: "Continuar" })).toBeDisabled();
  await s.passar(3_000);
  await expect(page.locator(".contas")).toContainText("R$ 60,00");
  expect(s.chamadas("revisar")).toBe(perguntas + 1);
  await expect(page.locator(".aviso[role=alert]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Continuar" })).toBeEnabled();
});

test("um erro passageiro na revisão não derruba; três seguidos, sim, e o totem volta sozinho", async ({ page }) => {
  const s = new ServidorImitado(page);
  const erro = { status: 500, mensagem: "Algo deu errado. Chame o atendente, por favor." };
  await s.abrir();
  await s.irAoProduto();
  s.errosDaRevisao = [erro, erro];
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await expect(page.locator(".aviso[role=alert]")).toHaveText("Estamos conferindo seu pedido. Um instante.");
  await s.passar(7_000);
  await expect(page.locator(".contas")).toContainText("R$ 30,00");
  s.errosDaRevisao = [erro, erro, erro];
  await page.getByRole("button", { name: "Mais", exact: true }).click();
  await s.passar(7_000);
  await expect(s.tela(FORA)).toBeVisible();
  await s.passar(16_000);
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
});

test("o servidor recusa o pedido: a tela mostra o motivo e não repete", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoProduto();
  s.errosDaRevisao = [{ status: 400, mensagem: "Observação: no máximo 140 letras." }];
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await expect(page.locator(".aviso[role=alert]")).toHaveText("Observação: no máximo 140 letras.");
  const antes = s.chamadas("revisar");
  await s.passar(12_000);
  expect(s.chamadas("revisar")).toBe(antes);
  await expect(s.tela("Seu pedido")).toBeVisible();
});

test("totem revogado: uma pergunta por minuto, não a cada 15 s", async ({ page }) => {
  const s = new ServidorImitado(page);
  s.revogado = true;
  await s.abrir();
  await expect(s.tela(FORA)).toBeVisible();
  // Toda pergunta ao servidor conta, também a batida (que fica numa lista à parte).
  const perguntas = () => s.pedidos.length + s.batidas.length;
  const antes = perguntas();
  await s.passar(180_000);
  // 3 minutos: 3 perguntas (antes eram 12). Folga de uma, pela hora em que a página abriu.
  expect(perguntas() - antes).toBeGreaterThanOrEqual(2);
  expect(perguntas() - antes).toBeLessThanOrEqual(4);
});
