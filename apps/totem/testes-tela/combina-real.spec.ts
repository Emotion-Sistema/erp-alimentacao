import { expect, test } from "@playwright/test";
import { ServidorImitado } from "./servidor-imitado";

/**
 * O "Combina com" com a fonte REAL (A4; decisão 0066, H280 a H285), no tamanho do totem (1080 x 1920), com o servidor imitado:
 * a tela pede ao servidor as sugestões do produto aberto (só ids) e mostra as que estão à venda no cardápio dela, na ordem;
 * sobremesa nunca (mesmo que viesse do servidor, a tela tira de novo); servidor com erro, a tela segue sem a seção. As regras
 * de verdade (mais pedidos juntos, à venda, opção leve) estão nos testes com o PostgreSQL.
 */

const item = (id: number, nome: string, categoria: { id: number; nome: string; ordem: number }, situacao = "disponivel") => ({
  id,
  nome,
  categoria,
  precoCentavos: 900,
  situacao,
  voltaAs: null,
  escolhas: null,
  alergenicos: { conferido: true, contem: [] as string[], tracos: [] as string[], opcionais: [] as string[] },
});
const PORCOES = { id: 2, nome: "Porções", ordem: 2 };
const BEBIDAS = { id: 3, nome: "Bebidas", ordem: 3 };
const SOBREMESAS = { id: 4, nome: "Sobremesas", ordem: 4 };

function servidor(page: import("@playwright/test").Page) {
  const s = new ServidorImitado(page);
  s.extras = [
    item(21, "Batata rústica", PORCOES),
    item(22, "Onion rings", PORCOES),
    item(31, "Água sem gás", BEBIDAS),
    item(41, "Torta de limão", SOBREMESAS),
    item(23, "Mandioca frita", PORCOES, "acabou"),
  ];
  return s;
}

test("as sugestões do servidor (até 3, só ids) aparecem na ordem, com a opção leve por último", async ({ page }) => {
  const s = servidor(page);
  s.combina = [21, 22, 31];
  await s.abrir();
  await s.irAoProduto();
  const combina = page.getByRole("region", { name: "Combina com" });
  await expect(combina).toBeVisible();
  await expect(combina.locator(".mini")).toHaveCount(3);
  await expect(combina.locator(".mini").nth(0)).toContainText("Batata rústica");
  await expect(combina.locator(".mini").nth(1)).toContainText("Onion rings");
  await expect(combina.locator(".mini").nth(2)).toContainText("Água sem gás");
  // A tela pediu as sugestões do produto aberto (o Cheddar, id 1), só pelo endereço: sem corpo.
  expect(s.pedidos.filter((x) => x.rota === "combina/N")).toHaveLength(1);
  expect(s.pedidos.find((x) => x.rota === "combina/N")!.corpo).toBeNull();
  // Cabe na tela do totem.
  await expect(combina).toBeInViewport();
});

test("por garantia: se viesse sobremesa, o que acabou ou mais de 3, a tela tira (o servidor de verdade nunca manda)", async ({ page }) => {
  const s = servidor(page);
  s.combina = [41, 23, 21, 22, 31];
  await s.abrir();
  await s.irAoProduto();
  const combina = page.getByRole("region", { name: "Combina com" });
  // A fonte fica com as 3 primeiras; a tela tira a torta (sobremesa) e a mandioca (acabou): sobra a batata.
  await expect(combina.locator(".mini")).toHaveCount(1);
  await expect(combina).toContainText("Batata rústica");
  await expect(combina.getByText("Torta de limão")).toHaveCount(0);
  await expect(combina.getByText("Mandioca frita")).toHaveCount(0);
});

test("sem sugestão (lista vazia) ou com o servidor em erro: a tela do produto segue, sem a seção", async ({ page }) => {
  const s = servidor(page);
  s.combina = null;
  await s.abrir();
  await s.irAoProduto();
  await expect(page.getByRole("button", { name: /^Adicionar · / })).toBeVisible();
  await expect(page.getByRole("region", { name: "Combina com" })).toHaveCount(0);
  s.combina = [];
  await page.getByRole("button", { name: "Voltar" }).click();
  await page.locator(".produto", { hasText: "Batata rústica" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Batata rústica" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Combina com" })).toHaveCount(0);
});
