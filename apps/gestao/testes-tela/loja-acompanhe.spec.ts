import { expect, test, type Page, type Request } from "@playwright/test";
import { URL_LOJA } from "./playwright.config";
import { abrirLojaParaOTeste, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";
import { perguntarDeNovo } from "./perguntar-de-novo";
import { lerDados, rodarDados } from "./rodar-dados";

/**
 * O "Acompanhe" público sem conta (ideia 28, S4; decisão 0076). Quem pediu no balcão abre o link (depois, pelo QR do
 * comprovante) sem conta e sem login: a senha, a situação e a posição na fila, que se ATUALIZAM SOZINHAS (sem recarregar)
 * quando a cozinha toca no tablet e o atendente toca Peguei e Entregue (pelo caminho de verdade, em loja-acompanhar-dados.ts).
 * Nada de nome, itens, observação ou valores na página. Terminou, para de perguntar. No celular (claro) e no computador
 * (escuro). Também: link errado e o teclado (a ordem de leitura).
 */
test.describe.configure({ mode: "serial" });

type Novo = { pedidoId: number; senha: string; segredo: string };
const criados: number[] = [];
const novos = (n: number) => {
  const r = lerDados<Novo[]>("acompanhe-dados.ts", ["novo", String(n)]);
  criados.push(...r.map((x) => x.pedidoId));
  return r;
};
const dados = (...args: string[]) => rodarDados("loja-acompanhar-dados.ts", args);
const caminhoDaApi = (segredo: string) => `/api/loja/acompanhe/${segredo}`;
/** As leituras que a página faz do Acompanhe. */
const leituras = (page: Page) => {
  const feitas: Request[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/loja/acompanhe/")) feitas.push(r);
  });
  return feitas;
};

test.beforeAll(() => abrirLojaParaOTeste());
test.afterAll(() => {
  voltarHorarioDaLoja();
  // Os pedidos deste arquivo saem das telas da cozinha (cancelados, como o caixa faria).
  if (criados.length)
    sql(`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT p.id, 'cancelado', (SELECT id FROM usuario WHERE login = 'gerente') FROM pedido p
         WHERE p.id IN (${criados.join(",")}) ON CONFLICT (pedido_id) DO NOTHING`);
});

for (const t of [
  { nome: "celular", width: 390, height: 844, tema: "claro" },
  { nome: "computador", width: 1440, height: 900, tema: "escuro" },
] as const) {
  test(`${t.nome}, ${t.tema}: a senha, a situação e a posição, atualizadas sozinhas até o Entregue; nada de nome, itens ou valores`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: t.tema === "escuro" ? "dark" : "light" });
    await page.setViewportSize({ width: t.width, height: t.height });
    const [a, b] = novos(2);
    const feitas = leituras(page);
    await page.goto(`${URL_LOJA}/acompanhe/${b!.segredo}`);

    await expect(page.getByRole("heading", { level: 1, name: "Acompanhe seu pedido" })).toBeVisible();
    await expect(page.getByTestId("acompanhe-senha")).toContainText(b!.senha);
    await expect(page.getByLabel(`Sua senha: ${b!.senha.split("").join(" ")}`)).toBeVisible();
    await expect(page.getByTestId("acompanhe-situacao")).toHaveText("Na fila");
    // B entrou depois de A, no mesmo tipo de produção: um à frente.
    await expect(page.getByTestId("acompanhe-posicao")).toHaveText("Você é o 2º (1 pedido na sua frente)");
    await expect(page.getByTestId("acompanhe-previsao")).toContainText("Pronto por volta das");
    await expect(page.locator('[aria-current="step"]')).toContainText("Na fila");
    // Nada do pedido além da senha: nem o nome, nem o item, nem a observação, nem o valor.
    const corpo = await page.locator("main").innerText();
    for (const proibido of ["Cliente Escondido", "Café Acompanhe", "Observação escondida", "15,90", "R$"]) expect(corpo).not.toContain(proibido);
    await semEstouroDeLargura(page);

    // A cozinha termina A: B vira o próximo, sozinho.
    dados("cozinha", String(a!.pedidoId), "pronto");
    await perguntarDeNovo(page, caminhoDaApi(b!.segredo));
    await expect(page.getByTestId("acompanhe-posicao")).toHaveText("Você é o próximo");
    // B no preparo: "Preparando", sem posição.
    dados("cozinha", String(b!.pedidoId), "preparo");
    await perguntarDeNovo(page, caminhoDaApi(b!.segredo));
    await expect(page.getByTestId("acompanhe-situacao")).toHaveText("Preparando");
    await expect(page.getByTestId("acompanhe-posicao")).toHaveCount(0);
    dados("cozinha", String(b!.pedidoId), "pronto");
    await perguntarDeNovo(page, caminhoDaApi(b!.segredo));
    await expect(page.getByTestId("acompanhe-situacao")).toHaveText("Pronto");
    await expect(page.getByTestId("acompanhe-previsao")).toHaveCount(0);
    // O atendente toca Peguei e Entregue: "Entregue", e a página para de perguntar (por isso não dá para pedir duas
    // perguntas como acima: a tela é acordada uma vez, e a leitura de 15 s do Pronto garante a chegada dentro do prazo).
    dados("entregar", String(b!.pedidoId));
    await page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));
    await expect(page.getByTestId("acompanhe-situacao")).toHaveText("Entregue", { timeout: 20_000 });
    await expect(page.getByTestId("acompanhe-atualizado")).toContainText("Atualizado às");
    const depois = feitas.length;
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForTimeout(500);
    expect(feitas.length).toBe(depois);
    await semEstouroDeLargura(page);
  });
}

test("link errado: 'Pedido não encontrado', sem revelar nada, e a página não fica perguntando", async ({ page }) => {
  const feitas = leituras(page);
  const errado = "A".repeat(43);
  await page.goto(`${URL_LOJA}/acompanhe/${errado}`);
  await expect(page.getByRole("heading", { name: "Pedido não encontrado" })).toBeVisible();
  await expect(page.getByTestId("acompanhe-nao-encontrado")).toHaveText(/até 2 horas depois que o pedido termina, no máximo até a meia-noite/);
  const depois = feitas.length;
  expect(depois).toBeGreaterThan(0);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(500);
  expect(feitas.length).toBe(depois);
  // A resposta da API para o errado é a mesma do formato inválido (não revela se existe).
  const r1 = await page.request.get(`${URL_LOJA}${caminhoDaApi(errado)}`);
  const r2 = await page.request.get(`${URL_LOJA}${caminhoDaApi("curto")}`);
  expect([r1.status(), await r1.text()]).toEqual([r2.status(), await r2.text()]);
  expect(r1.status()).toBe(404);
});

test("teclado e leitor de tela: a ordem de leitura e a página fora da busca", async ({ page }) => {
  const [p] = novos(1);
  await page.goto(`${URL_LOJA}/acompanhe/${p!.segredo}`);
  await expect(page.getByTestId("acompanhe-situacao")).toHaveText("Na fila");
  await expect(page.getByTestId("acompanhe-posicao")).toHaveText("Você é o próximo");
  // A situação é anunciada quando muda (aria-live) e as etapas dizem qual é a de agora.
  await expect(page.locator('[aria-live="polite"]').filter({ has: page.getByTestId("acompanhe-situacao") })).toHaveCount(1);
  await expect(page.getByRole("list", { name: "Etapas do pedido" }).getByRole("listitem")).toHaveCount(4);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
});
