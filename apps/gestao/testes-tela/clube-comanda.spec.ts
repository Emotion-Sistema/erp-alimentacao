import { expect, test } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, fecharPedidosAbertos, operadorDoCaixa, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * O Clube E-MOTION na comanda (decisão 0072, parte 5b; decisão do responsável de 25/12/2026: o pedido com o atendente serve
 * só para o alerta de alergia e a cortesia). Um membro fictício (montado no banco de teste de tela, com os gatilhos desligados
 * só na montagem) com alergia a glúten e 200 pontos, um prêmio no café e um código do Clube conhecido. O atendente lança um
 * café, digita o código, vê o primeiro nome, o alerta e o aviso de que pontos e troca são pelo app (sem "Trocar"), marca o café
 * "para outra pessoa", lança um pão de queijo e envia; o gerente vê na Produção o alerta só no item do titular (no computador
 * e no celular). O caixa vê o bloco do Clube na conta (o nome, o alerta e o aviso) e, paga a conta, nenhum ponto entra. Só
 * dados fictícios.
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
    // Com o atendente: sem troca de pontos (só pelo app), e a comanda diz isso para o atendente contar ao membro.
    await expect(clube.getByTestId("clube-com-o-atendente")).toHaveText(/^Pedido com o atendente: o código do Clube vale para o alerta de alergia e a cortesia de aniversário\. Pontos, troca de pontos por prêmios e desconto do Clube são só nos pedidos pelo app da Emotion/);
    await expect(clube.getByText("Trocar pontos por prêmio")).toHaveCount(0);
    // O item do titular (com o alerta na cozinha).
    await page.getByRole("button", { name: /^Lançar Pão de queijo,/ }).click();
    await expect(page.getByLabel("Quantidade de Pão de queijo")).toHaveText("1");
    expect(consultar(`SELECT clube_pontos_saldo(${conta})`)).toBe("200");
    await semEstouroDeLargura(page);
    await page.getByTestId("enviar-cozinha").click();
    await expect(page.getByRole("status")).toContainText("Enviado para a cozinha");

    // Na Produção (gerente): o alerta só no item do titular (o pão de queijo), não no "para outra pessoa".
    await page.context().clearCookies();
    await entrar(page, "gerente");
    await page.goto("/producao");
    const pedido = consultar(`SELECT pedido_id FROM pedido_clube WHERE conta_id = ${conta}`);
    const cartao = page.locator("article", { hasText: `Mesa` }).filter({ hasText: "ALERGIA" });
    await expect(page.getByText("ALERGIA: glúten")).toHaveCount(1);
    await expect(cartao).toContainText("Pão de queijo");
    expect(consultar(`SELECT count(*) FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedido}`)).toBe("1");
  });
}

test("o caixa vê o bloco do Clube na conta (nome, alerta e o aviso, sem troca nem cortesia) e, paga a conta, nenhum ponto entra", async ({ page, browser }) => {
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
    const r = await caixa.request.post("/api/caixa/abrir", { data: { operador: await operadorDoCaixa(caixa.request), terminalId: sit.terminais.find((t: { ocupadoPor: string | null }) => !t.ocupadoPor).id, fundo: {}, checklist: sit.checklist, justificativa: "Teste de tela", chave: `tela-clube-abrir-${Date.now()}` } });
    expect(r.ok()).toBeTruthy();
  }
  await caixa.goto(`/caixa/receber?pedido=${pedidoId}`);
  const janela = caixa.getByTestId("janela-conta");
  const bloco = janela.getByTestId("clube-na-comanda");
  await expect(bloco.getByTestId("membro-da-comanda")).toHaveText("Joana");
  await expect(bloco.getByTestId("alerta-da-comanda")).toHaveText("ALERGIA: glúten");
  // O caixa identifica e tira, mas não troca pontos nem lança a cortesia (é de quem atende).
  await expect(bloco.getByText("Trocar pontos por prêmio")).toHaveCount(0);
  await expect(bloco.getByTestId("clube-com-o-atendente")).toBeVisible();
  await expect(bloco.getByTestId("lancar-cortesia")).toHaveCount(0);
  await expect(bloco.getByRole("button", { name: "Tirar o Clube desta comanda" })).toBeVisible();
  await expect(caixa.locator("body")).not.toContainText("@exemplo.com");
  await semEstouroDeLargura(caixa);
  await janela.getByRole("button", { name: "Dinheiro" }).click();
  await janela.getByTestId("valor-recebido").fill("100,00");
  await janela.getByTestId("confirmar-receber").click();
  await expect(caixa.getByText(/conta paga/)).toBeVisible();
  // Decisão do responsável (25/12/2026): o pedido com o atendente não dá pontos.
  expect(Number(consultar(`SELECT count(*) FROM clube_ponto_movimento WHERE conta_id = ${conta} AND tipo = 'ganho'`))).toBe(0);
  await caixa.context().close();
});
