import { expect, test } from "@playwright/test";
import { ServidorImitado } from "./servidor-imitado";

/**
 * B2 da revisão do PR 660 (T5-2c), com a fonte REAL e o servidor imitado: "Nada foi cobrado" só quando é verdade. O "Pagar com
 * cartão" que ficou sem resposta é resolvido (a maquininha é perguntada) antes de "Pedido cancelado"; o pedido que teve um cartão
 * "sem confirmação" nunca termina em "nada foi cobrado".
 */
test.describe("Recomeçar depois do cartão sem resposta", () => {
  test("a maquininha cancela: só então 'Pedido cancelado' (nada cobrado)", async ({ page }) => {
    const s = new ServidorImitado(page);
    s.cartao = true;
    await s.abrir();
    await s.irAoPagamento();
    s.perderPagar = true;
    await page.getByRole("button", { name: /^Cartão/ }).click();
    await expect(page.locator(".totem").getByRole("alert")).toContainText("Sem resposta agora");
    s.perderPagar = false;
    await page.getByRole("button", { name: "Recomeçar" }).click();
    await expect(s.tela("Pedido cancelado")).toBeVisible();
    expect(s.cobrancas.map((c) => [c.forma, c.estado])).toEqual([["cartao", "cancelado"]]);
    expect(s.chamadas("cartao/N/cancelar")).toBe(1);
    expect(s.chamadas("pagamento/N/cancelar")).toBe(0);
  });

  test("a maquininha não deixa cancelar (a pessoa pagando nela): fica, com o aviso, sem dizer 'nada foi cobrado'", async ({ page }) => {
    const s = new ServidorImitado(page);
    s.cartao = true;
    await s.abrir();
    await s.irAoPagamento();
    s.perderPagar = true;
    await page.getByRole("button", { name: /^Cartão/ }).click();
    await expect(page.locator(".totem").getByRole("alert")).toContainText("Sem resposta agora");
    s.perderPagar = false;
    s.maquininhaSegura = true;
    await page.getByRole("button", { name: "Recomeçar" }).click();
    await expect(page.locator(".totem").getByRole("alert")).toContainText("Não deu para conferir o pagamento agora");
    await expect(s.tela("Pedido cancelado")).toHaveCount(0);
    await expect(page.getByText(/Nada foi cobrado/)).toHaveCount(0);
    // Ela pagou na maquininha: o próximo toque mostra a senha.
    s.cobrancas[0]!.estado = "pago";
    await page.getByRole("button", { name: "Recomeçar" }).click();
    await expect(page.locator(".totem")).toHaveAttribute("data-tela", "pronto");
    // A senha da maquininha (a resposta do Pagar se perdeu: sem o resumo do pedido, só a senha).
    await expect(page.locator(".totem")).toContainText("048");
  });
});

test("'Não conseguimos confirmar' → 'Pagar de outro jeito' → Recomeçar: nunca 'Pedido cancelado' nem 'nada foi cobrado'", async ({ page }) => {
  const s = new ServidorImitado(page);
  s.cartao = true;
  await s.abrir();
  await s.irAoPagamento();
  await page.getByRole("button", { name: /^Cartão/ }).click();
  await expect(s.tela("Pague no cartão")).toBeVisible();
  s.cobrancas[0]!.estado = "sem_confirmacao";
  await s.passar(3_000);
  await expect(s.tela("Não conseguimos confirmar o pagamento")).toBeVisible();
  await page.getByRole("button", { name: "Pagar de outro jeito" }).click();
  await expect(s.tela("Como você quer pagar?")).toBeVisible();
  await page.getByRole("button", { name: "Recomeçar" }).click();
  await expect(s.tela("Não conseguimos confirmar o pagamento")).toBeVisible();
  await expect(s.tela("Pedido cancelado")).toHaveCount(0);
  await expect(page.getByText(/Nada foi cobrado/)).toHaveCount(0);
  await page.getByRole("button", { name: "Voltar ao início" }).click();
  await expect(page.locator(".totem")).toHaveAttribute("data-tela", "descanso");
});

test.describe("re-revisão do PR 660", () => {
  test("B2: o cartão perdido que acabou sem confirmação: Recomeçar leva à frase da H303, nunca a 'Pedido cancelado'", async ({ page }) => {
    const s = new ServidorImitado(page);
    s.cartao = true;
    await s.abrir();
    await s.irAoPagamento();
    s.perderPagar = true;
    await page.getByRole("button", { name: /^Cartão/ }).click();
    await expect(page.locator(".totem").getByRole("alert")).toContainText("Sem resposta agora");
    s.perderPagar = false;
    s.cobrancas[0]!.estado = "sem_confirmacao";
    await page.getByRole("button", { name: "Recomeçar" }).click();
    await expect(s.tela("Não conseguimos confirmar o pagamento")).toBeVisible();
    await expect(s.tela("Pedido cancelado")).toHaveCount(0);
    await expect(page.getByText(/Nada foi cobrado/)).toHaveCount(0);
  });

  test("B2 e L7: no Pagar seguinte, a frase da H303 antes de cobrar; a tentativa recusada depois diz 'nesta tentativa'", async ({ page }) => {
    const s = new ServidorImitado(page);
    s.cartao = true;
    await s.abrir();
    await s.irAoPagamento();
    s.perderPagar = true;
    await page.getByRole("button", { name: /^Cartão/ }).click();
    await expect(page.locator(".totem").getByRole("alert")).toContainText("Sem resposta agora");
    s.perderPagar = false;
    s.cobrancas[0]!.estado = "sem_confirmacao";
    await page.getByRole("button", { name: /^Pix/ }).click();
    await expect(s.tela("Não conseguimos confirmar o pagamento")).toBeVisible();
    expect(s.cobrancas).toHaveLength(1);
    await page.getByRole("button", { name: "Pagar de outro jeito" }).click();
    await page.getByRole("button", { name: /^Cartão/ }).click();
    await expect(s.tela("Pague no cartão")).toBeVisible();
    s.cobrancas[1]!.estado = "recusado";
    await s.passar(3_000);
    await expect(s.tela("O cartão não foi aprovado")).toBeVisible();
    await expect(page.getByText("Nada foi cobrado nesta tentativa.")).toBeVisible();
  });

  for (const segura of [false, true])
    test(`B4: Recomeçar com o Pagar do cartão ainda a caminho: espera, ${segura ? "a maquininha não deixa cancelar e a tela fica com o cartão" : "cancela na maquininha e só então 'Pedido cancelado'"}`, async ({ page }) => {
      const s = new ServidorImitado(page);
      s.cartao = true;
      s.maquininhaSegura = segura;
      await s.abrir();
      await s.irAoPagamento();
      let soltar!: () => void;
      s.segurarChegada = new Promise((ok) => (soltar = ok));
      await page.getByRole("button", { name: /^Cartão/ }).click();
      await page.getByRole("button", { name: "Recomeçar" }).click();
      await s.passar(2_000);
      await expect(s.tela("Pedido cancelado")).toHaveCount(0);
      expect(s.chamadas("pagamento/procurar")).toBe(0);
      soltar();
      if (segura) {
        await expect(s.tela("Pague no cartão")).toBeVisible();
        await expect(page.locator(".totem").getByRole("alert")).toContainText("não deu para cancelar");
        await expect(s.tela("Pedido cancelado")).toHaveCount(0);
        expect(s.cobrancas.map((c) => c.estado)).toEqual(["aguardando"]);
      } else {
        await expect(s.tela("Pedido cancelado")).toBeVisible();
        expect(s.cobrancas.map((c) => c.estado)).toEqual(["cancelado"]);
      }
    });

  test("L6: o aviso do Recomeçar sem conferir aparece também numa tela sem o campo de erro", async ({ page }) => {
    const s = new ServidorImitado(page);
    s.cartao = true;
    await s.abrir();
    await s.irAoPagamento();
    s.perderPagar = true;
    await page.getByRole("button", { name: /^Cartão/ }).click();
    await expect(page.locator(".totem").getByRole("alert")).toContainText("Sem resposta agora");
    s.perderPagar = false;
    s.maquininhaSegura = true;
    await page.getByRole("button", { name: "‹ Voltar" }).click();
    await expect(s.tela("Como você quer pagar?")).toHaveCount(0);
    await page.getByRole("button", { name: "Recomeçar" }).click();
    await expect(page.locator(".toast")).toContainText("Não deu para conferir o pagamento agora");
    await expect(s.tela("Pedido cancelado")).toHaveCount(0);
  });
});
