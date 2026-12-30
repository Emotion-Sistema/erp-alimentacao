import { expect, test, type Page } from "@playwright/test";
import { URL_LOJA } from "./playwright.config";
import { abrirLojaParaOTeste, consultar, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * O preço do cartão no cardápio da loja online (decisões 0021 e 0080): o menor preço à venda agora, com a escolha obrigatória mais
 * barata (`precoDoCartao`), a mesma conta do totem e do vídeo das TVs. Um grupo obrigatório de EXEMPLO ("Molho ...", 2,00 ou 4,50)
 * entra na Coxinha de frango só neste teste e sai no fim (desativado: nada se apaga). O ponto da carne do X-Bacon (obrigatório e
 * grátis) não muda o preço, mas o cartão diz "a partir de".
 */
test.describe.configure({ mode: "serial" });

const PRODUTO = "Coxinha de frango";
const GRUPO = `Molho cartão ${String(Date.now()).slice(-6)}`;
const cartao = (page: Page, nome: string) => page.locator(".lo-produto", { has: page.getByText(nome, { exact: true }) }).locator(".lo-produto__preco");
const reais = (centavos: number) => `R$ ${(centavos / 100).toFixed(2).replace(".", ",")}`;
const encerrarPausasDoDelivery = () =>
  sql(`UPDATE pausa_venda SET encerrada_em = now(), encerrada_por = (SELECT id FROM usuario WHERE login = 'gerente')
       WHERE encerrada_em IS NULL AND canal = 'delivery'`);
const precoNoDelivery = (nome: string) => Number(consultar(`SELECT coalesce(preco_delivery_centavos, preco_centavos) FROM produto WHERE nome = '${nome}' AND ativo`));

test.beforeAll(() => {
  abrirLojaParaOTeste();
  encerrarPausasDoDelivery();
});
test.afterAll(() => {
  sql(`UPDATE produto_grupo_adicional SET ativo = false, atualizado_em = now() WHERE grupo_id IN (SELECT id FROM grupo_adicional WHERE nome = '${GRUPO}')`);
  sql(`UPDATE adicional SET ativo = false, atualizado_em = now() WHERE grupo_id IN (SELECT id FROM grupo_adicional WHERE nome = '${GRUPO}')`);
  sql(`UPDATE grupo_adicional SET ativo = false, atualizado_em = now() WHERE nome = '${GRUPO}'`);
  voltarHorarioDaLoja();
});

test("o cartão da loja online soma a escolha obrigatória mais barata e diz 'a partir de'", async ({ page }) => {
  const base = precoNoDelivery(PRODUTO);
  await page.goto(URL_LOJA + "/cardapio");
  await expect(page.getByRole("heading", { level: 1, name: "Cardápio" })).toBeVisible();
  // Antes: sem escolha, o preço do cadastro.
  await expect(cartao(page, PRODUTO)).toHaveText(reais(base));
  // O ponto da carne (obrigatório e grátis): o mesmo preço, "a partir de".
  await expect(cartao(page, "X-Bacon")).toHaveText(`a partir de ${reais(precoNoDelivery("X-Bacon"))}`);
  // A gerência põe um molho obrigatório (2,00 ou 4,50) na Coxinha: o cartão passa a mostrar a partir de base + 2,00.
  sql(`WITH g AS (INSERT INTO grupo_adicional (nome, minimo, maximo) VALUES ('${GRUPO}', 1, 1) RETURNING id),
       a AS (INSERT INTO adicional (grupo_id, nome, preco_centavos, ordem) SELECT id, x.nome, x.preco, x.ordem FROM g, (VALUES ('Molho caro', 450, 10), ('Molho simples', 200, 20)) AS x(nome, preco, ordem) RETURNING 1)
       INSERT INTO produto_grupo_adicional (produto_id, grupo_id, ordem) SELECT p.id, g.id, 99 FROM g, produto p WHERE p.nome = '${PRODUTO}' AND p.ativo`);
  await expect(async () => {
    await page.reload();
    await expect(cartao(page, PRODUTO)).toHaveText(`a partir de ${reais(base + 200)}`, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
});
