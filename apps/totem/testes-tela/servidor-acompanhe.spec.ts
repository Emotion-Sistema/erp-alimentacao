import { expect, test } from "@playwright/test";
import { ServidorImitado } from "./servidor-imitado";

/**
 * O QR do "Acompanhe" na tela final com a fonte REAL (decisão 0076, adendo do totem), na tela de 1080 x 1920: o servidor dá a
 * imagem do link da loja só para a cobrança paga, e a tela mostra o QR de verdade (nunca o desenho de exemplo). Sem link, o
 * cartão não traz QR de verdade; a senha espera pelo QR no máximo 3 s.
 */
const QR_DE_VERDADE = "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=";
const FOTOS = process.env.FOTOS_TOTEM;

test("pago: a tela final mostra o QR do Acompanhe que o servidor deu (só a imagem do link)", async ({ page }) => {
  const s = new ServidorImitado(page);
  s.acompanheQr = QR_DE_VERDADE;
  await s.abrir();
  await s.irAoPix();
  s.pagarNoBanco();
  await s.passar(3_000);
  await expect(s.tela("Pedido confirmado!")).toBeVisible();
  const qr = page.getByRole("img", { name: "QR Code para acompanhar o pedido", exact: true });
  await expect(qr).toBeVisible();
  await expect(qr).toHaveAttribute("src", QR_DE_VERDADE);
  await expect(page.getByText("Acompanhe pelo celular")).toBeVisible();
  // Uma pergunta só pelo QR, e só depois do pago.
  expect(s.chamadas("pagamento/N/acompanhe")).toBe(1);
  if (FOTOS) await page.screenshot({ path: `${FOTOS}/acompanhe-tela-final.png` });
});

test("sem link (o servidor não dá: sem chave ou vencido): a senha aparece e nenhum QR de verdade do Acompanhe", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.pagarNoBanco();
  await s.passar(3_000);
  await expect(page.getByLabel("Senha 047")).toBeVisible();
  await expect(page.getByRole("img", { name: "QR Code para acompanhar o pedido", exact: true })).toHaveCount(0);
});
