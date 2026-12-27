import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { QUANDO } from "./ajudas";

/**
 * Fotos da senha pronta (T4): o painel da TV (1920 x 1080) e o "Acompanhe pelo celular" (390 x 844). Só roda quando
 * pedido:   FOTOS_TOTEM=<pasta> pnpm teste:totem fotos-painel.spec.ts
 */
const PASTA = process.env.FOTOS_TOTEM;
test.skip(!PASTA, "só com FOTOS_TOTEM=<pasta>");
test.describe.configure({ mode: "serial" });

async function foto(page: Page, nome: string) {
  mkdirSync(PASTA!, { recursive: true });
  await page.waitForFunction(() => [...document.images].every((i) => i.complete));
  // A senha nova entra em 0,9 s: espera terminar.
  // (A animação usa o relógio de verdade, não o do teste.)
  await page.clock.runFor(1_500);
  await page.waitForTimeout(1_200);
  await page.screenshot({ path: join(PASTA!, `${nome}.png`) });
}

test.describe("painel (TV)", () => {
  test.use({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
  test("painel", async ({ page, context }) => {
    await page.clock.install({ time: new Date(QUANDO.noite) });
    await page.goto("/painel");
    await expect(page.getByRole("region", { name: "Preparando" })).toBeVisible();
    await foto(page, "t4-01-painel");
    await page.clock.fastForward(11_000);
    await expect(page.getByRole("region", { name: "Pronto", exact: true }).locator('[data-senha="047"]')).toBeVisible();
    await foto(page, "t4-02-painel-047-pronta");
    await page.clock.fastForward(40_000);
    await foto(page, "t4-03-painel-mais-prontas");
    await context.setOffline(true);
    await page.clock.fastForward(3_500);
    await expect(page.getByRole("alert").filter({ hasText: "Sem conexão" })).toBeVisible();
    await foto(page, "t4-04-painel-sem-conexao");
    await context.setOffline(false);
  });
  // Ajuste automático dos cartões (H98/H99): poucas, médio, cheio e o caso extremo (páginas).
  for (const [nome, n] of [["poucas", 3], ["medio", 10], ["cheio", 30], ["extremo", 80]] as const)
    test(`painel: ajuste ${nome} (${n} em cada coluna)`, async ({ page }) => {
      await page.clock.install({ time: new Date(QUANDO.noite) });
      await page.goto(`/painel?senhas=${n}`);
      await expect(page.getByRole("region", { name: "Pronto", exact: true }).locator(".senha-tv").first()).toBeVisible();
      await foto(page, `t4-06-painel-ajuste-${nome}`);
    });
  // Ideia 28 (PR 5b): o símbolo do balcão (051 e 052) e o botão "Ligar som", antes e depois do toque.
  test("painel: balcão e som", async ({ page }) => {
    await page.clock.install({ time: new Date(QUANDO.noite) });
    await page.goto("/painel");
    await expect(page.getByRole("button", { name: "Ligar som" })).toBeVisible();
    await page.clock.fastForward(31_000);
    await expect(page.getByRole("region", { name: "Preparando" }).locator('[data-senha="052"]')).toBeVisible();
    await foto(page, "t4-07-painel-balcao-preparando");
    await page.getByRole("button", { name: "Ligar som" }).click();
    await expect(page.getByRole("button", { name: "Ligar som" })).toHaveCount(0);
    await page.clock.fastForward(87_000);
    await page.clock.fastForward(3_000);
    await expect(page.getByRole("region", { name: "Pronto", exact: true }).locator('[data-senha="052"]')).toBeVisible();
    await foto(page, "t4-08-painel-balcao-pronto-som-ligado");
  });
  // Outros tamanhos de TV (a tela é desenhada em 1920 x 1080 e encaixa por escala): HD e 4K.
  for (const [nome, width, height] of [["hd-1280x720", 1280, 720], ["4k-3840x2160", 3840, 2160]] as const)
    test(`painel: balcão na TV ${nome}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.clock.install({ time: new Date(QUANDO.noite) });
      await page.goto("/painel");
      // O roteiro de exemplo conta da hora em que a fonte nasce (depois que a página monta). Avançar antes disso começava o
      // roteiro DEPOIS do salto, e a 052 não chegava (falha só com FOTOS_TOTEM, 27/12/2026): espera a fila na tela primeiro.
      await expect(page.getByRole("region", { name: "Preparando" }).locator('[data-senha="048"]')).toBeVisible();
      await page.clock.fastForward(118_000);
      await page.clock.fastForward(3_000);
      await expect(page.getByRole("region", { name: "Pronto", exact: true }).locator('[data-senha="052"]')).toBeVisible();
      await foto(page, `t4-09-painel-balcao-${nome}`);
    });
  test("painel cheio", async ({ page }) => {
    await page.clock.install({ time: new Date(QUANDO.noite) });
    await page.goto("/painel?simular=cheio");
    await expect(page.getByRole("region", { name: "Preparando" })).toBeVisible();
    await foto(page, "t4-05-painel-cheio");
  });
});

test.describe("acompanhe (celular)", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  for (const etapa of ["recebido", "preparando", "pronto", "retirado"] as const)
    test(`acompanhe: ${etapa}`, async ({ page }) => {
      await page.clock.install({ time: new Date(QUANDO.noite) });
      await page.goto(`/acompanhe/exemplo-7Qm2xV9cLp4RtZ8a?etapa=${etapa}`);
      await expect(page.getByLabel(/^Senha \d{3}$/)).toBeVisible();
      await foto(page, `t4-1${["recebido", "preparando", "pronto", "retirado"].indexOf(etapa)}-acompanhe-${etapa}`);
    });
  // O código de exemplo é Comer aqui; Levar pelo `?modo=levar`.
  for (const etapa of ["pronto", "retirado"] as const)
    test(`acompanhe levar: ${etapa}`, async ({ page }) => {
      await page.clock.install({ time: new Date(QUANDO.noite) });
      await page.goto(`/acompanhe/exemplo-7Qm2xV9cLp4RtZ8a?modo=levar&etapa=${etapa}`);
      await expect(page.getByLabel(/^Senha \d{3}$/)).toBeVisible();
      await foto(page, `t4-1${etapa === "pronto" ? 5 : 6}-acompanhe-levar-${etapa}`);
    });
  test("acompanhe: não encontrado", async ({ page }) => {
    await page.goto("/acompanhe/abc");
    await expect(page.getByRole("heading", { name: "Não encontramos este pedido" })).toBeVisible();
    await page.screenshot({ path: join(PASTA!, "t4-14-acompanhe-nao-encontrado.png") });
  });
});
