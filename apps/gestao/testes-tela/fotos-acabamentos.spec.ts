import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * Fotos de antes e depois da segunda conferência do layout novo (decisão 0042, seção "Segunda conferência"). Só roda
 * quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-acabamentos.spec.ts
 * Computador (1440) e celular (390), no claro e no escuro (o tema da pessoa, decisão 0030), das telas mexidas. Rode na
 * main (antes) e na branch (depois), com o mesmo banco de tela; depois
 *   pnpm exec tsx scripts/comparar-telas.ts <antes> <depois> <saida.html>
 * Cada cena que falhar entra na lista do fim (a foto das outras continua).
 */
const PASTA = process.env.FOTOS_LAYOUT;
test.skip(!PASTA, "só com FOTOS_LAYOUT=<pasta>");
test.describe.configure({ mode: "serial" });

const TAMANHOS = [
  { nome: "computador", width: 1440, height: 900 },
  { nome: "celular", width: 390, height: 844 },
] as const;
type Tamanho = (typeof TAMANHOS)[number]["nome"];
type Cena = { nome: string; inteira?: boolean; abrir: (page: Page, tamanho: Tamanho) => Promise<void> };

const falhas: string[] = [];

async function esperar(page: Page) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
}

async function fotografar(page: Page, login: string, cenas: Cena[]) {
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = '${login}'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      const pasta = join(PASTA!, t.nome);
      mkdirSync(pasta, { recursive: true });
      for (const c of cenas) {
        try {
          await page.unrouteAll({ behavior: "ignoreErrors" });
          await c.abrir(page, t.nome);
          await esperar(page);
          await page.screenshot({ path: join(pasta, `${c.nome}-${tema}.png`), fullPage: !!c.inteira });
        } catch (e) {
          falhas.push(`${c.nome} (${t.nome}, ${tema}): ${(e as Error).message.split("\n")[0]}`);
        }
      }
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = '${login}'`);
}

const ir = async (page: Page, caminho: string) => {
  await page.goto(caminho);
  await expect(page.getByTestId("cargo-ativo")).toBeVisible();
};
const erro500 = (page: Page, padrao: string) => page.route(padrao, (r) => r.fulfill({ status: 500, json: { mensagem: "Falha de teste: o servidor não respondeu." } }));

const FICHA = "Molho da foto";
const idDaFicha = () => consultar(`SELECT id FROM ficha WHERE nome = '${FICHA}' ORDER BY id DESC LIMIT 1`);

test.beforeEach(({ page }) => {
  page.setDefaultTimeout(10_000);
});

/** Uma ficha de preparo para a foto da ficha aberta (o banco de tela começa sem ficha). */
async function criarFicha(page: Page) {
  if (idDaFicha()) return;
  await ir(page, "/cadastros/fichas");
  await page.getByRole("button", { name: "Nova ficha" }).click();
  const janela = page.getByRole("dialog", { name: "Nova ficha técnica" });
  await janela.getByLabel("Tipo da ficha").selectOption("preparo");
  await janela.getByLabel("O preparo rende em").selectOption("g");
  await janela.getByLabel("Nome do preparo").fill(FICHA);
  await janela.getByLabel("Rende quanto").fill("1");
  await janela.getByLabel("Unidade do rendimento").selectOption("kg");
  await janela.getByLabel("Procurar ingrediente ou preparo").fill("farinha");
  await janela.getByRole("button", { name: "Pôr Farinha de trigo (g)" }).click();
  await janela.getByLabel("Quantidade de Farinha de trigo").fill("400");
  await janela.getByRole("button", { name: "Criar ficha" }).click();
  await page.waitForURL(/\/cadastros\/fichas\/\d+$/);
}

test("segunda conferência: atendente (barra de baixo e a gaveta de escolher)", async ({ page }) => {
  test.setTimeout(600_000);
  await entrar(page, "atendente");
  await fotografar(page, "atendente", [
    { nome: "atd-mesas", abrir: async (p) => { await ir(p, "/atendimento"); } },
    { nome: "atd-novo-pedido", abrir: async (p) => { await ir(p, "/atendimento/novo-pedido"); } },
    { nome: "atd-meus-pedidos", abrir: async (p) => { await ir(p, "/atendimento/pedidos"); } },
    { nome: "atd-historico", abrir: async (p) => { await ir(p, "/historico"); } },
    {
      nome: "atd-gaveta-escolher",
      abrir: async (p) => {
        // A loja aberta o dia todo: fora do horário o produto não abre.
        abrirLojaParaOTeste();
        try {
          await ir(p, "/atendimento/novo-pedido");
          await p.getByRole("button", { name: /^Escolher Porção de batata frita,/ }).click();
          await expect(p.getByTestId("janela-escolher")).toBeVisible();
        } finally {
          voltarHorarioDaLoja();
        }
      },
    },
  ]);
});

test("segunda conferência: gerente (Produção, Configurações, Importar, Ingredientes, ficha e Produtos)", async ({ page }) => {
  test.setTimeout(900_000);
  await entrar(page, "gerente");
  await criarFicha(page);
  const ficha = idDaFicha();
  await fotografar(page, "gerente", [
    { nome: "ger-producao", abrir: async (p) => { await ir(p, "/producao"); } },
    {
      nome: "ger-cfg-cardapio-erro",
      abrir: async (p) => {
        await erro500(p, "**/api/site/precos");
        await ir(p, "/configuracoes?secao=cardapio");
        await expect(p.getByText("Falha de teste").first()).toBeVisible();
      },
    },
    { nome: "ger-importar", abrir: async (p) => { await ir(p, "/cadastros/importar"); } },
    {
      nome: "ger-ingrediente-rapido",
      abrir: async (p) => {
        await ir(p, "/cadastros");
        await p.getByRole("button", { name: "Adicionar ingrediente", exact: true }).first().click();
        await p.getByRole("dialog", { name: "Adicionar ingrediente" }).getByRole("tab", { name: "Rápido", exact: true }).click();
      },
    },
    { nome: "ger-ficha-aberta", inteira: true, abrir: async (p) => { await ir(p, `/cadastros/fichas/${ficha}`); } },
    {
      nome: "ger-produtos-vazio",
      abrir: async (p) => {
        await p.route("**/api/cadastros/produtos/lista", (r) => r.fulfill({ status: 200, json: { podeGerenciar: true, podeVerCusto: false, linhas: [] } }));
        await ir(p, "/cadastros/produtos");
      },
    },
  ]);
});

test("segunda conferência: cozinheira (Produção, Estoque, menu dos Cadastros e a tela recusada)", async ({ page }) => {
  test.setTimeout(600_000);
  await entrar(page, "cozinheira");
  await fotografar(page, "cozinheira", [
    { nome: "coz-producao", abrir: async (p) => { await ir(p, "/producao"); } },
    { nome: "coz-estoque", abrir: async (p) => { await ir(p, "/estoque"); } },
    { nome: "coz-ingredientes", abrir: async (p) => { await ir(p, "/cadastros"); } },
    { nome: "coz-fichas", abrir: async (p) => { await ir(p, "/cadastros/fichas"); } },
    { nome: "coz-recusa-historico", abrir: async (p) => { await ir(p, "/historico"); } },
  ]);
});

test.afterAll(() => {
  if (falhas.length) console.log(`Cenas que não deram foto:\n${falhas.join("\n")}`);
});
