/**
 * Ambiente de treino (E24, decisão 0050): a faixa "AMBIENTE DE TREINO" e a moldura aparecem em TODAS as telas (cada tela
 * do catálogo, visitada pelo primeiro cargo que a enxerga, como no cascas.spec.ts), na entrada, no tablet da cozinha e na
 * loja do cliente; a aba do navegador começa com "TREINO". Pix e nota fiscal: só o simulador.
 * Os sócios, o administrador, o programador, o financeiro e o contador passam pelo segundo fator aqui; no fim ele é zerado, para os roteiros (roteiros.spec.ts)
 * fazerem a "primeira vez" como a pessoa faria.
 */
import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { APLICATIVOS, itensVisiveis } from "../../../packages/dominio/src/aplicativos";
import { menuAgrupadoDoCargo } from "../../../packages/dominio/src/menu-da-gestao";
import { CARGOS, exigeSegundoFator } from "../../../packages/dominio/src/permissoes";
import { codigoDoAutenticador, entrarNoTreino } from "./passos";
import { BANCO_TREINO, URL_LOJA_TREINO } from "./playwright.config";

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

// Todos os cargos que pedem o segundo fator (desde 26/12/2026 também o financeiro e o contador, decisão 0041, item 9): a
// lista vem da regra, para não ficar para trás.
const COM_SEGUNDO_FATOR = CARGOS.filter((c) => exigeSegundoFator([c])).map((c) => c.replace("_", "."));
function zerarSegundoFator() {
  execFileSync("psql", [BANCO_TREINO, "-v", "ON_ERROR_STOP=1", "-c", `UPDATE usuario SET totp_segredo = NULL, totp_pendente = NULL, totp_ultimo_passo = NULL WHERE login IN ('${COM_SEGUNDO_FATOR.join("','")}')`], { stdio: "pipe" });
}
test.beforeAll(zerarSegundoFator);
test.afterAll(zerarSegundoFator);

/** A faixa à vista, com o texto, a moldura em volta da tela e o título da aba. */
async function conferirFaixa(page: Page, onde: string) {
  const faixa = page.getByTestId("faixa-treino");
  await expect(faixa, onde).toBeVisible();
  await expect(faixa, onde).toContainText("AMBIENTE DE TREINO");
  await expect(faixa, onde).toContainText("Nada aqui é de verdade");
  await expect(page.getByTestId("moldura-treino"), onde).toBeAttached();
  // A moldura cobre a tela inteira e fica por cima de tudo (sem pegar os toques).
  const moldura = await page.getByTestId("moldura-treino").evaluate((e) => {
    const s = getComputedStyle(e);
    return { position: s.position, borda: s.borderTopWidth, toques: s.pointerEvents };
  });
  expect(moldura, onde).toEqual({ position: "fixed", borda: "5px", toques: "none" });
  await expect(page, onde).toHaveTitle(/^TREINO/);
}

test("na entrada, antes de alguém entrar", async ({ page }) => {
  await page.goto("/entrar");
  await conferirFaixa(page, "/entrar");
  await expect(page.locator("html")).toHaveAttribute("data-treino", "");
});

// Cada tela do catálogo, pelo primeiro cargo (na ordem da lista) que a enxerga.
const vistos = new Set<string>();
const telasDoCargo = (cargo: (typeof CARGOS)[number]) => {
  const caminhos = [
    ...APLICATIVOS.flatMap((a) => itensVisiveis(a, cargo).map((i) => i.caminho)),
    ...menuAgrupadoDoCargo(cargo).flatMap((g) => g.itens.map((i) => i.caminho)),
    "/minha-conta",
    "/treino",
  ];
  return [...new Set(caminhos)].filter((c) => !vistos.has(c) && vistos.add(c));
};
for (const cargo of CARGOS) {
  test(`todas as telas do cargo ${cargo} mostram a faixa`, async ({ page }) => {
    test.setTimeout(240_000);
    const login = cargo.replace("_", ".");
    await entrarNoTreino(page, login);
    if (exigeSegundoFator([cargo])) {
      await page.waitForURL("**/segundo-fator");
      await conferirFaixa(page, "/segundo-fator");
      await codigoDoAutenticador(page);
      await page.getByRole("button", { name: "Confirmar" }).click();
      await page.waitForURL((u) => u.pathname !== "/segundo-fator");
    }
    for (const caminho of telasDoCargo(cargo)) {
      await page.goto(caminho);
      await expect(page.getByRole("heading", { level: 1 }).first(), caminho).toBeVisible();
      await conferirFaixa(page, `${cargo} ${caminho}`);
    }
  });
}

test("o tablet da cozinha (estação) e uma janela aberta também", async ({ page }) => {
  await page.goto("/estacao");
  await conferirFaixa(page, "/estacao");
  // Janela aberta (fica acima da página): a borda do treino vai junto nela.
  await entrarNoTreino(page, "gerente");
  await page.goto("/funcionarios");
  await page.getByRole("button", { name: "Novo funcionário" }).click();
  const janela = page.getByRole("dialog", { name: "Novo funcionário" });
  await expect(janela).toBeVisible();
  expect(await janela.evaluate((e) => getComputedStyle(e).outlineWidth)).toBe("5px");
});

test("a loja do cliente (QR Code da mesa) mostra a faixa", async ({ page }) => {
  await page.goto(URL_LOJA_TREINO + "/");
  const faixa = page.getByTestId("faixa-treino");
  await expect(faixa).toBeVisible();
  await expect(faixa).toContainText("AMBIENTE DE TREINO");
  await expect(page).toHaveTitle(/^TREINO/);
});

test("a loja online (cardápio e pedido) mostra a faixa e o cardápio do treino", async ({ page }) => {
  // O IP de quem pede (atrás do proxy, como no servidor de treino).
  await page.setExtraHTTPHeaders({ "x-forwarded-for": "198.51.100.28" });
  await page.goto(URL_LOJA_TREINO + "/cardapio");
  await expect(page.getByTestId("faixa-treino")).toContainText("AMBIENTE DE TREINO");
  await expect(page).toHaveTitle(/^TREINO/);
  // A loja online lê o banco do treino: o cardápio aparece e o pagamento online já vem ligado (E27, decisão 0057), com o
  // Pix de simulação (o único no treino): o "Simular pagamento (teste)" funciona sem código.
  await expect(page.getByTestId("loja-situacao")).toBeVisible();
  await expect(page.getByTestId("aviso-pagamento")).toBeEmpty();
  await page.locator(".lo-produto", { has: page.getByText("Refrigerante lata", { exact: true }) }).getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  if ((page.viewportSize()?.width ?? 1440) < 1000) await page.getByTestId("barra-do-carrinho").click();
  await page.getByLabel("Retirar na loja").check();
  await page.getByLabel("Seu nome").fill("Cliente do Treino");
  await page.getByLabel("Telefone com DDD").fill("(32) 99999-0003");
  await expect(page.getByTestId("botao-pagar")).toHaveText("Pagar com Pix");
  await expect(page.getByTestId("botao-pagar")).toHaveAttribute("aria-disabled", "false");
  await page.getByTestId("botao-pagar").click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Aguardando o pagamento");
  await expect(page.getByTestId("codigo-de-teste")).toHaveCount(0);
  await page.getByTestId("simular-pagamento").click();
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
});

test("Pix e nota fiscal: só o simulador no treino (sem declarar nada na configuração)", async ({ page, browser }) => {
  // A nota fiscal: o emissor ligado é o de simulação, sem valor fiscal (a tela mostra "Simulação").
  await entrarNoTreino(page, "gerente");
  const fiscal = await page.request.get("/api/fiscal/config");
  expect(fiscal.status()).toBe(200);
  expect((await fiscal.json()).emissor).toEqual({ nome: "simulador", simulacao: true });
  // O Pix do caixa: ligado e de simulação (o código "PIX SIMULADO - NAO PAGUE" é conferido no roteiro do caixa).
  const ctx = await browser.newContext();
  const caixa = await ctx.newPage();
  await entrarNoTreino(caixa, "caixa3");
  const pix = await caixa.request.get("/api/caixa/pix");
  expect(pix.status()).toBe(200);
  expect(await pix.json()).toEqual({ disponivel: true, simulacao: true });
  await ctx.close();
});
