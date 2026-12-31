import { expect, test } from "@playwright/test";
import { abrirLojaParaOTeste, entrar, fecharPedidosAbertos, operadorDoCaixa, turnoDoCaixa, voltarHorarioDaLoja } from "./ajudas";

/**
 * Receber do caixa: os botões em forma de link ("Tirar" uma pessoa da divisão, "Receber da mesa toda") têm o estilo do
 * sistema, e não o botão padrão do navegador (faxina, defeito 16). O caixa não abre o Novo pedido, que era a única tela a
 * carregar esse estilo: por isso a conta é aberta direto pelo endereço.
 */
test.beforeAll(() => abrirLojaParaOTeste());
test.afterAll(() => {
  // Só confere o estilo: a conta não é paga, e o pedido sai do caminho dos testes seguintes.
  fecharPedidosAbertos();
  voltarHorarioDaLoja();
});

test("dividir a conta: os botões em forma de link têm o estilo do sistema", async ({ page, browser }) => {
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  const resposta = page.waitForResponse((r) => r.url().endsWith("/api/pedidos/enviar"));
  await page.getByTestId("enviar-cozinha").click();
  const { pedidoId } = (await (await resposta).json()) as { pedidoId: number };

  const contexto = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const caixa = await contexto.newPage();
  await entrar(caixa, "caixa");
  const sit = (await (await caixa.request.get("/api/caixa")).json()) as { sessao: unknown; terminais: { id: number; ocupadoPor: string | null }[]; checklist: string[] };
  if (!sit.sessao) {
    const r = await caixa.request.post("/api/caixa/abrir", { data: { operador: await operadorDoCaixa(caixa.request), terminalId: sit.terminais.find((t) => !t.ocupadoPor)!.id, fundo: {}, checklist: sit.checklist, justificativa: "Teste de tela", chave: `tela-botoes-${Date.now()}` } });
    expect(r.ok()).toBeTruthy();
  }
  await caixa.goto(`/caixa/receber?pedido=${pedidoId}`);
  const janela = caixa.getByTestId("janela-conta");
  const comoLink = async (nome: string) => {
    const botao = janela.getByRole("button", { name: nome });
    await expect(botao).toHaveCSS("text-decoration-line", "underline");
    await expect(botao).toHaveCSS("border-top-width", "0px");
    await expect(botao).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  };
  await janela.getByTestId("dividir").click();
  await comoLink("Tirar Pessoa 1");
  await janela.getByTestId("confirmar-dividir").click();
  await janela.getByRole("button", { name: "Receber de Pessoa 1" }).click();
  await comoLink("Receber da mesa toda");

  await caixa.request.post("/api/caixa/fechar", { data: { turno: await turnoDoCaixa(caixa.request), contado: {}, deixado: {}, chave: `tela-botoes-fechar-${Date.now()}` } });
  await contexto.close();
});
