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

/** Mesa que os testes escolhem no Comer aqui (as de exemplo vão de 1 a 11). */
export const MESA_DOS_TESTES = 4;

/** "Em qual mesa você está?" (H90): toca no número e segue. */
export async function escolherMesa(page: Page, numero = MESA_DOS_TESTES) {
  await expect(page.getByRole("heading", { level: 1, name: "Em qual mesa você está?" })).toBeVisible();
  await page.getByRole("list", { name: "Mesas" }).getByRole("button", { name: new RegExp(`^Mesa ${numero}( |$)`) }).click();
}

/** No início: "Comer aqui" e a mesa (H90), até o cardápio. */
export async function comerAqui(page: Page, numero = MESA_DOS_TESTES) {
  await page.getByRole("button", { name: /^Comer aqui/ }).click();
  await escolherMesa(page, numero);
  await expect(page.getByRole("navigation", { name: "Categorias" })).toBeVisible();
}

/** Do descanso até o cardápio, comendo aqui (com a mesa) ou levando. */
export async function irAoCardapio(page: Page, modo: "Comer aqui" | "Levar" = "Comer aqui") {
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  if (modo === "Comer aqui") return comerAqui(page);
  await page.getByRole("button", { name: /^Levar/ }).click();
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

/** Pedido → nome (pula) → mesa confirmada (só no Comer aqui, H90) → como pagar → Pix. */
export async function irAoPix(page: Page, modo: "aqui" | "levar" = "aqui") {
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Pular, só a senha" }).click();
  if (modo === "aqui") await confirmarMesa(page);
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(page.getByRole("heading", { name: "Pague com Pix" })).toBeVisible();
}

/** "Sua mesa: N. Está certo?" (H90): Sim. */
export async function confirmarMesa(page: Page, numero = MESA_DOS_TESTES) {
  await expect(page.getByRole("heading", { level: 1, name: `Sua mesa: ${numero}. Está certo?` })).toBeVisible();
  await page.getByRole("button", { name: "Sim", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Como você quer pagar?" })).toBeVisible();
}

/**
 * Para o relógio da página: daqui em diante ele só anda quando o teste manda (`clock.runFor`, `passar`). Com a máquina lenta, o
 * relógio que corre sozinho põe as esperas da tela (a nova tentativa em 5 s, a consulta da conta de 5 em 5 s, o aviso de 2,2 s)
 * fora do ponto que o teste espera. A pausa fica um pouco à frente da hora da página (como em painel-servidor.spec.ts); se a
 * máquina demorar e esse ponto ficar no passado, tenta de novo.
 */
export async function pararORelogio(page: Page) {
  for (let vez = 0; ; vez++) {
    try {
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 200);
      return;
    } catch (e) {
      if (vez >= 4 || !/to the past/.test(String(e))) throw e;
    }
  }
}
