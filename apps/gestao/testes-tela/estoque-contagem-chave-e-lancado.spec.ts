import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { consultar, entrar, sql } from "./ajudas";

/**
 * Revisões dos PRs 693 e 711 (29/12/2026), na tela do Estoque e do Clube:
 * - A chave contra toque duplo troca SÓ quando o servidor grava. O caso real: a 1ª tentativa grava e a resposta se
 *   perde ("Sem conexão"); a pessoa corrige um campo e toca de novo; o servidor responde 409 ("já foi gravado com outros
 *   dados"), porque a 1ª GRAVOU. A tela mantém a chave, mostra a frase e o toque seguinte continua recusado: uma gravação
 *   só. Na contagem, na Perda (`useEnvio`, o hook dos formulários do estoque) e no Dar entrada (chave própria).
 * - Custos do estoque, "Diferenças das contagens": a linha em que a falta passou do que havia mostra "Lançado no
 *   estoque" (e a frase da falta); a planilha tem a coluna "Lançado no estoque".
 * - Clube: ao voltar para a tela, o painel é lido de novo (hora da loja e regras atualizadas); o erro de antes some quando
 *   a leitura dá certo (L1); o que a pessoa digitou não se perde quando as regras mudam fora (L2); e uma resposta
 *   atrasada não cobre a de uma leitura mais nova (L4).
 * - Corrigir o custo de uma entrada (L3): o mesmo cenário real da chave (uma correção só).
 * Só dados fictícios.
 */
test.describe.configure({ mode: "serial" });

const SUFIXO = Math.random().toString(36).slice(2, 9).replace(/[0-9]/g, (c) => "qrstuvwxyz"[Number(c)]!);
const ITEM = `Cominho chave ${SUFIXO}`;
const ITEM_PERDA = `Páprica chave ${SUFIXO}`;
const ITEM_ENTRADA = `Cúrcuma chave ${SUFIXO}`;
const ITEM_CUSTO = `Canela chave ${SUFIXO}`;

test.beforeAll(() => {
  sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque) VALUES ('${ITEM}', 'g', 'g', 'cozinha')`);
  sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque) VALUES ('${ITEM_PERDA}', 'g', 'g', 'cozinha')`);
  sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque) VALUES ('${ITEM_ENTRADA}', 'g', 'g', 'cozinha')`);
  sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque) VALUES ('${ITEM_CUSTO}', 'g', 'g', 'cozinha')`);
});

/**
 * Na rota dada (POST): a 1ª chamada CHEGA ao servidor (que grava) e a resposta é cortada (a tela vê "Sem conexão"); as
 * outras vão ao servidor de verdade. Guarda a chave de cada chamada e o status que o servidor deu à 1ª.
 */
async function respostaPerdidaNa(page: Page, caminho: string) {
  const chaves: string[] = [];
  const primeira = { status: 0 };
  await page.route(
    (u) => u.pathname === caminho,
    async (rota) => {
      if (rota.request().method() !== "POST") return rota.continue();
      chaves.push(String((rota.request().postDataJSON() as { chave?: unknown }).chave));
      if (chaves.length > 1) return rota.continue();
      primeira.status = (await rota.fetch()).status();
      return rota.abort("connectionfailed");
    },
  );
  return { chaves, primeira };
}

/** A frase do servidor no 409 em que a 1ª tentativa já gravou (com outros dados): pede para abrir a tela de novo. */
const OUTROS_DADOS = /já foi (gravado|aberta) com outros dados\. Abra a tela de novo\./;

test("contagem: gravou e a resposta se perdeu; com o motivo corrigido o servidor recusa (409) e a tela mantém a chave: abre uma só", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");
  await page.goto("/estoque");
  await page.getByRole("tab", { name: "Contagem" }).click();
  await page.getByLabel("Buscar item para contar").fill(ITEM);
  await page.getByRole("checkbox", { name: ITEM, exact: true }).check();
  await page.getByLabel("Motivo da contagem").fill("Conferir o pote");
  const { chaves, primeira } = await respostaPerdidaNa(page, "/api/estoque/contagens");
  const comecar = page.getByRole("button", { name: "Começar a contar 1 item" });
  await comecar.click();
  await expect(page.getByText("Sem conexão com o servidor.", { exact: false })).toBeVisible();
  expect(primeira.status).toBeLessThan(300);
  // A pessoa corrige o motivo e toca de novo: a 1ª já abriu a contagem, então o servidor recusa (e a tela explica).
  await page.getByLabel("Motivo da contagem").fill("Conferir o pote grande");
  await comecar.click();
  await expect(page.getByText(OUTROS_DADOS)).toBeVisible();
  await comecar.click();
  await expect(page.getByText(OUTROS_DADOS)).toBeVisible();
  await expect.poll(() => chaves.length).toBe(3);
  // A mesma chave nas três (a recusa não troca): uma contagem só aberta para o item.
  expect(new Set(chaves).size).toBe(1);
  const contagens = () => consultar(`SELECT count(*) FROM estoque_contagem WHERE chave = '${chaves[0]}'`);
  expect(contagens()).toBe("1");
  const id = consultar(`SELECT id FROM estoque_contagem WHERE chave = '${chaves[0]}'`);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  // Deixa o teste limpo: cancela a contagem aberta.
  const r = await page.request.post("/api/estoque/contagens/cancelar", { data: { contagemId: Number(id), observacao: "Teste da chave da contagem (fictício)" } });
  expect(r.status(), await r.text()).toBeLessThan(300);
});

test("perda (useEnvio): gravou e a resposta se perdeu; corrigida de 10 g para 12 g, o servidor recusa (409) e a tela mantém a chave: uma perda só", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");
  const id = Number(consultar(`SELECT id FROM ingrediente WHERE nome = '${ITEM_PERDA}'`));
  const entrada = await page.request.post("/api/estoque/entradas", { data: { chave: crypto.randomUUID(), itens: [{ ingredienteId: id, quantidade: "500", unidade: "g", local: "em_uso" }] } });
  expect(entrada.status(), await entrada.text()).toBe(201);
  const saldo = () => consultar(`SELECT sum(s.quantidade)::numeric::text FROM estoque_saldo s JOIN estoque_item e ON e.id = s.item_id WHERE e.ingrediente_id = ${id}`);
  await page.goto("/estoque");
  await page.getByLabel("Buscar item").fill(ITEM_PERDA);
  await page.getByTestId(`item-${ITEM_PERDA}`).getByRole("button", { name: `Abrir ${ITEM_PERDA}` }).click();
  const gaveta = page.getByTestId("detalhe-do-item");
  await gaveta.getByRole("button", { name: "Perda", exact: true }).click();
  const form = gaveta.getByTestId("form-perda");
  await form.getByLabel("Onde está").selectOption("em_uso");
  await form.getByLabel("Quantidade").fill("10");
  await form.getByLabel("Unidade").selectOption("g");
  const { chaves, primeira } = await respostaPerdidaNa(page, "/api/estoque/perda");
  const gravar = form.getByRole("button", { name: "Gravar" });
  await gravar.click();
  await expect(gaveta.getByText("Sem conexão com o servidor.", { exact: false })).toBeVisible();
  expect(primeira.status).toBeLessThan(300);
  const depoisDaPrimeira = saldo();
  expect(Number(depoisDaPrimeira)).toBe(490);
  // Corrige para 12 g e toca: a 1ª já gravou os 10 g, o servidor recusa e a tela explica; tocar de novo continua recusado.
  await form.getByLabel("Quantidade").fill("12");
  await gravar.click();
  await expect(gaveta.getByText(OUTROS_DADOS)).toBeVisible();
  await gravar.click();
  await expect(gaveta.getByText(OUTROS_DADOS)).toBeVisible();
  await expect.poll(() => chaves.length).toBe(3);
  expect(new Set(chaves).size).toBe(1);
  // Uma perda só (a de 10 g): o saldo continua 490 (com chave nova no 409 seria 478, com duas perdas).
  expect(Number(saldo())).toBe(490);
  expect(consultar(`SELECT count(*) FROM estoque_movimento WHERE chave = '${chaves[0]}'`)).toBe("1");
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("dar entrada (chave própria): gravou e a resposta se perdeu; corrigida de 3 para 4, o servidor recusa (409) e a tela mantém a chave: uma entrada só", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");
  const id = Number(consultar(`SELECT id FROM ingrediente WHERE nome = '${ITEM_ENTRADA}'`));
  const saldo = () => consultar(`SELECT coalesce(sum(s.quantidade), 0)::numeric::text FROM estoque_saldo s JOIN estoque_item e ON e.id = s.item_id WHERE e.ingrediente_id = ${id}`);
  await page.goto("/estoque");
  await page.getByRole("tab", { name: "Dar entrada" }).click();
  const item1 = page.getByTestId("linha-da-entrada-1");
  await item1.getByLabel("Ingrediente", { exact: true }).selectOption({ label: ITEM_ENTRADA });
  await item1.getByLabel("Quantidade", { exact: true }).fill("3");
  const { chaves, primeira } = await respostaPerdidaNa(page, "/api/estoque/entradas");
  const darEntrada = page.getByRole("complementary", { name: "Para dar entrada" }).getByRole("button", { name: "Dar entrada em 1 item" });
  await darEntrada.click();
  await expect(page.getByText("Sem conexão com o servidor.", { exact: false })).toBeVisible();
  expect(primeira.status).toBeLessThan(300);
  const depoisDaPrimeira = saldo();
  expect(Number(depoisDaPrimeira)).toBeGreaterThan(0);
  // Corrige para 4 e toca: a 1ª já gravou, o servidor recusa e a tela explica; tocar de novo continua recusado.
  await item1.getByLabel("Quantidade", { exact: true }).fill("4");
  await darEntrada.click();
  await expect(page.getByText(OUTROS_DADOS)).toBeVisible();
  await darEntrada.click();
  await expect(page.getByText(OUTROS_DADOS)).toBeVisible();
  await expect.poll(() => chaves.length).toBe(3);
  expect(new Set(chaves).size).toBe(1);
  // Uma entrada só: o saldo é o da 1ª (com chave nova no 409 entraria a 2ª, com o valor em dobro).
  expect(saldo()).toBe(depoisDaPrimeira);
  expect(consultar(`SELECT count(*) FROM estoque_movimento WHERE chave = '${chaves[0]}'`)).toBe("1");
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("corrigir o custo (chave própria): gravou e a resposta se perdeu; corrigido de 10,00 para 12,00, o servidor recusa (409) e a tela mantém a chave: uma correção só", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");
  const id = Number(consultar(`SELECT id FROM ingrediente WHERE nome = '${ITEM_CUSTO}'`));
  const entrada = await page.request.post("/api/estoque/entradas", {
    data: { chave: crypto.randomUUID(), itens: [{ ingredienteId: id, quantidade: "500", unidade: "g", local: "em_uso", valorCentavos: 800 }] },
  });
  expect(entrada.status(), await entrada.text()).toBe(201);
  const entradaId = String(((await entrada.json()) as { movimentoId: string | number }).movimentoId);
  await page.goto("/estoque/compras");
  await page.getByRole("tab", { name: "Entradas" }).click();
  await page.getByTestId(`entrada-${entradaId}`).getByRole("button", { name: /^Abrir compra de/ }).click();
  const gaveta = page.getByTestId("gaveta-da-entrada");
  await gaveta.getByRole("button", { name: "Corrigir o custo" }).click();
  const valor = gaveta.getByLabel(`Valor certo de ${ITEM_CUSTO} (R$)`);
  await valor.fill("10,00");
  const { chaves, primeira } = await respostaPerdidaNa(page, "/api/estoque/entradas/custo");
  const gravar = gaveta.getByRole("button", { name: "Gravar o custo certo" });
  await gravar.click();
  await expect(gaveta.getByText("Sem conexão com o servidor.", { exact: false })).toBeVisible();
  expect(primeira.status).toBeLessThan(300);
  // Corrige para 12,00 e toca: a 1ª já gravou os 10,00, o servidor recusa e a tela explica; tocar de novo continua recusado.
  await valor.fill("12,00");
  await gravar.click();
  await expect(gaveta.getByText(OUTROS_DADOS)).toBeVisible();
  await gravar.click();
  await expect(gaveta.getByText(OUTROS_DADOS)).toBeVisible();
  await expect.poll(() => chaves.length).toBe(3);
  // A mesma chave nas três (a recusa não troca): uma correção só, a de 10,00 (com chave nova no 409, entraria a de 12,00).
  expect(new Set(chaves).size).toBe(1);
  expect(consultar(`SELECT count(*) FROM estoque_movimento WHERE chave = '${chaves[0]}' AND tipo = 'custo'`)).toBe("1");
  expect(consultar(`SELECT count(*) FROM estoque_movimento WHERE tipo = 'custo' AND corrige_custo_de = ${entradaId}`)).toBe("1");
  expect(consultar(`SELECT ci.valor_informado::text FROM estoque_movimento_item ci JOIN estoque_movimento c ON c.id = ci.movimento_id WHERE c.chave = '${chaves[0]}'`)).toBe("1000");
  await page.unrouteAll({ behavior: "ignoreErrors" });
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

test("clube: ao voltar para a tela, o painel é lido de novo (hora da loja e regras atualizadas)", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  let leituras = 0;
  page.on("request", (r) => {
    if (r.method() === "GET" && new URL(r.url()).pathname === "/api/clube") leituras++;
  });
  await page.goto("/clube");
  await expect(page.getByTestId("frase-da-previa")).toBeVisible();
  await expect.poll(() => leituras).toBe(1);
  // A aba some (celular dormindo) e volta.
  const mudar = (estado: "hidden" | "visible") =>
    page.evaluate((e) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => e });
      document.dispatchEvent(new Event("visibilitychange"));
    }, estado);
  await mudar("hidden");
  await page.waitForTimeout(300);
  expect(leituras).toBe(1);
  await mudar("visible");
  await expect.poll(() => leituras).toBe(2);
});

/** A aba some (celular dormindo) e volta: o navegador avisa a tela, que lê o painel de novo. */
const sairEVoltar = async (page: Page) => {
  const mudar = (estado: "hidden" | "visible") =>
    page.evaluate((e) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => e });
      document.dispatchEvent(new Event("visibilitychange"));
    }, estado);
  await mudar("hidden");
  await mudar("visible");
};

/** O painel do Clube como se outra pessoa tivesse mudado as regras: o desconto e a hora da última mudança. */
const comRegrasNovas = (corpo: string, descontoPb: number, atualizadoEm: string, versao?: number) => {
  const p = JSON.parse(corpo) as { regras: Record<string, unknown>; versao?: { numero: number; valeDesde: string } | null };
  p.regras.descontoPb = descontoPb;
  p.regras.atualizadoEm = atualizadoEm;
  if (versao !== undefined) p.versao = { numero: versao, valeDesde: p.versao?.valeDesde ?? atualizadoEm };
  return JSON.stringify(p);
};

test("clube (L1): abriu sem conexão e a internet voltou; ao voltar para a tela o painel chega e o erro some", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  let cortar = true;
  await page.route(
    (u) => u.pathname === "/api/clube",
    (rota) => (cortar && rota.request().method() === "GET" ? rota.abort("connectionfailed") : rota.continue()),
  );
  await page.goto("/clube");
  await expect(page.getByText("Sem conexão com o servidor.", { exact: false })).toBeVisible();
  cortar = false;
  await sairEVoltar(page);
  await expect(page.getByTestId("frase-da-previa")).toBeVisible();
  await expect(page.getByText("Sem conexão com o servidor.", { exact: false })).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("clube (L2): com o desconto digitado, regras mudadas fora não apagam o digitado; avisa, e o botão mostra as novas", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await page.goto("/clube");
  const percentual = page.getByTestId("aba-desconto").getByLabel("Desconto (%)");
  await expect(percentual).toBeVisible();
  // O que a pessoa digita: diferente do que está salvo (o clube.spec pode ter deixado 17%).
  const digitado = (await percentual.inputValue()) === "17" ? "18" : "17";
  // Outra pessoa salvou (a resposta do servidor com regras novas: 23%), enquanto esta pessoa digitava.
  await page.route(
    (u) => u.pathname === "/api/clube",
    async (rota) => {
      if (rota.request().method() !== "GET") return rota.continue();
      const r = await rota.fetch();
      return rota.fulfill({ response: r, body: comRegrasNovas(await r.text(), 2300, "2026-12-29T18:00:00.000Z") });
    },
  );
  await percentual.fill(digitado);
  await sairEVoltar(page);
  const aviso = page.getByTestId("regras-mudaram");
  await expect(aviso).toContainText("As regras do Clube mudaram enquanto você estava fora. Salve ou descarte para ver as novas.");
  // O que a pessoa digitou continua (antes, a aba recomeçava com o valor salvo).
  await expect(percentual).toHaveValue(digitado);
  // "Descartar e ver as regras novas": a aba recomeça com as regras novas e o aviso some.
  await aviso.getByRole("button", { name: "Descartar e ver as regras novas" }).click();
  await expect(percentual).toHaveValue("23");
  await expect(aviso).toHaveCount(0);
  // Sem nada digitado, a leitura ao voltar troca direto, sem aviso (as regras mudaram de novo: 25%).
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.route(
    (u) => u.pathname === "/api/clube",
    async (rota) => {
      if (rota.request().method() !== "GET") return rota.continue();
      const r = await rota.fetch();
      return rota.fulfill({ response: r, body: comRegrasNovas(await r.text(), 2500, "2026-12-29T19:00:00.000Z") });
    },
  );
  await sairEVoltar(page);
  await expect(percentual).toHaveValue("25");
  await expect(page.getByTestId("regras-mudaram")).toHaveCount(0);
  // Descartar pelo "Desfazer mudanças" também mostra as novas (31%), sem precisar do botão do aviso.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.route(
    (u) => u.pathname === "/api/clube",
    async (rota) => {
      if (rota.request().method() !== "GET") return rota.continue();
      const r = await rota.fetch();
      return rota.fulfill({ response: r, body: comRegrasNovas(await r.text(), 3100, "2026-12-29T20:00:00.000Z") });
    },
  );
  await percentual.fill("19");
  await sairEVoltar(page);
  await expect(page.getByTestId("regras-mudaram")).toBeVisible();
  await expect(percentual).toHaveValue("19");
  await page.getByTestId("aba-desconto").getByRole("button", { name: "Desfazer mudanças" }).click();
  await expect(percentual).toHaveValue("31");
  await expect(page.getByTestId("regras-mudaram")).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("clube (L4): a leitura ao voltar chega atrasada, depois da leitura de depois de salvar; a mais nova fica na tela", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await page.goto("/clube");
  const percentual = page.getByTestId("aba-desconto").getByLabel("Desconto (%)");
  await expect(percentual).toBeVisible();
  const versao = page.getByTestId("versao-do-clube");
  // Diferente do que está salvo, para o "Salvar desconto" ficar ligado.
  const digitado = (await percentual.inputValue()) === "17" ? "18" : "17";
  let leitura = 0;
  let salvou = false;
  await page.route(
    (u) => u.pathname === "/api/clube" || u.pathname === "/api/clube/regras",
    async (rota) => {
      const pedido = rota.request();
      // O salvar não grava de verdade (as regras do Clube ficam como estão para os outros testes): responde que gravou.
      if (new URL(pedido.url()).pathname === "/api/clube/regras") {
        salvou = true;
        return rota.fulfill({ status: 200, contentType: "application/json", body: "{}" });
      }
      if (pedido.method() !== "GET") return rota.continue();
      const n = ++leitura;
      const r = await rota.fetch();
      const corpo = await r.text();
      // 1ª: a leitura ao voltar, com o painel de antes de salvar, chega 2 s depois. 2ª: a de depois de salvar, na hora.
      if (n === 1) {
        await new Promise((ok) => setTimeout(ok, 2_000));
        return rota.fulfill({ response: r, body: corpo });
      }
      return rota.fulfill({ response: r, body: comRegrasNovas(corpo, Number(digitado) * 100, "2026-12-29T21:00:00.000Z", 777) });
    },
  );
  await percentual.fill(digitado);
  await sairEVoltar(page);
  await expect.poll(() => leitura).toBe(1);
  await page.getByTestId("aba-desconto").getByRole("button", { name: "Salvar desconto" }).click();
  await expect.poll(() => salvou).toBe(true);
  await expect.poll(() => leitura).toBe(2);
  await expect(versao).toContainText("versão 777");
  // Passou a hora da resposta atrasada: a tela continua com a mais nova.
  await page.waitForTimeout(2_500);
  await expect(versao).toContainText("versão 777");
  await expect(percentual).toHaveValue(digitado);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
