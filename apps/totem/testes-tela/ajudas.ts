import { expect, type Page } from "@playwright/test";

/** Relógio do navegador num dia fictício (a hora decide o turno na fonte fictícia). */
export const QUANDO = {
  manha: "2026-12-21T09:00:00-03:00",
  almoco: "2026-12-21T12:00:00-03:00",
  tarde: "2026-12-21T16:00:00-03:00",
  noite: "2026-12-21T19:30:00-03:00",
} as const;

/** Abre o totem com o relógio controlado pelo teste (inatividade, Pix de exemplo e volta ao descanso). */
export async function abrir(page: Page, opcoes: { quando?: keyof typeof QUANDO; busca?: string } = {}) {
  await page.clock.install({ time: new Date(QUANDO[opcoes.quando ?? "noite"]) });
  await page.goto(`/${opcoes.busca ?? ""}`);
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
}

export const tela = (page: Page) => page.locator(".totem");

/** Do descanso até o cardápio, comendo aqui (ou levando). */
export async function irAoCardapio(page: Page, modo: "Comer aqui" | "Levar" = "Comer aqui") {
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: new RegExp(`^${modo}`) }).click();
  await expect(page.getByRole("navigation", { name: "Categorias" })).toBeVisible();
}

/** Abre um produto do cardápio pelo nome. */
export async function abrirProduto(page: Page, nome: string) {
  await page.locator(".produto", { hasText: nome }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: nome })).toBeVisible();
}

/** Cardápio → produto simples → pedido. */
export async function pedirUmCheddar(page: Page) {
  await abrirProduto(page, "Cheddar E-MOTION Bacon");
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Seu pedido" })).toBeVisible();
}

/** Pedido → nome (pula) → como pagar → Pix. */
export async function irAoPix(page: Page) {
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Pular, só a senha" }).click();
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(page.getByRole("heading", { name: "Pague com Pix" })).toBeVisible();
}
