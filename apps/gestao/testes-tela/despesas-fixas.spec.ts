import { expect, test, type Page } from "@playwright/test";
import { consultar, entrar, janelaEmGaveta, loginDoCargo, semEstouroDeLargura } from "./ajudas";
import { diaDeGerar } from "../../../packages/dominio/src/financeiro-despesas-fixas-comum";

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

// ---------------------------------------------------------------- revisão do PR 772

const mesDaLoja = () => consultar("SELECT to_char(fin_mes_da_loja(id), 'YYYY-MM') FROM unidade ORDER BY id LIMIT 1");
const somarMes = (m: string, n: number) => {
  const [a, mm] = m.split("-").map(Number) as [number, number];
  const t = a * 12 + mm - 1 + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};
const contasNoMes = (descricao: string, mes: string) =>
  consultar(`SELECT count(*) FROM fin_conta_pagar_despesa_fixa l JOIN fin_despesa_fixa_versao v ON v.id = l.despesa_versao_id WHERE v.descricao = '${descricao}' AND l.mes = '${mes}-01'`);
/** O envio chega ao servidor e grava, mas a resposta se perde (como a rede caindo na volta). */
async function perderAResposta(page: Page, caminho: string) {
  await page.route(`**${caminho}`, async (r) => {
    if (r.request().method() !== "POST" || new URL(r.request().url()).pathname !== caminho) return r.fallback();
    expect((await r.fetch()).ok()).toBe(true);
    await r.abort("internetdisconnected");
  });
}
/** Uma despesa fixa nova pelo formulário (o administrador já entrou), com a gaveta dela aberta no fim. */
async function novaDespesa(page: Page, descricao: string, o: { repetir?: boolean } = {}) {
  await page.goto("/financeiro/despesas-fixas");
  await page.getByTestId("lancar-despesa-fixa").click();
  const janela = page.getByTestId("janela-lancar-despesa-fixa");
  await janela.getByTestId("campo-descricao").fill(descricao);
  await janela.getByTestId("campo-categoria").selectOption({ index: 1 });
  await janela.getByTestId("campo-valor").fill("200,00");
  await janela.getByTestId("campo-dia").fill("10");
  if (o.repetir) await janela.getByTestId("campo-repetir").check();
  await janela.getByTestId("salvar-despesa-fixa").click();
  const gaveta = page.getByTestId("janela-despesa-fixa");
  await expect(gaveta.getByTestId("rateio-da-despesa")).toBeVisible();
  return gaveta;
}

test("a conta de um mês com a resposta perdida, recarregar e lançar o mês seguinte: o seguinte entra e o primeiro continua uma conta só (B1)", async ({ page }) => {
  const descricao = `Energia perdida ${sufixo}`;
  const mes = mesDaLoja();
  const seguinte = somarMes(mes, 1);
  await entrar(page, loginDoCargo("administrador"), true);
  let gaveta = await novaDespesa(page, descricao);
  await gaveta.getByTestId("lancar-conta-do-mes").click();
  await expect(gaveta.getByTestId("campo-mes")).toHaveValue(mes);
  await perderAResposta(page, "/api/financeiro/despesas-fixas/conta-do-mes");
  await page.getByTestId("confirmar-conta-do-mes").click();
  await expect(gaveta.getByTestId("erro-conta-do-mes")).toBeVisible();
  expect(contasNoMes(descricao, mes)).toBe("1");
  await page.unroute("**/api/financeiro/despesas-fixas/conta-do-mes");
  await page.reload();
  await page.getByRole("button", { name: `Abrir a despesa fixa ${descricao}` }).click();
  gaveta = page.getByTestId("janela-despesa-fixa");
  // O envio pendente aparece na gaveta, fora do formulário (L4).
  await expect(gaveta.getByTestId("aviso-mes-pendente-na-gaveta")).toContainText(mes.split("-").reverse().join("/"));
  // O mês seguinte: sem a pendência do outro mês, com uma chave só dele.
  await gaveta.getByTestId("lancar-conta-do-mes").click();
  await gaveta.getByTestId("campo-mes").fill(seguinte);
  await expect(gaveta.getByTestId("aviso-mes-pendente")).toHaveCount(0);
  await page.getByTestId("confirmar-conta-do-mes").click();
  await expect(gaveta.getByTestId("aviso-conta-lancada")).toContainText(seguinte.split("-").reverse().join("/"));
  expect(contasNoMes(descricao, seguinte)).toBe("1");
  expect(contasNoMes(descricao, mes)).toBe("1");
  // O primeiro mês de novo: o envio pendente confere sem gravar outra (o mesmo envio).
  await gaveta.getByTestId("aviso-mes-pendente-na-gaveta-conferir").click();
  await expect(gaveta.getByTestId("campo-mes")).toHaveValue(mes);
  await expect(gaveta.getByTestId("aviso-mes-pendente")).toBeVisible();
  await page.getByTestId("confirmar-conta-do-mes").click();
  await expect(gaveta.getByTestId("aviso-conta-lancada")).toBeVisible();
  expect(contasNoMes(descricao, mes)).toBe("1");
  await expect(gaveta.getByTestId("aviso-mes-pendente-na-gaveta")).toHaveCount(0);
});

test("o mês que já tem conta: a tela diz que já foi lançada e apaga a pendência; duplo toque lança uma conta só (L1 e L5)", async ({ page }) => {
  const descricao = `Água fictícia ${sufixo}`;
  const mes = mesDaLoja();
  await entrar(page, loginDoCargo("administrador"), true);
  const gaveta = await novaDespesa(page, descricao);
  await gaveta.getByTestId("lancar-conta-do-mes").click();
  await page.getByTestId("confirmar-conta-do-mes").dblclick();
  await expect(gaveta.getByTestId("aviso-conta-lancada")).toBeVisible();
  expect(contasNoMes(descricao, mes)).toBe("1");
  // De novo o mesmo mês (com outra chave): "A conta deste mês já foi lançada", sem pendência guardada.
  await gaveta.getByTestId("lancar-conta-do-mes").click();
  await gaveta.getByTestId("campo-mes").fill(mes);
  await page.getByTestId("confirmar-conta-do-mes").click();
  await expect(gaveta.getByTestId("erro-conta-do-mes")).toContainText("A conta deste mês já foi lançada");
  await gaveta.getByRole("button", { name: "Voltar" }).click();
  await expect(gaveta.getByTestId("aviso-mes-pendente-na-gaveta")).toHaveCount(0);
  expect(contasNoMes(descricao, mes)).toBe("1");
});

test("mudar com a resposta perdida: a gaveta avisa, conferir abre o mesmo conteúdo e grava uma versão só (L5)", async ({ page }) => {
  const descricao = `Internet perdida ${sufixo}`;
  const versoes = () => consultar(`SELECT count(*) FROM fin_despesa_fixa_versao v WHERE v.despesa_id = (SELECT despesa_id FROM fin_despesa_fixa_versao WHERE descricao = '${descricao}' LIMIT 1)`);
  await entrar(page, loginDoCargo("administrador"), true);
  const gaveta = await novaDespesa(page, descricao);
  await gaveta.getByTestId("mudar-despesa-fixa").click();
  const form = page.getByTestId("janela-lancar-despesa-fixa");
  await form.getByTestId("campo-valor").fill("230,00");
  await form.getByTestId("campo-motivo").fill("Reajuste do plano");
  await perderAResposta(page, "/api/financeiro/despesas-fixas/mudar");
  await form.getByTestId("salvar-despesa-fixa").click();
  await expect(form.getByText("Sem conexão com o servidor.", { exact: false })).toBeVisible();
  expect(versoes()).toBe("2");
  await page.unroute("**/api/financeiro/despesas-fixas/mudar");
  await form.getByRole("button", { name: "Cancelar" }).click();
  await form.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(gaveta.getByTestId("aviso-mudanca-pendente-na-gaveta")).toBeVisible();
  await gaveta.getByTestId("aviso-mudanca-pendente-na-gaveta-conferir").click();
  await expect(form.getByTestId("aviso-pendente")).toBeVisible();
  await expect(form.getByTestId("campo-valor")).toHaveValue("230,00");
  await form.getByTestId("salvar-despesa-fixa").click();
  await expect(page.getByTestId("janela-despesa-fixa")).toContainText("R$ 230,00 por mês");
  expect(versoes()).toBe("2");
  await expect(page.getByTestId("janela-despesa-fixa").getByTestId("aviso-mudanca-pendente-na-gaveta")).toHaveCount(0);
});

test("o financeiro vê os meses sem conta, mas não o botão de lançar (L5)", async ({ page }) => {
  const descricao = `Seguro fictício ${sufixo}`;
  await entrar(page, loginDoCargo("administrador"), true);
  await novaDespesa(page, descricao, { repetir: true });
  await entrar(page, loginDoCargo("financeiro"));
  await page.goto("/financeiro/despesas-fixas");
  await page.getByRole("button", { name: `Abrir a despesa fixa ${descricao}` }).click();
  const gaveta = page.getByTestId("janela-despesa-fixa");
  await gaveta.getByRole("tab", { name: "Contas" }).click();
  await expect(gaveta.getByTestId("meses-sem-conta")).toBeVisible();
  await expect(gaveta.locator('[data-testid^="lancar-mes-"]')).toHaveCount(0);
});

// ---------------------------------------------------------------- 2ª rodada da revisão do PR 772

test("a resposta atrasada não fecha nem trava o formulário do outro mês (L1 e L2)", async ({ page }) => {
  const descricao = `Gás atrasado ${sufixo}`;
  const mes = mesDaLoja();
  const seguinte = somarMes(mes, 1);
  await entrar(page, loginDoCargo("administrador"), true);
  const gaveta = await novaDespesa(page, descricao);
  // O primeiro envio demora a responder (o servidor grava; a resposta chega 4 segundos depois).
  let soltar: () => void = () => {};
  const solto = new Promise<void>((r) => (soltar = r));
  let primeiro = true;
  await page.route("**/api/financeiro/despesas-fixas/conta-do-mes", async (r) => {
    if (!primeiro) return r.continue();
    primeiro = false;
    const resposta = await r.fetch();
    await solto;
    await r.fulfill({ response: resposta });
  });
  await gaveta.getByTestId("lancar-conta-do-mes").click();
  await page.getByTestId("confirmar-conta-do-mes").click();
  await expect.poll(() => contasNoMes(descricao, mes)).toBe("1");
  // Volta e abre o formulário de novo, no mês seguinte, antes da resposta chegar.
  await gaveta.getByRole("button", { name: "Voltar" }).click();
  await gaveta.getByTestId("lancar-conta-do-mes").click();
  await gaveta.getByTestId("campo-mes").fill(seguinte);
  await gaveta.getByTestId("campo-valor-do-mes").fill("210,00");
  soltar();
  // A resposta velha chegou: o formulário do mês seguinte continua aberto, com o que foi digitado, e o botão funciona.
  await expect(gaveta.getByTestId("aviso-conta-lancada")).toHaveCount(0);
  await expect(gaveta.getByTestId("campo-mes")).toHaveValue(seguinte);
  await expect(page.getByTestId("confirmar-conta-do-mes")).toBeEnabled();
  await page.getByTestId("confirmar-conta-do-mes").click();
  await expect(gaveta.getByTestId("aviso-conta-lancada")).toContainText("R$ 210,00");
  expect(contasNoMes(descricao, seguinte)).toBe("1");
  expect(contasNoMes(descricao, mes)).toBe("1");
});

test("dois meses com envio pendente: cada mês mostra o seu, e cada um entra uma vez só", async ({ page }) => {
  const descricao = `Luz pendente ${sufixo}`;
  const mes = mesDaLoja();
  const seguinte = somarMes(mes, 1);
  await entrar(page, loginDoCargo("administrador"), true);
  const gaveta = await novaDespesa(page, descricao);
  await perderAResposta(page, "/api/financeiro/despesas-fixas/conta-do-mes");
  await gaveta.getByTestId("lancar-conta-do-mes").click();
  await gaveta.getByTestId("campo-valor-do-mes").fill("111,00");
  await page.getByTestId("confirmar-conta-do-mes").click();
  await expect(gaveta.getByTestId("erro-conta-do-mes")).toBeVisible();
  await gaveta.getByTestId("campo-mes").fill(seguinte);
  // O mês seguinte não tem pendência: o valor digitado fica (L2).
  await expect(gaveta.getByTestId("aviso-mes-pendente")).toHaveCount(0);
  await expect(gaveta.getByTestId("campo-valor-do-mes")).toHaveValue("111,00");
  await gaveta.getByTestId("campo-valor-do-mes").fill("222,00");
  await page.getByTestId("confirmar-conta-do-mes").click();
  await expect(gaveta.getByTestId("erro-conta-do-mes")).toBeVisible();
  await page.unroute("**/api/financeiro/despesas-fixas/conta-do-mes");
  // Cada mês com o seu envio pendente (o valor e o aviso daquele mês).
  await gaveta.getByTestId("campo-mes").fill(mes);
  await expect(gaveta.getByTestId("aviso-mes-pendente")).toContainText(mes.split("-").reverse().join("/"));
  await expect(gaveta.getByTestId("campo-valor-do-mes")).toHaveValue("111,00");
  await gaveta.getByTestId("campo-mes").fill(seguinte);
  await expect(gaveta.getByTestId("aviso-mes-pendente")).toContainText(seguinte.split("-").reverse().join("/"));
  await expect(gaveta.getByTestId("campo-valor-do-mes")).toHaveValue("222,00");
  await page.getByTestId("confirmar-conta-do-mes").click();
  await expect(gaveta.getByTestId("aviso-conta-lancada")).toContainText("R$ 222,00");
  await gaveta.getByTestId("lancar-conta-do-mes").click();
  await gaveta.getByTestId("campo-mes").fill(mes);
  await expect(gaveta.getByTestId("aviso-mes-pendente")).toBeVisible();
  await page.getByTestId("confirmar-conta-do-mes").click();
  await expect(gaveta.getByTestId("aviso-conta-lancada")).toContainText("R$ 111,00");
  expect(contasNoMes(descricao, mes)).toBe("1");
  expect(contasNoMes(descricao, seguinte)).toBe("1");
});

test("o texto do \"repetir todo mês\": o \"a partir de\" e a próxima data de gerar que ainda não passou (L3)", async ({ page }) => {
  const descricao = `Aluguel repetido ${sufixo}`;
  const mes = mesDaLoja();
  const hoje = consultar("SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') FROM unidade ORDER BY id LIMIT 1");
  await entrar(page, loginDoCargo("administrador"), true);
  const gaveta = await novaDespesa(page, descricao, { repetir: true });
  let proximo = mes;
  while (diaDeGerar(proximo, 10) < hoje) proximo = somarMes(proximo, 1);
  const curto = (d: string) => d.split("-").reverse().join("/");
  await expect(gaveta.getByTestId("repetir-da-despesa")).toHaveText(
    `Repetir todo mêsLigado, a partir de ${curto(mes)}. A conta de ${curto(proximo)} sai sozinha em ${curto(diaDeGerar(proximo, 10))}.`,
  );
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
