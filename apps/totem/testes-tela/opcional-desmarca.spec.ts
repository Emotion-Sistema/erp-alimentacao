import { expect, test } from "@playwright/test";
import { ServidorImitado } from "./servidor-imitado";

test("fonte real: o adicional opcional de até 1 desmarca no segundo toque, sai do preço e não vai no pedido (defeito 14)", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoProduto();
  const bacon = page.getByRole("button", { name: /^Bacon/ });
  await bacon.click();
  await expect(bacon).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Adicionar · R$ 35,00" })).toBeVisible();
  await bacon.click();
  await expect(bacon).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Adicionar · R$ 30,00" }).click();
  await expect.poll(() => s.chamadas("revisar")).toBeGreaterThan(0);
  const itens = s.pedidos.find((p) => p.rota === "revisar")!.corpo!.itens as Record<string, unknown>[];
  expect(itens[0]).not.toHaveProperty("escolha");
});
