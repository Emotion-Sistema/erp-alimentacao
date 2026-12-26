import { expect, test } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, fecharPedidosAbertos, SENHA, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * Novo pedido: sem saldo no estoque, o envio é recusado e a tela abre "Liberar venda sem saldo" (login e senha do supervisor ou
 * do gerente). Recusa que não se libera (o produto acabou) mostra só a mensagem. Só dados fictícios.
 */
const SUFIXO = Math.random().toString(36).slice(2, 9).replace(/[0-9]/g, (c) => "qrstuvwxyz"[Number(c)]!);
const PRATO = `Prato sem saldo ${SUFIXO}`;
const INSUMO = `Insumo sem saldo ${SUFIXO}`;

test.beforeAll(() => {
  abrirLojaParaOTeste();
  fecharPedidosAbertos();
  sql(`INSERT INTO produto (nome, categoria_id, tipo_producao_id, preco_centavos, tempo_preparo_min, ordem)
       SELECT '${PRATO}', c.id, t.id, 1990, 10, 991 FROM categoria c, tipo_producao t WHERE c.nome = 'Almoço' AND t.nome = 'Pratos e grelhados'`);
  sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque) VALUES ('${INSUMO}', 'g', 'kg', 'cozinha')`);
});
test.afterAll(() => {
  sql(`UPDATE produto SET ativo = false WHERE nome = '${PRATO}'`);
  fecharPedidosAbertos();
  voltarHorarioDaLoja();
});

test("sem saldo: abre Liberar, o supervisor libera e o pedido vai; produto que acabou não oferece liberar", async ({ page, browser }) => {
  const contexto = await browser.newContext();
  const gerente = await contexto.newPage();
  await entrar(gerente, "gerente");
  const daCozinha = await browser.newContext();
  const cozinheira = await daCozinha.newPage();
  await entrar(cozinheira, "cozinheira");
  const produtoId = Number(consultar(`SELECT id FROM produto WHERE nome = '${PRATO}'`));
  const ingredienteId = Number(consultar(`SELECT id FROM ingrediente WHERE nome = '${INSUMO}'`));

  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido");
  // Lançado enquanto ainda dava para vender (sem ficha o estoque não limita); a ficha entra depois, sem nada no estoque.
  await page.getByRole("button", { name: new RegExp(`^Lançar ${PRATO},`) }).click();
  await expect(page.getByLabel(`Quantidade de ${PRATO}`)).toHaveText("1");
  const ficha = await gerente.request.post("/api/fichas", { data: { tipo: "produto", produtoId, receita: { rende: "1", itens: [{ ingredienteId, quantidade: "150" }] } } });
  expect(ficha.ok(), await ficha.text()).toBeTruthy();

  const liberar = page.getByRole("form", { name: "Liberar venda sem saldo" });
  const erro = page.locator(".np-erro");
  // Acabou: a mensagem diz para tirar o item; ninguém libera.
  expect((await cozinheira.request.post("/api/producao/acabou", { data: { produtoId } })).ok()).toBeTruthy();
  await page.getByTestId("enviar-cozinha").click();
  await expect(erro).toContainText("Tire o item da rodada.");
  await expect(liberar).toHaveCount(0);

  expect((await cozinheira.request.post("/api/producao/voltou", { data: { produtoId } })).ok()).toBeTruthy();
  await page.getByTestId("enviar-cozinha").click();
  await expect(erro).toContainText("O supervisor ou o gerente pode liberar com a senha.");
  await expect(liberar).toBeVisible();

  // Senha errada: a janela fica, com o login digitado e a senha apagada, e a mensagem é a da senha.
  await liberar.getByLabel("Login de quem libera").fill("supervisor");
  await liberar.getByLabel("Senha de quem libera").fill("senha-errada-123");
  await liberar.getByRole("button", { name: "Liberar e enviar" }).click();
  await expect(erro).toHaveText("Login ou senha de quem libera incorretos.");
  await expect(liberar.getByLabel("Login de quem libera")).toHaveValue("supervisor");
  await expect(liberar.getByLabel("Senha de quem libera")).toHaveValue("");
  await liberar.getByLabel("Senha de quem libera").fill(SENHA);
  await liberar.getByRole("button", { name: "Liberar e enviar" }).click();
  await expect(page.getByText(/Enviado para a cozinha .* Liberado sem saldo por /)).toBeVisible();
  await expect(liberar).toHaveCount(0);
  expect(consultar(`SELECT count(*) FROM pedido_rodada_liberacao l JOIN pedido_item i ON i.rodada_id = l.rodada_id WHERE i.produto_id = ${produtoId}`)).toBe("1");
  await contexto.close();
  await daCozinha.close();
});

test("quem decide abrir Liberar é o sinal do servidor, não o texto da mensagem", async ({ page }) => {
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await expect(page.getByLabel("Quantidade de Café expresso")).toHaveText("1");
  let resposta = { mensagem: "O supervisor ou o gerente pode liberar com a senha.", podeLiberar: false };
  await page.route("**/api/pedidos/enviar", (rota) =>
    rota.fulfill({ status: 409, json: { erro: "conflito", mensagem: resposta.mensagem, dados: { recusaPorFalta: true, podeLiberar: resposta.podeLiberar } } }),
  );
  const liberar = page.getByRole("form", { name: "Liberar venda sem saldo" });
  await page.getByTestId("enviar-cozinha").click();
  await expect(page.locator(".np-erro")).toHaveText(resposta.mensagem);
  await expect(liberar).toHaveCount(0);
  resposta = { mensagem: "Falta estoque: outro texto.", podeLiberar: true };
  await page.getByTestId("enviar-cozinha").click();
  await expect(page.locator(".np-erro")).toHaveText(resposta.mensagem);
  await expect(liberar).toBeVisible();
});

test("recusa com a liberação aberta (estoque ocupado, fila do envio cheia): o login fica, a senha do supervisor sai", async ({ page }) => {
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await expect(page.getByLabel("Quantidade de Café expresso")).toHaveText("1");
  // Respostas do servidor de mentira (só a tela está em teste): 1º sem saldo com liberação; depois as recusas do pico.
  const respostas = [
    { mensagem: "Não dá para enviar: sem saldo. O supervisor ou o gerente pode liberar com a senha.", dados: { recusaPorFalta: true, podeLiberar: true } },
    { mensagem: "Muitos pedidos ao mesmo tempo com este item. Toque em Enviar de novo.", dados: { motivo: "estoque_ocupado" } },
    { mensagem: "Muitos pedidos ao mesmo tempo. Toque em Enviar de novo.", dados: { motivo: "fila_do_envio" } },
  ];
  const corpos: unknown[] = [];
  let vez = 0;
  await page.route("**/api/pedidos/enviar", (rota) => {
    corpos.push(rota.request().postDataJSON());
    const r = respostas[Math.min(vez++, respostas.length - 1)]!;
    return rota.fulfill({ status: 409, json: { erro: "conflito", mensagem: r.mensagem, dados: r.dados } });
  });
  const liberar = page.getByRole("form", { name: "Liberar venda sem saldo" });
  const login = liberar.getByLabel("Login de quem libera");
  const senha = liberar.getByLabel("Senha de quem libera");
  await page.getByTestId("enviar-cozinha").click();
  await expect(liberar).toBeVisible();
  for (const r of respostas.slice(1)) {
    await login.fill("supervisor");
    await senha.fill("senha-do-supervisor-123");
    await liberar.getByRole("button", { name: "Liberar e enviar" }).click();
    await expect(page.locator(".np-erro")).toHaveText(r.mensagem);
    await expect(liberar).toBeVisible();
    await expect(login).toHaveValue("supervisor");
    await expect(senha).toHaveValue("");
    await expect(liberar.getByRole("button", { name: "Liberar e enviar" })).toBeDisabled();
  }
  // As tentativas levaram a senha digitada (a tela não a guarda depois da recusa).
  expect(corpos.slice(1)).toEqual([
    expect.objectContaining({ liberacao: { login: "supervisor", senha: "senha-do-supervisor-123" } }),
    expect.objectContaining({ liberacao: { login: "supervisor", senha: "senha-do-supervisor-123" } }),
  ]);
});
