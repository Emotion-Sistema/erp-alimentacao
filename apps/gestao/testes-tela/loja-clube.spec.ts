import { readFileSync } from "node:fs";
import { createECDH, randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { ENTRADA_PARA_CONFERIR } from "../../../packages/dominio/src/clube-membro-comum";
import { PREMIOS_SO_NA_LOJA } from "../../../packages/dominio/src/clube-premios-comum";
import { PRESENTE_SO_NA_LOJA } from "../../../packages/dominio/src/clube-presentes-comum";
import { OFERTAS_PARADAS, OFERTAS_PARAR_NAO_DEU } from "../../../packages/dominio/src/clube-campanhas-comum";
import { cpfFicticio } from "../../../packages/dominio/src/matricula-comum";
import { URL_LOJA } from "./playwright.config";
import { abrirLojaParaOTeste, avisoNaTela, consultar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * Clube E-MOTION na conta da loja (decisão 0072, parte 1). No celular claro (390) e no computador escuro (1440): entrar no
 * Clube pela conta (CPF, nascimento, CEP com "Buscar endereço" pelo simulador, alergia com o aceite próprio e o aceite do
 * Clube), o CPF só mascarado, o desconto do app no resumo do pedido, tirar as alergias e sair do Clube (apaga). Menor de 18
 * e CEP que não existe mostram a mensagem do servidor. As regras do Clube deste arquivo são uma versão gravada no começo
 * (5%, ligado, 2 pontos por real valendo 12 meses) e desligada no fim. Os pontos (parte 3): as regras antes de entrar, o
 * saldo do membro e os pontos no resumo do pedido. Só dados fictícios.
 */
test.describe.configure({ mode: "serial" });

const TODO_DIA = JSON.stringify([1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null })));
/** Uma versão das regras; com pontos (parte 3 da 0072), 2 por real valendo 12 meses. */
const versao = (ligado: boolean, pb: number, pontos = false) =>
  sql(`INSERT INTO clube_regras_versao (ligado, desconto_pb, todas_as_categorias, categorias, pontos_por_real, pontos_validade_meses, horarios)
       VALUES (${ligado}, ${pb}, true, '{}', ${pontos ? 2 : 0}, ${pontos ? 12 : "NULL"}, '${TODO_DIA}'::jsonb)`);

test.beforeAll(() => {
  abrirLojaParaOTeste();
  versao(true, 500, true);
});
// Cada teste no seu IP: a loja aceita 10 códigos de entrada por minuto por IP, e sem o cabeçalho todas as telas saem do
// mesmo IP. Com o IP próprio, as contas criadas aqui não gastam o limite das telas seguintes (loja-conta.spec.ts).
let ip = 0;
test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `198.18.72.${(Date.now() + ++ip) % 250}` });
});
test.afterAll(() => {
  versao(false, 1000);
  voltarHorarioDaLoja();
});

const produto = (page: Page, nome: string) => page.locator(".lo-produto", { has: page.getByText(nome, { exact: true }) });

/**
 * O telefone da conta. Os testes que chegam ao "Pagar" (e deixam um pedido esperando o Pix) usam um telefone só deles: o
 * limite de pedidos sem pagar por telefone (2) é do servidor inteiro, e o telefone padrão é o mesmo de loja-pagamento.spec.ts
 * (o convênio de lá recusava "Você já tem pedido esperando o pagamento"; CI do PR 407).
 */
const telefoneSoDoTeste = () => `(32) 9${String(Date.now()).slice(-4)}-${String(Math.floor(Math.random() * 10_000)).padStart(4, "0")}`;

async function criarConta(page: Page, email: string, telefone = "(32) 98888-4321") {
  await page.goto(URL_LOJA + "/entrar");
  await page.getByLabel("E-mail").fill(email);
  await page.getByRole("button", { name: "Receber o código" }).click();
  const codigo = (await page.getByTestId("codigo-de-teste").locator("strong").textContent())!.trim();
  await page.getByLabel("Código").fill(codigo);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.getByRole("textbox", { name: "Nome", exact: true }).fill("Cliente do Clube");
  await page.getByLabel("Telefone com DDD").fill(telefone);
  await page.getByRole("checkbox", { name: /Autorizo a E-MOTION a guardar meu nome/ }).check();
  await page.getByRole("button", { name: "Criar a conta" }).click();
  await expect(page.getByRole("heading", { name: "Olá, Cliente do Clube" })).toBeVisible();
}

for (const t of [
  { nome: "celular", tema: "claro", width: 390, height: 844 },
  { nome: "computador", tema: "escuro", width: 1440, height: 900 },
] as const) {
  test(`Clube no ${t.nome}, ${t.tema}: entra, vê o desconto no pedido, tira as alergias e sai`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: t.tema === "escuro" ? "dark" : "light" });
    await page.setViewportSize({ width: t.width, height: t.height });
    const email = `tela.clube.${t.nome}.${Date.now()}@exemplo.com`;
    await criarConta(page, email);
    const clube = page.getByTestId("conta-clube");
    await expect(clube.getByRole("heading", { name: "Clube E-MOTION" })).toBeVisible();
    await expect(clube.getByTestId("desconto-do-clube")).toHaveText("5% no app");

    // As regras dos pontos antes de entrar, com o que acontece na devolução (H17).
    const regras = clube.getByTestId("regras-dos-pontos-antes");
    await regras.locator("summary").click();
    await expect(regras).toContainText("Você ganha 2 pontos a cada R$ 1,00 pago em produtos");
    await expect(regras).toContainText("Os pontos valem por 12 meses");
    await expect(regras).toContainText("os pontos usados não voltam");
    await expect(regras).toContainText("o seu saldo fica negativo");

    const cpf = cpfFicticio();
    await clube.getByLabel("CPF", { exact: true }).fill(cpf);
    // Menor de 18: a mensagem do servidor, e nada gravado.
    const ontem18 = new Date();
    ontem18.setFullYear(ontem18.getFullYear() - 17);
    await clube.getByLabel("Data de nascimento", { exact: true }).fill(ontem18.toISOString().slice(0, 10));
    // CEP que não existe: a busca avisa e a pessoa pode digitar.
    await clube.getByLabel("CEP", { exact: true }).fill("01001-000");
    await clube.getByRole("button", { name: "Buscar endereço" }).click();
    await expect(clube.getByTestId("aviso-do-cep")).toHaveText("Não achamos este CEP. Confira os números ou digite o endereço.");
    await clube.getByLabel("CEP", { exact: true }).fill("36010-123");
    await clube.getByRole("button", { name: "Buscar endereço" }).click();
    await expect(clube.getByLabel("Rua", { exact: true })).toHaveValue("Rua do Teste");
    await expect(clube.getByLabel("Bairro", { exact: true })).toHaveValue("Bairro 123");
    await expect(clube.getByLabel("Cidade", { exact: true })).toHaveValue("Juiz de Fora");
    await clube.getByLabel("Número", { exact: true }).fill("45");
    // A alergia (dado sensível): com ela marcada, o aceite próprio aparece e o botão espera os dois aceites.
    await expect(clube.getByTestId("aceite-alergias")).toHaveCount(0);
    await clube.getByTestId("alergias").getByLabel("Glúten").check();
    await expect(clube.getByTestId("aceite-alergias")).toBeVisible();
    const entrarNoClube = clube.getByRole("button", { name: "Entrar no Clube" });
    await clube.getByTestId("aceite-clube").check();
    await expect(entrarNoClube).toBeDisabled();
    await clube.getByTestId("aceite-alergias").check();
    await expect(entrarNoClube).toBeEnabled();
    await entrarNoClube.click();
    await expect(avisoNaTela(page)).toHaveText("O Clube é para quem tem 18 anos ou mais. Você pode pedir normalmente, sem o Clube.");
    expect(consultar(`SELECT count(*) FROM clube_membro m JOIN cliente_dados d ON d.conta_id = m.conta_id WHERE d.email = '${email}'`)).toBe("0");

    await clube.getByLabel("Data de nascimento", { exact: true }).fill("1990-05-10");
    await entrarNoClube.click();
    await expect(page.getByText("Pronto: você está no Clube E-MOTION.")).toBeVisible();
    // O CPF só mascarado; o número inteiro nunca na tela.
    await expect(clube.getByTestId("cpf-do-membro")).toHaveText(`***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`);
    await expect(page.locator("body")).not.toContainText(cpf);
    await expect(clube.getByTestId("endereco-do-membro")).toContainText("Rua do Teste, 45");
    await expect(clube.getByTestId("alergias-do-membro")).toHaveText("Glúten");
    // Os pontos do membro: saldo, nenhum movimento ainda, e as regras.
    await expect(clube.getByTestId("saldo-de-pontos")).toHaveText("0 pontos");
    await expect(clube.getByTestId("pontos-do-clube")).toContainText("Nenhum movimento ainda.");
    await semEstouroDeLargura(page);

    // Parte 4 (prêmios): um prêmio no café e pontos de presente para a conta (montados no banco de teste de tela, com os
    // gatilhos desligados só nesta inserção). A conta mostra o prêmio e as regras; o carrinho troca.
    const premio = `Prêmio de tela ${t.nome} ${Date.now()}`;
    sql(`INSERT INTO clube_premio (nome, pontos, produto_id, atualizado_por) SELECT '${premio}', 150, p.id, (SELECT id FROM usuario WHERE login = 'gerente.geral')
         FROM produto p WHERE p.nome = 'Refrigerante lata'`);
    sql(`SET session_replication_role = replica; INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
         SELECT d.conta_id, 'presente', 200, now() + interval '30 days', 'aniversario', '2026', (SELECT id FROM usuario WHERE login = 'sistema.loja_online')
         FROM cliente_dados d WHERE d.email = '${email}'`);
    await page.reload();
    await expect(clube.getByTestId("saldo-de-pontos")).toHaveText("200 pontos");
    await expect(clube.getByTestId("premios-do-clube")).toContainText(premio);
    await expect(clube.getByTestId("premios-do-clube")).toContainText("(dá para trocar no carrinho)");
    await expect(clube.getByTestId("regras-dos-premios")).toContainText("os pontos usados não voltam");
    await expect(clube.getByTestId("extrato-de-pontos")).toContainText("Cortesia de aniversário");
    // Responsável, 24/12/2026: a troca só para consumir ou retirar na loja (dito também na conta).
    await expect(clube.getByTestId("premios-so-na-loja-conta")).toHaveText(PREMIOS_SO_NA_LOJA);
    await semEstouroDeLargura(page);

    // No pedido, o desconto do app (calculado no servidor).
    await page.goto(URL_LOJA + "/cardapio");
    await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
    if (t.width < 1000) await page.getByTestId("barra-do-carrinho").click();
    // Na entrega (o começo do carrinho), a troca não aparece: só o aviso de que os prêmios são para retirar na loja.
    await page.getByLabel("Entrega", { exact: true }).check();
    await expect(page.getByTestId("premios-so-na-loja")).toHaveText(PREMIOS_SO_NA_LOJA);
    await expect(page.getByTestId("trocar-pontos")).toHaveCount(0);
    await page.getByLabel("Retirar na loja").check();
    await expect(page.getByTestId("premios-so-na-loja")).toHaveCount(0);
    await expect(page.getByText("Clube E-MOTION (5% no app)")).toBeVisible();
    await expect(page.getByTestId("resumo-desconto")).toHaveText(/^− R\$\s?\d+,\d{2}$/);
    // Parte 5a (H11, H32): com alergia registrada, o aviso do produto (a ficha do semente está em conferência: sempre avisa) e,
    // em cada linha, "para mim" (o padrão) ou "para outra pessoa", com o atalho "Tudo para mim".
    await expect(page.getByTestId("alergia-da-linha")).toHaveText("Os alergênicos deste produto ainda estão em conferência. Na dúvida, pergunte à loja.");
    const linha = page.getByTestId("linha-do-carrinho").filter({ hasText: "Refrigerante lata" });
    await expect(linha.getByRole("radio", { name: "Para mim" })).toBeChecked();
    await linha.getByRole("radio", { name: "Para outra pessoa" }).check();
    await expect(page.getByTestId("alergia-da-linha")).toHaveCount(0);
    // Revisão do PR 404, item 1: mais um do mesmo produto com a linha "para outra pessoa" vira linha nova "para mim" (o item
    // novo nunca entra sem o alerta).
    if (t.width < 1000) await page.getByRole("button", { name: "Voltar ao cardápio" }).click();
    await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
    if (t.width < 1000) await page.getByTestId("barra-do-carrinho").click();
    const linhas = page.getByTestId("linha-do-carrinho").filter({ hasText: "Refrigerante lata" });
    await expect(linhas).toHaveCount(2);
    await expect(linhas.nth(0).getByRole("radio", { name: "Para outra pessoa" })).toBeChecked();
    await expect(linhas.nth(1).getByRole("radio", { name: "Para mim" })).toBeChecked();
    await linhas.nth(1).getByRole("button", { name: "Tirar Refrigerante lata" }).click();
    await expect(linhas).toHaveCount(1);
    await page.getByTestId("tudo-para-mim").click();
    await expect(linha.getByRole("radio", { name: "Para mim" })).toBeChecked();
    await expect(page.getByTestId("alergia-da-linha")).toBeVisible();
    await semEstouroDeLargura(page);
    // Os pontos que o pedido vai dar, antes de pagar.
    await expect(page.getByTestId("resumo-pontos")).toHaveText(/^Este pedido dá \d+ pontos? do Clube E-MOTION, quando o pagamento for confirmado\.$/);
    // A troca: o prêmio entra no pedido (preço do cardápio) e a linha da troca tira o mesmo valor; o desconto não muda.
    const desconto = await page.getByTestId("resumo-desconto").textContent();
    const trocar = page.getByTestId("trocar-pontos");
    await expect(trocar).toContainText("Seu saldo: 200 pontos.");
    await trocar.locator("li", { hasText: premio }).getByRole("button", { name: "Trocar" }).click();
    await expect(page.getByTestId("resumo-troca")).toHaveText(/^− R\$\s?\d+,\d{2}$/);
    await expect(page.getByTestId("resumo-premio")).toHaveText((await page.getByTestId("resumo-troca").textContent())!.replace(/^− /, ""));
    await expect(page.getByTestId("resumo-pontos-da-troca")).toContainText("A troca tira 150 pontos do seu saldo quando você tocar em Pagar (você tem 200 pontos).");
    await expect(page.getByTestId("resumo-desconto")).toHaveText(desconto!);
    await trocar.locator("li", { hasText: premio }).getByRole("button", { name: /Tirar/ }).click();
    await expect(page.getByTestId("resumo-troca")).toHaveCount(0);
    // Troca de novo e passa o pedido para entrega: o prêmio sai do carrinho, com o aviso claro; de volta à retirada, ele
    // não volta sozinho (a pessoa escolhe de novo).
    await trocar.locator("li", { hasText: premio }).getByRole("button", { name: "Trocar" }).click();
    await expect(page.getByTestId("resumo-troca")).toHaveText(/^− R\$\s?\d+,\d{2}$/);
    await page.getByLabel("Entrega", { exact: true }).check();
    await expect(page.getByTestId("premios-so-na-loja")).toHaveText(`Os prêmios saíram do carrinho. ${PREMIOS_SO_NA_LOJA}`);
    await expect(page.getByTestId("trocar-pontos")).toHaveCount(0);
    await expect(page.getByTestId("resumo-troca")).toHaveCount(0);
    await expect(page.getByTestId("resumo-premio")).toHaveCount(0);
    await semEstouroDeLargura(page);
    await page.getByLabel("Retirar na loja").check();
    await expect(page.getByTestId("trocar-pontos")).toBeVisible();
    // O prêmio saiu mesmo do carrinho (não só da tela): nenhum "Tirar" na lista, e a revisão da retirada vem sem a troca.
    await expect(page.getByTestId("trocar-pontos").getByRole("button", { name: /Tirar/ })).toHaveCount(0);
    await expect(page.getByTestId("resumo-pontos")).toBeVisible();
    await expect(page.getByTestId("resumo-troca")).toHaveCount(0);
    await semEstouroDeLargura(page);

    // Parte 5a (H24): a cópia dos dados, um arquivo com o CPF completo (só para a própria conta), registrada.
    await page.goto(URL_LOJA + "/entrar");
    const baixando = page.waitForEvent("download");
    await page.getByTestId("baixar-copia").click();
    const arquivo = await baixando;
    expect(arquivo.suggestedFilename()).toBe("meus-dados-emotion.json");
    const copia = JSON.parse(readFileSync((await arquivo.path())!, "utf8"));
    expect(copia.clube.cadastro.cpf).toBe(`${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`);
    expect(copia.clube.cadastro.alergias).toEqual({ nomes: ["Glúten"], outra: false });
    await expect(page.getByText("Cópia dos seus dados baixada.")).toBeVisible();
    await expect(page.locator("body")).not.toContainText(cpf);
    expect(consultar(`SELECT count(*) FROM cliente_evento e JOIN cliente_dados d ON d.conta_id = e.conta_id WHERE d.email = '${email}' AND e.tipo = 'copia_baixada'`)).toBe("1");

    // Tirar as alergias: apaga na hora.
    await clube.getByRole("button", { name: "Tirar minhas alergias" }).click();
    await expect(page.getByText("Alergias apagadas.")).toBeVisible();
    await expect(clube.getByTestId("alergias-do-membro")).toHaveText("Nenhuma guardada");
    expect(consultar(`SELECT count(*) FROM clube_membro_alergia a JOIN cliente_dados d ON d.conta_id = a.conta_id WHERE d.email = '${email}'`)).toBe("0");

    // Sair do Clube: pede a confirmação; o cadastro do Clube some, a conta fica.
    const sair = clube.getByRole("button", { name: "Sair do Clube" });
    await expect(sair).toBeDisabled();
    await clube.getByTestId("confirmar-sair-do-clube").check();
    await sair.click();
    await expect(page.getByText("Você saiu do Clube.")).toBeVisible();
    await expect(clube.getByRole("button", { name: "Entrar no Clube" })).toBeVisible();
    expect(consultar(`SELECT count(*) FROM clube_membro_dados c JOIN cliente_dados d ON d.conta_id = c.conta_id WHERE d.email = '${email}'`)).toBe("0");
    await expect(page.getByRole("heading", { name: "Olá, Cliente do Clube" })).toBeVisible();
    await semEstouroDeLargura(page);
  });
}

test("cortesia de aniversário (H73): o botão só na retirada e na semana; pedida, os pontos entram uma vez; nunca na entrega", async ({ page }) => {
  sql(`UPDATE clube_presente SET ligado = true, beneficio = 'pontos', valor = 35 WHERE tipo = 'aniversario'`);
  try {
    const email = `tela.cortesia.${Date.now()}@exemplo.com`;
    await criarConta(page, email);
    const hoje = consultar(`SELECT to_char(hoje_na_loja(), 'MM-DD')`);
    await pedirParaEntrar(page, cpfFicticio(), `1990-${hoje === "02-29" ? "02-28" : hoje}`, `Casa cortesia ${Date.now()}`);
    await expect(page.getByText("Pronto: você está no Clube E-MOTION.")).toBeVisible();
    // Sem nenhum pedido pago ainda (decisão do responsável de 26/12/2026, migração 0137): a conta não oferece a cortesia.
    await expect(page.getByTestId("cortesia-na-conta")).toHaveCount(0);
    // Um pedido pago (R$ 10,00, sem devolução) e encerrado da conta (a comanda em que ela estava identificada), gravado direto
    // no banco de teste de tela.
    sql(`SET LOCAL session_replication_role = replica;
      WITH c AS (SELECT conta_id FROM cliente_dados WHERE email = '${email}'), u AS (SELECT (SELECT id FROM unidade ORDER BY id LIMIT 1) AS unidade, (SELECT id FROM usuario ORDER BY id LIMIT 1) AS usuario),
        p AS (INSERT INTO pedido (unidade_id, tipo, aberto_por) SELECT unidade, 'balcao', usuario FROM u RETURNING id),
        k AS (INSERT INTO pedido_clube (pedido_id, conta_id, por, origem, ganha_pontos) SELECT p.id, c.conta_id, u.usuario, 'app', false FROM p, c, u RETURNING pedido_id),
        g AS (INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por) SELECT k.pedido_id, 1, 'pix', 1000, 'tela-pago-' || k.pedido_id, u.usuario FROM k, u RETURNING pedido_id)
      INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT g.pedido_id, 'fechado', u.usuario FROM g, u`);
    await page.reload();
    // A conta avisa da cortesia (pedir é no carrinho).
    await expect(page.getByTestId("cortesia-na-conta")).toContainText("Feliz aniversário! Você pode pedir 35 pontos de cortesia até");
    expect(consultar(`SELECT count(*) FROM clube_ponto_movimento m JOIN cliente_dados d ON d.conta_id = m.conta_id WHERE d.email = '${email}'`)).toBe("0");
    await page.goto(URL_LOJA + "/cardapio");
    await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
    await page.getByLabel("Entrega", { exact: true }).check();
    await expect(page.getByTestId("pedir-cortesia")).toHaveCount(0);
    await page.getByLabel("Retirar na loja").check();
    await expect(page.getByTestId("cortesia-de-aniversario")).toContainText("Você pode pedir 35 pontos de cortesia");
    await page.getByTestId("pedir-cortesia").click();
    await expect(page.getByTestId("cortesia-resposta")).toContainText("Pronto: 35 pontos de cortesia de aniversário no seu saldo");
    await expect(page.getByTestId("pedir-cortesia")).toHaveCount(0);
    expect(consultar(`SELECT string_agg(m.pontos || ':' || m.presente, ',') FROM clube_ponto_movimento m JOIN cliente_dados d ON d.conta_id = m.conta_id WHERE d.email = '${email}'`)).toBe("35:aniversario");
    await semEstouroDeLargura(page);
    // Parte 7 (migração 0100): o carrinho do membro fica guardado no servidor para a aba dos sócios (a loja manda a chave do
    // carrinho junto com o "pedir de novo"); só o produto e a quantidade.
    await expect
      .poll(() => consultar(`SELECT string_agg((e ->> 'quantidade'), ',') FROM clube_carrinho k JOIN cliente_dados d ON d.conta_id = k.conta_id, jsonb_array_elements(k.itens) e WHERE d.email = '${email}'`))
      .toBe("1");
    // De novo na conta: sem o aviso (já pedida neste ano), o extrato mostra a cortesia.
    await page.goto(URL_LOJA + "/entrar");
    await expect(page.getByTestId("cortesia-na-conta")).toHaveCount(0);
    await expect(page.getByTestId("extrato-de-pontos")).toContainText("Cortesia de aniversário");
  } finally {
    sql(`UPDATE clube_presente SET ligado = false WHERE tipo = 'aniversario'`);
  }
});

test("presente de desconto em produto (parte 6a): na conta e no carrinho de retirada; usar mostra o desconto; na entrega, só o aviso", async ({ page }) => {
  // 50% em 1 Refrigerante lata (R$ 6,50 -> R$ 3,25), maior que os 5% do Clube; criado como a gestão cria (pelo banco aqui).
  const nomeDoPresente = `Presente tela ${Date.now()}`;
  const id = consultar(`INSERT INTO clube_presente_desconto (nome, alvo, produto_id, percentual_pb, vale_ate, criado_por)
    SELECT '${nomeDoPresente}', 'produto', p.id, 5000, clube_fim_do_dia_na_loja(hoje_na_loja() + 3), (SELECT id FROM usuario WHERE login = 'gerente.geral')
    FROM produto p WHERE p.nome = 'Refrigerante lata' RETURNING id`);
  try {
    await criarConta(page, `tela.presente.${Date.now()}@exemplo.com`);
    await pedirParaEntrar(page, cpfFicticio(), "1990-01-15", `Casa presente ${Date.now()}`);
    await expect(page.getByText("Pronto: você está no Clube E-MOTION.")).toBeVisible();
    await expect(page.getByTestId(`presente-na-conta-${id}`)).toContainText("50% em 1 unidade de Refrigerante lata");
    await page.goto(URL_LOJA + "/cardapio");
    await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
    await page.getByLabel("Entrega", { exact: true }).check();
    await expect(page.getByTestId("usar-presente")).toHaveCount(0);
    await expect(page.getByTestId("presentes-so-na-loja")).toContainText(PRESENTE_SO_NA_LOJA);
    await page.getByLabel("Retirar na loja").check();
    await expect(page.getByTestId("usar-presente")).toContainText(nomeDoPresente);
    await page.getByTestId(`presente-${id}`).getByRole("button", { name: "Usar" }).click();
    await expect(page.getByText(`Presente do Clube: ${nomeDoPresente} (50% em 1 unidade de Refrigerante lata)`)).toBeVisible();
    await expect(page.getByTestId("resumo-desconto")).toHaveText("− R$ 3,25");
    await page.getByTestId(`presente-${id}`).getByRole("button", { name: "Não usar" }).click();
    // Sem o presente, vale o do Clube: 5% de R$ 6,50, para baixo.
    await expect(page.getByTestId("resumo-desconto")).toHaveText("− R$ 0,32");
    await semEstouroDeLargura(page);
    // Usar e passar para a entrega: o presente sai do pedido (só o aviso).
    await page.getByTestId(`presente-${id}`).getByRole("button", { name: "Usar" }).click();
    await expect(page.getByTestId("resumo-desconto")).toHaveText("− R$ 3,25");
    await page.getByLabel("Entrega", { exact: true }).check();
    await expect(page.getByTestId("presentes-so-na-loja")).toBeVisible();
    await expect(page.getByText(`Presente do Clube: ${nomeDoPresente}`)).toHaveCount(0);
  } finally {
    sql(`INSERT INTO clube_presente_desconto_fim (presente_id, por) SELECT ${id}, id FROM usuario WHERE login = 'gerente.geral'`);
  }
});

test("ofertas neste celular (parte 6b): o membro com ofertas liga só no toque; a loja grava o aparelho; parar encerra", async ({ page, context }) => {
  await context.grantPermissions(["notifications"], { origin: URL_LOJA });
  // O servidor de push de verdade não existe aqui: a inscrição do navegador é trocada por uma de mentira (o resto é o Chromium).
  const e = createECDH("prime256v1");
  e.generateKeys();
  const aparelho = { endpoint: `https://fcm.googleapis.com/fcm/send/tela-ofertas-${randomBytes(8).toString("base64url")}`, p256dh: e.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") };
  await context.addInitScript((a) => {
    const w = window as unknown as { __inscrito: boolean; __perguntas: number };
    w.__perguntas = 0;
    const original = Notification.requestPermission.bind(Notification);
    Notification.requestPermission = ((...args: Parameters<typeof Notification.requestPermission>) => {
      w.__perguntas++;
      return original(...args);
    }) as typeof Notification.requestPermission;
    const b64 = (x: string) => Uint8Array.from(atob(x.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (x.length % 4)) % 4)), (c) => c.charCodeAt(0)).buffer;
    const inscricao = (chave: ArrayBuffer | null) => ({
      endpoint: a.endpoint,
      expirationTime: null,
      options: { applicationServerKey: chave, userVisibleOnly: true },
      toJSON: () => ({ endpoint: a.endpoint, expirationTime: null, keys: { p256dh: a.p256dh, auth: a.auth } }),
      unsubscribe: async () => true,
    });
    PushManager.prototype.getSubscription = async function () {
      const k = localStorage.getItem("__chave_ofertas");
      return (k ? inscricao(b64(k)) : null) as unknown as PushSubscription;
    };
    PushManager.prototype.subscribe = async function (o?: PushSubscriptionOptionsInit) {
      const k = o?.applicationServerKey as Uint8Array;
      const texto = btoa(String.fromCharCode(...k)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      localStorage.setItem("__chave_ofertas", texto);
      return inscricao(b64(texto)) as unknown as PushSubscription;
    };
  }, aparelho);
  const email = `tela.ofertas.${Date.now()}@exemplo.com`;
  await criarConta(page, email);
  await page.getByTestId("aceite-ofertas").check();
  await pedirParaEntrar(page, cpfFicticio(), "1990-03-10", `Casa ofertas ${Date.now()}`);
  await expect(page.getByText("Pronto: você está no Clube E-MOTION.")).toBeVisible();
  const cartao = page.getByTestId("ofertas-no-celular");
  await expect(cartao.getByTestId("receber-ofertas-no-celular")).toBeVisible();
  // Abrir a conta nunca pergunta a permissão; só o toque.
  expect(await page.evaluate(() => (window as unknown as { __perguntas: number }).__perguntas)).toBe(0);
  await cartao.getByTestId("receber-ofertas-no-celular").click();
  await expect(cartao.getByTestId("ofertas-ligadas-no-celular")).toBeVisible();
  const ativa = () => consultar(`SELECT count(*) FROM clube_ofertas_inscricao i JOIN cliente_dados d ON d.conta_id = i.conta_id WHERE d.email = '${email}' AND NOT EXISTS (SELECT 1 FROM clube_ofertas_inscricao_fim f WHERE f.inscricao_id = i.id)`);
  expect(ativa()).toBe("1");
  // Recarregar: continua ligado (o servidor confere o aparelho).
  await page.reload();
  await expect(page.getByTestId("ofertas-ligadas-no-celular")).toBeVisible();
  await page.getByTestId("parar-ofertas-no-celular").click();
  await expect(page.getByTestId("receber-ofertas-no-celular")).toBeVisible();
  expect(ativa()).toBe("0");
  await semEstouroDeLargura(page);
});

/** Preenche e manda o formulário do Clube (o CEP pelo simulador, o número e um complemento). */
async function pedirParaEntrar(page: Page, cpf: string, nascimento: string, complemento: string) {
  const clube = page.getByTestId("conta-clube");
  await clube.getByLabel("CPF", { exact: true }).fill(cpf);
  await clube.getByLabel("Data de nascimento", { exact: true }).fill(nascimento);
  await clube.getByLabel("CEP", { exact: true }).fill("36010-123");
  await clube.getByRole("button", { name: "Buscar endereço" }).click();
  await expect(clube.getByLabel("Rua", { exact: true })).toHaveValue("Rua do Teste");
  await clube.getByLabel("Número", { exact: true }).fill("88");
  await clube.getByLabel("Complemento (opcional)", { exact: true }).fill(complemento);
  await clube.getByTestId("aceite-clube").check();
  await clube.getByRole("button", { name: "Entrar no Clube" }).click();
}

/**
 * Liga ou desliga o "Aceitar pagamento online" (uma versão nova da configuração da loja, como a gestão grava): a partir da
 * última versão da unidade da loja ou, sem nenhuma (o banco novo da tela), do padrão.
 */
const pagamentoOnline = (ligado: boolean) =>
  sql(`INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa,
         faixa_minutos, prazo_extra_min, pagamento_online, por)
       SELECT u.id, coalesce(c.aceita_entrega, true), coalesce(c.aceita_retirada, true), coalesce(c.pedido_minimo_centavos, 0), c.frete_gratis_acima_centavos,
         c.limite_por_faixa, coalesce(c.faixa_minutos, 30), coalesce(c.prazo_extra_min, 0), ${ligado},
         coalesce(c.por, (SELECT id FROM usuario WHERE login = 'gerente.geral'))
       FROM site_unidade u
       LEFT JOIN LATERAL (SELECT * FROM loja_online_config x WHERE x.unidade_id = u.id ORDER BY x.id DESC LIMIT 1) c ON true`);

test("carrinho fantasma (revisão do PR 401): depois do Pagar, a mesma lista vai sem a chave (nada para a aba); mudou a lista, vai com a chave", async ({ page }) => {
  pagamentoOnline(true);
  try {
    const email = `tela.fantasma.${Date.now()}@exemplo.com`;
    await criarConta(page, email, telefoneSoDoTeste());
    await pedirParaEntrar(page, cpfFicticio(), "1985-06-07", `Casa fantasma ${Date.now()}`);
    await expect(page.getByText("Pronto: você está no Clube E-MOTION.")).toBeVisible();
    const carrinhos = () => consultar(`SELECT count(*) FROM clube_carrinho k JOIN cliente_dados d ON d.conta_id = k.conta_id WHERE d.email = '${email}'`);
    await page.goto(URL_LOJA + "/cardapio");
    await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
    await page.getByLabel("Retirar na loja").check();
    const pagar = page.getByTestId("botao-pagar");
    await expect(pagar).toHaveAttribute("aria-disabled", "false");
    await expect.poll(carrinhos).toBe("1");
    await pagar.click();
    await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
    // De volta ao cardápio antes de pagar o Pix: o carrinho continua no aparelho (chave nova, os mesmos itens). A loja revisa
    // e o "guardar" vai SEM a chave (só o endereço e o "pedir de novo"; revisão do PR 401, 2ª rodada): nada para a aba.
    const guardados: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/api/loja/conta/guardar")) guardados.push(r.postData() ?? "");
    });
    await page.goto(URL_LOJA + "/cardapio");
    await expect(pagar).toHaveAttribute("aria-disabled", "false");
    await page.waitForTimeout(1500);
    expect(guardados.filter((g) => "chave" in JSON.parse(g))).toEqual([]);
    expect(carrinhos()).toBe("1");
    // Mudou a lista: volta a guardar (um carrinho novo).
    await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
    await expect.poll(() => guardados.filter((g) => "chave" in JSON.parse(g)).length).toBeGreaterThan(0);
    await expect.poll(carrinhos).toBe("2");
  } finally {
    pagamentoOnline(false);
  }
});

test("depois do Pagar, o endereço corrigido (os mesmos itens) fica na conta; o carrinho não vai para a aba dos sócios", async ({ page }) => {
  pagamentoOnline(true);
  try {
    const email = `tela.endereco.${Date.now()}@exemplo.com`;
    await criarConta(page, email, telefoneSoDoTeste());
    await pedirParaEntrar(page, cpfFicticio(), "1986-07-08", `Casa endereço ${Date.now()}`);
    await expect(page.getByText("Pronto: você está no Clube E-MOTION.")).toBeVisible();
    const numeroNaConta = () => consultar(`SELECT endereco ->> 'numero' FROM cliente_dados WHERE email = '${email}'`);
    const carrinhos = () => consultar(`SELECT count(*) FROM clube_carrinho k JOIN cliente_dados d ON d.conta_id = k.conta_id WHERE d.email = '${email}'`);
    await page.goto(URL_LOJA + "/cardapio");
    await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
    await page.getByLabel("Bairro").selectOption({ label: "Centro (exemplo) (R$ 5,00)" });
    await page.getByLabel("Rua", { exact: true }).fill("Rua do Endereço Corrigido");
    await page.getByLabel("Número (ou S/N)").fill("100");
    const pagar = page.getByTestId("botao-pagar");
    await expect(pagar).toHaveAttribute("aria-disabled", "false");
    await expect.poll(numeroNaConta).toBe("100");
    await expect.poll(carrinhos).toBe("1");
    await pagar.click();
    await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
    // O Pix venceu (ou o cartão foi recusado): a pessoa volta, corrige só o número e vai pagar de novo, com os mesmos itens.
    const guardados: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/api/loja/conta/guardar")) guardados.push(r.postData() ?? "");
    });
    await page.goto(URL_LOJA + "/cardapio");
    await expect(page.getByLabel("Número (ou S/N)")).toHaveValue("100");
    await page.getByLabel("Número (ou S/N)").fill("200");
    await expect(pagar).toHaveAttribute("aria-disabled", "false");
    await expect.poll(numeroNaConta).toBe("200");
    expect(guardados.length).toBeGreaterThan(0);
    expect(guardados.filter((g) => "chave" in JSON.parse(g))).toEqual([]);
    expect(carrinhos()).toBe("1");
  } finally {
    pagamentoOnline(false);
  }
});

test("entrada que bate com outra conta do Clube (H44): só a mensagem do gerente, sem o formulário e sem o motivo", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const agora = Date.now();
  const nascimento = `1971-04-${String(1 + (agora % 28)).padStart(2, "0")}`;
  // A primeira conta entra no Clube.
  await criarConta(page, `tela.clube.primeira.${agora}@exemplo.com`);
  const cpfDaPrimeira = cpfFicticio();
  await pedirParaEntrar(page, cpfDaPrimeira, nascimento, `Casa ${agora}`);
  await expect(page.getByText("Pronto: você está no Clube E-MOTION.")).toBeVisible();
  await page.getByRole("button", { name: "Sair deste aparelho" }).click();
  await expect(page.getByText("Você saiu da conta neste aparelho.")).toBeVisible();

  // Outra conta, com o mesmo telefone (o de criarConta) e o mesmo nascimento, outro CPF e outro complemento.
  const email = `tela.clube.segunda.${agora}@exemplo.com`;
  await criarConta(page, email);
  await pedirParaEntrar(page, cpfFicticio(), nascimento, `Fundos ${agora}`);
  await expect(avisoNaTela(page)).toHaveText(ENTRADA_PARA_CONFERIR);
  const clube = page.getByTestId("conta-clube");
  await expect(clube.getByTestId("clube-em-conferencia")).toHaveText(ENTRADA_PARA_CONFERIR);
  await expect(clube.getByRole("button", { name: "Entrar no Clube" })).toHaveCount(0);
  // A tela não diz o que bateu nem nada da outra pessoa.
  for (const dado of [cpfDaPrimeira, `Casa ${agora}`, "CPF igual", "igual ao de", "bateu"]) await expect(page.locator("body")).not.toContainText(dado);
  await semEstouroDeLargura(page);
  // A conta continua normal (pede sem o Clube) e, depois de recarregar, a espera continua.
  await page.reload();
  await expect(clube.getByTestId("clube-em-conferencia")).toHaveText(ENTRADA_PARA_CONFERIR);
  await expect(page.getByRole("heading", { name: "Olá, Cliente do Clube" })).toBeVisible();
  expect(consultar(`SELECT count(*) FROM clube_entrada_conferencia e JOIN cliente_dados d ON d.conta_id = e.conta_id WHERE d.email = '${email}'`)).toBe("1");
  // Liberada pela gestão (aqui direto pela função do banco, com o gerente da semente): a conta mostra o membro.
  sql(`SELECT clube_entrada_liberar(e.id, (SELECT id FROM usuario WHERE login = 'gerente'), NULL) FROM clube_entrada_conferencia e JOIN cliente_dados d ON d.conta_id = e.conta_id WHERE d.email = '${email}'`);
  await page.reload();
  await expect(clube.getByTestId("membro-do-clube")).toBeVisible();
  await expect(clube.getByTestId("clube-em-conferencia")).toHaveCount(0);
});

test("com o Clube desligado, a conta diz que ainda não começou e não mostra o formulário", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  versao(false, 500);
  try {
    await criarConta(page, `tela.clube.fechado.${Date.now()}@exemplo.com`);
    await expect(page.getByTestId("clube-fechado")).toBeVisible();
    await expect(page.getByRole("button", { name: "Entrar no Clube" })).toHaveCount(0);
  } finally {
    versao(true, 500);
  }
});

test("a página do descadastro (iPhone sem botões na notificação, revisão do PR 412, M2): o botão com o código; o resultado sempre aparece", async ({ page }) => {
  const codigo = "c3".repeat(32);
  const pedidos: unknown[] = [];
  // O código de mentira: o servidor responde igual para qualquer código (nada a desligar); aqui só a tela.
  await page.route("**/api/loja/ofertas/parar", async (rota) => {
    pedidos.push(rota.request().postDataJSON());
    await rota.continue();
  });
  await page.goto(URL_LOJA + `/ofertas/parar#${codigo}`);
  const pagina = page.getByTestId("pagina-do-descadastro");
  await expect(pagina).toContainText("Esta é uma oferta do Clube E-MOTION.");
  await page.getByRole("button", { name: "Não quero mais ofertas" }).click();
  await expect(page.getByTestId("descadastro-pronto")).toHaveText(OFERTAS_PARADAS);
  expect(pedidos).toEqual([{ codigo }]);
  await expect(page.getByRole("button", { name: "Não quero mais ofertas" })).toHaveCount(0);
  await semEstouroDeLargura(page);
  // O servidor recusou (ou sem internet): "não deu", com o caminho da conta.
  await page.unroute("**/api/loja/ofertas/parar");
  await page.route("**/api/loja/ofertas/parar", (rota) => rota.fulfill({ status: 503, body: "{}" }));
  await page.goto(URL_LOJA + "/cardapio");
  await page.goto(URL_LOJA + `/ofertas/parar#${codigo}`);
  await page.getByRole("button", { name: "Não quero mais ofertas" }).click();
  await expect(page.getByTestId("descadastro-nao-deu")).toHaveText(OFERTAS_PARAR_NAO_DEU);
  await expect(pagina.getByRole("link", { name: "Ir para a sua conta" })).toBeVisible();
  // Sem o código no endereço: "não deu", sem o botão.
  await page.goto(URL_LOJA + "/cardapio");
  await page.goto(URL_LOJA + "/ofertas/parar");
  await expect(page.getByTestId("descadastro-nao-deu")).toHaveText(OFERTAS_PARAR_NAO_DEU);
  await expect(page.getByRole("button", { name: "Não quero mais ofertas" })).toHaveCount(0);
});

/**
 * "Mostrar meu código do Clube" com a releitura da conta travada (B2 da 2ª revisão do PR 814): o código não muda a conta, e
 * fica na tela; nunca "Deu certo, mas não conseguimos atualizar a tela" no lugar dele. O relógio é o do Playwright (avança os
 * 15 segundos do tempo limite da leitura na hora; o valor está em apps/loja/app/entrar/chamar.ts).
 */
test("o código do Clube com a releitura travada: o código fica na tela, sem o cartão de atualizar", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.clock.install();
  await criarConta(page, `tela.clube.codigo.${Date.now()}@exemplo.com`, telefoneSoDoTeste());
  const clube = page.getByTestId("conta-clube");
  await clube.getByLabel("CPF", { exact: true }).fill(cpfFicticio());
  await clube.getByLabel("Data de nascimento", { exact: true }).fill("1990-05-10");
  await clube.getByLabel("CEP", { exact: true }).fill("36010-123");
  await clube.getByRole("button", { name: "Buscar endereço" }).click();
  await expect(clube.getByLabel("Rua", { exact: true })).toHaveValue("Rua do Teste");
  await clube.getByLabel("Número", { exact: true }).fill("45");
  await clube.getByTestId("aceite-clube").check();
  await clube.getByRole("button", { name: "Entrar no Clube" }).click();
  await expect(page.getByText("Pronto: você está no Clube E-MOTION.")).toBeVisible();

  // A leitura da conta (só o GET de /api/loja/conta) trava; o código (/api/loja/conta/clube-codigo) responde.
  let leituras = 0;
  let soltar = () => {};
  const travada = new Promise<void>((ok) => (soltar = ok));
  await page.route("**/api/loja/conta", async (r) => {
    leituras++;
    await travada;
    await r.abort().catch(() => {});
  });
  await clube.getByRole("button", { name: "Mostrar meu código do Clube" }).click();
  await expect.poll(() => leituras).toBe(1);
  await page.clock.runFor(16_000);
  await expect(page.getByRole("status").getByText("Carregando…")).toHaveCount(0);
  await expect(clube.getByTestId("codigo-do-clube-numero")).toHaveText(/^\d{3} \d{3}$/);
  await expect(page.getByTestId("conta-desatualizada")).toHaveCount(0);
  await expect(page.getByText("Não precisa fazer de novo")).toHaveCount(0);
  await page.unroute("**/api/loja/conta");
  soltar();
});
