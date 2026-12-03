import { expect, test, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, fecharPedidosAbertos, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

// Disponibilidade (E12, decisão 0033): selos do cardápio no Novo pedido, o botão "Acabou" da cozinha
// (o produto some do cardápio do atendente na hora e volta com "Voltou") e a margem do delivery na
// gaveta do item do estoque. Só dados fictícios.

test.describe.configure({ mode: "serial" });

const SUFIXO = Math.random().toString(36).slice(2, 9).replace(/[0-9]/g, (c) => "qrstuvwxyz"[Number(c)]!);
const PRATO = `Prato da vez ${SUFIXO}`;
const ITEM = `Carne tela ${SUFIXO}`;

// Lançar grava no servidor (E13), que confere o horário: a loja fica aberta durante o arquivo.
test.afterAll(() => voltarHorarioDaLoja());
test.beforeAll(() => {
  abrirLojaParaOTeste();
  fecharPedidosAbertos();
  // Um produto só deste teste (ninguém mais lança), sem ficha: o estoque não limita.
  sql(`INSERT INTO produto (nome, categoria_id, tipo_producao_id, preco_centavos, tempo_preparo_min, ordem)
       SELECT '${PRATO}', c.id, t.id, 1990, 10, 990 FROM categoria c, tipo_producao t WHERE c.nome = 'Almoço' AND t.nome = 'Pratos e grelhados'`);
  sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque) VALUES ('${ITEM}', 'g', 'kg', 'cozinha')`);
});

/** O cardápio da tela com situações escolhidas (a hora em que o teste roda não muda o resultado). */
async function cardapioCom(page: Page, situacoes: Record<string, { situacao: string; voltaAs?: string }>) {
  await page.route("**/api/cardapio", async (rota) => {
    const resposta = await rota.fetch();
    const lista = ((await resposta.json()) as { nome: string; situacao: string; voltaAs: string | null }[]).map((p) => ({
      ...p,
      situacao: situacoes[p.nome]?.situacao ?? "disponivel",
      voltaAs: situacoes[p.nome]?.voltaAs ?? null,
    }));
    await rota.fulfill({ response: resposta, json: lista });
  });
}

test("Novo pedido: selos de esgotado, acabou, fora do horário e últimas unidades; só o que pode ser vendido lança", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "atendente");
  await cardapioCom(page, {
    "Café expresso": { situacao: "ultimas" },
    "Pão de queijo": { situacao: "esgotado" },
    "X-Salada": { situacao: "acabou" },
    "Prato executivo de frango": { situacao: "fora_do_horario", voltaAs: "11:00" },
  });
  await page.goto("/atendimento/novo-pedido?mesa=4");
  await expect(page.getByRole("button", { name: "Pão de queijo: Esgotado" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "X-Salada: Acabou" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Prato executivo de frango: Volta às 11:00" })).toBeDisabled();
  const cafe = page.getByRole("button", { name: /^Lançar Café expresso, .*, últimas unidades$/ });
  await expect(cafe.getByTestId("selo-da-situacao")).toHaveText("Últimas unidades");
  await cafe.click();
  await expect(page.getByLabel("Quantidade de Café expresso")).toHaveText("1");
  // O que não pode ser vendido não entra na comanda (o toque não faz nada).
  await page.getByRole("button", { name: "Pão de queijo: Esgotado" }).click({ force: true });
  await expect(page.getByTestId("comanda-itens")).not.toContainText("Pão de queijo");
  for (const t of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(t);
    await semEstouroDeLargura(page);
  }
});

test("Produção: a cozinheira toca em Acabou, o produto sai do cardápio do atendente; Voltou devolve", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "cozinheira");
  await page.goto("/producao");
  const venda = page.getByTestId("o-que-esta-a-venda");
  await venda.getByLabel("Buscar produto à venda").fill(PRATO);
  const linha = venda.getByTestId(`venda-${PRATO}`);
  await linha.getByRole("button", { name: `Acabou: ${PRATO}` }).click();
  await expect(venda.getByTestId("venda-feito")).toContainText("saiu de todos os canais");
  await expect(linha.getByTestId("situacao-de-venda")).toHaveText("Acabou");
  await expect(linha).toContainText("Marcado por");
  await semEstouroDeLargura(page);

  const outra = await browser.newContext();
  const atendente = await outra.newPage();
  await entrar(atendente, "atendente");
  await atendente.goto("/atendimento/novo-pedido?mesa=4");
  // "Acabou" vale a qualquer hora (vem antes do horário de venda).
  await expect(atendente.getByRole("button", { name: `${PRATO}: Acabou` })).toBeDisabled();
  // O atendente vê a produção, mas não marca nada.
  const doAtendente = await atendente.request.post("/api/producao/voltou", { data: { produtoId: Number(consultar(`SELECT id FROM produto WHERE nome = '${PRATO}'`)) } });
  expect(doAtendente.status()).toBe(403);

  await linha.getByRole("button", { name: `Voltou: ${PRATO}` }).click();
  await expect(venda.getByTestId("venda-feito")).toContainText("o estoque decide de novo");
  await atendente.reload();
  await expect(atendente.getByRole("button", { name: `${PRATO}: Acabou` })).toHaveCount(0);
  await outra.close();
});

test("supervisor vê o que está à venda, sem os botões", async ({ page }) => {
  await entrar(page, "supervisor");
  await page.goto("/producao");
  const venda = page.getByTestId("o-que-esta-a-venda");
  await venda.getByLabel("Buscar produto à venda").fill(PRATO);
  await expect(venda.getByTestId(`venda-${PRATO}`)).toBeVisible();
  await expect(venda.getByRole("button", { name: /^(Acabou|Voltou):/ })).toHaveCount(0);
});

test("Estoque: o gerente define a margem do delivery na gaveta do item", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "gerente.geral");
  const ingredienteId = Number(consultar(`SELECT id FROM ingrediente WHERE nome = '${ITEM}'`));
  const r = await page.request.post("/api/estoque/entradas", { data: { itens: [{ ingredienteId, quantidade: "2000", local: "em_uso", valorCentavos: 5000 }] } });
  expect(r.status()).toBe(201);
  await page.goto("/estoque");
  await page.getByLabel("Buscar item").fill(ITEM);
  await page.getByTestId(`item-${ITEM}`).getByRole("button", { name: `Abrir ${ITEM}` }).click();
  const margem = page.getByTestId("detalhe-do-item").getByTestId("margem-do-delivery");
  await expect(margem.getByTestId("margem-atual")).toContainText("Sem margem");
  await margem.getByRole("button", { name: "Mudar margem" }).click();
  await margem.getByLabel("Margem (g)").fill("500");
  await margem.getByRole("button", { name: "Salvar margem" }).click();
  await expect(margem.getByTestId("margem-salva")).toBeVisible();
  await expect(margem.getByTestId("margem-atual")).toContainText("Segura 500 g para a loja.");
  await expect(margem.getByTestId("margem-atual")).toContainText("Mudou por último:");
  await semEstouroDeLargura(page);
});

test("cozinheira não vê a margem do delivery no estoque", async ({ page }) => {
  await entrar(page, "cozinheira");
  await page.goto("/estoque");
  await page.getByLabel("Buscar item").fill(ITEM);
  await page.getByTestId(`item-${ITEM}`).getByRole("button", { name: `Abrir ${ITEM}` }).click();
  await expect(page.getByTestId("detalhe-do-item").getByTestId("lotes")).toBeVisible();
  await expect(page.getByTestId("margem-do-delivery")).toHaveCount(0);
});
