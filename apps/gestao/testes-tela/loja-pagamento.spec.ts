import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { BANCO, CODIGO_DO_SIMULADOR, URL_LOJA } from "./playwright.config";
import { abrirLojaParaOTeste, consultar, entrar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * Pagamento online da loja por Pix (E27 parte 1, decisão 0057). A gestão liga "Aceitar pagamento online"; o cliente
 * paga pelo Pix de SIMULAÇÃO (homologação): o pedido aguarda o pagamento, o link mostra o "copia e cola" e o "Simular
 * pagamento (teste)" faz o papel do banco (o aviso assinado passa pelo caminho de verdade). No celular (390) e no
 * computador (1440), no claro e no escuro.
 */
test.describe.configure({ mode: "serial" });
// O IP de quem pede (atrás do proxy, como no servidor): sem ele, em produção, o "Pagar" fica indisponível.
// Cada teste no seu (o "Pagar" e o "Simular pagamento" têm limite por minuto por IP).
let ip = 0;
test.beforeEach(({ context }) => context.setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${120 + ((test.info().workerIndex * 15 + ++ip) % 100)}` }));

const desligarPagamento = () =>
  sql(`INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa,
         faixa_minutos, prazo_extra_min, pagamento_online, por)
       SELECT unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa, faixa_minutos,
         prazo_extra_min, false, por FROM loja_online_config ORDER BY id DESC LIMIT 1`);

test.beforeAll(() => abrirLojaParaOTeste());
test.afterAll(() => {
  desligarPagamento();
  voltarHorarioDaLoja();
});

const produto = (page: Page, nome: string) => page.locator(".lo-produto", { has: page.getByText(nome, { exact: true }) });

test("gestão: liga \"Aceitar pagamento online\" (fica no histórico) e a loja passa a mostrar o Pagar com Pix", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=loja-online");
  const chave = page.getByRole("checkbox", { name: "Aceitar pagamento online" });
  await expect(chave).not.toBeChecked();
  await chave.check();
  await expect(page.getByTestId("barra-nao-salvas")).toContainText("Pagamento online");
  await page.getByTestId("barra-nao-salvas").getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByTestId("barra-nao-salvas")).toBeHidden();
  expect(consultar("SELECT pagamento_online FROM loja_online_config ORDER BY id DESC LIMIT 1")).toBe("t");
  // O teto geral (E27 parte 3, decisão 0059): todos os pedidos online juntos, 80% do livre por padrão.
  await expect(page.getByTestId("lo-porcento-geral")).toHaveValue("80");
  await semEstouroDeLargura(page);
});

for (const t of [
  { nome: "celular", width: 390, height: 844, tema: "claro" },
  { nome: "computador", width: 1440, height: 900, tema: "escuro" },
] as const) {
  test(`cliente no ${t.nome}, ${t.tema}: paga com Pix; o pedido só vai para a cozinha quando o banco confirma`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: t.tema === "escuro" ? "dark" : "light" });
    await page.setViewportSize({ width: t.width, height: t.height });
    await page.goto(URL_LOJA + "/cardapio");
    await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
    if (t.width < 1000) await page.getByTestId("barra-do-carrinho").click();
    await page.getByLabel("Retirar na loja").check();
    await page.getByLabel("Seu nome").fill(`Cliente Pix ${t.nome}`);
    await page.getByLabel("Telefone com DDD").fill("(32) 99999-0002");
    await expect(page.getByText("Usamos seu nome e telefone só para este pedido")).toBeVisible();
    await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
    const pagar = page.getByTestId("botao-pagar");
    await expect(pagar).toHaveText("Pagar com Pix");
    await expect(pagar).toHaveAttribute("aria-disabled", "false");
    await expect(page.getByTestId("aviso-pagar")).toContainText("Ambiente de teste");
    await semEstouroDeLargura(page);
    await pagar.click();

    // O acompanhamento: aguardando o pagamento, com o copia e cola. Ver não libera nada.
    await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
    await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Aguardando o pagamento");
    await expect(page.getByTestId("pix-copia-e-cola")).not.toHaveValue("");
    await expect(page.getByTestId("total-do-pedido")).toHaveText("R$ 6,50");
    const segredo = page.url().split("/").at(-1)!;
    const pedidoId = consultar(`SELECT o.pedido_id FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
      WHERE lp.estado = 'aguardando' ORDER BY o.id DESC LIMIT 1`);
    expect(consultar(`SELECT count(*) FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada'`)).toBe("0");
    await page.reload();
    expect(consultar(`SELECT count(*) FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada'`)).toBe("0");
    await semEstouroDeLargura(page);

    // O banco (simulado) confirma: na homologação, só com o código de teste do cofre. O pedido vai para a cozinha uma vez
    // e a tela muda sozinha.
    await expect(page.getByTestId("simular-pagamento")).toBeDisabled();
    await page.getByTestId("codigo-de-teste").fill("codigo-errado");
    await page.getByTestId("simular-pagamento").click();
    await expect(page.getByText("Código de teste da homologação errado.")).toBeVisible();
    expect(consultar(`SELECT count(*) FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada'`)).toBe("0");
    await page.getByTestId("codigo-de-teste").fill(CODIGO_DO_SIMULADOR);
    await page.getByTestId("simular-pagamento").click();
    await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
    await expect(page.getByText("O seu pedido já foi para a cozinha.")).toBeVisible();
    expect(consultar(`SELECT count(*) FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada'`)).toBe("1");
    expect(consultar(`SELECT count(*) FROM pedido_pagamento WHERE pedido_id = ${pedidoId} AND sessao_id IS NULL`)).toBe("1");
    expect(await page.evaluate(() => localStorage.getItem("emotion-loja-carrinho-v1"))).toBeNull();
    expect(segredo).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await semEstouroDeLargura(page);
  });
}

/** Os dados do convênio pelo caminho de verdade (loja-convenio-dados.ts). */
const dadosDoConvenio = (...args: string[]) =>
  JSON.parse(
    execFileSync("pnpm", ["exec", "tsx", "apps/gestao/testes-tela/loja-convenio-dados.ts", ...args], {
      cwd: join(import.meta.dirname, "..", "..", ".."),
      env: { ...process.env, DATABASE_URL: BANCO },
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .at(-1)!,
  ) as Record<string, unknown>;

test("convênio em que a empresa paga tudo (decisão 0059): o cliente vê a parte da empresa e confirma sem pagar online", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // CPF fictício válido, só deste teste (o do convênio do caixa é outro).
  const cpf = "11144477735";
  dadosDoConvenio("criar", cpf);
  // A conta pela tela: e-mail, código do simulador, nome, telefone e o aceite; e o pedido de vínculo pelo CPF.
  const email = `tela.loja.conv.${Date.now()}@exemplo.com`;
  await page.goto(URL_LOJA + "/entrar");
  await page.getByLabel("E-mail").fill(email);
  await page.getByRole("button", { name: "Receber o código" }).click();
  const codigo = (await page.getByTestId("codigo-de-teste").locator("strong").textContent())!.trim();
  await page.getByLabel("Código").fill(codigo);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.getByRole("textbox", { name: "Nome", exact: true }).fill("Cliente Convênio Tela");
  await page.getByLabel("Telefone com DDD").fill("(32) 98888-4321");
  await page.getByRole("checkbox", { name: /Autorizo a E-MOTION/ }).check();
  await page.getByRole("button", { name: "Criar a conta" }).click();
  const bloco = page.getByTestId("conta-convenio");
  await bloco.getByRole("textbox", { name: "CPF", exact: true }).fill("111.444.777-35");
  await bloco.getByRole("button", { name: "Pedir o vínculo" }).click();
  await expect(bloco.getByTestId("convenio-resposta")).toBeVisible();
  // A gestão aprova com o código que a pessoa informou.
  dadosDoConvenio("aprovar", email);

  await page.goto(URL_LOJA + "/cardapio");
  await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await page.getByTestId("barra-do-carrinho").click();
  await page.getByLabel("Retirar na loja").check();
  // 10% do convênio: R$ 6,50 - 0,65 = 5,85, tudo na fatura da empresa; nada a pagar online.
  await expect(page.getByTestId("resumo-total")).toHaveText("R$ 5,85");
  await expect(page.getByTestId("resumo-fatura")).toHaveText("− R$ 5,85");
  await expect(page.getByTestId("resumo-a-pagar")).toHaveText("R$ 0,00");
  await expect(page.getByTestId("forma-de-pagar")).toHaveCount(0);
  const pagar = page.getByTestId("botao-pagar");
  await expect(pagar).toHaveText("Confirmar o pedido (a empresa paga)");
  await semEstouroDeLargura(page);
  await pagar.click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
  await expect(page.getByText("A empresa do seu convênio paga na fatura do mês")).toBeVisible();
  await expect(page.getByTestId("fatura-do-pedido")).toHaveText("− R$ 5,85");
  await expect(page.getByTestId("pix-copia-e-cola")).toHaveCount(0);
  const pedidoId = consultar(`SELECT o.pedido_id FROM loja_pedido o JOIN cliente_dados d ON d.conta_id = o.conta_id WHERE d.email = '${email}' ORDER BY o.id DESC LIMIT 1`);
  // Foi para a cozinha uma vez, sem cobrança online, com a fatura da empresa do valor inteiro.
  expect(consultar(`SELECT count(*) FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada'`)).toBe("1");
  expect(consultar(`SELECT count(*) FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.pedido_id = ${pedidoId}`)).toBe("0");
  expect(consultar(`SELECT forma || ':' || valor_centavos FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`)).toBe("fatura_empresa:585");
  await semEstouroDeLargura(page);
  // O carrinho que virou o pedido sai (sem pagamento online também); o montado depois fica quando a pessoa volta ao pedido.
  await expect.poll(() => noCarrinho(page)).toBeNull();
  const link = page.url();
  await porNoCarrinho(page, "Refrigerante lata");
  await verPedidoConfirmado(page, link);
  expect(await noCarrinho(page)).toEqual(["Refrigerante lata"]);
});

test("link de outro pedido (segredo errado): nada aparece", async ({ page }) => {
  await page.goto(`${URL_LOJA}/pedido/${"x".repeat(43)}`);
  // A mesma resposta para todo "não achei" (E28, decisão 0068): não revela se o pedido existe.
  await expect(page.getByText("Não encontramos este pedido. Confira o link: ele vale até 24 horas depois da entrega.")).toBeVisible();
  await expect(page.getByTestId("pedido-online")).toHaveCount(0);
});

/** O carrinho guardado no aparelho: os nomes dos itens (nulo: não há carrinho). */
const noCarrinho = (page: Page) =>
  page.evaluate(() => {
    const c = JSON.parse(localStorage.getItem("emotion-loja-carrinho-v1") ?? "null") as { linhas: { nome: string }[] } | null;
    return c ? c.linhas.map((l) => l.nome) : null;
  });
const porNoCarrinho = async (page: Page, nome: string) => {
  await page.goto(URL_LOJA + "/cardapio");
  await produto(page, nome).getByRole("button", { name: `Adicionar ${nome}` }).click();
  await expect.poll(() => noCarrinho(page)).toContain(nome);
};
/** Um telefone por pedido: a loja limita os pedidos abertos de cada cliente, e estes testes deixam alguns sem pagar. */
let telefones = 0;
const telefoneDoTeste = () => `(32) 9${String((Date.now() % 9_000) + 1_000)}-${String((test.info().workerIndex * 100 + ++telefones) % 10_000).padStart(4, "0")}`;
/** Paga (gera o Pix) o que está no carrinho, para retirar na loja, e devolve o link do pedido. */
const gerarPix = async (page: Page) => {
  await page.goto(URL_LOJA + "/cardapio");
  await page.getByTestId("barra-do-carrinho").click();
  await page.getByLabel("Retirar na loja").check();
  const nome = page.getByLabel("Seu nome");
  if (await nome.count()) {
    await nome.fill("Rute Carrinho");
    await page.getByLabel("Telefone com DDD").fill(telefoneDoTeste());
  }
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  await page.getByTestId("botao-pagar").click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Aguardando o pagamento");
  return page.url();
};
/** Abre o pedido confirmado e espera a página terminar o que faz sozinha. */
const verPedidoConfirmado = async (page: Page, link: string) => {
  await page.goto(link);
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
  await page.waitForLoadState("networkidle");
};
const simularPagamento = async (page: Page) => {
  await page.getByTestId("codigo-de-teste").fill(CODIGO_DO_SIMULADOR);
  await page.getByTestId("simular-pagamento").click();
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
};

test("o carrinho pago sai do aparelho mesmo voltando por outra aba, e abrir um pedido antigo não apaga o carrinho novo", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await porNoCarrinho(page, "Refrigerante lata");
  const antigo = await gerarPix(page);
  // Enquanto o Pix não é pago, o carrinho continua no aparelho (se vencer, a pessoa paga de novo).
  expect(await noCarrinho(page)).toEqual(["Refrigerante lata"]);
  // Paga e volta por outra aba: o carrinho pago sai.
  const volta = await page.context().newPage();
  await page.close();
  await volta.setViewportSize({ width: 390, height: 844 });
  await volta.goto(antigo);
  await simularPagamento(volta);
  await expect.poll(() => noCarrinho(volta)).toBeNull();

  // Outro carrinho, com o MESMO item, ainda sem pagar: abrir o pedido antigo (confirmado) não mexe nele.
  await porNoCarrinho(volta, "Refrigerante lata");
  await verPedidoConfirmado(volta, antigo);
  expect(await noCarrinho(volta)).toEqual(["Refrigerante lata"]);

  // O segundo pedido gerado e ainda sem pagar: o antigo também não apaga (se este Pix vencer, o carrinho é que vale).
  const novo = await gerarPix(volta);
  expect(novo).not.toBe(antigo);
  await verPedidoConfirmado(volta, antigo);
  expect(await noCarrinho(volta)).toEqual(["Refrigerante lata"]);

  // Mudou o carrinho depois de gerar o Pix: o pedido pago não leva o que foi montado depois.
  await porNoCarrinho(volta, "Água mineral 500 ml");
  await volta.goto(novo);
  await simularPagamento(volta);
  await volta.waitForLoadState("networkidle");
  expect(await noCarrinho(volta)).toEqual(["Refrigerante lata", "Água mineral 500 ml"]);
});

/** Cria uma conta e deixa logada neste aparelho. */
const entrarComContaNova = async (page: Page) => {
  await page.goto(URL_LOJA + "/entrar");
  await page.getByLabel("E-mail").fill(`tela.carrinho.${Date.now()}@exemplo.com`);
  await page.getByRole("button", { name: "Receber o código" }).click();
  await page.getByLabel("Código").fill((await page.getByTestId("codigo-de-teste").locator("strong").textContent())!.trim());
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.getByRole("textbox", { name: "Nome", exact: true }).fill("Rute Conta Tela");
  await page.getByLabel("Telefone com DDD").fill(`329${String(Date.now() % 100_000_000).padStart(8, "0")}`);
  await page.getByRole("checkbox", { name: /Autorizo a E-MOTION/ }).check();
  await page.getByRole("button", { name: "Criar a conta" }).click();
  await expect(page.getByTestId("conta-dados")).toBeVisible();
};

test("com conta: gera o Pix, volta ao cardápio, aumenta e diminui 1 (os mesmos itens) e paga: o carrinho pago sai", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrarComContaNova(page);
  await porNoCarrinho(page, "Refrigerante lata");
  const link = await gerarPix(page);
  await page.goto(URL_LOJA + "/cardapio");
  await page.getByTestId("barra-do-carrinho").click();
  // Cada mudança vai à revisão do servidor (é ela que esquece "estes itens já foram pagos" para a aba dos sócios).
  const revisado = () => page.waitForResponse((r) => new URL(r.url()).pathname === "/api/loja/revisar");
  for (const botao of ["Aumentar Refrigerante lata", "Diminuir Refrigerante lata"]) {
    const r = revisado();
    await page.getByRole("button", { name: botao }).click();
    await r;
    await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  }
  await page.goto(link);
  await simularPagamento(page);
  await expect.poll(() => noCarrinho(page)).toBeNull();

  // E mudando de verdade (mais 1): o pedido pago não leva.
  await porNoCarrinho(page, "Refrigerante lata");
  const outro = await gerarPix(page);
  await page.goto(URL_LOJA + "/cardapio");
  await page.getByTestId("barra-do-carrinho").click();
  await page.getByRole("button", { name: "Aumentar Refrigerante lata" }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("emotion-loja-carrinho-v1"))).toContain('"quantidade":2');
  await page.goto(outro);
  await simularPagamento(page);
  await page.waitForLoadState("networkidle");
  expect(await noCarrinho(page)).toEqual(["Refrigerante lata"]);
});

/** O banco confirma sem a página do pedido aberta (pelo caminho de verdade, chamado sem a página). */
const pagarPorFora = async (page: Page, link: string) => {
  const r = await page.request.post(`${URL_LOJA}/api/loja/pedido/${link.split("/").at(-1)}/simular`, { data: { codigo: CODIGO_DO_SIMULADOR }, headers: { origin: URL_LOJA } });
  expect(r.ok(), await r.text()).toBe(true);
};
const quantosPedidos = () => Number(consultar("SELECT count(*) FROM loja_pedido"));
/** Abre o pedido da conta por "Seus pedidos" (outro link do mesmo pedido). */
const abrirPorSeusPedidos = async (page: Page) => {
  await page.goto(URL_LOJA + "/meu-pedido");
  await page.getByTestId("pedidos-da-conta").getByRole("button", { name: "Acompanhar" }).click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
};

test("pedido da conta aberto pelo outro link (Seus pedidos): o carrinho pago sai, mesmo se a primeira pergunta falhar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrarComContaNova(page);
  await porNoCarrinho(page, "Refrigerante lata");
  const doPagar = await gerarPix(page);
  await pagarPorFora(page, doPagar);
  await page.clock.install();
  // A primeira pergunta "este pedido é o do meu carrinho?" recebe "muitos toques": o carrinho fica, e a página pergunta de novo.
  let perguntas = 0;
  await page.route("**/api/loja/pedido/*/carrinho", (rota) => (++perguntas === 1 ? rota.fulfill({ status: 429, contentType: "application/json", body: "{}" }) : rota.continue()));
  await abrirPorSeusPedidos(page);
  expect(page.url()).not.toBe(doPagar);
  await expect.poll(() => perguntas).toBe(1);
  expect(await noCarrinho(page)).toEqual(["Refrigerante lata"]);
  await expect
    .poll(async () => {
      await page.clock.fastForward("01:01");
      return noCarrinho(page);
    })
    .toBeNull();
  expect(perguntas).toBe(2);
});

test("a resposta do Pagar se perde e a pessoa paga por Seus pedidos: o carrinho comprado sai; o mudado depois fica e dá para comprar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrarComContaNova(page);
  const pagarSemResposta = async () => {
    await porNoCarrinho(page, "Refrigerante lata");
    await page.getByTestId("barra-do-carrinho").click();
    await page.getByLabel("Retirar na loja").check();
    await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
    let link = "";
    await page.route("**/api/loja/pedir", async (r) => {
      link = ((await (await r.fetch()).json()) as { acompanhar: string }).acompanhar;
      await r.abort("internetdisconnected");
    });
    await page.getByTestId("botao-pagar").click();
    await expect(page.getByTestId("aviso-pagar")).toContainText("Sem conexão");
    await page.unroute("**/api/loja/pedir");
    expect(await noCarrinho(page)).toEqual(["Refrigerante lata"]);
    return link;
  };
  await pagarPorFora(page, await pagarSemResposta());
  await abrirPorSeusPedidos(page);
  await expect.poll(() => noCarrinho(page)).toBeNull();

  // De novo, e agora a pessoa põe mais um item antes de abrir o pedido pago: esse carrinho é outro e fica. A chave dele já virou
  // pedido, então a loja troca sozinha e a compra segue (antes: "já virou um pedido com outros dados", sem saída).
  await pagarPorFora(page, await pagarSemResposta());
  await porNoCarrinho(page, "Água mineral 500 ml");
  await page.goto(URL_LOJA + "/meu-pedido");
  await page.getByTestId("pedidos-da-conta").getByRole("button", { name: "Acompanhar" }).first().click();
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
  await page.waitForLoadState("networkidle");
  expect(await noCarrinho(page)).toEqual(["Refrigerante lata", "Água mineral 500 ml"]);
  const antes = quantosPedidos();
  await gerarPix(page);
  expect(quantosPedidos()).toBe(antes + 1);
});

test("um Pagar recusado e, com outro item, um Pagar sem resposta: o carrinho que virou pedido é o segundo, e sai", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrarComContaNova(page);
  await porNoCarrinho(page, "Refrigerante lata");
  await page.getByTestId("barra-do-carrinho").click();
  await page.getByLabel("Retirar na loja").check();
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  await page.route("**/api/loja/pedir", (r) => r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ erro: "conflito", mensagem: "O preço mudou." }) }));
  await page.getByTestId("botao-pagar").click();
  await expect(page.getByTestId("aviso-pagar")).toContainText("O preço mudou.");
  await page.unroute("**/api/loja/pedir");
  await page.getByRole("button", { name: "Aumentar Refrigerante lata" }).click();
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  let link = "";
  await page.route("**/api/loja/pedir", async (r) => {
    link = ((await (await r.fetch()).json()) as { acompanhar: string }).acompanhar;
    await r.abort("internetdisconnected");
  });
  await page.getByTestId("botao-pagar").click();
  await expect(page.getByTestId("aviso-pagar")).toContainText("Sem conexão");
  await page.unroute("**/api/loja/pedir");
  await pagarPorFora(page, link);
  await abrirPorSeusPedidos(page);
  await expect.poll(() => noCarrinho(page)).toBeNull();
});

test("Pedir de novo, ou esvaziar e montar igual, é outro carrinho: abrir o pedido já pago não o apaga", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await porNoCarrinho(page, "Refrigerante lata");
  const link = await gerarPix(page);
  await pagarPorFora(page, link);
  await page.goto(URL_LOJA + "/meu-pedido");
  await page.getByRole("button", { name: "Pedir de novo" }).first().click();
  await expect(page).toHaveURL(/\/cardapio/);
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  await verPedidoConfirmado(page, link);
  expect(await noCarrinho(page)).toEqual(["Refrigerante lata"]);

  // Este também vira pedido e é pago; antes de reabrir, a pessoa esvazia e monta um igual.
  const outro = await gerarPix(page);
  await pagarPorFora(page, outro);
  await page.goto(URL_LOJA + "/cardapio");
  await page.getByTestId("barra-do-carrinho").click();
  await page.getByRole("button", { name: "Tirar Refrigerante lata" }).first().click();
  await expect.poll(() => noCarrinho(page)).toEqual([]);
  await porNoCarrinho(page, "Refrigerante lata");
  await verPedidoConfirmado(page, outro);
  expect(await noCarrinho(page)).toEqual(["Refrigerante lata"]);
});

test("duas abas do cardápio: o carrinho pago numa sai das duas, a outra não faz um segundo pedido nem fica sem poder comprar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await porNoCarrinho(page, "Refrigerante lata");
  const aba2 = await page.context().newPage();
  await aba2.setViewportSize({ width: 390, height: 844 });
  await aba2.goto(URL_LOJA + "/cardapio");
  await aba2.getByTestId("barra-do-carrinho").click();
  const link = await gerarPix(page);
  // A outra aba já mostra o carrinho como ficou (retirada, nome) e, tocando em Pagar, vai para o MESMO pedido.
  await expect(aba2.getByLabel("Retirar na loja")).toBeChecked();
  const antes = quantosPedidos();
  // Mexe e volta aos mesmos itens na outra aba (regrava o carrinho).
  await aba2.getByRole("button", { name: "Aumentar Refrigerante lata" }).click();
  await aba2.getByRole("button", { name: "Diminuir Refrigerante lata" }).click();
  await pagarPorFora(page, link);
  await page.goto(link);
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
  await expect.poll(() => noCarrinho(page)).toBeNull();
  await expect(aba2.getByRole("button", { name: "Aumentar Refrigerante lata" })).toHaveCount(0);
  expect(quantosPedidos()).toBe(antes);

  // Sem mexer: o Pagar da outra aba devolve o pedido feito aqui.
  await porNoCarrinho(page, "Refrigerante lata");
  await aba2.reload();
  await aba2.getByTestId("barra-do-carrinho").click();
  const segundo = await gerarPix(page);
  await expect(aba2.getByLabel("Retirar na loja")).toBeChecked();
  await expect(aba2.getByText("Tudo certo com o pedido.")).toBeVisible();
  await aba2.getByTestId("botao-pagar").click();
  await expect(aba2).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  expect(quantosPedidos()).toBe(antes + 1);

  // Com um item a mais na outra aba: é outro carrinho (fica quando o pedido é pago) e a compra segue, com chave própria.
  await aba2.goto(URL_LOJA + "/cardapio");
  await produto(aba2, "Água mineral 500 ml").getByRole("button", { name: "Adicionar Água mineral 500 ml" }).click();
  await pagarPorFora(page, segundo);
  await verPedidoConfirmado(page, segundo);
  expect(await noCarrinho(page)).toEqual(["Refrigerante lata", "Água mineral 500 ml"]);
  await gerarPix(aba2);
  expect(quantosPedidos()).toBe(antes + 2);
});

/** O carrinho pronto para pagar (retirada, nome e telefone) em duas abas do cardápio; a primeira gera o Pix. */
const duasAbasComUmPedido = async (page: Page) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await porNoCarrinho(page, "Refrigerante lata");
  await page.getByTestId("barra-do-carrinho").click();
  await page.getByLabel("Retirar na loja").check();
  await page.getByLabel("Seu nome").fill("Rute Duas Abas");
  await page.getByLabel("Telefone com DDD").fill(telefoneDoTeste());
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  const aba2 = await page.context().newPage();
  await aba2.setViewportSize({ width: 390, height: 844 });
  await aba2.goto(URL_LOJA + "/cardapio");
  await aba2.getByTestId("barra-do-carrinho").click();
  await expect(aba2.getByText("Tudo certo com o pedido.")).toBeVisible();
  await page.getByTestId("botao-pagar").click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Aguardando o pagamento");
  return { aba2, link: page.url(), pedidos: quantosPedidos() };
};

test("duas abas: aumentar, diminuir e tocar em Pagar na outra devolve o MESMO pedido, em aberto ou já pago", async ({ page }) => {
  for (const pago of [false, true]) {
    const { aba2, link, pedidos } = await duasAbasComUmPedido(page);
    for (const botao of ["Aumentar Refrigerante lata", "Diminuir Refrigerante lata"]) {
      const r = aba2.waitForResponse((x) => new URL(x.url()).pathname === "/api/loja/revisar");
      await aba2.getByRole("button", { name: botao }).click();
      await r;
      await expect(aba2.getByText("Tudo certo com o pedido.")).toBeVisible();
    }
    if (pago) await pagarPorFora(page, link);
    await aba2.getByTestId("botao-pagar").click();
    await expect(aba2).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
    await expect(aba2.getByTestId("situacao-do-pedido")).toHaveText(pago ? "Pedido confirmado" : "Aguardando o pagamento");
    expect(quantosPedidos()).toBe(pedidos);
    await aba2.close();
    if (!pago) await pagarPorFora(page, link);
    await verPedidoConfirmado(page, link);
    await expect.poll(() => noCarrinho(page)).toBeNull();
  }
});

test("duas abas depois de um pedido pago: a outra põe mais um item, esta paga, e o Pagar da outra devolve esse MESMO pedido", async ({ page }) => {
  const { aba2, link } = await duasAbasComUmPedido(page);
  await pagarPorFora(page, link);
  await page.goto(URL_LOJA + "/cardapio");
  await page.getByTestId("barra-do-carrinho").click();
  // A outra aba, que ainda tem a chave do primeiro pedido, aumenta; esta acompanha e paga o carrinho maior.
  const revisado = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/loja/revisar" && (r.request().postData() ?? "").includes('"quantidade":2'));
  await aba2.getByRole("button", { name: "Aumentar Refrigerante lata" }).click();
  await revisado;
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  await page.getByTestId("botao-pagar").click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Aguardando o pagamento");
  const pedidos = quantosPedidos();
  await expect(aba2.getByText("Tudo certo com o pedido.")).toBeVisible();
  await aba2.getByTestId("botao-pagar").click();
  await expect(aba2).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await expect(aba2.getByTestId("situacao-do-pedido")).toHaveText("Aguardando o pagamento");
  expect(quantosPedidos()).toBe(pedidos);
  // Nenhum pedido fica sem pagar (a loja limita os abertos por endereço).
  await pagarPorFora(page, page.url());
});

test("duas abas: na outra, os mesmos itens com outra forma de pagar são recusados (nenhum segundo pedido)", async ({ page }) => {
  const { aba2, pedidos } = await duasAbasComUmPedido(page);
  await aba2.getByTestId("pagar-com-cartao").check();
  await aba2.getByTestId("codigo-de-teste-cartao").fill(CODIGO_DO_SIMULADOR);
  await aba2.getByTestId("botao-pagar").click();
  await expect(aba2.getByTestId("aviso-pagar")).toContainText("Este carrinho já virou um pedido com outros dados.");
  expect(quantosPedidos()).toBe(pedidos);
});

test("o primeiro Pagar nem chega, o carrinho muda e o segundo fica sem resposta: o carrinho comprado (o segundo) sai", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrarComContaNova(page);
  await porNoCarrinho(page, "Refrigerante lata");
  await page.getByTestId("barra-do-carrinho").click();
  await page.getByLabel("Retirar na loja").check();
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  await page.route("**/api/loja/pedir", (r) => r.abort("internetdisconnected"));
  await page.getByTestId("botao-pagar").click();
  await expect(page.getByTestId("aviso-pagar")).toContainText("Sem conexão");
  await page.unroute("**/api/loja/pedir");
  const revisado = page.waitForResponse((x) => new URL(x.url()).pathname === "/api/loja/revisar");
  await page.getByRole("button", { name: "Aumentar Refrigerante lata" }).click();
  await revisado;
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  let link = "";
  await page.route("**/api/loja/pedir", async (r) => {
    link = ((await (await r.fetch()).json()) as { acompanhar: string }).acompanhar;
    await r.abort("internetdisconnected");
  });
  await page.getByTestId("botao-pagar").click();
  await expect.poll(() => link).not.toBe("");
  await expect(page.getByTestId("aviso-pagar")).toContainText("Sem conexão");
  await page.unroute("**/api/loja/pedir");
  await pagarPorFora(page, link);
  await abrirPorSeusPedidos(page);
  await expect.poll(() => noCarrinho(page)).toBeNull();
});

test("o primeiro Pagar chega sem resposta e o segundo, com outro item, também não responde: o carrinho que não foi comprado fica", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrarComContaNova(page);
  await porNoCarrinho(page, "Refrigerante lata");
  await page.getByTestId("barra-do-carrinho").click();
  await page.getByLabel("Retirar na loja").check();
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  let link = "";
  await page.route("**/api/loja/pedir", async (r) => {
    const x = await r.fetch();
    if (x.ok()) link ||= ((await x.json()) as { acompanhar: string }).acompanhar;
    await r.abort("internetdisconnected");
  });
  for (const mais of [false, true]) {
    if (mais) {
      const revisado = page.waitForResponse((x) => new URL(x.url()).pathname === "/api/loja/revisar");
      await page.getByRole("button", { name: "Aumentar Refrigerante lata" }).click();
      await revisado;
      await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
    }
    const foi = page.waitForEvent("requestfailed", (x) => new URL(x.url()).pathname === "/api/loja/pedir");
    await page.getByTestId("botao-pagar").click();
    await foi;
  }
  await page.unroute("**/api/loja/pedir");
  await pagarPorFora(page, link);
  await abrirPorSeusPedidos(page);
  await page.waitForLoadState("networkidle");
  expect(await noCarrinho(page)).toEqual(["Refrigerante lata"]);
});

test("a lista dos carrinhos que viraram pedido não guarda dado pessoal nem a chave, e sai com a conta", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrarComContaNova(page);
  await porNoCarrinho(page, "Refrigerante lata");
  let chave = "";
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/loja/pedir") chave = (r.postDataJSON() as { chave: string }).chave;
  });
  await gerarPix(page);
  const lista = () => page.evaluate(() => localStorage.getItem("emotion-loja-carrinhos-gerados-v1"));
  const texto = (await lista())!;
  expect(JSON.parse(texto)).toHaveLength(1);
  expect(chave).not.toBe("");
  for (const proibido of [chave, "Rute", "Refrigerante"]) expect(texto, proibido).not.toContain(proibido);
  await page.goto(URL_LOJA + "/entrar");
  await page.getByRole("button", { name: "Sair deste aparelho" }).click();
  await expect(page.getByText("Você saiu da conta neste aparelho.")).toBeVisible();
  expect(await lista()).toBeNull();
});
