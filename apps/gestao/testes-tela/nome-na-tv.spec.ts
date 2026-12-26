import { expect, test, type Page } from "@playwright/test";
import { URL_LOJA } from "./playwright.config";
import { abrirLojaParaOTeste, consultar, entrar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * Nome na TV só por escolha (plano "senha para todo pedido", PR 3; decisão D7 do responsável, 26/12/2026; migração 0156):
 *  - loja online: a caixinha "Mostrar meu primeiro nome na TV da loja" no "Pagar", só na retirada, desmarcada; marcada, o
 *    pedido nasce com o sim; sem marcar, com o não (celular 390 e computador 1440);
 *  - gestão: no novo pedido de balcão, "Mostrar o primeiro nome na TV" (o atendente pergunta), desligada sem o nome; o sim vai
 *    no pedido que nasce e a caixinha some depois (tablet 1280 e celular 390).
 * O que a TV recebe (só o primeiro nome, só com o sim) é testado contra o banco em packages/dominio/testes/nome-na-tv.teste.ts.
 */
test.describe.configure({ mode: "serial" });
let ip = 0;
test.beforeEach(({ context }) => context.setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${30 + ((test.info().workerIndex * 15 + ++ip) % 60)}` }));

/** Liga ou desliga o pagamento online (uma linha nova da configuração; sem nenhuma ainda, a primeira, com entrega e retirada). */
const pagamentoOnline = (ligado: boolean) =>
  sql(`INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa,
         faixa_minutos, prazo_extra_min, pagamento_online, por)
       SELECT unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa, faixa_minutos,
         prazo_extra_min, ${ligado}, por FROM loja_online_config ORDER BY id DESC LIMIT 1;
       INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, faixa_minutos, prazo_extra_min, pagamento_online, por)
       SELECT s.id, true, true, 0, 30, 0, ${ligado}, (SELECT u.id FROM usuario u WHERE u.login = 'gerente.geral')
       FROM site_unidade s WHERE NOT EXISTS (SELECT 1 FROM loja_online_config)`);

test.beforeAll(() => {
  abrirLojaParaOTeste();
  pagamentoOnline(true);
});
test.afterAll(() => {
  pagamentoOnline(false);
  voltarHorarioDaLoja();
});

const produto = (page: Page, nome: string) => page.locator(".lo-produto", { has: page.getByText(nome, { exact: true }) });
/** O sim/não do último pedido online deste nome (t / f). */
const simDoPedidoOnline = (nome: string) => consultar(`SELECT p.nome_na_tv FROM pedido p WHERE p.canal = 'delivery' AND p.nome = '${nome}' ORDER BY p.id DESC LIMIT 1`);

for (const t of [
  { nome: "celular", width: 390, height: 844, marcar: true, telefone: "(32) 99999-0156" },
  { nome: "computador", width: 1440, height: 900, marcar: false, telefone: "(32) 99999-1156" },
] as const) {
  test(`loja no ${t.nome}: a caixinha do nome na TV só na retirada, desmarcada; ${t.marcar ? "marcada, o pedido nasce com o sim" : "sem marcar, com o não"}`, async ({ page }) => {
    await page.setViewportSize({ width: t.width, height: t.height });
    await page.goto(URL_LOJA + "/cardapio");
    await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
    if (t.width < 1000) await page.getByTestId("barra-do-carrinho").click();
    const caixinha = page.getByRole("checkbox", { name: /Mostrar meu primeiro nome na TV da loja/ });
    // Na entrega não há TV: a caixinha não aparece.
    await page.getByLabel("Entrega", { exact: true }).check();
    await expect(caixinha).toHaveCount(0);
    await page.getByLabel("Retirar na loja").check();
    await expect(caixinha).toBeVisible();
    await expect(caixinha).not.toBeChecked();
    await expect(page.getByTestId("nome-na-tv")).toContainText("Sem marcar, a TV mostra só a senha.");
    const quem = `Ana Maria TV ${t.nome}`;
    await page.getByLabel("Seu nome").fill(quem);
    await page.getByLabel("Telefone com DDD").fill(t.telefone);
    if (t.marcar) await caixinha.check();
    await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
    await semEstouroDeLargura(page);
    const corpo = page.waitForRequest((r) => r.url().endsWith("/api/loja/pedir") && r.method() === "POST");
    await page.getByTestId("botao-pagar").click();
    const enviado = (await corpo).postDataJSON() as Record<string, unknown>;
    expect(enviado.nomeNaTv).toBe(t.marcar ? true : undefined);
    await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
    expect(simDoPedidoOnline(quem)).toBe(t.marcar ? "t" : "f");
  });
}

for (const t of [
  { nome: "tablet", width: 1280, height: 800, marcar: true },
  { nome: "celular", width: 390, height: 844, marcar: false },
] as const) {
  test(`gestão no ${t.nome}: "Mostrar o primeiro nome na TV" desligada sem nome; ${t.marcar ? "marcada, o pedido nasce com o sim" : "sem marcar, com o não"}`, async ({ page }) => {
    await page.setViewportSize({ width: t.width, height: t.height });
    await entrar(page, "atendente");
    await page.goto("/atendimento/novo-pedido");
    const caixinha = page.getByRole("checkbox", { name: /Mostrar o primeiro nome na TV/ });
    await expect(caixinha).toBeVisible();
    await expect(caixinha).not.toBeChecked();
    await expect(caixinha).toBeDisabled();
    const quem = `Vitor Hugo TV ${t.nome}`;
    const campoDoNome = page.getByLabel("Nome para chamar (opcional)");
    await campoDoNome.fill(quem);
    await expect(caixinha).toBeEnabled();
    // Marcou e apagou o nome todo: desmarca (como no totem); escrito de novo, continua desmarcada (revisão do PR 625, L4b).
    await caixinha.check();
    await campoDoNome.fill("");
    await expect(caixinha).toBeDisabled();
    await expect(caixinha).not.toBeChecked();
    await campoDoNome.fill(quem);
    await expect(caixinha).toBeEnabled();
    await expect(caixinha).not.toBeChecked();
    if (t.marcar) await caixinha.check();
    await semEstouroDeLargura(page);
    const corpo = page.waitForRequest((r) => new URL(r.url()).pathname === "/api/pedidos" && r.method() === "POST");
    await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
    const enviado = (await corpo).postDataJSON() as Record<string, unknown>;
    expect(enviado.nomeNaTv).toBe(t.marcar ? true : undefined);
    await expect(page.getByTestId("item-na-comanda")).toHaveCount(1);
    // O pedido nasceu: a escolha não se muda mais pela tela (a caixinha some com o tipo).
    await expect(caixinha).toHaveCount(0);
    expect(consultar(`SELECT nome_na_tv FROM pedido WHERE nome = '${quem}' ORDER BY id DESC LIMIT 1`)).toBe(t.marcar ? "t" : "f");
    await semEstouroDeLargura(page);
  });
}
