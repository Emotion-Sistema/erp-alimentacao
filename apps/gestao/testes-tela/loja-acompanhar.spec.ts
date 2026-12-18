import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { BANCO, CODIGO_DO_SIMULADOR, URL_LOJA } from "./playwright.config";
import { abrirLojaParaOTeste, consultar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * Acompanhamento do pedido online (E28 parte 1, decisão 0068; RC-08 critério 6). O cliente paga pelo Pix de SIMULAÇÃO e
 * fica na página do link: ela mostra o link para guardar, as etapas, cada item e a previsão, e SE ATUALIZA SOZINHA (sem
 * recarregar) quando a cozinha toca no tablet e o atendente toca Peguei e Entregue (pelo caminho de verdade, em
 * loja-acompanhar-dados.ts). Com a aba escondida, não pergunta; terminou, para. No celular (retirada, claro) e no
 * computador (entrega, escuro). Também: link errado, "Meu pedido" e o "Acompanhar" da conta.
 */
test.describe.configure({ mode: "serial" });
test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.68" } });

// A configuração da loja online com o pagamento ligado ou desligado (a última linha vale; num banco novo, sem nenhuma, nasce
// a padrão da loja: revisão do PR 344, B1).
const ligarPagamento = (ligado: boolean) =>
  sql(`INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa,
         faixa_minutos, prazo_extra_min, pagamento_online, por)
       SELECT * FROM (
         SELECT unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa, faixa_minutos,
           prazo_extra_min, ${ligado}, por FROM loja_online_config ORDER BY id DESC LIMIT 1) atual
       UNION ALL
       SELECT (SELECT id FROM site_unidade LIMIT 1), true, true, 0, NULL, NULL, 30, 0, ${ligado}, (SELECT id FROM usuario WHERE login = 'gerente')
       WHERE NOT EXISTS (SELECT 1 FROM loja_online_config)`);
/** Os links de pedidos guardados neste navegador (Meu pedido). */
const guardados = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("emotion-loja-pedidos-v1") ?? "[]") as { segredo: string; ref?: number; daConta?: boolean }[]);

test.beforeAll(() => {
  abrirLojaParaOTeste();
  ligarPagamento(true);
});
test.afterAll(() => {
  ligarPagamento(false);
  voltarHorarioDaLoja();
});

/** A cozinha e o atendente agem pelo caminho de verdade (o domínio), fora da tela do cliente. */
const dados = (...args: string[]) =>
  execFileSync("pnpm", ["exec", "tsx", "apps/gestao/testes-tela/loja-acompanhar-dados.ts", ...args], {
    cwd: join(import.meta.dirname, "..", "..", ".."),
    env: { ...process.env, DATABASE_URL: BANCO },
    encoding: "utf8",
  });
const produto = (page: Page, nome: string) => page.locator(".lo-produto", { has: page.getByText(nome, { exact: true }) });

/** Monta o pedido (X-Bacon ao ponto) e paga com o Pix de simulação. Devolve o número do pedido (só para o teste). */
async function pedirEPagar(page: Page, o: { receber: "entrega" | "retirada"; nome: string; telefone: string }): Promise<number> {
  await page.goto(URL_LOJA + "/cardapio");
  await produto(page, "X-Bacon").getByRole("button", { name: "Adicionar X-Bacon" }).click();
  const janela = page.getByRole("dialog", { name: "X-Bacon" });
  await janela.getByLabel("Ao ponto").check();
  await janela.getByRole("button", { name: /^Adicionar/ }).click();
  await expect(janela).toBeHidden();
  if ((page.viewportSize()?.width ?? 1440) < 1000) await page.getByTestId("barra-do-carrinho").click();
  if (o.receber === "retirada") await page.getByLabel("Retirar na loja").check();
  else {
    await page.getByLabel("Bairro").selectOption({ label: "Centro (exemplo) (R$ 5,00)" });
    await page.getByLabel("Rua").fill("Rua Secreta das Palmeiras");
    await page.getByLabel("Número (ou S/N)").fill("4321");
  }
  const nome = page.getByLabel("Seu nome");
  if (await nome.count()) {
    await nome.fill(o.nome);
    await page.getByLabel("Telefone com DDD").fill(o.telefone);
  }
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  await page.getByTestId("botao-pagar").click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Aguardando o pagamento");
  // Antes de pagar: nada de etapas nem de link para guardar (o pedido ainda não está na cozinha).
  await expect(page.getByTestId("etapa-do-pedido")).toHaveCount(0);
  await expect(page.getByTestId("link-do-pedido")).toHaveCount(0);
  await page.getByTestId("codigo-de-teste").fill(CODIGO_DO_SIMULADOR);
  await page.getByTestId("simular-pagamento").click();
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
  const segredo = page.url().split("/").at(-1)!;
  return Number(consultar(`SELECT o.pedido_id FROM loja_pedido o JOIN loja_pedido_link l ON l.loja_pedido_id = o.id
    WHERE l.resumo = sha256(convert_to('loja-acompanhar:${segredo}', 'UTF8'))`));
}

for (const t of [
  { nome: "celular", width: 390, height: 844, tema: "claro", receber: "retirada" },
  { nome: "computador", width: 1440, height: 900, tema: "escuro", receber: "entrega" },
] as const) {
  test(`${t.nome}, ${t.tema}, ${t.receber}: o link, as etapas e cada item, atualizados sozinhos até o fim`, async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: URL_LOJA });
    await page.emulateMedia({ colorScheme: t.tema === "escuro" ? "dark" : "light" });
    await page.setViewportSize({ width: t.width, height: t.height });
    const telefone = t.nome === "celular" ? "(32) 99876-1234" : "(32) 98765-4321";
    const pedidoId = await pedirEPagar(page, { receber: t.receber, nome: "Gabriela Tela Sobrenome", telefone });

    // Confirmado: o primeiro nome, a etapa, a previsão, cada item e o link para guardar.
    await expect(page.getByTestId("nome-do-pedido")).toHaveText("Pedido de Gabriela");
    await expect(page.getByTestId("etapa-do-pedido")).toHaveText("Recebido");
    await expect(page.getByTestId("previsao-do-pedido")).toContainText(t.receber === "entrega" ? "Chega por volta das" : "Pronto por volta das");
    await expect(page.getByTestId("itens-do-pedido")).toContainText("X-Bacon");
    await expect(page.getByTestId("itens-do-pedido")).toContainText("Recebido");
    await expect(page.getByTestId("etapas-do-pedido").locator("li")).toHaveText(
      t.receber === "entrega"
        ? ["Recebido (agora)", "Na fila", "Em preparo", "Pronto", "Saiu para entrega", "Entregue"]
        : ["Recebido (agora)", "Na fila", "Em preparo", "Pronto", "Pronto para retirada", "Entregue"],
    );
    await expect(page.getByTestId("link-do-pedido")).toHaveValue(page.url());
    await page.getByTestId("copiar-link").click();
    await expect(page.getByText("Link copiado.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
    // Na entrega, o endereço que importa (H3 respondida pelo responsável em 17/12/2026: rua, número e bairro).
    await expect(page.getByTestId("como-receber")).toHaveText(t.receber === "entrega" ? "Entrega em Rua Secreta das Palmeiras, 4321 · Centro (exemplo)." : "Retirada na loja.");
    // Nunca o sobrenome nem o telefone.
    const texto = await page.locator("main").innerText();
    for (const proibido of ["Sobrenome", telefone, telefone.replace(/\D/g, "")]) expect(texto, proibido).not.toContain(proibido);
    await semEstouroDeLargura(page);

    // A cozinha toca no tablet: a página muda SOZINHA (sem recarregar), a cada poucos segundos.
    const recargas: string[] = [];
    page.on("framenavigated", (f) => f === page.mainFrame() && recargas.push(f.url()));
    dados("cozinha", String(pedidoId), "preparo");
    await expect(page.getByTestId("etapa-do-pedido")).toHaveText("Em preparo", { timeout: 15_000 });
    await expect(page.getByTestId("itens-do-pedido")).toContainText("Em preparo");
    await expect(page.locator('[data-etapa="recebido"]')).toHaveClass(/lo-etapa--feita/);
    dados("cozinha", String(pedidoId), "pronto");
    await expect(page.getByTestId("etapa-do-pedido")).toHaveText("Pronto", { timeout: 15_000 });
    dados("peguei", String(pedidoId));
    if (t.receber === "retirada") {
      await expect(page.getByTestId("etapa-do-pedido")).toHaveText("Pronto para retirada", { timeout: 15_000 });
      await expect(page.getByTestId("previsao-do-pedido")).toHaveCount(0);
    }
    await semEstouroDeLargura(page);

    // Aba escondida: a página não pergunta; ao voltar, pergunta na hora.
    const leituras: string[] = [];
    page.on("request", (r) => r.url().includes("/api/loja/pedido/") && leituras.push(r.url()));
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForTimeout(500);
    leituras.length = 0;
    await page.waitForTimeout(8_000);
    expect(leituras).toEqual([]);
    dados("entregar", String(pedidoId));
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(page.getByTestId("etapa-do-pedido")).toHaveText(t.receber === "entrega" ? "Saiu para entrega" : "Entregue", { timeout: 3_000 });
    if (t.receber === "entrega") await expect(page.getByTestId("previsao-do-pedido")).toContainText("Chega por volta das");
    else await expect(page.getByTestId("itens-do-pedido")).toContainText("Pronto");
    // Terminou (entregue, ou saiu para entrega: até a E29 nada mais muda; revisão do PR 344, B2): não pergunta mais.
    await page.waitForTimeout(500);
    leituras.length = 0;
    await page.waitForTimeout(7_000);
    expect(leituras).toEqual([]);
    expect(recargas).toEqual([]);
    await semEstouroDeLargura(page);

    // "Meu pedido": o pedido deste aparelho, com o caminho de volta para o link.
    const link = page.url();
    await page.goto(URL_LOJA + "/meu-pedido");
    await expect(page.getByTestId("pedidos-deste-aparelho").locator("li")).toHaveCount(1);
    await page.getByTestId("pedidos-deste-aparelho").getByRole("link", { name: "Acompanhar" }).click();
    await expect(page).toHaveURL(link);
    await semEstouroDeLargura(page);
  });
}

test("link errado ou inventado: mensagem clara, nada de pedido, e o caminho para Meu pedido", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const errado of [randomBytes(32).toString("base64url"), "curto"]) {
    await page.goto(`${URL_LOJA}/pedido/${errado}`);
    await expect(page.getByTestId("pedido-sem-dados")).toHaveText("Não encontramos este pedido. Confira o link: ele vale até 24 horas depois da entrega.");
    await expect(page.getByTestId("etapa-do-pedido")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Ver meus pedidos" })).toBeVisible();
  }
  await page.goto(URL_LOJA + "/meu-pedido");
  await expect(page.getByTestId("sem-pedidos")).toBeVisible();
  await semEstouroDeLargura(page);
});

/** Entra na conta da loja pelo código do simulador; na primeira vez, cria a conta. */
async function entrarNaConta(page: Page, email: string, criar: boolean) {
  await page.goto(URL_LOJA + "/entrar");
  await page.getByLabel("E-mail").fill(email);
  await page.getByRole("button", { name: "Receber o código" }).click();
  const codigo = (await page.getByTestId("codigo-de-teste").locator("strong").textContent())!.trim();
  await page.getByLabel("Código").fill(codigo);
  await page.getByRole("button", { name: "Entrar" }).click();
  if (criar) {
    await page.getByRole("textbox", { name: "Nome", exact: true }).fill("Helena Conta Tela");
    await page.getByLabel("Telefone com DDD").fill("(32) 97777-1234");
    await page.getByRole("checkbox", { name: /Autorizo a E-MOTION/ }).check();
    await page.getByRole("button", { name: "Criar a conta" }).click();
  }
  await expect(page.getByTestId("conta-dados")).toBeVisible();
}

test("conta: 'Seus pedidos' em Sua conta e em Meu pedido; 'Acompanhar' de outro aparelho abre um link novo; sair tira do aparelho os links da conta", async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const email = `tela.acompanhar.${Date.now()}@exemplo.com`;
  await entrarNaConta(page, email, true);
  await pedirEPagar(page, { receber: "retirada", nome: "Helena", telefone: "(32) 97777-1234" });
  const link = page.url();
  // Pago com a conta logada: o link fica guardado neste aparelho, marcado como da conta.
  expect(await guardados(page)).toEqual([expect.objectContaining({ segredo: link.split("/").at(-1), daConta: true })]);

  await page.goto(URL_LOJA + "/entrar");
  await expect(page.getByTestId("pedidos-da-conta").locator("li")).toHaveCount(1);
  await expect(page.getByTestId("pedidos-da-conta")).toContainText("Em andamento");
  await semEstouroDeLargura(page);
  // Em Meu pedido, o mesmo pedido aparece uma vez só (na lista da conta).
  await page.goto(URL_LOJA + "/meu-pedido");
  await expect(page.getByTestId("pedidos-da-conta").locator("li")).toHaveCount(1);
  await expect(page.getByTestId("pedidos-deste-aparelho")).toHaveCount(0);

  // Outro aparelho, que entra na mesma conta e não tem o link: "Acompanhar" pede um link novo do mesmo pedido.
  const outro = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.69" } });
  const p2 = await outro.newPage();
  await p2.setViewportSize({ width: 1440, height: 900 });
  await entrarNaConta(p2, email, false);
  await p2.goto(URL_LOJA + "/meu-pedido");
  await expect(p2.getByTestId("pedidos-da-conta").locator("li")).toHaveCount(1);
  await p2.getByTestId("pedidos-da-conta").getByRole("button", { name: "Acompanhar" }).click();
  await expect(p2).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  expect(p2.url()).not.toBe(link);
  await expect(p2.getByTestId("etapa-do-pedido")).toHaveText("Recebido");
  await expect(p2.getByTestId("nome-do-pedido")).toHaveText("Pedido de Helena");
  expect(await guardados(p2)).toEqual([expect.objectContaining({ segredo: p2.url().split("/").at(-1), ref: expect.any(Number) })]);
  // De volta ao Meu pedido: o link novo não aparece em dobro.
  await p2.goto(URL_LOJA + "/meu-pedido");
  await expect(p2.getByTestId("pedidos-deste-aparelho")).toHaveCount(0);
  await semEstouroDeLargura(p2);

  // Sair deste aparelho (revisão do PR 344, M2): os links que vieram da conta saem do aparelho.
  await p2.goto(URL_LOJA + "/entrar");
  await p2.getByRole("button", { name: "Sair deste aparelho" }).click();
  await expect(p2.getByText("Você saiu da conta neste aparelho.")).toBeVisible();
  expect(await guardados(p2)).toEqual([]);
  await p2.goto(URL_LOJA + "/meu-pedido");
  await expect(p2.getByTestId("sem-pedidos")).toBeVisible();
  await outro.close();

  // Sair de todos os aparelhos: o link do pedido pago com a conta sai deste aparelho também.
  await page.goto(URL_LOJA + "/entrar");
  await page.getByRole("button", { name: "Sair de todos os aparelhos" }).click();
  await expect(page.getByText("Você saiu da conta em todos os aparelhos.")).toBeVisible();
  expect(await guardados(page)).toEqual([]);
});
