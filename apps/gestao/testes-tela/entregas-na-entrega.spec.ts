import { expect, test, type Browser, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";
import { URL_GESTAO, URL_LOJA } from "./playwright.config";
import { rodarDados } from "./rodar-dados";

/**
 * Pagar na entrega (E29 parte 5, decisão 0073, H60 a H72; RC-14), pela tela e pelo caminho de verdade: o sócio liga a chave nas
 * Configurações (o gerente vê, mas não muda); o cliente com conta pede pela loja para pagar na entrega, em dinheiro com troco
 * (nada é cobrado); a cozinha e o atendente agem pelo domínio (loja-acompanhar-dados.ts); o caixa monta a saída; o motoboy,
 * no celular, vê o que receber e o troco a levar, e no Entregue diz quanto o cliente deu (com o código da página do pedido);
 * o caixa, com o caixa aberto, recebe e marca Pago na prestação de contas, e o pedido fecha. O motoboy nunca marca Pago.
 */
test.describe.configure({ mode: "serial" });

let usados = 0;
// IPs e telefones fictícios só deste arquivo.
const numeroNovo = () => test.info().workerIndex * 64 + ++usados;
const ipNovo = () => `198.51.100.${200 + (numeroNovo() % 50)}`;
const telefoneNovo = () => {
  const d = String(83_000_000 + ((Date.now() / 1000) % 900_000 | 0) + numeroNovo());
  return `(32) 9${d.slice(0, 4)}-${d.slice(4)}`;
};
/** A chave do pagar na entrega (uma linha nova da configuração, como o sócio grava), com 0 pedidos antes no teste. */
const ligarNaEntrega = (ligado: boolean) =>
  sql(`INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa,
         faixa_minutos, prazo_extra_min, pagamento_online, abertos_por_cliente, unidades_por_pedido, porcento_do_livre, porcento_geral_do_livre,
         pagar_na_entrega, na_entrega_maximo_centavos, na_entrega_pedidos_antes, por)
       SELECT unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa, faixa_minutos,
         prazo_extra_min, pagamento_online, abertos_por_cliente, unidades_por_pedido, porcento_do_livre, porcento_geral_do_livre,
         ${ligado}, 15000, ${ligado ? 0 : 1}, (SELECT id FROM usuario WHERE login = 'gerente.geral')
       FROM loja_online_config ORDER BY id DESC LIMIT 1`);
/** Fecha o caixa que ficou aberto de uma rodada anterior (como o caixa.spec.ts). */
const fecharCaixaDoTeste = () => {
  sql(`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT id, 0, '{}', 0, '{}', 'tela-na-entrega-' || id, operador_id FROM caixa_sessao WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'caixa')`);
  sql(`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'caixa')`);
};

test.beforeAll(() => {
  abrirLojaParaOTeste();
  fecharCaixaDoTeste();
});
test.afterAll(() => {
  ligarNaEntrega(false);
  fecharCaixaDoTeste();
  voltarHorarioDaLoja();
});

const dados = (...args: string[]) => rodarDados("loja-acompanhar-dados.ts", args);

async function entrarNaConta(page: Page, email: string) {
  await page.goto(URL_LOJA + "/entrar");
  await page.getByLabel("E-mail").fill(email);
  await page.getByRole("button", { name: "Receber o código" }).click();
  const codigoNaTela = page.getByTestId("codigo-de-teste").locator("strong");
  const erro = page.locator(".lo-erro[role=alert]");
  await expect(codigoNaTela.or(erro).first()).toBeVisible();
  if (await erro.count()) throw new Error(`"Receber o código" recusado: ${await erro.first().innerText()}`);
  await page.getByLabel("Código").fill((await codigoNaTela.textContent())!.trim());
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.getByRole("textbox", { name: "Nome", exact: true }).fill("Bruna Na Entrega Tela");
  await page.getByLabel("Telefone com DDD").fill(telefoneNovo());
  await page.getByRole("checkbox", { name: /Autorizo a E-MOTION/ }).check();
  await page.getByRole("button", { name: "Criar a conta" }).click();
  await expect(page.getByTestId("conta-dados")).toBeVisible();
}

/** O cliente com conta pede um X-Bacon para entrega e escolhe pagar na entrega, em dinheiro, com troco para R$ 100,00. */
async function pedirNaEntrega(browser: Browser): Promise<{ cliente: Page; pedidoId: number; total: string }> {
  const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": ipNovo() }, viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await entrarNaConta(page, `tela.na.entrega.${Date.now()}@exemplo.com`);
  await page.goto(URL_LOJA + "/cardapio");
  const produto = page.locator(".lo-produto", { has: page.getByText("X-Bacon", { exact: true }) });
  await produto.getByRole("button", { name: "Adicionar X-Bacon" }).click();
  const janela = page.getByRole("dialog", { name: "X-Bacon" });
  await janela.getByLabel("Ao ponto").check();
  await janela.getByRole("button", { name: /^Adicionar/ }).click();
  await expect(janela).toBeHidden();
  await page.getByTestId("barra-do-carrinho").click();
  await page.getByLabel("Bairro").selectOption({ label: "Centro (exemplo) (R$ 5,00)" });
  await page.getByLabel("Rua", { exact: true }).fill("Rua Fictícia do Pagar na Entrega");
  await page.getByLabel("Número (ou S/N)").fill("12");
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  await page.getByTestId("pagar-com-na_entrega").check();
  const naEntrega = page.getByTestId("pagar-na-entrega");
  await expect(naEntrega).toContainText("Nada é cobrado agora");
  await naEntrega.getByTestId("na-entrega-dinheiro").check();
  // Troco fora do formato: a tela pede de novo, sem mandar nada.
  await naEntrega.getByTestId("troco-para").fill("100,000");
  await page.getByTestId("botao-pagar").click();
  await expect(page.getByTestId("aviso-pagar")).toContainText("Troco para quanto");
  await naEntrega.getByTestId("troco-para").fill("100");
  await expect(page.getByTestId("botao-pagar")).toHaveText("Fazer o pedido (pagar na entrega)");
  await semEstouroDeLargura(page);
  await page.getByTestId("botao-pagar").click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await expect(page.getByText(/Você paga R\$ [\d.,]+ na entrega, em dinheiro \(troco para R\$ 100,00/)).toBeVisible();
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
  // O carrinho que virou o pedido sai do aparelho (confirmado sem cobrança online).
  await expect.poll(() => page.evaluate(() => localStorage.getItem("emotion-loja-carrinho-v1"))).toBeNull();
  const segredo = page.url().split("/").at(-1)!;
  const pedidoId = Number(
    consultar(`SELECT o.pedido_id FROM loja_pedido o JOIN loja_pedido_link l ON l.loja_pedido_id = o.id
      WHERE l.resumo = sha256(convert_to('loja-acompanhar:${segredo}', 'UTF8'))`),
  );
  // Nada cobrado nem Pago: só a forma escolhida.
  expect(consultar(`SELECT count(*) FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`)).toBe("0");
  const total = consultar(`SELECT total_centavos FROM loja_pedido WHERE pedido_id = ${pedidoId}`);
  expect(consultar(`SELECT n.forma || ' ' || n.troco_para_centavos FROM loja_pedido_na_entrega n JOIN loja_pedido o ON o.id = n.loja_pedido_id WHERE o.pedido_id = ${pedidoId}`)).toBe("dinheiro 10000");
  return { cliente: page, pedidoId, total };
}

const emReais = (centavos: string) => `R$ ${(Number(centavos) / 100).toFixed(2).replace(".", ",")}`;

test("o sócio liga o pagar na entrega; o gerente vê e não muda", async ({ page }) => {
  ligarNaEntrega(false);
  await entrar(page, "gerente.geral", true);
  await page.goto("/configuracoes?secao=loja-online");
  const bloco = page.getByTestId("lo-pagar-na-entrega");
  await expect(bloco).toContainText("Desligado");
  await bloco.getByRole("checkbox", { name: "Aceitar pagar na entrega" }).check();
  await bloco.getByTestId("lo-na-entrega-antes").fill("0");
  await bloco.getByTestId("lo-na-entrega-salvar").click();
  // O selo, que só muda com a resposta do servidor: a explicação do campo também diz "Ligado", com o texto antes de salvar.
  await expect(bloco.getByText("Ligado", { exact: true })).toBeVisible();
  expect(consultar("SELECT pagar_na_entrega::text || ' ' || na_entrega_pedidos_antes FROM loja_online_config ORDER BY id DESC LIMIT 1")).toBe("true 0");
  await semEstouroDeLargura(page);
  await page.context().clearCookies();
  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=loja-online");
  const doGerente = page.getByTestId("lo-pagar-na-entrega");
  await expect(doGerente).toContainText("Só os sócios (e o programador) mudam o pagar na entrega.");
  await expect(doGerente.getByRole("checkbox", { name: "Aceitar pagar na entrega" })).toBeDisabled();
  await expect(doGerente.getByTestId("lo-na-entrega-salvar")).toHaveCount(0);
  expect((await page.request.post("/api/loja-online/pagar-na-entrega", { data: { pagarNaEntrega: false, naEntregaMaximoCentavos: 15000, naEntregaPedidosAntes: 1 } })).status()).toBe(403);
});

test("o cliente pede para pagar na entrega; o motoboy registra o que recebeu (não é Pago); o caixa recebe e marca Pago", async ({ page, browser }) => {
  test.setTimeout(180_000);
  ligarNaEntrega(true);
  const { cliente, pedidoId, total } = await pedirNaEntrega(browser);
  dados("cozinha", String(pedidoId), "pronto");
  dados("entregar", String(pedidoId));
  dados("sair", String(pedidoId));
  await expect(cliente.getByTestId("etapa-do-pedido")).toHaveText("Saiu para entrega", { timeout: 15_000 });
  const codigo = (await cliente.getByTestId("codigo-numeros").textContent())!.trim();

  // O motoboy, no celular: o que receber, o troco a levar; no Entregue, quanto o cliente deu.
  const ctx = await browser.newContext({ baseURL: URL_GESTAO, viewport: { width: 390, height: 844 } });
  const motoboy = await ctx.newPage();
  await entrar(motoboy, "motoboy");
  await expect(motoboy).toHaveURL(/\/entregas$/);
  const entregaId = consultar(`SELECT id FROM entrega WHERE pedido_id = ${pedidoId} ORDER BY tentativa DESC LIMIT 1`);
  const cartao = motoboy.getByTestId(`entrega-${entregaId}`);
  await expect(cartao.getByTestId(`receber-${entregaId}`)).toContainText(`Receber ${emReais(total)} em dinheiro. Troco para R$ 100,00`);
  await cartao.getByRole("button", { name: "Entregue", exact: true }).click();
  const form = motoboy.getByRole("form", { name: "Código de Bruna" });
  await expect(form.getByLabel("Como o cliente pagou")).toHaveValue("dinheiro");
  await expect(form.getByTestId(`recebido-campo-${entregaId}`)).toHaveValue("100,00");
  await form.getByLabel("Código do cliente").fill(codigo);
  await semEstouroDeLargura(motoboy);
  await form.getByRole("button", { name: "Confirmar a entrega" }).click();
  await expect(motoboy.getByRole("status")).toContainText("Entregue: Bruna");
  expect(consultar(`SELECT forma || ' ' || recebido_centavos FROM entrega_recebimento WHERE entrega_id = ${entregaId}`)).toBe("dinheiro 10000");
  // Não é Pago: o pedido espera o caixa.
  expect(consultar(`SELECT count(*) FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`)).toBe("0");
  expect(consultar(`SELECT count(*) FROM pedido_fim WHERE pedido_id = ${pedidoId}`)).toBe("0");
  // O motoboy não marca Pago (a rota recusa pelo cargo).
  expect((await motoboy.request.post("/api/caixa/prestacao/receber", { data: { chave: crypto.randomUUID(), entregaId: Number(entregaId), forma: "dinheiro", valorVistoCentavos: Number(total) } })).status()).toBe(403);
  await ctx.close();

  // O caixa abre o caixa e, em Motoboys, recebe o dinheiro e marca Pago.
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "caixa");
  await page.goto("/caixa");
  const abrir = page.getByTestId("abrir-caixa");
  await page.getByTestId("fundo-5000").fill("2");
  const chips = abrir.getByRole("group", { name: "Terminal" }).getByRole("button");
  if ((await chips.count()) > 1) await chips.first().click();
  for (const c of await page.getByTestId("checklist").getByRole("checkbox").all()) await c.check();
  await page.getByTestId("abrir").click();
  const motivo = page.getByTestId("motivo-fundo");
  await expect(page.getByTestId("caixa-aberto").or(motivo)).toBeVisible();
  if (await motivo.isVisible()) {
    await motivo.fill("Teste de tela");
    await page.getByTestId("abrir").click();
  }
  await expect(page.getByTestId("caixa-aberto")).toBeVisible();
  await page.goto("/caixa/motoboys");
  const dinheiro = page.getByTestId("dinheiro-dos-clientes");
  const linha = dinheiro.getByTestId(`recebimento-${entregaId}`);
  await expect(linha).toContainText(`${emReais(total)} em dinheiro`, { timeout: 20_000 });
  await expect(linha).toContainText("o cliente deu R$ 100,00");
  await expect(linha).toContainText("A receber do motoboy");
  await semEstouroDeLargura(page);
  // A aba com o JavaScript antigo (sem o turno; revisão do PR 784, L-a): o servidor recusa e nada é marcado Pago.
  await page.route("**/api/caixa/prestacao/receber", async (rota) => {
    const corpo = rota.request().postDataJSON() as Record<string, unknown>;
    expect(typeof corpo.turno).toBe("number");
    delete corpo.turno;
    await rota.continue({ postData: JSON.stringify(corpo) });
  });
  await linha.getByRole("button", { name: "Receber e marcar Pago: Entrega: Bruna" }).click();
  await linha.getByRole("button", { name: `Recebi ${emReais(total)}: marcar Pago` }).click();
  await expect(page.getByText("O caixa mudou desde que esta tela abriu (outra pessoa entrou neste navegador, ou o turno mudou). Atualize a página para continuar.")).toBeVisible();
  expect(consultar(`SELECT count(*) FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`)).toBe("0");
  await page.unroute("**/api/caixa/prestacao/receber");
  // A página atualizada: com o turno, marca Pago.
  await page.reload();
  await expect(linha).toContainText("A receber do motoboy", { timeout: 20_000 });
  await linha.getByRole("button", { name: "Receber e marcar Pago: Entrega: Bruna" }).click();
  await linha.getByRole("button", { name: `Recebi ${emReais(total)}: marcar Pago` }).click();
  await expect(dinheiro.getByRole("status")).toContainText("marcado Pago. Pedido fechado.");
  expect(consultar(`SELECT p.forma || ' ' || p.valor_centavos || ' ' || u.login FROM pedido_pagamento p JOIN usuario u ON u.id = p.por WHERE p.pedido_id = ${pedidoId}`)).toBe(`dinheiro ${total} caixa`);
  expect(consultar(`SELECT situacao FROM pedido_fim WHERE pedido_id = ${pedidoId}`)).toBe("fechado");
  // A prestação de contas do motoboy mostra o dinheiro do cliente já Pago e fecha (o próximo arquivo começa sem ela).
  const prestacao = page.getByTestId("prestacao-de-contas");
  await prestacao.getByRole("button", { name: "Prestar o fim do turno de Teste motoboy" }).click();
  const gaveta = page.getByTestId("gaveta-prestacao");
  await expect(gaveta.getByTestId("prestacao-dinheiro")).toContainText("Falta receber: R$ 0,00");
  await expect(gaveta.getByTestId(`recebimento-${entregaId}`)).toContainText("Pago");
  await expect(gaveta.getByTestId("prestacao-impedimento")).toHaveCount(0);
  await gaveta.getByRole("button", { name: "Fechar a prestação" }).click();
  await expect(prestacao.getByText(/^Prestação de Teste motoboy fechada:/)).toBeVisible();
  // A página do pedido para de perguntar no Entregue: ao abrir de novo, o cliente vê pago.
  await cliente.reload();
  await expect(cliente.getByText("Pedido entregue e pago. Obrigado!")).toBeVisible();
  await cliente.context().close();
});
