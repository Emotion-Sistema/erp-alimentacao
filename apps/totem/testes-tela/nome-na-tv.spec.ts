import { expect, test, type Page } from "@playwright/test";
import { ServidorImitado } from "./servidor-imitado";

/**
 * Nome na TV só por escolha (plano "senha para todo pedido", PR 3; decisão D7 do responsável, 26/12/2026), com a fonte REAL e
 * o servidor imitado, no tamanho do totem (1080 x 1920): na tela do nome, "Mostrar meu primeiro nome na TV" começa desmarcada
 * e desligada sem o nome; marcada, o "Pagar" leva o sim; sem marcar, "Pular, só a senha" ou apagando o nome, não leva. A
 * tela inteira continua cabendo (o teclado e o Continuar à vista). O que a TV recebe é testado contra o banco
 * (packages/dominio/testes/nome-na-tv.teste.ts).
 */

const opcao = (page: Page) => page.getByRole("button", { name: /^Mostrar meu primeiro nome na TV/ });
const teclar = async (page: Page, texto: string) => {
  const teclado = page.getByRole("group", { name: "Teclado" });
  for (const l of texto.toUpperCase()) await teclado.getByRole("button", { name: l === " " ? "espaço" : l, exact: true }).click();
};
/** Do descanso até a tela do nome (para levar). */
async function irAoNome(s: ServidorImitado) {
  await s.abrir();
  await s.irAoProduto();
  await s.page.getByRole("button", { name: /^Adicionar · / }).click();
  await s.page.getByRole("button", { name: /Ver pedido/ }).click();
  await s.page.getByRole("button", { name: "Continuar" }).click();
  await expect(s.tela("Como podemos te chamar?")).toBeVisible();
}
const corpoDoPagar = (s: ServidorImitado) => s.pedidos.find((p) => p.rota === "pagar")!.corpo!;

test("começa desmarcada e desligada sem o nome; com o nome e marcada, o Pagar leva o sim e o nome", async ({ page }) => {
  const s = new ServidorImitado(page);
  await irAoNome(s);
  await expect(opcao(page)).toHaveAttribute("aria-pressed", "false");
  await expect(opcao(page)).toBeDisabled();
  await expect(page.getByText("Na TV, só a senha, a não ser que você escolha abaixo.")).toBeVisible();
  await teclar(page, "Ana Maria");
  await expect(page.getByLabel("Seu nome")).toHaveText("Ana Maria");
  await expect(opcao(page)).toBeEnabled();
  await expect(opcao(page)).toHaveAttribute("aria-pressed", "false");
  await opcao(page).click();
  await expect(opcao(page)).toHaveAttribute("aria-pressed", "true");
  // Tudo à vista no totem: a opção, o teclado e o Continuar cabem na tela.
  for (const alvo of [opcao(page), page.getByRole("group", { name: "Teclado" }).getByRole("button", { name: "Continuar" })]) await expect(alvo).toBeInViewport({ ratio: 1 });
  await page.getByRole("group", { name: "Teclado" }).getByRole("button", { name: "Continuar" }).click();
  await expect(s.tela("Como você quer pagar?")).toBeVisible();
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(s.tela("Pague com Pix")).toBeVisible();
  expect(corpoDoPagar(s)).toMatchObject({ nome: "Ana Maria", nomeNaTv: true });
});

test("com o nome e sem marcar: o Pagar leva o nome sem o sim (só a senha na TV)", async ({ page }) => {
  const s = new ServidorImitado(page);
  await irAoNome(s);
  await teclar(page, "Bruno");
  await page.getByRole("group", { name: "Teclado" }).getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(s.tela("Pague com Pix")).toBeVisible();
  expect(corpoDoPagar(s).nome).toBe("Bruno");
  expect(corpoDoPagar(s)).not.toHaveProperty("nomeNaTv");
});

test("marcou e apagou o nome, ou marcou e tocou em 'Pular, só a senha': o sim não vai", async ({ page }) => {
  const s = new ServidorImitado(page);
  await irAoNome(s);
  await teclar(page, "Cy");
  await opcao(page).click();
  await expect(opcao(page)).toHaveAttribute("aria-pressed", "true");
  const apagar = page.getByRole("button", { name: "Apagar" });
  await apagar.click();
  await apagar.click();
  await expect(opcao(page)).toBeDisabled();
  await expect(opcao(page)).toHaveAttribute("aria-pressed", "false");
  // Escreveu outro nome: a escolha de antes não volta sozinha. Marca de novo e toca em "Pular, só a senha": nem nome, nem sim.
  await teclar(page, "Davi");
  await expect(opcao(page)).toHaveAttribute("aria-pressed", "false");
  await opcao(page).click();
  await expect(opcao(page)).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Pular, só a senha" }).click();
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(s.tela("Pague com Pix")).toBeVisible();
  expect(corpoDoPagar(s)).not.toHaveProperty("nome");
  expect(corpoDoPagar(s)).not.toHaveProperty("nomeNaTv");
});
