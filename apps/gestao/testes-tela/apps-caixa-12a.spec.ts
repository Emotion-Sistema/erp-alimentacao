import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, entrar, janelaEmGaveta, nomesDoMenu, operadorDoCaixa, semEstouroDeLargura, SENHA, sql, turnoDoCaixa, voltarHorarioDaLoja } from "./ajudas";

/**
 * Parte 12a do layout novo (decisão 0042): os aplicativos de função do caixa e do motoboy no visual novo, com o menu
 * simples do aplicativo (decisão 0012). Só layout: as regras são as de sempre e o servidor confere tudo de novo.
 * - O turno inteiro: abrir (passos e o resumo com o botão forte), sangria na gaveta, receber com pagamento misto e
 *   troco, e fechar às cegas (nada de esperado na tela).
 * - Tablet e celular (cartões, folha de baixo, os botões do caixa à vista e o rodapé fixo da conta).
 * - Um laranja só por área; carregando e erro com "Tentar de novo".
 * - Permissões: quem não é caixa não vê as telas e a API responde 403; o motoboy só tem as entregas dele.
 * Só dados fictícios (a semente dos testes de tela).
 */

test.describe.configure({ mode: "serial" });

const reaisDe = (c: number) => `R$ ${Math.floor(c / 100)},${String(c % 100).padStart(2, "0")}`;
const centavosDe = (texto: string) => Number(texto.replace(/[^\d]/g, ""));

/** Fecha, às cegas e pela API, o caixa do operador fictício que ficou aberto. */
function fecharCaixaAberto() {
  sql(`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT id, 0, '{}', 0, '{}', 'tela12a-' || id, operador_id FROM caixa_sessao WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'caixa')`);
  sql(`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'caixa')`);
}

async function abrirPelaApi(api: APIRequestContext) {
  const sit = await (await api.get("/api/caixa")).json();
  if (sit.sessao) return;
  const livre = sit.terminais.find((t: { ocupadoPor: string | null }) => !t.ocupadoPor).id;
  const r = await api.post("/api/caixa/abrir", { data: { operador: await operadorDoCaixa(api), terminalId: livre, fundo: { "5000": 2 }, checklist: sit.checklist, justificativa: "Teste de tela 12a", chave: `tela12a-abrir-${Date.now()}` } });
  expect(r.ok(), await r.text()).toBe(true);
}

/** O atendente lança dois cafés no balcão, envia e pede a conta. Devolve o número do pedido. */
async function contaPedida(browser: Browser): Promise<number> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await page.getByTestId("enviar-cozinha").click();
  await expect(page.getByRole("status")).toContainText("Enviado para a cozinha");
  const resposta = page.waitForResponse((r) => r.url().endsWith("/api/pedidos/pedir-conta"));
  await page.getByTestId("pedir-conta").click();
  const pedidoId = ((await (await resposta).json()) as { pedidoId: number }).pedidoId;
  await ctx.close();
  return pedidoId;
}

/** Botões fortes (laranja) desenhados na tela. */
const fortes = (page: Page) => page.locator(".erp-botao--primario:visible");

test.beforeAll(() => {
  abrirLojaParaOTeste();
  fecharCaixaAberto();
});
test.afterAll(() => {
  fecharCaixaAberto();
  voltarHorarioDaLoja();
});

test("o turno inteiro no visual novo: abrir, sangria, receber com pagamento misto e troco, e fechar às cegas", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "caixa");
  await page.goto("/caixa");

  // Caixa fechado: os passos e o resumo fixo; o único laranja é o "Abrir o caixa".
  const form = page.getByTestId("abrir-caixa");
  await expect(form).toBeVisible();
  await expect(fortes(page)).toHaveCount(1);
  await expect(fortes(page)).toHaveText("Abrir o caixa");
  const resumo = page.getByRole("complementary", { name: "Para abrir o caixa" });
  await expect(resumo).toBeVisible();
  await page.getByTestId("fundo-5000").fill("2");
  await page.getByTestId("fundo-1000").fill("5");
  await expect(page.getByTestId("fundo-total")).toHaveText("R$ 150,00");
  await expect(page.getByTestId("resumo-fundo")).toHaveText("R$ 150,00");
  const chips = form.getByRole("group", { name: "Terminal" }).getByRole("button");
  if ((await chips.count()) > 1) await chips.first().click();
  const caixas = await page.getByTestId("checklist").getByRole("checkbox").all();
  if (caixas.length > 0) {
    await expect(resumo).toContainText(`0 de ${caixas.length} conferidos`);
    for (const c of caixas) await c.check();
    await expect(resumo).toContainText("Conferida");
  }
  await page.getByTestId("abrir").click();
  // Espera a resposta: ou o caixa abre, ou o servidor pede o motivo (sem isso, a conferência corria antes da resposta).
  const motivo = page.getByTestId("motivo-fundo");
  await expect(page.getByTestId("caixa-aberto").or(motivo)).toBeVisible();
  if (await motivo.isVisible()) {
    await motivo.fill("Teste de tela 12a");
    await page.getByTestId("abrir").click();
  }

  // Caixa aberto: o selo com a palavra, os números do turno sem valor e o forte "Fechar o caixa".
  const aberto = page.getByTestId("caixa-aberto");
  await expect(aberto).toBeVisible();
  await expect(aberto.locator(".erp-situacao", { hasText: "Aberto" })).toBeVisible();
  await expect(aberto).not.toContainText("R$");
  await expect(page.getByTestId("numero-sangrias")).toHaveText("0");
  await expect(fortes(page)).toHaveCount(1);
  await expect(fortes(page)).toHaveText("Fechar o caixa");
  await semEstouroDeLargura(page);

  // Sangria na gaveta: o forte passa a ser o "Lançar sangria".
  await page.getByRole("button", { name: "Sangria", exact: true }).click();
  const janela = page.getByTestId("janela-movimento");
  await janelaEmGaveta(page, janela);
  await expect(fortes(page)).toHaveCount(1);
  await expect(fortes(page)).toHaveText("Lançar sangria");
  await janela.getByTestId("valor").fill("40,00");
  await janela.getByTestId("motivo").fill("Gaveta cheia (teste 12a)");
  await janela.getByTestId("envelope").fill(`D${Date.now() % 1000000000}`);
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  await janela.getByRole("button", { name: "Lançar sangria" }).click();
  await expect(page.getByText("Sangria de R$ 40,00 lançada.")).toBeVisible();
  await expect(page.getByTestId("movimentos")).toContainText("Gaveta cheia (teste 12a)");
  await expect(page.getByTestId("movimentos")).not.toContainText("R$");
  await expect(page.getByTestId("numero-sangrias")).toHaveText("1");

  // Receber: a conta pedida na aba "Esperando pagamento", com o selo e a palavra.
  const pedidoId = await contaPedida(browser);
  await page.goto("/caixa/receber");
  await expect(page.getByRole("tab", { name: /^Esperando pagamento/ })).toHaveAttribute("aria-selected", "true");
  const linha = page.getByTestId(`conta-${pedidoId}`);
  await expect(linha.locator(".erp-situacao")).toHaveText("Conta pedida");
  await expect(fortes(page)).toHaveCount(1);
  await linha.getByRole("button", { name: /^Receber/ }).click();
  const conta = page.getByTestId("janela-conta");
  await janelaEmGaveta(page, conta);
  await expect(conta.getByTestId("itens-da-conta")).toContainText("Café expresso");
  // Com a gaveta aberta, o forte é o "Receber" do rodapé.
  await expect(fortes(page)).toHaveCount(1);
  await expect(conta.locator(".janela__rodape").getByTestId("confirmar-receber")).toBeVisible();
  const total = centavosDe(await conta.getByTestId("falta-pagar").innerText());
  expect(total).toBeGreaterThan(500);

  // Pagamento misto: R$ 5,00 no Pix e o resto em dinheiro, com troco.
  await conta.getByRole("button", { name: "Pix", exact: true }).click();
  await conta.getByTestId("valor-pagar").fill("5,00");
  await conta.getByTestId("confirmar-receber").click();
  await expect(conta.getByText("Pix de R$ 5,00 recebido.")).toBeVisible();
  await expect(conta.getByTestId("falta-pagar")).toHaveText(reaisDe(total - 500));
  await expect(conta.getByTestId("pagamentos")).toContainText("Pix: R$ 5,00");
  await conta.getByRole("button", { name: "Dinheiro", exact: true }).click();
  await expect(conta.getByTestId("valor-pagar")).toHaveValue(reaisDe(total - 500).replace("R$ ", ""));
  await conta.getByTestId("valor-recebido").fill("50,00");
  await expect(conta.getByTestId("troco")).toContainText(reaisDe(5000 - (total - 500)));
  await conta.getByTestId("confirmar-receber").click();
  await expect(page.getByText(/conta paga/)).toBeVisible();
  await expect(conta).toBeHidden();
  // Paga e ainda não entregue: sai de "Esperando pagamento" e aparece em "Pagas", com "Ver".
  await expect(page.getByTestId(`conta-${pedidoId}`)).toHaveCount(0);
  await page.getByRole("tab", { name: /^Pagas/ }).click();
  await expect(page.getByTestId(`conta-${pedidoId}`).locator(".erp-situacao")).toHaveText("Pago, aguardando entrega");
  await expect(page.getByTestId(`conta-${pedidoId}`).getByRole("button", { name: /^Ver/ })).toBeVisible();
  await semEstouroDeLargura(page);

  // Fechar às cegas: a gaveta não mostra quanto deveria haver; só a soma do que a pessoa digita.
  await page.goto("/caixa");
  await page.getByRole("button", { name: "Fechar o caixa", exact: true }).click();
  const fechar = page.getByTestId("janela-fechar");
  await janelaEmGaveta(page, fechar);
  await expect(fechar.getByTestId("contado-total")).toHaveText("R$ 0,00");
  await expect(fechar).not.toContainText(/esperado|deveria haver R\$/i);
  await expect(fechar.getByTestId("deixado-total")).toHaveText("R$ 0,00");
  await expect(fechar.locator(".janela__cabeca")).not.toContainText("R$");
  await expect(fechar.locator(".cx-nota")).not.toContainText("R$");
  await expect(fortes(page)).toHaveCount(1);
  await expect(fortes(page)).toHaveText("Fechar o caixa");
  await expect(fechar.locator(".janela__rodape").getByTestId("confirmar-fechar")).toBeVisible();
  await fechar.getByTestId("contado-5000").fill("2");
  await fechar.getByTestId("contado-1000").fill("3");
  await fechar.getByTestId("deixado-5000").fill("1");
  await expect(fechar.getByTestId("contado-total")).toHaveText("R$ 130,00");
  await fechar.getByTestId("envelope-fechar").fill(`E${Date.now() % 1000000000}`);
  await fechar.getByTestId("confirmar-fechar").click();
  await expect(page.getByText("Caixa fechado.")).toBeVisible();
  await expect(page.getByText(/esperado|deveria haver R\$/i)).toHaveCount(0);
  await expect(page.getByTestId("abrir-caixa")).toBeVisible();
});

test("celular: os botões do caixa à vista, a sangria em folha de baixo e o Receber em cartões com o rodapé fixo", async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "caixa");
  await abrirPelaApi(page.request);
  await page.goto("/caixa");
  await expect(page.getByTestId("caixa-aberto")).toBeVisible();
  for (const nome of ["Suprimento", "Sangria", "Fechar o caixa"]) await expect(page.getByRole("button", { name: nome, exact: true })).toBeInViewport();
  // A barra de baixo do aplicativo continua (menu simples, decisão 0012).
  await expect(page.locator(".barra")).toBeVisible();
  await semEstouroDeLargura(page);
  await page.getByRole("button", { name: "Sangria", exact: true }).click();
  const janela = page.getByTestId("janela-movimento");
  await janelaEmGaveta(page, janela);
  await expect(janela.getByRole("button", { name: "Lançar sangria" })).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(janela).toBeHidden();

  const pedidoId = await contaPedida(browser);
  await page.goto("/caixa/receber");
  await expect(page.locator(".lp-tabela")).toHaveCount(0);
  const cartao = page.locator(".lp-cartoes").getByTestId(`conta-${pedidoId}`);
  await expect(cartao).toContainText("Conta pedida");
  await expect(cartao).toContainText("Falta pagar");
  await semEstouroDeLargura(page);
  await cartao.getByRole("button", { name: /^Receber/ }).click();
  const conta = page.getByTestId("janela-conta");
  await janelaEmGaveta(page, conta);
  // O "Receber" fica no rodapé fixo, à vista mesmo com a conta comprida.
  await expect(conta.getByTestId("confirmar-receber")).toBeInViewport();
  for (const b of await conta.locator(".janela__rodape .erp-botao").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await conta.getByRole("button", { name: "Pix", exact: true }).click();
  await conta.getByTestId("confirmar-receber").click();
  await expect(page.getByText(/conta paga/)).toBeVisible();
  await semEstouroDeLargura(page);
  fecharCaixaAberto();
});

test("carregando e erro com Tentar de novo no Início do turno e no Receber", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "caixa");
  // Receber: a leitura das contas falha; "Tentar de novo" lê de novo e a lista aparece.
  let falhar = true;
  await page.route("**/api/caixa/contas", (rota) => (falhar ? rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ erro: "Falha de teste." }) }) : rota.continue()));
  await page.goto("/caixa/receber");
  const erro = page.getByTestId("lista-erro");
  await expect(erro).toBeVisible();
  falhar = false;
  await erro.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByTestId("lista-erro")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /^Esperando pagamento/ })).toBeVisible();
  await page.unroute("**/api/caixa/contas");

  // Início do turno: carregando enquanto a leitura não chega; depois, erro com "Tentar de novo".
  let liberar: () => void = () => undefined;
  const espera = new Promise<void>((r) => (liberar = r));
  // A leitura só sai depois que a tela "acorda" no navegador; o "Carregando" já vem pronto do servidor. Sem esperar a
  // leitura chegar aqui, o teste trocava o modo antes e ela passava direto (falhou uma vez na suíte inteira, 08/12/2026).
  let chegou: () => void = () => undefined;
  const leituraChegou = new Promise<void>((r) => (chegou = r));
  let modo: "lento" | "falha" | "normal" = "lento";
  await page.route("**/api/caixa", async (rota) => {
    if (modo === "lento") {
      chegou();
      await espera;
      return rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ erro: "Falha de teste." }) });
    }
    return rota.continue();
  });
  await page.goto("/caixa");
  await expect(page.getByTestId("lista-carregando")).toBeVisible();
  await leituraChegou;
  modo = "falha";
  liberar();
  await expect(page.getByTestId("lista-erro")).toBeVisible();
  modo = "normal";
  await page.getByTestId("lista-erro").getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByTestId("abrir-caixa").or(page.getByTestId("caixa-aberto"))).toBeVisible();
});

test("conta do funcionário: o forte muda com a conta à vista e o estorno da quitação abre na gaveta", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "caixa");
  await abrirPelaApi(page.request);
  // Uma compra na conta do atendente (o próprio atendente se identifica no caixa).
  const pedidoId = await contaPedida(browser);
  const c = await (await page.request.get(`/api/caixa/conta?id=${pedidoId}`)).json();
  const r = await page.request.post("/api/caixa/receber", {
    data: { turno: await turnoDoCaixa(page.request), pedidoId, forma: "conta_funcionario", valorCentavos: c.saldoCentavos, funcionario: { login: "atendente", senha: SENHA }, chave: `tela12a-func-${Date.now()}` },
  });
  expect(r.ok(), await r.text()).toBe(true);

  await page.goto("/caixa/funcionario");
  await expect(fortes(page)).toHaveText("Ver a conta");
  await page.getByTestId("login-funcionario").fill("atendente");
  await page.getByRole("button", { name: "Ver a conta" }).click();
  const conta = page.getByTestId("conta-funcionario");
  await expect(conta).toContainText(/deve R\$/);
  await expect(conta.locator(".erp-situacao")).toHaveText("Deve");
  await expect(fortes(page)).toHaveCount(1);
  await expect(fortes(page)).toHaveText("Receber");
  await conta.getByRole("button", { name: "Pix", exact: true }).click();
  // A aba com o JavaScript antigo (sem o turno; revisão do PR 784, L-a): o servidor recusa e nada é quitado.
  await page.route("**/api/caixa/funcionario/quitar", async (rota) => {
    const corpo = rota.request().postDataJSON() as Record<string, unknown>;
    expect(typeof corpo.turno).toBe("number");
    delete corpo.turno;
    await rota.continue({ postData: JSON.stringify(corpo) });
  });
  await conta.getByTestId("confirmar-quitar").click();
  await expect(page.getByText("O caixa mudou desde que esta tela abriu (outra pessoa entrou neste navegador, ou o turno mudou). Atualize a página para continuar.")).toBeVisible();
  await expect(conta).toContainText(/deve R\$ [1-9]/);
  await page.unroute("**/api/caixa/funcionario/quitar");
  // A página atualizada: com o turno, quita.
  await page.reload();
  await page.getByTestId("login-funcionario").fill("atendente");
  await page.getByRole("button", { name: "Ver a conta" }).click();
  await conta.getByRole("button", { name: "Pix", exact: true }).click();
  await conta.getByTestId("confirmar-quitar").click();
  await expect(conta).toContainText("deve R$ 0,00");
  await expect(conta.locator(".erp-situacao")).toHaveText("Em dia");

  // O estorno da quitação lançada errada: na gaveta, com motivo e a senha de quem autoriza.
  const quitacoes = page.getByTestId("quitacoes-do-caixa");
  await quitacoes.getByRole("button", { name: /^Estornar a quitação de/ }).first().click();
  const gaveta = page.getByTestId("janela-estornar-quitacao");
  await janelaEmGaveta(page, gaveta);
  await gaveta.getByLabel("Motivo").fill("Lançada errada (teste 12a)");
  await gaveta.getByLabel("Usuário de quem autoriza").fill("supervisor");
  await gaveta.getByLabel("Senha de quem autoriza").fill(SENHA);
  await gaveta.getByRole("button", { name: "Estornar a quitação" }).click();
  await expect(page.getByText(/Quitação de .* estornada\./)).toBeVisible();
  await expect(quitacoes.locator(".erp-situacao", { hasText: "Estornada" }).first()).toBeVisible();
  await semEstouroDeLargura(page);
  fecharCaixaAberto();
});

test("clique duplo com o servidor demorando: um só estorno do pagamento e um só estorno da quitação", async ({ page, browser }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "caixa");
  await abrirPelaApi(page.request);

  // Um pagamento de R$ 1,00 no Pix numa conta pedida; o estorno sai pela tela, com o servidor segurando a resposta.
  const pedidoId = await contaPedida(browser);
  const pix = await page.request.post("/api/caixa/receber", { data: { turno: await turnoDoCaixa(page.request), pedidoId, forma: "pix", valorCentavos: 100, chave: `tela12a-pix-${Date.now()}` } });
  expect(pix.ok(), await pix.text()).toBe(true);
  let estornos = 0;
  await page.route("**/api/caixa/estorno", async (rota) => {
    estornos++;
    await new Promise((r) => setTimeout(r, 1500));
    await rota.continue();
  });
  await page.goto(`/caixa/receber?pedido=${pedidoId}`);
  const conta = page.getByTestId("janela-conta");
  await conta.getByRole("button", { name: "Estornar Pix de R$ 1,00" }).click();
  await conta.getByTestId("motivo-estorno").fill("Clique duplo (teste 12a)");
  await conta.getByTestId("login-autoriza").fill("supervisor");
  await conta.getByTestId("senha-autoriza").fill(SENHA);
  const botao = conta.getByTestId("confirmar-estorno");
  await botao.dblclick();
  await expect(botao).toBeDisabled();
  await expect(conta.getByText("Pix de R$ 1,00 estornado.")).toBeVisible();
  expect(estornos).toBe(1);
  await page.unroute("**/api/caixa/estorno");
  await page.keyboard.press("Escape");

  // Uma quitação da conta do atendente; o estorno dela, com dois cliques e a resposta demorando.
  const outro = await contaPedida(browser);
  const c = await (await page.request.get(`/api/caixa/conta?id=${outro}`)).json();
  const fiado = await page.request.post("/api/caixa/receber", {
    data: { turno: await turnoDoCaixa(page.request), pedidoId: outro, forma: "conta_funcionario", valorCentavos: c.saldoCentavos, funcionario: { login: "atendente", senha: SENHA }, chave: `tela12a-fiado-${Date.now()}` },
  });
  expect(fiado.ok(), await fiado.text()).toBe(true);
  await page.goto("/caixa/funcionario");
  await page.getByTestId("login-funcionario").fill("atendente");
  await page.getByRole("button", { name: "Ver a conta" }).click();
  await page.getByTestId("conta-funcionario").getByRole("button", { name: "Pix", exact: true }).click();
  await page.getByTestId("confirmar-quitar").click();
  await expect(page.getByTestId("conta-funcionario")).toContainText("deve R$ 0,00");
  let estornosDaQuitacao = 0;
  await page.route("**/api/caixa/funcionario/estornar-quitacao", async (rota) => {
    estornosDaQuitacao++;
    await new Promise((r) => setTimeout(r, 1500));
    await rota.continue();
  });
  await page.getByTestId("quitacoes-do-caixa").getByRole("button", { name: /^Estornar a quitação de/ }).first().click();
  const gaveta = page.getByTestId("janela-estornar-quitacao");
  await gaveta.getByLabel("Motivo").fill("Clique duplo (teste 12a)");
  await gaveta.getByLabel("Usuário de quem autoriza").fill("supervisor");
  await gaveta.getByLabel("Senha de quem autoriza").fill(SENHA);
  const estornar = gaveta.getByTestId("confirmar-estorno-quitacao");
  await estornar.dblclick();
  await expect(estornar).toBeDisabled();
  await expect(page.getByText(/Quitação de .* estornada\./)).toBeVisible();
  expect(estornosDaQuitacao).toBe(1);
  fecharCaixaAberto();
});

test("contagem surpresa e recontagem do Cofre continuam cegas com o acabamento novo da contagem", async ({ page, browser }) => {
  // O caixa abre e faz uma sangria de R$ 40,00 com envelope (dados fictícios, pela API).
  const ctx = await browser.newContext();
  const caixa = await ctx.newPage();
  await entrar(caixa, "caixa");
  await abrirPelaApi(caixa.request);
  const envelope = `K${Date.now() % 1000000000}`;
  const s = await caixa.request.post("/api/caixa/movimento", {
    data: { turno: await turnoDoCaixa(caixa.request), tipo: "sangria", valorCentavos: 4000, motivo: "Teste 12a", envelope, autorizacao: { login: "supervisor", senha: SENHA }, chave: `tela12a-sangria-${Date.now()}` },
  });
  expect(s.ok(), await s.text()).toBe(true);
  await ctx.close();

  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "gerente");
  await page.goto("/fechamentos-do-caixa");
  await page.getByTestId("caixas-abertos").getByRole("button", { name: /^Contagem surpresa no/ }).first().click();
  const surpresa = page.getByTestId("janela-surpresa");
  await expect(surpresa.locator("table.cx-contagem")).toBeVisible();
  // O acabamento novo vale aqui (números à direita), e nada do esperado aparece antes de gravar.
  expect(await surpresa.getByTestId("surpresa-5000").evaluate((e) => getComputedStyle(e).textAlign)).toBe("right");
  await expect(surpresa.getByTestId("surpresa-total")).toHaveText("R$ 0,00");
  // A frase "O esperado só aparece depois de gravar" fica; nenhum valor esperado aparece.
  await expect(surpresa).not.toContainText(/esperado:? (de )?R\$|deveria haver R\$/i);
  await expect(surpresa.locator(".janela__cabeca")).not.toContainText("R$");
  await page.keyboard.press("Escape");
  await expect(surpresa).toBeHidden();

  await page.goto("/cofre");
  await page.getByTestId(`envelope-${envelope}`).getByRole("button", { name: `Recontar o envelope ${envelope}` }).click();
  const recontar = page.getByTestId("janela-recontar");
  await expect(recontar.locator("table.cx-contagem")).toBeVisible();
  await expect(recontar.getByTestId("recontado-total")).toHaveText("R$ 0,00");
  // Às cegas: nem o declarado nem o valor da sangria (R$ 40,00) aparecem antes de gravar.
  await expect(recontar).not.toContainText(/declarado|esperado/i);
  await expect(recontar).not.toContainText("R$ 40,00");
  await page.keyboard.press("Escape");
  fecharCaixaAberto();
});

test.describe("permissões: só o caixa opera o caixa; o motoboy só tem as entregas dele", () => {
  const TELAS_DO_CAIXA = ["/caixa", "/caixa/receber", "/caixa/funcionario"];
  for (const login of ["gerente", "supervisor", "atendente", "motoboy"]) {
    test(`${login} não vê as telas do caixa e a API recusa (403)`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await entrar(page, login);
      for (const tela of TELAS_DO_CAIXA) {
        await page.goto(tela);
        await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
        await expect(page.getByTestId("abrir-caixa")).toHaveCount(0);
        await expect(page.getByTestId("painel-de-contas")).toHaveCount(0);
      }
      const menu = await nomesDoMenu(page);
      for (const item of ["Início do turno", "Receber", "Conta do funcionário"]) expect(menu).not.toContain(item);
      expect((await page.request.get("/api/caixa")).status()).toBe(403);
      expect((await page.request.get("/api/caixa/contas")).status()).toBe(403);
      // A conta de outro funcionário é dado do financeiro (decisão 0044): o gerente não lê, não recebe nela nem vê as
      // quitações do caixa.
      if (login === "gerente") expect((await page.request.get("/api/caixa/funcionario?login=atendente")).status()).toBe(403);
      expect((await page.request.post("/api/caixa/funcionario/quitar", { data: {} })).status()).toBe(403);
      expect((await page.request.get("/api/caixa/funcionario/quitacoes")).status()).toBe(403);
      expect((await page.request.post("/api/caixa/movimento", { data: {} })).status()).toBe(403);
      expect((await page.request.post("/api/caixa/abrir", { data: {} })).status()).toBe(403);
      expect((await page.request.post("/api/caixa/receber", { data: {} })).status()).toBe(403);
      expect((await page.request.post("/api/caixa/fechar", { data: {} })).status()).toBe(403);
    });
  }

  test("motoboy: o aplicativo dele só tem Minhas entregas, no visual novo; Motoboys é do caixa", async ({ page }) => {
    for (const tamanho of [
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(tamanho);
      await entrar(page, "motoboy");
      expect(new URL(page.url()).pathname).toBe("/entregas");
      await expect(page.getByRole("heading", { name: "Minhas entregas", level: 1 })).toBeAttached();
      // A tela de verdade desde a E29 (decisão 0073): sem saída, o recado de vazio.
      await expect(page.getByTestId("sem-entregas")).toBeVisible();
      expect(await nomesDoMenu(page)).toEqual(["Minhas entregas"]);
      await semEstouroDeLargura(page);
      await page.goto("/caixa/motoboys");
      await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
      await page.context().clearCookies();
    }
  });

  test("o caixa não abre as entregas do motoboy", async ({ page }) => {
    await entrar(page, "caixa");
    await page.goto("/entregas");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    await page.goto("/caixa/motoboys");
    await expect(page.getByRole("heading", { name: "Motoboys", level: 1 })).toBeAttached();
    // A fila de expedição desde a E29 (decisão 0073).
    await expect(page.getByTestId("montar-saida")).toBeVisible();
  });
});
