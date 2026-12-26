import { expect, test, type Page } from "@playwright/test";
import { ServidorImitado } from "./servidor-imitado";

/** O Pix com a fonte REAL (defeito 10 da faxina): nunca duas cobranças, e quem pagou sempre vê a senha. */

const pronto = async (s: ServidorImitado, page: Page) => {
  await expect(s.tela("Pedido confirmado!")).toBeVisible();
  await expect(page.getByLabel("Senha 047")).toBeVisible();
  await expect(page.getByText("Nada foi cobrado")).toHaveCount(0);
};

test("trocar a forma de pagar e voltar ao Pix: outra cobrança, com a primeira cancelada", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  await page.getByRole("button", { name: "‹ Trocar a forma de pagar" }).click();
  await expect(s.tela("Como você quer pagar?")).toBeVisible();
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(s.tela("Pague com Pix")).toBeVisible();
  expect(s.cobrancas.map((c) => c.estado)).toEqual(["cancelado", "aguardando"]);
  s.pagarNoBanco();
  await s.passar(3_000);
  await pronto(s, page);
});

test("o Pix venceu: Gerar novo Pix gera, mesmo com dois toques seguidos (uma cobrança só)", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.cobrancas[0]!.estado = "vencido";
  await s.passar(3_000);
  await expect(s.tela("O tempo do Pix acabou")).toBeVisible();
  await page.getByRole("button", { name: "Gerar novo Pix" }).evaluate((b: HTMLButtonElement) => (b.click(), b.click()));
  await expect(s.tela("Pague com Pix")).toBeVisible();
  expect(s.cobrancas.map((c) => c.estado)).toEqual(["vencido", "aguardando"]);
  expect(s.chamadas("pagar")).toBe(2);
});

for (const botao of ["Cancelar pedido", "Recomeçar", "‹ Trocar a forma de pagar"])
  test(`já pago e confirmado, e o cliente toca em "${botao}": aparece a senha`, async ({ page }) => {
    const s = new ServidorImitado(page);
    await s.abrir();
    await s.irAoPix();
    s.pagarNoBanco();
    await page.getByRole("button", { name: botao }).click();
    await pronto(s, page);
    expect(s.cobrancas).toHaveLength(1);
  });

for (const botao of ["Cancelar pedido", "Recomeçar", "‹ Trocar a forma de pagar"])
  test(`já pago no banco, falta a confirmação, e o cliente toca em "${botao}": espera na tela e a senha aparece`, async ({ page }) => {
    const s = new ServidorImitado(page);
    await s.abrir();
    await s.irAoPix();
    s.pagarNoBanco({ confirmar: false });
    await page.getByRole("button", { name: botao }).click();
    await expect(page.getByRole("alert").filter({ hasText: "O Pix deste pedido já foi pago" })).toBeVisible();
    await expect(s.tela("Pague com Pix")).toBeVisible();
    s.pagarNoBanco();
    await s.passar(3_000);
    await pronto(s, page);
    expect(s.cobrancas).toHaveLength(1);
  });

test("não deu para cancelar (sem resposta): continua no Pix, sem dizer que nada foi cobrado; depois cancela", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.cancelarSemRede = true;
  await page.getByRole("button", { name: "Cancelar pedido" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Não deu para cancelar agora. Tente de novo. Se você já pagou, espere a senha aqui." })).toBeVisible();
  await expect(s.tela("Pague com Pix")).toBeVisible();
  await page.getByRole("button", { name: "‹ Trocar a forma de pagar" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Não deu para cancelar agora" })).toBeVisible();
  // O aviso cabe na tela: os botões continuam inteiros à vista.
  await expect(page.getByRole("button", { name: "Cancelar pedido" })).toBeInViewport({ ratio: 1 });
  if (process.env.FOTOS_TOTEM) await page.screenshot({ path: `${process.env.FOTOS_TOTEM}/pix-sem-cancelar.png` });
  await expect(s.tela("Pague com Pix")).toBeVisible();
  s.cancelarSemRede = false;
  await page.getByRole("button", { name: "Cancelar pedido" }).click();
  await expect(s.tela("Pedido cancelado")).toBeVisible();
  expect(s.cobrancas.map((c) => c.estado)).toEqual(["cancelado"]);
});

test("saiu da tela do Pix (Tenho o app) e pagou: aparece a senha", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  await page.getByRole("button", { name: "Tenho o app" }).click();
  await expect(s.tela("Onde você vai comer?")).toBeVisible();
  s.pagarNoBanco();
  await s.passar(3_000);
  await pronto(s, page);
});

test("saiu da tela do Pix sem pagar e paga de novo: a cobrança de antes é cancelada primeiro", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  await page.getByRole("button", { name: "Tenho o app" }).click();
  await page.getByRole("button", { name: /^Levar/ }).click();
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await page.getByRole("button", { name: "Mais", exact: true }).click();
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Pular, só a senha" }).click();
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(page.locator(".pix-valor")).toHaveText("R$ 60,00");
  expect(s.cobrancas.map((c) => c.estado)).toEqual(["cancelado", "aguardando"]);
});

test("acabou o tempo com o pedido já pago (fora da tela do Pix): aparece a senha, não o descanso", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  await page.getByRole("button", { name: "Tenho o app" }).click();
  await s.page.clock.fastForward(76_000);
  await expect(page.getByRole("alertdialog", { name: "Ainda está aí?" })).toBeVisible();
  s.pagarNoBanco();
  await page.getByRole("alertdialog").getByRole("button", { name: "Recomeçar" }).click();
  await pronto(s, page);
});

test("com o Pix aberto, 'Levar' não troca para 'Comer aqui': a senha diz como o pedido foi gravado", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  const modo = page.getByRole("button", { name: "Levar", exact: true });
  await expect(modo).toBeDisabled();
  // Nem saindo da tela do Pix e escolhendo outra coisa no caminho.
  await page.getByRole("button", { name: "Tenho o app" }).click();
  await page.getByRole("button", { name: /^Comer aqui/ }).click();
  await expect(page.getByRole("navigation", { name: "Categorias" })).toBeVisible();
  s.pagarNoBanco();
  await s.passar(3_000);
  await expect(page.locator(".pronto-info")).toContainText("Para levar");
  await expect(page.locator(".pronto-info")).toContainText("retire no caixa");
  expect(s.pedidos.find((p) => p.rota === "pagar")!.corpo!.modo).toBe("levar");
});

test("saiu do Pix pelo 'Trocar a forma de pagar': a cobrança é cancelada e aí dá para trocar para 'Comer aqui'", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  await page.getByRole("button", { name: "‹ Trocar a forma de pagar" }).click();
  await expect(s.tela("Como você quer pagar?")).toBeVisible();
  await page.getByRole("button", { name: "Levar: toque para trocar" }).click();
  await expect(page.locator(".pagar-total")).toContainText("R$ 30,00");
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(s.tela("Pague com Pix")).toBeVisible();
  s.pagarNoBanco();
  await s.passar(3_000);
  await expect(page.locator(".pronto-info")).toContainText("Comer aqui");
  expect(s.cobrancas.map((c) => c.estado)).toEqual(["cancelado", "pago"]);
});

test("com o Pix aberto, um toque em 'Levar' que já vinha a caminho não troca nada (a trava não é só o botão desligado)", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  // Chama a ação do botão direto, como um toque que passou antes de ele desligar.
  await page.getByRole("button", { name: "Levar", exact: true }).evaluate((b) => {
    const props = Object.entries(b).find(([k]) => k.startsWith("__reactProps"))![1] as { onClick: () => void };
    props.onClick();
  });
  await s.passar(1_000);
  await expect(page.getByRole("button", { name: "Levar", exact: true })).toBeVisible();
  await expect(page.getByText("Agora é para comer aqui")).toHaveCount(0);
});
