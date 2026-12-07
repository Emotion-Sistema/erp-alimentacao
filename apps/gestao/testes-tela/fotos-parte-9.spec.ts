import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { entrar, sql } from "./ajudas";

/**
 * Fotos de antes e depois da parte 9 do layout novo (decisão 0042): Funcionários e cargos. Só roda quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-9.spec.ts
 * Computador (1440), tablet (1280) e celular (390), no claro e no escuro, com o gerente. As mesmas fotos nas duas
 * versões: a lista e a pessoa aberta (antes, o "Gerenciar" da linha; agora, a gaveta, na aba Cargos). A versão nova ganha
 * a aba Cargos (a tabela "Pode / Não pode"), que não existia.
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

test("funcionários: lista, pessoa aberta e a aba Cargos", async ({ page }) => {
  test.setTimeout(300_000);
  await entrar(page, "gerente");
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'gerente'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      const pasta = join(PASTA!, t.nome);
      mkdirSync(pasta, { recursive: true });
      await page.goto("/funcionarios");
      await expect(page.getByTestId("cargo-ativo")).toBeVisible();
      const linha = page.getByTestId("linha-caixa");
      await expect(linha).toBeVisible();
      await foto(page, pasta, `lista-${tema}`);

      const antiga = (await page.locator("details.acoes").count()) > 0;
      if (antiga) {
        await linha.getByText("Gerenciar Teste caixa").click();
        await foto(page, pasta, `pessoa-${tema}`);
        continue;
      }
      await linha.getByRole("button", { name: "Abrir Teste caixa" }).click();
      const gaveta = page.getByTestId("gaveta-da-pessoa");
      await expect(gaveta).toBeVisible();
      await gaveta.getByRole("tab", { name: "Cargos" }).click();
      await foto(page, pasta, `pessoa-${tema}`, false);
      await gaveta.getByRole("tab", { name: "Dados" }).click();
      await foto(page, pasta, `pessoa-dados-${tema}`, false);
      await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();

      // Só na versão nova: a aba Cargos.
      await page.goto("/funcionarios?aba=cargos");
      await expect(page.getByRole("heading", { name: "Permissões por cargo" })).toBeVisible();
      await foto(page, pasta, `cargos-${tema}`);
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'gerente'`);
});
