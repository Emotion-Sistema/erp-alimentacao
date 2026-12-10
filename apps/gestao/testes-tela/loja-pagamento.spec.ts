import { expect, test, type Page } from "@playwright/test";
import { CODIGO_DO_SIMULADOR, URL_LOJA } from "./playwright.config";
import { abrirLojaParaOTeste, consultar, entrar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * Pagamento online da loja por Pix (E27 parte 1, decisão 0057). A gestão liga "Aceitar pagamento online"; o cliente
 * paga pelo Pix de SIMULAÇÃO (homologação): o pedido aguarda o pagamento, o link mostra o "copia e cola" e o "Simular
 * pagamento (teste)" faz o papel do banco (o aviso assinado passa pelo caminho de verdade). No celular (390) e no
 * computador (1440), no claro e no escuro.
 */
test.describe.configure({ mode: "serial" });
// O IP de quem pede (atrás do proxy, como no servidor): sem ele, em produção, o "Pagar" fica indisponível.
test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.27" } });

const desligarPagamento = () =>
  sql(`INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa,
         faixa_minutos, prazo_extra_min, pagamento_online, por)
       SELECT unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa, faixa_minutos,
         prazo_extra_min, false, por FROM loja_online_config ORDER BY id DESC LIMIT 1`);

test.beforeAll(() => abrirLojaParaOTeste());
test.afterAll(() => {
  desligarPagamento();
  voltarHorarioDaLoja();
});

const produto = (page: Page, nome: string) => page.locator(".lo-produto", { has: page.getByText(nome, { exact: true }) });

test("gestão: liga \"Aceitar pagamento online\" (fica no histórico) e a loja passa a mostrar o Pagar com Pix", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=loja-online");
  const chave = page.getByRole("checkbox", { name: "Aceitar pagamento online" });
  await expect(chave).not.toBeChecked();
  await chave.check();
  await expect(page.getByTestId("barra-nao-salvas")).toContainText("Pagamento online");
  await page.getByTestId("barra-nao-salvas").getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByTestId("barra-nao-salvas")).toBeHidden();
  expect(consultar("SELECT pagamento_online FROM loja_online_config ORDER BY id DESC LIMIT 1")).toBe("t");
  await semEstouroDeLargura(page);
});

for (const t of [
  { nome: "celular", width: 390, height: 844, tema: "claro" },
  { nome: "computador", width: 1440, height: 900, tema: "escuro" },
] as const) {
  test(`cliente no ${t.nome}, ${t.tema}: paga com Pix; o pedido só vai para a cozinha quando o banco confirma`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: t.tema === "escuro" ? "dark" : "light" });
    await page.setViewportSize({ width: t.width, height: t.height });
    await page.goto(URL_LOJA + "/cardapio");
    await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
    if (t.width < 1000) await page.getByTestId("barra-do-carrinho").click();
    await page.getByLabel("Retirar na loja").check();
    await page.getByLabel("Seu nome").fill(`Cliente Pix ${t.nome}`);
    await page.getByLabel("Telefone com DDD").fill("(32) 99999-0002");
    await expect(page.getByText("Usamos seu nome e telefone só para este pedido")).toBeVisible();
    await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
    const pagar = page.getByTestId("botao-pagar");
    await expect(pagar).toHaveText("Pagar com Pix");
    await expect(pagar).toHaveAttribute("aria-disabled", "false");
    await expect(page.getByTestId("aviso-pagar")).toContainText("Ambiente de teste");
    await semEstouroDeLargura(page);
    await pagar.click();

    // O acompanhamento: aguardando o pagamento, com o copia e cola. Ver não libera nada.
    await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
    await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Aguardando o pagamento");
    await expect(page.getByTestId("pix-copia-e-cola")).not.toHaveValue("");
    await expect(page.getByTestId("total-do-pedido")).toHaveText("R$ 6,50");
    const segredo = page.url().split("/").at(-1)!;
    const pedidoId = consultar(`SELECT o.pedido_id FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
      WHERE lp.estado = 'aguardando' ORDER BY o.id DESC LIMIT 1`);
    expect(consultar(`SELECT count(*) FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada'`)).toBe("0");
    await page.reload();
    expect(consultar(`SELECT count(*) FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada'`)).toBe("0");
    await semEstouroDeLargura(page);

    // O banco (simulado) confirma: na homologação, só com o código de teste do cofre. O pedido vai para a cozinha uma vez
    // e a tela muda sozinha.
    await expect(page.getByTestId("simular-pagamento")).toBeDisabled();
    await page.getByTestId("codigo-de-teste").fill("codigo-errado");
    await page.getByTestId("simular-pagamento").click();
    await expect(page.getByText("Código de teste da homologação errado.")).toBeVisible();
    expect(consultar(`SELECT count(*) FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada'`)).toBe("0");
    await page.getByTestId("codigo-de-teste").fill(CODIGO_DO_SIMULADOR);
    await page.getByTestId("simular-pagamento").click();
    await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
    await expect(page.getByText("O seu pedido já foi para a cozinha.")).toBeVisible();
    expect(consultar(`SELECT count(*) FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada'`)).toBe("1");
    expect(consultar(`SELECT count(*) FROM pedido_pagamento WHERE pedido_id = ${pedidoId} AND sessao_id IS NULL`)).toBe("1");
    expect(await page.evaluate(() => localStorage.getItem("emotion-loja-carrinho-v1"))).toBeNull();
    expect(segredo).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await semEstouroDeLargura(page);
  });
}

test("link de outro pedido (segredo errado): nada aparece", async ({ page }) => {
  await page.goto(`${URL_LOJA}/pedido/${"x".repeat(43)}`);
  await expect(page.getByText("Pedido não encontrado. Confira o endereço do link.")).toBeVisible();
});
