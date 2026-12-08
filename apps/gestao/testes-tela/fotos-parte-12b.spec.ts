import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, entrar, fecharPedidosAbertos, SENHA, sql, voltarHorarioDaLoja, zerarSegundoFator } from "./ajudas";

/**
 * Fotos de antes e depois da parte 12b do layout novo (decisão 0042): o aplicativo do atendente (Mesas, Novo pedido e Meus
 * pedidos), o da cozinha (Produção e o tablet da estação) e as telas sem casca (Entrar e Segundo fator). Só roda quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-12b.spec.ts
 * Computador (1440), tablet (1280) e celular (390), no claro e no escuro. As mesmas fotos nas duas versões. Entrar e o tablet da
 * estação não têm pessoa com sessão (o tema é o claro): o escuro deles é simulado na página, só para a foto.
 */
const PASTA = process.env.FOTOS_LAYOUT;
test.skip(!PASTA, "só com FOTOS_LAYOUT=<pasta>");
test.describe.configure({ mode: "serial" });
test.beforeAll(() => {
  abrirLojaParaOTeste();
  fecharPedidosAbertos();
});
test.afterAll(() => {
  fecharPedidosAbertos();
  voltarHorarioDaLoja();
  for (const l of ["atendente", "cozinheira", "dono"]) sql(`UPDATE usuario SET tema = 'claro' WHERE login = '${l}'`);
});

const TAMANHOS = [
  { nome: "computador", width: 1440, height: 900 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "celular", width: 390, height: 844 },
] as const;
const TEMAS = ["claro", "escuro"] as const;

async function foto(page: Page, pasta: string, nome: string, inteira = true) {
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(pasta, `${nome}.png`), fullPage: inteira });
}
const pastaDo = (t: (typeof TAMANHOS)[number]) => {
  const p = join(PASTA!, t.nome);
  mkdirSync(p, { recursive: true });
  return p;
};
/** Sem sessão (entrar, tablet): o tema vem só da página. */
const temaNaPagina = (page: Page, tema: string) => page.evaluate((t) => (document.documentElement.dataset.tema = t), tema);

async function digitar(page: Page, codigo: string) {
  const teclado = page.getByRole("dialog");
  for (const d of codigo) await teclado.getByRole("button", { name: d, exact: true }).click();
}

/** Um tablet novo: o gerente cadastra o aparelho como estação e a cozinheira entra com o código. */
async function novoTablet(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await entrar(page, "gerente");
  await page.goto("/estacoes");
  await page.getByLabel("Nome da estação").fill(`Fotos ${Date.now().toString(36).slice(-4)}`);
  await page.getByRole("button", { name: "Cadastrar ESTE aparelho como estação" }).click();
  await page.waitForURL("**/estacao");
  await page.getByRole("region", { name: "Equipe da cozinha" }).getByRole("button", { name: /Teste cozinheira/ }).click();
  await digitar(page, "2580");
  await expect(page.getByRole("button", { name: "Teste cozinheira, ativa agora" })).toBeVisible();
  return page;
}

test("atendente e cozinha: mesas, pedido, meus pedidos, produção e o tablet", async ({ page, browser }) => {
  test.setTimeout(900_000);
  // O pedido de exemplo: mesa 7 com X-Salada (bem passado) e café enviados, e mais um café esperando na comanda.
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido?mesa=7");
  await page.getByRole("button", { name: /^Escolher X-Salada,/ }).click();
  const janela = page.getByTestId("janela-escolher");
  await janela.getByRole("checkbox", { name: "Bem passado" }).check();
  await janela.getByRole("button", { name: /^Lançar/ }).click();
  await expect(janela).toBeHidden();
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await expect(page.getByTestId("item-na-comanda")).toHaveCount(2);
  await page.getByTestId("enviar-cozinha").click();
  await expect(page.getByRole("status").filter({ hasText: "Enviado para a cozinha" })).toBeVisible();
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await expect(page.getByTestId("item-na-comanda")).toHaveCount(1);
  // Um pedido no balcão, para Meus pedidos ter mais de um.
  await page.goto("/atendimento/novo-pedido");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await expect(page.getByTestId("item-na-comanda")).toHaveCount(1);

  // A cozinha começa o café; o hambúrguer fica novo.
  const tablet = await novoTablet(browser);
  const cafe = tablet.getByRole("listitem", { name: /^Mesa 7, Cafeteria/ });
  await expect(cafe).toBeVisible({ timeout: 15_000 });
  await cafe.getByRole("button", { name: "Iniciar" }).click();
  await expect(cafe).toContainText("Em preparo");

  for (const tema of TEMAS) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login IN ('atendente', 'cozinheira')`);
    // Atendente.
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      const pasta = pastaDo(t);
      await page.goto("/atendimento");
      await expect(page.getByTestId("mesa-7")).toBeVisible();
      await foto(page, pasta, `mesas-${tema}`);
      await page.getByTestId("mesa-7").click();
      await expect(page.getByTestId("mesa-andamento")).toBeVisible();
      await foto(page, pasta, `mesas-mesa-aberta-${tema}`, false);
      await page.keyboard.press("Escape");

      await page.goto("/atendimento/novo-pedido?mesa=7");
      await expect(page.getByTestId("item-enviado").first()).toBeVisible();
      await foto(page, pasta, `novo-pedido-mesa-${tema}`);
      await page.getByRole("button", { name: /^Escolher X-Salada,/ }).click();
      await expect(page.getByTestId("janela-escolher")).toBeVisible();
      await foto(page, pasta, `novo-pedido-escolher-${tema}`, false);
      await page.keyboard.press("Escape");
      await page.goto("/atendimento/novo-pedido");
      await expect(page.getByRole("button", { name: /^Lançar Café expresso,/ })).toBeVisible();
      await foto(page, pasta, `novo-pedido-balcao-${tema}`);

      await page.goto("/atendimento/pedidos");
      await expect(page.getByText("Mesa 7").first()).toBeVisible();
      await foto(page, pasta, `meus-pedidos-${tema}`);
    }
  }

  // Cozinha: a Produção (cozinheira) e o tablet.
  await page.context().clearCookies();
  await entrar(page, "cozinheira");
  for (const tema of TEMAS) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'cozinheira'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      await tablet.setViewportSize({ width: t.width, height: t.height });
      const pasta = pastaDo(t);
      await page.goto("/producao");
      await expect(page.getByText("X-Salada").first()).toBeVisible();
      await foto(page, pasta, `producao-${tema}`);

      await tablet.reload();
      await expect(tablet.getByRole("listitem", { name: /^Mesa 7, Hambúrgueres/ })).toBeVisible();
      await temaNaPagina(tablet, tema);
      await foto(tablet, pasta, `estacao-${tema}`);
      await tablet.getByRole("region", { name: "Equipe da cozinha" }).getByRole("button", { name: /Teste auxiliar cozinha/ }).click();
      await expect(tablet.getByRole("dialog")).toBeVisible();
      await foto(tablet, pasta, `estacao-teclado-${tema}`, false);
      await tablet.getByRole("button", { name: "Cancelar" }).click();
    }
  }
  await tablet.context().close();
});

test("entrar (com erro) e segundo fator", async ({ browser }) => {
  test.setTimeout(600_000);
  for (const tema of TEMAS) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'dono'`);
    for (const t of TAMANHOS) {
      const ctx = await browser.newContext({ viewport: { width: t.width, height: t.height } });
      const page = await ctx.newPage();
      const pasta = pastaDo(t);
      await page.goto("/entrar");
      await temaNaPagina(page, tema);
      await foto(page, pasta, `entrar-${tema}`);
      await page.getByLabel("Usuário").fill("pessoa.inventada");
      await page.getByLabel("Senha").fill("senha-errada-123");
      await page.getByRole("button", { name: "Entrar" }).click();
      await expect(page.getByText(/Usuário ou senha/)).toBeVisible();
      await foto(page, pasta, `entrar-erro-${tema}`);

      zerarSegundoFator("dono");
      await page.getByLabel("Usuário").fill("dono");
      await page.getByLabel("Senha").fill(SENHA);
      await page.getByRole("button", { name: "Entrar" }).click();
      await page.waitForURL("**/segundo-fator");
      await expect(page.locator(".qr svg")).toBeVisible();
      await foto(page, pasta, `segundo-fator-${tema}`);
      await ctx.close();
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'dono'`);
});
