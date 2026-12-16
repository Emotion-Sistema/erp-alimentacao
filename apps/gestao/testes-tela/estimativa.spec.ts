import { expect, test } from "@playwright/test";
import { abrirLojaParaOTeste, entrar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

// Estimativa de tempo (E16, decisão 0037): capacidade por turno e ajustes em Tipos de produção, fila de
// agora e "Prometido x realizado" na Produção, e o atendente vendo a fila e a previsão ao lançar e
// depois de enviar. Só dados fictícios; o que muda volta ao que era.

test.describe.configure({ mode: "serial" });
// Lança café: a loja abre o dia todo (o teste pode rodar depois das 23h) e o horário volta no fim.
test.beforeAll(() => abrirLojaParaOTeste());
test.afterAll(() => voltarHorarioDaLoja());
test.use({ viewport: { width: 1280, height: 900 } });

test("gerente ajusta a capacidade de um turno e os tempos da previsão; tudo volta ao que era", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/cadastros/tipos-producao");
  const turnos = page.getByTestId("capacidade-por-turno");
  // Configurações › Cozinha e previsão (decisão 0042, parte 8): a capacidade é um bloco da seção.
  await expect(page.getByTestId("bloco-capacidade").getByRole("heading", { name: "Capacidade em cada turno" })).toBeVisible();
  const linha = turnos.getByRole("row").filter({ hasText: "Hambúrgueres" });
  await linha.getByRole("button", { name: "Ajustar" }).click();
  const janela = page.getByRole("dialog", { name: "Capacidade de Hambúrgueres por turno" });
  await expect(janela).toBeVisible();
  const primeiro = janela.getByRole("textbox").first();
  await primeiro.fill("0");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela.getByRole("alert")).toContainText("de 1 a 50 itens ao mesmo tempo, ou em branco");
  await primeiro.fill("3");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toBeHidden();
  await expect(page.getByText("Capacidade de Hambúrgueres em cada turno salva.")).toBeVisible();
  await expect(linha.getByRole("cell").nth(2)).toHaveText("3");
  // Volta: em branco vale a do tipo.
  await linha.getByRole("button", { name: "Ajustar" }).click();
  await page.getByRole("dialog", { name: "Capacidade de Hambúrgueres por turno" }).getByRole("textbox").first().fill("");
  await page.getByRole("dialog", { name: "Capacidade de Hambúrgueres por turno" }).getByRole("button", { name: "Salvar" }).click();
  await expect(linha.getByRole("cell").nth(2)).toHaveText("igual");

  const ajustes = page.getByTestId("ajustes-da-estimativa");
  // Cada tempo da previsão é um bloco; Salvar fica na barra "Alterações não salvas".
  await expect(ajustes.getByRole("heading", { name: "Conferência e elevador" })).toBeVisible();
  const elevador = ajustes.getByLabel("Conferência e elevador (min)");
  await expect(elevador).toHaveValue("2");
  await elevador.fill("3");
  await page.getByTestId("salvar-configuracoes").click();
  await expect(page.getByTestId("configuracoes-salvas")).toHaveText("Salvo: Conferência e elevador.");
  await page.reload();
  await expect(page.getByTestId("ajustes-da-estimativa").getByLabel("Conferência e elevador (min)")).toHaveValue("3");
  await page.getByTestId("ajustes-da-estimativa").getByLabel("Conferência e elevador (min)").fill("2");
  await page.getByTestId("salvar-configuracoes").click();
  await expect(page.getByTestId("configuracoes-salvas")).toHaveText("Salvo: Conferência e elevador.");
  await semEstouroDeLargura(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await semEstouroDeLargura(page);
});

test("capacidade de agora: por quem entrou no tablet; sem ninguém, a reserva (decisão 0065)", async ({ page, browser }) => {
  // Começa sem ninguém nos tablets (outro teste pode ter deixado alguém).
  const ninguem = `UPDATE estacao_presenca SET saiu_em = now(), motivo_saida = 'saiu', ativa_desde = NULL WHERE saiu_em IS NULL`;
  sql(ninguem);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    await entrar(page, "gerente");
    await page.goto("/cadastros/tipos-producao");
    const agora = page.getByTestId("capacidade-agora");
    await expect(agora.getByTestId("agora-cozinha")).toHaveText("Agora: ninguém entrou nos tablets da cozinha (vale a capacidade do turno, a reserva)");
    const linha = page.getByTestId("capacidade-por-turno").getByRole("row").filter({ hasText: "Hambúrgueres" });
    await expect(linha).toContainText("reserva");
    // A cozinheira entra num tablet novo (tela ainda não escolhida: mostra tudo).
    const tablet = await ctx.newPage();
    await entrar(tablet, "gerente");
    await tablet.goto("/estacoes");
    await tablet.getByLabel("Nome da estação").fill(`Capacidade ${Date.now().toString(36).slice(-4)}`);
    await tablet.getByRole("button", { name: "Cadastrar ESTE aparelho como estação" }).click();
    await tablet.waitForURL("**/estacao");
    await tablet.getByRole("region", { name: "Equipe da cozinha" }).getByRole("button", { name: /Teste cozinheira/ }).click();
    for (const d of "2580") await tablet.getByRole("dialog").getByRole("button", { name: d, exact: true }).click();
    await expect(tablet.getByRole("list", { name: "Quem está aqui" }).getByRole("button", { name: "Teste cozinheira, ativa agora" })).toBeVisible();
    await page.reload();
    await expect(agora.getByTestId("agora-cozinha")).toHaveText("Agora: 1 na cozinha (calculado por quem entrou)");
    await expect(agora.getByTestId("agora-cafeteria")).toHaveText("Agora: 1 na cafeteria (calculado por quem entrou)");
    await expect(linha).toContainText("1 no tablet");
    await semEstouroDeLargura(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await semEstouroDeLargura(page);
  } finally {
    await ctx.close();
    sql(ninguem);
  }
});

test("supervisor só vê: sem Ajustar e sem Salvar ajustes", async ({ page }) => {
  await entrar(page, "supervisor");
  await page.goto("/cadastros/tipos-producao");
  await expect(page.getByTestId("capacidade-por-turno")).toBeVisible();
  await expect(page.getByRole("button", { name: "Ajustar" })).toHaveCount(0);
  await expect(page.getByTestId("ajustes-da-estimativa").getByLabel("Conferência e elevador (min)")).toBeDisabled();
  await expect(page.getByTestId("salvar-configuracoes")).toHaveCount(0);
});

test("o atendente vê a fila antes de lançar e a previsão ao lançar e depois de enviar; a Produção mostra fila e prometido", async ({ page, browser }) => {
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido?mesa=11");
  await expect(page.getByTestId("fila-agora")).toContainText(/Cozinha/);
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await expect(page.getByTestId("se-enviar-agora")).toContainText(/Se enviar agora: .*min/);
  await page.getByTestId("enviar-cozinha").click();
  await expect(page.getByRole("status")).toContainText("Enviado para a cozinha");
  await expect(page.getByTestId("previsao-da-rodada").first()).toContainText(/min/);
  await semEstouroDeLargura(page);

  const gerente = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await entrar(gerente, "gerente");
  await gerente.goto("/producao");
  await expect(gerente.getByTestId("fila-por-tipo").getByRole("heading", { name: "Fila de agora" })).toBeVisible();
  // Modelo painel (decisão 0042, parte 12b): a fila de cada área num cartão com o número.
  await expect(gerente.getByTestId("numero-fila-area-cafeteria")).toBeVisible();
  const prometido = gerente.getByTestId("prometido-x-realizado");
  await expect(prometido.getByRole("heading", { name: "Prometido x realizado" })).toBeVisible();
  await prometido.getByRole("button", { name: "Últimos 30 dias" }).click();
  await expect(prometido.getByRole("button", { name: "Últimos 30 dias" })).toHaveAttribute("aria-current", "page");
  await expect(prometido.getByText(/ainda na produção|Nenhum pedido enviado/)).toBeVisible();
  await semEstouroDeLargura(gerente);
  await gerente.context().close();
});
