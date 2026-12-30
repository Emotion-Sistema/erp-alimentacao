import { expect, test } from "@playwright/test";
import { ServidorImitado } from "./servidor-imitado";

/**
 * O preço do cartão no cardápio do totem (decisões 0021 e 0080), com a fonte REAL e o servidor imitado: o menor preço à venda
 * agora, com a escolha obrigatória mais barata que não esgotou (`precoDoCartao`), como a loja online e o vídeo das TVs. A tela do
 * produto continua partindo do preço base (as escolhas somam). Sem escolha à venda, o cartão fica com o preço base e o "Volta logo".
 */
const alergenicos = { conferido: true, contem: [] as string[], tracos: [] as string[], opcionais: [] as string[] };
const proteina = (esgotado: boolean) => ({
  id: 7,
  nome: "Proteína",
  minimo: 1,
  maximo: 1,
  itens: [
    { id: 11, nome: "Frango", precoCentavos: 800, maximoPorItem: 1, esgotado },
    { id: 12, nome: "Carne", precoCentavos: 1200, maximoPorItem: 1, esgotado },
  ],
});
const produto = (id: number, nome: string, precoCentavos: number, esgotado: boolean) => ({
  id,
  nome,
  categoria: { id: 1, nome: "Lanches", ordem: 1 },
  precoCentavos,
  situacao: esgotado ? "esgotado" : "disponivel",
  voltaAs: null,
  escolhas: { tamanhos: [], combo: null, grupos: [proteina(esgotado)] },
  alergenicos,
});
const cartao = (s: ServidorImitado, nome: string) => s.page.locator(".produto", { hasText: nome }).first();

test("o cartão mostra 'a partir de' com a proteína obrigatória mais barata; a tela do produto soma a partir do preço base", async ({ page }) => {
  const s = new ServidorImitado(page);
  s.extras = [produto(2, "Executivo", 2000, false), produto(3, "Marmita do dia", 1500, true)];
  await s.abrir();
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: /^Levar/ }).click();
  // 20,00 + o Frango (8,00), a obrigatória mais barata.
  await expect(cartao(s, "Executivo").locator(".preco")).toHaveText("a partir de R$ 28,00");
  // Só adicional opcional: o preço do cadastro, sem "a partir de".
  await expect(cartao(s, "Cheddar").locator(".preco")).toHaveText("R$ 30,00");
  // Nenhuma proteína à venda (hipótese do coordenador): o preço base, "a partir de", e o "Volta logo".
  await expect(cartao(s, "Marmita do dia").locator(".preco")).toHaveText("a partir de R$ 15,00");
  await expect(cartao(s, "Marmita do dia")).toContainText("Volta logo");
  // A tela do produto parte do preço base: com o Frango, 28,00; com a Carne, 32,00.
  await cartao(s, "Executivo").click();
  await page.getByRole("button", { name: /Frango/ }).click();
  await expect(page.getByRole("button", { name: /^Adicionar · / })).toHaveText("Adicionar · R$ 28,00");
  await page.getByRole("button", { name: /Carne/ }).click();
  await expect(page.getByRole("button", { name: /^Adicionar · / })).toHaveText("Adicionar · R$ 32,00");
});
