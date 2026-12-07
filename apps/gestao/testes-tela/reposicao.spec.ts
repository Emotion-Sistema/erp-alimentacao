import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { entrar, semEstouroDeLargura, sql } from "./ajudas";
import { BANCO } from "./playwright.config";

// Reposição (E10, decisão 0029; tela nova na decisão 0042, parte 6), no celular e no computador: o gerente
// define as linhas de um item pela gaveta do detalhe (com a sugestão sem consumo e o erro do servidor quando a
// emergência passa da saudável); o painel mostra o selo "Repor" e a visão "Para repor" filtra; a aba Reposição
// das compras mostra em uso, guardado, mínimo, fornecedor e "Pedir X", os números do topo, baixa a lista e gera
// um pedido por fornecedor (o item sem fornecedor fica de fora, com aviso). Só itens inventados.
// Com CAPTURAS=<pasta>, salva as telas (celular e computador) para conferir.

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 390, height: 844 } });

const SUFIXO = Math.random().toString(36).slice(2, 9).replace(/[0-9]/g, (c) => "qrstuvwxyz"[Number(c)]!);
const FARINHA = `Farinha repor ${SUFIXO}`;
const ACUCAR = `Açúcar repor ${SUFIXO}`;
const SAL = `Sal repor ${SUFIXO}`;
const FORNECEDOR = `Moinho repor ${SUFIXO}`;
const PASTA = process.env.CAPTURAS;

async function capturar(page: Page, nome: string, alvo?: Locator) {
  if (!PASTA) return;
  mkdirSync(PASTA, { recursive: true });
  for (const [tamanho, largura, altura] of [["celular", 390, 844], ["computador", 1440, 900]] as const) {
    await page.setViewportSize({ width: largura, height: altura });
    const caminho = join(PASTA, `reposicao-${nome}-${tamanho}.png`);
    if (alvo) await alvo.screenshot({ path: caminho, animations: "disabled" });
    else await page.screenshot({ path: caminho, fullPage: true, animations: "disabled" });
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

/** Só no teste: um número do banco de teste de tela. */
function numero(comando: string): number {
  return Number(execFileSync("psql", [BANCO, "-tA", "-v", "ON_ERROR_STOP=1", "-c", comando], { encoding: "utf8" }).trim());
}

async function darEntrada(page: Page, ingredienteId: number, quantidade: string) {
  const r = await page.request.post("/api/estoque/entradas", {
    data: { chave: crypto.randomUUID(), itens: [{ ingredienteId, quantidade, unidade: "kg", local: "guardado" }] },
  });
  expect(r.status(), await r.text()).toBe(201);
}

let farinhaId = 0;
let acucarId = 0;
let salId = 0;

test.beforeAll(() => {
  sql(`INSERT INTO fornecedor (nome, prazo_entrega_dias) VALUES ('${FORNECEDOR}', 2)`);
  sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque, fornecedor_id) VALUES ('${FARINHA}', 'g', 'kg', 'cozinha', (SELECT id FROM fornecedor WHERE nome = '${FORNECEDOR}'))`);
  sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque) VALUES ('${ACUCAR}', 'g', 'kg', 'cozinha')`);
  sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque) VALUES ('${SAL}', 'g', 'kg', 'cozinha')`);
  farinhaId = numero(`SELECT id FROM ingrediente WHERE nome = '${FARINHA}'`);
  salId = numero(`SELECT id FROM ingrediente WHERE nome = '${SAL}'`);
  acucarId = numero(`SELECT id FROM ingrediente WHERE nome = '${ACUCAR}'`);
});

test("gerente define as linhas na gaveta do item e vê o selo no painel", async ({ page }) => {
  await entrar(page, "gerente");
  await darEntrada(page, farinhaId, "2");
  await darEntrada(page, acucarId, "1");

  await page.goto("/estoque");
  await page.getByLabel("Buscar item").fill(SUFIXO);
  const farinha = page.getByTestId(`item-${FARINHA}`);
  await expect(farinha.getByTestId("livre")).toHaveText("Livre 2 kg");
  await expect(farinha.getByTestId("situacao")).toHaveCount(0);
  await farinha.getByRole("button", { name: `Abrir ${FARINHA}` }).click();

  const detalhe = page.getByTestId("detalhe-do-item");
  const bloco = detalhe.getByTestId("linhas-de-reposicao");
  const cozinha = bloco.getByTestId("linhas-cozinha");
  await expect(cozinha.getByTestId("linhas-atuais")).toHaveText("Ainda sem linhas nesta área. Defina para o sistema avisar antes de acabar.");
  await expect(cozinha.getByTestId("dura-ate")).toContainText("Sem consumo nos últimos 28 dias");
  await expect(bloco.getByText("Nenhuma mudança ainda.")).toBeVisible();

  await cozinha.getByRole("button", { name: /^Mudar linhas/ }).click();
  const form = cozinha.getByTestId("form-linhas");
  // Sugestão sem consumo: diz isso e não inventa número.
  await form.getByRole("button", { name: "Usar sugestão" }).click();
  await expect(form.getByTestId("base-da-sugestao")).toHaveText("Sem consumo nos últimos 28 dias: não dá para saber até quando dura nem sugerir as linhas.");
  await expect(form.getByLabel("Linha saudável")).toHaveValue("");
  await expect(form.getByLabel("Unidade")).toHaveValue("kg");

  // Emergência maior que a saudável: o servidor recusa e a mensagem aparece.
  await form.getByLabel("Linha saudável").fill("5");
  await form.getByLabel("Linha de emergência").fill("6");
  await form.getByLabel("Nível de abastecimento do em uso").fill("0,5");
  await form.getByLabel("Aviso quando começar a usar o guardado").selectOption("normal");
  await form.getByRole("button", { name: "Salvar linhas" }).click();
  await expect(form.getByTestId("erro-das-linhas")).toHaveText("A linha de emergência não pode ser maior que a linha saudável.");

  await form.getByLabel("Linha de emergência").fill("1");
  await form.getByLabel("Observação").fill("Linha de teste.");
  await semEstouroDeLargura(page);
  await capturar(page, "form", detalhe);
  await form.getByRole("button", { name: "Salvar linhas" }).click();
  await expect(bloco.getByTestId("linhas-salvas")).toHaveText("Pronto: linhas salvas.");
  await expect(cozinha.getByTestId("form-linhas")).toHaveCount(0);
  await expect(cozinha.getByTestId("linhas-atuais")).toHaveText("Saudável: 5 kg. Emergência: 1 kg. Trazer do guardado abaixo de: 500 g. Aviso do guardado: Normal.");
  // 2 kg livres, abaixo da saudável (5 kg) e acima da emergência (1 kg): Repor.
  await expect(cozinha.getByTestId("situacao-da-area")).toHaveText("Repor");
  await expect(cozinha).toContainText("Mudou por último: Teste gerente");
  await expect(bloco.getByTestId("mudancas-das-linhas")).toContainText("Alimentos da cozinha: Saudável: 5 kg.");
  await expect(bloco.getByTestId("mudancas-das-linhas")).toContainText("Linha de teste.");
  await capturar(page, "linhas", detalhe);

  // Abrir de novo: o formulário vem com as linhas atuais na unidade mais à mão.
  await cozinha.getByRole("button", { name: /^Mudar linhas/ }).click();
  await expect(cozinha.getByTestId("form-linhas").getByLabel("Linha saudável")).toHaveValue("5");
  await expect(cozinha.getByTestId("form-linhas").getByLabel("Unidade")).toHaveValue("kg");
  await expect(cozinha.getByTestId("form-linhas").getByLabel("Observação")).toHaveValue("Linha de teste.");
  await cozinha.getByRole("button", { name: "Cancelar" }).click();

  await detalhe.getByRole("button", { name: "Fechar" }).click();
  await expect(detalhe).toHaveCount(0);
  // O painel recarregou: selo Repor na farinha; o açúcar (sem linha) não tem selo.
  await expect(farinha.getByTestId("situacao")).toHaveText("Repor");
  const acucar = page.getByTestId(`item-${ACUCAR}`);
  await expect(acucar).toBeVisible();
  await expect(acucar.getByTestId("situacao")).toHaveCount(0);

  // Visão "Para repor": só o que não está saudável.
  const visao = page.getByRole("tab", { name: /^Para repor/ });
  await expect(visao).toHaveAttribute("aria-selected", "false");
  await visao.click();
  await expect(visao).toHaveAttribute("aria-selected", "true");
  await expect(farinha).toBeVisible();
  await expect(acucar).toHaveCount(0);
  await semEstouroDeLargura(page);
  await capturar(page, "painel");
  await page.getByRole("tab", { name: /^Todos/ }).click();
  await expect(acucar).toBeVisible();
});

test("Reposição das compras: em uso, guardado, mínimo, fornecedor e Pedir; baixa a lista", async ({ page }) => {
  await entrar(page, "gerente");
  // O sal: sem fornecedor, sem estoque e com mínimo de 1 kg (esgotado).
  const r = await page.request.post("/api/estoque/linhas", { data: { ingredienteId: salId, saudavel: "1", unidade: "kg" } });
  expect(r.ok(), await r.text()).toBe(true);
  await page.goto("/estoque/compras");
  // É a primeira aba e já vem aberta, na visão Cozinha.
  await expect(page.getByRole("tab", { name: "Reposição" })).toHaveAttribute("aria-selected", "true");
  const tela = page.getByTestId("reposicao");
  await expect(tela.getByRole("tab", { name: /^Cozinha/ })).toHaveAttribute("aria-selected", "true");
  await tela.getByLabel("Buscar item ou fornecedor").fill(SUFIXO);
  const linha = tela.getByTestId(`repor-${FARINHA}`);
  await expect(linha).toContainText("Em uso 0 g");
  await expect(linha).toContainText("Guardado 2 kg");
  await expect(linha).toContainText("Mínimo 5 kg");
  await expect(linha).toContainText(FORNECEDOR);
  await expect(linha.getByTestId("situacao-da-reposicao")).toHaveText("Repor");
  await expect(linha.getByTestId("dias-ate-acabar")).toHaveText("Sem consumo");
  await expect(linha.getByTestId("pedir")).toHaveText("Pedir 3 kg");
  await expect(tela.getByTestId(`repor-${SAL}`).getByTestId("situacao-da-reposicao")).toHaveText("Esgotado");
  await expect(tela.getByTestId(`repor-${SAL}`).getByTestId("dias-ate-acabar")).toHaveCount(0);
  // Em uso e guardado: antes das reservas dos pedidos (a tela diz).
  await expect(tela.getByTestId("nota-das-reservas")).toContainText("antes das reservas dos pedidos");
  await expect(tela.getByTestId(`repor-${SAL}`)).toContainText("Sem fornecedor no cadastro");
  await expect(tela.getByTestId(`repor-${ACUCAR}`)).toHaveCount(0);
  // No Salão, nada disso.
  await tela.getByRole("tab", { name: /^Salão/ }).click();
  await expect(tela.getByTestId(`repor-${FARINHA}`)).toHaveCount(0);
  await tela.getByRole("tab", { name: /^Cozinha/ }).click();
  await semEstouroDeLargura(page);
  await capturar(page, "compras");

  const baixou = page.waitForEvent("download");
  await tela.getByRole("button", { name: "Baixar lista" }).click();
  const arquivo = await baixou;
  expect(arquivo.suggestedFilename()).toMatch(/^para-repor-\d{4}-\d{2}-\d{2}\.csv$/);
  const texto = readFileSync((await arquivo.path())!, "utf8");
  expect(texto).toContain("Situação;Dias até acabar;Item;Área;Em uso;Guardado;A receber;Mínimo;Pedir;Unidade;Fornecedor;Prazo de entrega (dias);Desde;Valor sugerido (R$)");
  expect(texto).toMatch(new RegExp(`Repor;Sem consumo;${FARINHA};Alimentos da cozinha;0;2000;0;5000;3000;g;${FORNECEDOR};2;"?\\d{2}/\\d{2}/\\d{4}`));
  expect(texto).toContain(`Esgotado;;${SAL};Alimentos da cozinha;0;0;0;1000;1000;g;;;`);
});

test("Reposição: marcar itens e gerar um pedido por fornecedor (o sem fornecedor fica de fora)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");
  await page.goto("/estoque/compras");
  const tela = page.getByTestId("reposicao");
  // Números do topo: contam a aba aberta (o sal está esgotado: pelo menos 1 em falta).
  await expect(tela.getByTestId("em-falta")).toContainText("Itens em falta");
  await expect(tela.getByTestId("acabam-logo")).toContainText("Acabam em 2 dias");
  await expect(tela.getByTestId("valor-sugerido-total")).toContainText("Valor sugerido de compra");
  await tela.getByLabel("Buscar item ou fornecedor").fill(SUFIXO);
  await tela.getByRole("checkbox", { name: `Selecionar ${FARINHA}` }).click();
  await tela.getByRole("checkbox", { name: `Selecionar ${SAL}` }).click();
  const barra = page.getByTestId("barra-de-selecao");
  await expect(barra).toContainText("2 selecionados");
  await expect(barra.getByTestId("total-marcado")).toContainText("Total estimado");
  await barra.getByRole("button", { name: "Gerar pedido de compra" }).click();
  const gaveta = page.getByTestId("pedidos-de-compra");
  await expect(gaveta).toBeVisible();
  await expect(gaveta.getByTestId(`pedido-${FORNECEDOR}`)).toContainText(FARINHA);
  await expect(gaveta.getByTestId(`pedido-${FORNECEDOR}`)).toContainText("Entrega em 2 dias");
  await expect(gaveta.getByTestId("fora-sem-fornecedor")).toContainText(SAL);
  await expect(gaveta).toContainText("O sistema não guarda o pedido nem mexe no estoque.");
  await semEstouroDeLargura(page);
  await capturar(page, "pedidos");
  const baixou = page.waitForEvent("download");
  await gaveta.getByRole("button", { name: `Baixar o pedido de ${FORNECEDOR}` }).click();
  const arquivo = await baixou;
  expect(arquivo.suggestedFilename()).toMatch(/^pedido-moinho-repor-[a-z]+-\d{4}-\d{2}-\d{2}\.csv$/);
  const texto = readFileSync((await arquivo.path())!, "utf8");
  expect(texto).toContain(`Fornecedor;${FORNECEDOR}`);
  expect(texto).toContain(`${FARINHA};3 kg;Alimentos da cozinha;`);
  expect(texto).not.toContain(SAL);
  // Nada foi gravado: o estoque do sal continua zerado e nenhuma entrada nova.
  expect(numero(`SELECT count(*) FROM estoque_movimento m JOIN estoque_movimento_item mi ON mi.movimento_id = m.id JOIN estoque_item e ON e.id = mi.item_id WHERE e.ingrediente_id = ${salId}`)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(gaveta).toHaveCount(0);
});

test("quem não compra não vê a lista para repor (o servidor recusa)", async ({ page }) => {
  await entrar(page, "cozinheira");
  const r = await page.request.get("/api/estoque/repor");
  expect(r.status()).toBe(403);
  expect((await page.request.get("/api/estoque/reposicao")).status()).toBe(403);
  // A tela das compras nem abre para ela (a casca confere compras.gerenciar).
  await page.goto("/estoque/compras");
  await expect(page.getByTestId("reposicao")).toHaveCount(0);
  // A cozinheira cuida da cozinha: vê as linhas da farinha no detalhe.
  await page.goto("/estoque");
  await page.getByLabel("Buscar item").fill(FARINHA);
  await page.getByRole("button", { name: `Abrir ${FARINHA}` }).click();
  await expect(page.getByTestId("linhas-cozinha").getByTestId("situacao-da-area")).toHaveText("Repor");
});
