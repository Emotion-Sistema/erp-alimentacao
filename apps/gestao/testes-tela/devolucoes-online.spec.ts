import { expect, test, type Page } from "@playwright/test";
import { CODIGO_DO_SIMULADOR, URL_LOJA } from "./playwright.config";
import { abrirLojaParaOTeste, consultar, entrar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * E27 parte 2 (decisão 0058): o cliente paga com o CARTÃO DE TESTE (formulário fictício, sem campo de número: o token é
 * sorteado no navegador; na homologação, com o código de teste), a gerência cancela o pedido pago na tela "Devoluções
 * online" (revisar antes de confirmar) e o dinheiro volta pelo provedor (simulado); o link do cliente mostra "Pagamento
 * devolvido". A devolução que falhou volta com "Tentar de novo". O financeiro só vê. Celular claro e computador escuro.
 */
test.describe.configure({ mode: "serial" });
test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.28" } });

// A configuração da loja online com o pagamento ligado ou desligado (a última linha vale; sem nenhuma, a padrão da loja).
const pagamentoOnline = (ligado: boolean) =>
  sql(`INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa,
         faixa_minutos, prazo_extra_min, pagamento_online, por)
       SELECT * FROM (
         SELECT unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa, faixa_minutos,
           prazo_extra_min, ${ligado}, por FROM loja_online_config ORDER BY id DESC LIMIT 1) atual
       UNION ALL
       SELECT (SELECT id FROM site_unidade LIMIT 1), true, true, 0, NULL, NULL, 30, 0, ${ligado}, (SELECT id FROM usuario WHERE login = 'gerente')
       WHERE NOT EXISTS (SELECT 1 FROM loja_online_config)`);

test.beforeAll(() => {
  abrirLojaParaOTeste();
  pagamentoOnline(true);
});
test.afterAll(() => {
  pagamentoOnline(false);
  voltarHorarioDaLoja();
});

const produto = (page: Page, nome: string) => page.locator(".lo-produto", { has: page.getByText(nome, { exact: true }) });
let pedidoPago = "";
let segredo = "";

/** No celular: um refrigerante, retirar na loja, o convidado, e "Cartão de crédito". */
async function carrinhoComCartao(page: Page, celular: boolean, nome: string) {
  await page.goto(URL_LOJA + "/cardapio");
  await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  if (celular) await page.getByTestId("barra-do-carrinho").click();
  await page.getByLabel("Retirar na loja").check();
  await page.getByLabel("Seu nome").fill(nome);
  await page.getByLabel("Telefone com DDD").fill("(32) 99999-0003");
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  await page.getByTestId("pagar-com-cartao").check();
  await expect(page.getByTestId("cartao-de-teste")).toBeVisible();
  // Formulário fictício: nenhum campo de número de cartão.
  await expect(page.getByTestId("cartao-de-teste").locator('input[autocomplete="cc-number"], input[inputmode="numeric"]')).toHaveCount(0);
  await expect(page.getByTestId("botao-pagar")).toHaveText("Pagar com cartão");
}

test("cliente no celular (claro): o cartão de teste recusado fica no carrinho; o aprovado vai para a cozinha", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 390, height: 844 });
  await carrinhoComCartao(page, true, "Cliente Cartão Celular");
  // Recusado: nada cobrado, fica no carrinho com o aviso.
  await page.getByTestId("cartao-teste-recusado").check();
  await page.getByTestId("codigo-de-teste-cartao").fill(CODIGO_DO_SIMULADOR);
  await page.getByTestId("botao-pagar").click();
  await expect(page.getByTestId("aviso-pagar")).toContainText("O cartão foi recusado e nada foi cobrado");
  await expect(page).toHaveURL(/\/cardapio/);
  // Sem o código de teste da homologação: recusado sem gravar.
  await page.getByTestId("cartao-teste-aprovado").check();
  await page.getByTestId("codigo-de-teste-cartao").fill("codigo-errado");
  await page.getByTestId("botao-pagar").click();
  await expect(page.getByTestId("aviso-pagar")).toContainText("Código de teste da homologação errado.");
  await semEstouroDeLargura(page);
  // Aprovado: a consulta ao provedor confirma e o pedido vai para a cozinha uma vez.
  await page.getByTestId("codigo-de-teste-cartao").fill(CODIGO_DO_SIMULADOR);
  await page.getByTestId("botao-pagar").click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
  segredo = page.url().split("/").at(-1)!;
  pedidoPago = consultar(`SELECT o.pedido_id FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
    WHERE lp.forma = 'cartao' AND lp.estado = 'pago' ORDER BY o.id DESC LIMIT 1`);
  expect(consultar(`SELECT count(*) FROM pedido_rodada WHERE pedido_id = ${pedidoPago} AND estado = 'enviada'`)).toBe("1");
  expect(consultar(`SELECT forma FROM pedido_pagamento WHERE pedido_id = ${pedidoPago}`)).toBe("credito");
  await semEstouroDeLargura(page);
});

test("gerência no computador (escuro): cancela o pedido online pago, revisa e confirma; o provedor devolve e o cliente vê", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");
  await page.goto("/devolucoes-online");
  await expect(page.getByRole("heading", { name: "Devoluções online", level: 1 })).toBeAttached();
  await page.getByTestId("abrir-cancelar-pedido").click();
  const janela = page.getByTestId("janela-cancelar-pedido");
  await janela.getByTestId("numero-do-pedido").fill(pedidoPago);
  await janela.getByTestId("procurar-pedido").click();
  await expect(janela.getByTestId("pedido-para-cancelar")).toContainText("Refrigerante lata");
  await expect(janela.getByTestId("pedido-para-cancelar")).toContainText("A cozinha ainda não começou este pedido.");
  // Antes de a cozinha começar, o material já vem como "serve".
  await expect(janela.getByTestId("material-serve")).toBeChecked();
  await janela.getByTestId("motivo-do-cancelamento").fill("Cliente ligou e desistiu");
  await janela.getByTestId("revisar-cancelamento").click();
  await expect(janela.getByTestId("revisao-do-cancelamento")).toContainText("Não dá para desfazer");
  await semEstouroDeLargura(page);
  await janela.getByTestId("confirmar-cancelamento").click();
  await expect(page.getByTestId("aviso-devolucoes")).toContainText(`Pedido online ${pedidoPago} cancelado`);
  // A gaveta da devolução abre: devolvida, com o motivo e os passos (quem e quando).
  const gaveta = page.getByTestId("janela-devolucao");
  await expect(gaveta.getByTestId("detalhe-devolucao")).toContainText("Devolvida");
  await expect(gaveta.getByTestId("motivo-da-devolucao")).toHaveText("Cancelado pela gerência");
  await expect(gaveta.getByTestId("passos-da-devolucao")).toContainText("O provedor confirmou a devolução");
  await expect(gaveta.getByTestId("tentar-de-novo")).toHaveCount(0);
  expect(consultar(`SELECT lp.estado FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.pedido_id = ${pedidoPago}`)).toBe("estornado");
  expect(consultar(`SELECT count(*) FROM simulador_devolucao WHERE provedor = 'simulador_cartao' AND id_pagamento =
    (SELECT lp.id_pagamento FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.pedido_id = ${pedidoPago})`)).toBe("1");
  await semEstouroDeLargura(page);
  // O cliente vê no link.
  await page.goto(`${URL_LOJA}/pedido/${segredo}`);
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pagamento devolvido");
});

test("devolução com falha: aparece em 'Com falha' e o gerente toca Tentar de novo; o financeiro só vê", async ({ page }) => {
  // Outro pedido pago com o cartão de teste, cancelado e com a devolução parada (como depois de 5 falhas no provedor).
  await page.setViewportSize({ width: 1440, height: 900 });
  await carrinhoComCartao(page, false, "Cliente Cartão Falha");
  await page.getByTestId("codigo-de-teste-cartao").fill(CODIGO_DO_SIMULADOR);
  await page.getByTestId("botao-pagar").click();
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
  const pedido = consultar(`SELECT o.pedido_id FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
    WHERE lp.forma = 'cartao' AND lp.estado = 'pago' ORDER BY o.id DESC LIMIT 1`);
  const gerente = consultar("SELECT id FROM usuario WHERE login = 'gerente'");
  sql(`INSERT INTO loja_pedido_cancelamento (loja_pedido_id, chave, motivo, material_serve, producao, por)
       SELECT id, 'tela-falha-${pedido}', 'Teste de falha', false, 'antes', ${gerente} FROM loja_pedido WHERE pedido_id = ${pedido}`);
  sql(`UPDATE loja_pagamento SET estado = 'estorno_pendente', motivo = 'cancelado_pela_equipe' WHERE loja_pedido_id = (SELECT id FROM loja_pedido WHERE pedido_id = ${pedido})`);
  sql(`UPDATE loja_estorno SET estado = 'falhou', tentativas = 5, erro = 'sem_resposta' WHERE loja_pagamento_id =
       (SELECT lp.id FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.pedido_id = ${pedido})`);
  const estorno = consultar(`SELECT e.id FROM loja_estorno e JOIN loja_pagamento lp ON lp.id = e.loja_pagamento_id JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.pedido_id = ${pedido}`);

  // O financeiro vê a falha, sem os botões.
  await entrar(page, "financeiro");
  await page.goto("/devolucoes-online");
  await page.getByRole("tab", { name: /Com falha/ }).click();
  await expect(page.getByTestId(`devolucao-${estorno}`)).toContainText("Com falha");
  await expect(page.getByTestId("abrir-cancelar-pedido")).toHaveCount(0);
  await page.getByTestId(`devolucao-${estorno}`).getByRole("button", { name: /Abrir a devolução/ }).click();
  await expect(page.getByTestId("janela-devolucao").getByTestId("detalhe-devolucao")).toContainText("O provedor não respondeu");
  await expect(page.getByTestId("tentar-de-novo")).toHaveCount(0);

  // O gerente tenta de novo: o provedor (simulado) confirma.
  await page.context().clearCookies();
  await entrar(page, "gerente");
  await page.goto("/devolucoes-online");
  await page.getByRole("tab", { name: /Com falha/ }).click();
  await page.getByTestId(`devolucao-${estorno}`).getByRole("button", { name: /Abrir a devolução/ }).click();
  // "Resolvido no painel do provedor" avisa o risco assumido antes de confirmar (decisão 0058); aqui, volta sem gravar.
  await page.getByTestId("resolver-a-mao").click();
  await expect(page.getByTestId("risco-de-resolver")).toContainText("nunca devolve mais do que o valor pago");
  await page.getByTestId("janela-devolucao").getByRole("button", { name: "Voltar" }).click();
  await page.getByTestId("tentar-de-novo").click();
  await expect(page.getByTestId("aviso-devolucoes")).toContainText("confirmada pelo provedor");
  await expect(page.getByTestId("janela-devolucao").getByTestId("passos-da-devolucao")).toContainText("Tentar de novo");
  expect(consultar(`SELECT estado FROM loja_estorno WHERE id = ${estorno}`)).toBe("estornado");
  await semEstouroDeLargura(page);

  // "A conferir" (como a migração deixa o que já estava a devolver antes dela): a gerência diz que já devolveu à mão.
  await carrinhoComCartao(page, false, "Cliente Cartão Conferir");
  await page.getByTestId("codigo-de-teste-cartao").fill(CODIGO_DO_SIMULADOR);
  await page.getByTestId("botao-pagar").click();
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
  const outro = consultar(`SELECT o.pedido_id FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
    WHERE lp.forma = 'cartao' AND lp.estado = 'pago' ORDER BY o.id DESC LIMIT 1`);
  sql(`INSERT INTO loja_pedido_cancelamento (loja_pedido_id, chave, motivo, material_serve, producao, por)
       SELECT id, 'tela-conferir-${outro}', 'Teste a conferir', false, 'antes', ${gerente} FROM loja_pedido WHERE pedido_id = ${outro}`);
  sql(`UPDATE loja_pagamento SET estado = 'estorno_pendente', motivo = 'cancelado_pela_equipe' WHERE loja_pedido_id = (SELECT id FROM loja_pedido WHERE pedido_id = ${outro})`);
  sql(`UPDATE loja_estorno SET estado = 'a_conferir' WHERE loja_pagamento_id =
       (SELECT lp.id FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.pedido_id = ${outro})`);
  const aConferir = consultar(`SELECT e.id FROM loja_estorno e JOIN loja_pagamento lp ON lp.id = e.loja_pagamento_id JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.pedido_id = ${outro}`);
  await page.goto("/devolucoes-online");
  await page.getByRole("tab", { name: /Com falha ou a conferir/ }).click();
  await page.getByTestId(`devolucao-${aConferir}`).getByRole("button", { name: /Abrir a devolução/ }).click();
  await expect(page.getByTestId("tentar-de-novo")).toHaveText("Devolver pelo provedor");
  await page.getByTestId("resolver-a-mao").click();
  await page.getByTestId("motivo-resolver").fill("Devolvido pelo banco antes da devolução automática");
  await page.getByTestId("confirmar-resolver-a-mao").click();
  await expect(page.getByTestId("aviso-devolucoes")).toContainText("encerrada à mão");
  await expect(page.getByTestId("janela-devolucao").getByTestId("passos-da-devolucao")).toContainText("Devolvido pelo banco antes da devolução automática");
  expect(consultar(`SELECT estado FROM loja_estorno WHERE id = ${aConferir}`)).toBe("resolvido_a_mao");
  expect(consultar(`SELECT count(*) FROM simulador_devolucao WHERE id_pagamento = (SELECT id_pagamento FROM loja_estorno WHERE id = ${aConferir})`)).toBe("0");
  await semEstouroDeLargura(page);
});

test("celular: a lista em cartões, sem estouro", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "gerente");
  await page.goto("/devolucoes-online");
  await page.getByRole("tab", { name: /Devolvidas/ }).click();
  await expect(page.locator(".lp-cartoes").first()).toBeVisible();
  // As ações do topo somem no celular: o botão flutuante abre o "Cancelar pedido online".
  await page.getByRole("button", { name: "Cancelar pedido online" }).filter({ visible: true }).click();
  await expect(page.getByTestId("janela-cancelar-pedido")).toBeVisible();
  await semEstouroDeLargura(page);
});

test("caixa: a tela das devoluções online é recusada", async ({ page }) => {
  await entrar(page, "caixa");
  await page.goto("/devolucoes-online");
  await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
});
