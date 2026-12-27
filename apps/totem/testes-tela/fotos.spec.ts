import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { abrir, abrirProduto, confirmarMesa, escolherMesa, irAoCardapio, irAoPix, pedirUmCheddar } from "./ajudas";

/**
 * Fotos do totem no tamanho dele (1080 x 1920, em pé), para comparar com o protótipo
 * (cerebro/frentes/totens-prototipo). Só roda quando pedido:
 *   FOTOS_TOTEM=<pasta> pnpm teste:totem fotos.spec.ts
 */
const PASTA = process.env.FOTOS_TOTEM;
test.skip(!PASTA, "só com FOTOS_TOTEM=<pasta>");
test.describe.configure({ mode: "serial" });

async function foto(page: Page, nome: string) {
  mkdirSync(PASTA!, { recursive: true });
  // As telas entram com uma animação curta (0,28 s): espera ela terminar.
  await page.clock.runFor(1_500);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(PASTA!, `${nome}.png`) });
}

for (const quando of ["manha", "almoco", "tarde", "noite"] as const)
  test(`descanso: ${quando}`, async ({ page }) => {
    await abrir(page, { quando });
    await page.waitForFunction(() => [...document.images].every((i) => i.complete));
    await foto(page, `01-descanso-${quando}`);
  });

test("caminho do pedido (noite)", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await foto(page, "02-inicio");
  await page.getByRole("button", { name: /^Comer aqui/ }).click();
  await escolherMesa(page);
  await foto(page, "03-cardapio-noite");
  await abrirProduto(page, "Cheddar E-MOTION Bacon");
  await foto(page, "04-produto");
  await page.locator(".produto-tela").evaluate((e) => e.scrollTo(0, e.scrollHeight));
  await foto(page, "04b-produto-combina");
  await page.getByRole("region", { name: "Combina com" }).getByRole("button", { name: /Limonada suíça/ }).click(); // sobremesa nunca é sugerida (26/12/2026)
  await foto(page, "05-folha-combina-com");
  await page.getByRole("button", { name: "Não, obrigado" }).click();
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await abrirProduto(page, "Mr. Catra");
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await foto(page, "06-pedido");
  await page.getByRole("button", { name: "Continuar" }).click();
  for (const l of ["A", "N", "A"]) await page.getByRole("group", { name: "Teclado" }).getByRole("button", { name: l, exact: true }).click();
  await foto(page, "07-nome");
  await page.getByRole("group", { name: "Teclado" }).getByRole("button", { name: "Continuar" }).click();
  await confirmarMesa(page);
  await foto(page, "08-como-pagar");
  await page.getByRole("button", { name: /^Pix/ }).click();
  await foto(page, "09-pix");
  await page.clock.fastForward(11_000);
  await expect(page.getByRole("heading", { name: "Pedido confirmado!" })).toBeVisible();
  await foto(page, "10-confirmado");
});

test("levar, almoço e cozinha cheia", async ({ page }) => {
  await abrir(page, { quando: "almoco", busca: "?simular=cheia" });
  await irAoCardapio(page, "Levar");
  await foto(page, "11-cardapio-almoco-cozinha-cheia");
  await page.locator(".atalho-cartao", { hasText: "Monte seu executivo" }).click();
  await foto(page, "12-produto-executivo");
  await page.getByRole("button", { name: /^Picanha \(Premium\)/ }).click();
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await foto(page, "13-pedido-levar-talheres");
});

test("janelas e acessibilidade", async ({ page }) => {
  await abrir(page);
  await irAoCardapio(page);
  await pedirUmCheddar(page);
  await page.clock.fastForward(76_000);
  await foto(page, "14-inatividade");
  await page.getByRole("alertdialog").getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Chamar atendente" }).click();
  await foto(page, "15-chamar-atendente");
  await page.getByRole("button", { name: "Ok" }).click();
  await page.getByRole("button", { name: "Chamar atendente" }).click();
  await foto(page, "15b-ja-chamamos");
  await page.getByRole("button", { name: "Ok" }).click();
  await page.getByRole("button", { name: "Acessibilidade" }).click();
  await page.getByRole("button", { name: /Alto contraste/ }).click();
  await foto(page, "16-acessibilidade");
  await page.getByRole("button", { name: "Pronto" }).click();
  await page.getByRole("button", { name: "‹ Pedir mais" }).click();
  await foto(page, "17-alto-contraste-cardapio");
  await page.getByRole("button", { name: "Acessibilidade" }).click();
  await page.getByRole("button", { name: /Alto contraste/ }).click();
  await page.getByRole("button", { name: /Tela mais baixa/ }).click();
  await page.getByRole("button", { name: /Letra maior/ }).click();
  await page.getByRole("button", { name: "Pronto" }).click();
  await foto(page, "18-tela-mais-baixa-letra-maior");
});

test("telas de problema", async ({ page }) => {
  await abrir(page, { busca: "?simular=pixvence" });
  await irAoCardapio(page);
  await pedirUmCheddar(page);
  await irAoPix(page);
  for (let i = 0; i < 13; i++) {
    await page.clock.fastForward(70_000);
    const t = page.getByRole("heading", { name: "Pague com Pix" });
    if (await t.isVisible()) await t.click();
  }
  await expect(page.getByRole("heading", { name: "O tempo do Pix acabou" })).toBeVisible();
  await foto(page, "19-pix-vencido");
  await page.getByRole("button", { name: "Cancelar pedido" }).click();
  await foto(page, "20-cancelado");
  await abrir(page, { busca: "?simular=devolucao" });
  await irAoCardapio(page);
  await pedirUmCheddar(page);
  await irAoPix(page);
  await page.clock.fastForward(11_000);
  await foto(page, "21-devolucao");
  await page.goto("/?simular=semrede");
  await expect(page.getByRole("heading", { name: "Este totem está fora do ar agora" })).toBeVisible();
  await foto(page, "22-sem-internet");
});

// Mesa no Comer aqui (H90): escolher, confirmar antes de pagar, trocar e o confirmado com o número. Em dobro (nitidez).
test.describe("mesa (H90)", () => {
  test.use({ deviceScaleFactor: 2 });
  test("mesa: escolher, confirmar, trocar e confirmado", async ({ page }) => {
    await abrir(page);
    await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
    await foto(page, "m-01-inicio");
    await page.getByRole("button", { name: /^Comer aqui/ }).click();
    await foto(page, "m-02-escolher-mesa");
    await escolherMesa(page, 4);
    await pedirUmCheddar(page);
    await page.getByRole("button", { name: "Continuar" }).click();
    await page.getByRole("button", { name: "Pular, só a senha" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Sua mesa: 4. Está certo?" })).toBeVisible();
    await foto(page, "m-03-confirmar-mesa");
    await page.getByRole("button", { name: "Trocar mesa" }).click();
    await foto(page, "m-04-trocar-mesa");
    await escolherMesa(page, 9);
    await expect(page.getByRole("heading", { name: "Como você quer pagar?" })).toBeVisible();
    await page.getByRole("button", { name: /^Pix/ }).click();
    await page.clock.fastForward(11_000);
    await expect(page.getByRole("heading", { name: "Pedido confirmado!" })).toBeVisible();
    await foto(page, "m-05-confirmado-mesa-9");
  });
  test("bancada (H97): escolher e confirmar", async ({ page }) => {
    await abrir(page);
    await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
    await page.getByRole("button", { name: /^Comer aqui/ }).click();
    await page.getByRole("list", { name: "Mesas" }).getByRole("button", { name: "Bancada" }).click();
    await pedirUmCheddar(page);
    await page.getByRole("button", { name: "Continuar" }).click();
    await page.getByRole("button", { name: "Pular, só a senha" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Seu lugar: Bancada. Está certo?" })).toBeVisible();
    await foto(page, "m-06-confirmar-bancada");
    await page.getByRole("button", { name: "Trocar mesa" }).click();
    await foto(page, "m-07-grade-com-bancada");
  });
});
