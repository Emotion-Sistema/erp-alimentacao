import { expect, test, type Page } from "@playwright/test";
import { abrir, comerAqui, irAoCardapio, irAoPix, pedirUmCheddar } from "./ajudas";

/**
 * Conta do app no totem (PR T3b; H11 a H16), com a fonte fictícia: o QR de exemplo "conecta" sozinho 6 s depois de gerado,
 * como Ana, 320 pontos. Nenhum dado real.
 */

type Desconexao = { motivo: string; havia: string };
/** O que a tela pediu para desconectar (registro só da fonte fictícia), sem o "reinicio" da abertura do totem. */
const desconexoes = (page: Page) =>
  page.evaluate(() => ((globalThis as { __totemFicticio?: { desconexoes: Desconexao[] } }).__totemFicticio?.desconexoes ?? []).filter((d) => d.motivo !== "reinicio"));

async function conectarNoInicio(page: Page, { souEu = true } = {}) {
  const cartao = page.getByRole("region", { name: "Tem o app?" });
  await expect(cartao).toContainText("Tem o app E-MOTION?");
  await expect(cartao).toContainText("Não tem? Sem problema");
  await cartao.getByRole("button", { name: "Tenho o app" }).click();
  const qr = page.getByRole("region", { name: "Conectar com o app" });
  await expect(qr).toBeVisible();
  await expect(qr.getByRole("img", { name: /QR Code para conectar o app/ })).toBeVisible();
  await expect(qr).toContainText("muda a cada uso");
  await expect(qr).toContainText("Ele vale 2 minutos e uma vez só.");
  await expect(qr).toContainText("O totem mostra só seu primeiro nome e seus pontos.");
  await page.clock.fastForward(4_000);
  await expect(qr).toBeVisible();
  await page.clock.fastForward(3_000);
  // H78: a conta chegou, mas só vale depois do "Sou eu": nada no topo, nada de pontos, a tela não anda.
  const pergunta = page.getByRole("alertdialog", { name: "Você é Ana?" });
  await expect(pergunta).toBeVisible();
  await expect(pergunta).toContainText("Se não foi você, toque em Não sou eu.");
  await expect(page.locator(".tecla-topo--conta")).toHaveCount(0);
  await expect(page.getByText("320")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Onde você vai comer?" })).toBeVisible();
  if (!souEu) return;
  await pergunta.getByRole("button", { name: "Sou eu", exact: true }).click();
  await expect(pergunta).toBeHidden();
  await expect(page.getByRole("region", { name: "Conta do app conectada" })).toBeVisible();
}

test("QR → conectado → volta para \"Onde você vai comer?\"; o totem mostra só o primeiro nome e os pontos", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  // Sem conta, no início, a tecla "Tenho o app" não fica no topo: o cartão já está ali.
  await expect(page.locator(".topo").getByRole("button", { name: "Tenho o app" })).toHaveCount(0);
  await conectarNoInicio(page);
  // Nunca pula a escolha: continua em "Onde você vai comer?", com o aviso e a conta (só primeiro nome e pontos).
  await expect(page.getByRole("heading", { level: 1, name: "Onde você vai comer?" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Olá, Ana! Agora escolha onde vai comer" })).toBeVisible();
  const ok = page.getByRole("region", { name: "Conta do app conectada" });
  await expect(ok).toContainText("Conectado ao seu app");
  await expect(ok).toContainText("Olá, Ana! Você tem 320 pontos.");
  await expect(page.getByRole("button", { name: "Conta de Ana: toque para sair" })).toContainText("Ana · 320 pts");
  await comerAqui(page);
  await expect(page.getByRole("button", { name: "Conta de Ana: toque para sair" })).toBeVisible();
  await expect(page.locator(".topo").getByRole("button", { name: "Tenho o app" })).toHaveCount(0);
});

test("\"Tenho o app\" no topo, no meio do pedido: abre o QR no início e, conectado, volta para a escolha com o pedido guardado", async ({ page }) => {
  await abrir(page);
  await irAoCardapio(page);
  await pedirUmCheddar(page);
  await page.locator(".topo").getByRole("button", { name: "Tenho o app" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Onde você vai comer?" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Conectar com o app" })).toBeVisible();
  await page.clock.fastForward(7_000);
  await page.getByRole("alertdialog", { name: "Você é Ana?" }).getByRole("button", { name: "Sou eu", exact: true }).click();
  await expect(page.getByRole("region", { name: "Conta do app conectada" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Onde você vai comer?" })).toBeVisible();
  await page.getByRole("button", { name: /^Levar/ }).click();
  await expect(page.locator(".barra")).toContainText("1 item");
});

test("Sair (H16): confirma, desconecta e o pedido continua", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await conectarNoInicio(page);
  await comerAqui(page);
  await page.getByRole("button", { name: "Conta de Ana: toque para sair" }).click();
  const j = page.getByRole("dialog", { name: "Sair da sua conta?" });
  await expect(j).toContainText("O pedido continua aqui, mas sem pontos nem desconto do Clube.");
  await j.getByRole("button", { name: "Continuar conectado" }).click();
  await expect(j).toBeHidden();
  await expect(page.getByRole("button", { name: "Conta de Ana: toque para sair" })).toBeVisible();
  await page.getByRole("button", { name: "Conta de Ana: toque para sair" }).click();
  await page.getByRole("dialog", { name: "Sair da sua conta?" }).getByRole("button", { name: "Sair", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Você saiu da sua conta" })).toBeVisible();
  await expect(page.locator(".topo").getByRole("button", { name: "Tenho o app" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Categorias" })).toBeVisible();
  expect(await desconexoes(page)).toEqual([{ motivo: "sair", havia: "conta" }]);
});

test("90 s sem toque (H16): desconecta e volta ao descanso; quem vem depois não vê a conta", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await conectarNoInicio(page);
  await comerAqui(page);
  await page.clock.fastForward(76_000);
  await expect(page.getByRole("alertdialog", { name: "Ainda está aí?" })).toBeVisible();
  await page.clock.runFor(16_000);
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
  expect(await desconexoes(page)).toEqual([{ motivo: "inatividade", havia: "conta" }]);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await expect(page.getByRole("region", { name: "Tem o app?" })).toBeVisible();
  await expect(page.getByText("Ana")).toHaveCount(0);
});

test("cancelar (H16): Recomeçar desconecta", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await conectarNoInicio(page);
  await comerAqui(page);
  await page.getByRole("button", { name: "Recomeçar" }).click();
  await expect(page.getByRole("heading", { name: "Pedido cancelado" })).toBeVisible();
  expect(await desconexoes(page)).toEqual([{ motivo: "cancelar", havia: "conta" }]);
  await page.getByRole("button", { name: "Voltar ao início" }).click();
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await expect(page.getByRole("region", { name: "Tem o app?" })).toBeVisible();
});

test("pagar (H16): o Pix confirmado desconecta", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await conectarNoInicio(page);
  await comerAqui(page);
  await pedirUmCheddar(page);
  await irAoPix(page);
  expect(await desconexoes(page)).toEqual([]);
  await page.clock.fastForward(11_000);
  await expect(page.getByRole("heading", { name: "Pedido confirmado!" })).toBeVisible();
  expect(await desconexoes(page)).toEqual([{ motivo: "pagar", havia: "conta" }]);
  await page.clock.fastForward(21_000);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await expect(page.getByRole("region", { name: "Tem o app?" })).toBeVisible();
});

test("o QR vence em 2 minutos (ninguém apontou a câmera): \"Mostrar outro código\"; Agora não fecha", async ({ page }) => {
  await abrir(page, { busca: "?simular=appvence" });
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: "Tenho o app" }).click();
  const qr = page.getByRole("region", { name: "Conectar com o app" });
  await expect(qr).toBeVisible();
  // Um toque no meio para a inatividade (75 s) não encerrar antes.
  await page.clock.fastForward(60_000);
  await page.getByRole("heading", { level: 1, name: "Onde você vai comer?" }).click();
  await page.clock.fastForward(59_000);
  await expect(qr).toBeVisible();
  await page.clock.fastForward(3_000);
  const cartao = page.getByRole("region", { name: "Tem o app?" });
  await expect(cartao).toContainText("O código venceu");
  await cartao.getByRole("button", { name: "Mostrar outro código" }).click();
  await expect(qr).toBeVisible();
  await qr.getByRole("button", { name: "Agora não" }).click();
  await expect(page.getByRole("region", { name: "Tem o app?" })).toContainText("Tem o app E-MOTION?");
  expect(await desconexoes(page)).toEqual([{ motivo: "cancelar", havia: "qr" }]);
});

test("a conta sem Clube aparece só pelo primeiro nome; o celular que desconecta tira a conta do totem", async ({ page }) => {
  await abrir(page, { busca: "?simular=semclube,celularsai" });
  // Relógio parado: só anda quando o teste manda (o aviso de 2,2 s não some enquanto o teste confere).
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await conectarNoInicio(page);
  const chip = page.getByRole("button", { name: "Conta de Ana: toque para sair" });
  await expect(chip).toHaveText("Ana");
  await expect(page.getByRole("region", { name: "Conta do app conectada" })).not.toContainText("pontos");
  await comerAqui(page);
  // A vigia pergunta a cada 5 s; o celular de exemplo desconecta 20 s depois de conectar.
  await page.clock.runFor(16_000);
  await expect(chip).toBeVisible();
  await page.clock.runFor(5_000);
  await expect(page.getByRole("status").filter({ hasText: "Sua conta saiu deste totem. O pedido continua aqui." })).toBeVisible();
  await expect(chip).toHaveCount(0);
  await expect(page.locator(".topo").getByRole("button", { name: "Tenho o app" })).toBeVisible();
});

test("H78: \"Não sou eu\" desconecta (motivo gravado) e mostra um QR novo; sem resposta, a tela não anda", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await conectarNoInicio(page, { souEu: false });
  // Esperando a resposta: a pergunta continua, e não dá para escolher por baixo dela.
  await page.clock.fastForward(5_000);
  const pergunta = page.getByRole("alertdialog", { name: "Você é Ana?" });
  await expect(pergunta).toBeVisible();
  await expect(page.getByRole("button", { name: /^Comer aqui/ }).click({ timeout: 1_500 })).rejects.toThrow();
  await expect(page.getByRole("navigation", { name: "Categorias" })).toHaveCount(0);
  await pergunta.getByRole("button", { name: "Não sou eu" }).click();
  await expect(pergunta).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Pronto: essa conta saiu." })).toBeVisible();
  await expect(page.getByRole("region", { name: "Conectar com o app" })).toBeVisible();
  await expect(page.locator(".tecla-topo--conta")).toHaveCount(0);
  expect(await desconexoes(page)).toEqual([{ motivo: "nao_sou_eu", havia: "conta" }]);
});

test("B4: o celular conectou sem a tela ver; ao pedir outro QR, o totem assume a conta com a pergunta \"Você é Ana?\"", async ({ page }) => {
  await abrir(page, { busca: "?simular=qrperdido" });
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: "Tenho o app" }).click();
  await page.clock.fastForward(7_000);
  const cartao = page.getByRole("region", { name: "Tem o app?" });
  await expect(cartao).toContainText("O código venceu");
  await cartao.getByRole("button", { name: "Mostrar outro código" }).click();
  const pergunta = page.getByRole("alertdialog", { name: "Você é Ana?" });
  await expect(pergunta).toBeVisible();
  await pergunta.getByRole("button", { name: "Sou eu", exact: true }).click();
  await expect(page.getByRole("button", { name: "Conta de Ana: toque para sair" })).toContainText("Ana · 320 pts");
});

test("\"Sou eu\" respondido depois de o pedido ser zerado: a conta não aparece para quem vier depois", async ({ page, context }) => {
  await abrir(page, { busca: "?simular=soueulento" });
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await conectarNoInicio(page, { souEu: false });
  await page.getByRole("alertdialog", { name: "Você é Ana?" }).getByRole("button", { name: "Sou eu", exact: true }).click();
  // A internet pisca antes da resposta: o totem volta ao descanso, com tudo zerado.
  await context.setOffline(true);
  await expect(page.getByRole("heading", { name: "Este totem está fora do ar agora" })).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
  await page.clock.runFor(6_000);
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await expect(page.getByRole("region", { name: "Tem o app?" })).toBeVisible();
  await expect(page.getByText("Ana")).toHaveCount(0);
});

test("\"Sou eu\" demorado, sem zerar: a conta entra quando a resposta chega", async ({ page }) => {
  await abrir(page, { busca: "?simular=soueulento" });
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await conectarNoInicio(page, { souEu: false });
  await page.getByRole("alertdialog", { name: "Você é Ana?" }).getByRole("button", { name: "Sou eu", exact: true }).click();
  await page.clock.runFor(6_000);
  await expect(page.getByRole("region", { name: "Conta do app conectada" })).toContainText("Olá, Ana!");
});

test("PR T3b parte 2b: o desconto do Clube só com os 2 números no celular; o total cai e o Pix cobra o valor com desconto", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await conectarNoInicio(page);
  await comerAqui(page);
  await pedirUmCheddar(page);
  const bloco = page.getByRole("region", { name: "Desconto e pontos da sua conta" });
  await expect(bloco).toContainText("Clube E-MOTION (5% no app): −R$ 1,74");
  await expect(bloco).toContainText("confirme no seu celular");
  // Sem confirmar, o total é o cheio (dá para pagar assim).
  await expect(page.locator(".contas .total").last()).toHaveText("R$ 34,90");
  await bloco.getByRole("button", { name: "Confirmar no celular" }).click();
  await expect(bloco.getByTestId("digitos-do-totem")).toHaveText("47");
  await expect(bloco).toContainText("No seu celular, na página do totem, digite estes números:");
  // O celular de exemplo confirma 6 s depois; a tela pergunta a cada 2 s.
  await page.clock.fastForward(8_000);
  await expect(bloco).toContainText("Confirmado no seu celular");
  await expect(page.locator(".contas")).toContainText("Desconto");
  await expect(page.locator(".contas .total").last()).toHaveText("R$ 33,16");
  await irAoPix(page);
  await expect(page.locator(".pix-valor")).toHaveText("R$ 33,16");
});

test("PR T3b parte 2b: o prêmio do Clube pede a confirmação (sem ela não continua); mudar o pedido depois pede de novo", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await conectarNoInicio(page);
  await comerAqui(page);
  await pedirUmCheddar(page);
  const bloco = page.getByRole("region", { name: "Desconto e pontos da sua conta" });
  await expect(bloco).toContainText("Trocar pontos (você tem 320 pontos)");
  await bloco.getByRole("button", { name: /Café coado do Clube · 100 pontos/ }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Para trocar pontos, confirme no seu celular" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continuar" })).toBeDisabled();
  await bloco.getByRole("button", { name: "Confirmar no celular" }).click();
  await page.clock.fastForward(8_000);
  await expect(bloco).toContainText("Confirmado no seu celular");
  await expect(page.locator(".contas")).toContainText("Troca de pontos");
  await expect(page.getByRole("button", { name: "Continuar" })).toBeEnabled();
  // Tirou o prêmio: a confirmação não vale mais (o valor mudou); o botão volta.
  await bloco.getByRole("button", { name: /Café coado do Clube · 100 pontos/ }).click();
  await expect(bloco.getByRole("button", { name: "Confirmar no celular" })).toBeVisible();
  await expect(page.locator(".contas .total").last()).toHaveText("R$ 34,90");
});
