import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { entrar, sql } from "./ajudas";

/**
 * Fotos de antes e depois da parte 11a do layout novo (decisão 0042): os cadastros (Ingredientes, Adicionais,
 * Categorias, Embalagens, Fornecedores e Importar planilha). Só roda quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-11a.spec.ts
 * Computador (1440), tablet (1280) e celular (390), no claro e no escuro, com o gerente. As mesmas fotos nas duas
 * versões: a lista e um cadastro aberto (antes, o "Editar" de cada tela; agora, a gaveta). Na importação, a tela com a
 * planilha de exemplo conferida.
 */
const PASTA = process.env.FOTOS_LAYOUT;
test.skip(!PASTA, "só com FOTOS_LAYOUT=<pasta>");
test.describe.configure({ mode: "serial" });

const TAMANHOS = [
  { nome: "computador", width: 1440, height: 900 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "celular", width: 390, height: 844 },
] as const;

const TELAS = [
  { id: "ingredientes", caminho: "/cadastros", abrir: "Editar Farinha de trigo", espera: "Ovo" },
  { id: "adicionais", caminho: "/cadastros/adicionais", abrir: "Editar Turbine seu lanche", espera: "Ponto da carne" },
  { id: "categorias", caminho: "/cadastros/categorias", abrir: "Editar Almoço", espera: "Cafeteria" },
  { id: "embalagens", caminho: "/cadastros/embalagens", abrir: "Editar Saco 25 kg", espera: "Embalagens" },
  { id: "fornecedores", caminho: "/cadastros/fornecedores", abrir: "Editar Atacado Exemplo (fictício)", espera: "Atacado Exemplo (fictício)" },
] as const;

async function foto(page: Page, pasta: string, nome: string, inteira = true) {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(pasta, `${nome}.png`), fullPage: inteira });
}

test("cadastros: lista e cadastro aberto, mais a importação", async ({ page }) => {
  test.setTimeout(600_000);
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
        await page.waitForLoadState("networkidle");
        await expect(page.getByText(tela.espera).first()).toBeAttached();
        await foto(page, pasta, `${tela.id}-lista-${tema}`);
        const botao = page.getByRole("button", { name: tela.abrir, exact: true }).first();
        // No celular antigo das embalagens os corredores começam fechados: abre o dos sacos.
        if (!(await botao.isVisible())) {
          const corredor = page.getByRole("button", { name: /^Sacos/ });
          if (await corredor.count()) await corredor.first().click();
        }
        await botao.waitFor({ state: "visible" });
        await botao.click();
        // Antes: janela, painel ou o formulário na própria página. Agora: a gaveta.
        await page.waitForTimeout(500);
        const aberta = (await page.locator("dialog[open]").count()) > 0;
        await foto(page, pasta, `${tela.id}-aberto-${tema}`, !aberta);
        if (aberta) await page.keyboard.press("Escape");
      }
      await page.goto("/cadastros/importar?tipo=produtos");
      await expect(page.getByRole("heading", { name: "Importar planilha", level: 1 })).toBeAttached();
      await foto(page, pasta, `importar-inicio-${tema}`);
      await page.getByLabel("Arquivo da planilha").setInputFiles(join(import.meta.dirname, "arquivos", "produtos-com-erros.csv"));
      await expect(page.getByTestId("resumo-da-conferencia")).toBeVisible();
      await foto(page, pasta, `importar-conferida-${tema}`);
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'gerente'`);
});
