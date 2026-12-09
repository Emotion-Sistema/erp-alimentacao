import { expect, test } from "@playwright/test";
import { entrar, loginDoCargo } from "./ajudas";
import { URL_LOJA } from "./playwright.config";

// Fora do ambiente de treino (aqui o servidor roda como a homologação; E24, decisão 0050): a tela Meu treino e as rotas
// do treino não existem (404, por HTTP), nenhuma tela tem a faixa e a loja diz que não é o treino.

test("fora do treino, /treino e /api/treino respondem 404 por HTTP, mesmo com a sessão de quem cuida da equipe", async ({ page }) => {
  await entrar(page, loginDoCargo("gerente"));
  const tela = await page.request.get("/treino");
  expect(tela.status()).toBe(404);
  for (const rota of ["/api/treino", "/api/treino/acompanhamento"]) expect((await page.request.get(rota)).status(), rota).toBe(404);
  const marcar = await page.request.post("/api/treino", { data: { tarefa: "gerente-hoje", feita: true }, headers: { origin: new URL(page.url()).origin } });
  expect(marcar.status()).toBe(404);
  await page.goto("/treino");
  await expect(page.getByTestId("faixa-treino")).toHaveCount(0);
});

test("fora do treino, a loja diz que não é o treino e não mostra a faixa", async ({ page }) => {
  const r = await page.request.get(`${URL_LOJA}/api/ambiente`);
  expect(await r.json()).toEqual({ treino: false });
  await page.goto(`${URL_LOJA}/`);
  await expect(page.locator("body")).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(page.getByTestId("faixa-treino")).toHaveCount(0);
  await expect(page).not.toHaveTitle(/^TREINO/);
});
