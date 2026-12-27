import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { APLICATIVOS, aplicativosDoCargo, itensVisiveis, type Aplicativo, type ItemDoMenu } from "../../../packages/dominio/src/aplicativos";
import { menuAgrupadoDoCargo, usaMenuAgrupado } from "../../../packages/dominio/src/menu-da-gestao";
import { CARGOS, exigeSegundoFator } from "../../../packages/dominio/src/permissoes";
import { NOME_DO_PERIODO, periodosDoCargo } from "../../../packages/dominio/src/painel-hoje-comum";
import { entrar, loginDoCargo, semEstouroDeLargura } from "./ajudas";

const TAMANHOS = [
  { nome: "celular", width: 390, height: 844 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "computador", width: 1440, height: 900 },
] as const;

const PASTA_TELAS = join(import.meta.dirname, "..", "test-results", "telas");

async function capturar(page: Page, tamanho: string, cargo: string, pagina: string) {
  const pasta = join(PASTA_TELAS, tamanho);
  mkdirSync(pasta, { recursive: true });
  await page.screenshot({ path: join(pasta, `${cargo}-${pagina}.png`) });
}

/**
 * O menu agrupado (MenuDaGestao) põe a tela aberta no topo de "Visitados por último" DEPOIS de a página carregar: manda o
 * "visitou" ao servidor e redesenha a lista (são 3) com a resposta. Medir antes disso é medir um menu mudando: o item que
 * sai da lista some entre o Playwright achar os links e medi-los (o evaluateAll são duas idas ao navegador) e o link solto
 * mede altura 0; e, se a resposta atrasa, a página seguinte já nasce com a lista velha e muda de novo (CI do PR 660:
 * "Equipe no site" com altura 0). Espera a lista ficar com a tela aberta no topo. Só quando a tela é um item dos grupos
 * do menu desta pessoa (item escondido ou tela fora do menu não manda o "visitou").
 */
async function esperarMenuParado(page: Page) {
  const caminho = new URL(page.url()).pathname;
  const lado = page.locator(".menu-g__lado");
  if ((await lado.locator(`.menu-g__lista--grupo a.menu-g__link[href="${caminho}"]`).count()) === 0) return;
  await expect(lado.locator('section[aria-label="Visitados por último"] a.menu-g__link').first()).toHaveAttribute("href", caminho);
}

/** O que toda página da casca precisa mostrar, em qualquer tamanho. */
async function conferirCasca(page: Page) {
  await esperarMenuParado(page);
  await semEstouroDeLargura(page);
  // Fora do ambiente de treino (aqui o servidor roda como a homologação), nenhuma tela tem a faixa do treino (decisão 0050).
  await expect(page.getByTestId("faixa-treino")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.getByTestId("cargo-ativo")).toBeVisible();
  // Matrícula ao lado do nome (decisão 0063): no tablet e no computador; no celular o nome e ela ficam na conta.
  if (page.viewportSize()!.width > 640) await expect(page.getByTestId("matricula-da-pessoa")).toHaveText(/^Matrícula \d{4,}$/);
  else await expect(page.getByTestId("matricula-da-pessoa")).toBeHidden();
  const alturas = await page
    .getByRole("navigation", { name: "Menu" })
    .getByRole("link")
    .evaluateAll((els) => els.map((e) => ({ texto: e.textContent, altura: e.getBoundingClientRect().height })));
  // Alvos (05-marca-e-regras, decisão 0042): 48 px no celular, 44 px no computador e no tablet.
  const minimo = page.viewportSize()!.width <= 640 ? 48 : 44;
  for (const l of alturas) expect(l.altura, `link "${l.texto}" com altura ${l.altura}`).toBeGreaterThanOrEqual(minimo);
  // Estrela e olho do menu agrupado (decisão 0042): também alvos de 44 px (os que estão desenhados na tela).
  const acoes = await page
    .locator(".menu-g__lado .menu-g__acao")
    .evaluateAll((els) =>
      els.filter((e) => e.getClientRects().length > 0).map((e) => ({ nome: e.textContent, ...e.getBoundingClientRect().toJSON() as { width: number; height: number } })),
    );
  for (const a of acoes) {
    expect(a.height, `botão "${a.nome}" com altura ${a.height}`).toBeGreaterThanOrEqual(44);
    expect(a.width, `botão "${a.nome}" com largura ${a.width}`).toBeGreaterThanOrEqual(44);
  }
}

test.describe.configure({ mode: "serial" });

// Cada item é visitado, nos 3 tamanhos, pelo primeiro cargo (na ordem da lista) que o enxerga. A divisão é calculada
// antes, do catálogo: um teste para o início de cada cargo e um para cada parte de até ITENS_POR_PARTE itens de um
// aplicativo. Antes era um teste só por cargo, e o do sócio investidor (~35 telas x 3 tamanhos) passava de 60 s com a
// máquina carregada (falhou por tempo em duas obras, em telas diferentes).
const ITENS_POR_PARTE = 5;
type Parte = { cargo: (typeof CARGOS)[number]; app: Aplicativo; numero: number; itens: ItemDoMenu[] };
const PARTES: Parte[] = (() => {
  const atribuidos = new Set<string>();
  const partes: Parte[] = [];
  for (const cargo of CARGOS)
    for (const app of APLICATIVOS) {
      const itens = itensVisiveis(app, cargo).filter((i) => !atribuidos.has(i.caminho) && atribuidos.add(i.caminho));
      for (let k = 0; k < itens.length; k += ITENS_POR_PARTE)
        partes.push({ cargo, app, numero: k / ITENS_POR_PARTE + 1, itens: itens.slice(k, k + ITENS_POR_PARTE) });
    }
  return partes;
})();
const jaVisitados = new Set<string>();

for (const cargo of CARGOS) {
  test(`cascas do cargo ${cargo}: início`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await entrar(page, loginDoCargo(cargo), exigeSegundoFator([cargo]));
    const apps = aplicativosDoCargo(cargo);

    // Tela Hoje (menu agrupado, decisão 0042), lançador ou o redirecionamento, se o cargo tem um aplicativo só.
    if (usaMenuAgrupado(cargo)) {
      // A tela Hoje de verdade (parte 2): o painel do dia, com os períodos que o cargo pode ver.
      expect(new URL(page.url()).pathname).toBe("/");
      await expect(page.getByTestId("tela-hoje")).toBeVisible();
      await expect(page.getByTestId("precisa-de-voce")).toBeVisible();
      expect(await page.locator(".hoje__periodo").allTextContents()).toEqual(periodosDoCargo(cargo).map((p) => NOME_DO_PERIODO[p]));
      expect(menuAgrupadoDoCargo(cargo)[0]!.codigo).toBe("hoje");
    } else if (apps.length === 1) {
      const itens = itensVisiveis(apps[0]!, cargo);
      expect(new URL(page.url()).pathname).toBe(itens[0]!.caminho);
    } else if (apps.length > 1) {
      expect(new URL(page.url()).pathname).toBe("/");
      const titulos = await page.locator(".inicio-app__nome").allTextContents();
      expect(titulos).toEqual(apps.map((a) => a.nome));
      const destinos = await page.locator("a.inicio-app").evaluateAll((els) => els.map((e) => e.getAttribute("href")));
      expect(destinos).toEqual(apps.map((a) => itensVisiveis(a, cargo)[0]!.caminho));
    }
    await conferirCasca(page);
    await capturar(page, "celular", cargo, "inicio");
  });

  // Itens que este cargo é o primeiro a enxergar, nos 3 tamanhos, em partes pequenas.
  for (const parte of PARTES.filter((p) => p.cargo === cargo)) {
    test(`cascas do cargo ${cargo}: ${parte.app.nome}, parte ${parte.numero}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await entrar(page, loginDoCargo(cargo), exigeSegundoFator([cargo]));
      for (const item of parte.itens) {
        for (const t of TAMANHOS) {
          await page.setViewportSize({ width: t.width, height: t.height });
          await page.goto(item.caminho);
          await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
          await conferirCasca(page);
          await capturar(page, t.nome, cargo, item.caminho.slice(1).replaceAll("/", "-"));
        }
        jaVisitados.add(item.caminho);
      }
    });
  }
}

test("todo item do catálogo foi visitado por algum cargo", () => {
  const todos = new Set(APLICATIVOS.flatMap((a) => a.itens.map((i) => i.caminho)));
  expect([...todos].filter((c) => !jaVisitados.has(c))).toEqual([]);
});

test.describe("recusas pela tela", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  const casos: [string, string[]][] = [
    ["caixa", ["/financeiro", "/gestao", "/estoque"]],
    ["gerente", ["/financeiro", "/caixa", "/caixa/receber"]],
    ["supervisor", ["/caixa", "/caixa/receber", "/estoque"]],
    ["contador", ["/financeiro", "/financeiro/faturamento", "/estoque/custos"]],
    ["atendente", ["/caixa"]],
    // Decisão 0064: o financeiro vê os Custos do estoque (só para ler), mas não o estoque das áreas.
    ["financeiro", ["/estoque", "/estoque/salao", "/estoque/compras"]],
  ];
  const tituloDe = (caminho: string) => APLICATIVOS.flatMap((a) => a.itens).find((i) => i.caminho === caminho)!.texto;
  for (const [cargo, caminhos] of casos) {
    test(`${cargo} não vê ${caminhos.join(", ")}`, async ({ page }) => {
      await entrar(page, loginDoCargo(cargo));
      for (const c of caminhos) {
        await page.goto(c);
        await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
        // Nenhum conteúdo do item: nem o título dele, nem o texto de "o que vem".
        await expect(page.getByText("Esta tela chega na etapa")).toHaveCount(0);
        await expect(page.getByRole("heading", { name: tituloDe(c), exact: true })).toHaveCount(0);
        await semEstouroDeLargura(page);
      }
    });
  }
});

test.describe("atalho de instalação de cada aplicativo", () => {
  for (const app of APLICATIVOS) {
    test(`manifesto e ícone de ${app.codigo}`, async ({ request }) => {
      const r = await request.get(`/aplicativo/${app.codigo}/manifest.webmanifest`);
      expect(r.status()).toBe(200);
      const m = await r.json();
      expect(m).toMatchObject({
        name: `${app.nome} - Gestão`,
        short_name: app.nome,
        start_url: app.caminho,
        scope: app.codigo === "gestao" ? "/" : app.caminho,
        display: "standalone",
        lang: "pt-BR",
      });
      const icone = await request.get(m.icons[0].src);
      expect(icone.status()).toBe(200);
      expect(icone.headers()["content-type"]).toContain("image/svg+xml");
    });
  }

  test("aplicativo desconhecido dá 404", async ({ request }) => {
    expect((await request.get("/aplicativo/inexistente/manifest.webmanifest")).status()).toBe(404);
    expect((await request.get("/aplicativo/inexistente/icone.svg")).status()).toBe(404);
  });

  test("a página do aplicativo aponta para o próprio manifesto", async ({ page }) => {
    await entrar(page, "caixa");
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/aplicativo/caixa/manifest.webmanifest");
  });
});
