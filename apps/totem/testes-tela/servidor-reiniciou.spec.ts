import { expect, test, type Page } from "@playwright/test";
import { ServidorImitado } from "./servidor-imitado";

/** O totem reinicia (ou a página recarrega) com o Pix aberto: quem pagou ainda vê a senha (defeito 11 da faxina). */
const descanso = (page: Page) => page.getByRole("button", { name: "Toque para começar o seu pedido" });
const guardado = (page: Page) => page.evaluate(() => ({ ...localStorage }));

test("reiniciou com o Pix aberto: volta ao mesmo Pix; paga, aparece a senha; e o aparelho esquece", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  // No aparelho, só a referência da cobrança.
  expect(await guardado(page)).toEqual({ erp_totem_cobranca: expect.stringMatching(/^\{"cobrancaId":"1","modo":"levar","em":\d+\}$/) });
  await s.reiniciar();
  await expect(s.tela("Pague com Pix")).toBeVisible();
  await expect(page.locator(".pix-valor")).toHaveText("R$ 30,00");
  await expect(page.getByRole("img", { name: "QR Code do Pix" })).toHaveCount(1);
  s.pagarNoBanco();
  await s.passar(3_000);
  await expect(page.getByLabel("Senha 047")).toBeVisible();
  await expect(page.locator(".pronto-info")).toContainText("Para levar");
  expect(s.cobrancas).toHaveLength(1);
  await s.passar(21_000);
  await expect(descanso(page)).toBeVisible();
  expect(await guardado(page)).toEqual({});
});

test("pagou enquanto o totem reiniciava, ou reiniciou com a senha na tela: aparece a senha", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.pagarNoBanco();
  await s.reiniciar();
  await expect(page.getByLabel("Senha 047")).toBeVisible();
  await s.reiniciar();
  await expect(page.getByLabel("Senha 047")).toBeVisible();
  await page.getByRole("button", { name: "Novo pedido" }).click();
  await expect(descanso(page)).toBeVisible();
  await s.reiniciar();
  await expect(descanso(page)).toBeVisible();
});

test("reiniciou sem servidor: fora do ar; o servidor volta, aparece a senha", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.foraDoAr = true;
  await s.reiniciar();
  await expect(s.tela("Este totem está fora do ar agora")).toBeVisible();
  s.pagarNoBanco();
  s.foraDoAr = false;
  await s.passar(16_000);
  await expect(page.getByLabel("Senha 047")).toBeVisible();
});

test("reiniciou e o Pix venceu ou o cliente cancela: nada cobrado, e o próximo cliente pede normalmente", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  await s.reiniciar();
  await expect(s.tela("Pague com Pix")).toBeVisible();
  s.cobrancas[0]!.estado = "vencido";
  await s.passar(3_000);
  await expect(s.tela("Pedido cancelado")).toBeVisible();
  await page.getByRole("button", { name: "Voltar ao início" }).click();
  await s.irAoPix();
  await s.reiniciar();
  await page.getByRole("button", { name: "‹ Trocar a forma de pagar" }).click();
  await expect(s.tela("Pedido cancelado")).toBeVisible();
  expect(s.cobrancas.map((c) => c.estado)).toEqual(["vencido", "cancelado"]);
  expect(await guardado(page)).toEqual({});
});

test("a senha de horas atrás não aparece para o próximo cliente", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.pagarNoBanco();
  await page.goto("about:blank");
  await page.clock.setSystemTime(new Date("2026-12-21T20:01:00-03:00"));
  await s.reiniciar();
  await expect(descanso(page)).toBeVisible();
  await expect.poll(() => guardado(page)).toEqual({});
});

const deAntes = (page: Page) => page.getByRole("alertdialog", { name: "Senha do pedido anterior" });

test("pago, reiniciou e a volta falhou: o Pagar mostra a senha de antes, não gera outro Pix, e o pedido novo continua", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.pagarNoBanco();
  s.falhasDaSituacao = 1;
  await s.reiniciar();
  await s.irAoPagamento();
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(deAntes(page)).toContainText("047");
  await expect(deAntes(page)).toContainText("retire no caixa");
  expect(s.cobrancas).toHaveLength(1);
  if (process.env.FOTOS_TOTEM) await page.screenshot({ path: `${process.env.FOTOS_TOTEM}/senha-de-antes.png` });
  await page.getByRole("button", { name: "Continuar o pedido" }).click();
  await expect(page.locator(".pagar-total")).toContainText("R$ 30,00");
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(s.tela("Pague com Pix")).toBeVisible();
  expect(s.cobrancas.map((c) => c.estado)).toEqual(["pago", "aguardando"]);
});

for (const falhas of [1, 2, 5])
  test(`pago e reiniciou, a volta falha ${falhas} vez(es): tenta de novo sozinha, também em "Onde você vai comer?"`, async ({ page }) => {
    const s = new ServidorImitado(page);
    await s.abrir();
    await s.irAoPix();
    s.pagarNoBanco();
    s.falhasDaSituacao = falhas;
    const antes = s.chamadas("pagamento/N");
    await s.reiniciar();
    await descanso(page).click();
    await expect(s.tela("Onde você vai comer?")).toBeVisible();
    // 5, 10, 20, 30 e 30 s: a 5ª tentativa sai aos 95 s (com o aviso de inatividade no meio, que o cliente responde).
    for (let t = 0; t < 100 && !(await page.getByLabel("Senha 047").isVisible()); t += 5) {
      await s.passar(5_000);
      const aqui = page.getByRole("button", { name: "Continuar", exact: true });
      if (await aqui.isVisible()) await aqui.click();
    }
    await expect(page.getByLabel("Senha 047")).toBeVisible();
    expect(s.chamadas("pagamento/N") - antes).toBe(falhas + 1);
    expect(s.cobrancas).toHaveLength(1);
  });

test("a senha de antes chega com o próximo cliente montando o pedido: aparece por cima, sai sozinha e o pedido continua", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.pagarNoBanco();
  s.falhasDaSituacao = 1;
  await s.reiniciar();
  await s.irAoProduto();
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await s.passar(6_000);
  await expect(deAntes(page)).toContainText("047");
  await s.passar(21_000);
  await expect(deAntes(page)).toHaveCount(0);
  await expect(page.locator(".barra")).toContainText("1 item");
  expect(await guardado(page)).toEqual({});
});

test("o próximo cliente desiste sem que a senha de antes tenha aparecido: ela não é esquecida, e aparece", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.pagarNoBanco();
  s.falhasDaSituacao = 1;
  await s.reiniciar();
  await s.irAoProduto();
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await page.getByRole("button", { name: "Recomeçar" }).click();
  await page.getByRole("button", { name: "Voltar ao início" }).click();
  await s.passar(6_000);
  await expect(page.getByLabel("Senha 047")).toBeVisible();
});

test("de antes pago e sem confirmar: o próximo não lê que o Pix dele foi pago; espera, vê a senha de antes e paga o seu", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.pagarNoBanco({ confirmar: false });
  s.falhasDaSituacao = 1;
  await s.reiniciar();
  await s.irAoPagamento();
  await page.getByRole("button", { name: /^Pix/ }).click();
  const aviso = page.locator(".aviso[role=alert]");
  await expect(aviso).toHaveText("O totem está conferindo o pagamento de um pedido anterior. Espere um instante ou peça no caixa.");
  await s.passar(11_000);
  await expect(aviso).toHaveText(/pedido anterior/);
  await expect(page.getByText("já foi pago")).toHaveCount(0);
  expect(s.cobrancas).toHaveLength(1);
  s.pagarNoBanco();
  await s.passar(6_000);
  await expect(deAntes(page)).toContainText("047");
  await page.getByRole("button", { name: "Continuar o pedido" }).click();
  await expect(aviso).toHaveCount(0);
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(s.tela("Pague com Pix")).toBeVisible();
  expect(s.cobrancas.map((c) => c.estado)).toEqual(["pago", "aguardando"]);
});

for (const [quando, hora, aparece] of [
  ["logo depois", "2026-12-21T19:50:00-03:00", true],
  ["horas depois", "2026-12-22T00:30:00-03:00", false],
] as const)
  test(`devolvido e reiniciou ${quando}: a devolução ${aparece ? "aparece" : "não aparece para o próximo cliente"}`, async ({ page }) => {
    const s = new ServidorImitado(page);
    await s.abrir();
    await s.irAoPix();
    s.cobrancas[0]!.estado = "devolvido";
    await page.goto("about:blank");
    await page.clock.setSystemTime(new Date(hora));
    await s.reiniciar();
    if (aparece) {
      await expect(s.tela("Não conseguimos fazer seu pedido")).toBeVisible();
      await page.getByRole("button", { name: "Encerrar" }).click();
    } else {
      await expect.poll(() => guardado(page)).toEqual({});
    }
    await expect(descanso(page)).toBeVisible();
    await expect.poll(() => guardado(page)).toEqual({});
  });
