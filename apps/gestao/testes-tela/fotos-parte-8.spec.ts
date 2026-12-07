import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { entrar, sql } from "./ajudas";

/**
 * Fotos de antes e depois da parte 8 do layout novo (decisão 0042): Configurações num lugar só. Só roda quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-8.spec.ts
 * Computador (1440), tablet (1280) e celular (390), no claro e no escuro, com o gerente (que abre todas as seções e vê o
 * desconto de funcionário só para leitura). As fotos usam os endereços antigos, que na versão nova levam à seção e ao
 * bloco certos; assim o "antes" e o "depois" têm o mesmo nome. A versão nova ganha mais três fotos (a barra "Alterações
 * não salvas", a busca e o menu de seções no celular).
 */
const PASTA = process.env.FOTOS_LAYOUT;
test.skip(!PASTA, "só com FOTOS_LAYOUT=<pasta>");
test.describe.configure({ mode: "serial" });

const TAMANHOS = [
  { nome: "computador", width: 1440, height: 900 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "celular", width: 390, height: 844 },
] as const;

/** Cada tela antiga e o que esperar nela (o mesmo texto ou data-testid nas duas versões). */
const TELAS: { nome: string; caminho: string; espera: (p: Page) => ReturnType<Page["getByTestId"]> }[] = [
  { nome: "caixa", caminho: "/ajustes-do-caixa", espera: (p) => p.getByTestId("limite-gaveta") },
  { nome: "horarios", caminho: "/cadastros/horarios", espera: (p) => p.getByTestId("semana-da-loja") },
  { nome: "turnos", caminho: "/turnos", espera: (p) => p.getByTestId("margem-minutos") },
  { nome: "tipos-producao", caminho: "/cadastros/tipos-producao", espera: (p) => p.getByTestId("ajustes-da-estimativa") },
  { nome: "estacoes", caminho: "/estacoes", espera: (p) => p.getByText("Estações da cozinha").first() },
  { nome: "precos-site", caminho: "/site/precos", espera: (p) => p.getByTestId("preco-inicio") },
];

async function foto(page: Page, pasta: string, nome: string) {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(pasta, `${nome}.png`), fullPage: true });
}

test("configurações: caixa, loja e horários, cozinha e previsão, cardápio e site", async ({ page }) => {
  test.setTimeout(300_000);
  await entrar(page, "gerente");
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'gerente'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      const pasta = join(PASTA!, t.nome);
      mkdirSync(pasta, { recursive: true });
      for (const tela of TELAS) {
        await page.goto(tela.caminho);
        await expect(page.getByTestId("cargo-ativo")).toBeVisible();
        await expect(tela.espera(page)).toBeVisible();
        await foto(page, pasta, `${tela.nome}-${tema}`);
      }

      // Só na versão nova: a barra "Alterações não salvas", a busca e o menu de seções.
      if ((await page.getByTestId("configuracoes").count()) === 0) continue;
      await page.goto("/configuracoes?secao=caixa");
      const limite = page.getByTestId("limite-gaveta");
      await expect(limite).toBeVisible();
      const antes = await limite.inputValue();
      await limite.fill("650,00");
      await expect(page.getByTestId("barra-nao-salvas")).toBeVisible();
      await page.screenshot({ path: join(pasta, `barra-nao-salvas-${tema}.png`) });
      await limite.fill(antes);
      await expect(page.getByTestId("barra-nao-salvas")).toBeHidden();
      await page.getByRole("searchbox", { name: "Buscar configuração" }).fill("tolerância");
      await page.waitForTimeout(200);
      await foto(page, pasta, `busca-${tema}`);
      await page.getByRole("searchbox", { name: "Buscar configuração" }).fill("");
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'gerente'`);
});
