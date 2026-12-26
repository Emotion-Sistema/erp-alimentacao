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

  // Senha errada: a janela fica, com o que foi digitado, e a mensagem é a da senha.
  await liberar.getByLabel("Login de quem libera").fill("supervisor");
  await liberar.getByLabel("Senha de quem libera").fill("senha-errada-123");
  await liberar.getByRole("button", { name: "Liberar e enviar" }).click();
  await expect(erro).toHaveText("Login ou senha de quem libera incorretos.");
  await expect(liberar.getByLabel("Login de quem libera")).toHaveValue("supervisor");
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
