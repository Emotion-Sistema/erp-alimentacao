import { expect, test, type Browser, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, operadorDoCaixa, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

// Pix integrado, parte 1 (E19, decisão 0043): no Receber, a forma Pix gera o QR com o provedor de SIMULAÇÃO (o servidor
// de teste roda como a homologação). A tela espera o aviso do banco consultando o servidor e vira Pago sozinha; a conta
// fecha com Pago + Entregue. "Gerar outro", "Receber de outro jeito" e "Simular pagamento (teste)". Atendente e cozinha
// recusados. Só dados fictícios.

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

const fecharCaixaDaSemente = () => {
  sql(`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT id, 0, '{}', 0, '{}', 'tela-pix-' || id, operador_id FROM caixa_sessao WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'caixa')`);
  sql(`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'caixa')`);
};
test.beforeAll(() => {
  abrirLojaParaOTeste();
  fecharCaixaDaSemente();
});
test.afterAll(() => {
  fecharCaixaDaSemente();
  voltarHorarioDaLoja();
});

/** O atendente lança um café no balcão, envia e (se pedido) marca entregue. */
async function pedidoDoAtendente(page: Page, entregue: boolean): Promise<number> {
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  const resposta = page.waitForResponse((r) => r.url().endsWith("/api/pedidos/enviar"));
  await page.getByTestId("enviar-cozinha").click();
  const envio = (await (await resposta).json()) as { pedidoId: number; rodadaId: number };
  if (entregue) expect((await page.request.post("/api/pedidos/entregue", { data: { pedidoId: envio.pedidoId, rodadaId: envio.rodadaId } })).ok()).toBeTruthy();
  return envio.pedidoId;
}

async function caixaAberto(browser: Browser, largura = 1280): Promise<Page> {
  const caixa = await (await browser.newContext({ viewport: { width: largura, height: 900 } })).newPage();
  await entrar(caixa, "caixa");
  const sit = await (await caixa.request.get("/api/caixa")).json();
  if (!sit.sessao) {
    const r = await caixa.request.post("/api/caixa/abrir", {
      data: { operador: await operadorDoCaixa(caixa.request), terminalId: sit.terminais.find((t: { ocupadoPor: string | null }) => !t.ocupadoPor).id, fundo: {}, checklist: sit.checklist, justificativa: "Teste de tela", chave: `tela-pix-abrir-${Date.now()}` },
    });
    expect(r.ok()).toBeTruthy();
  }
  return caixa;
}

test("gerar o Pix, o banco confirma e a tela vira Pago sozinha; a conta paga e o pedido fecha", async ({ page, browser }) => {
  const pedidoId = await pedidoDoAtendente(page, true);
  const caixa = await caixaAberto(browser);
  await caixa.goto(`/caixa/receber?pedido=${pedidoId}`);
  const janela = caixa.getByTestId("janela-conta");
  const falta = await janela.getByTestId("falta-pagar").innerText();
  await janela.getByRole("button", { name: "Pix", exact: true }).click();
  await expect(janela.getByTestId("pix-explica")).toContainText("confirmação do banco chega sozinha");
  await janela.getByTestId("gerar-pix").click();
  const painel = janela.getByTestId("painel-pix");
  await expect(painel.getByRole("img", { name: /QR Code do Pix/ })).toBeVisible();
  await expect(painel.getByTestId("pix-valor")).toHaveText(falta);
  await expect(painel.getByTestId("pix-copia-e-cola")).toHaveValue(/PIX SIMULADO - NAO PAGUE/);
  await expect(painel.getByTestId("pix-situacao")).toContainText("Esperando o pagamento");
  await expect(painel.getByTestId("pix-tempo")).toHaveText(/^1[45]:\d\d$/);
  await expect(painel.getByText("Pix de teste: este código não vale em banco nenhum.")).toBeVisible();
  await semEstouroDeLargura(caixa);

  // O "banco" confirma por fora da tela (como o aviso chegaria): a tela descobre sozinha, sem recarregar.
  const id = Number(consultar(`SELECT id FROM pix_cobranca WHERE pedido_id = ${pedidoId} AND estado = 'aguardando'`));
  const outro = await (await browser.newContext()).newPage();
  await entrar(outro, "caixa");
  expect((await outro.request.post("/api/caixa/pix/simular", { data: { id } })).ok()).toBeTruthy();
  await outro.context().close();
  await expect(caixa.getByText(/conta paga e pedido fechado/)).toBeVisible({ timeout: 15_000 });
  expect(consultar(`SELECT situacao FROM pedido_fim WHERE pedido_id = ${pedidoId}`)).toBe("fechado");
  expect(consultar(`SELECT count(*) FROM pedido_pagamento WHERE pedido_id = ${pedidoId} AND por IS NULL AND forma = 'pix'`)).toBe("1");
  await caixa.context().close();
});

test("gerar outro, receber de outro jeito e simular pagamento (teste)", async ({ page, browser }) => {
  const pedidoId = await pedidoDoAtendente(page, false);
  const caixa = await caixaAberto(browser);
  await caixa.goto(`/caixa/receber?pedido=${pedidoId}`);
  const janela = caixa.getByTestId("janela-conta");
  await janela.getByRole("button", { name: "Pix", exact: true }).click();
  await janela.getByTestId("gerar-pix").click();
  const painel = janela.getByTestId("painel-pix");
  const primeiro = await painel.getByTestId("pix-copia-e-cola").inputValue();
  // Gerar outro: código novo; o anterior fica cancelado.
  await janela.getByTestId("pix-gerar-outro").click();
  await expect(painel.getByTestId("pix-copia-e-cola")).not.toHaveValue(primeiro);
  expect(consultar(`SELECT string_agg(estado || ':' || coalesce(motivo_fim, ''), ',' ORDER BY id) FROM pix_cobranca WHERE pedido_id = ${pedidoId}`)).toBe("cancelada:substituida,aguardando:");
  // Receber de outro jeito: cancela e volta ao Receber (o Pix manual continua lá).
  await janela.getByTestId("pix-outro-jeito").click();
  await expect(janela.getByTestId("receber")).toBeVisible();
  expect(consultar(`SELECT count(*) FROM pix_cobranca WHERE pedido_id = ${pedidoId} AND estado = 'aguardando'`)).toBe("0");
  // De novo, e desta vez o botão de teste paga: pago e não entregue, o pedido continua aberto.
  await janela.getByRole("button", { name: "Pix", exact: true }).click();
  await janela.getByTestId("gerar-pix").click();
  await janela.getByTestId("simular-pix").click();
  await expect(caixa.getByText(/conta paga\. O pedido fecha quando tudo for entregue/)).toBeVisible();
  expect(consultar(`SELECT count(*) FROM pedido_fim WHERE pedido_id = ${pedidoId}`)).toBe("0");
  // Estornar um Pix confirmado pelo banco: a tela avisa que a devolução do dinheiro é no banco (à mão, por enquanto).
  await caixa.goto(`/caixa/receber?pedido=${pedidoId}`);
  await janela.getByRole("button", { name: /^Estornar Pix de/ }).click();
  await expect(janela.getByTestId("estorno-explica")).toContainText("A devolução do dinheiro ao cliente é feita no banco");
  await caixa.context().close();
});

test("fechar o caixa com Pix esperando: a tela avisa e o fechamento cancela o que não foi pago", async ({ page, browser }) => {
  const pedidoId = await pedidoDoAtendente(page, false);
  const caixa = await caixaAberto(browser);
  await caixa.goto(`/caixa/receber?pedido=${pedidoId}`);
  const janela = caixa.getByTestId("janela-conta");
  await janela.getByRole("button", { name: "Pix", exact: true }).click();
  await janela.getByTestId("gerar-pix").click();
  await expect(janela.getByTestId("painel-pix")).toBeVisible();
  await caixa.goto("/caixa");
  await caixa.getByRole("button", { name: "Fechar o caixa" }).click();
  await expect(caixa.getByTestId("pix-pendente-fechar")).toContainText("Há 1 Pix gerado neste caixa esperando pagamento");
  await caixa.getByTestId("confirmar-fechar").click();
  await expect(caixa.getByText(/1 Pix sem pagamento foi cancelado/)).toBeVisible();
  expect(consultar(`SELECT estado || ':' || motivo_fim FROM pix_cobranca WHERE pedido_id = ${pedidoId}`)).toBe("cancelada:caixa_fechado");
  await caixa.context().close();
});

test("no celular, o Pix cabe na folha de baixo", async ({ page, browser }) => {
  const pedidoId = await pedidoDoAtendente(page, false);
  const caixa = await caixaAberto(browser, 390);
  await caixa.goto(`/caixa/receber?pedido=${pedidoId}`);
  const janela = caixa.getByTestId("janela-conta");
  await janela.getByRole("button", { name: "Pix", exact: true }).click();
  await janela.getByTestId("gerar-pix").click();
  await expect(janela.getByTestId("painel-pix").getByRole("img", { name: /QR Code do Pix/ })).toBeVisible();
  await semEstouroDeLargura(caixa);
  await janela.getByTestId("pix-outro-jeito").click();
  await expect(janela.getByTestId("receber")).toBeVisible();
  await caixa.context().close();
});

test("atendente e cozinha não geram, não veem e não simulam Pix", async ({ page }) => {
  for (const cargo of ["atendente", "cozinheira"]) {
    await entrar(page, cargo);
    expect((await page.request.post("/api/caixa/pix", { data: { pedidoId: 1, chave: `tela-pix-${Date.now()}` } })).status()).toBe(403);
    expect((await page.request.get("/api/caixa/pix?id=1")).status()).toBe(403);
    expect((await page.request.post("/api/caixa/pix/simular", { data: { id: 1 } })).status()).toBe(403);
    await page.context().clearCookies();
  }
});
