import { expect, test } from "@playwright/test";
import { consultar, entrar } from "./ajudas";

/**
 * As telas do caixa com o turno da aba (Motoboys, Receber, Conta do funcionário) só leem o caixa (`/api/caixa`) para quem tem
 * `caixa.operar` (revisão do PR 795, L1): para o gerente, que não opera caixa, a leitura seria recusada e a recusa ficaria
 * gravada na auditoria, que nunca se apaga. Só dados fictícios.
 */
test.use({ viewport: { width: 1280, height: 900 } });

test("o gerente abre Motoboys: a tela não lê o caixa e nenhuma recusa vai para a auditoria; o caixa abre e a tela lê", async ({ page, browser }) => {
  const ultima = Number(consultar("SELECT coalesce(max(id), 0) FROM auditoria"));
  const leituras: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/caixa") leituras.push(r.method());
  });
  await entrar(page, "gerente");
  await page.waitForTimeout(500);
  leituras.length = 0;
  await page.goto("/caixa/motoboys");
  await expect(page.getByTestId("prestacao-de-contas")).toBeVisible();
  await page.waitForTimeout(1500);
  expect(leituras).toEqual([]);
  expect(
    consultar(`SELECT count(*) FROM auditoria a JOIN usuario u ON u.id = a.usuario_id WHERE a.id > ${ultima} AND u.login = 'gerente' AND a.acao = 'caixa.operar' AND a.resultado = 'recusado'`),
  ).toBe("0");

  // O caixa (que opera caixa) abre a mesma tela: ela lê o caixa, para guardar o turno da aba.
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const caixa = await ctx.newPage();
  const lidas: string[] = [];
  caixa.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/caixa") lidas.push(r.method());
  });
  await entrar(caixa, "caixa");
  // Só as leituras desta tela (a tela de início do caixa também lê).
  await caixa.waitForTimeout(500);
  lidas.length = 0;
  await caixa.goto("/caixa/motoboys");
  await expect(caixa.getByTestId("prestacao-de-contas")).toBeVisible();
  await expect.poll(() => lidas.length).toBeGreaterThan(0);
  await ctx.close();
});
