import { expect, test } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, fecharPedidosAbertos, semEstouroDeLargura, voltarHorarioDaLoja } from "./ajudas";
import { perguntarDeNovo } from "./perguntar-de-novo";

// Comanda pela mesa com o QR Code (E13 parte 3; RC-20; decisão 0034): o supervisor gera o QR, o
// cliente entra pelo celular, marca e toca "Confirmar com o atendente" (antes "Encerrei"; responsável, 25/12/2026); o
// atendente, que está em outra tela, recebe uma vibração curta e a faixa pequena "Para confirmar" (sem janela, sem tirar o
// foco do que está digitando), o mapa mostra o número na mesa, e ele confere e envia só os do cliente.

test.beforeAll(() => abrirLojaParaOTeste());
test.afterAll(() => voltarHorarioDaLoja());
test.beforeEach(() => fecharPedidosAbertos());

test("QR da mesa: cliente marca pelo celular, pede para confirmar, o atendente é avisado sem atrapalhar a tela, confere e envia só os dele", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "supervisor");
  await page.goto("/atendimento");
  await page.getByTestId("mesa-4").click();
  await page.getByRole("button", { name: "Gerar QR Code da mesa" }).click();
  const link = (await page.getByTestId("mesa-qr-link").textContent())!.trim();
  expect(link).toMatch(/\/mesa\/[A-Za-z0-9_-]{32}$/);
  await expect(page.getByRole("img", { name: /QR Code da Mesa 4/ })).toBeVisible();

  // Celular do cliente com a mesa ainda fechada: só o cardápio e "Chamar o atendente".
  const celular = await browser.newContext({ viewport: { width: 360, height: 740 }, locale: "pt-BR" });
  const cliente = await celular.newPage();
  await cliente.goto(link);
  await expect(cliente.getByRole("heading", { name: "A mesa ainda não foi aberta" })).toBeVisible();
  await expect(cliente.getByRole("button", { name: /^Adicionar/ })).toHaveCount(0);

  // O atendente (aqui o supervisor) abre a comanda lançando um café.
  await page.goto("/atendimento/novo-pedido?mesa=4");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await expect(page.getByLabel("Quantidade de Café expresso")).toHaveText("1");

  await expect(cliente.getByRole("heading", { name: "Faça seu pedido pelo celular" })).toBeVisible();
  await cliente.getByLabel("Seu nome (opcional)").fill("Ana");
  await cliente.getByRole("button", { name: "Entrar na comanda" }).click();
  await expect(cliente.getByText("Você é Ana")).toBeVisible();
  await cliente.getByRole("button", { name: "Adicionar Café expresso" }).click();
  await cliente.getByRole("button", { name: "Mais um Café expresso" }).click();
  await expect(cliente.getByTestId("mq-na-comanda").filter({ hasText: "2x Café expresso" })).toBeVisible();
  // O café do atendente aparece, mas sem botões para o cliente.
  await expect(cliente.getByTestId("mq-na-comanda")).toHaveCount(2);
  await expect(cliente.getByRole("button", { name: "Tirar um Café expresso" })).toHaveCount(1);
  await semEstouroDeLargura(cliente);

  // Na comanda do atendente: Ana marcando; o item dela fica fora do envio até ela encerrar.
  const painel = page.getByTestId("clientes-da-mesa");
  await expect(painel).toContainText("Ana");
  await expect(painel).toContainText("Marcando");
  await expect(page.getByTestId("item-na-comanda").filter({ hasText: "Do cliente: Ana" })).toBeVisible();
  await expect(page.getByTestId("item-na-comanda").filter({ hasText: "Do cliente: Ana" }).getByLabel("Enviar agora")).not.toBeChecked();

  // O atendente vai lançar o pedido de outra mesa e está digitando na busca quando o cliente pede para confirmar.
  await page.goto("/atendimento/novo-pedido?mesa=5");
  const busca = page.getByLabel("Buscar produto");
  await busca.fill("caf");
  await expect(page.getByTestId("faixa-para-confirmar")).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as { __vibracoes: unknown[] }).__vibracoes = [];
  });
  await cliente.getByRole("button", { name: "Confirmar com o atendente" }).click();
  await expect(cliente.getByText("Você pediu para confirmar")).toBeVisible();
  await expect(cliente.getByRole("button", { name: /^Adicionar/ })).toHaveCount(0);
  // A faixa pequena no topo, com a mesa e o nome; uma vibração curta; nenhuma janela; o foco continua na busca.
  const faixa = page.getByTestId("faixa-para-confirmar");
  await expect(faixa).toBeVisible({ timeout: 15_000 });
  await expect(faixa.getByTestId("chip-para-confirmar")).toHaveText("Mesa 4: Ana");
  expect(await page.evaluate(() => (window as unknown as { __vibracoes: unknown[] }).__vibracoes)).toEqual([150]);
  expect(await page.locator("dialog[open], [aria-modal='true']").count()).toBe(0);
  await expect(busca).toBeFocused();
  await busca.pressSequentially("é");
  await expect(busca).toHaveValue("café");
  // Na faixa, a próxima consulta não vibra de novo.
  await perguntarDeNovo(page, "/api/pedidos/mesas");
  expect(await page.evaluate(() => (window as unknown as { __vibracoes: unknown[] }).__vibracoes)).toEqual([150]);
  // O mapa de mesas mostra o número na mesa.
  await page.goto("/atendimento");
  await expect(page.getByTestId("mesa-4-confirmar")).toHaveText("1");
  // Acesso rápido: o botão da faixa abre a comanda da mesa.
  await page.getByTestId("chip-para-confirmar").click();
  await expect(painel).toContainText("Quer confirmar");

  await painel.getByRole("button", { name: "Conferir" }).click();
  const conferir = page.getByTestId("janela-conferir");
  await expect(conferir).toContainText("2x Café expresso");
  await conferir.getByTestId("enviar-do-cliente").click();
  await expect(page.getByRole("status").filter({ hasText: "Enviado para a cozinha" })).toBeVisible();

  // Foi só o da Ana (uma baixa, um ticket); o café do atendente continua esperando na comanda.
  const pedidoId = consultar(`SELECT id FROM pedido WHERE mesa = 'm4' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = pedido.id)`);
  expect(consultar(`SELECT count(*) FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada'`)).toBe("1");
  expect(
    consultar(`SELECT string_agg(i.quantidade || '|' || (i.sessao_id IS NOT NULL)::text, ',') FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
      WHERE r.pedido_id = ${pedidoId} AND r.estado = 'enviada' AND i.removido_em IS NULL`),
  ).toBe("2|true");
  await expect(page.getByTestId("item-na-comanda")).toHaveCount(1);
  await expect(cliente.getByTestId("mq-na-cozinha").filter({ hasText: "2x Café expresso" })).toBeVisible();
  // Conferido e enviado: a faixa some.
  await expect(page.getByTestId("faixa-para-confirmar")).toHaveCount(0, { timeout: 15_000 });
  await celular.close();
});
