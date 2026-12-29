import { expect, test, type Page } from "@playwright/test";
import { pararORelogio } from "./ajudas";
import { ServidorImitado } from "./servidor-imitado";

/**
 * O desconto e a troca de pontos do totem quando algo dá errado no meio (fonte real, respostas imitadas): a conta que sai pelo
 * celular, o Pix que vence com a confirmação já usada e os 2 números que chegam atrasados.
 */
const bloco = (page: Page) => page.getByRole("region", { name: "Desconto e pontos da sua conta" });
const premio = (page: Page) => bloco(page).getByRole("button", { name: /Café do Clube/ });
const total = (page: Page) => page.locator(".contas dd.total");
const verPedido = async (page: Page) => {
  await page.getByRole("button", { name: /^Levar/ }).first().click();
  await page.getByRole("button", { name: /Ver pedido/ }).click();
};

async function entrar(s: ServidorImitado, primeiroNome: string) {
  const { page } = s;
  await page.getByRole("button", { name: "Tenho o app" }).click();
  await expect(page.getByRole("region", { name: "Conectar com o app" })).toBeVisible();
  s.conta = { primeiroNome, pontos: 300, confirmada: false };
  await s.passar(3_000);
  await page.getByRole("alertdialog", { name: `Você é ${primeiroNome}?` }).getByRole("button", { name: "Sou eu", exact: true }).click();
  await expect(page.getByRole("region", { name: "Conta do app conectada" })).toBeVisible();
}
/** A Ana conectada, com um item, em "Seu pedido". */
async function comAna(page: Page): Promise<ServidorImitado> {
  const s = new ServidorImitado(page);
  s.clube = true;
  await s.abrir();
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await entrar(s, "Ana");
  await page.getByRole("button", { name: /^Levar/ }).click();
  await page.locator(".produto", { hasText: "Cheddar" }).first().click();
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await expect(bloco(page)).toBeVisible();
  return s;
}
async function seguir(page: Page) {
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Pular, só a senha" }).click();
}
const aoSeuPedido = async (page: Page) => {
  await page.getByRole("button", { name: "‹ Voltar", exact: true }).click();
  await page.getByRole("button", { name: "‹ Voltar ao pedido" }).click();
};
async function confirmar(s: ServidorImitado, comDesconto = "R$ 28,50") {
  await bloco(s.page).getByRole("button", { name: "Confirmar no celular" }).click();
  await expect(s.page.getByTestId("digitos-do-totem")).toHaveText("47");
  s.confirmacoes.at(-1)!.estado = "autorizada";
  await s.passar(3_000);
  await expect(bloco(s.page)).toContainText("Confirmado no seu celular");
  await expect(total(s.page)).toHaveText(comDesconto);
}

test("a conta sai pelo celular com o prêmio já confirmado: o pedido segue sem ele, no preço cheio, e não passa para a conta seguinte", async ({ page }) => {
  const s = await comAna(page);
  // O relógio só anda no `passar`: o aviso "Sua conta saiu" fica 2,2 s, e a conta é conferida de 5 em 5 s. Com o relógio correndo
  // sozinho e a máquina lenta, o aviso já tinha sumido quando o teste olhava (falha de 29/12). Agora o tempo anda de 1 em 1 s até
  // a conferência seguinte mostrar o aviso.
  await pararORelogio(page);
  await premio(page).click();
  await confirmar(s);
  s.conta = null;
  const saiu = page.getByRole("status").filter({ hasText: "Sua conta saiu deste totem" });
  for (let t = 0; t < 10 && !(await saiu.isVisible()); t++) await s.passar(1_000);
  await expect(saiu).toBeVisible();
  await expect(total(page)).toHaveText("R$ 30,00");
  await expect(page.getByRole("button", { name: "Continuar" })).toBeEnabled();
  await entrar(s, "Bia");
  await verPedido(page);
  await expect(premio(page)).toHaveAttribute("aria-pressed", "false");
  await expect(total(page)).toHaveText("R$ 30,00");
  expect(s.pedidos.filter((p) => p.rota === "revisar").at(-1)!.corpo).not.toHaveProperty("autorizacaoId");
});

for (const comPremio of [true, false])
  test(`o Pix vence com a confirmação já usada (${comPremio ? "com prêmio" : "só o desconto"}): "Gerar novo Pix" volta ao pedido para confirmar de novo, sem cobrar o preço cheio`, async ({ page }) => {
    const s = await comAna(page);
    if (comPremio) await premio(page).click();
    await confirmar(s);
    const pagar = async () => {
      await seguir(page);
      await page.getByRole("button", { name: /^Pix/ }).click();
      await expect(page.locator(".pix-valor")).toHaveText("R$ 28,50");
    };
    await pagar();
    s.cobrancas[0]!.estado = "vencido";
    await s.passar(3_000);
    await expect(s.tela("O tempo do Pix acabou")).toBeVisible();
    await page.getByRole("button", { name: "Gerar novo Pix" }).click();
    await expect(s.tela("Seu pedido")).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "Esta confirmação do celular já foi usada" })).toBeVisible();
    expect(s.cobrancas).toHaveLength(1);
    await confirmar(s);
    await expect(page.locator(".aviso[role=alert]")).toHaveCount(0);
    await pagar();
    expect(s.cobrancas.map((c) => [c.estado, c.valor])).toEqual([["vencido", 2850], ["aguardando", 2850]]);
  });

test("os 2 números chegam depois de o pedido mudar ou de a conta sair: não aparecem", async ({ page }) => {
  const s = await comAna(page);
  const atrasar = () => {
    let soltar = () => {};
    s.segurarConfirmacao = new Promise<void>((ok) => (soltar = ok));
    return () => {
      soltar();
      s.segurarConfirmacao = null;
    };
  };
  let soltar = atrasar();
  await bloco(page).getByRole("button", { name: "Confirmar no celular" }).click();
  await premio(page).click();
  await expect(premio(page)).toHaveAttribute("aria-pressed", "true");
  soltar();
  await page.waitForTimeout(300);
  await expect(page.getByTestId("digitos-do-totem")).toHaveCount(0);
  await premio(page).click();
  // Agora a Ana sai, e a Bia entra com o mesmo carrinho.
  soltar = atrasar();
  await bloco(page).getByRole("button", { name: "Confirmar no celular" }).click();
  await page.getByRole("button", { name: "Conta de Ana: toque para sair" }).click();
  await page.getByRole("dialog", { name: "Sair da sua conta?" }).getByRole("button", { name: "Sair", exact: true }).click();
  await entrar(s, "Bia");
  soltar();
  await page.waitForTimeout(300);
  await verPedido(page);
  await expect(bloco(page)).toBeVisible();
  await expect(page.getByTestId("digitos-do-totem")).toHaveCount(0);
});

for (const caso of ["sem conta", "com o desconto sem confirmar", "com o desconto confirmado", "com o prêmio confirmado"] as const)
  test(`o preço muda na hora de pagar (${caso}): volta ao pedido com o preço novo, e o Pagar seguinte cobra esse`, async ({ page }) => {
    let s: ServidorImitado;
    if (caso === "sem conta") {
      s = new ServidorImitado(page);
      await s.abrir();
      await s.irAoPagamento();
    } else {
      s = await comAna(page);
      if (caso === "com o prêmio confirmado") await premio(page).click();
      if (caso !== "com o desconto sem confirmar") await confirmar(s);
      await seguir(page);
    }
    s.preco = 4000;
    await page.getByRole("button", { name: /^Pix/ }).click();
    await expect(s.tela("Seu pedido")).toBeVisible();
    await expect(total(page)).toHaveText("R$ 40,00");
    const confirmado = caso.endsWith(" confirmado");
    await expect(page.getByRole("alert").filter({ hasText: confirmado ? "A confirmação do celular não vale mais" : "O total mudou para R$ 40,00" })).toBeVisible();
    expect(s.cobrancas).toHaveLength(0);
    if (confirmado) await confirmar(s, "R$ 38,50");
    await seguir(page);
    await page.getByRole("button", { name: /^Pix/ }).click();
    await expect(page.locator(".pix-valor")).toHaveText(confirmado ? "R$ 38,50" : "R$ 40,00");
    expect(s.cobrancas.map((c) => c.valor)).toEqual([confirmado ? 3850 : 4000]);
  });

test("o preço muda com o Pix vencido na tela: \"Gerar novo Pix\" mostra o pedido com o preço novo antes de cobrar", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await s.irAoPix();
  s.cobrancas[0]!.estado = "vencido";
  await s.passar(3_000);
  s.preco = 4000;
  await page.getByRole("button", { name: "Gerar novo Pix" }).click();
  await expect(s.tela("Seu pedido")).toBeVisible();
  await expect(total(page)).toHaveText("R$ 40,00");
  expect(s.cobrancas).toHaveLength(1);
});

test("o Pix não sai com a confirmação já usada: volta ao pedido para confirmar de novo, sem o preço cheio escondido", async ({ page }) => {
  const s = await comAna(page);
  await confirmar(s);
  await seguir(page);
  s.semPix = true;
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(s.tela("Seu pedido")).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "gerar o Pix agora" })).toBeVisible();
  await expect(total(page)).toHaveText("R$ 30,00");
  s.semPix = false;
  await confirmar(s);
  await seguir(page);
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(page.locator(".pix-valor")).toHaveText("R$ 28,50");
});

test("o Pix com desconto vence, a conta sai pelo celular e a pessoa toca em Gerar novo Pix: vê o preço cheio e o motivo antes de cobrar", async ({ page }) => {
  const s = await comAna(page);
  await confirmar(s);
  await seguir(page);
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(page.locator(".pix-valor")).toHaveText("R$ 28,50");
  s.cobrancas[0]!.estado = "vencido";
  await s.passar(3_000);
  await expect(s.tela("O tempo do Pix acabou")).toBeVisible();
  s.conta = null;
  await s.passar(6_000);
  await page.getByRole("button", { name: "Gerar novo Pix" }).click();
  await expect(s.tela("Seu pedido")).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "Sua conta do app saiu deste totem, e o total mudou para R$ 30,00. Confira o pedido antes de pagar." })).toBeVisible();
  await expect(total(page)).toHaveText("R$ 30,00");
  expect(s.cobrancas).toHaveLength(1);
  await seguir(page);
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(page.locator(".pix-valor")).toHaveText("R$ 30,00");
});

test("esperando a cobrança de antes, a conta sai e o total muda: não cobra sozinho o valor novo", async ({ page }) => {
  const s = new ServidorImitado(page);
  s.clube = true;
  await s.abrir();
  await s.irAoPix();
  s.pagarNoBanco({ confirmar: false });
  s.falhasDaSituacao = 1;
  await s.reiniciar();
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await entrar(s, "Ana");
  await page.getByRole("button", { name: /^Levar/ }).click();
  await page.locator(".produto", { hasText: "Cheddar" }).first().click();
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await confirmar(s);
  await seguir(page);
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(page.getByRole("alert").filter({ hasText: "conferindo o pagamento de um pedido anterior" })).toBeVisible();
  s.conta = null;
  await s.passar(6_000);
  s.cobrancas[0]!.estado = "vencido";
  await s.passar(6_000);
  await expect(s.tela("Seu pedido")).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "o total mudou para R$ 30,00" })).toBeVisible();
  expect(s.cobrancas).toHaveLength(1);
});

test("o pedido muda com o Pagar no caminho: a cobrança velha é cancelada, e o saldo volta na tela", async ({ page }) => {
  const s = await comAna(page);
  await premio(page).click();
  await confirmar(s);
  await seguir(page);
  let soltar = () => {};
  s.segurarPagar = new Promise<void>((ok) => (soltar = ok));
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect.poll(() => s.abertas().length).toBe(1);
  await aoSeuPedido(page);
  await page.getByRole("button", { name: "Mais", exact: true }).click();
  await expect(bloco(page)).toContainText("você tem 200 pontos");
  soltar();
  await expect.poll(() => s.cobrancas[0]!.estado).toBe("cancelado");
  await expect(bloco(page)).toContainText("você tem 300 pontos");
});

test("a recusa atrasada do Pagar velho não apaga a confirmação já feita do pedido novo", async ({ page }) => {
  const s = await comAna(page);
  await confirmar(s);
  await seguir(page);
  let soltar = () => {};
  s.segurarChegada = new Promise<void>((ok) => (soltar = ok));
  s.preco = 4000;
  await page.getByRole("button", { name: /^Pix/ }).click();
  await aoSeuPedido(page);
  await page.getByRole("button", { name: "Mais", exact: true }).click();
  await expect(total(page)).toHaveText("R$ 80,00");
  await confirmar(s, "R$ 78,50");
  soltar();
  await page.waitForTimeout(500);
  await expect(bloco(page)).toContainText("Confirmado no seu celular");
  await expect(total(page)).toHaveText("R$ 78,50");
  await expect(page.locator(".aviso[role=alert]")).toHaveCount(0);
});

test("estoque ocupado no Pagar: nada foi gasto, a confirmação continua valendo e o toque seguinte cobra o mesmo valor", async ({ page }) => {
  const s = await comAna(page);
  await confirmar(s);
  await seguir(page);
  s.estoqueOcupado = true;
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Toque em Pagar de novo" })).toBeVisible();
  await expect(s.tela("Como você quer pagar?")).toBeVisible();
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(page.locator(".pix-valor")).toHaveText("R$ 28,50");
});
