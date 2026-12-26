import { expect, test, type Browser, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";
import { perguntarDeNovo } from "./perguntar-de-novo";
import { CODIGO_DO_SIMULADOR, URL_GESTAO, URL_LOJA } from "./playwright.config";
import { rodarDados } from "./rodar-dados";

/**
 * Entregas (E29 partes 1 e 2, decisão 0073; RC-14), pela tela e pelo caminho de verdade: o cliente pede pela loja (Pix de
 * simulação), a cozinha e o atendente agem pelo domínio (loja-acompanhar-dados.ts), o caixa monta a saída no computador e o
 * motoboy, no celular, aceita, sai e entrega com o código que o cliente vê na página do pedido. O cliente vê "Saiu para
 * entrega" (com o código) e "Entregue". Sem sinal, o Entregue fica guardado e vai uma vez ao reconectar; 3 erros travam e o
 * caixa libera.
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

const dados = (...args: string[]) => rodarDados("loja-acompanhar-dados.ts", args);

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
  await page.getByLabel("Rua", { exact: true }).fill("Rua Fictícia das Entregas");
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

/** Um código errado (o certo mais 1, com 4 números). */
const errado = (certo: string) => String((Number(certo) + 1) % 10_000).padStart(4, "0");

/** O motoboy aceita e sai; devolve o cartão da saída e o código que o cliente vê na página. */
async function aceitarESair(motoboy: Page, cliente: Page, nome: string) {
  const saida = motoboy.locator("[data-testid^='saida-']", { hasText: nome }).first();
  await saida.getByRole("button", { name: "Aceitar a saída" }).click({ timeout: 15_000 });
  await saida.getByRole("button", { name: "Saí", exact: true }).click();
  await expect(cliente.getByTestId("etapa-do-pedido")).toHaveText("Saiu para entrega", { timeout: 15_000 });
  const codigo = (await cliente.getByTestId("codigo-numeros").textContent())!.trim();
  expect(codigo).toMatch(/^\d{4}$/);
  return { saida, codigo };
}

async function digitarCodigo(motoboy: Page, saida: ReturnType<Page["locator"]>, nome: string, codigo: string) {
  if (!(await motoboy.getByRole("form", { name: `Código de ${nome}` }).isVisible())) await saida.getByRole("button", { name: "Entregue", exact: true }).click();
  const form = motoboy.getByRole("form", { name: `Código de ${nome}` });
  await form.getByLabel("Código do cliente").fill(codigo);
  await form.getByRole("button", { name: "Confirmar a entrega" }).click();
  return form;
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

  // O código da entrega (parte 2): só na página do cliente; nunca no celular do motoboy nem na tela do caixa.
  const codigo = (await cliente.getByTestId("codigo-numeros").textContent())!.trim();
  expect(codigo).toMatch(/^\d{4}$/);
  await expect(cliente.getByTestId("codigo-da-entrega")).toContainText("Mostre ao entregador");
  const comoPalavra = new RegExp(`(^|\\D)${codigo}(\\D|$)`);
  expect(await motoboy.locator("body").innerText()).not.toMatch(comoPalavra);
  expect(await page.locator("body").innerText()).not.toMatch(comoPalavra);

  // Na porta: Cheguei e Entregue com o código (errado: não entrega; certo: entrega). O pedido fecha e sai da fila; o cliente
  // vê "Entregue".
  await saida.getByRole("button", { name: "Cheguei" }).click();
  await expect(saida).toContainText("Cheguei");
  await saida.getByRole("button", { name: "Entregue", exact: true }).click();
  const form = motoboy.getByRole("form", { name: "Código de Helena" });
  // O campo do código tem a explicação e o exemplo (decisão 0012) e abre o teclado de números.
  const campo = form.getByLabel("Código do cliente");
  await expect(campo).toHaveAttribute("aria-describedby", /.+/);
  await expect(campo).toHaveAttribute("inputmode", "numeric");
  await form.getByRole("button", { name: "Mostrar todos os exemplos" }).click();
  const idDoExemplo = await form.locator("[data-campo-ajuda]").first().locator("button[aria-controls]").getAttribute("aria-controls");
  await expect(motoboy.locator(`[id="${idDoExemplo}"]`)).toContainText("4 números");
  await expect(form.getByRole("button", { name: "Confirmar a entrega" })).toBeDisabled();
  await semEstouroDeLargura(motoboy);
  await digitarCodigo(motoboy, saida, "Helena", errado(codigo));
  await expect(motoboy.getByText(/Código errado\. Restam 2 tentativas/)).toBeVisible();
  await expect(cliente.getByTestId("etapa-do-pedido")).toHaveText("Saiu para entrega");
  await expect(form).toContainText("Restam 2 tentativas", { timeout: 15_000 });
  await digitarCodigo(motoboy, saida, "Helena", codigo);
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

test("sem sinal: o Entregue com o código fica guardado no celular e vai uma vez só ao reconectar, com a hora do toque", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const motoboy = await motoboyNoCelular(browser);
  const { cliente, pedidoId } = await pedirParaEntrega(browser, "Joana");
  levarAoCaixa(pedidoId);
  await caixaNoComputador(page);
  await montarSaida(page, pedidoId, "Entrega: Joana");
  const { saida, codigo } = await aceitarESair(motoboy, cliente, "Joana");
  const entregaId = Number(consultar(`SELECT id FROM entrega WHERE pedido_id = ${pedidoId} ORDER BY tentativa DESC LIMIT 1`));
  // A fila é de cada pessoa (revisão do PR 403): um toque guardado por OUTRA pessoa neste aparelho (até com o código certo)
  // nunca vai com a sessão deste motoboy.
  const doOutro = "erp-entregas-pendentes:2147483000";
  const toqueDoOutro = JSON.stringify([{ chave: "00000000-0000-4000-8000-00000000e29c", entregaId, passo: "entregue", cliente: "Outro", tocadoEm: new Date().toISOString(), codigo }]);
  const enviados: string[] = [];
  motoboy.on("request", (r) => new URL(r.url()).pathname === "/api/entregas/passo" && enviados.push(r.postData() ?? ""));
  await motoboy.evaluate(([k, v]) => localStorage.setItem(k!, v!), [doOutro, toqueDoOutro]);
  // A conexão "volta": o aplicativo manda os toques guardados desta pessoa (nenhum) e só então pergunta as entregas.
  await perguntarDeNovo(motoboy, "/api/entregas", "sinal");
  expect(enviados).toEqual([]);
  expect(consultar(`SELECT count(*) FROM entrega_codigo_tentativa WHERE entrega_id = ${entregaId}`)).toBe("0");
  await expect(saida.getByRole("button", { name: "Entregue", exact: true })).toBeVisible();
  // Sessão vencida (401) na hora do toque: o toque fica guardado e o aplicativo pede para entrar de novo.
  await motoboy.route("**/api/entregas/passo", (r) =>
    r.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ erro: "nao_autenticado", mensagem: "Entre com seu usuário para continuar." }) }),
  );
  await digitarCodigo(motoboy, saida, "Joana", codigo);
  await expect(motoboy.getByText(/entre de novo como Motoboy\. O toque continua guardado/)).toBeVisible();
  // Na porta, sem sinal: o toque continua guardado (com o código digitado) e os botões somem até a resposta.
  await motoboy.context().setOffline(true);
  await motoboy.unroute("**/api/entregas/passo");
  await expect(motoboy.getByTestId(/^guardado-/)).toContainText("Sem sinal: Entregue guardado no aparelho");
  await expect(saida.getByRole("button", { name: "Entregue", exact: true })).toHaveCount(0);
  expect(consultar(`SELECT count(*) FROM entrega_codigo_tentativa t JOIN entrega e ON e.id = t.entrega_id WHERE e.pedido_id = ${pedidoId}`)).toBe("0");
  // O aplicativo fecha e abre de novo com o sinal ainda ruim (o envio não passa): o toque continua guardado no aparelho.
  await motoboy.route("**/api/entregas/passo", (r) => r.abort());
  await motoboy.context().setOffline(false);
  await motoboy.reload();
  await expect(motoboy.getByTestId(/^guardado-/)).toContainText("Sem sinal: Entregue guardado no aparelho", { timeout: 15_000 });
  expect(consultar(`SELECT count(*) FROM entrega_codigo_tentativa t JOIN entrega e ON e.id = t.entrega_id WHERE e.pedido_id = ${pedidoId}`)).toBe("0");
  // O sinal volta: o aparelho envia sozinho, uma vez.
  await motoboy.unroute("**/api/entregas/passo");
  await expect(motoboy.getByRole("status")).toContainText("Entregue: Joana.", { timeout: 20_000 });
  await expect(motoboy.getByTestId(/^guardado-/)).toHaveCount(0);
  await expect(motoboy.getByLabel("Feitas nas últimas horas")).toContainText("Joana");
  await cliente.reload();
  await expect(cliente.getByTestId("etapa-do-pedido")).toHaveText("Entregue");
  // Uma tentativa só, certa, com a hora do toque no aparelho; um Entregue; o pedido fechou.
  expect(consultar(`SELECT count(*) || ' ' || bool_and(t.acertou) || ' ' || bool_and(t.tocado_em IS NOT NULL AND t.tocado_em <= t.recebido_em)
    FROM entrega_codigo_tentativa t JOIN entrega e ON e.id = t.entrega_id WHERE e.pedido_id = ${pedidoId}`)).toBe("1 true true");
  expect(consultar(`SELECT count(*) FROM entrega_evento x JOIN entrega e ON e.id = x.entrega_id WHERE e.pedido_id = ${pedidoId} AND x.tipo = 'entregue'`)).toBe("1");
  expect(consultar(`SELECT situacao FROM pedido_fim WHERE pedido_id = ${pedidoId}`)).toBe("fechado");
  // O toque da outra pessoa continua guardado só na fila dela (nunca foi enviado).
  expect(await motoboy.evaluate((k) => localStorage.getItem(k), doOutro)).toBe(toqueDoOutro);
  await cliente.context().close();
  await motoboy.context().close();
});

test("3 códigos errados travam; o caixa recebe o aviso, fala com o cliente e libera sem o código (com ajuda nos campos); o motoboy entrega", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const motoboy = await motoboyNoCelular(browser);
  const { cliente, pedidoId } = await pedirParaEntrega(browser, "Karina");
  levarAoCaixa(pedidoId);
  await caixaNoComputador(page);
  await montarSaida(page, pedidoId, "Entrega: Karina");
  const { saida, codigo } = await aceitarESair(motoboy, cliente, "Karina");
  for (const restam of ["Restam 2 tentativas", "Resta 1 tentativa"]) {
    await digitarCodigo(motoboy, saida, "Karina", errado(codigo));
    // O erro do toque (a explicação do campo também passa a dizer quantas restam).
    await expect(motoboy.getByText(new RegExp(`Código errado\\. ${restam}`))).toBeVisible();
  }
  await digitarCodigo(motoboy, saida, "Karina", errado(codigo));
  await expect(saida).toContainText("Código travado: 3 erros seguidos. Ligue para o caixa", { timeout: 15_000 });
  await expect(saida.getByRole("button", { name: "Entregue", exact: true })).toHaveCount(0);
  expect(consultar(`SELECT count(*) FROM aviso WHERE tipo = 'entrega.codigo_travado' AND dados->>'pedidoId' = '${pedidoId}'`)).toBe("1");

  // O caixa vê "Código travado" e libera sem o código, com o motivo (os campos com explicação e exemplo).
  await page.getByRole("tab", { name: /Com motoboy/ }).click();
  await expect(page.getByTestId(`entrega-${pedidoId}`)).toContainText("Código travado", { timeout: 15_000 });
  await page.getByRole("button", { name: "Liberar o código de Entrega: Karina" }).click();
  const form = page.getByTestId("liberar-codigo");
  await expect(form).toContainText("Você nunca vê o código");
  await expect(form.getByLabel("O que fazer")).toHaveAttribute("aria-describedby", /.+/);
  await expect(form.getByLabel("O que o cliente disse")).toHaveAttribute("aria-describedby", /.+/);
  await form.getByRole("button", { name: "Mostrar todos os exemplos" }).click();
  await expect(form.locator("[data-campo-ajuda]")).toHaveCount(2);
  await expect(form.getByRole("button", { name: "Confirmar" })).toBeDisabled();
  await form.getByLabel("O que fazer").selectOption({ label: "Entregar sem o código (o cliente confirmou por telefone)" });
  await form.getByLabel("O que o cliente disse").fill("Liguei para a Karina: o celular dela descarregou, ela está na porta");
  await semEstouroDeLargura(page);
  await form.getByRole("button", { name: "Confirmar" }).click();
  await expect(page.getByRole("status")).toContainText("Entrega: Karina: liberada sem o código.");
  expect(await page.locator("body").innerText()).not.toMatch(new RegExp(`(^|\\D)${codigo}(\\D|$)`));

  // O motoboy vê a liberação e toca Entregue (sem o código).
  await expect(saida).toContainText("O caixa falou com o cliente e liberou", { timeout: 15_000 });
  await saida.getByRole("button", { name: "Entregue", exact: true }).click();
  await expect(motoboy.getByRole("status")).toContainText("Entregue: Karina.");
  await cliente.reload();
  await expect(cliente.getByTestId("etapa-do-pedido")).toHaveText("Entregue");
  expect(consultar(`SELECT tipo || ' ' || (por = (SELECT id FROM usuario WHERE login = 'caixa'))::text FROM entrega_codigo_liberacao l JOIN entrega e ON e.id = l.entrega_id WHERE e.pedido_id = ${pedidoId}`)).toBe("sem_codigo true");
  await cliente.context().close();
  await motoboy.context().close();
});
