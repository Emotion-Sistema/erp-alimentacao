import { expect, test } from "@playwright/test";
import { ServidorImitado } from "./servidor-imitado";

/**
 * A tela final com a fonte REAL (H200, decisão 0066): o servidor ainda não manda o QR da nota nem o do acompanhe (nulos).
 * Nulo = nada na tela: nenhum QR de exemplo (desenho que não lê nada) e nenhum botão que ainda não funciona (WhatsApp, e-mail,
 * imprimir: falta contador, impressora e canal de mensagem). Ficam a senha, a previsão e o "Novo pedido". Tela 1080 x 1920.
 */
test("fonte real com os QR nulos: senha e previsão, sem QR de exemplo e sem WhatsApp, e-mail nem imprimir", async ({
  page,
}) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.pagarNoBanco();
  await s.passar(3_000);

  const pronto = page.locator(".tela--pronto");
  await expect(s.tela("Pedido confirmado!")).toBeVisible();
  await expect(page.getByLabel("Senha 047")).toBeVisible();
  await expect(page.getByText("Fica pronto por volta de")).toBeVisible();
  await expect(
    page.getByText("Quando ficar pronto, retire no caixa"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Novo pedido" }),
  ).toBeInViewport();
  // A fonte real não tem a marca "Dados de exemplo".
  await expect(page.getByText("Dados de exemplo")).toHaveCount(0);

  await expect(pronto.locator("[data-qr-exemplo]")).toHaveCount(0);
  await expect(pronto.locator(".qr")).toHaveCount(0);
  await expect(pronto.getByText(/QR Code/)).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Seu comprovante" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Acompanhe pelo celular" }),
  ).toHaveCount(0);
  for (const b of [/WhatsApp/, /e-mail/, /Imprimir/])
    await expect(pronto.getByRole("button", { name: b })).toHaveCount(0);
  await expect(pronto).not.toContainText(/WhatsApp|e-mail|Imprimir|Em breve/);
});

test("a montagem de exemplo diz no cabeçalho que é a fictícia (a homologação confere o valor 'servidor', H201)", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator('meta[name="erp-totem-fonte"]')).toHaveAttribute(
    "content",
    "ficticia",
  );
});
