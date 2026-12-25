import { expect, test } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, fecharPedidosAbertos, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * O Clube E-MOTION na comanda (decisão 0072, parte 5b). Um membro fictício (montado no banco de teste de tela, com os gatilhos
 * desligados só na montagem) com alergia a glúten e 200 pontos, um prêmio no café e um código do Clube conhecido. O atendente
 * lança um café, digita o código, vê o primeiro nome e o alerta, marca o café "para outra pessoa", troca pontos pelo prêmio e
 * envia; o gerente vê na Produção o alerta só no item do titular (no computador e no celular). O caixa vê o bloco do Clube
 * na conta (o nome e o alerta, sem troca nem cortesia) e, paga a conta, os pontos entram (revisão do PR 408, BAIXO 12). Só dados fictícios.
 */
test.describe.configure({ mode: "serial" });

const TODO_DIA = JSON.stringify([1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null })));
const versao = (ligado: boolean) =>
  sql(`INSERT INTO clube_regras_versao (ligado, desconto_pb, todas_as_categorias, categorias, pontos_por_real, pontos_validade_meses, horarios)
       VALUES (${ligado}, 500, true, '{}', ${ligado ? 1 : 0}, ${ligado ? 12 : "NULL"}, '${TODO_DIA}'::jsonb)`);
const marca = `${Date.now()}`;

/** Um membro fictício com glúten e pontos; devolve a conta. */
function membro(nome: string): string {
  sql(`SET session_replication_role = replica;
    WITH c AS (INSERT INTO cliente_conta DEFAULT VALUES RETURNING id)
    INSERT INTO cliente_dados (conta_id, nome, email, telefone) SELECT id, '${nome}', 'tela.comanda.${marca}.' || id || '@exemplo.com', '3299${marca.slice(-7)}' FROM c;`);
  const conta = consultar(`SELECT conta_id FROM cliente_dados WHERE nome = '${nome}' ORDER BY conta_id DESC LIMIT 1`);
  sql(`SET session_replication_role = replica;
    INSERT INTO clube_membro (conta_id) VALUES (${conta});
    INSERT INTO clube_membro_dados (conta_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco, ofertas)
      VALUES (${conta}, md5(random()::text) || md5(random()::text), 'v1.a.b.c', '1990-01-15', '36010010', '{"rua":"Rua T","numero":"1","bairro":"Centro","cidade":"Juiz de Fora","uf":"MG"}', false);
    INSERT INTO clube_membro_alergia (conta_id, alergenicos) VALUES (${conta}, ARRAY['gluten']);
    INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
      VALUES (${conta}, 'presente', 200, now() + interval '30 days', 'sentimos_falta', 'membro:${conta}', (SELECT id FROM usuario WHERE login = 'sistema.loja_online'));`);
  return conta;
}
/** Um código do Clube que vale agora (o banco põe os 5 minutos). */
const codigo = (conta: string, numeros: string) =>
  sql(`INSERT INTO clube_codigo_comanda (conta_id, resumo, expira_em) VALUES (${conta}, encode(sha256(convert_to('clube-comanda:${numeros}', 'UTF8')), 'hex'), now())`);

test.beforeAll(() => {
  abrirLojaParaOTeste();
  versao(true);
  sql(`INSERT INTO clube_premio (nome, pontos, produto_id, atualizado_por) SELECT 'Café do Clube ${marca}', 40, p.id, (SELECT id FROM usuario WHERE login = 'gerente.geral')
       FROM produto p WHERE p.nome = 'Café expresso'`);
});
test.beforeEach(() => fecharPedidosAbertos());
test.afterAll(() => {
  fecharPedidosAbertos();
  sql(`UPDATE clube_premio SET ativo = false WHERE nome = 'Café do Clube ${marca}'`);
  versao(false);
  voltarHorarioDaLoja();
});

for (const t of [
  { nome: "computador", width: 1280, height: 800, mesa: 7 },
  { nome: "celular", width: 390, height: 844, mesa: 8 },
] as const) {
  test(`atendente no ${t.nome}: identifica pelo código, vê o alerta, marca para outra pessoa, troca pontos e envia`, async ({ page }) => {
    const conta = membro(`Joana Tela ${t.nome} ${marca}`);
    const numeros = t.nome === "computador" ? "482913" : "771204";
    codigo(conta, numeros);
    await page.setViewportSize({ width: t.width, height: t.height });
    await entrar(page, "atendente");
    await page.goto(`/atendimento/novo-pedido?mesa=${t.mesa}`);
    await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
    await expect(page.getByLabel("Quantidade de Café expresso")).toHaveText("1");
    const clube = page.getByTestId("clube-na-comanda");
    await clube.getByTestId("abrir-clube").click();
    // Código errado: a mensagem, sem dizer nada de ninguém.
    await clube.getByTestId("codigo-do-clube").fill("000000");
    await clube.getByRole("button", { name: "Identificar" }).click();
    await expect(clube).toContainText("Código do Clube inválido ou vencido");
    await clube.getByTestId("codigo-do-clube").fill(`${numeros.slice(0, 3)} ${numeros.slice(3)}`);
    await clube.getByRole("button", { name: "Identificar" }).click();
    await expect(clube.getByTestId("membro-da-comanda")).toHaveText("Joana");
    await expect(clube.getByTestId("alerta-da-comanda")).toHaveText("ALERGIA: glúten");
    await expect(page.locator("body")).not.toContainText("@exemplo.com");
    // O café de antes é para outra pessoa.
    await clube.getByRole("button", { name: "É para outra pessoa" }).click();
    await expect(clube).toContainText("Para outra pessoa (sem o alerta)");
    // A troca: o prêmio entra na comanda e os pontos saem.
    await clube.locator("summary", { hasText: "Trocar pontos por prêmio" }).click();
    await clube.locator("li", { hasText: `Café do Clube ${marca}` }).getByRole("button", { name: "Trocar" }).click();
    await expect(clube).toContainText(`Café do Clube ${marca} na comanda (troca de pontos).`);
    await expect(page.getByLabel("Quantidade de Café expresso")).toHaveCount(2);
    expect(consultar(`SELECT clube_pontos_saldo(${conta})`)).toBe("160");
    await semEstouroDeLargura(page);
    await page.getByTestId("enviar-cozinha").click();
    await expect(page.getByRole("status")).toContainText("Enviado para a cozinha");

    // Na Produção (gerente): o alerta só no item do titular (o prêmio), não no "para outra pessoa".
    await page.context().clearCookies();
    await entrar(page, "gerente");
    await page.goto("/producao");
    const pedido = consultar(`SELECT pedido_id FROM pedido_clube WHERE conta_id = ${conta}`);
    const cartao = page.locator("article", { hasText: `Mesa` }).filter({ hasText: "ALERGIA" });
    await expect(page.getByText("ALERGIA: glúten")).toHaveCount(1);
    await expect(cartao).toContainText("Café expresso");
    expect(consultar(`SELECT count(*) FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedido}`)).toBe("1");
  });
}

test("a 3ª comanda do dia (H109, teto 2): o membro fica na comanda com o alerta, e a tela avisa que ela não ganha pontos", async ({ page }) => {
  const conta = membro(`Lia Tela ${marca}`);
  // Duas comandas de hoje já com pontos (montadas no banco de teste, fechadas, com os gatilhos desligados só aqui).
  sql(`SET session_replication_role = replica;
    WITH p AS (INSERT INTO pedido (unidade_id, tipo, aberto_por) SELECT (SELECT id FROM unidade ORDER BY id LIMIT 1), 'balcao', u.id FROM usuario u, generate_series(1, 2) WHERE u.login = 'atendente' RETURNING id),
         n AS (SELECT id, row_number() OVER (ORDER BY id) AS i FROM p),
         c AS (INSERT INTO clube_codigo_comanda (conta_id, resumo, expira_em) SELECT ${conta}, md5(random()::text) || md5(random()::text), now() FROM generate_series(1, 2) RETURNING id),
         k AS (SELECT id, row_number() OVER (ORDER BY id) AS i FROM c),
         x AS (INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT id, 'cancelado', (SELECT id FROM usuario WHERE login = 'caixa') FROM p)
    INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por, ganha_pontos)
      SELECT n.id, ${conta}, k.id, (SELECT id FROM usuario WHERE login = 'atendente'), true FROM n JOIN k ON k.i = n.i;`);
  codigo(conta, "356812");
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido?mesa=6");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  const clube = page.getByTestId("clube-na-comanda");
  await clube.getByTestId("abrir-clube").click();
  await clube.getByTestId("codigo-do-clube").fill("356812");
  await clube.getByRole("button", { name: "Identificar" }).click();
  await expect(clube.getByTestId("membro-da-comanda")).toHaveText("Lia");
  await expect(clube.getByTestId("comanda-sem-pontos")).toHaveText(/^Esta comanda não ganha pontos: o membro já ganhou pontos em 2 comandas hoje/);
  await expect(clube.getByTestId("alerta-da-comanda")).toHaveText("ALERGIA: glúten");
  expect(consultar(`SELECT string_agg(ganha_pontos::text, ',' ORDER BY id) FROM pedido_clube WHERE conta_id = ${conta}`)).toBe("true,true,false");
  await semEstouroDeLargura(page);
});

test("o caixa vê o bloco do Clube na conta (nome e alerta, sem troca nem cortesia) e, paga a conta, os pontos entram", async ({ page, browser }) => {
  const conta = membro(`Joana Caixa ${marca}`);
  codigo(conta, "305918");
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido?mesa=9");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await expect(page.getByLabel("Quantidade de Café expresso")).toHaveText("1");
  const clube = page.getByTestId("clube-na-comanda");
  await clube.getByTestId("abrir-clube").click();
  await clube.getByTestId("codigo-do-clube").fill("305918");
  await clube.getByRole("button", { name: "Identificar" }).click();
  await expect(clube.getByTestId("membro-da-comanda")).toHaveText("Joana");
  const resposta = page.waitForResponse((r) => r.url().endsWith("/api/pedidos/enviar"));
  await page.getByTestId("enviar-cozinha").click();
  const pedidoId = ((await (await resposta).json()) as { pedidoId: number }).pedidoId;

  const caixa = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await entrar(caixa, "caixa");
  const sit = await (await caixa.request.get("/api/caixa")).json();
  if (!sit.sessao) {
    const r = await caixa.request.post("/api/caixa/abrir", { data: { terminalId: sit.terminais.find((t: { ocupadoPor: string | null }) => !t.ocupadoPor).id, fundo: {}, checklist: sit.checklist, justificativa: "Teste de tela", chave: `tela-clube-abrir-${Date.now()}` } });
    expect(r.ok()).toBeTruthy();
  }
  await caixa.goto(`/caixa/receber?pedido=${pedidoId}`);
  const janela = caixa.getByTestId("janela-conta");
  const bloco = janela.getByTestId("clube-na-comanda");
  await expect(bloco.getByTestId("membro-da-comanda")).toHaveText("Joana");
  await expect(bloco.getByTestId("alerta-da-comanda")).toHaveText("ALERGIA: glúten");
  // O caixa identifica e tira, mas não troca pontos nem lança a cortesia (é de quem atende).
  await expect(bloco.getByText("Trocar pontos por prêmio")).toHaveCount(0);
  await expect(bloco.getByTestId("lancar-cortesia")).toHaveCount(0);
  await expect(bloco.getByRole("button", { name: "Tirar o Clube desta comanda" })).toBeVisible();
  await expect(caixa.locator("body")).not.toContainText("@exemplo.com");
  await semEstouroDeLargura(caixa);
  await janela.getByRole("button", { name: "Dinheiro" }).click();
  await janela.getByTestId("valor-recebido").fill("100,00");
  await janela.getByTestId("confirmar-receber").click();
  await expect(caixa.getByText(/conta paga/)).toBeVisible();
  expect(Number(consultar(`SELECT count(*) FROM clube_ponto_movimento WHERE conta_id = ${conta} AND tipo = 'ganho'`))).toBe(1);
  await caixa.context().close();
});
