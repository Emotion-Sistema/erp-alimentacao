import { expect, test } from "@playwright/test";
import { abrir, irAoCardapio, irAoPix, pedirUmCheddar, tela } from "./ajudas";

/**
 * O Pix que o banco disse pago e não confirmou no prazo (revisões dos PRs 744 e seguinte), com a fonte fictícia (`?simular=pixincerto`):
 * nada real. A tela é a do "Não conseguimos confirmar o pagamento", com o texto do Pix; nunca "Nada foi cobrado" nem "Gerar novo
 * Pix". Sem tocar, a inatividade leva de volta ao início (a tela libera o totem).
 */
test("Pix sem confirmação: 'Não conseguimos confirmar', o texto do Pix, sem 'Nada foi cobrado' nem 'Gerar novo Pix'; volta ao início sozinha", async ({ page }) => {
  await abrir(page, { busca: "?simular=pixincerto" });
  await irAoCardapio(page);
  await pedirUmCheddar(page);
  await irAoPix(page);
  // O Pix de exemplo "responde" 9 s depois: sem confirmação.
  await page.clock.fastForward(11_000);
  await expect(page.getByRole("heading", { level: 1, name: "Não conseguimos confirmar o pagamento" })).toBeVisible();
  await expect(page.getByText("O banco não confirmou o Pix a tempo, e o pedido não foi feito.")).toBeVisible();
  await expect(page.getByText("Se o valor foi pago, ele volta sozinho.")).toBeVisible();
  await expect(page.getByText(/Nada foi cobrado/)).toHaveCount(0);
  await expect(page.getByText(/maquininha/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Gerar novo Pix" })).toHaveCount(0);
  await expect(page.locator(".acoes").getByRole("button", { name: "Chamar atendente" })).toBeVisible();
  if (process.env.FOTOS_TOTEM) await page.screenshot({ path: `${process.env.FOTOS_TOTEM}/pix-sem-confirmacao.png` });
  // Sem tocar: o aviso de inatividade e, logo depois, o início (o totem fica livre).
  await page.clock.fastForward(76_000);
  await expect(page.getByRole("alertdialog", { name: "Ainda está aí?" })).toBeVisible();
  // A contagem do aviso desce de segundo em segundo (runFor roda cada segundo).
  await page.clock.runFor(16_000);
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
  await expect(tela(page)).toHaveAttribute("data-tela", "descanso");
});
