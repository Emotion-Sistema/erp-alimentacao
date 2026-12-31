import { expect, test } from "@playwright/test";
import { aguardarInicio, SENHA } from "./ajudas";

/**
 * A marca `data-js="pronto"` do formulário de entrada (o helper `entrar` espera por ela antes de tocar em Entrar; PR do
 * achado do PR 784): ela só aparece quando o JavaScript carregou e o toque já vai para o React. Antes dela, o toque manda o
 * formulário pelo jeito do navegador (`/entrar?sem-js=1`), nada entra e a página pede para entrar de novo. Só dados fictícios.
 */
test.use({ viewport: { width: 1280, height: 900 } });

test("sem JavaScript, o formulário não tem a marca (e o aviso pede para entrar de novo)", async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  await page.goto("/entrar");
  await expect(page.getByLabel("Usuário")).toBeVisible();
  await expect(page.locator("form[data-js]")).toHaveCount(0);
  await page.getByLabel("Usuário").fill("gerente");
  await page.getByLabel("Senha").fill(SENHA);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL("**/entrar?sem-js=1");
  await expect(page.getByTestId("entrar-sem-js")).toHaveText("A página ainda não tinha terminado de carregar e nada foi enviado. Espere um instante e entre de novo.");
  await ctx.close();
});

test("com o JavaScript atrasado: a marca só aparece depois de ele carregar; esperando por ela, entrar funciona", async ({ page }) => {
  // Os pedaços de JavaScript chegam 1,5 s depois do HTML (a máquina cheia, a internet lenta).
  let soltar!: () => void;
  const solta = new Promise<void>((ok) => (soltar = ok));
  await page.route("**/_next/static/chunks/**", async (r) => {
    await solta;
    await r.continue();
  });
  const navegacoes: string[] = [];
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame()) navegacoes.push(new URL(f.url()).pathname + new URL(f.url()).search);
  });
  await page.goto("/entrar", { waitUntil: "commit" });
  await expect(page.getByLabel("Usuário")).toBeVisible();
  // O HTML já está na tela, mas o JavaScript não: sem a marca.
  await page.waitForTimeout(1500);
  await expect(page.locator("form[data-js]")).toHaveCount(0);
  soltar();
  await expect(page.locator('form[data-js="pronto"]')).toBeAttached();
  await page.getByLabel("Usuário").fill("gerente");
  await page.getByLabel("Senha").fill(SENHA);
  await page.getByRole("button", { name: "Entrar" }).click();
  await aguardarInicio(page);
  expect(navegacoes.some((n) => n.includes("sem-js"))).toBe(false);
});
