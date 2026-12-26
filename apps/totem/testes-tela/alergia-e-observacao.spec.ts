import { expect, test, type Page } from "@playwright/test";
import { abrir, abrirProduto, irAoCardapio } from "./ajudas";
import { ServidorImitado } from "./servidor-imitado";

/** Alergia e observação na tela (defeito 13 da faxina). */
const digitar = (page: Page, letra: string, vezes: number) =>
  page
    .getByRole("group", { name: "Teclado" })
    .getByRole("button", { name: letra, exact: true })
    .evaluate(async (b: HTMLButtonElement, n) => {
      for (let i = 0; i < n; i++) {
        b.click();
        await new Promise((ok) => queueMicrotask(() => ok(null)));
      }
    }, vezes);

test("fonte real: a frase dos alérgenos que dependem da escolha faz sentido", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoProduto();
  await expect(page.locator(".alergenos-fonte")).toHaveText(
    "Informação cadastrada pela cozinha. Pode conter leite ou glúten, conforme a escolha. Tem alergia? Chame a equipe antes de pedir.",
  );
});

test("fonte real: a tela para de aceitar em 140 letras, avisa, e as 140 chegam inteiras ao servidor", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoProduto();
  await page.getByRole("button", { name: /Alguma observação/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "0 de 140 letras" })).toBeVisible();
  await digitar(page, "A", 138);
  await expect(page.getByRole("status").filter({ hasText: "138 de 140 letras" })).toBeVisible();
  await digitar(page, "B", 5);
  await expect(page.getByRole("status").filter({ hasText: "Não cabe mais: 140 letras" })).toBeVisible();
  // O texto inteiro e o teclado cabem na tela.
  const campo = page.locator(".campo-grande");
  expect(await campo.evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight)).toBe(true);
  await expect(page.getByRole("button", { name: "Salvar" })).toBeInViewport({ ratio: 1 });
  if (process.env.FOTOS_TOTEM) await page.screenshot({ path: `${process.env.FOTOS_TOTEM}/observacao-cheia.png` });
  await page.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await expect.poll(() => s.chamadas("revisar")).toBeGreaterThan(0);
  const itens = s.pedidos.find((p) => p.rota === "revisar")!.corpo!.itens as { observacao: string }[];
  expect(itens[0]!.observacao).toBe(`A${"a".repeat(137)}bb`);
});

test("com 'Sem ...' marcado cabem menos letras; e o 'Sem ...' que não cabe não é marcado calado", async ({ page }) => {
  await abrir(page);
  await irAoCardapio(page);
  await abrirProduto(page, "Cheddar E-MOTION Bacon");
  await page.getByRole("button", { name: "Sem picles" }).click();
  await page.getByRole("button", { name: /Alguma observação/ }).click();
  await digitar(page, "A", 200);
  // "Sem: Picles" e o ponto levam 13 das 140.
  await expect(page.getByRole("status").filter({ hasText: "Não cabe mais: 127 letras" })).toBeVisible();
  await page.getByRole("button", { name: "Salvar" }).click();
  const outro = page.getByRole("button", { name: "Sem barbecue" });
  await outro.click();
  await expect(page.getByRole("status").filter({ hasText: "Não cabe junto com a sua observação. Diminua o texto." })).toBeVisible();
  await expect(outro).toHaveAttribute("aria-pressed", "false");
  // Desmarcar sempre pode; e aí o outro cabe.
  await page.getByRole("button", { name: "Sem picles" }).click();
  await expect(page.getByRole("button", { name: "Sem picles" })).toHaveAttribute("aria-pressed", "false");
});
