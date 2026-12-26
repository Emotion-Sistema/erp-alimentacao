import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { entrar, sql } from "./ajudas";
import { BANCO } from "./playwright.config";

/**
 * Fotos de antes e depois do layout novo da gestão (decisão 0042). Só roda quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-do-layout.spec.ts
 * Tira as telas combinadas em computador (1440), tablet (1280) e celular (390), no claro e no escuro.
 * Depois: pnpm exec tsx scripts/comparar-telas.ts <antes> <depois> <saida.html>
 */
const PASTA = process.env.FOTOS_LAYOUT;
test.skip(!PASTA, "só com FOTOS_LAYOUT=<pasta>");
test.describe.configure({ mode: "serial" });

const TAMANHOS = [
  { nome: "computador", width: 1440, height: 900 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "celular", width: 390, height: 844 },
] as const;

async function fotografar(page: Page, login: string, telas: { nome: string; caminho: string }[]) {
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = '${login}'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      for (const tela of telas) {
        await page.goto(tela.caminho);
        await expect(page.getByTestId("cargo-ativo")).toBeVisible();
        await page.waitForLoadState("networkidle");
        const pasta = join(PASTA!, t.nome);
        mkdirSync(pasta, { recursive: true });
        await page.screenshot({ path: join(pasta, `${tela.nome}-${tema}.png`) });
      }
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = '${login}'`);
}

test("sócio investidor: tela inicial, Produtos e Fechamentos do caixa", async ({ page }) => {
  await entrar(page, "dono", true);
  await fotografar(page, "dono", [
    { nome: "inicio", caminho: "/" },
    { nome: "produtos", caminho: "/cadastros/produtos" },
    { nome: "fechamentos", caminho: "/fechamentos-do-caixa" },
  ]);
});

// Parte 2 (tela Hoje): o sócio investidor vê tudo; o gerente (não sócio) fica sem o financeiro do mês.
// Só esta parte: FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-do-layout.spec.ts -g "tela Hoje"
// Antes das fotos, o movimento fictício do `pnpm banco:semente` (vendas, fechamento, caixa aberto, estoque).
let comMovimento = false;
function movimentoDeExemplo() {
  if (comMovimento) return;
  execFileSync("pnpm", ["exec", "tsx", "packages/dominio/src/semente-cli.ts"], { cwd: join(import.meta.dirname, "..", "..", ".."), env: { ...process.env, DATABASE_URL: BANCO }, stdio: "pipe" });
  comMovimento = true;
}

test("tela Hoje: sócio investidor", async ({ page }) => {
  movimentoDeExemplo();
  await entrar(page, "dono", true);
  await fotografar(page, "dono", [{ nome: "hoje-socio-investidor", caminho: "/" }]);
});

test("tela Hoje: gerente", async ({ page }) => {
  movimentoDeExemplo();
  await entrar(page, "gerente");
  await fotografar(page, "gerente", [{ nome: "hoje-gerente", caminho: "/" }]);
});

test("caixa: início do turno", async ({ page }) => {
  await entrar(page, "caixa");
  await fotografar(page, "caixa", [{ nome: "caixa", caminho: "/caixa" }]);
});

// Aparelho liberado pelo QR do sócio (decisão 0075): Configurações, Aparelhos, Minha conta (o bloco "Liberar um aparelho
// novo") e a tela de entrada (o botão "Tenho um código de liberação"), antes e depois, no claro e no escuro.
// Só esta parte: FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-do-layout.spec.ts -g "aparelhos"
test("aparelhos: Configurações, Minha conta e a entrada", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await fotografar(page, "gerente.geral", [
    { nome: "aparelhos", caminho: "/configuracoes?secao=aparelhos" },
    { nome: "minha-conta-socio", caminho: "/minha-conta" },
  ]);
  // A entrada não tem sessão nem tema da pessoa: segue o tema do aparelho.
  await page.context().clearCookies();
  for (const tema of ["claro", "escuro"] as const) {
    await page.emulateMedia({ colorScheme: tema === "claro" ? "light" : "dark" });
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      await page.goto("/entrar");
      await expect(page.getByRole("heading", { name: "Entrar", level: 1 })).toBeVisible();
      await page.waitForLoadState("networkidle");
      const pasta = join(PASTA!, t.nome);
      mkdirSync(pasta, { recursive: true });
      await page.screenshot({ path: join(pasta, `entrada-${tema}.png`) });
    }
  }
});
