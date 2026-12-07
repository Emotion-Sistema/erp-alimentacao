import { expect, test } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, fecharPedidosAbertos, semEstouroDeLargura, voltarHorarioDaLoja } from "./ajudas";

// Alterar pedido (E13 parte 2; decisões 0011 e 0034): tirar item já enviado com motivo, aviso ao
// supervisor, a aba "Alterações de pedidos" do gerente e desistir da comanda sem envio.

test.beforeAll(() => abrirLojaParaOTeste());
test.afterAll(() => voltarHorarioDaLoja());
test.beforeEach(() => fecharPedidosAbertos());

test("atendente tira 1 café já enviado (cliente trocou, volta ao estoque) e o gerente vê em Alterações", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido?mesa=6");
  const cafe = page.getByRole("button", { name: /^Lançar Café expresso,/ });
  await cafe.click();
  await expect(page.getByLabel("Quantidade de Café expresso")).toHaveText("1");
  await cafe.click();
  await expect(page.getByLabel("Quantidade de Café expresso")).toHaveText("2");
  await page.getByTestId("enviar-cozinha").click();
  await expect(page.getByRole("status")).toContainText("Enviado para a cozinha");
  // Com algo na cozinha não há "Desistir da comanda".
  await expect(page.getByRole("button", { name: "Desistir da comanda" })).toHaveCount(0);

  await page.getByRole("button", { name: "Alterar Café expresso" }).click();
  const janela = page.getByTestId("janela-alterar");
  const tirar = janela.getByRole("button", { name: /^Tirar \d+x/ });
  await expect(tirar).toBeDisabled();
  await janela.getByRole("button", { name: "Tirar menos" }).click();
  await janela.getByLabel("Cliente trocou").check();
  await janela.getByLabel("Ainda não começou: volta ao estoque").check();
  await expect(tirar).toHaveText(/Tirar 1x/);
  await tirar.click();
  await expect(janela).toBeHidden();
  await expect(page.getByTestId("item-enviado")).toContainText("1 tirado");

  const pedidoId = consultar(`SELECT id FROM pedido WHERE mesa = 'm6' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = pedido.id)`);
  expect(
    consultar(`SELECT c.motivo_tipo || '|' || c.motivo || '|' || c.material_serve FROM pedido_item_cancelamento c JOIN pedido_item i ON i.id = c.pedido_item_id
      JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId}`),
  ).toBe("cliente_trocou|Cliente trocou|true");
  expect(consultar(`SELECT count(*) FROM aviso WHERE tipo = 'pedido.item_cancelado' AND dados->>'pedidoId' = '${pedidoId}'`)).toBe("1");

  // O atendente não tem a aba do gerente.
  await page.goto("/alteracoes");
  await expect(page.getByRole("heading", { name: "Alterações de pedidos" })).toHaveCount(0);

  await page.context().clearCookies();
  await entrar(page, "gerente");
  await page.goto("/alteracoes");
  await expect(page.getByRole("heading", { name: "Alterações de pedidos" })).toBeVisible();
  // Lista padrão (decisão 0042, parte 11b): os motivos viraram visões com a contagem.
  const linha = page.getByRole("row").filter({ hasText: `comanda ${pedidoId}` });
  await expect(linha).toContainText("1x Café expresso");
  await expect(linha).toContainText("Cliente trocou");
  await expect(linha).toContainText("Voltou ao estoque");
  await page.getByRole("tab", { name: /^Lançado errado/ }).click();
  await expect(page.getByRole("row").filter({ hasText: `comanda ${pedidoId}` })).toHaveCount(0);
  await page.getByRole("tab", { name: /^Cliente trocou/ }).click();
  await expect(page.getByRole("row").filter({ hasText: `comanda ${pedidoId}` })).toHaveCount(1);
  for (const largura of [390, 1440]) {
    await page.setViewportSize({ width: largura, height: 900 });
    await semEstouroDeLargura(page);
  }
});

test("desistir da comanda que não mandou nada: fecha como cancelada e volta à lista", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido");
  await page.getByLabel("Nome para chamar (opcional)").fill("Bia");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await expect(page.getByTestId("item-na-comanda")).toHaveCount(1);
  await page.getByRole("button", { name: "Desistir da comanda" }).click();
  await page.getByRole("button", { name: "Não" }).click();
  await page.getByRole("button", { name: "Desistir da comanda" }).click();
  await page.getByRole("button", { name: "Sim, desistir" }).click();
  await page.waitForURL("**/atendimento/pedidos");
  expect(consultar(`SELECT f.situacao FROM pedido p JOIN pedido_fim f ON f.pedido_id = p.id WHERE p.nome = 'Bia' ORDER BY p.id DESC LIMIT 1`)).toBe("cancelado");
  await expect(page.getByText("Balcão: Bia")).toHaveCount(0);
});
