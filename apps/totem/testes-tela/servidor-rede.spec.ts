import { expect, test } from "@playwright/test";
import { ServidorImitado } from "./servidor-imitado";

/** A rede e a demora no meio do Pix, com a fonte REAL (defeito 11 da faxina). */
const FORA = "Este totem está fora do ar agora";

test("a internet cai no Pix, o cliente paga, a internet volta: aparece a senha", async ({ page, context }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  await context.setOffline(true);
  await expect(s.tela(FORA)).toBeVisible();
  await expect(page.getByText("Já pagou com Pix? Espere aqui: a senha aparece quando a internet voltar.")).toBeVisible();
  s.pagarNoBanco();
  // Sem rede, nada muda.
  await s.passar(5_000);
  await expect(s.tela(FORA)).toBeVisible();
  await context.setOffline(false);
  await s.passar(3_000);
  await expect(s.tela("Pedido confirmado!")).toBeVisible();
  await expect(page.getByLabel("Senha 047")).toBeVisible();
  expect(s.cobrancas).toHaveLength(1);
});

test("a internet cai e volta sem pagar: volta ao mesmo Pix, com o pedido, e dá para pagar", async ({ page, context }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  await context.setOffline(true);
  await expect(s.tela(FORA)).toBeVisible();
  await context.setOffline(false);
  await s.passar(3_000);
  await expect(s.tela("Pague com Pix")).toBeVisible();
  await expect(page.locator(".pix-valor")).toHaveText("R$ 30,00");
  s.pagarNoBanco();
  await s.passar(3_000);
  await expect(page.getByLabel("Senha 047")).toBeVisible();
  await expect(page.locator(".resumo-mini")).toContainText("1× Cheddar");
  expect(s.cobrancas).toHaveLength(1);
});

test("o Pix vence com a internet caída: na volta, dá para gerar outro com o mesmo pedido", async ({ page, context }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  await context.setOffline(true);
  await expect(s.tela(FORA)).toBeVisible();
  s.cobrancas[0]!.estado = "vencido";
  await context.setOffline(false);
  await s.passar(3_000);
  await expect(s.tela("O tempo do Pix acabou")).toBeVisible();
  await page.getByRole("button", { name: "Gerar novo Pix" }).click();
  await expect(page.locator(".pix-valor")).toHaveText("R$ 30,00");
  expect(s.cobrancas.map((c) => c.estado)).toEqual(["vencido", "aguardando"]);
});

test("o Pix demora e o cliente recomeça: o Pix atrasado não abre e é cancelado; o próximo cliente paga o dele", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  let soltar = () => {};
  s.segurarPagar = new Promise((ok) => (soltar = ok));
  await s.irAoPix();
  await expect.poll(() => s.cobrancas.length).toBe(1);
  await page.getByRole("button", { name: "Recomeçar" }).click();
  await expect(s.tela("Pedido cancelado")).toBeVisible();
  await page.getByRole("button", { name: "Voltar ao início" }).click();
  soltar();
  await expect.poll(() => s.cobrancas[0]!.estado).toBe("cancelado");
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
  s.segurarPagar = null;
  await s.irAoPix();
  await expect(page.locator(".pix-valor")).toHaveText("R$ 30,00");
  expect(s.cobrancas.map((c) => c.estado)).toEqual(["cancelado", "aguardando"]);
});

test("o Pix demora e o cliente volta para mudar o pedido: o Pix do valor antigo não abre", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  let soltar = () => {};
  s.segurarPagar = new Promise((ok) => (soltar = ok));
  await s.irAoPix();
  await expect.poll(() => s.cobrancas.length).toBe(1);
  await page.getByRole("button", { name: "‹ Voltar" }).click();
  await page.getByRole("button", { name: "‹ Voltar ao pedido" }).click();
  await page.getByRole("button", { name: "Mais", exact: true }).click();
  soltar();
  await expect.poll(() => s.cobrancas[0]!.estado).toBe("cancelado");
  await expect(s.tela("Seu pedido")).toBeVisible();
  s.segurarPagar = null;
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Pular, só a senha" }).click();
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(page.locator(".pix-valor")).toHaveText("R$ 60,00");
  expect(s.abertas()).toHaveLength(1);
});

test("o Pix demora e o cliente muda o pedido e volta ao pagamento: o Pix do valor antigo não abre", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  let soltar = () => {};
  s.segurarPagar = new Promise((ok) => (soltar = ok));
  await s.irAoPix();
  await expect.poll(() => s.cobrancas.length).toBe(1);
  await page.getByRole("button", { name: "‹ Voltar" }).click();
  await page.getByRole("button", { name: "‹ Voltar ao pedido" }).click();
  await page.getByRole("button", { name: "Mais", exact: true }).click();
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Pular, só a senha" }).click();
  await expect(page.locator(".pagar-total")).toContainText("R$ 60,00");
  soltar();
  await expect.poll(() => s.cobrancas[0]!.estado).toBe("cancelado");
  await expect(s.tela("Como você quer pagar?")).toBeVisible();
});

test("a internet cai enquanto o Pix é gerado: na volta, o Pix aparece", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  let soltar = () => {};
  s.segurarPagar = new Promise((ok) => (soltar = ok));
  await s.irAoPix();
  await expect.poll(() => s.cobrancas.length).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(s.tela(FORA)).toBeVisible();
  soltar();
  await expect(page.getByText("Já pagou com Pix?")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await s.passar(3_000);
  await expect(s.tela("Pague com Pix")).toBeVisible();
  expect(s.cobrancas.map((c) => c.estado)).toEqual(["aguardando"]);
});

test("o totem é revogado no meio do Pix: sai da tela do Pix para 'fora do ar', sem ficar preso", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  // Passa dos 5 s em que o cardápio lido ainda serve.
  await s.passar(6_000);
  s.revogado = true;
  await s.passar(3_000);
  await expect(s.tela(FORA)).toBeVisible();
  await expect(page.getByText("Já pagou com Pix?")).toHaveCount(0);
});

for (const [nome, estado, titulo] of [
  ["a senha", "pago", "Pedido confirmado!"],
  ["a devolução", "devolvido", "Não conseguimos fazer seu pedido"],
] as const)
  test(`${nome} na tela e a internet pisca (duas vezes): a tela fica e o tempo normal dela segue`, async ({ page, context }) => {
    const s = new ServidorImitado(page);
    await s.abrir();
    await s.irAoPix();
    s.cobrancas[0]!.estado = estado;
    await s.passar(3_000);
    await expect(s.tela(titulo)).toBeVisible();
    for (let i = 0; i < 2; i++) {
      await context.setOffline(true);
      await s.passar(2_000);
      await expect(s.tela(titulo)).toBeVisible();
      await context.setOffline(false);
      await s.passar(2_000);
      await expect(s.tela(titulo)).toBeVisible();
    }
    if (estado === "pago") await expect(page.getByLabel("Senha 047")).toBeVisible();
    // 8 s já passaram: os 20 s da senha (ou o aviso de 75 s da devolução) não recomeçaram com a queda.
    if (estado === "pago") {
      await s.passar(13_000);
      await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
    } else {
      await s.passar(68_000);
      await expect(page.getByRole("alertdialog", { name: "Ainda está aí?" })).toBeVisible();
    }
  });

test("a senha na tela e a internet não volta: acabou o tempo da senha, fora do ar; a internet volta, descanso", async ({ page, context }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.pagarNoBanco();
  await s.passar(3_000);
  await expect(page.getByLabel("Senha 047")).toBeVisible();
  await context.setOffline(true);
  await s.passar(21_000);
  await expect(s.tela(FORA)).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
});

test("a resposta do Pagar se perde e o cliente recomeça, duas vezes: as cobranças são canceladas e o próximo paga", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  for (let i = 1; i <= 2; i++) {
    s.perderPagar = true;
    s.segurarPagar = Promise.resolve();
    await s.irAoPix();
    await expect(page.locator(".aviso[role=alert]")).toHaveText("Sem resposta agora. Tente de novo.");
    s.perderPagar = false;
    s.segurarPagar = null;
    await page.getByRole("button", { name: "Recomeçar" }).click();
    await page.getByRole("button", { name: "Voltar ao início" }).click();
    await expect.poll(() => s.cobrancas.map((c) => c.estado)).toEqual(Array(i).fill("cancelado"));
  }
  await s.irAoPix();
  expect(s.abertas()).toHaveLength(1);
  expect(s.cobrancas).toHaveLength(3);
});
