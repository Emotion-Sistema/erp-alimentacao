import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";
import { BANCO, CODIGO_DO_SIMULADOR, URL_GESTAO, URL_LOJA } from "./playwright.config";

/**
 * Entregas (E29 parte 1, decisão 0073; RC-14), pela tela e pelo caminho de verdade: o cliente pede pela loja (Pix de
 * simulação), a cozinha e o atendente agem pelo domínio (loja-acompanhar-dados.ts), o caixa monta a saída no computador e o
 * motoboy, no celular, aceita, sai e entrega. O cliente vê "Saiu para entrega" e "Entregue" na página do pedido.
 */
test.describe.configure({ mode: "serial" });

let usados = 0;
// IPs e telefones fictícios só deste arquivo (a loja limita pedidos esperando o Pix por IP e por telefone).
const numeroNovo = () => test.info().workerIndex * 64 + ++usados;
const ipNovo = () => `198.51.100.${150 + (numeroNovo() % 100)}`;
const telefoneNovo = () => {
  const d = String(81_000_000 + ((Date.now() / 1000) % 900_000 | 0) + numeroNovo());
  return `(32) 9${d.slice(0, 4)}-${d.slice(4)}`;
};

const ligarPagamento = (ligado: boolean) =>
  sql(`INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa,
         faixa_minutos, prazo_extra_min, pagamento_online, por)
       SELECT * FROM (
         SELECT unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa, faixa_minutos,
           prazo_extra_min, ${ligado}, por FROM loja_online_config ORDER BY id DESC LIMIT 1) atual
       UNION ALL
       SELECT (SELECT id FROM site_unidade LIMIT 1), true, true, 0, NULL, NULL, 30, 0, ${ligado}, (SELECT id FROM usuario WHERE login = 'gerente')
       WHERE NOT EXISTS (SELECT 1 FROM loja_online_config)`);

test.beforeAll(() => {
  abrirLojaParaOTeste();
  ligarPagamento(true);
});
test.afterAll(() => {
  ligarPagamento(false);
  voltarHorarioDaLoja();
});

const dados = (...args: string[]) =>
  execFileSync("pnpm", ["exec", "tsx", "apps/gestao/testes-tela/loja-acompanhar-dados.ts", ...args], {
    cwd: join(import.meta.dirname, "..", "..", ".."),
    env: { ...process.env, DATABASE_URL: BANCO },
    encoding: "utf8",
  });

/** O cliente pede um X-Bacon para entrega e paga com o Pix de simulação. Devolve a página do pedido e o número. */
async function pedirParaEntrega(browser: Browser, nome: string): Promise<{ cliente: Page; pedidoId: number }> {
  const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": ipNovo() }, viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto(URL_LOJA + "/cardapio");
  const produto = page.locator(".lo-produto", { has: page.getByText("X-Bacon", { exact: true }) });
  await produto.getByRole("button", { name: "Adicionar X-Bacon" }).click();
  const janela = page.getByRole("dialog", { name: "X-Bacon" });
  await janela.getByLabel("Ao ponto").check();
  await janela.getByRole("button", { name: /^Adicionar/ }).click();
  await expect(janela).toBeHidden();
  await page.getByTestId("barra-do-carrinho").click();
  await page.getByLabel("Bairro").selectOption({ label: "Centro (exemplo) (R$ 5,00)" });
  await page.getByLabel("Rua").fill("Rua Fictícia das Entregas");
  await page.getByLabel("Número (ou S/N)").fill("55");
  await page.getByLabel("Seu nome").fill(`${nome} Sobrenome`);
  await page.getByLabel("Telefone com DDD").fill(telefoneNovo());
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  await page.getByTestId("botao-pagar").click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await page.getByTestId("codigo-de-teste").fill(CODIGO_DO_SIMULADOR);
  await page.getByTestId("simular-pagamento").click();
  await expect(page.getByTestId("etapa-do-pedido")).toHaveText("Recebido", { timeout: 15_000 });
  const segredo = page.url().split("/").at(-1)!;
  const pedidoId = Number(
    consultar(`SELECT o.pedido_id FROM loja_pedido o JOIN loja_pedido_link l ON l.loja_pedido_id = o.id
      WHERE l.resumo = sha256(convert_to('loja-acompanhar:${segredo}', 'UTF8'))`),
  );
  return { cliente: page, pedidoId };
}

/** A cozinha termina e o atendente leva ao caixa ("Levei ao caixa", o Entregue do aviso). */
function levarAoCaixa(pedidoId: number) {
  dados("cozinha", String(pedidoId), "pronto");
  dados("entregar", String(pedidoId));
}

/** O motoboy entra no celular (fica no turno) e abre Minhas entregas. */
async function motoboyNoCelular(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ baseURL: URL_GESTAO, viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await entrar(page, "motoboy");
  await expect(page).toHaveURL(/\/entregas$/);
  return page;
}

async function caixaNoComputador(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "caixa");
  await page.goto("/caixa/motoboys");
  await expect(page.getByRole("heading", { name: "Motoboys", level: 1 })).toBeAttached();
}

async function montarSaida(caixa: Page, pedidoId: number, rotulo: string) {
  const linha = caixa.getByTestId(`entrega-${pedidoId}`);
  await expect(linha).toContainText("Para sair", { timeout: 15_000 });
  await linha.getByRole("button", { name: `Marcar ${rotulo} para a saída` }).click();
  await expect(caixa.getByTestId("montar-saida")).toContainText("1 pedido marcado (até 6)");
  await expect(caixa.getByLabel("Motoboy", { exact: true }).locator("option", { hasText: "Teste motoboy" })).toHaveCount(1, { timeout: 15_000 });
  await caixa.getByLabel("Motoboy", { exact: true }).selectOption({ label: "Teste motoboy" });
  await caixa.getByRole("button", { name: "Montar a saída" }).click();
  await expect(caixa.getByRole("status")).toContainText("Saída montada para Teste motoboy: 1 pedido.");
}

test("caminho completo: o caixa monta a saída, o motoboy aceita, sai e entrega; o cliente vê cada passo", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const motoboy = await motoboyNoCelular(browser);
  await expect(motoboy.getByTestId("sem-entregas")).toBeVisible();
  const { cliente, pedidoId } = await pedirParaEntrega(browser, "Helena");

  await caixaNoComputador(page);
  // Na cozinha: aparece na visão "Na cozinha", sem o botão de marcar.
  await page.getByRole("tab", { name: /Na cozinha/ }).click();
  await expect(page.getByTestId(`entrega-${pedidoId}`)).toContainText("Na cozinha");
  await expect(page.getByTestId(`entrega-${pedidoId}`).getByRole("button", { name: /Marcar/ })).toHaveCount(0);
  levarAoCaixa(pedidoId);
  await page.getByRole("tab", { name: /Para sair/ }).click();
  // O cliente continua vendo "Pronto" (o pedido ainda está na loja).
  await expect(cliente.getByTestId("etapa-do-pedido")).toHaveText("Pronto", { timeout: 15_000 });
  await expect(page.getByTestId("motoboys-no-turno")).toContainText("Teste motoboy");
  await semEstouroDeLargura(page);
  await montarSaida(page, pedidoId, "Entrega: Helena");
  await page.getByRole("tab", { name: /Com motoboy/ }).click();
  await expect(page.getByTestId(`entrega-${pedidoId}`)).toContainText("Com Teste motoboy");

  // O motoboy recebe com som; aceita e sai.
  const saida = motoboy.locator("[data-testid^='saida-']").first();
  await expect(saida).toContainText("Helena", { timeout: 15_000 });
  await expect(saida).toContainText("Rua Fictícia das Entregas, 55");
  await expect(saida).toContainText("Pago online: nada a receber.");
  expect(await motoboy.evaluate(() => (window as unknown as { __sons?: string[] }).__sons ?? [])).toContain("saida");
  // Antes do Saí: sem telefone nem mapa.
  await expect(saida.getByRole("link", { name: "Ligar" })).toHaveCount(0);
  await saida.getByRole("button", { name: "Aceitar a saída" }).click();
  await saida.getByRole("button", { name: "Saí", exact: true }).click();
  await expect(motoboy.getByRole("status")).toContainText("O cliente já vê que o pedido saiu");
  await expect(saida.getByRole("link", { name: "Abrir no mapa" })).toHaveAttribute("href", /^geo:0,0\?q=Rua%20Fict/);
  await expect(saida.getByRole("link", { name: "Ligar" })).toHaveAttribute("href", /^tel:329\d{8}$/);
  await expect(saida.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/55329\d{8}$/);
  await semEstouroDeLargura(motoboy);
  await expect(cliente.getByTestId("etapa-do-pedido")).toHaveText("Saiu para entrega", { timeout: 15_000 });
  await expect(page.getByTestId(`entrega-${pedidoId}`)).toContainText("Na rua", { timeout: 15_000 });

  // Na porta: Cheguei e Entregue. O pedido fecha e sai da fila; o cliente vê "Entregue".
  await saida.getByRole("button", { name: "Cheguei" }).click();
  await expect(saida).toContainText("Cheguei");
  await saida.getByRole("button", { name: "Entregue", exact: true }).click();
  await expect(motoboy.getByRole("status")).toContainText("Entregue: Helena.");
  await expect(motoboy.getByTestId("sem-entregas")).toBeVisible();
  await expect(motoboy.getByLabel("Feitas nas últimas horas")).toContainText("Helena");
  await expect(page.getByTestId(`entrega-${pedidoId}`)).toHaveCount(0, { timeout: 15_000 });
  await cliente.reload();
  await expect(cliente.getByTestId("etapa-do-pedido")).toHaveText("Entregue");
  expect(consultar(`SELECT situacao FROM pedido_fim WHERE pedido_id = ${pedidoId}`)).toBe("fechado");
  await cliente.context().close();
  await motoboy.context().close();
});

test("não entregue (motivo com ajuda) volta para o caixa; tirar do motoboy antes do Saí", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const motoboy = await motoboyNoCelular(browser);
  const { cliente, pedidoId } = await pedirParaEntrega(browser, "Igor");
  levarAoCaixa(pedidoId);
  await caixaNoComputador(page);
  await montarSaida(page, pedidoId, "Entrega: Igor");

  // Tirar do motoboy (antes do Saí), com confirmação: volta para "Para sair".
  await page.getByRole("tab", { name: /Com motoboy/ }).click();
  await page.getByRole("button", { name: "Tirar Entrega: Igor do motoboy" }).click();
  await page.getByRole("button", { name: "Confirmar: tirar Entrega: Igor do motoboy" }).click();
  await expect(page.getByRole("status")).toContainText("Entrega: Igor voltou para Para sair.");
  await page.getByRole("tab", { name: /Para sair/ }).click();
  await expect(page.getByTestId(`entrega-${pedidoId}`)).toContainText("Para sair");
  // No celular do motoboy, a saída tirada some (sem nada em andamento).
  await expect(motoboy.getByTestId("sem-entregas")).toBeVisible({ timeout: 15_000 });

  // Outra saída; o motoboy sai e não consegue entregar.
  await montarSaida(page, pedidoId, "Entrega: Igor");
  const saida = motoboy.locator("[data-testid^='saida-']").first();
  await saida.getByRole("button", { name: "Aceitar a saída" }).click({ timeout: 15_000 });
  await saida.getByRole("button", { name: "Saí", exact: true }).click();
  await saida.getByRole("button", { name: "Não entregue" }).click();
  const form = motoboy.getByRole("form", { name: "Por que não entregou para Igor" });
  // O campo do motivo tem a explicação e o exemplo (decisão 0012).
  const motivo = form.getByLabel("Motivo");
  await expect(motivo).toHaveAttribute("aria-describedby", /.+/);
  await form.getByRole("button", { name: "Mostrar todos os exemplos" }).click();
  const botaoDoExemplo = form.locator("[data-campo-ajuda]").first().locator("button[aria-controls]");
  const idDoExemplo = await botaoDoExemplo.getAttribute("aria-controls");
  await expect(motoboy.locator(`[id="${idDoExemplo}"]`)).toContainText("Cliente ausente");
  await expect(form.getByRole("button", { name: "Confirmar" })).toBeDisabled();
  await motivo.selectOption({ label: "Outro motivo" });
  await form.getByLabel("O que aconteceu").fill("Portão trancado e ninguém atende");
  await semEstouroDeLargura(motoboy);
  await form.getByRole("button", { name: "Confirmar" }).click();
  await expect(motoboy.getByRole("status")).toContainText("O pedido volta para o caixa.");
  await expect(motoboy.getByLabel("Feitas nas últimas horas")).toContainText("Portão trancado e ninguém atende");

  // O caixa vê "Voltou" com o motivo; o cliente volta a ver "Pronto".
  await expect(page.getByTestId(`entrega-${pedidoId}`)).toContainText("Voltou: Portão trancado e ninguém atende", { timeout: 15_000 });
  await cliente.reload();
  await expect(cliente.getByTestId("etapa-do-pedido")).toHaveText("Pronto");
  expect(consultar(`SELECT count(*) FROM pedido_fim WHERE pedido_id = ${pedidoId}`)).toBe("0");
  // Fecha o que sobrou (o pedido não fica na fila de outro teste).
  sql(`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'cancelado', (SELECT id FROM usuario WHERE login = 'gerente'))`);
  await cliente.context().close();
  await motoboy.context().close();
});

test("o caixa no celular: a fila em cartões, sem estourar a largura", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "caixa");
  await page.goto("/caixa/motoboys");
  await expect(page.getByTestId("montar-saida")).toBeVisible();
  await expect(page.getByRole("tab", { name: /Para sair/ })).toBeVisible();
  await semEstouroDeLargura(page);
});
