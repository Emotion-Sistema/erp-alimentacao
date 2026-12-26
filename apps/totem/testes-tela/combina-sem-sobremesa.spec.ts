import { expect, test } from "@playwright/test";
import { CATEGORIAS_FICTICIAS, COMBINA_FICTICIO, PRODUTOS_FICTICIOS } from "../fonte/dados-ficticios";
import { abrir, abrirProduto, irAoCardapio } from "./ajudas";

/**
 * "Combina com" nunca sugere sobremesa (decisão do responsável, adendo de 26/12/2026 da 0066): a sobremesa só é pedida na
 * hora de comer, como pedido novo. Fonte fictícia: nenhum dado real.
 */

const SOBREMESAS = PRODUTOS_FICTICIOS.filter((p) => CATEGORIAS_FICTICIAS.find((c) => c.id === p.cat)?.nome === "Sobremesas").map((p) => p.nome);

test("a torta é a mais pedida junto, mas não aparece no Combina com", async ({ page }) => {
  // A premissa: a lista fictícia dos "mais pedidos juntos" tem a torta, logo depois da limonada.
  expect(COMBINA_FICTICIO.slice(0, 2)).toEqual([50, 40]);
  expect(SOBREMESAS).toContain("Fatia de torta Red Velvet");

  for (const quando of ["tarde", "noite"] as const) {
    await abrir(page, { quando });
    await irAoCardapio(page);
    await abrirProduto(page, "Cheddar E-MOTION Bacon");
    const combina = page.getByRole("region", { name: "Combina com" });
    await expect(combina.locator(".mini")).toHaveCount(3);
    await expect(combina).toContainText("Limonada suíça");
    await expect(combina).toContainText("Batata frita com queijo e bacon");
    await expect(combina).toContainText("Água mineral 500 ml");
    for (const nome of SOBREMESAS) await expect(combina.getByText(nome)).toHaveCount(0);
  }
});

test("nem na tela de uma sobremesa o Combina com sugere outra", async ({ page }) => {
  await abrir(page, { quando: "tarde" });
  await irAoCardapio(page);
  await abrirProduto(page, "Fatia de torta de chocolate");
  const combina = page.getByRole("region", { name: "Combina com" });
  await expect(combina.locator(".mini")).toHaveCount(3);
  for (const nome of SOBREMESAS) await expect(combina.getByText(nome)).toHaveCount(0);
});
