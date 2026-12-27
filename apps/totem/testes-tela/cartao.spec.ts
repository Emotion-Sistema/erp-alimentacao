import { expect, test, type Page } from "@playwright/test";
import { abrir, confirmarMesa, irAoCardapio, pedirUmCheddar, tela } from "./ajudas";

/**
 * O cartão na tela do totem (T5-2c; H297 a H304), com a fonte fictícia e a maquininha de exemplo (`?simular=cartao...`): nada real,
 * nenhum pagamento de verdade. Tela em pé, 1080 x 1920. Quem confirma é a fonte (na real, o provedor); a tela só mostra.
 */

/** Do descanso até "Pague no cartão", comendo aqui. */
async function irAoCartao(page: Page) {
  await irAoCardapio(page);
  await pedirUmCheddar(page);
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Pular, só a senha" }).click();
  await confirmarMesa(page);
  const cartao = page.getByRole("button", { name: /^Cartão/ });
  await expect(cartao).toBeEnabled();
  await expect(cartao).toContainText("Crédito ou débito, na maquininha ao lado do totem");
  await cartao.click();
  await expect(page.getByRole("heading", { level: 1, name: "Pague no cartão" })).toBeVisible();
}

/** Tudo da tela cabe nos 1080 x 1920, sem rolar. */
async function cabeNaTela(page: Page) {
  for (const b of await page.locator(".totem button:visible").all()) {
    const caixa = (await b.boundingBox())!;
    expect(caixa.y + caixa.height, await b.innerText()).toBeLessThanOrEqual(1920);
    expect(caixa.x + caixa.width).toBeLessThanOrEqual(1080);
  }
}

test("sem maquininha, o cartão fica 'Em breve' (H10)", async ({ page }) => {
  await abrir(page);
  await irAoCardapio(page);
  await pedirUmCheddar(page);
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Pular, só a senha" }).click();
  await confirmarMesa(page);
  await expect(page.getByRole("button", { name: /^Cartão/ })).toBeDisabled();
  await expect(page.getByText("Em breve. Por enquanto, pague com Pix ou no caixa")).toBeVisible();
});

test("aprovado: 'aproxime ou insira o cartão na maquininha ao lado' e só a fonte leva à senha", async ({ page }) => {
  await abrir(page, { busca: "?simular=cartao" });
  await irAoCartao(page);
  await expect(page.getByText("Aproxime ou insira o cartão na maquininha ao lado")).toBeVisible();
  await expect(page.locator(".pix-valor")).toHaveText("R$ 34,90");
  await expect(page.getByText("A maquininha espera por 3:00")).toBeVisible();
  await expect(page.getByText("Aguardando a maquininha…")).toBeVisible();
  await expect(page.getByRole("list", { name: "Etapas do pedido" }).locator('[aria-current="step"]')).toHaveText(/Pagamento/);
  await cabeNaTela(page);
  if (process.env.FOTOS_TOTEM) await page.screenshot({ path: `${process.env.FOTOS_TOTEM}/cartao-maquininha.png` });
  // Tocar na tela não paga nada: continua esperando até a maquininha (a de exemplo aprova em 9 s).
  await page.clock.fastForward(5_000);
  await expect(page.getByRole("heading", { level: 1, name: "Pague no cartão" })).toBeVisible();
  await page.clock.fastForward(6_000);
  await expect(tela(page)).toHaveAttribute("data-tela", "pronto");
  // L1 da revisão do PR 660: a senha diz como foi pago.
  await expect(page.getByText("Pago no cartão")).toBeVisible();
  await expect(page.getByText("Pago com Pix")).toHaveCount(0);
});

test("recusado: 'Nada foi cobrado', o pedido continua guardado e dá para tentar de novo ou pagar de outro jeito", async ({ page }) => {
  await abrir(page, { busca: "?simular=cartaorecusa" });
  await irAoCartao(page);
  await page.clock.fastForward(11_000);
  await expect(page.getByRole("heading", { level: 1, name: "O cartão não foi aprovado" })).toBeVisible();
  await expect(page.getByText("Nada foi cobrado.")).toBeVisible();
  await expect(page.getByText("Seu pedido continua guardado aqui.")).toBeVisible();
  await cabeNaTela(page);
  if (process.env.FOTOS_TOTEM) await page.screenshot({ path: `${process.env.FOTOS_TOTEM}/cartao-recusado.png` });
  await page.getByRole("button", { name: "Tentar de novo no cartão" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Pague no cartão" })).toBeVisible();
  await page.clock.fastForward(11_000);
  await page.getByRole("button", { name: "Pagar de outro jeito" }).click();
  await expect(page.getByRole("heading", { name: "Como você quer pagar?" })).toBeVisible();
});

test("sem confirmação: nunca 'nada foi cobrado' nem a senha; chama o atendente e volta ao início sem 'Pedido cancelado'", async ({ page }) => {
  await abrir(page, { busca: "?simular=cartaoincerto" });
  await irAoCartao(page);
  await page.clock.fastForward(11_000);
  await expect(page.getByRole("heading", { level: 1, name: "Não conseguimos confirmar o pagamento" })).toBeVisible();
  await expect(page.getByText("Se o valor for cobrado, ele volta sozinho.")).toBeVisible();
  await expect(page.getByText(/Nada foi cobrado/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Tentar de novo no cartão" })).toHaveCount(0);
  await cabeNaTela(page);
  if (process.env.FOTOS_TOTEM) await page.screenshot({ path: `${process.env.FOTOS_TOTEM}/cartao-sem-confirmacao.png` });
  await page.locator(".acoes").getByRole("button", { name: "Chamar atendente" }).click();
  await expect(page.getByRole("dialog", { name: "Já avisamos a equipe" })).toBeVisible();
  await page.getByRole("button", { name: "Ok" }).click();
  await page.getByRole("button", { name: "Voltar ao início" }).click();
  await expect(tela(page)).toHaveAttribute("data-tela", "descanso");
});

test("Cancelar pergunta à maquininha: com a pessoa pagando nela, não cancela, e a tela fica esperando (sem inatividade)", async ({ page }) => {
  await abrir(page, { busca: "?simular=cartaosegura" });
  await irAoCartao(page);
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(tela(page).getByRole("alert")).toContainText("Não deu para cancelar na maquininha agora");
  await expect(page.getByRole("heading", { level: 1, name: "Pague no cartão" })).toBeVisible();
  // Mais de 90 s sem tocar: a tela do cartão não volta ao descanso (quem está ali pode estar pagando).
  await page.clock.fastForward(100_000);
  await expect(page.getByRole("heading", { level: 1, name: "Pague no cartão" })).toBeVisible();
  // A maquininha encerra sozinha no prazo dela (3 min): nada foi cobrado.
  await page.clock.fastForward(90_000);
  await expect(page.getByRole("heading", { level: 1, name: "O pagamento no cartão não foi feito" })).toBeVisible();
  await expect(page.getByText("Nada foi cobrado.")).toBeVisible();
});

test("com o cartão na maquininha, 'Trocar a forma de pagar' cancela nela antes; o Pix sai depois", async ({ page }) => {
  await abrir(page, { busca: "?simular=cartao" });
  await irAoCartao(page);
  await page.getByRole("button", { name: "‹ Trocar a forma de pagar" }).click();
  await expect(page.getByRole("heading", { name: "Como você quer pagar?" })).toBeVisible();
  await page.getByRole("button", { name: /^Pix/ }).click();
  await expect(page.getByRole("heading", { name: "Pague com Pix" })).toBeVisible();
});
