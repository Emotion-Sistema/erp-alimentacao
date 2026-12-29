import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { consultar, entrar, sql } from "./ajudas";

/**
 * Revisão do PR 693 (29/12/2026), na tela do Estoque:
 * - Contagem: a chave contra toque duplo troca quando o servidor responde, também na recusa (4xx), para o próximo toque
 *   não ficar preso na chave da tentativa recusada; sem resposta (5xx, sem conexão) a chave fica (o reenvio é a mesma
 *   abertura).
 * - Os outros formulários do estoque (`useEnvio`, aqui o de Perda) e o Dar entrada (chave própria, mesma função
 *   `servidorRespondeu`): a mesma regra da chave.
 * - Custos do estoque, "Diferenças das contagens": a linha em que a falta passou do que havia mostra "Lançado no
 *   estoque" (e a frase da falta); a planilha tem a coluna "Lançado no estoque".
 * Só dados fictícios.
 */
test.describe.configure({ mode: "serial" });

const SUFIXO = Math.random().toString(36).slice(2, 9).replace(/[0-9]/g, (c) => "qrstuvwxyz"[Number(c)]!);
const ITEM = `Cominho chave ${SUFIXO}`;
const ITEM_PERDA = `Páprica chave ${SUFIXO}`;
const ITEM_ENTRADA = `Cúrcuma chave ${SUFIXO}`;

test.beforeAll(() => {
  sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque) VALUES ('${ITEM}', 'g', 'g', 'cozinha')`);
  sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque) VALUES ('${ITEM_PERDA}', 'g', 'g', 'cozinha')`);
  sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque) VALUES ('${ITEM_ENTRADA}', 'g', 'g', 'cozinha')`);
});

test("contagem: a chave troca na recusa do servidor (4xx) e fica sem resposta (5xx, sem conexão)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");
  await page.goto("/estoque");
  await page.getByRole("tab", { name: "Contagem" }).click();
  await page.getByLabel("Buscar item para contar").fill(ITEM);
  await page.getByRole("checkbox", { name: ITEM, exact: true }).check();

  // As aberturas de contagem: 1ª recusada (409), 2ª erro do servidor (500), 3ª sem conexão; a 4ª vai ao servidor de verdade.
  const chaves: string[] = [];
  await page.route(
    (u) => u.pathname === "/api/estoque/contagens",
    async (rota) => {
      if (rota.request().method() !== "POST") return rota.continue();
      chaves.push(String((rota.request().postDataJSON() as { chave?: unknown }).chave));
      const n = chaves.length;
      if (n === 1) return rota.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ mensagem: "Recusa de teste da contagem." }) });
      if (n === 2) return rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste do servidor." }) });
      if (n === 3) return rota.abort("connectionfailed");
      return rota.continue();
    },
  );
  const comecar = page.getByRole("button", { name: "Começar a contar 1 item" });
  await comecar.click();
  await expect(page.getByText("Recusa de teste da contagem.")).toBeVisible();
  await comecar.click();
  await expect(page.getByText("Falha de teste do servidor.")).toBeVisible();
  await comecar.click();
  await expect(page.getByText("Sem conexão com o servidor.", { exact: false })).toBeVisible();
  await comecar.click();
  const tela = page.getByTestId("tela-de-contar");
  await expect(tela.getByTestId("situacao-da-contagem")).toHaveText("Aberta");
  expect(chaves).toHaveLength(4);
  // Depois da recusa (4xx): chave nova. Depois do 500 e da falta de conexão: a mesma (o reenvio é a mesma abertura).
  expect(chaves[1]).not.toBe(chaves[0]);
  expect(chaves[2]).toBe(chaves[1]);
  expect(chaves[3]).toBe(chaves[2]);
  for (const c of chaves) expect(c).toMatch(/^[0-9a-f-]{36}$/);
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // A contagem aberta pela 4ª fica com a chave dela (a da tentativa recusada não foi gravada).
  await expect.poll(() => Number(consultar(`SELECT count(*) FROM estoque_contagem WHERE chave = '${chaves[3]}'`))).toBe(1);
  await expect.poll(() => Number(consultar(`SELECT count(*) FROM estoque_contagem WHERE chave = '${chaves[0]}'`))).toBe(0);

  // Deixa o teste limpo: cancela a contagem aberta.
  await tela.getByRole("button", { name: "Cancelar a contagem" }).click();
  await tela.getByLabel("Por que cancelar").fill("Teste da chave da contagem (fictício)");
  await tela.locator("form").getByRole("button", { name: "Cancelar a contagem" }).click();
  await expect(tela.getByTestId("situacao-da-contagem")).toHaveText("Cancelada");
});

test("formulários do estoque (useEnvio, Perda): a chave troca na recusa (4xx) e fica sem resposta (5xx, sem conexão)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");
  const id = Number(consultar(`SELECT id FROM ingrediente WHERE nome = '${ITEM_PERDA}'`));
  const entrada = await page.request.post("/api/estoque/entradas", { data: { chave: crypto.randomUUID(), itens: [{ ingredienteId: id, quantidade: "500", unidade: "g", local: "em_uso" }] } });
  expect(entrada.status(), await entrada.text()).toBe(201);
  await page.goto("/estoque");
  await page.getByLabel("Buscar item").fill(ITEM_PERDA);
  await page.getByTestId(`item-${ITEM_PERDA}`).getByRole("button", { name: `Abrir ${ITEM_PERDA}` }).click();
  const gaveta = page.getByTestId("detalhe-do-item");
  await gaveta.getByRole("button", { name: "Perda", exact: true }).click();
  const form = gaveta.getByTestId("form-perda");
  await form.getByLabel("Onde está").selectOption("em_uso");
  await form.getByLabel("Quantidade").fill("10");
  await form.getByLabel("Unidade").selectOption("g");

  // As perdas: 1ª recusada (409), 2ª erro do servidor (500), 3ª sem conexão; a 4ª vai ao servidor de verdade.
  const chaves: string[] = [];
  await page.route(
    (u) => u.pathname === "/api/estoque/perda",
    async (rota) => {
      chaves.push(String((rota.request().postDataJSON() as { chave?: unknown }).chave));
      const n = chaves.length;
      if (n === 1) return rota.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ mensagem: "Recusa de teste da perda." }) });
      if (n === 2) return rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste da perda." }) });
      if (n === 3) return rota.abort("connectionfailed");
      return rota.continue();
    },
  );
  const gravar = form.getByRole("button", { name: "Gravar" });
  await gravar.click();
  await expect(gaveta.getByText("Recusa de teste da perda.")).toBeVisible();
  await gravar.click();
  await expect(gaveta.getByText("Falha de teste da perda.")).toBeVisible();
  await gravar.click();
  await expect(gaveta.getByText("Sem conexão com o servidor.", { exact: false })).toBeVisible();
  await gravar.click();
  await expect(gaveta.getByTestId("lancamento-feito")).toBeVisible();
  expect(chaves).toHaveLength(4);
  expect(chaves[1]).not.toBe(chaves[0]);
  expect(chaves[2]).toBe(chaves[1]);
  expect(chaves[3]).toBe(chaves[2]);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  // Uma perda só, com a chave da 4ª tentativa: 500 g - 10 g.
  await expect.poll(() => consultar(`SELECT (sum(s.quantidade) = 490)::text FROM estoque_saldo s JOIN estoque_item e ON e.id = s.item_id WHERE e.ingrediente_id = ${id}`)).toBe("true");
});

test("dar entrada (chave própria): a chave troca na recusa (4xx), fica no 500 e a entrada é gravada uma vez só", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");
  await page.goto("/estoque");
  await page.getByRole("tab", { name: "Dar entrada" }).click();
  const form = page.getByTestId("form-entrada");
  const item1 = page.getByTestId("linha-da-entrada-1");
  await item1.getByLabel("Ingrediente", { exact: true }).selectOption({ label: ITEM_ENTRADA });
  await item1.getByLabel("Quantidade", { exact: true }).fill("3");

  // As entradas: 1ª recusada (409), 2ª erro do servidor (500); a 3ª vai ao servidor de verdade.
  const chaves: string[] = [];
  await page.route(
    (u) => u.pathname === "/api/estoque/entradas",
    async (rota) => {
      if (rota.request().method() !== "POST") return rota.continue();
      chaves.push(String((rota.request().postDataJSON() as { chave?: unknown }).chave));
      const n = chaves.length;
      if (n === 1) return rota.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ mensagem: "Recusa de teste da entrada." }) });
      if (n === 2) return rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste da entrada." }) });
      return rota.continue();
    },
  );
  const darEntrada = page.getByRole("complementary", { name: "Para dar entrada" }).getByRole("button", { name: "Dar entrada em 1 item" });
  await darEntrada.click();
  await expect(page.getByText("Recusa de teste da entrada.")).toBeVisible();
  await darEntrada.click();
  await expect(page.getByText("Falha de teste da entrada.")).toBeVisible();
  await darEntrada.click();
  await expect(page.getByTestId("entrada-gravada")).toHaveText("Entrada gravada: 1 item.");
  expect(chaves).toHaveLength(3);
  expect(chaves[1]).not.toBe(chaves[0]);
  expect(chaves[2]).toBe(chaves[1]);
  await expect(form).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  // Uma entrada só, com a chave da 3ª tentativa; a da recusada nunca chegou ao banco.
  const id = Number(consultar(`SELECT id FROM ingrediente WHERE nome = '${ITEM_ENTRADA}'`));
  await expect.poll(() => consultar(`SELECT count(*) FROM estoque_movimento WHERE chave = '${chaves[2]}'`)).toBe("1");
  expect(consultar(`SELECT count(*) FROM estoque_movimento WHERE chave = '${chaves[0]}'`)).toBe("0");
  expect(consultar(`SELECT (sum(s.quantidade) > 0)::text FROM estoque_saldo s JOIN estoque_item e ON e.id = s.item_id WHERE e.ingrediente_id = ${id}`)).toBe("true");
});

test("custos do estoque: a falta limitada mostra 'Lançado no estoque' na linha e na planilha", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // Duas linhas fictícias: uma falta que passou do que havia (diferença -500 g, lançado só -200 g) e uma sobra comum.
  const linha = (extra: Record<string, unknown>) => ({
    contagemId: 990001,
    tipo: "item",
    area: "cozinha",
    fechadaEm: "2026-12-29T15:00:00.000Z",
    itemId: 990001,
    unidade: "g",
    local: "em_uso",
    valorCentavos: null,
    ...extra,
  });
  const diferencas = {
    linhas: [
      linha({ nome: `Falta limitada ${SUFIXO}`, esperado: "500", contado: "0", diferenca: "-500", aplicado: "-200" }),
      linha({ contagemId: 990002, itemId: 990002, nome: `Sobra comum ${SUFIXO}`, esperado: "100", contado: "150", diferenca: "50", aplicado: "50" }),
    ],
    cortado: false,
    faltaCentavos: null,
    sobraCentavos: null,
  };
  await page.route(
    (u) => u.pathname === "/api/estoque/relatorios/contagens",
    (rota) => rota.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(diferencas) }),
  );
  await entrar(page, "gerente");
  await page.goto("/estoque/custos");
  const difs = page.getByTestId("relatorio-diferencas");
  const limitada = difs.locator("li", { hasText: `Falta limitada ${SUFIXO}` });
  await expect(limitada.getByTestId("diferenca-limitada")).toContainText("Lançado no estoque: -200");
  await expect(limitada.getByTestId("diferenca-limitada")).toContainText("(não havia mais para tirar no fechamento)");
  // A sobra lançou o mesmo da diferença: sem a frase.
  const comum = difs.locator("li", { hasText: `Sobra comum ${SUFIXO}` });
  await expect(comum).toBeVisible();
  await expect(comum.getByTestId("diferenca-limitada")).toHaveCount(0);

  // A planilha: a coluna "Lançado no estoque" logo depois da "Diferença", com o lançado de cada linha.
  const baixa = page.waitForEvent("download");
  await difs.getByRole("button", { name: "Baixar planilha (.csv)" }).click();
  const arquivo = await (await baixa).path();
  const linhas = (await readFile(arquivo!, "utf8")).replace(/^\ufeff/, "").trim().split("\r\n").map((l) => l.split(";"));
  const cabecalho = linhas[0]!;
  const col = cabecalho.indexOf("Lançado no estoque");
  expect(col).toBe(cabecalho.indexOf("Diferença") + 1);
  const daLinha = (nome: string) => linhas.find((l) => l.includes(nome))!;
  expect(daLinha(`Falta limitada ${SUFIXO}`)[col - 1]).toBe("-500");
  expect(daLinha(`Falta limitada ${SUFIXO}`)[col]).toBe("-200");
  expect(daLinha(`Sobra comum ${SUFIXO}`)[col]).toBe("50");
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
