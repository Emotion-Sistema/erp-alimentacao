import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, entrar, SENHA, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * Fotos de antes e depois da parte 12a do layout novo (decisão 0042): os aplicativos de função do caixa e do motoboy
 * (Início do turno fechado e aberto, com a sangria e o fechamento abertos; Receber, com a conta aberta e o troco; Mapa
 * de mesas; Conta do funcionário; Motoboys; e Minhas entregas, do motoboy). Só roda quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-12a.spec.ts
 * Computador (1440), tablet (1280) e celular (390), no claro e no escuro. As mesmas fotos nas duas versões.
 * Só dados fictícios (a semente dos testes de tela).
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
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(pasta, `${nome}.png`), fullPage: inteira });
}

/** Fecha o caixa do operador fictício pela API, às cegas (contagem vazia), se estiver aberto. */
async function fecharSeAberto(api: APIRequestContext) {
  const sit = await (await api.get("/api/caixa")).json();
  if (sit.sessao) {
    const r = await api.post("/api/caixa/fechar", { data: { contado: {}, deixado: {}, chave: `fotos-fechar-${Date.now()}` } });
    expect(r.ok(), await r.text()).toBe(true);
  }
}

/** Abre o caixa e lança uma sangria autorizada pelo supervisor (dados fictícios). */
async function abrirComSangria(api: APIRequestContext) {
  const sit = await (await api.get("/api/caixa")).json();
  const livre = sit.terminais.find((t: { ocupadoPor: string | null }) => !t.ocupadoPor).id;
  const r = await api.post("/api/caixa/abrir", {
    data: { terminalId: livre, fundo: { "5000": 2, "1000": 5 }, checklist: sit.checklist, justificativa: "Fotos do layout", chave: `fotos-abrir-${Date.now()}` },
  });
  expect(r.ok(), await r.text()).toBe(true);
  const s = await api.post("/api/caixa/movimento", {
    data: { tipo: "sangria", valorCentavos: 4000, motivo: "Gaveta cheia, levado ao cofre", envelope: `F${Date.now() % 1000000000}`, autorizacao: { login: "supervisor", senha: SENHA }, chave: `fotos-sangria-${Date.now()}` },
  });
  expect(s.ok(), await s.text()).toBe(true);
}

test.afterAll(() => voltarHorarioDaLoja());

test("caixa e motoboy: turno, receber, mesas, conta do funcionário, motoboys e entregas", async ({ page, browser }) => {
  test.setTimeout(900_000);
  abrirLojaParaOTeste();
  // Uma conta pedida na mesa (o atendente lança um café, envia e pede a conta).
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await page.getByTestId("enviar-cozinha").click();
  await expect(page.getByRole("status")).toContainText("Enviado para a cozinha");
  const resposta = page.waitForResponse((r) => r.url().endsWith("/api/pedidos/pedir-conta"));
  await page.getByTestId("pedir-conta").click();
  const pedidoId = ((await (await resposta).json()) as { pedidoId: number }).pedidoId;

  await page.context().clearCookies();
  await entrar(page, "caixa");
  const motoboy = await (await browser.newContext()).newPage();
  await entrar(motoboy, "motoboy");

  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login IN ('caixa', 'motoboy')`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      await motoboy.setViewportSize({ width: t.width, height: t.height });
      const pasta = join(PASTA!, t.nome);
      mkdirSync(pasta, { recursive: true });

      // Início do turno, com o caixa fechado.
      await fecharSeAberto(page.request);
      await page.goto("/caixa");
      await expect(page.getByTestId("abrir-caixa")).toBeVisible();
      await foto(page, pasta, `turno-abrir-${tema}`);

      // Caixa aberto, com uma sangria; a sangria e o fechamento abertos.
      await abrirComSangria(page.request);
      await page.goto("/caixa");
      await expect(page.getByTestId("caixa-aberto")).toBeVisible();
      await foto(page, pasta, `turno-aberto-${tema}`);
      await page.getByRole("button", { name: "Sangria", exact: true }).click();
      await expect(page.getByTestId("janela-movimento")).toBeVisible();
      await foto(page, pasta, `turno-sangria-${tema}`, false);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("janela-movimento")).toBeHidden();
      await page.getByRole("button", { name: "Fechar o caixa", exact: true }).first().click();
      await expect(page.getByTestId("janela-fechar")).toBeVisible();
      await foto(page, pasta, `turno-fechar-${tema}`, false);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("janela-fechar")).toBeHidden();

      // Receber: o painel de contas e a conta aberta, com o dinheiro e o troco.
      await page.goto("/caixa/receber");
      const conta = page.getByTestId(`conta-${pedidoId}`);
      await expect(conta).toBeVisible();
      await foto(page, pasta, `receber-lista-${tema}`);
      await conta.getByRole("button", { name: /^Receber/ }).click();
      const janela = page.getByTestId("janela-conta");
      await expect(janela.getByTestId("itens-da-conta")).toBeVisible();
      await janela.getByRole("button", { name: "Dinheiro", exact: true }).click();
      await janela.getByTestId("valor-recebido").fill("50,00");
      await expect(janela.getByTestId("troco")).toBeVisible();
      await foto(page, pasta, `receber-conta-${tema}`, false);
      await page.keyboard.press("Escape");
      await expect(janela).toBeHidden();

      // Mapa de mesas, Conta do funcionário e Motoboys.
      await page.goto("/caixa/mesas");
      await expect(page.locator("button.mesa").first()).toBeVisible();
      await foto(page, pasta, `mesas-${tema}`);
      await page.goto("/caixa/funcionario");
      await page.getByTestId("login-funcionario").fill("atendente");
      await page.getByRole("button", { name: "Ver a conta" }).click();
      await expect(page.getByTestId("conta-funcionario")).toBeVisible();
      await foto(page, pasta, `funcionario-${tema}`);
      await page.goto("/caixa/motoboys");
      await expect(page.getByRole("heading", { name: "Motoboys", level: 1 })).toBeAttached();
      await foto(page, pasta, `motoboys-${tema}`);

      // Minhas entregas, do motoboy.
      await motoboy.goto("/entregas");
      await expect(motoboy.getByRole("heading", { name: "Minhas entregas", level: 1 })).toBeAttached();
      await foto(motoboy, pasta, `entregas-${tema}`);
    }
  }
  await fecharSeAberto(page.request);
  sql(`UPDATE usuario SET tema = 'claro' WHERE login IN ('caixa', 'motoboy')`);
  await motoboy.context().close();
});
