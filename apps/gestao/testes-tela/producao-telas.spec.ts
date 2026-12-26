import { expect, test, type Browser, type Page, type Route } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, fecharPedidosAbertos, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

// Telas da produção (E14; RC-10 critérios 1, 2, 3, 6 e 10; decisão 0035): tela por tipo escolhida em
// Estações, cartão com cor e relógio, Iniciar/Pronto/Desfazer, campainha, comanda do atendente, painel
// da gestão, Elevador com Enviar, relógio certo depois de recarregar e faixa de "sem conexão".

test.describe.configure({ mode: "serial" });
test.setTimeout(180_000); // três navegadores (dois tablets e a gestão) no mesmo teste
test.beforeAll(() => {
  abrirLojaParaOTeste();
  fecharPedidosAbertos();
});
test.afterAll(() => {
  fecharPedidosAbertos();
  voltarHorarioDaLoja();
});

const sufixo = Date.now().toString(36).slice(-4);
const CHAPA = `Chapa ${sufixo}`;
const ELEVADOR = `Elevador ${sufixo}`;
const CAFE = `Cafe ${sufixo}`;

async function digitar(page: Page, codigo: string) {
  const teclado = page.getByRole("dialog");
  for (const d of codigo) await teclado.getByRole("button", { name: d, exact: true }).click();
}

/** Um tablet novo (outro navegador): o gerente cadastra e a pessoa entra com o código. */
async function novoTablet(browser: Browser, nome: string, pessoa: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await entrar(page, "gerente");
  await page.goto("/estacoes");
  await page.getByLabel("Nome da estação").fill(nome);
  await page.getByRole("button", { name: "Cadastrar ESTE aparelho como estação" }).click();
  await page.waitForURL("**/estacao");
  await page.getByRole("region", { name: "Equipe da cozinha" }).getByRole("button", { name: new RegExp(pessoa) }).click();
  await digitar(page, "2580");
  await expect(page.getByRole("list", { name: "Quem está aqui" }).getByRole("button", { name: `${pessoa}, ativa agora` })).toBeVisible();
  return page;
}

async function escolherTela(page: Page, estacao: string, tela: string, tipos: string[] = []) {
  await page.goto("/estacoes");
  const cartao = page.getByTestId(`estacao-${estacao}`);
  await cartao.getByRole("button", { name: "Escolher a tela" }).click();
  await cartao.getByLabel(new RegExp(`^${tela}`)).check();
  for (const t of tipos) await cartao.getByRole("group", { name: "Tipos desta tela" }).getByLabel(new RegExp(`^${t}`)).check();
  await cartao.getByRole("button", { name: "Salvar a tela" }).click();
  await expect(cartao).toContainText(`Tela: ${tela}`);
}

let chapa: Page;
let elevador: Page;
let gerente: Page;
let pedidoId = "";

test("gerente escolhe a tela de cada tablet; a chapa só vê hambúrguer, com campainha, cor e relógio", async ({ browser }) => {
  chapa = await novoTablet(browser, CHAPA, "Teste cozinheira");
  elevador = await novoTablet(browser, ELEVADOR, "Teste auxiliar cozinha");
  gerente = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await entrar(gerente, "gerente");
  await escolherTela(gerente, CHAPA, "Por tipo de produto", ["Hambúrgueres"]);
  await escolherTela(gerente, ELEVADOR, "Elevador");
  await expect(chapa.getByRole("heading", { level: 2, name: "Hambúrgueres" })).toBeVisible({ timeout: 10_000 });
  await expect(elevador.getByRole("heading", { level: 2, name: "Elevador" })).toBeVisible({ timeout: 10_000 });
  // Tablet que acabou de abrir (sem toque) não pode tocar som: aviso fixo com o botão, que some ao tocar.
  await chapa.reload();
  await expect(chapa.getByRole("button", { name: "Ativar som" })).toBeVisible();
  await chapa.getByRole("button", { name: "Ativar som" }).click();
  await expect(chapa.getByRole("button", { name: "Ativar som" })).toHaveCount(0);

  // O atendente manda um X-Salada e um café da mesa 7.
  const atendente = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await entrar(atendente, "atendente");
  await atendente.goto("/atendimento/novo-pedido?mesa=7");
  await atendente.getByRole("button", { name: /^Escolher X-Salada,/ }).click();
  const janela = atendente.getByTestId("janela-escolher");
  await janela.getByRole("checkbox", { name: "Bem passado" }).check();
  await janela.getByRole("button", { name: /^Lançar/ }).click();
  await expect(janela).toBeHidden();
  await atendente.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await atendente.getByTestId("enviar-cozinha").click();
  await expect(atendente.getByRole("status")).toContainText("Enviado para a cozinha");
  pedidoId = consultar(`SELECT id FROM pedido WHERE mesa = 'm7' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = pedido.id)`);

  // Chega sozinho à chapa (sem recarregar), só o hambúrguer, e toca a campainha.
  const cartao = chapa.getByRole("listitem", { name: "Mesa 7, Hambúrgueres" });
  await expect(cartao).toBeVisible({ timeout: 10_000 });
  await expect(cartao).toContainText("X-Salada");
  await expect(cartao).not.toContainText("Café expresso");
  await expect(cartao).toContainText("Novo");
  await expect.poll(() => chapa.evaluate(() => window.__sons ?? [])).toContain("campainha");
  await expect(atendente.getByTestId("situacao-na-producao").first()).toHaveText("Enviado à cozinha");

  // Iniciar: verde, relógio do prazo (12 min do X-Salada).
  await cartao.getByRole("button", { name: "Iniciar" }).click();
  await expect(cartao.locator(".producao-item--verde")).toBeVisible();
  await expect(cartao.locator(".producao-item__situacao")).toContainText(/Em preparo\s*faltam 1[12]:\d\d/);
  await semEstouroDeLargura(chapa);
  await chapa.setViewportSize({ width: 800, height: 1280 });
  await semEstouroDeLargura(chapa);
  await chapa.setViewportSize({ width: 1280, height: 800 });

  // O atendente vê em que pé está.
  await atendente.reload();
  await expect(atendente.getByTestId("item-enviado").filter({ hasText: "X-Salada" }).getByTestId("situacao-na-producao")).toHaveText("Em preparo");
  await atendente.context().close();
});

test("tablet que desliga e volta: o relógio continua de onde estava e a cor acompanha o tempo", async () => {
  // O preparo começou há 9 dos 12 minutos (gravado direto, como se o tablet tivesse ficado desligado).
  sql(`INSERT INTO producao_item_evento (ticket_item_id, situacao, prazo_s, por, estacao_id, em)
       SELECT i.id, 'preparo', 720, (SELECT id FROM usuario WHERE login = 'cozinheira'), (SELECT id FROM estacao WHERE nome = '${CHAPA}'), now() - interval '9 minutes'
       FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id JOIN pedido_rodada r ON r.id = t.rodada_id
       WHERE r.pedido_id = ${pedidoId} AND i.descricao LIKE 'X-Salada%'`);
  await chapa.reload();
  const cartao = chapa.getByRole("listitem", { name: "Mesa 7, Hambúrgueres" });
  await expect(cartao).toContainText(/faltam (2:[45]\d|3:00)/);
  await expect(cartao.locator(".producao-item--amarelo")).toBeVisible();
});

test("Pronto, Desfazer em até 30 s e a gestão vê o pedido andar", async () => {
  const cartao = chapa.getByRole("listitem", { name: "Mesa 7, Hambúrgueres" });
  await cartao.getByRole("button", { name: "Pronto" }).click();
  await expect(cartao.locator(".producao-item--pronto")).toBeVisible();
  await cartao.getByRole("button", { name: "Desfazer" }).click();
  await expect(cartao).toContainText("Em preparo");
  await cartao.getByRole("button", { name: "Pronto" }).click();
  await expect(cartao).toContainText("Pronto");

  await gerente.goto("/producao");
  await expect(gerente.getByTestId("coluna-pronto").getByRole("article", { name: "Mesa 7, Hambúrgueres" })).toBeVisible();
  await expect(gerente.getByTestId("coluna-fila").getByRole("article", { name: "Mesa 7, Cafeteria" })).toBeVisible();
  // Quem fez cada toque, de qual tablet: tudo gravado (nada apagado).
  expect(
    consultar(`SELECT string_agg(e.situacao, ',' ORDER BY e.id) FROM producao_item_evento e JOIN producao_ticket_item i ON i.id = e.ticket_item_id
      JOIN producao_ticket t ON t.id = i.ticket_id JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}`),
  ).toBe("preparo,preparo,pronto,desfeito,pronto");
});

test("Elevador: o pedido completo da cozinha aparece para enviar; Enviar tira da tela", async () => {
  const pedido = elevador.getByRole("listitem", { name: "Mesa 7" });
  await expect(pedido).toContainText("Completo: pode enviar", { timeout: 10_000 });
  await expect(pedido).not.toContainText("Café expresso"); // a cafeteria não desce pelo elevador
  await pedido.getByRole("button", { name: "Enviar" }).click();
  await expect(pedido).toHaveCount(0);
  await expect(elevador.getByText("Nenhum pedido da cozinha agora.")).toBeVisible();
});

test("alerta de alergia (Clube, parte 5a da 0072): a chapa, o Elevador e o painel da gestão mostram \"ALERGIA: glúten\" no item do titular", async ({ browser }) => {
  // Um membro fictício com glúten (montado no banco de teste de tela, com os gatilhos desligados só na montagem) e um pedido
  // ligado à conta dele (como um pedido da loja online, que é onde a 5a liga o alerta).
  const marca = `${Date.now()}`;
  sql(`SET session_replication_role = replica;
    WITH c AS (INSERT INTO cliente_conta DEFAULT VALUES RETURNING id)
    INSERT INTO cliente_dados (conta_id, nome, email, telefone) SELECT id, 'Alergia Tela ${marca}', 'tela.alergia.${marca}@exemplo.com', '3298${marca.slice(-7)}' FROM c;`);
  const conta = consultar(`SELECT conta_id FROM cliente_dados WHERE nome = 'Alergia Tela ${marca}'`);
  sql(`SET session_replication_role = replica;
    INSERT INTO clube_membro (conta_id) VALUES (${conta});
    INSERT INTO clube_membro_dados (conta_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco, ofertas)
      VALUES (${conta}, md5(random()::text) || md5(random()::text), 'v1.a.b.c', '1990-01-15', '36010010', '{"rua":"Rua T","numero":"1","bairro":"Centro","cidade":"Juiz de Fora","uf":"MG"}', false);
    INSERT INTO clube_membro_alergia (conta_id, alergenicos) VALUES (${conta}, ARRAY['gluten']);`);
  const atendente = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await entrar(atendente, "atendente");
  await atendente.goto("/atendimento/novo-pedido?mesa=9");
  await atendente.getByRole("button", { name: /^Escolher X-Salada,/ }).click();
  const janela = atendente.getByTestId("janela-escolher");
  await janela.getByRole("checkbox", { name: "Bem passado" }).check();
  await janela.getByRole("button", { name: /^Lançar/ }).click();
  await expect(janela).toBeHidden();
  await atendente.getByTestId("enviar-cozinha").click();
  await expect(atendente.getByRole("status")).toContainText("Enviado para a cozinha");
  await atendente.context().close();
  const pedido = consultar(`SELECT id FROM pedido WHERE mesa = 'm9' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = pedido.id)`);
  sql(`SET session_replication_role = replica;
    INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
      VALUES (${pedido}, 'tela-alergia-${marca}', ${conta}, 'retirada', 2590, 0, 0, 2590);`);
  const cartao = chapa.getByRole("listitem", { name: /^Mesa 9\b.*, Hambúrgueres$/ });
  await expect(cartao).toContainText("ALERGIA: glúten", { timeout: 10_000 });
  await expect(elevador.getByRole("listitem", { name: /^Mesa 9\b/ })).toContainText("ALERGIA: glúten", { timeout: 10_000 });
  await gerente.goto("/producao");
  await expect(gerente.locator("article", { hasText: "Mesa 9" })).toContainText("ALERGIA: glúten");
  // O alerta nunca tem o nome da pessoa.
  await expect(cartao).not.toContainText("Alergia Tela");
  sql(`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedido}, 'fechado', (SELECT id FROM usuario WHERE login = 'gerente'))`);
});

test("tela da cafeteria: atendente e supervisor entram com o código e operam; na chapa nem aparecem; trocar a tela os tira (decisão 0064)", async ({ browser }) => {
  // O atendente e o supervisor da semente ganham o código de teste só aqui (na casa, cada um define o seu em Minha conta).
  sql(`UPDATE usuario SET codigo_hash = (SELECT codigo_hash FROM usuario WHERE login = 'cozinheira') WHERE login IN ('atendente', 'supervisor')`);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const cafe = await ctx.newPage();
    await entrar(cafe, "gerente");
    await cafe.goto("/estacoes");
    await cafe.getByLabel("Nome da estação").fill(CAFE);
    await cafe.getByRole("button", { name: "Cadastrar ESTE aparelho como estação" }).click();
    await cafe.waitForURL("**/estacao");
    // Tablet ainda sem tela escolhida: é da cozinha, e o atendente não aparece na equipe.
    await expect(cafe.getByRole("region", { name: "Equipe da cozinha" }).getByRole("button", { name: /Teste cozinheira/ })).toBeVisible();
    await expect(cafe.getByRole("button", { name: /Teste atendente/ })).toHaveCount(0);
    await expect(cafe.getByRole("button", { name: /Teste supervisor/ })).toHaveCount(0);
    await escolherTela(gerente, CAFE, "Por tipo de produto", ["Cafeteria cafeteria$"]);
    await cafe.reload();
    const equipe = cafe.getByRole("region", { name: "Equipe da cafeteria" });
    // Nome exato: a semente também tem o "Teste atendente dois" (sem código), que aparece na mesma equipe.
    await equipe.getByRole("button", { name: /^Teste atendente Toque/ }).click();
    await digitar(cafe, "2580");
    await expect(cafe.getByRole("list", { name: "Quem está aqui" }).getByRole("button", { name: "Teste atendente, ativa agora" })).toBeVisible();
    // O café da mesa 7 (do primeiro teste) chega só a este tablet; o atendente inicia.
    const cartao = cafe.getByRole("listitem", { name: "Mesa 7, Cafeteria" });
    await expect(cartao).toBeVisible({ timeout: 10_000 });
    await expect(cartao).not.toContainText("X-Salada");
    await cartao.getByRole("button", { name: "Iniciar" }).click();
    await expect(cartao).toContainText("Em preparo");
    // O supervisor também atua na cafeteria (responsável, 16/12/2026): entra com o código, vira o ativo e marca pronto.
    await equipe.getByRole("button", { name: /^Teste supervisor Toque/ }).click();
    await digitar(cafe, "2580");
    await expect(cafe.getByRole("list", { name: "Quem está aqui" }).getByRole("button", { name: "Teste supervisor, ativa agora" })).toBeVisible();
    await cartao.getByRole("button", { name: "Pronto" }).click();
    await expect(cartao.locator(".producao-item--pronto")).toBeVisible();
    // Cada toque fica com quem tocou, neste tablet: o atendente iniciou e o supervisor marcou pronto.
    expect(
      consultar(`SELECT string_agg(u.login || ':' || e.situacao, ',' ORDER BY e.id) FROM producao_item_evento e JOIN usuario u ON u.id = e.por
        JOIN estacao s ON s.id = e.estacao_id WHERE s.nome = '${CAFE}'`),
    ).toBe("atendente:preparo,supervisor:pronto");
    await semEstouroDeLargura(cafe);
    // Na chapa (tela da cozinha) a equipe continua só da cozinha: nem atendente nem supervisor.
    await chapa.reload();
    await expect(chapa.getByRole("region", { name: "Equipe da cozinha" }).getByRole("button", { name: /Teste cozinheira/ })).toBeVisible();
    await expect(chapa.getByRole("button", { name: /Teste atendente/ })).toHaveCount(0);
    await expect(chapa.getByRole("button", { name: /Teste supervisor/ })).toHaveCount(0);
    // O gerente troca a tela deste tablet para a da cozinha: atendente e supervisor saem dele na hora (não ficam presos).
    // A tela de cada estação chega 1,5 s depois da lista (como na internet lenta, ou no CI): o "Escolher a tela" só aparece
    // com ela, e abre na tela que o tablet tem (antes abria em "Tudo", e o grupo dos tipos nem aparecia).
    const devagar = async (rota: Route) => {
      if (rota.request().method() === "GET") await new Promise((ok) => setTimeout(ok, 1500));
      await rota.continue();
    };
    await gerente.route("**/api/estacoes/telas", devagar);
    await gerente.goto("/estacoes");
    const doCafe = gerente.getByTestId(`estacao-${CAFE}`);
    await doCafe.getByRole("button", { name: "Escolher a tela" }).click();
    await gerente.unroute("**/api/estacoes/telas", devagar);
    await expect(doCafe.getByLabel(/^Por tipo de produto/)).toBeChecked();
    const tipos = doCafe.getByRole("group", { name: "Tipos desta tela" });
    await tipos.getByLabel(/^Cafeteria cafeteria$/).uncheck();
    await tipos.getByLabel(/^Hambúrgueres/).check();
    await doCafe.getByRole("button", { name: "Salvar a tela" }).click();
    await expect(doCafe).toContainText("Tela: Por tipo de produto");
    await expect.poll(() => consultar(`SELECT count(*) FROM estacao_presenca p JOIN estacao s ON s.id = p.estacao_id WHERE s.nome = '${CAFE}' AND p.saiu_em IS NULL`)).toBe("0");
    await cafe.reload();
    await expect(cafe.getByRole("region", { name: "Equipe da cozinha" })).toBeVisible();
    await expect(cafe.getByRole("button", { name: /Teste atendente/ })).toHaveCount(0);
    await expect(cafe.getByRole("button", { name: /Teste supervisor/ })).toHaveCount(0);
    expect(
      consultar(`SELECT string_agg(u.login || ':' || p.motivo_saida, ',' ORDER BY u.login) FROM estacao_presenca p JOIN usuario u ON u.id = p.usuario_id
        JOIN estacao s ON s.id = p.estacao_id WHERE s.nome = '${CAFE}'`),
    ).toBe("atendente:saiu,supervisor:saiu");
  } finally {
    await ctx.close();
    sql(`UPDATE usuario SET codigo_hash = NULL WHERE login IN ('atendente', 'supervisor')`);
  }
});

test("sem conexão: faixa grande avisando", async () => {
  await chapa.route("**/api/estacao/producao", (r) => r.abort());
  await expect(chapa.getByText("Sem conexão com o servidor")).toBeVisible({ timeout: 15_000 });
  await chapa.unroute("**/api/estacao/producao");
  await expect(chapa.getByText("Sem conexão com o servidor")).toHaveCount(0, { timeout: 10_000 });
  for (const p of [chapa, elevador, gerente]) await p.context().close();
});
