import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { entrar, sql } from "./ajudas";
import { BANCO } from "./playwright.config";

/**
 * Fotos de antes e depois da parte 10 do layout novo (decisão 0042): Relatório de vendas (novo) e as telas de
 * painel Custos do estoque, Consumo dos funcionários e Faturamento. Só roda quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-10.spec.ts
 * Computador (1440), tablet (1280) e celular (390), no claro e no escuro. Antes das fotos, o movimento fictício do
 * `pnpm banco:semente` (5 semanas de vendas). O Relatório de vendas só existe no depois (no antes, a foto é pulada).
 */
const PASTA = process.env.FOTOS_LAYOUT;
test.skip(!PASTA, "só com FOTOS_LAYOUT=<pasta>");
test.describe.configure({ mode: "serial" });

const TAMANHOS = [
  { nome: "computador", width: 1440, height: 900 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "celular", width: 390, height: 844 },
] as const;

async function foto(page: Page, pasta: string, nome: string, inteira = true) {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(pasta, `${nome}.png`), fullPage: inteira });
}

let comMovimento = false;
function movimentoDeExemplo() {
  if (comMovimento) return;
  execFileSync("pnpm", ["exec", "tsx", "packages/dominio/src/semente-cli.ts"], { cwd: join(import.meta.dirname, "..", "..", ".."), env: { ...process.env, DATABASE_URL: BANCO }, stdio: "pipe" });
  comMovimento = true;
}

async function emCadaTamanho(page: Page, login: string, fazer: (pasta: string, tema: string, tamanho: string) => Promise<void>) {
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = '${login}'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      const pasta = join(PASTA!, t.nome);
      mkdirSync(pasta, { recursive: true });
      await fazer(pasta, tema, t.nome);
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = '${login}'`);
}

test("relatório de vendas: sócio investidor (7 dias e o detalhe) e gerente (hoje)", async ({ page }) => {
  test.setTimeout(300_000);
  movimentoDeExemplo();
  await entrar(page, "dono", true);
  const r = await page.goto("/relatorios/vendas?periodo=7dias");
  if (r?.status() === 404) test.skip(true, "o Relatório de vendas ainda não existe nesta versão");
  await emCadaTamanho(page, "dono", async (pasta, tema) => {
    await page.goto("/relatorios/vendas?periodo=7dias");
    await expect(page.getByTestId("relatorio-vendas")).toBeVisible();
    await foto(page, pasta, `relatorio-7dias-socio-${tema}`);
    await page.locator('.pn-numero[data-numero="vendas"] button').click();
    await expect(page.getByTestId("detalhe")).toBeVisible();
    await foto(page, pasta, `relatorio-detalhe-${tema}`, false);
    await page.getByTestId("detalhe").getByRole("button", { name: "Fechar", exact: true }).click();
    await page.goto("/relatorios/vendas?periodo=mes");
    await expect(page.getByTestId("relatorio-vendas")).toHaveAttribute("data-periodo", "mes");
    await foto(page, pasta, `relatorio-mes-socio-${tema}`);
  });
  await page.context().clearCookies();
  await entrar(page, "gerente");
  await emCadaTamanho(page, "gerente", async (pasta, tema) => {
    await page.goto("/relatorios/vendas");
    await expect(page.getByTestId("relatorio-vendas")).toBeVisible();
    await foto(page, pasta, `relatorio-hoje-gerente-${tema}`);
  });
});

test("custos do estoque e consumo dos funcionários (gerente) e faturamento (sócio investidor)", async ({ page }) => {
  test.setTimeout(300_000);
  movimentoDeExemplo();
  await entrar(page, "gerente");
  await emCadaTamanho(page, "gerente", async (pasta, tema) => {
    await page.goto("/estoque/custos");
    await expect(page.getByTestId("relatorio-perdas")).toBeVisible();
    await foto(page, pasta, `custos-${tema}`);
    await page.goto("/consumo-funcionarios");
    await expect(page.getByRole("heading", { name: "Consumo dos funcionários", exact: true })).toBeAttached();
    await foto(page, pasta, `consumo-${tema}`);
  });
  await page.context().clearCookies();
  await entrar(page, "dono", true);
  await emCadaTamanho(page, "dono", async (pasta, tema) => {
    await page.goto("/financeiro/faturamento");
    await foto(page, pasta, `faturamento-${tema}`);
  });
});
