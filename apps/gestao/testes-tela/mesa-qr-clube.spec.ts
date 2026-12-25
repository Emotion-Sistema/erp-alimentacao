import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { URL_LOJA } from "./playwright.config";
import { abrirLojaParaOTeste, consultar, entrar, fecharPedidosAbertos, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * O Clube E-MOTION no QR da mesa (decisão 0072, parte 5e; responsável, 25/12/2026: "Plano da mesa ok"). O cliente entra na
 * conta da loja no celular, vira membro fictício (montado no banco de teste de tela, com os gatilhos desligados só na
 * montagem: alergia a glúten e 100 pontos), mira o QR da mesa e fica ligado ao Clube: vê o desconto previsto, marca um item
 * "para outra pessoa", troca pontos por prêmio e pede para confirmar com o atendente. O atendente vê o membro do celular
 * (primeiro nome e alerta), confere e envia; o celular mostra o desconto do Clube em cada item. Sem conta, o celular vê o
 * convite com o caminho de volta para a mesa. Só dados fictícios.
 */
test.describe.configure({ mode: "serial" });

const TODO_DIA = JSON.stringify([1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null })));
const versao = (ligado: boolean) =>
  sql(`INSERT INTO clube_regras_versao (ligado, desconto_pb, todas_as_categorias, categorias, pontos_por_real, pontos_validade_meses, horarios)
       VALUES (${ligado}, ${ligado ? 1000 : 500}, true, '{}', ${ligado ? 1 : 0}, ${ligado ? 12 : "NULL"}, '${TODO_DIA}'::jsonb)`);
const marca = `${Date.now()}`;

/** O QR da mesa com um código conhecido (no banco, só o resumo, como a gestão grava). */
function qrDaMesa(mesa: string): string {
  const codigo = randomBytes(24).toString("base64url");
  sql(`INSERT INTO mesa_qr (unidade_id, mesa, resumo, criado_por)
       VALUES ((SELECT id FROM unidade ORDER BY id LIMIT 1), '${mesa}', sha256(convert_to('${codigo}', 'UTF8')), (SELECT id FROM usuario WHERE login = 'supervisor'))`);
  return `${URL_LOJA}/mesa/${codigo}`;
}

async function criarConta(page: Page, email: string) {
  await page.goto(URL_LOJA + "/entrar");
  await page.getByLabel("E-mail").fill(email);
  await page.getByRole("button", { name: "Receber o código" }).click();
  const codigo = (await page.getByTestId("codigo-de-teste").locator("strong").textContent())!.trim();
  await page.getByLabel("Código").fill(codigo);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.getByRole("textbox", { name: "Nome", exact: true }).fill(`Joana Mesa ${marca}`);
  await page.getByLabel("Telefone com DDD").fill(`(32) 9${marca.slice(-4)}-${marca.slice(-8, -4)}`);
  await page.getByRole("checkbox", { name: /Autorizo a E-MOTION a guardar meu nome/ }).check();
  await page.getByRole("button", { name: "Criar a conta" }).click();
  await expect(page.getByRole("heading", { name: `Olá, Joana Mesa ${marca}` })).toBeVisible();
  return consultar(`SELECT conta_id FROM cliente_dados WHERE email = '${email}'`);
}

/** A conta vira membro fictício do Clube, com alergia a glúten e 100 pontos. */
function virarMembro(conta: string) {
  sql(`SET session_replication_role = replica;
    INSERT INTO clube_membro (conta_id) VALUES (${conta});
    INSERT INTO clube_membro_dados (conta_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco, ofertas)
      VALUES (${conta}, md5(random()::text) || md5(random()::text), 'v1.a.b.c', '1990-01-15', '36010010', '{"rua":"Rua T","numero":"1","bairro":"Centro","cidade":"Juiz de Fora","uf":"MG"}', false);
    INSERT INTO clube_membro_alergia (conta_id, alergenicos) VALUES (${conta}, ARRAY['gluten']);
    INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
      VALUES (${conta}, 'presente', 100, now() + interval '30 days', 'sentimos_falta', 'membro:${conta}', (SELECT id FROM usuario WHERE login = 'sistema.loja_online'));`);
}

test.beforeAll(() => {
  abrirLojaParaOTeste();
  versao(true);
  sql(`INSERT INTO clube_premio (nome, pontos, produto_id, atualizado_por) SELECT 'Pão do Clube ${marca}', 40, p.id, (SELECT id FROM usuario WHERE login = 'gerente.geral')
       FROM produto p WHERE p.nome = 'Pão de queijo'`);
});
test.beforeEach(async ({ context }) => {
  fecharPedidosAbertos();
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `198.18.73.${Number(marca.slice(-2)) % 250}` });
});
test.afterAll(() => {
  fecharPedidosAbertos();
  sql(`UPDATE clube_premio SET ativo = false WHERE nome = 'Pão do Clube ${marca}'`);
  versao(false);
  voltarHorarioDaLoja();
});

test("Clube no QR da mesa: o membro tem o desconto e os pontos nos itens dele; alergia por item; troca; o atendente vê o membro e confere", async ({ page, browser }) => {
  const link = qrDaMesa("m6");
  // O celular do cliente: entra na conta da loja (o código chega pelo simulador) e é do Clube.
  const celular = await browser.newContext({ viewport: { width: 360, height: 740 }, locale: "pt-BR", extraHTTPHeaders: { "x-forwarded-for": "198.18.74.9" } });
  const cliente = await celular.newPage();
  const conta = await criarConta(cliente, `mesa.clube.${marca}@exemplo.com`);
  virarMembro(conta);

  // O atendente abre a mesa lançando um café.
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido?mesa=6");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await expect(page.getByLabel("Quantidade de Café expresso")).toHaveText("1");

  // Com a conta logada, entrar na mesa já liga o celular ao Clube.
  await cliente.goto(link);
  await cliente.getByLabel("Seu nome (opcional)").fill("Joana");
  await cliente.getByRole("button", { name: "Entrar na comanda" }).click();
  const clube = cliente.getByTestId("mq-clube");
  await expect(clube.getByTestId("mq-clube-ligado")).toContainText("olá, Joana!");
  await expect(clube.getByTestId("mq-clube-ligado")).toContainText("10% de desconto");
  await expect(clube.getByTestId("mq-clube-saldo")).toHaveText("100 pontos");
  await expect(clube).toContainText("aviso das suas alergias");
  await expect(cliente.locator("body")).not.toContainText("@exemplo.com");

  await cliente.getByRole("button", { name: "Adicionar Café expresso" }).click();
  await cliente.getByRole("button", { name: "Adicionar Pão de queijo" }).click();
  await expect(cliente.getByTestId("mq-clube-previsto")).toContainText("R$ 1,15");
  // O pão é para outra pessoa: vai sem o aviso de alergia.
  await cliente.getByTestId("mq-na-comanda").filter({ hasText: "1x Pão de queijo" }).getByTestId("mq-para-outra").click();
  await expect(cliente.getByTestId("mq-na-comanda").filter({ hasText: "1x Pão de queijo" })).toContainText("Para outra pessoa");
  // A troca de pontos por prêmio, pelo app, na mesa.
  await clube.locator("summary", { hasText: "Trocar pontos por prêmio" }).click();
  await clube.getByTestId("mq-premio").filter({ hasText: `Pão do Clube ${marca}` }).getByRole("button", { name: "Trocar" }).click();
  await expect(cliente.getByRole("status").filter({ hasText: "(troca de pontos)" })).toBeVisible();
  await expect(clube.getByTestId("mq-clube-saldo")).toHaveText("60 pontos");
  await expect(cliente.getByTestId("mq-na-comanda").filter({ hasText: "Prêmio (pontos)" })).toHaveCount(1);
  await semEstouroDeLargura(cliente);
  await cliente.getByRole("button", { name: "Confirmar com o atendente" }).click();
  await expect(cliente.getByText("Você pediu para confirmar")).toBeVisible();

  // O atendente: o membro do celular (primeiro nome e alerta), sem e-mail nem CPF; na conferência, o alerta em destaque.
  const painel = page.getByTestId("clientes-da-mesa");
  await expect(painel).toContainText("Quer confirmar", { timeout: 15_000 });
  await expect(painel.getByTestId("cliente-do-clube")).toHaveText("Clube E-MOTION: Joana");
  await expect(painel.getByTestId("alerta-do-celular")).toHaveText("ALERGIA: glúten");
  await expect(page.locator("body")).not.toContainText("@exemplo.com");
  await painel.getByRole("button", { name: "Conferir" }).click();
  const conferir = page.getByTestId("janela-conferir");
  await expect(conferir.getByTestId("conferir-alerta")).toContainText("ALERGIA: glúten");
  await expect(conferir).toContainText("Para outra pessoa (sem o alerta na cozinha)");
  await conferir.getByTestId("enviar-do-cliente").click();
  await expect(page.getByRole("status").filter({ hasText: "Enviado para a cozinha" })).toBeVisible();

  // O celular: o desconto do Clube do envio em cada item (o prêmio sem desconto: é dos pontos).
  await expect(cliente.getByTestId("mq-desconto-clube")).toHaveCount(2, { timeout: 15_000 });
  await expect(cliente.getByTestId("mq-desconto-clube").first()).toContainText("R$ 0,60");
  const pedidoId = consultar(`SELECT id FROM pedido WHERE mesa = 'm6' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = pedido.id)`);
  expect(consultar(`SELECT sum(desconto_centavos) FROM clube_mesa_descontos(${pedidoId})`)).toBe("115");
  // Os 3 itens dela (café, pão e o pão do prêmio) são dela, cada um uma vez no pedido da cozinha (RC-01: uma vez, no envio);
  // o café do atendente continua na comanda.
  expect(consultar(`SELECT count(*) FROM pedido_item_clube k JOIN pedido_item i ON i.id = k.pedido_item_id JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId}`)).toBe("3");
  expect(consultar(`SELECT count(*) || '|' || count(DISTINCT ti.pedido_item_id) FROM producao_ticket_item ti JOIN producao_ticket t ON t.id = ti.ticket_id JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}`)).toBe("3|3");
  await expect(page.getByTestId("item-na-comanda")).toHaveCount(1);
  await celular.close();

  // Os sócios: a comanda pelo QR aparece em "Comandas do Clube" (uma linha pelo celular), com o desconto do Clube, a troca e os
  // pontos ainda a definir (a conta não foi paga), e na ficha do membro.
  const ligacao = consultar(`SELECT id FROM mesa_sessao_clube WHERE pedido_id = ${pedidoId}`);
  await page.context().clearCookies();
  await entrar(page, "gerente.geral", true);
  await page.goto("/clube/membros");
  await page.getByRole("tab", { name: "Comandas do Clube" }).click();
  const linha = page.getByTestId(`comanda-do-clube-mesa-${ligacao}`);
  await expect(linha).toContainText(`Joana Mesa ${marca}`);
  await expect(linha).toContainText("Mesa 6");
  await expect(linha).toContainText("Pelo app no celular (QR Code da mesa): Joana");
  await expect(linha).toContainText("Clube E-MOTION (app na mesa): R$ 1,15");
  await expect(linha).toContainText("1 prêmio do Clube (40 pontos)");
  await expect(linha).toContainText("Conta ainda não paga");
  await expect(linha).toContainText("A definir até o pagamento");
  await expect(page.locator("body")).not.toContainText("@exemplo.com");
});

test("Clube no QR da mesa: o presente de desconto em produto (H198): escolhe no celular, entra no envio do atendente, aparece usado", async ({ page, browser }) => {
  const link = qrDaMesa("m6");
  const presente = consultar(`INSERT INTO clube_presente_desconto (nome, alvo, produto_id, percentual_pb, vale_ate, criado_por)
    SELECT 'Pão da casa ${marca}', 'produto', p.id, 5000, now() + interval '5 days', (SELECT id FROM usuario WHERE login = 'gerente.geral')
    FROM produto p WHERE p.nome = 'Pão de queijo' RETURNING id`);
  const preco = Number(consultar(`SELECT preco_centavos FROM produto WHERE nome = 'Pão de queijo'`));
  try {
    const celular = await browser.newContext({ viewport: { width: 360, height: 740 }, locale: "pt-BR", extraHTTPHeaders: { "x-forwarded-for": "198.18.74.19" } });
    const cliente = await celular.newPage();
    const conta = await criarConta(cliente, `mesa.presente.${marca}@exemplo.com`);
    virarMembro(conta);
    await page.setViewportSize({ width: 1280, height: 800 });
    await entrar(page, "atendente");
    await page.goto("/atendimento/novo-pedido?mesa=6");
    await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
    await expect(page.getByLabel("Quantidade de Café expresso")).toHaveText("1");

    await cliente.goto(link);
    await cliente.getByLabel("Seu nome (opcional)").fill("Joana");
    await cliente.getByRole("button", { name: "Entrar na comanda" }).click();
    const clube = cliente.getByTestId("mq-clube");
    await expect(clube.getByTestId("mq-clube-ligado")).toContainText("olá, Joana!");
    await cliente.getByRole("button", { name: "Adicionar Café expresso" }).click();
    await cliente.getByRole("button", { name: "Adicionar Pão de queijo" }).click();
    await clube.getByTestId("mq-presentes").locator("summary", { hasText: "Usar um presente do Clube" }).click();
    await clube.getByTestId(`mq-presente-${presente}`).getByRole("button", { name: "Usar" }).click();
    await expect(clube.getByTestId("mq-presente")).toContainText(`Presente do Clube escolhido: Pão da casa ${marca}`);
    await expect(clube.getByTestId("mq-presente")).toContainText("Previsto:");
    // Escolher não gasta: nada gravado no uso.
    expect(consultar(`SELECT count(*) FROM clube_presente_uso WHERE presente_id = ${presente}`)).toBe("0");
    await semEstouroDeLargura(cliente);
    await cliente.getByRole("button", { name: "Confirmar com o atendente" }).click();

    const painel = page.getByTestId("clientes-da-mesa");
    await expect(painel).toContainText("Quer confirmar", { timeout: 15_000 });
    await painel.getByRole("button", { name: "Conferir" }).click();
    await page.getByTestId("janela-conferir").getByTestId("enviar-do-cliente").click();
    await expect(page.getByRole("status").filter({ hasText: "Enviado para a cozinha" })).toBeVisible();

    // O banco usou o presente no envio (50% do pão, maior que os 10% do Clube nos dois itens dela): vale o maior.
    await expect(clube.getByTestId("mq-presente-usado")).toContainText(`Presente do Clube usado nesta comanda: Pão da casa ${marca}`, { timeout: 15_000 });
    const pedidoId = consultar(`SELECT id FROM pedido WHERE mesa = 'm6' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = pedido.id)`);
    expect(consultar(`SELECT count(*) FROM clube_presente_uso WHERE presente_id = ${presente} AND mesa_link_id IS NOT NULL`)).toBe("1");
    expect(consultar(`SELECT sum(desconto_centavos) FROM clube_mesa_descontos(${pedidoId})`)).toBe(String(Math.floor(preco / 2)));
    await expect(clube.getByTestId("mq-presentes")).toHaveCount(0);
    await celular.close();
  } finally {
    sql(`INSERT INTO clube_presente_desconto_fim (presente_id, por) SELECT ${presente}, id FROM usuario WHERE login = 'gerente.geral' ON CONFLICT DO NOTHING`);
  }
});

test("Clube no QR da mesa sem conta: o celular pede como sempre e vê o convite, com a volta para a mesa", async ({ page, browser }) => {
  const link = qrDaMesa("m6");
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido?mesa=6");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await expect(page.getByLabel("Quantidade de Café expresso")).toHaveText("1");
  const celular = await browser.newContext({ viewport: { width: 360, height: 740 }, locale: "pt-BR", extraHTTPHeaders: { "x-forwarded-for": "198.18.74.10" } });
  const cliente = await celular.newPage();
  await cliente.goto(link);
  await cliente.getByRole("button", { name: "Entrar na comanda" }).click();
  const convite = cliente.getByTestId("mq-clube").getByRole("link", { name: "Entrar na minha conta" });
  await expect(convite).toBeVisible();
  const volta = new URL(link).pathname;
  await expect(convite).toHaveAttribute("href", `/entrar?volta=${encodeURIComponent(volta)}`);
  await convite.click();
  await expect(cliente.getByTestId("voltar-para-a-mesa").getByRole("link", { name: "Voltar para a mesa" })).toHaveAttribute("href", volta);
  await celular.close();
});
