import { expect, test } from "@playwright/test";
import { consultar, entrar, itensDoMenuAgrupado, semEstouroDeLargura, sql } from "./ajudas";

/**
 * Clube: membros, a aba dos sócios (decisão 0072, parte 7; migração 0100), na gestão. O banco de teste de tela recebe,
 * montadas aqui (só dados fictícios): um membro no Clube (Gil), com o cadastro do Clube (CPF de mentira, cifrado de
 * mentira), um endereço de entrega na conta e um carrinho que não virou compra; e um que saiu do Clube (Hugo). O sócio gerente
 * vê a lista (No Clube e Saíram), abre a ficha do Gil (dados, compras, pontos, carrinhos) e a abertura fica na auditoria;
 * nada do CPF nem do nascimento aparece. O gerente (não sócio) e o administrador não veem o item e recebem o bloqueio (e 403
 * na API). No celular, a lista vira cartões e nada estoura a largura.
 * Ajuste 5c (H109 com teto 2, H153): a visão "Comandas do Clube" com duas comandas do Gil montadas aqui (uma paga com o
 * desconto de funcionário e 34 pontos; outra sem pontos, passou do limite do dia; as duas pelo app) e uma do atendente (sem
 * pontos, decisão de 25/12/2026), o filtro por quem digitou, a abertura na auditoria, a ficha (aba Comandas) e o celular.
 */
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

const S = Math.random().toString(36).slice(2, 7);
const TELEFONE_DO_GIL = `329${String(Date.now()).slice(-8)}`;
const CPF_DO_GIL = "52998224725";
const NASCIMENTO_DO_GIL = "1981-04-05";
const resumo = (texto: string) => `encode(sha256(convert_to('${texto}', 'UTF8')), 'hex')`;
let gil = 0;
let hugo = 0;
let produto = "";
let comandaPaga = 0;
let comandaSemPontos = 0;
let comandaDoAtendente = 0;
const FUNCIONARIA = `Rita Tela ${S}`;

function conta(nome: string, email: string, telefone: string, endereco = "NULL"): number {
  const id = Number(consultar("INSERT INTO cliente_conta DEFAULT VALUES RETURNING id"));
  sql(`INSERT INTO cliente_dados (conta_id, nome, email, telefone, endereco) VALUES (${id}, '${nome}', '${email}', '${telefone}', ${endereco})`);
  return id;
}

test.beforeAll(() => {
  const p = consultar("SELECT id || '|' || nome FROM produto ORDER BY id LIMIT 1").split("|");
  produto = p[1]!;
  const bairro = consultar("SELECT bairro_id FROM loja_online_bairro_versao ORDER BY id LIMIT 1") || "0";
  gil = conta(`Gil Tela ${S}`, `gil.tela.${S}@exemplo.com`, TELEFONE_DO_GIL, `'${JSON.stringify({ bairroId: Number(bairro), rua: "Rua da Ficha", numero: "77" })}'::jsonb`);
  sql(`INSERT INTO clube_membro (conta_id) VALUES (${gil});
       INSERT INTO clube_membro_dados (conta_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco)
       VALUES (${gil}, ${resumo(`${CPF_DO_GIL}-${S}`)}, 'v1.QQ==.QQ==.QQ==', '${NASCIMENTO_DO_GIL}', '36010125', '${JSON.stringify({ rua: "Rua do Clube Secreta", numero: `5${S}`, bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" })}'::jsonb);
       INSERT INTO clube_carrinho (conta_id, chave, itens) VALUES (${gil}, 'tela-membros-${S}', '[{"produtoId": ${p[0]}, "quantidade": 2}]'::jsonb)`);
  // Duas comandas do Gil (ajuste 5c), montadas direto no banco de teste (os gatilhos desligados só aqui): a paga, com o
  // desconto de funcionário de 15% (R$ 34,00) e 34 pontos; e a sem pontos (passou do limite do dia), ainda aberta.
  const unidade = consultar("SELECT id FROM unidade ORDER BY id LIMIT 1");
  const atendente = consultar("SELECT id FROM usuario WHERE login = 'atendente'");
  const caixa = consultar("SELECT id FROM usuario WHERE login = 'caixa'");
  const rita = consultar(`INSERT INTO usuario (nome, login) VALUES ('${FUNCIONARIA}', 'rita.tela.${S}') RETURNING id`);
  comandaPaga = Number(consultar(`INSERT INTO pedido (unidade_id, tipo, aberto_por) VALUES (${unidade}, 'balcao', ${atendente}) RETURNING id`));
  comandaSemPontos = Number(consultar(`INSERT INTO pedido (unidade_id, tipo, aberto_por) VALUES (${unidade}, 'balcao', ${atendente}) RETURNING id`));
  comandaDoAtendente = Number(consultar(`INSERT INTO pedido (unidade_id, tipo, aberto_por) VALUES (${unidade}, 'balcao', ${atendente}) RETURNING id`));
  sql(`BEGIN; SET LOCAL session_replication_role = replica;
       INSERT INTO clube_codigo_comanda (conta_id, resumo, expira_em) VALUES (${gil}, repeat('b', 63) || '1', now());
       INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por, origem, ganha_pontos) VALUES (${comandaPaga}, ${gil}, NULL, ${atendente}, 'app', true);
       INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por, origem, ganha_pontos) VALUES (${comandaSemPontos}, ${gil}, NULL, ${caixa}, 'app', false);
       INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por, origem, ganha_pontos)
         SELECT ${comandaDoAtendente}, ${gil}, id, ${atendente}, 'atendente', false FROM clube_codigo_comanda WHERE resumo = repeat('b', 63) || '1';
       INSERT INTO pedido_desconto (pedido_id, tipo, porcento, motivo, autorizado_por, funcionario_id, chave, por)
         VALUES (${comandaPaga}, 'funcionario', 15, 'Desconto de funcionário', ${rita}, ${rita}, 'tela-membros-desc-${S}', ${caixa});
       INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por) VALUES (${comandaPaga}, 'quitada', 3400, ${caixa});
       INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, conta_evento_id, versao_id, expira_em, por)
         SELECT ${gil}, 'ganho', 34, e.id, (SELECT max(id) FROM clube_regras_versao), now() + interval '1 year', ${caixa} FROM pedido_conta_evento e WHERE e.pedido_id = ${comandaPaga};
       INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${comandaPaga}, 'fechado', ${caixa}), (${comandaSemPontos}, 'cancelado', ${caixa}), (${comandaDoAtendente}, 'cancelado', ${caixa});
       COMMIT;`);
  hugo = conta(`Hugo Tela ${S}`, `hugo.tela.${S}@exemplo.com`, `329${String(Date.now() + 9).slice(-8)}`);
  sql(`INSERT INTO clube_membro (conta_id) VALUES (${hugo});
       INSERT INTO clube_membro_fim (membro_id, motivo) SELECT id, 'cliente' FROM clube_membro WHERE conta_id = ${hugo}`);
});

test("o sócio gerente vê a lista (No Clube e Saíram) e a ficha do Gil, sem o CPF nem o nascimento; a abertura fica na auditoria", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  expect(await itensDoMenuAgrupado(page)).toContain("Clube: membros");
  await page.goto("/clube/membros");
  await expect(page.getByRole("heading", { name: "Clube: membros" })).toBeVisible();
  await expect(page.getByTestId("o-que-nao-aparece")).toContainText("O CPF e as alergias nunca aparecem aqui.");
  await expect(page.getByRole("tab", { name: /No Clube/ })).toHaveAttribute("aria-selected", "true");
  const linha = page.getByTestId(`membro-${gil}`);
  await expect(linha).toContainText(`Gil Tela ${S}`);
  await expect(linha).toContainText(`gil.tela.${S}@exemplo.com`);
  await expect(linha).toContainText(`(${TELEFONE_DO_GIL.slice(0, 2)}) ${TELEFONE_DO_GIL.slice(2, 7)}-${TELEFONE_DO_GIL.slice(7)}`);
  await expect(linha).toContainText("No Clube");
  await expect(page.getByTestId(`membro-${hugo}`)).toHaveCount(0);
  await page.getByRole("tab", { name: /Saíram/ }).click();
  await expect(page.getByTestId(`membro-${hugo}`)).toContainText("Saiu");
  await page.getByRole("tab", { name: /No Clube/ }).click();
  await semEstouroDeLargura(page);

  const antes = Number(consultar(`SELECT count(*) FROM auditoria WHERE acao = 'clube.ver_membros' AND alvo_tipo = 'clube_membro' AND alvo_id = '${gil}'`));
  await linha.getByRole("button", { name: `Abrir a ficha de Gil Tela ${S}` }).click();
  const ficha = page.getByTestId("ficha-do-membro");
  await expect(ficha).toBeVisible();
  await expect(ficha.getByTestId("ficha-dados")).toContainText("Rua da Ficha, 77");
  await expect(ficha.getByTestId("ficha-periodos")).toContainText("está no Clube");
  await ficha.getByRole("tab", { name: "Compras" }).click();
  await expect(ficha.getByTestId("ficha-compras")).toContainText("Nenhuma compra enquanto no Clube.");
  await ficha.getByRole("tab", { name: "Pontos" }).click();
  // Os 34 pontos da comanda paga montada no início (ajuste 5c).
  await expect(ficha.getByTestId("ficha-pontos")).toContainText("Saldo: 34 pontos");
  await ficha.getByRole("tab", { name: "Carrinhos sem compra" }).click();
  await expect(ficha.getByTestId("ficha-carrinhos")).toContainText(`2x ${produto}`);
  // Nada do cadastro do Clube: nem o CPF, nem o nascimento, nem o endereço do Clube.
  for (const dado of [CPF_DO_GIL, "529.982", "05/04/1981", NASCIMENTO_DO_GIL, "Rua do Clube Secreta", "36010125"]) await expect(page.locator("body")).not.toContainText(dado);
  // Só consulta: nenhum botão além de fechar e as abas.
  await expect(ficha.getByRole("button", { name: /Enviar|Mensagem|Campanha|Tirar|Apagar|Salvar/ })).toHaveCount(0);
  expect(Number(consultar(`SELECT count(*) FROM auditoria WHERE acao = 'clube.ver_membros' AND alvo_tipo = 'clube_membro' AND alvo_id = '${gil}'`))).toBe(antes + 1);
  expect(consultar(`SELECT u.login || '|' || a.detalhes::text FROM auditoria a JOIN usuario u ON u.id = a.usuario_id WHERE a.acao = 'clube.ver_membros' AND a.alvo_id = '${gil}' ORDER BY a.id DESC LIMIT 1`)).toBe(
    'gerente.geral|{"operacao": "abrir_ficha"}',
  );
  await page.keyboard.press("Escape");
  await expect(ficha).toHaveCount(0);
});

test("no celular: a lista vira cartões e a ficha abre como folha, sem estourar a largura", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "gerente.geral", true);
  await page.goto("/clube/membros");
  const cartao = page.getByTestId(`membro-${gil}`);
  await expect(cartao).toContainText(`Gil Tela ${S}`);
  await semEstouroDeLargura(page);
  await cartao.getByRole("button", { name: `Abrir a ficha de Gil Tela ${S}` }).click();
  await expect(page.getByTestId("ficha-dados")).toContainText(`gil.tela.${S}@exemplo.com`);
  await semEstouroDeLargura(page);
});

test("Comandas do Clube: a hora, quem digitou, o desconto de funcionário, o valor pago e os pontos; o filtro; a auditoria; a ficha", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await page.goto("/clube/membros");
  const antes = Number(consultar("SELECT count(*) FROM auditoria WHERE acao = 'clube.ver_membros' AND alvo_tipo = 'clube_comandas'"));
  await page.getByRole("tab", { name: "Comandas do Clube" }).click();
  const lista = page.getByTestId("comandas-do-clube");
  await expect(lista).toContainText("o CPF e as alergias nunca aparecem");
  const idDe = (p: number) => consultar(`SELECT id FROM pedido_clube WHERE pedido_id = ${p}`);
  const paga = page.getByTestId(`comanda-do-clube-${idDe(comandaPaga)}`);
  await expect(paga).toContainText(`Gil Tela ${S}`);
  await expect(paga).toContainText(`Balcão ${comandaPaga}`);
  await expect(paga).toContainText(`Funcionário (${FUNCIONARIA}), 15%`);
  await expect(paga).toContainText("R$ 34,00");
  await expect(paga).toContainText("34 pontos");
  // A hora do banco, no relógio da loja.
  const hora = consultar(`SELECT to_char(em AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI') FROM pedido_clube WHERE pedido_id = ${comandaPaga}`);
  await expect(paga).toContainText(hora);
  const semPontos = page.getByTestId(`comanda-do-clube-${idDe(comandaSemPontos)}`);
  await expect(semPontos).toContainText("Sem pontos: passou do limite do dia (2 comandas)");
  await expect(semPontos).toContainText("Conta ainda não paga");
  // O pedido com o atendente (decisão do responsável de 25/12/2026): sem pontos.
  await expect(page.getByTestId(`comanda-do-clube-${idDe(comandaDoAtendente)}`)).toContainText("Sem pontos: pedido pelo atendente");
  for (const dado of [CPF_DO_GIL, "529.982", NASCIMENTO_DO_GIL, "Rua do Clube Secreta"]) await expect(page.locator("body")).not.toContainText(dado);
  await semEstouroDeLargura(page);
  expect(Number(consultar("SELECT count(*) FROM auditoria WHERE acao = 'clube.ver_membros' AND alvo_tipo = 'clube_comandas'"))).toBe(antes + 1);
  // Filtro por quem digitou: o caixa (só a sem pontos).
  await page.locator("button.lp-chip", { hasText: "Quem digitou" }).click();
  await page.getByRole("menuitemradio", { name: consultar("SELECT nome FROM usuario WHERE login = 'caixa'") }).click();
  // Espera a consulta com o filtro chegar ao servidor: a lista some enquanto carrega, e "a paga sumiu" passa antes disso.
  await expect
    .poll(() => consultar("SELECT detalhes ->> 'porUsuarioId' FROM auditoria WHERE acao = 'clube.ver_membros' AND alvo_tipo = 'clube_comandas' ORDER BY id DESC LIMIT 1"))
    .toBe(consultar("SELECT id FROM usuario WHERE login = 'caixa'"));
  await expect(semPontos).toBeVisible();
  await expect(paga).toHaveCount(0);
  // A ficha do membro: a aba Comandas com o mesmo registro.
  await semPontos.getByRole("button", { name: `Abrir a ficha de Gil Tela ${S}` }).click();
  const ficha = page.getByTestId("ficha-do-membro");
  await ficha.getByRole("tab", { name: "Comandas" }).click();
  const registro = ficha.getByTestId("ficha-registro-de-comandas");
  await expect(registro).toContainText(`Funcionário (${FUNCIONARIA}), 15%`);
  await expect(registro).toContainText("34 pontos");
  await expect(registro).toContainText("Sem pontos: passou do limite do dia (2 comandas)");
  await expect(ficha.getByTestId("ficha-comandas")).toContainText("até 2 comandas por dia ganham pontos");
  await page.keyboard.press("Escape");
  // Outro dia: nada.
  await page.getByLabel("Dia", { exact: true }).fill("2001-02-03");
  await expect(lista).toContainText("Nenhuma comanda com membro do Clube neste dia.");
});

test("o botão do alerta (\"Ver comandas\") abre direto a visão Comandas do Clube", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await page.goto("/clube/membros?visao=comandas");
  await expect(page.getByRole("tab", { name: "Comandas do Clube" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("comandas-do-clube")).toBeVisible();
  // Escolher outra visão volta à lista dos membros.
  await page.getByRole("tab", { name: /No Clube/ }).click();
  await expect(page.getByTestId(`membro-${gil}`)).toBeVisible();
});

test("Comandas do Clube no celular: cartões, sem estourar a largura", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "gerente.geral", true);
  await page.goto("/clube/membros");
  await page.getByRole("tab", { name: "Comandas do Clube" }).click();
  await expect(page.getByTestId(`comanda-do-clube-${consultar(`SELECT id FROM pedido_clube WHERE pedido_id = ${comandaPaga}`)}`)).toContainText("34 pontos");
  await semEstouroDeLargura(page);
});

for (const cargo of [
  { login: "gerente", segundoFator: false },
  { login: "administrador", segundoFator: true },
] as const) {
  test(`${cargo.login} não vê o item e recebe o bloqueio (e 403 na API)`, async ({ page }) => {
    await entrar(page, cargo.login, cargo.segundoFator);
    expect(await itensDoMenuAgrupado(page)).not.toContain("Clube: membros");
    await page.goto("/clube/membros");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    await expect(page.getByTestId(`membro-${gil}`)).toHaveCount(0);
    expect((await page.request.get("/api/clube/membros")).status()).toBe(403);
    expect((await page.request.post("/api/clube/membros/ficha", { data: { contaId: gil } })).status()).toBe(403);
    expect((await page.request.post("/api/clube/membros/comandas", { data: {} })).status()).toBe(403);
  });
}
