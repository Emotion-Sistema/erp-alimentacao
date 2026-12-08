import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { consultar, entrar, sql } from "./ajudas";

/**
 * Fotos de antes e depois da conferência final do layout novo (decisão 0042, seção "Conferência final"). Só roda
 * quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-conferencia.spec.ts
 * Computador (1440), tablet (1280) e celular (390), no claro e no escuro, das telas que a conferência mexeu. Rode na
 * main (antes) e na branch (depois), com o mesmo banco de tela; depois
 *   pnpm exec tsx scripts/comparar-telas.ts <antes> <depois> <saida.html>
 * Cada cena que falhar entra na lista do fim (a foto das outras continua).
 */
const PASTA = process.env.FOTOS_LAYOUT;
test.skip(!PASTA, "só com FOTOS_LAYOUT=<pasta>");
test.describe.configure({ mode: "serial" });

const TAMANHOS = [
  { nome: "computador", width: 1440, height: 900 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "celular", width: 390, height: 844 },
] as const;
type Tamanho = (typeof TAMANHOS)[number]["nome"];
type Cena = { nome: string; inteira?: boolean; abrir: (page: Page, tamanho: Tamanho) => Promise<void> };

const falhas: string[] = [];

async function esperar(page: Page) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(350);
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
  // Cena que não acha um botão não pode esperar até o fim do teste.
  page.setDefaultTimeout(10_000);
});

/** Uma ficha de preparo para as fotos da ficha aberta (o banco de tela começa sem ficha). */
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

test("conferência: gerente (Configurações, listas, Clube, menu, busca, gavetas e o grupo A)", async ({ page }) => {
  test.setTimeout(1_200_000);
  await entrar(page, "gerente");
  // Comunicados como primeiro favorito: o nome dele vai para a barra de baixo do celular.
  sql(`UPDATE menu_preferencia SET favoritos = '{}', escondidos = '{}', visitados = '{}' WHERE usuario_id = (SELECT id FROM usuario WHERE login = 'gerente')`);
  await page.goto("/");
  await page.evaluate(() => fetch("/api/eu/menu", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ favorito: "/comunicados", marcar: true }) }));
  await criarFicha(page);
  const ficha = idDaFicha();

  await fotografar(page, "gerente", [
    // Grupo C
    { nome: "cfg-caixa", inteira: true, abrir: async (p) => { await ir(p, "/configuracoes?secao=caixa"); await expect(p.getByTestId("limite-gaveta")).toBeVisible(); } },
    { nome: "cfg-loja", inteira: true, abrir: async (p) => { await ir(p, "/configuracoes?secao=loja"); await expect(p.getByTestId("semana-da-loja")).toBeVisible(); } },
    { nome: "cfg-cozinha", inteira: true, abrir: async (p) => { await ir(p, "/configuracoes?secao=cozinha"); await expect(p.getByTestId("ajustes-da-estimativa")).toBeVisible(); } },
    { nome: "cfg-cardapio", abrir: async (p) => { await ir(p, "/configuracoes?secao=cardapio"); await expect(p.getByTestId("preco-inicio")).toBeVisible(); } },
    {
      nome: "cfg-erro",
      abrir: async (p) => {
        await erro500(p, "**/api/caixa/ajustes");
        await ir(p, "/configuracoes?secao=caixa");
        await expect(p.getByText("Falha de teste").first()).toBeVisible();
      },
    },
    {
      nome: "cfg-rolada",
      abrir: async (p) => {
        await ir(p, "/configuracoes?secao=cozinha");
        await expect(p.getByTestId("ajustes-da-estimativa")).toBeVisible();
        await p.mouse.wheel(0, 900);
      },
    },
    {
      nome: "categoria-horario",
      abrir: async (p) => {
        await ir(p, "/cadastros/categorias");
        await p.getByRole("button", { name: "Editar Almoço" }).first().click();
        await p.getByRole("dialog", { name: "Editar Almoço" }).getByRole("tab", { name: "Horário" }).click();
      },
    },
    {
      nome: "relatorio-detalhe",
      abrir: async (p) => {
        await ir(p, "/relatorios/vendas");
        await p.locator('.pn-numero[data-numero="vendas"] button').click();
        await expect(p.getByTestId("detalhe")).toBeVisible();
      },
    },
    { nome: "alteracoes", abrir: async (p) => { await ir(p, "/alteracoes"); await expect(p.locator("#lista-de-alteracoes")).toBeVisible(); } },
    {
      nome: "auditoria-falharam",
      abrir: async (p) => {
        await ir(p, "/auditoria");
        await p.getByRole("tab", { name: /^Falharam/ }).click();
      },
    },
    { nome: "clube-desconto", inteira: true, abrir: async (p) => { await ir(p, "/clube"); await expect(p.getByRole("tab", { name: "Desconto do app" })).toBeVisible(); } },
    { nome: "clube-pontos", abrir: async (p) => { await ir(p, "/clube"); await p.getByRole("tab", { name: "Pontos e prêmios" }).click(); } },
    { nome: "clube-presentes", abrir: async (p) => { await ir(p, "/clube"); await p.getByRole("tab", { name: "Presentes" }).click(); } },
    { nome: "clube-campanhas", abrir: async (p) => { await ir(p, "/clube"); await p.getByRole("tab", { name: "Campanhas" }).click(); } },
    { nome: "minha-conta", abrir: async (p) => { await ir(p, "/minha-conta"); await expect(p.getByTestId("meus-dados")).toBeVisible(); } },
    {
      nome: "funcionarios-vazio",
      abrir: async (p) => {
        await p.route("**/api/usuarios", (r) => (r.request().method() === "GET" ? r.fulfill({ status: 200, json: [] }) : r.continue()));
        await ir(p, "/funcionarios");
        await expect(p.getByTestId("lista-vazia")).toBeVisible();
      },
    },
    {
      nome: "menu-arrumar",
      abrir: async (p, t) => {
        await ir(p, "/funcionarios");
        if (t === "celular") {
          await p.getByTestId("botao-mais").click();
          await p.locator("#menu-mais").getByRole("button", { name: "Arrumar o menu" }).click();
        } else await p.locator(".menu-g__lado").getByRole("button", { name: "Arrumar o menu" }).click();
      },
    },
    {
      nome: "busca-turnos",
      abrir: async (p) => {
        await ir(p, "/funcionarios");
        await p.keyboard.press("Control+k");
        await p.getByRole("combobox", { name: "Busca geral" }).fill("turnos");
      },
    },
    {
      nome: "gaveta-funcionario",
      abrir: async (p) => {
        await ir(p, "/funcionarios");
        await p.getByRole("button", { name: "Abrir Teste caixa" }).first().click();
        await expect(p.locator("dialog.lp-gaveta[open]")).toBeVisible();
      },
    },
    {
      nome: "gaveta-novo-funcionario",
      abrir: async (p) => {
        await ir(p, "/funcionarios");
        await p.getByRole("button", { name: "Novo funcionário" }).last().click();
        await expect(p.locator("dialog.lp-gaveta[open]")).toBeVisible();
      },
    },
    // Grupo A
    { nome: "hoje", abrir: async (p) => { await ir(p, "/"); } },
    { nome: "ficha-aberta", abrir: async (p) => { await ir(p, `/cadastros/fichas/${ficha}`); } },
    {
      nome: "ficha-edicao",
      abrir: async (p) => {
        await ir(p, `/cadastros/fichas/${ficha}`);
        await p.getByRole("button", { name: "Editar receita" }).first().click();
      },
    },
    { nome: "fichas", abrir: async (p) => { await ir(p, "/cadastros/fichas"); } },
    { nome: "importar", abrir: async (p) => { await ir(p, "/cadastros/importar"); } },
    {
      nome: "importar-conferida",
      abrir: async (p) => {
        await ir(p, "/cadastros/importar");
        await p.getByLabel("Arquivo da planilha").setInputFiles(join(import.meta.dirname, "arquivos", "produtos-com-erros.csv"));
        await expect(p.getByRole("button", { name: /^Gravar/ })).toBeVisible();
      },
    },
    { nome: "categorias", abrir: async (p) => { await ir(p, "/cadastros/categorias"); } },
    {
      nome: "embalagens-gaveta",
      abrir: async (p) => {
        await ir(p, "/cadastros/embalagens");
        await p.getByRole("button", { name: /^Editar / }).first().click();
        await expect(p.getByRole("dialog").first()).toBeVisible();
      },
    },
    {
      nome: "ingrediente-embalagens",
      abrir: async (p) => {
        await ir(p, "/cadastros");
        await p.getByRole("button", { name: "Editar Ovo", exact: true }).first().click();
        await p.getByRole("dialog", { name: "Editar Ovo" }).getByRole("tab", { name: /^Embalagens/ }).click();
      },
    },
    {
      nome: "ingrediente-rapido",
      abrir: async (p) => {
        await ir(p, "/cadastros");
        await p.getByRole("button", { name: "Adicionar ingrediente", exact: true }).first().click();
        await p.getByRole("dialog", { name: "Adicionar ingrediente" }).getByRole("tab", { name: "Rápido", exact: true }).click();
      },
    },
    {
      nome: "produtos-vazio",
      abrir: async (p) => {
        await p.route("**/api/cadastros/produtos/lista", (r) => r.fulfill({ status: 200, json: { podeGerenciar: true, podeVerCusto: false, linhas: [] } }));
        await ir(p, "/cadastros/produtos");
      },
    },
    {
      nome: "produto-gaveta",
      abrir: async (p) => {
        await ir(p, "/cadastros/produtos");
        await p.getByRole("button", { name: "Editar X-Salada" }).first().click();
        await expect(p.getByRole("dialog", { name: "Editar X-Salada" })).toBeVisible();
      },
    },
    {
      nome: "adicionais-gaveta",
      abrir: async (p) => {
        await ir(p, "/cadastros/adicionais");
        await p.getByRole("button", { name: "Editar Turbine seu lanche" }).first().click();
        await expect(p.getByRole("dialog", { name: "Editar Turbine seu lanche" })).toBeVisible();
      },
    },
    {
      nome: "avisos-erro",
      abrir: async (p) => {
        await erro500(p, "**/api/avisos/central**");
        await ir(p, "/avisos");
      },
    },
  ]);
});

test("conferência: cargos de aplicativo de função (recusa, lançador e alertas)", async ({ page }) => {
  test.setTimeout(600_000);
  await entrar(page, "atendente");
  await fotografar(page, "atendente", [{ nome: "recusa-atendente", abrir: async (p) => { await ir(p, "/auditoria"); } }]);
  await page.context().clearCookies();
  await entrar(page, "auxiliar.cozinha");
  await fotografar(page, "auxiliar.cozinha", [{ nome: "recusa-auxiliar", abrir: async (p) => { await ir(p, "/configuracoes"); } }]);
  await page.context().clearCookies();
  await entrar(page, "cozinheira");
  await fotografar(page, "cozinheira", [
    { nome: "cozinheira-hoje", abrir: async (p) => { await ir(p, "/"); } },
    { nome: "cozinheira-avisos", abrir: async (p) => { await ir(p, "/avisos"); } },
    { nome: "cozinheira-ficha", abrir: async (p) => { await ir(p, `/cadastros/fichas/${idDaFicha()}`); } },
  ]);
});

test("conferência: grupo B (consumo, fechamentos, cofre e financeiro, aplicativo do caixa)", async ({ page }) => {
  test.setTimeout(900_000);
  await entrar(page, "gerente");
  await fotografar(page, "gerente", [
    {
      nome: "consumo-outro-mes",
      abrir: async (p) => {
        await ir(p, "/consumo-funcionarios");
        await p.getByRole("link", { name: "Outro mês" }).or(p.getByRole("button", { name: "Outro mês" })).first().click();
        await expect(p.locator("dialog[open]")).toBeVisible();
      },
    },
    {
      nome: "consumo-erro",
      abrir: async (p) => {
        await erro500(p, "**/api/funcionarios/consumo**");
        await ir(p, "/consumo-funcionarios");
      },
    },
    { nome: "fechamentos", abrir: async (p) => { await ir(p, "/fechamentos-do-caixa"); } },
    {
      nome: "fechamentos-abertos-erro",
      abrir: async (p) => {
        await erro500(p, "**/api/caixa/abertos");
        await ir(p, "/fechamentos-do-caixa");
      },
    },
  ]);
  await page.context().clearCookies();
  await entrar(page, "financeiro");
  await fotografar(page, "financeiro", [
    { nome: "financeiro-contas", abrir: async (p) => { await ir(p, "/financeiro"); } },
    { nome: "financeiro-custos", abrir: async (p) => { await ir(p, "/estoque/custos"); } },
    { nome: "financeiro-fechamentos", abrir: async (p) => { await ir(p, "/fechamentos-do-caixa"); } },
    { nome: "financeiro-cofre", abrir: async (p) => { await ir(p, "/cofre"); } },
  ]);
  await page.context().clearCookies();
  await entrar(page, "caixa");
  await fotografar(page, "caixa", [
    { nome: "caixa-recusa-fechamentos", abrir: async (p) => { await ir(p, "/fechamentos-do-caixa"); } },
    {
      nome: "caixa-funcionario-mais",
      abrir: async (p, t) => {
        await ir(p, "/caixa/funcionario");
        if (t === "celular") await p.locator('button[popovertarget="barra-mais"]').click();
      },
    },
    {
      nome: "caixa-quitacoes-erro",
      abrir: async (p) => {
        await erro500(p, "**/api/caixa/funcionario/quitacoes");
        await ir(p, "/caixa/funcionario");
      },
    },
    {
      nome: "caixa-mesas-erro",
      abrir: async (p) => {
        await erro500(p, "**/api/pedidos/mesas");
        await ir(p, "/caixa/mesas");
      },
    },
  ]);
});

test.afterAll(() => {
  if (falhas.length) console.log(`Cenas que não deram foto:\n${falhas.join("\n")}`);
});
