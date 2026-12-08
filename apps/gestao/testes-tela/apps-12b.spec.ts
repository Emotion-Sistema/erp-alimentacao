import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  abrirLojaParaOTeste,
  consultar,
  entrar,
  fecharPedidosAbertos,
  janelaEmGaveta,
  SENHA,
  semEstouroDeLargura,
  voltarHorarioDaLoja,
} from "./ajudas";

/**
 * Parte 12b do layout novo (decisão 0042): o aplicativo do atendente (Mesas, Novo pedido e Meus pedidos), o da cozinha
 * (Produção e o tablet da estação) e as telas sem casca (Entrar e Segundo fator) no visual novo. Só o layout mudou: o
 * caminho inteiro do pedido continua o mesmo (lançar, alterar com motivo, a cozinha andar no tablet, a Produção mostrar,
 * o atendente marcar Entregue), com a baixa uma vez só (RC-01), e as permissões continuam no servidor (403 na API).
 */
test.describe.configure({ mode: "serial" });
test.setTimeout(180_000);
// Um clique que não acontece falha logo, com o motivo (sem esperar o tempo do teste inteiro).
test.use({ actionTimeout: 15_000 });
test.beforeAll(() => {
  abrirLojaParaOTeste();
  fecharPedidosAbertos();
});
test.afterAll(() => {
  fecharPedidosAbertos();
  voltarHorarioDaLoja();
});

const sufixo = Date.now().toString(36).slice(-4);
const mesaAberta = (codigo: string) => consultar(`SELECT id FROM pedido WHERE mesa = '${codigo}' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = pedido.id)`);
/** A baixa do pedido (RC-01): os movimentos de consumo dele no estoque. */
const baixas = (pedidoId: string) => consultar(`SELECT count(*) FROM estoque_movimento WHERE tipo = 'consumo' AND origem_tipo = 'pedido' AND origem_id = '${pedidoId}'`);

async function digitar(page: Page, codigo: string) {
  const teclado = page.getByRole("dialog");
  for (const d of codigo) await teclado.getByRole("button", { name: d, exact: true }).click();
}

/** Um tablet novo: o gerente cadastra o aparelho como estação e a cozinheira entra com o código. */
async function novoTablet(browser: Browser, nome: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  const page = await ctx.newPage();
  await entrar(page, "gerente");
  await page.goto("/estacoes");
  await page.getByLabel("Nome da estação").fill(nome);
  await page.getByRole("button", { name: "Cadastrar ESTE aparelho como estação" }).click();
  await page.waitForURL("**/estacao");
  await page.getByRole("region", { name: "Equipe da cozinha" }).getByRole("button", { name: /Teste cozinheira/ }).click();
  await digitar(page, "2580");
  await expect(page.getByRole("button", { name: "Teste cozinheira, ativa agora" })).toBeVisible();
  return page;
}

test("o pedido inteiro no visual novo: atendente lança e altera no celular, a cozinha anda no tablet, a Produção mostra e o atendente marca Entregue", async ({ browser }) => {
  const tablet = await novoTablet(browser, `Cozinha 12b ${sufixo}`);
  // O tablet: a pessoa ativa com a palavra, sem casca (sem menu) e sem a página mais larga que a tela, deitado e em pé.
  await expect(tablet.locator("main.estacao.sem-casca")).toBeVisible();
  await expect(tablet.getByRole("navigation", { name: "Menu" })).toHaveCount(0);
  await expect(tablet.getByRole("region", { name: "Equipe da cozinha" }).getByText("Ativa agora")).toBeVisible();

  const atendente = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
  await entrar(atendente, "atendente");
  await atendente.goto("/atendimento/novo-pedido?mesa=5");
  await atendente.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await expect(atendente.getByTestId("item-na-comanda")).toHaveCount(1);
  await atendente.getByRole("button", { name: /^Lançar Pão de queijo,/ }).click();
  await expect(atendente.getByTestId("item-na-comanda")).toHaveCount(2);
  await atendente.getByTestId("enviar-cozinha").click();
  await expect(atendente.getByRole("status").filter({ hasText: "Enviado para a cozinha" })).toBeVisible();
  const pedidoId = mesaAberta("m5");
  // A baixa do envio (os produtos da semente da tela podem não ter ficha: a conta exata da baixa é dos testes do domínio,
  // `producao-telas.teste.ts`; aqui vale que nada do que vem depois baixa de novo).
  const baixasNoEnvio = baixas(pedidoId);

  // Alterar com motivo: a gaveta é a folha de baixo no celular, com o botão forte no rodapé.
  await atendente.getByRole("button", { name: "Alterar Pão de queijo" }).click();
  const alterar = atendente.getByTestId("janela-alterar");
  await expect(alterar).toBeVisible();
  await janelaEmGaveta(atendente, alterar);
  const tirar = alterar.getByRole("button", { name: /^Tirar 1x/ });
  await expect(tirar).toBeDisabled();
  await expect(alterar).toContainText("Escolha o motivo.");
  await alterar.getByLabel("Cliente trocou").check();
  await alterar.getByLabel("Ainda não começou: volta ao estoque").check();
  await tirar.click();
  await expect(alterar).toBeHidden();
  await expect(atendente.getByTestId("item-enviado").filter({ hasText: "Pão de queijo" })).toContainText("1 tirado");
  expect(consultar(`SELECT count(*) FROM pedido_item_cancelamento c JOIN pedido_item i ON i.id = c.pedido_item_id JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId}`)).toBe("1");

  // A cozinha: o cartão chega sozinho, com o item tirado riscado; Iniciar e Pronto; o cartão leva a palavra "Tudo pronto".
  const cartao = tablet.getByRole("listitem", { name: /^Mesa 5, Cafeteria/ });
  await expect(cartao).toBeVisible({ timeout: 15_000 });
  await expect(cartao).toContainText("Tirado do pedido: não faça");
  await cartao.getByRole("button", { name: "Iniciar" }).click();
  await expect(cartao.locator(".producao-item--verde")).toBeVisible();
  await cartao.getByRole("button", { name: "Pronto" }).click();
  await expect(cartao.locator(".producao-item--pronto")).toBeVisible();
  await expect(cartao).toContainText("Tudo pronto");
  await semEstouroDeLargura(tablet);
  await tablet.setViewportSize({ width: 800, height: 1280 });
  await semEstouroDeLargura(tablet);
  await tablet.setViewportSize({ width: 1280, height: 800 });

  // A Produção (cozinheira, no tablet da gestão): o pedido na coluna Pronto.
  const cozinheira = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await entrar(cozinheira, "cozinheira");
  await cozinheira.goto("/producao");
  await expect(cozinheira.getByTestId("coluna-pronto").getByRole("article", { name: "Mesa 5, Cafeteria" })).toBeVisible();
  await semEstouroDeLargura(cozinheira);

  // O atendente recebe o aviso de pronto, toca Peguei e Entregue (nunca Pago: a API recusa) e a comanda mostra.
  const aviso = atendente.getByTestId("aviso-retirada");
  await expect(aviso).toBeVisible({ timeout: 15_000 });
  await aviso.getByRole("button", { name: "Peguei" }).click();
  await aviso.getByRole("button", { name: "Entregue" }).click();
  await expect(aviso).toBeHidden();
  await atendente.reload();
  await expect(atendente.getByTestId("item-enviado").filter({ hasText: "Café expresso" }).getByTestId("situacao-na-producao")).toHaveCount(0);
  await expect(atendente.getByTestId("rodada-entregue")).toContainText("Entregue às");
  const pago = await atendente.request.post("/api/caixa/receber", { data: { pedidoId: Number(pedidoId), chave: `pago-12b-${sufixo}`, formas: [] } });
  expect(pago.status()).toBe(403);
  expect(consultar(`SELECT count(*) FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`)).toBe("0");
  // Alterar, Iniciar, Pronto e Entregue não baixam de novo (RC-01): a baixa continua a do envio, e o ticket é um só.
  expect(baixas(pedidoId)).toBe(baixasNoEnvio);
  expect(consultar(`SELECT count(*) FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}`)).toBe("1");

  for (const p of [tablet, atendente, cozinheira]) await p.context().close();
});

test("Meus pedidos na lista padrão: visões que somam, busca sem acento, visão guardada, erro com Tentar de novo e cartões no celular", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "atendente");
  // Um pedido de balcão aberto (a mesa 5 do teste anterior já foi entregue e continua aberta, sem pagar).
  await page.goto("/atendimento/novo-pedido");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await expect(page.getByTestId("item-na-comanda")).toHaveCount(1);

  // Erro na primeira leitura: "Tentar de novo" traz a lista.
  let falhar = true;
  await page.route("**/api/pedidos", (r) => (falhar && r.request().method() === "GET" ? r.fulfill({ status: 500, json: { erro: "Falha de teste." } }) : r.continue()));
  await page.goto("/atendimento/pedidos");
  await expect(page.getByTestId("lista-erro")).toBeVisible();
  falhar = false;
  await page.getByTestId("lista-erro").getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByRole("table", { name: "Pedidos abertos" })).toBeVisible();

  const contagem = async (nome: string) => Number((await page.getByRole("tab", { name: new RegExp(`^${nome}`) }).locator(".lp-contagem").innerText()).trim());
  const todos = await contagem("Todos");
  expect(todos).toBeGreaterThanOrEqual(2);
  expect((await contagem("Mesas")) + (await contagem("Balcão")) + (await contagem("Retirada"))).toBe(todos);
  // Situação com a palavra e o nome abre a comanda.
  const balcao = page.getByTestId(/^pedido-\d+$/).filter({ hasText: /Balcão \d+/ }).first();
  await expect(balcao).toContainText("1 item sem enviar");
  // Busca sem acento.
  await page.getByLabel("Buscar pedido").fill("balcao");
  await expect(page.getByTestId(/^pedido-\d+$/).filter({ hasText: "Mesa 5" })).toHaveCount(0);
  await expect(balcao).toBeVisible();
  await page.getByLabel("Buscar pedido").fill("");
  // A visão fica guardada neste aparelho.
  await page.getByRole("tab", { name: /^Mesas/ }).click();
  await expect(page.getByTestId(/^pedido-\d+$/).filter({ hasText: /Balcão/ })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("tab", { name: /^Mesas/ })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: /^Todos/ }).click();
  // Um botão forte só na tela: "Pedido no balcão".
  await expect(page.locator(".casca__conteudo .erp-botao--primario:visible")).toHaveCount(1);
  await semEstouroDeLargura(page);

  // Celular: cartões, cada um com "Abrir" que leva à comanda.
  await page.setViewportSize({ width: 390, height: 844 });
  const cartao = page.getByRole("list", { name: "Pedidos abertos" }).getByTestId(/^pedido-\d+$/).filter({ hasText: /Balcão \d+/ }).first();
  await expect(cartao).toBeVisible();
  await semEstouroDeLargura(page);
  await cartao.getByRole("link", { name: /^Abrir a comanda/ }).click();
  await page.waitForURL(/\/atendimento\/novo-pedido\?pedido=\d+$/);
  await expect(page.getByTestId("comanda-mesa")).toHaveText(/Balcão \d+/);
});

test("Novo pedido: erro do cardápio com Tentar de novo, busca sem acento e a gaveta de escolher com um laranja só", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "atendente");
  let falhar = true;
  await page.route("**/api/cardapio", (r) => (falhar ? r.fulfill({ status: 500, json: { erro: "Falha de teste." } }) : r.continue()));
  await page.goto("/atendimento/novo-pedido?mesa=8");
  await expect(page.getByTestId("lista-erro")).toBeVisible();
  falhar = false;
  await page.getByTestId("lista-erro").getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByRole("button", { name: /^Lançar Pão de queijo,/ })).toBeVisible();
  await page.getByLabel("Buscar produto").fill("pao");
  await expect(page.getByRole("button", { name: /^Lançar Pão de queijo,/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Lançar Café expresso,/ })).toHaveCount(0);
  await page.getByLabel("Buscar produto").fill("");

  // A gaveta de escolher: à direita, com o "Lançar" no rodapé como o único laranja dela.
  await page.getByRole("button", { name: /^Escolher X-Salada,/ }).click();
  const janela = page.getByTestId("janela-escolher");
  await expect(janela).toBeVisible();
  await janelaEmGaveta(page, janela);
  await expect(janela.locator(".erp-botao--primario")).toHaveCount(1);
  await expect(janela.locator(".janela__rodape").getByRole("button", { name: /^Lançar/ })).toBeDisabled();
  await expect(janela).toContainText("Ponto da carne: escolha uma opção.");
  await janela.getByRole("checkbox", { name: "Ao ponto" }).check();
  await janela.getByLabel("Observação para a cozinha (opcional)").fill("sem cebola");
  await janela.getByRole("button", { name: /^Lançar/ }).click();
  await expect(janela).toBeHidden();
  await expect(page.getByTestId("item-na-comanda").filter({ hasText: "X-Salada" })).toContainText("Obs.: sem cebola");
});

/**
 * Falha intermitente do CI (06/12/2026, `abas-prototipo.spec.ts`, "alvos de 44 px": 3 linhas em vez de 2). Causa: tocar num
 * produto enquanto a comanda da mesa ainda carregava. A tela não sabia que o produto já estava na comanda e lançava uma linha
 * nova em vez de somar na que existia (o servidor reaproveita o pedido aberto da mesa). Na loja: o atendente abre a mesa e toca
 * rápido. Agora o cardápio fica travado até a comanda chegar e, se ela não chegar, mostra o erro com "Tentar de novo".
 */
test("Novo pedido: com a comanda da mesa ainda carregando, tocar no produto não lança linha repetida; erro na leitura trava com Tentar de novo", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "atendente");
  const pao = page.getByRole("button", { name: /^Lançar Pão de queijo,/ });
  const linhasDoPao = () =>
    consultar(`SELECT count(*) || ':' || coalesce(sum(i.quantidade), 0) FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto pr ON pr.id = i.produto_id
      WHERE r.pedido_id = ${mesaAberta("m9") || 0} AND pr.nome = 'Pão de queijo' AND i.removido_em IS NULL`);
  await page.goto("/atendimento/novo-pedido?mesa=9");
  await expect(page.getByText("Carregando a comanda…")).toHaveCount(0);
  await pao.click();
  await expect(page.getByTestId("item-na-comanda")).toHaveCount(1);
  expect(linhasDoPao()).toBe("1:1");

  // A comanda demora a chegar: o toque logo ao abrir a mesa espera por ela e soma na mesma linha.
  const comanda = (u: URL) => u.pathname === "/api/pedidos/comanda";
  await page.route(comanda, async (r) => {
    await new Promise((ok) => setTimeout(ok, 1_500));
    await r.continue();
  });
  await page.goto("/atendimento/novo-pedido?mesa=9");
  await expect(page.getByText("Carregando a comanda…")).toBeVisible();
  await expect(pao).toBeDisabled();
  await pao.click();
  await expect(page.getByLabel("Quantidade de Pão de queijo")).toHaveText("2");
  await expect(page.getByTestId("item-na-comanda")).toHaveCount(1);
  expect(linhasDoPao()).toBe("1:2");
  await page.unroute(comanda);

  // A leitura da comanda falha: o cardápio fica travado, com o erro e "Tentar de novo" (não lança no escuro).
  let falhar = true;
  await page.route(comanda, (r) => (falhar ? r.fulfill({ status: 500, json: { erro: "interno", mensagem: "Falha de teste." } }) : r.continue()));
  await page.goto("/atendimento/novo-pedido?mesa=9");
  const erro = page.getByTestId("comanda-erro");
  await expect(erro).toContainText("Falha de teste.");
  await expect(pao).toBeDisabled();
  falhar = false;
  await erro.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(erro).toHaveCount(0);
  await expect(pao).toBeEnabled();
  await pao.click();
  await expect(page.getByLabel("Quantidade de Pão de queijo")).toHaveText("3");
  expect(linhasDoPao()).toBe("1:3");
  await page.unroute(comanda);

  // A busca do pedido da mesa falha (sem saber se a mesa já tem comanda): também trava, e "Tentar de novo" acha a comanda.
  falhar = true;
  const daMesa = (u: URL) => u.pathname === "/api/pedidos/mesa";
  await page.route(daMesa, (r) => (falhar ? r.fulfill({ status: 500, json: { erro: "interno", mensagem: "Falha de teste." } }) : r.continue()));
  await page.goto("/atendimento/novo-pedido?mesa=9");
  await expect(erro).toContainText("Falha de teste.");
  await expect(pao).toBeDisabled();
  falhar = false;
  await erro.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByLabel("Quantidade de Pão de queijo")).toHaveText("3");
  await expect(pao).toBeEnabled();
  await pao.click();
  await expect(page.getByLabel("Quantidade de Pão de queijo")).toHaveText("4");
  expect(linhasDoPao()).toBe("1:4");
});

test("Produção no modelo painel: blocos, período, erro com Tentar de novo; e as permissões (403 na API)", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "cozinheira");
  await page.route("**/api/producao/painel", (r) => r.fulfill({ status: 500, json: { erro: "Falha de teste." } }));
  await page.goto("/producao");
  await expect(page.getByTestId("producao-erro")).toBeVisible();
  await page.unroute("**/api/producao/painel");
  await page.getByTestId("producao-erro").getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByTestId("producao-erro")).toHaveCount(0);
  for (const t of ["fila-por-tipo", "prometido-x-realizado", "o-que-esta-a-venda"]) await expect(page.getByTestId(t)).toBeVisible();
  await expect(page.getByTestId("numero-fila-area-cozinha")).toBeVisible();
  const prometido = page.getByTestId("prometido-x-realizado");
  await prometido.getByRole("button", { name: "Últimas 24 horas" }).click();
  await expect(prometido.getByRole("button", { name: "Últimas 24 horas" })).toHaveAttribute("aria-current", "page");
  // O que está à venda: visões com a contagem e a situação com a palavra; a cozinheira tem "Acabou".
  const venda = page.getByTestId("o-que-esta-a-venda");
  await expect(venda.getByRole("tab", { name: /^Todos/ })).toHaveAttribute("aria-selected", "true");
  await expect(venda.getByTestId("venda-Café expresso").getByTestId("situacao-de-venda")).toHaveText(/À venda|Últimas unidades|Esgotado no estoque|Acabou|Fora do horário/);
  await expect(venda.getByRole("button", { name: "Acabou: Café expresso" })).toBeVisible();
  await semEstouroDeLargura(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("list", { name: "Produtos da loja" })).toBeVisible();
  await semEstouroDeLargura(page);

  // A cozinheira não lança pedido: a tela recusa e a API também.
  await page.goto("/atendimento/pedidos");
  await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
  expect((await page.request.post("/api/pedidos", { data: { chave: `cozinha-12b-${sufixo}`, tipo: "balcao" } })).status()).toBe(403);

  // O atendente não vê a produção nem marca "Acabou".
  const atendente = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await entrar(atendente, "atendente");
  await atendente.goto("/producao");
  await expect(atendente.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
  expect((await atendente.request.get("/api/producao/painel")).status()).toBe(403);
  expect((await atendente.request.post("/api/producao/acabou", { data: { produtoId: 1 } })).status()).toBe(403);
  // O caixa não abre o Meus pedidos.
  await atendente.context().clearCookies();
  await entrar(atendente, "caixa");
  await atendente.goto("/atendimento/pedidos");
  await expect(atendente.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
  await atendente.context().close();
});

test("Entrar e Segundo fator sem casca: erro que não revela o usuário, nada de senha na URL, código do autenticador, celular e escuro", async ({ browser }) => {
  for (const tamanho of [
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
  ]) {
    const ctx = await browser.newContext({ viewport: tamanho });
    const page = await ctx.newPage();
    await page.goto("/entrar");
    await expect(page.locator("main.sem-casca")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Menu" })).toHaveCount(0);
    await semEstouroDeLargura(page);
    // Usuário que não existe e senha errada de quem existe: a mesma mensagem.
    for (const login of [`ninguem.${sufixo}`, "atendente"]) {
      await page.getByLabel("Usuário").fill(login);
      await page.getByLabel("Senha").fill("senha-errada-de-teste");
      await page.getByRole("button", { name: "Entrar" }).click();
      await expect(page.getByText("Usuário ou senha incorretos.")).toBeVisible();
      expect(page.url()).not.toContain("senha");
      await page.reload();
    }
    // A logo certa para o tema escuro.
    await page.evaluate(() => (document.documentElement.dataset.tema = "escuro"));
    await expect(page.locator(".entrada__logo--escuro")).toBeVisible();
    await expect(page.locator(".entrada__logo--claro")).toBeHidden();
    await ctx.close();
  }
  // O dono configura o segundo fator pelo QR e entra com o código; código errado é recusado.
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await entrar(page, "dono", true);
  await page.context().clearCookies();
  await page.goto("/entrar");
  await page.getByLabel("Usuário").fill("dono");
  await page.getByLabel("Senha").fill(SENHA);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.getByLabel("Código do aplicativo autenticador").fill("000000");
  await page.getByRole("button", { name: "Confirmar" }).click();
  await expect(page.locator(".erp-aviso--perigo")).toBeVisible();
  expect(page.url()).not.toContain("000000");
  await semEstouroDeLargura(page);
  await ctx.close();
});
