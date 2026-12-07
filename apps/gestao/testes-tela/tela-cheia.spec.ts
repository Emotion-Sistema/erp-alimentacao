import { expect, test } from "@playwright/test";
import { entrar } from "./ajudas";

// Tela cheia (18/11/2026): o navegador sai da tela cheia quando a página recarrega inteira.
// Abrir um aplicativo pelo lançador e trocar de cargo não podem recarregar a página.

const naoRecarregou = async (page: import("@playwright/test").Page) =>
  expect(
    await page.evaluate(
      () => (window as unknown as { __mesmaPagina?: boolean }).__mesmaPagina,
    ),
  ).toBe(true);

test("abrir um aplicativo pelo lançador não recarrega a página", async ({
  page,
}) => {
  await entrar(page, "gerente");
  await expect(page.getByTestId("tela-hoje")).toBeVisible();
  await page.evaluate(
    () =>
      ((window as unknown as { __mesmaPagina: boolean }).__mesmaPagina = true),
  );
  await page
    // Tela Hoje do gerente (decisão 0042, parte 2): o atalho "Produção" do bloco Cozinha agora.
    .getByTestId("bloco-cozinha")
    .getByRole("link", { name: "Produção" })
    .click();
  await page.waitForURL("**/producao");
  await naoRecarregou(page);
});
