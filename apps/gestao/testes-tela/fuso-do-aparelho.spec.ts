import { expect, test } from "@playwright/test";
import { consultar, entrar } from "./ajudas";

/**
 * O aparelho com o fuso errado (faxina, item 23): as telas mostram sempre a hora da loja (São Paulo), nunca a do aparelho.
 * Com o navegador no fuso certo e em Tóquio (12 horas à frente: a hora errada é inconfundível).
 */
for (const fuso of ["America/Sao_Paulo", "Asia/Tokyo"]) {
  test.describe(`aparelho em ${fuso}`, () => {
    test.use({ timezoneId: fuso });

    test("o relógio do topo e a retirada do iFood mostram a hora da loja", async ({ page }) => {
      await entrar(page, "caixa");
      await page.goto("/caixa/motoboys");

      // O relógio do topo: a hora de São Paulo de agora (ou a do minuto seguinte, se virar no meio da conferência).
      const naLoja = (soma: number) => consultar(`SELECT to_char((now() + interval '${soma} minutes') AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI')`);
      const antes = [naLoja(-1), naLoja(0)];
      const relogio = await page.locator(".relogio b").textContent();
      expect([...antes, naLoja(0), naLoja(1)]).toContain(relogio);

      // Um registro gravado agora: a hora da lista é a do banco, no fuso da loja.
      const caixa = page.getByTestId("retiradas-ifood");
      const codigo = `FU${Date.now().toString(36).slice(-6).toUpperCase()}`;
      await caixa.getByLabel("Código do pedido no iFood").fill(codigo);
      await caixa.getByLabel("Quem retirou").fill("Entregador de teste");
      await caixa.getByRole("button", { name: "Registrar a retirada" }).click();
      const linha = caixa.getByRole("listitem").filter({ hasText: codigo });
      await expect(linha).toBeVisible();
      const gravado = consultar(`SELECT to_char(em AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI') FROM entrega_ifood_retirada WHERE codigo = '${codigo}'`);
      await expect(linha).toContainText(`às ${gravado} `);
    });
  });
}
