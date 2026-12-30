import { expect, test } from "@playwright/test";
import { pararORelogio } from "./ajudas";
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
    await expect(page.locator(".totem .aviso--alerta")).toContainText("Não deu para conferir o pagamento agora");
    await expect(page.locator(".toast--alerta")).toContainText("Não deu para conferir o pagamento agora");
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

test.describe("3ª revisão do PR 660", () => {
  test("B2 a): Cartão, '‹ Voltar' antes da resposta, e a maquininha deixa a cobrança sem confirmação: o Recomeçar dá a frase da H303", async ({ page }) => {
    const s = new ServidorImitado(page);
    s.cartao = true;
    s.maquininhaEsquece = true;
    await s.abrir();
    await s.irAoPagamento();
    let soltar!: () => void;
    s.segurarChegada = new Promise((ok) => (soltar = ok));
    await page.getByRole("button", { name: /^Cartão/ }).click();
    await page.getByRole("button", { name: "‹ Voltar" }).click();
    soltar();
    await s.passar(2_000);
    await expect.poll(() => s.cobrancas.map((c) => c.estado)).toEqual(["sem_confirmacao"]);
    await page.getByRole("button", { name: "Recomeçar" }).click();
    await expect(s.tela("Não conseguimos confirmar o pagamento")).toBeVisible();
    await expect(s.tela("Pedido cancelado")).toHaveCount(0);
  });

  test("B2 b): com a conta do app, o pedido mudado resolve o cartão perdido sem confirmação; o Recomeçar dá a frase da H303", async ({ page }) => {
    const s = new ServidorImitado(page);
    s.cartao = true;
    await s.abrir();
    await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
    await page.getByRole("button", { name: "Tenho o app" }).click();
    s.conta = { primeiroNome: "Ana", pontos: 300, confirmada: false };
    await s.passar(3_000);
    await page.getByRole("alertdialog", { name: "Você é Ana?" }).getByRole("button", { name: "Sou eu", exact: true }).click();
    await page.getByRole("button", { name: /^Levar/ }).first().click();
    await page.locator(".produto", { hasText: "Cheddar" }).first().click();
    await page.getByRole("button", { name: /^Adicionar · / }).click();
    await page.getByRole("button", { name: /Ver pedido/ }).click();
    await page.getByRole("button", { name: "Continuar" }).click();
    await page.getByRole("button", { name: "Pular, só a senha" }).click();
    s.perderPagar = true;
    await page.getByRole("button", { name: /^Cartão/ }).click();
    await expect(page.locator(".totem").getByRole("alert").first()).toContainText("Sem resposta agora");
    s.perderPagar = false;
    s.cobrancas[0]!.estado = "sem_confirmacao";
    // Volta ao pedido e muda: a revisão solta os pontos e resolve o "Pagar" perdido (soltarOsPontos).
    await page.getByRole("button", { name: "‹ Voltar" }).click();
    await page.getByRole("button", { name: "‹ Voltar ao pedido" }).click();
    await page.getByRole("button", { name: "Mais" }).first().click();
    await expect.poll(() => s.chamadas("pagamento/procurar")).toBeGreaterThan(0);
    await s.passar(2_000);
    await page.getByRole("button", { name: "Recomeçar" }).click();
    await expect(s.tela("Não conseguimos confirmar o pagamento")).toBeVisible();
    await expect(s.tela("Pedido cancelado")).toHaveCount(0);
  });

  test("L9 e L10: o Recomeçar com o Pagar a caminho diz 'Conferindo o pagamento…'; o 'não deu para conferir' vem com o alerta", async ({ page }) => {
    const s = new ServidorImitado(page);
    s.cartao = true;
    s.maquininhaSegura = true;
    await s.abrir();
    await s.irAoPagamento();
    s.perderPagar = true;
    let soltar!: () => void;
    s.segurarChegada = new Promise((ok) => (soltar = ok));
    await page.getByRole("button", { name: /^Cartão/ }).click();
    await page.getByRole("button", { name: "Recomeçar" }).click();
    await expect(page.locator(".toast")).toContainText("Conferindo o pagamento…");
    soltar();
    await expect(page.locator(".toast--alerta")).toContainText("Não deu para conferir o pagamento agora");
    await expect(page.locator(".toast--alerta svg")).toHaveCount(1);
    await expect(s.tela("Pedido cancelado")).toHaveCount(0);
  });
});

test.describe("B6 (revisão do PR 660): um toque no Pix não apaga a espera pelo cartão a caminho", () => {
  for (const segura of [false, true])
    test(`Cartão → ‹ Voltar → Pix → Recomeçar → a resposta chega: ${segura ? "a maquininha segura e a tela fica com o cartão" : "o cartão é cancelado na maquininha e só então 'Pedido cancelado'"}`, async ({ page }) => {
      const s = new ServidorImitado(page);
      s.cartao = true;
      s.maquininhaSegura = segura;
      await s.abrir();
      await s.irAoPagamento();
      let soltar!: () => void;
      s.segurarChegada = new Promise((ok) => (soltar = ok));
      await page.getByRole("button", { name: /^Cartão/ }).click();
      await page.getByRole("button", { name: "‹ Voltar" }).click();
      await page.getByRole("button", { name: "Pular, só a senha" }).click();
      await expect(s.tela("Como você quer pagar?")).toBeVisible();
      await page.getByRole("button", { name: /^Pix/ }).click();
      await page.getByRole("button", { name: "Recomeçar" }).click();
      await s.passar(1_000);
      await expect(s.tela("Pedido cancelado")).toHaveCount(0);
      // A tela continua esperando o cartão (o toque no Pix não trocou o "Pagar em curso"), e diz isso (L9).
      await expect(page.locator(".toast")).toContainText("Conferindo o pagamento…");
      soltar();
      if (segura) {
        await expect(s.tela("Pague no cartão")).toBeVisible();
        await expect(page.locator(".totem .aviso--alerta")).toContainText("não deu para cancelar");
        await expect(s.tela("Pedido cancelado")).toHaveCount(0);
        expect(s.cobrancas.map((c) => [c.forma, c.estado])).toEqual([["cartao", "aguardando"]]);
      } else {
        await expect(s.tela("Pedido cancelado")).toBeVisible();
        expect(s.cobrancas.map((c) => [c.forma, c.estado])).toEqual([["cartao", "cancelado"]]);
      }
    });
});

test("L12: o cartão sem confirmação da pessoa A, resolvido no descanso, não passa para a pessoa B (que lê 'Pedido cancelado')", async ({ page }) => {
  const s = new ServidorImitado(page);
  s.cartao = true;
  await s.abrir();
  // A: o "Pagar com cartão" fica sem resposta, e a maquininha não confirma nem nega.
  await s.irAoPagamento();
  s.perderPagar = true;
  await page.getByRole("button", { name: /^Cartão/ }).click();
  await expect(page.locator(".totem .aviso--alerta")).toContainText("Sem resposta agora");
  s.perderPagar = false;
  s.cobrancas[0]!.estado = "sem_confirmacao";
  // A vai embora; o totem reinicia e, no descanso, a retomada resolve o "Pagar" de A.
  await s.reiniciar();
  await s.passar(6_000);
  await expect.poll(() => s.chamadas("pagamento/procurar")).toBeGreaterThan(0);
  // B faz um pedido, não usa cartão, e recomeça: "Pedido cancelado", não a frase do cartão sem confirmação.
  await s.irAoProduto();
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await page.getByRole("button", { name: "Recomeçar" }).click();
  await expect(s.tela("Pedido cancelado")).toBeVisible();
  await expect(s.tela("Não conseguimos confirmar o pagamento")).toHaveCount(0);
});

test("L13: depois de um 504 no 'Pagar com cartão', o Pix e o Recomeçar dizem que estão conferindo o cartão (com quanto falta); passado 1 minuto, 'Pedido cancelado'", async ({ page }) => {
  const s = new ServidorImitado(page);
  s.cartao = true;
  await s.abrir();
  await s.irAoPagamento();
  s.cartao504 = true;
  await page.getByRole("button", { name: /^Cartão/ }).click();
  await expect(page.locator(".totem").getByRole("alert")).toContainText("Algo deu errado");
  s.cartao504 = false;
  const conferindo = /Estamos conferindo o pagamento no cartão\. Espere \d+ s e tente de novo, ou chame o atendente\./;
  // Dentro da janela da H305: o Pix não sai, e a frase diz por quê e quanto falta.
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(page.locator(".totem").getByRole("alert")).toContainText(conferindo);
  await expect(page.getByText("Sem resposta agora")).toHaveCount(0);
  expect(s.cobrancas).toHaveLength(0);
  // O Recomeçar também espera, com a mesma frase (no aviso de baixo e no da tela), sem dizer "nada foi cobrado".
  await page.getByRole("button", { name: "Recomeçar" }).click();
  await expect(page.locator(".toast--alerta")).toContainText(conferindo);
  await expect(page.locator(".totem .aviso--alerta")).toContainText(conferindo);
  await expect(s.tela("Pedido cancelado")).toHaveCount(0);
  await expect(page.getByText(/Nada foi cobrado/)).toHaveCount(0);
  // Passado o minuto, o "Pagar" não chega mais: nada foi cobrado, e o Recomeçar segue.
  await s.passar(61_000);
  await page.getByRole("button", { name: "Recomeçar" }).click();
  await expect(s.tela("Pedido cancelado")).toBeVisible();
  await expect(page.getByText(conferindo)).toHaveCount(0);
  await expect(page.getByText("Espere 1 minuto")).toHaveCount(0);
});

test.describe("B1 (revisão do PR 696): a mesma pessoa depois de a página reabrir ou de a internet cair e voltar", () => {
  for (const como of ["o totem reinicia", "a internet cai e volta"] as const)
    for (const quem of ["Recomeçar", "Pix e depois Recomeçar"] as const)
      test(`${como}; a maquininha segura o cartão perdido; ela monta o pedido de novo, o cartão fica sem confirmação, ${quem}: nunca 'Nada foi cobrado'`, async ({ page }) => {
        const s = new ServidorImitado(page);
        s.cartao = true;
        await s.abrir();
        await s.irAoPagamento();
        // A toca Cartão e a resposta se perde; a maquininha não deixa cancelar (a pessoa pode estar pagando nela).
        s.perderPagar = true;
        await page.getByRole("button", { name: /^Cartão/ }).click();
        await expect(page.locator(".totem").getByRole("alert")).toContainText("Sem resposta agora");
        s.perderPagar = false;
        s.maquininhaSegura = true;
        if (como === "o totem reinicia") await s.reiniciar();
        else {
          await page.evaluate(() => window.dispatchEvent(new Event("offline")));
          await page.evaluate(() => window.dispatchEvent(new Event("online")));
          await expect(page.locator(".totem")).toHaveAttribute("data-tela", "descanso");
        }
        // A retomada no descanso não resolve (a maquininha segura).
        await s.passar(6_000);
        await expect.poll(() => s.chamadas("cartao/N/cancelar")).toBeGreaterThan(0);
        expect(s.cobrancas.map((c) => c.estado)).toEqual(["aguardando"]);
        // A monta o pedido de novo; enquanto isso, a maquininha encerra sem confirmar.
        await s.irAoPagamento();
        s.maquininhaSegura = false;
        s.cobrancas[0]!.estado = "sem_confirmacao";
        if (quem === "Pix e depois Recomeçar") {
          await page.getByRole("button", { name: /^Pix/ }).click();
          await expect(s.tela("Não conseguimos confirmar o pagamento")).toBeVisible();
          await page.getByRole("button", { name: "Pagar de outro jeito" }).click();
          await expect(s.tela("Como você quer pagar?")).toBeVisible();
        }
        await page.getByRole("button", { name: "Recomeçar" }).click();
        await expect(s.tela("Não conseguimos confirmar o pagamento")).toBeVisible();
        await expect(s.tela("Pedido cancelado")).toHaveCount(0);
        await expect(page.getByText(/Nada foi cobrado/)).toHaveCount(0);
        expect(s.cobrancas).toHaveLength(1);
      });
});

test.describe("B1 (2ª revisão do PR 696): o 'Pagar com cartão' responde depois de a internet cair e voltar", () => {
  for (const alguem of [true, false])
    test(`a tela cancela a cobrança atrasada, e a maquininha não confirma: ${alguem ? "a mesma pessoa já montou o pedido de novo: o Recomeçar dá a frase da H303" : "no descanso vazio, não marca: a retomada resolve, e a próxima pessoa lê 'Pedido cancelado'"}`, async ({ page }) => {
      const s = new ServidorImitado(page);
      s.cartao = true;
      await s.abrir();
      await s.irAoPagamento();
      let soltar = () => {};
      s.segurarChegada = new Promise<void>((ok) => (soltar = ok));
      await page.getByRole("button", { name: /^Cartão/ }).click();
      // A internet cai e volta com o Pagar a caminho: o totem volta ao descanso, e o pedido zera.
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect(page.locator(".totem")).toHaveAttribute("data-tela", "descanso");
      if (alguem) await s.irAoPagamento();
      // A resposta chega; a tela cancela a cobrança que ninguém viu, e a maquininha não confirma.
      s.maquininhaEsquece = true;
      s.segurarChegada = null;
      soltar();
      await expect.poll(() => s.chamadas("cartao/N/cancelar")).toBeGreaterThan(0);
      expect(s.cobrancas.map((c) => c.estado)).toEqual(["sem_confirmacao"]);
      if (!alguem) {
        // A retomada (no descanso) resolve a cobrança pela chave; depois chega a próxima pessoa.
        await s.passar(6_000);
        await expect.poll(() => s.chamadas("pagamento/procurar")).toBeGreaterThan(0);
        await s.irAoProduto();
        await page.getByRole("button", { name: /^Adicionar · / }).click();
      }
      await page.getByRole("button", { name: "Recomeçar" }).click();
      if (alguem) {
        await expect(s.tela("Não conseguimos confirmar o pagamento")).toBeVisible();
        await expect(s.tela("Pedido cancelado")).toHaveCount(0);
        await expect(page.getByText(/Nada foi cobrado/)).toHaveCount(0);
        // A marca veio do próprio cancelar (alguém ali): a chave já saiu, e o Recomeçar não precisou procurar.
        expect(s.chamadas("pagamento/procurar")).toBe(0);
      } else {
        await expect(s.tela("Pedido cancelado")).toBeVisible();
        await expect(s.tela("Não conseguimos confirmar o pagamento")).toHaveCount(0);
      }
    });
});

test("L4 (2ª revisão do PR 696): a porta do Pagar acha o cartão guardado sem confirmação e segue ao Pix; o Pix vence: 'Nada foi cobrado nesta tentativa.'", async ({ page }) => {
  const s = new ServidorImitado(page);
  s.cartao = true;
  await s.abrir();
  await s.irAoPagamento();
  await page.getByRole("button", { name: /^Cartão/ }).click();
  await expect(s.tela("Pague no cartão")).toBeVisible();
  // O relógio para ANTES (a consulta do cartão, de 2 em 2 s, não gasta a falha antes do reinício) e só anda quando o teste manda (a
  // nova tentativa da retomada não leva a tela para o cartão). O totem reinicia com o cartão guardado; a primeira pergunta da
  // retomada fica sem resposta; a próxima pessoa monta o pedido.
  await pararORelogio(page);
  s.falhasDoCartao = 1;
  await s.reiniciar();
  // A primeira pergunta sai num setTimeout(0) (pix.ts): o relógio anda 1 ms por vez até ela falhar, longe dos 5 s.
  await expect.poll(async () => (await page.clock.runFor(1), s.falhasDoCartao)).toBe(0);
  await s.irAoPagamento();
  s.cobrancas[0]!.estado = "sem_confirmacao";
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(s.tela("Pague com Pix")).toBeVisible();
  s.cobrancas[1]!.estado = "vencido";
  await s.passar(3_000);
  await expect(s.tela("O tempo do Pix acabou")).toBeVisible();
  await expect(page.getByText("Nada foi cobrado nesta tentativa.")).toBeVisible();
});

test.describe("B1 (3ª revisão do PR 696): o cartão GUARDADO no aparelho fica sem confirmação depois de o totem reiniciar", () => {
  for (const caso of ["Recomeçar direto", "retomada de 5 s e Recomeçar", "retomada de 5 s, Pix e Recomeçar"] as const)
    test(`na tela 'Pague no cartão' o totem reinicia; a pessoa monta o pedido de novo; ${caso}: nunca 'Nada foi cobrado'`, async ({ page }) => {
      const s = new ServidorImitado(page);
      s.cartao = true;
      await s.abrir();
      await s.irAoPagamento();
      await page.getByRole("button", { name: /^Cartão/ }).click();
      await expect(s.tela("Pague no cartão")).toBeVisible();
      // O relógio para ANTES (só anda quando o teste manda: a consulta do cartão não gasta a falha antes do reinício, e a nova
      // tentativa só sai no `passar`). O totem reinicia; a 1ª pergunta da retomada fica sem resposta.
      await pararORelogio(page);
      s.falhasDoCartao = 1;
      await s.reiniciar();
      await expect.poll(async () => (await page.clock.runFor(1), s.falhasDoCartao)).toBe(0);
      await s.irAoPagamento();
      // A maquininha encerra sem confirmar.
      s.cobrancas[0]!.estado = "sem_confirmacao";
      if (caso !== "Recomeçar direto") {
        // A nova tentativa da retomada (5 s), com o pedido em montagem: acha o cartão sem confirmação e marca.
        const antes = s.chamadas("cartao/N");
        await s.passar(6_000);
        await expect.poll(() => s.chamadas("cartao/N")).toBeGreaterThan(antes);
      }
      if (caso === "retomada de 5 s, Pix e Recomeçar") {
        await page.getByRole("button", { name: /^Pix/ }).click();
        await expect(s.tela("Pague com Pix")).toBeVisible();
      }
      await page.getByRole("button", { name: "Recomeçar" }).click();
      await expect(s.tela("Não conseguimos confirmar o pagamento")).toBeVisible();
      await expect(s.tela("Pedido cancelado")).toHaveCount(0);
      await expect(page.getByText(/Nada foi cobrado/)).toHaveCount(0);
    });
});

test.describe("B1 (4ª revisão do PR 696): o Recomeçar acha o cartão GUARDADO de antes já pago ou devolvido", () => {
  for (const fim of ["pago", "devolvido"] as const)
    test(`${fim}: a janela da senha de antes (com o modo dela), nunca a senha com o pedido de agora; o pedido de agora continua`, async ({ page }) => {
      const s = new ServidorImitado(page);
      s.cartao = true;
      await s.abrir();
      // A pessoa A: 1× Cheddar para comer aqui, no cartão.
      await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
      await page.getByRole("button", { name: /^Comer aqui/ }).click();
      await page.locator(".produto", { hasText: "Cheddar" }).first().click();
      await page.getByRole("button", { name: /^Adicionar · / }).click();
      await page.getByRole("button", { name: /Ver pedido/ }).click();
      await page.getByRole("button", { name: "Continuar" }).click();
      await page.getByRole("button", { name: "Pular, só a senha" }).click();
      await page.getByRole("button", { name: /^Cartão/ }).click();
      await expect(s.tela("Pague no cartão")).toBeVisible();
      expect(s.cobrancas[0]!.modo).toBe("aqui");
      // O totem reinicia; a 1ª pergunta da retomada fica sem resposta; o relógio só anda no teste.
      await pararORelogio(page);
      s.falhasDoCartao = 1;
      await s.reiniciar();
      await expect.poll(async () => (await page.clock.runFor(1), s.falhasDoCartao)).toBe(0);
      // A pessoa B monta 2× Cheddar para levar; enquanto isso, a maquininha aprova (ou o valor volta) o cartão de A.
      await s.irAoProduto();
      await page.getByRole("button", { name: /^Adicionar · / }).click();
      await page.locator(".produto", { hasText: "Cheddar" }).first().click();
      await page.getByRole("button", { name: /^Adicionar · / }).click();
      await expect(page.locator(".barra")).toContainText("2 itens");
      s.cobrancas[0]!.estado = fim;
      await page.getByRole("button", { name: "Recomeçar" }).click();
      const deAntes = page.getByRole("alertdialog", { name: fim === "pago" ? "Senha do pedido anterior" : "O pedido anterior não pôde ser feito" });
      await expect(deAntes).toBeVisible();
      if (fim === "pago") {
        await expect(deAntes).toContainText("048");
        // O modo da cobrança de antes (comer aqui), não o do pedido de agora (levar).
        await expect(deAntes).toContainText("o atendente leva quando ficar pronto");
        await expect(deAntes).not.toContainText("retire no caixa");
      } else await expect(deAntes).toContainText("701");
      // Nada do pedido de agora vai para a senha de outra cobrança.
      await expect(page.locator(".totem")).not.toHaveAttribute("data-tela", "pronto");
      await expect(s.tela("Pedido confirmado!")).toHaveCount(0);
      await expect(deAntes).not.toContainText("R$");
      await expect(deAntes).not.toContainText("Cheddar");
      await expect(page.locator(".resumo-mini")).toHaveCount(0);
      // O pedido de agora continua; depois, o Recomeçar o cancela (nada foi cobrado dele).
      await page.getByRole("button", { name: "Continuar o pedido" }).click();
      await expect(page.locator(".barra")).toContainText("2 itens");
      await page.getByRole("button", { name: "Recomeçar" }).click();
      await expect(s.tela("Pedido cancelado")).toBeVisible();
      expect(s.cobrancas).toHaveLength(1);
    });
});

test("L1 (4ª revisão do PR 696): 'O total mudou' lê a marca da fonte: a retomada achou o cartão de antes sem confirmação, e a frase diz 'nesta tentativa'", async ({ page }) => {
  const s = new ServidorImitado(page);
  s.cartao = true;
  s.clube = true;
  // Meio segundo do relógio por vez, esperando a rede responder ao que ele disparou (o `passar` anda 1 s e espera só 20 ms: com a
  // máquina lenta, a conferência da conta e a tentativa do Pagar caíam no mesmo passo, e a ordem delas trocava).
  const meioSegundo = async () => {
    await page.clock.runFor(500);
    await page.waitForTimeout(300);
  };
  await s.abrir();
  // A: o cartão na tela; o totem reinicia; a 1ª pergunta da retomada fica sem resposta. O relógio só anda no teste.
  await s.irAoPagamento();
  await page.getByRole("button", { name: /^Cartão/ }).click();
  await expect(s.tela("Pague no cartão")).toBeVisible();
  await pararORelogio(page);
  s.falhasDoCartao = 1;
  await s.reiniciar();
  await expect.poll(async () => (await page.clock.runFor(1), s.falhasDoCartao)).toBe(0);
  // B, com a conta do app e o desconto confirmado (R$ 28,50), toca em Pix: o cartão de A ainda está na maquininha, e a tela espera.
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: "Tenho o app" }).click();
  s.conta = { primeiroNome: "Bia", pontos: 300, confirmada: false };
  await s.passar(3_000);
  await page.getByRole("alertdialog", { name: "Você é Bia?" }).getByRole("button", { name: "Sou eu", exact: true }).click();
  await page.getByRole("button", { name: /^Levar/ }).click();
  await page.locator(".produto", { hasText: "Cheddar" }).first().click();
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await page.getByRole("button", { name: "Confirmar no celular" }).click();
  await expect(page.getByTestId("digitos-do-totem")).toHaveText("47");
  s.confirmacoes.at(-1)!.estado = "autorizada";
  await s.passar(3_000);
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Pular, só a senha" }).click();
  // O toque no Pix fica meio segundo depois. Os relógios da tela, contados do reinício: a retomada tenta de novo aos 5 e aos 15 s; a
  // conta é conferida aos 7, 12 e 17 s; o Pagar que espera tenta sozinho de 5 em 5 s depois do toque (11,5 e 16,5 s). Assim cada um
  // cai num passo seu: a tentativa dos 11,5 s ainda espera; a conta sai aos 12 s; a retomada marca aos 15 s; a tentativa dos 16,5 s
  // acha o total mudado.
  await page.clock.runFor(500);
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(page.locator(".totem").getByRole("alert").first()).toContainText("pagamento no cartão em andamento");
  // A próxima tentativa sozinha do Pagar ainda espera; logo depois, o cartão de A fica sem confirmação e a conta de B sai.
  const perguntas = s.chamadas("cartao/N");
  for (let i = 0; i < 24 && s.chamadas("cartao/N") === perguntas; i++) await meioSegundo();
  expect(s.chamadas("cartao/N")).toBe(perguntas + 1);
  s.cobrancas[0]!.estado = "sem_confirmacao";
  s.conta = null;
  // A retomada (com o pedido em montagem) acha o cartão sem confirmação e marca na fonte, sem avisar a tela; a conta sai e o total
  // muda; a tentativa seguinte do Pagar não cobra o valor novo e diz o motivo, com "nesta tentativa" (a marca lida da fonte na hora).
  const frase = page.locator(".totem").getByRole("alert").filter({ hasText: "total mudou para R$ 30,00" });
  const revisoes = s.chamadas("revisar");
  for (let i = 0; i < 12 && s.chamadas("revisar") === revisoes; i++) await meioSegundo();
  expect(s.chamadas("revisar")).toBeGreaterThan(revisoes);
  for (let i = 0; i < 12 && s.chamadas("cartao/N") === perguntas + 1; i++) await meioSegundo();
  expect(s.chamadas("cartao/N")).toBe(perguntas + 2);
  await expect(frase).toHaveCount(0);
  for (let i = 0; i < 12 && (await frase.count()) === 0; i++) await meioSegundo();
  await expect(frase).toContainText("Nada foi cobrado nesta tentativa.");
  expect(s.cobrancas).toHaveLength(1);
});

test.describe("B1 (5ª revisão do PR 696): o 'Pagar' perdido foi aprovado e a pessoa mudou o pedido sem zerar", () => {
  for (const como of ["aumentou para 2×", "trocou o item", "nada mudou"] as const)
    test(`${como}: o Recomeçar ${como === "nada mudou" ? "mostra a senha deste pedido" : "mostra a senha de antes por cima, sem os itens nem o total de agora"}`, async ({ page }) => {
      const s = new ServidorImitado(page);
      s.cartao = true;
      await s.abrir();
      // 1× Cheddar para levar; o "Pagar com cartão" chega ao servidor e a resposta se perde.
      await s.irAoPagamento();
      s.perderPagar = true;
      await page.getByRole("button", { name: /^Cartão/ }).click();
      await expect(page.locator(".totem").getByRole("alert")).toContainText("Sem resposta agora");
      s.perderPagar = false;
      if (como !== "nada mudou") {
        await page.getByRole("button", { name: "‹ Voltar" }).click();
        await page.getByRole("button", { name: "‹ Voltar ao pedido" }).click();
        await expect(s.tela("Seu pedido")).toBeVisible();
        if (como === "aumentou para 2×") await page.getByRole("button", { name: "Mais" }).first().click();
        else {
          // Troca o Cheddar pelo Cheddar com bacon (o mesmo total no servidor imitado).
          await page.getByRole("button", { name: "‹ Pedir mais" }).click();
          await page.locator(".produto", { hasText: "Cheddar" }).first().click();
          await page.getByRole("button", { name: /Bacon/ }).click();
          await page.getByRole("button", { name: /^Adicionar · / }).click();
          await page.getByRole("button", { name: /Ver pedido/ }).click();
          await page.getByRole("button", { name: "Tirar Cheddar" }).first().click();
          await expect(page.locator(".linhas .linha")).toHaveCount(1);
        }
        await expect(page.locator(".barra")).toContainText(como === "aumentou para 2×" ? "R$ 60,00" : "R$ 30,00");
      }
      // A maquininha aprova os R$ 30,00 do 1× Cheddar; a pessoa toca em Recomeçar.
      s.cobrancas[0]!.estado = "pago";
      await page.getByRole("button", { name: "Recomeçar" }).click();
      if (como === "nada mudou") {
        await expect(page.locator(".totem")).toHaveAttribute("data-tela", "pronto");
        await expect(page.locator(".totem")).toContainText("048");
        return;
      }
      const deAntes = page.getByRole("alertdialog", { name: "Senha do pedido anterior" });
      await expect(deAntes).toContainText("048");
      await expect(deAntes).toContainText("retire no caixa");
      await expect(deAntes).not.toContainText("R$");
      await expect(deAntes).not.toContainText("Cheddar");
      await expect(page.locator(".totem")).not.toHaveAttribute("data-tela", "pronto");
      await expect(s.tela("Pedido confirmado!")).toHaveCount(0);
      await expect(page.locator(".resumo-mini")).toHaveCount(0);
      // O pedido de agora continua na tela.
      await page.getByRole("button", { name: "Continuar o pedido" }).click();
      await expect(page.locator(".barra")).toContainText(como === "aumentou para 2×" ? "R$ 60,00" : "R$ 30,00");
      expect(s.cobrancas).toHaveLength(1);
    });

  test("o cartão guardado foi pago há mais de 30 minutos: o Recomeçar só avisa (sem a senha) e o pedido de agora continua", async ({ page }) => {
    const s = new ServidorImitado(page);
    s.cartao = true;
    await s.abrir();
    await s.irAoPagamento();
    await page.getByRole("button", { name: /^Cartão/ }).click();
    await expect(s.tela("Pague no cartão")).toBeVisible();
    await pararORelogio(page);
    s.falhasDoCartao = 1;
    await s.reiniciar();
    await expect.poll(async () => (await page.clock.runFor(1), s.falhasDoCartao)).toBe(0);
    await s.irAoProduto();
    await page.getByRole("button", { name: /^Adicionar · / }).click();
    s.cobrancas[0]!.estado = "pago";
    s.agora += 180 * 60_000;
    await page.getByRole("button", { name: "Recomeçar" }).click();
    const aviso = page.getByRole("alertdialog", { name: "Alguém pagou e não viu a senha" });
    await expect(aviso).toContainText("É seu? Procure o caixa");
    await expect(aviso).not.toContainText("048");
    await expect(page.locator(".totem")).not.toHaveAttribute("data-tela", "pronto");
    await page.getByRole("button", { name: "Continuar o pedido" }).click();
    await expect(page.locator(".barra")).toContainText("1 item");
  });
});

