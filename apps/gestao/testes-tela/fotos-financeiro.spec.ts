import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, entrar, loginDoCargo, sql, voltarHorarioDaLoja } from "./ajudas";
import { BANCO } from "./playwright.config";

/**
 * Fotos de antes e depois das telas do aplicativo Financeiro (E21 parte 1, decisão 0044): Faturamento e Contas (e a gaveta
 * da origem e a do extrato, só no depois). Só roda quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-financeiro.spec.ts
 * Computador (1440), tablet (1280) e celular (390), no claro e no escuro. Antes das fotos, os dados fictícios do
 * financeiro (financeiro-dados.ts; no antes, sem o financeiro, as telas estão "em construção" e o passo é pulado).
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

test.beforeAll(() => {
  const raiz = join(import.meta.dirname, "..", "..", "..");
  if (!existsSync(join(raiz, "packages", "dominio", "src", "financeiro.ts"))) return;
  abrirLojaParaOTeste();
  try {
    execFileSync("pnpm", ["exec", "tsx", "apps/gestao/testes-tela/financeiro-dados.ts"], { cwd: raiz, env: { ...process.env, DATABASE_URL: BANCO }, stdio: "pipe" });
  } finally {
    voltarHorarioDaLoja();
  }
});

test("faturamento e contas do financeiro", async ({ page }) => {
  test.setTimeout(300_000);
  const login = loginDoCargo("financeiro");
  await entrar(page, login);
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = '${login}'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      const pasta = join(PASTA!, t.nome);
      mkdirSync(pasta, { recursive: true });
      await page.goto("/financeiro/faturamento");
      await expect(page.getByRole("heading", { level: 1, name: "Faturamento" })).toBeAttached();
      await foto(page, pasta, `faturamento-${tema}`);
      const numero = page.locator('.pn-numero[data-numero="faturamento"] button');
      if (await numero.count()) {
        await numero.click();
        await expect(page.getByTestId("itens-da-origem")).toBeVisible();
        await foto(page, pasta, `faturamento-origem-${tema}`, false);
        await page.keyboard.press("Escape");
      }
      await page.goto("/financeiro");
      await expect(page.getByRole("heading", { level: 1, name: "Contas" })).toBeAttached();
      await foto(page, pasta, `contas-${tema}`);
      const nome = page.getByRole("button", { name: /^Ver o extrato de / }).first();
      if (await nome.count()) {
        await nome.click();
        await expect(page.getByTestId("extrato")).toBeVisible();
        await foto(page, pasta, `contas-extrato-${tema}`, false);
        await page.keyboard.press("Escape");
      }
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = '${login}'`);
});
