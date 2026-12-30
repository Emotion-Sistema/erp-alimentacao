import { expect, test, type Browser, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";
import { CODIGO_DO_SIMULADOR, URL_LOJA } from "./playwright.config";
import { rodarDados } from "./rodar-dados";

/**
 * Prestação de contas do motoboy (E29 parte 3, decisão 0073; RC-14), pela tela: o sócio vê a regra nascer "a definir" e
 * cadastra o valor (nada vem preenchido); o caixa, no computador, confere e fecha as entregas no fim do turno SEM ver valores
 * (RC-12); o financeiro vê o que a casa deve ("A definir" com o motivo, ou o valor pela regra) e registra a diferença só com
 * justificativa; o caixa não entra no financeiro nem na regra. O pedido vem da loja (Pix de simulação); a cozinha, o atendente e o motoboy agem pelo
 * domínio (loja-acompanhar-dados.ts).
 */
test.describe.configure({ mode: "serial" });

let usados = 0;
const numeroNovo = () => test.info().workerIndex * 64 + ++usados;
const ipNovo = () => `198.51.100.${30 + (numeroNovo() % 100)}`;
const telefoneNovo = () => {
  const d = String(82_000_000 + ((Date.now() / 1000) % 900_000 | 0) + numeroNovo());
  return `(32) 9${d.slice(0, 4)}-${d.slice(4)}`;
};

const ligarPagamento = (ligado: boolean) =>
  sql(`INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa,
         faixa_minutos, prazo_extra_min, pagamento_online, por)
       SELECT * FROM (
         SELECT unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa, faixa_minutos,
           prazo_extra_min, ${ligado}, por FROM loja_online_config ORDER BY id DESC LIMIT 1) atual
       UNION ALL
       SELECT (SELECT id FROM site_unidade LIMIT 1), true, true, 0, NULL, NULL, 30, 0, ${ligado}, (SELECT id FROM usuario WHERE login = 'gerente')
       WHERE NOT EXISTS (SELECT 1 FROM loja_online_config)`);
/** A regra volta a "a definir" (uma versão nova, como o sócio faria; nada se apaga). */
const regraADefinir = () =>
  sql(`INSERT INTO entrega_regra_versao (unidade_id, formato, criada_por)
       SELECT u.id, 'a_definir', (SELECT id FROM usuario WHERE login = 'gerente.geral') FROM unidade u
       WHERE EXISTS (SELECT 1 FROM entrega_regra_versao v WHERE v.unidade_id = u.id)
         AND (SELECT v.formato FROM entrega_regra_versao v WHERE v.unidade_id = u.id ORDER BY v.id DESC LIMIT 1) <> 'a_definir'`);

test.beforeAll(() => {
  abrirLojaParaOTeste();
  ligarPagamento(true);
  regraADefinir();
});
test.afterAll(() => {
  ligarPagamento(false);
  regraADefinir();
  voltarHorarioDaLoja();
});

const dados = (...args: string[]) => rodarDados("loja-acompanhar-dados.ts", args);

/** O cliente pede pela loja e paga com o Pix de simulação; a cozinha termina, o atendente leva ao caixa, o motoboy sai e entrega. */
async function entregaFeita(browser: Browser, nome: string): Promise<number> {
  const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": ipNovo() }, viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto(URL_LOJA + "/cardapio");
  const produto = page.locator(".lo-produto", { has: page.getByText("X-Bacon", { exact: true }) });
  await produto.getByRole("button", { name: "Adicionar X-Bacon" }).click();
  const janela = page.getByRole("dialog", { name: "X-Bacon" });
  await janela.getByLabel("Ao ponto").check();
  await janela.getByRole("button", { name: /^Adicionar/ }).click();
  await expect(janela).toBeHidden();
  await page.getByTestId("barra-do-carrinho").click();
  await page.getByLabel("Bairro").selectOption({ label: "Centro (exemplo) (R$ 5,00)" });
  await page.getByLabel("Rua", { exact: true }).fill("Rua Fictícia da Prestação");
  await page.getByLabel("Número (ou S/N)").fill("77");
  await page.getByLabel("Seu nome").fill(`${nome} Sobrenome`);
  await page.getByLabel("Telefone com DDD").fill(telefoneNovo());
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  await page.getByTestId("botao-pagar").click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await page.getByTestId("codigo-de-teste").fill(CODIGO_DO_SIMULADOR);
  await page.getByTestId("simular-pagamento").click();
  await expect(page.getByTestId("etapa-do-pedido")).toHaveText("Recebido", { timeout: 15_000 });
  const segredo = page.url().split("/").at(-1)!;
  const pedidoId = Number(
    consultar(`SELECT o.pedido_id FROM loja_pedido o JOIN loja_pedido_link l ON l.loja_pedido_id = o.id
      WHERE l.resumo = sha256(convert_to('loja-acompanhar:${segredo}', 'UTF8'))`),
  );
  await ctx.close();
  dados("cozinha", String(pedidoId), "pronto");
  dados("entregar", String(pedidoId));
  dados("sair", String(pedidoId));
  dados("motoboy-entregue", String(pedidoId));
  return pedidoId;
}

async function caixaNoComputador(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "caixa");
  await page.goto("/caixa/motoboys");
  await expect(page.getByRole("heading", { name: "Motoboys", level: 1 })).toBeAttached();
}

/** Abre o fim do turno do motoboy de teste e devolve a gaveta. */
async function abrirFimDoTurno(page: Page) {
  const prestacao = page.getByTestId("prestacao-de-contas");
  await expect(prestacao).toContainText("Teste motoboy", { timeout: 20_000 });
  await prestacao.getByRole("button", { name: "Prestar o fim do turno de Teste motoboy" }).click();
  const gaveta = page.getByTestId("gaveta-prestacao");
  await expect(gaveta.getByTestId("prestacao-entregas")).toBeVisible();
  return gaveta;
}

test("regra a definir: o caixa confere e fecha as entregas sem ver valor; o financeiro vê 'A definir' com o motivo", async ({ page, browser }) => {
  test.setTimeout(150_000);
  await entregaFeita(browser, "Júlia");
  await caixaNoComputador(page);
  const prestacao = page.getByTestId("prestacao-de-contas");
  const gaveta = await abrirFimDoTurno(page);
  await expect(gaveta.getByTestId("prestacao-entregas")).toContainText("Entrega: Júlia");
  await expect(gaveta.getByTestId("prestacao-entregas")).toContainText("Entregue");
  await expect(gaveta.getByTestId("prestacao-resumo")).toContainText("entregue");
  await expect(gaveta.getByTestId("prestacao-dinheiro")).toContainText("Nenhum dinheiro de cliente com o motoboy nestas entregas");
  // Nenhum valor para o caixa (só o "dinheiro com o motoboy", que é a parte 5).
  expect(await gaveta.getByTestId("prestacao-entregas").innerText()).not.toMatch(/R\$/);
  await semEstouroDeLargura(page);
  await gaveta.getByRole("button", { name: "Fechar a prestação" }).click();
  await expect(prestacao.getByRole("status")).toContainText("Prestação de Teste motoboy fechada:");
  await expect(prestacao.getByTestId("prestacoes-fechadas")).toContainText("fechada por Teste caixa");
  expect(await prestacao.getByTestId("prestacoes-fechadas").innerText()).not.toMatch(/R\$/);
  // O financeiro vê "A definir", com o motivo, e nunca R$ 0,00 nessa prestação.
  await page.context().clearCookies();
  await entrar(page, "financeiro");
  await page.goto("/financeiro/motoboys");
  const ultima = page.getByTestId(`prestacao-${consultar("SELECT max(id) FROM entrega_prestacao")}`);
  await expect(ultima).toContainText("A definir");
  await expect(ultima).toContainText(/não foi cadastrada|a definir/);
  await expect(ultima.getByRole("button", { name: /Registrar diferença/ })).toHaveCount(0);
  // "A definir" não vira conta a pagar (E30 PR 8): a tela diz que ainda está sem conta, e o pagamento é pela conta.
  await expect(ultima.getByTestId(/^conta-da-prestacao-/)).toHaveText("Valor a definir: defina o valor da entrega para virar conta");
  await expect(page.getByTestId("a-pagar-aos-motoboys")).toContainText('Pague pela conta em Contas a pagar. As de antes do financeiro e as "a definir" não viram conta sozinhas.');
});

test("o sócio cadastra a regra (nada vem preenchido); o caixa não abre a regra nem o financeiro", async ({ page }) => {
  test.setTimeout(90_000);
  await entrar(page, "gerente.geral", true);
  await page.goto("/configuracoes?secao=motoboys");
  await expect(page.getByTestId("motoboys-regra-vigente")).toContainText("A definir");
  const formato = page.getByTestId("motoboys-regra-formato");
  await formato.selectOption("por_entrega");
  await expect(page.getByTestId("motoboys-regra-por-entrega")).toHaveValue("");
  await expect(page.getByTestId("motoboys-regra-nao-entregue")).toHaveValue("");
  await page.getByTestId("motoboys-regra-por-entrega").fill("7,00");
  const barra = page.getByTestId("barra-nao-salvas");
  await barra.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText(/Diga se a tentativa não entregue também conta/)).toBeVisible();
  await page.getByTestId("motoboys-regra-nao-entregue").selectOption("nao");
  await barra.getByRole("button", { name: "Salvar" }).click();
  await expect(barra).toHaveCount(0);
  await expect(page.getByTestId("motoboys-regra-vigente")).toContainText("R$ 7,00 por entrega (a não entregue não conta)");
  await expect(page.getByTestId("motoboys-regra-historico")).toContainText("R$ 7,00 por entrega");
  await semEstouroDeLargura(page);
  await page.context().clearCookies();
  await entrar(page, "caixa");
  expect((await page.request.get("/api/motoboys/regra")).status()).toBe(403);
  expect((await page.request.get("/api/financeiro/motoboys")).status()).toBe(403);
  expect((await page.request.post("/api/financeiro/motoboys/ajuste", { data: {} })).status()).toBe(403);
  await page.goto("/financeiro/motoboys");
  await expect(page.getByTestId("a-pagar-aos-motoboys")).toHaveCount(0);
});

test("com a regra: o caixa fecha sem valor; o financeiro vê R$ 7,00 e registra a diferença só com justificativa", async ({ page, browser }) => {
  test.setTimeout(150_000);
  await entregaFeita(browser, "Kátia");
  await caixaNoComputador(page);
  const prestacao = page.getByTestId("prestacao-de-contas");
  const gaveta = await abrirFimDoTurno(page);
  await expect(gaveta.getByTestId("prestacao-entregas")).toContainText("Entrega: Kátia");
  expect(await gaveta.getByTestId("prestacao-entregas").innerText()).not.toMatch(/R\$/);
  await gaveta.getByRole("button", { name: "Fechar a prestação" }).click();
  await expect(prestacao.getByRole("status")).toContainText("O valor vai para o financeiro");
  const id = consultar("SELECT max(id) FROM entrega_prestacao");
  expect(consultar(`SELECT string_agg(valor_centavos::text, ',') FROM entrega_prestacao_item WHERE prestacao_id = ${id}`)).toBe("700");

  await page.context().clearCookies();
  await entrar(page, "financeiro");
  await page.goto("/financeiro/motoboys");
  await expect(page.getByRole("heading", { name: "A pagar aos motoboys", level: 1 })).toBeAttached();
  const linha = page.getByTestId(`prestacao-${id}`);
  await expect(linha).toContainText("R$ 7,00");
  await linha.getByRole("button", { name: /Registrar diferença/ }).click();
  const ajuste = page.getByTestId("gaveta-ajuste");
  await ajuste.getByTestId("ajuste-valor").fill("2,00");
  await expect(ajuste.getByTestId("ajuste-depois")).toContainText("R$ 9,00");
  for (const t of ["ajuste-sinal", "ajuste-valor", "ajuste-justificativa"]) await expect(ajuste.getByTestId(t)).toHaveAttribute("aria-describedby", /.+/);
  await ajuste.getByTestId("ajuste-justificativa").fill("123 !!!");
  await ajuste.getByRole("button", { name: "Registrar a diferença" }).click();
  await expect(ajuste.getByText(/A justificativa precisa de ao menos 10 letras/)).toBeVisible();
  await ajuste.getByTestId("ajuste-justificativa").fill("Chuva forte: combinado com o gerente");
  await ajuste.getByRole("button", { name: "Registrar a diferença" }).click();
  await expect(page.getByRole("status")).toContainText("devido agora R$ 9,00");
  await expect(linha).toContainText("R$ 2,00: Chuva forte: combinado com o gerente");
  await expect(linha).toContainText("R$ 9,00");
  expect(consultar(`SELECT diferenca_centavos FROM entrega_prestacao_ajuste WHERE prestacao_id = ${id}`)).toBe("200");
  await semEstouroDeLargura(page);
});

test("o caixa no celular: a prestação cabe na tela", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "caixa");
  await page.goto("/caixa/motoboys");
  await expect(page.getByTestId("prestacao-de-contas")).toBeVisible();
  await semEstouroDeLargura(page);
});

test("a prestação com valor vira conta a pagar: a tela mostra a conta, se já foi paga, e o link abre a conta (E30 PR 8)", async ({ page, browser }) => {
  test.setTimeout(150_000);
  // A regra de R$ 7,00 por entrega (a do teste do sócio acima, ou de novo aqui).
  rodarDados("motoboys-contas-dados.ts", ["regra", "700"]);
  await entregaFeita(browser, "Bruna");
  await caixaNoComputador(page);
  const gaveta = await abrirFimDoTurno(page);
  await gaveta.getByRole("button", { name: "Fechar a prestação" }).click();
  await expect(page.getByTestId("prestacao-de-contas").getByRole("status")).toContainText("Prestação de Teste motoboy fechada:");
  const prestacaoId = consultar("SELECT max(id) FROM entrega_prestacao");
  // Uma volta do worker (de 5 em 5 minutos na loja).
  rodarDados("motoboys-contas-dados.ts");
  const contaId = consultar(`SELECT conta_id FROM fin_conta_pagar_motoboy WHERE prestacao_id = ${prestacaoId}`);
  expect(contaId).not.toBe("");
  await page.context().clearCookies();
  await entrar(page, "financeiro");
  await page.goto("/financeiro/motoboys");
  const celula = page.getByTestId(`conta-da-prestacao-${prestacaoId}`);
  await expect(celula).toContainText(`Conta nº ${contaId}`);
  await expect(celula).toContainText("A pagar");
  // A coluna "Conta a pagar" cabe em 1280 e no celular (o motivo longo quebra em mais de uma linha; L5).
  await semEstouroDeLargura(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByTestId(`conta-da-prestacao-${prestacaoId}`)).toContainText(`Conta nº ${contaId}`);
  await semEstouroDeLargura(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.reload();
  await celula.getByRole("link", { name: `Conta nº ${contaId}` }).click();
  const conta = page.getByTestId("janela-conta-a-pagar");
  await expect(conta.getByTestId("origem-da-conta")).toContainText(`Prestação de contas nº ${prestacaoId} do motoboy Teste motoboy`);
});

