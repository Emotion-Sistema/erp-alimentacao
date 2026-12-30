import { expect, test, type Page } from "@playwright/test";
import { entrar, janelaEmGaveta, loginDoCargo, semEstouroDeLargura } from "./ajudas";

// Despesas fixas (E30 PR 7b, decisão 0079, H13 com a resposta R5): a lista padrão com gaveta; o administrador lança a despesa
// fixa com o rateio pelo formulário (a soma tem de dar 100%); o sócio aprova (quem lançou não); o administrador lança a conta
// de um mês, e a gaveta da conta a pagar mostra a origem "despesa fixa" e o rateio; o financeiro só vê; o celular (390) sem
// estouro. Só dados fictícios, feitos pela própria tela.

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

const sufixo = Math.random().toString(36).slice(2, 7);
const nome = `Aluguel fictício ${sufixo}`;
let contaId = 0;

const linha = (page: Page) => page.getByRole("row").filter({ hasText: nome });
async function abrir(page: Page) {
  await page.goto("/financeiro/despesas-fixas");
  await linha(page).getByRole("button", { name: `Abrir a despesa fixa ${nome}` }).click();
  return page.getByTestId("janela-despesa-fixa");
}

test("o administrador lança a despesa fixa com o rateio; a soma tem de dar 100%", async ({ page }) => {
  await entrar(page, loginDoCargo("administrador"), true);
  await page.goto("/financeiro/despesas-fixas");
  await expect(page.getByRole("heading", { level: 1, name: "Despesas fixas" })).toBeAttached();
  await page.getByTestId("lancar-despesa-fixa").click();
  const janela = page.getByTestId("janela-lancar-despesa-fixa");
  await janelaEmGaveta(page, janela);
  await janela.getByTestId("campo-descricao").fill(nome);
  await janela.getByTestId("campo-categoria").selectOption({ index: 1 });
  await janela.getByTestId("campo-valor").fill("3.000,00");
  await janela.getByTestId("campo-dia").fill("31");
  await janela.getByTestId("campo-rateio-cozinha").fill("70");
  await janela.getByTestId("campo-rateio-delivery").fill("20");
  await expect(janela.getByTestId("soma-do-rateio")).toHaveText("Soma: 90%");
  await janela.getByTestId("salvar-despesa-fixa").click();
  await expect(janela).toContainText("precisa dar 100%");
  await janela.getByTestId("campo-rateio-delivery").fill("30");
  await janela.getByTestId("salvar-despesa-fixa").click();
  const gaveta = page.getByTestId("janela-despesa-fixa");
  await expect(gaveta.getByTestId("rateio-da-despesa")).toContainText("Cozinha 70% · Delivery 30%");
  await expect(gaveta).toContainText("A aprovar");
  await expect(gaveta).toContainText("R$ 3.000,00 por mês, vence dia 31");
  await expect(gaveta.getByTestId("repetir-da-despesa")).toContainText("Desligado");
  // Quem lançou não aprova.
  await expect(gaveta.getByTestId("aprovar-despesa-fixa")).toHaveCount(0);
  await gaveta.getByRole("tab", { name: "Histórico" }).click();
  await expect(gaveta.getByTestId("historico-da-despesa")).toContainText("Lançada por");
});

test("o sócio aprova a despesa fixa", async ({ page }) => {
  await entrar(page, loginDoCargo("gerente_geral"), true);
  const gaveta = await abrir(page);
  await gaveta.getByTestId("aprovar-despesa-fixa").click();
  await expect(gaveta.getByTestId("aprovar-despesa-fixa")).toHaveCount(0);
  await expect(gaveta).toContainText("Aprovada");
  await gaveta.getByRole("tab", { name: "Histórico" }).click();
  await expect(gaveta.getByTestId("historico-da-despesa")).toContainText("Aprovada por");
});

test("o administrador lança a conta de um mês; a gaveta da conta a pagar mostra a origem e o rateio", async ({ page }) => {
  await entrar(page, loginDoCargo("administrador"), true);
  const gaveta = await abrir(page);
  await gaveta.getByTestId("lancar-conta-do-mes").click();
  await gaveta.getByTestId("campo-valor-do-mes").fill("3.120,00");
  await page.getByTestId("confirmar-conta-do-mes").click();
  const aviso = gaveta.getByTestId("aviso-conta-lancada");
  await expect(aviso).toContainText("R$ 3.120,00");
  contaId = Number((await aviso.innerText()).match(/Conta nº (\d+)/)![1]);
  await gaveta.getByRole("tab", { name: "Contas" }).click();
  await expect(gaveta.getByTestId("contas-da-despesa")).toContainText(`conta nº ${contaId}, lançada à mão`);
  await page.goto("/financeiro/contas-a-pagar");
  await page.getByRole("button", { name: `Abrir a conta ${nome}` }).first().click();
  const conta = page.getByTestId("janela-conta-a-pagar");
  await expect(conta.getByTestId("origem-da-conta")).toContainText(`Despesa fixa “${nome}”`);
  await expect(conta.getByTestId("origem-da-conta")).toContainText("lançada à mão");
  await expect(conta.getByTestId("rateio-da-conta")).toContainText("Cozinha 70% · Delivery 30%");
  await expect(conta.getByTestId("numero-da-conta")).toContainText(`Nº ${contaId}`);
});

test("os meses sem conta do \"repetir\": cada um com o botão de lançar a conta deste mês, pela própria despesa fixa (L1)", async ({ page }) => {
  const repete = `Internet fictícia ${sufixo}`;
  await entrar(page, loginDoCargo("administrador"), true);
  await page.goto("/financeiro/despesas-fixas");
  await page.getByTestId("lancar-despesa-fixa").click();
  const janela = page.getByTestId("janela-lancar-despesa-fixa");
  await janela.getByTestId("campo-descricao").fill(repete);
  await janela.getByTestId("campo-categoria").selectOption({ index: 1 });
  await janela.getByTestId("campo-valor").fill("150,00");
  await janela.getByTestId("campo-dia").fill("28");
  await janela.getByTestId("campo-repetir").check();
  const desde = await janela.getByTestId("campo-desde").inputValue();
  await janela.getByTestId("salvar-despesa-fixa").click();
  const gaveta = page.getByTestId("janela-despesa-fixa");
  await expect(gaveta.getByTestId("repetir-da-despesa")).toContainText("Ligado");
  await gaveta.getByRole("tab", { name: "Contas" }).click();
  await expect(gaveta.getByTestId(`mes-sem-conta-${desde}`)).toBeVisible();
  await gaveta.getByTestId(`lancar-mes-${desde}`).click();
  await expect(gaveta.getByTestId("campo-mes")).toHaveValue(desde);
  await page.getByTestId("confirmar-conta-do-mes").click();
  await expect(gaveta.getByTestId("aviso-conta-lancada")).toContainText("R$ 150,00");
  await gaveta.getByRole("tab", { name: "Contas" }).click();
  await expect(gaveta.getByTestId(`mes-sem-conta-${desde}`)).toHaveCount(0);
  await expect(gaveta.getByTestId(`conta-do-mes-${desde}`)).toContainText("lançada à mão");
});

test("o financeiro vê a despesa fixa, mas não lança nem muda", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await page.goto("/financeiro/despesas-fixas");
  await expect(linha(page)).toHaveCount(1);
  await expect(page.getByTestId("lancar-despesa-fixa")).toHaveCount(0);
  const gaveta = await abrir(page);
  await expect(gaveta.getByTestId("rateio-da-despesa")).toContainText("Cozinha 70%");
  await expect(gaveta.getByTestId("mudar-despesa-fixa")).toHaveCount(0);
  await expect(gaveta.getByTestId("lancar-conta-do-mes")).toHaveCount(0);
});

for (const cargo of ["gerente", "caixa"])
  test(`${cargo} é recusado na tela e na API`, async ({ page }) => {
    await entrar(page, loginDoCargo(cargo));
    await page.goto("/financeiro/despesas-fixas");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    expect((await page.request.get("/api/financeiro/despesas-fixas")).status()).toBe(403);
  });

test.describe("no celular", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("a lista em cartões, sem estouro de largura, e o botão flutuante de lançar", async ({ page }) => {
    await entrar(page, loginDoCargo("administrador"), true);
    await page.goto("/financeiro/despesas-fixas");
    await expect(page.getByRole("button", { name: `Abrir a despesa fixa ${nome}` })).toBeVisible();
    await expect(page.getByRole("button", { name: "Lançar despesa fixa" })).toBeVisible();
    await semEstouroDeLargura(page);
  });
});
