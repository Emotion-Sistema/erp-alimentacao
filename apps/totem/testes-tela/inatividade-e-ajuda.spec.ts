import { expect, test, type Page } from "@playwright/test";
import { abrir, abrirProduto, escolherMesa, irAoCardapio, irAoPix, pedirUmCheddar } from "./ajudas";

/** H8 (inatividade), H25 (chamar atendente em todas as telas) e H27 (acessibilidade). */

test("inatividade: aviso aos 75 s, contagem de 15 s e volta ao descanso aos 90 s", async ({ page }) => {
  await abrir(page);
  await irAoCardapio(page);
  await pedirUmCheddar(page);
  await page.clock.fastForward(74_000);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.clock.fastForward(2_000);
  const aviso = page.getByRole("alertdialog", { name: "Ainda está aí?" });
  await expect(aviso).toBeVisible();
  await expect(aviso).toContainText("Por segurança, seu pedido será apagado em");

  // Continuar: fecha o aviso e a conta recomeça do zero.
  await aviso.getByRole("button", { name: "Continuar" }).click();
  await expect(aviso).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "Seu pedido" })).toBeVisible();
  await page.clock.fastForward(60_000);
  await expect(aviso).toBeHidden();
  await page.clock.fastForward(16_000);
  await expect(aviso).toBeVisible();
  // A contagem desce de segundo em segundo (runFor roda cada segundo).
  await page.clock.runFor(5_000);
  await expect(aviso.locator(".contagem")).toHaveText("10");
  await page.clock.runFor(11_000);
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();

  // O pedido foi apagado.
  await irAoCardapio(page);
  await expect(page.locator(".barra")).toContainText("Toque num produto para começar");
});

test("inatividade: o descanso não conta tempo", async ({ page }) => {
  await abrir(page);
  await page.clock.fastForward(200_000);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
});

test("inatividade: a tela do Pix não conta tempo e espera os 15 min do Pix (H36)", async ({ page }) => {
  await abrir(page, { busca: "?simular=pixvence" });
  await irAoCardapio(page);
  await pedirUmCheddar(page);
  await irAoPix(page);
  // 14 min sem tocar: nenhum aviso de inatividade, o pedido continua na tela do Pix.
  for (let i = 0; i < 12; i++) await page.clock.fastForward(70_000);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Pague com Pix" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancelar pedido" })).toBeVisible();
  // Aos 15 min o Pix vence; daí em diante a inatividade volta a contar.
  await page.clock.fastForward(70_000);
  await expect(page.getByRole("heading", { name: "O tempo do Pix acabou" })).toBeVisible();
  await page.clock.fastForward(76_000);
  await expect(page.getByRole("alertdialog", { name: "Ainda está aí?" })).toBeVisible();
});

async function confereChamar(page: Page, ondeEsta: string) {
  const b = page.getByRole("button", { name: "Chamar atendente" });
  await expect(b, `Chamar atendente em: ${ondeEsta}`).toBeVisible();
  await b.click();
  // O primeiro toque avisa; os seguintes, com o chamado aberto (5 minutos), mostram "já chamamos" (migração 0163).
  const j = page.getByRole("dialog", { name: /^(Já avisamos a equipe|A equipe já foi chamada)$/ });
  await expect(j).toBeVisible();
  await j.getByRole("button", { name: "Ok" }).click();
  await expect(j).toBeHidden();
}

test("Chamar atendente aparece e avisa em todas as telas do cliente (H25)", async ({ page }) => {
  await abrir(page);
  await expect(page.getByRole("button", { name: "Chamar atendente" })).toHaveCount(0); // descanso: tocar começa
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await confereChamar(page, "início");
  await page.getByRole("button", { name: /^Comer aqui/ }).click();
  await confereChamar(page, "mesa");
  await escolherMesa(page);
  await confereChamar(page, "cardápio");
  await abrirProduto(page, "Cheddar E-MOTION Bacon");
  await confereChamar(page, "produto");
  await page.getByRole("button", { name: /Alguma observação/ }).click();
  await confereChamar(page, "observação");
  await page.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: /^Adicionar · / }).click();
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await confereChamar(page, "pedido");
  await page.getByRole("button", { name: "Continuar" }).click();
  await confereChamar(page, "nome");
  await page.getByRole("button", { name: "Pular, só a senha" }).click();
  await confereChamar(page, "confirmar mesa");
  await page.getByRole("button", { name: "Sim", exact: true }).click();
  await confereChamar(page, "como pagar");
  await page.getByRole("button", { name: /^Pix/ }).click();
  await confereChamar(page, "Pix");
  await page.clock.fastForward(11_000);
  await expect(page.getByRole("heading", { name: "Pedido confirmado!" })).toBeVisible();
  await confereChamar(page, "confirmado");
  await page.getByRole("button", { name: "Novo pedido" }).click();
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: "Recomeçar" }).click();
  await expect(page.getByRole("heading", { name: "Pedido cancelado" })).toBeVisible();
  await confereChamar(page, "cancelado");
});

test("Chamar atendente: 'chamamos' no primeiro toque e 'já chamamos' no seguinte; depois de 5 minutos, chama de novo (H25)", async ({ page }) => {
  await abrir(page);
  await irAoCardapio(page);
  const chamar = page.getByRole("button", { name: "Chamar atendente" });
  await chamar.click();
  const primeira = page.getByRole("dialog", { name: "Já avisamos a equipe" });
  await expect(primeira).toBeVisible();
  await expect(primeira).toContainText("Alguém vem até você. Seu pedido continua aqui.");
  await primeira.getByRole("button", { name: "Ok" }).click();
  await expect(primeira).toBeHidden();

  await chamar.click();
  const de_novo = page.getByRole("dialog", { name: "A equipe já foi chamada" });
  await expect(de_novo).toBeVisible();
  await expect(de_novo).toContainText("Alguém já está vindo até você. Seu pedido continua aqui.");
  // A janela cabe na tela do totem (1080 x 1920) e o "Ok" é grande para o dedo.
  const caixa = await de_novo.boundingBox();
  expect(caixa && caixa.x >= 0 && caixa.y >= 0 && caixa.x + caixa.width <= 1080 && caixa.y + caixa.height <= 1920).toBe(true);
  expect((await de_novo.getByRole("button", { name: "Ok" }).boundingBox())!.height).toBeGreaterThanOrEqual(100);
  await de_novo.getByRole("button", { name: "Ok" }).click();
  await expect(de_novo).toBeHidden();

  // 5 minutos depois (tocando na tela para não cair na inatividade), o chamado sem resposta é feito de novo.
  for (let i = 0; i < 5; i++) {
    await page.clock.fastForward(61_000);
    await page.getByRole("button", { name: "Acessibilidade" }).click();
    await page.getByRole("dialog", { name: "Acessibilidade" }).getByRole("button", { name: "Pronto" }).click();
  }
  await chamar.click();
  await expect(primeira).toBeVisible();
});

test("Chamar atendente também no Pix vencido e na devolução", async ({ page }) => {
  await abrir(page, { busca: "?simular=devolucao" });
  await irAoCardapio(page);
  await pedirUmCheddar(page);
  await irAoPix(page);
  await page.clock.fastForward(11_000);
  await expect(page.getByRole("heading", { name: "Não conseguimos fazer seu pedido" })).toBeVisible();
  await confereChamar(page, "devolução");

  await abrir(page, { busca: "?simular=pixvence" });
  await irAoCardapio(page);
  await pedirUmCheddar(page);
  await irAoPix(page);
  for (let i = 0; i < 13; i++) await page.clock.fastForward(70_000);
  await expect(page.getByRole("heading", { name: "O tempo do Pix acabou" })).toBeVisible();
  await confereChamar(page, "Pix vencido");
});

test("acessibilidade: letra maior, alto contraste e tela mais baixa (H27); desliga no fim do pedido", async ({ page }) => {
  await abrir(page);
  await irAoCardapio(page);
  const totem = page.locator(".totem");
  await page.getByRole("button", { name: "Acessibilidade" }).click();
  const janela = page.getByRole("dialog", { name: "Acessibilidade" });
  await expect(janela).toBeVisible();

  await janela.getByRole("button", { name: /Alto contraste/ }).click();
  await expect(janela.getByRole("button", { name: /Alto contraste/ })).toHaveAttribute("aria-pressed", "true");
  await expect(totem).toHaveClass(/contraste/);
  await janela.getByRole("button", { name: /Letra maior/ }).click();
  await expect(totem).toHaveCSS("font-size", "36px");
  await janela.getByRole("button", { name: /Tela mais baixa/ }).click();
  await janela.getByRole("button", { name: "Pronto" }).click();

  // Alto contraste: fundo branco puro, texto preto, botões com contorno.
  const telaAtual = page.locator(".tela").first();
  await expect(telaAtual).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(totem).toHaveCSS("color", "rgb(0, 0, 0)");
  await expect(page.locator(".trilho button").first()).toHaveCSS("color", "rgb(0, 0, 0)");
  // Tela mais baixa: o que se toca desce (a faixa de cima fica vazia).
  await expect(telaAtual).toHaveCSS("padding-top", "760px");
  const yTopo = (await page.locator(".topo").boundingBox())!.y;
  expect(yTopo).toBeGreaterThanOrEqual(760 * ((await page.viewportSize())!.height / 1920) - 1);

  // Vale até o fim do pedido: Recomeçar → descanso → tudo desligado.
  await page.getByRole("button", { name: "Recomeçar" }).click();
  await page.getByRole("button", { name: "Voltar ao início" }).click();
  await expect(totem).not.toHaveClass(/contraste|letra-maior|alcance/);
});
