import { expect, test, type Page } from "@playwright/test";
import { pararORelogio } from "./ajudas";
import { ServidorImitado } from "./servidor-imitado";

/** O totem reinicia (ou a página recarrega) com o Pix aberto: quem pagou ainda vê a senha (defeito 11 da faxina). */
const descanso = (page: Page) => page.getByRole("button", { name: "Toque para começar o seu pedido" });
/** O que o aparelho guardou da cobrança (sem a marca de que o armazenamento já foi usado, H277). */
const guardado = (page: Page) =>
  page.evaluate(() => Object.fromEntries(Object.entries({ ...localStorage }).filter(([k]) => k !== "erp_totem_aparelho")));

test("reiniciou com o Pix aberto: volta ao mesmo Pix; paga, aparece a senha; e o aparelho esquece", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  // No aparelho, só a referência da cobrança.
  expect(await guardado(page)).toEqual({ erp_totem_cobranca: expect.stringMatching(/^\{"cobrancaId":"1","modo":"levar","venceEm":"[^"]+"\}$/) });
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

const deAntes = (page: Page) => page.getByRole("alertdialog", { name: "Senha do pedido anterior" });

test("pago, reiniciou e a volta falhou: o Pagar mostra a senha de antes, não gera outro Pix, e o pedido novo continua", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  // O relógio para antes do pagamento: a nova tentativa da volta (5 s) só sai quando o teste mandar. Correndo sozinho, com a
  // máquina lenta, ela chegava enquanto o teste ia ao Pagar, e a senha aparecia antes do toque no Pix (falha de 29/12).
  await pararORelogio(page);
  s.pagarNoBanco();
  s.falhasDaSituacao = 1;
  await s.reiniciar();
  // A primeira pergunta da volta sai num setTimeout(0) (pix.ts): o relógio anda 1 ms por vez até ela falhar, longe dos 5 s.
  await expect.poll(async () => (await page.clock.runFor(1), s.falhasDaSituacao)).toBe(0);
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
  // Como no teste "pago, reiniciou e a volta falhou": o relógio só anda no teste. Correndo sozinho, com a máquina lenta, a consulta
  // do Pix (2 s) achava o pagamento antes do reinício e gastava a falha da volta, e a senha vinha na tela cheia, não por cima do
  // pedido (falha de 29/12).
  await pararORelogio(page);
  s.pagarNoBanco();
  s.falhasDaSituacao = 1;
  await s.reiniciar();
  await expect.poll(async () => (await page.clock.runFor(1), s.falhasDaSituacao)).toBe(0);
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
  // Como no teste "pago, reiniciou e a volta falhou": o relógio só anda no teste, e a senha de antes não aparece antes de a
  // pessoa desistir (com a máquina lenta, ela vinha por cima do "Voltar ao início" e o toque não chegava; falha de 29/12).
  await pararORelogio(page);
  s.pagarNoBanco();
  s.falhasDaSituacao = 1;
  await s.reiniciar();
  await expect.poll(async () => (await page.clock.runFor(1), s.falhasDaSituacao)).toBe(0);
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

const antiga = (page: Page, titulo: string) => page.getByRole("alertdialog", { name: titulo });
for (const [estado, minutos, titulo] of [
  ["pago", 31, "Alguém pagou e não viu a senha"],
  ["devolvido", 46, "Um pedido pago não pôde ser feito"],
] as const)
  test(`${estado} e o totem só volta muito depois: não aparece no descanso, e quem vai pagar é avisado antes de gerar outro Pix`, async ({ page }) => {
    const s = new ServidorImitado(page);
    await s.abrir();
    await s.irAoPix();
    s.cobrancas[0]!.estado = estado;
    s.agora += minutos * 60_000;
    await s.reiniciar();
    await expect.poll(() => s.pedidos.at(-1)!.rota).not.toBe("pagar");
    await s.irAoPagamento();
    await expect(page.getByText("047")).toHaveCount(0);
    await page.getByRole("button", { name: /^Pix/ }).click();
    await expect(antiga(page, titulo)).toContainText("É seu? Procure o caixa antes de pagar outro.");
    // Sem a senha nem o número: quem está ali pode ser outro.
    await expect(antiga(page, titulo)).not.toContainText(/047|701/);
    expect(s.cobrancas).toHaveLength(1);
    await page.getByRole("button", { name: "Continuar o pedido" }).click();
    await page.getByRole("button", { name: /^Pix/ }).click();
    await expect(s.tela("Pague com Pix")).toBeVisible();
    expect(s.cobrancas.map((c) => c.estado)).toEqual([estado, "aguardando"]);
  });

for (const [estado, minutos, titulo] of [
  ["pago", 180, "Alguém pagou e não viu a senha"],
  ["devolvido", 180, "Um pedido pago não pôde ser feito"],
] as const)
  test(`${estado} com o Pix aberto e o servidor fora por 3 horas: só o aviso, sem a senha; sem ninguém ler, o próximo Pagar avisa de novo`, async ({ page }) => {
    const s = new ServidorImitado(page);
    await s.abrir();
    await s.irAoPix();
    s.foraDoAr = true;
    await s.passar(4_000);
    s.cobrancas[0]!.estado = estado;
    s.agora += minutos * 60_000;
    s.foraDoAr = false;
    await s.passar(4_000);
    await expect(antiga(page, titulo)).toContainText("É seu? Procure o caixa");
    await expect(page.locator("body")).not.toContainText(/047|701/);
    // Sai sozinho, e o descanso não mostra nada.
    await s.passar(22_000);
    await expect(antiga(page, titulo)).toHaveCount(0);
    await s.irAoPagamento();
    await page.getByRole("button", { name: /^Pix/ }).click();
    await expect(antiga(page, titulo)).toBeVisible();
    expect(s.cobrancas).toHaveLength(1);
    await page.getByRole("button", { name: "Continuar o pedido" }).click();
    await page.getByRole("button", { name: /^Pix/ }).click();
    await expect(s.tela("Pague com Pix")).toBeVisible();
    expect(s.cobrancas.map((c) => c.estado)).toEqual([estado, "aguardando"]);
  });

test("servidor fora por 3 horas e a loja já fechou na volta: o aviso sai sozinho e o próximo Pagar, com a loja aberta, avisa de novo", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.foraDoAr = true;
  await s.passar(4_000);
  s.pagarNoBanco();
  s.agora += 180 * 60_000;
  s.aberta = false;
  s.foraDoAr = false;
  await s.passar(4_000);
  const aviso = antiga(page, "Alguém pagou e não viu a senha");
  await expect(aviso).toBeVisible();
  await s.passar(22_000);
  await expect(aviso).toHaveCount(0);
  s.aberta = true;
  await s.reiniciar();
  await s.irAoPagamento();
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(aviso).toBeVisible();
  expect(s.cobrancas).toHaveLength(1);
});

test("servidor fora por 20 minutos com o Pix pago: quem espera ainda vê a senha", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.foraDoAr = true;
  await s.passar(4_000);
  s.pagarNoBanco();
  s.agora += 20 * 60_000;
  s.foraDoAr = false;
  await s.passar(4_000);
  await expect(page.getByText("047").first()).toBeVisible();
});

test("\"Sou eu\" da Ana responde depois que ela saiu e a Bia chegou: a tela continua perguntando \"Você é Bia?\"", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: /Tenho o app/ }).click();
  s.conta = { primeiroNome: "Ana", pontos: 320, confirmada: false };
  await s.passar(4_000);
  let soltar = () => {};
  s.segurarSouEu = new Promise((ok) => (soltar = ok));
  const ana = page.getByRole("alertdialog", { name: "Você é Ana?" });
  await ana.getByRole("button", { name: "Sou eu", exact: true }).click();
  await ana.getByRole("button", { name: "Não sou eu" }).click();
  await expect.poll(() => s.conta).toBeNull();
  s.conta = { primeiroNome: "Bia", pontos: 10, confirmada: false };
  await s.passar(4_000);
  const bia = page.getByRole("alertdialog", { name: "Você é Bia?" });
  await expect(bia).toBeVisible();
  soltar();
  await s.passar(2_000);
  await expect(bia).toBeVisible();
  await expect(page.getByText("Ana")).toHaveCount(0);
  await bia.getByRole("button", { name: "Sou eu", exact: true }).click();
  await expect(page.getByRole("region", { name: "Conta do app conectada" })).toContainText("Olá, Bia!");
});

test("devolvido e reiniciou logo depois: a devolução aparece, e o aparelho esquece quando ela sai", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.cobrancas[0]!.estado = "devolvido";
  await s.reiniciar();
  await expect(s.tela("Não conseguimos fazer seu pedido")).toBeVisible();
  await page.getByRole("button", { name: "Encerrar" }).click();
  await expect(descanso(page)).toBeVisible();
  await expect.poll(() => guardado(page)).toEqual({});
});

const HORA = 60 * 60_000;
for (const [nome, erroDoRelogio] of [
  ["1 h adiantado", HORA],
  ["1 dia adiantado", 24 * HORA],
  ["1 h atrasado", -HORA],
  ["1 dia atrasado", -24 * HORA],
] as const)
  test(`relógio do aparelho ${nome}: o Pix conta 15 minutos, e quem pagou vê a senha depois de reiniciar`, async ({ page }) => {
    const s = new ServidorImitado(page);
    await s.abrir({ erroDoRelogio });
    // O turno do descanso é o da hora do servidor.
    await expect(page.getByText("Noite – Conheça nossos hambúrgueres e porções")).toBeVisible();
    await s.irAoPix();
    await expect(page.getByText(/^Vence em 1(5:00|4:5\d)$/)).toBeVisible();
    await s.reiniciar();
    await expect(page.getByText(/^Vence em 1(5:00|4:[45]\d)$/)).toBeVisible();
    s.pagarNoBanco();
    await s.reiniciar();
    await expect(page.getByLabel("Senha 047")).toBeVisible();
    expect(s.cobrancas).toHaveLength(1);
  });

for (const erroDoRelogio of [HORA + 7 * 60_000, -HORA])
  test(`relógio do aparelho ${erroDoRelogio / 60_000} min errado: "previsto para" é a hora do servidor`, async ({ page }) => {
    const s = new ServidorImitado(page);
    await s.abrir({ erroDoRelogio });
    await s.irAoProduto();
    await page.getByRole("button", { name: /^Adicionar · / }).click();
    await page.getByRole("button", { name: /Ver pedido/ }).click();
    await expect(page.locator(".previsao")).toContainText("previsto para 19:50");
  });

test("a senha de antes chega com a conta do próximo cliente ligada: aparece por cima, e a conta dele continua, com os pontos", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  // O relógio para ANTES do pagamento e só anda quando o teste manda (até a senha aparecer). Correndo sozinho, com a máquina lenta:
  // a consulta do Pix (2 s) podia achar o pagamento antes do reinício e gastar a falha da volta; e a nova tentativa da volta (5 s)
  // podia chegar antes de a Bia conectar. Nos dois casos a senha não vinha por cima (falhas de 29/12).
  await pararORelogio(page);
  s.pagarNoBanco();
  s.falhasDaSituacao = 1;
  await s.reiniciar();
  // A primeira pergunta da volta sai num setTimeout(0) (pix.ts): o relógio anda 1 ms por vez até ela falhar, longe dos 5 s.
  await expect.poll(async () => (await page.clock.runFor(1), s.falhasDaSituacao)).toBe(0);
  await descanso(page).click();
  await page.getByRole("region", { name: "Tem o app?" }).getByRole("button", { name: "Tenho o app" }).click();
  s.conta = { primeiroNome: "Bia", pontos: 90, confirmada: false };
  await s.passar(3_000);
  await page.getByRole("alertdialog", { name: "Você é Bia?" }).getByRole("button", { name: "Sou eu", exact: true }).click();
  await expect(page.getByRole("region", { name: "Conta do app conectada" })).toBeVisible();
  await s.passar(6_000);
  await expect(deAntes(page)).toContainText("047");
  await page.clock.resume();
  await page.getByRole("button", { name: "Continuar o pedido" }).click();
  await expect(page.getByRole("region", { name: "Conta do app conectada" })).toContainText("Olá, Bia!");
  await page.getByRole("button", { name: /^Levar/ }).click();
  await page.locator(".produto", { hasText: "Cheddar" }).first().click();
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await expect(page.locator(".pontos-do-pedido")).toHaveText("Você ganha 30 pontos quando o pedido for pago.");
});

test("reiniciou com a conta ligada: a conta sai, e o Pix de antes volta sem o nome de ninguém", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  s.conta = { primeiroNome: "Ana", pontos: 320, confirmada: true };
  await s.irAoPix();
  await s.reiniciar();
  await expect(s.tela("Pague com Pix")).toBeVisible();
  await s.passar(6_000);
  await expect(page.getByText("Ana")).toHaveCount(0);
  expect(s.conta).toBeNull();
});
