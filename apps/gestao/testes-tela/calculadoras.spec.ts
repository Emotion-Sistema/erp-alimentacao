import { expect, test } from "@playwright/test";
import { entrar, janelaEmGaveta, semEstouroDeLargura, sql } from "./ajudas";

// Calculadoras (E32 PR 1, decisão 0083): a tela lista só as calculadoras que o cargo vê (H1), por assunto; o conversor abre na
// gaveta, faz a conta com as embalagens do cadastro, mostra a conta e as fontes e marca "Simulação" quando a pessoa digita
// uma embalagem à mão. Quem não tem a ação da tela é recusado. Nada é gravado.

test.use({ viewport: { width: 1280, height: 900 } });

const SUFIXO = Math.random().toString(36).slice(2, 9).replace(/[0-9]/g, (c) => "qrstuvwxyz"[Number(c)]!);
const MASSA = `Massa calculadora ${SUFIXO}`;

test.beforeAll(() => {
  // Um preparo (versão 1, direto no banco): 600 g de farinha de trigo rendem 1.000 g de massa.
  sql(`INSERT INTO ficha (tipo, nome, unidade_rendimento) VALUES ('preparo', '${MASSA}', 'g')`);
  const ficha = `(SELECT id FROM ficha WHERE nome = '${MASSA}')`;
  sql(`INSERT INTO ficha_versao (ficha_id, numero, rende, criada_por) SELECT ${ficha}, 1, 1000, id FROM usuario WHERE login = 'gerente'`);
  sql(
    `INSERT INTO ficha_item (versao_id, ordem, ingrediente_id, quantidade) SELECT max(v.id), 1, (SELECT id FROM ingrediente WHERE nome = 'Farinha de trigo'), 600 FROM ficha_versao v WHERE v.ficha_id = ${ficha}`,
  );
  sql(`UPDATE ficha SET versao_atual_id = (SELECT max(id) FROM ficha_versao WHERE ficha_id = ${ficha}) WHERE id = ${ficha}`);
});

test("o sócio gerente vê as 16, por assunto; o conversor converte pelo cadastro e marca a simulação", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await page.goto("/calculadoras");
  await expect(page.getByRole("heading", { level: 1, name: "Calculadoras" })).toBeAttached();
  await expect(page.locator(".calc-item")).toHaveCount(16);
  for (const g of ["Cozinha", "Desperdício", "CMV", "Preço", "Negócio", "Compras e entrega"]) await expect(page.getByTestId(`grupo-${g}`)).toBeVisible();
  for (const id of ["conversor", "escala_de_receita", "rendimento"]) await expect(page.getByTestId(`calculadora-${id}`)).toContainText("Pronta");
  await expect(page.getByTestId("calculadora-preco_de_venda")).toContainText("Em construção");
  await expect(page.getByTestId("calculadora-preco_de_venda")).toContainText("Financeiro (E30)");

  await page.getByRole("button", { name: "Abrir Conversor de unidades e embalagens" }).click();
  const gaveta = page.getByTestId("calculadora-aberta-conversor");
  await expect(gaveta).toBeVisible();
  await janelaEmGaveta(page, gaveta);
  // Sem ingrediente: 2,5 kg = 2.500 g (à mão: 2,5 × 1.000).
  await gaveta.getByLabel("Quantidade", { exact: true }).fill("2,5");
  await gaveta.getByLabel("De", { exact: true }).selectOption("kg");
  await gaveta.getByLabel("Para", { exact: true }).selectOption("g");
  await gaveta.getByRole("button", { name: "Calcular" }).click();
  const resultado = gaveta.getByTestId("resultado-da-calculadora");
  await expect(resultado.getByTestId("resultado-valor")).toHaveText("2.500 g");
  await expect(resultado).toHaveAttribute("data-simulacao", "nao");
  await expect(resultado).toContainText("Números do sistema");
  await expect(resultado).toContainText("Lista pronta do estoque");

  // Com o ingrediente: 2 caixas de 12 L de leite = 24 L, com a fonte do cadastro.
  await gaveta.getByLabel("Ingrediente (opcional)", { exact: true }).selectOption({ label: "Leite integral (volume)" });
  await gaveta.getByLabel("Quantidade", { exact: true }).fill("2");
  await expect(gaveta.getByLabel("De", { exact: true })).toHaveValue(/^emb:/);
  await gaveta.getByLabel("Para", { exact: true }).selectOption("l");
  await gaveta.getByRole("button", { name: "Calcular" }).click();
  await expect(resultado.getByTestId("resultado-valor")).toHaveText("24 L");
  await expect(resultado).toContainText("Cadastro de ingredientes");

  // Embalagem simulada: 1 caixa grande = 10 L; 3 dão 30.000 ml, marcado como simulação (o cadastro não muda).
  await gaveta.getByLabel("De", { exact: true }).selectOption("simulada");
  await gaveta.getByLabel("Nome da embalagem", { exact: true }).fill("caixa grande");
  await gaveta.getByLabel("Quanto vem nela", { exact: true }).fill("10");
  await gaveta.getByLabel("Unidade do que vem nela", { exact: true }).selectOption("l");
  await gaveta.getByLabel("Quantidade", { exact: true }).fill("3");
  await gaveta.getByLabel("Para", { exact: true }).selectOption("ml");
  await gaveta.getByRole("button", { name: "Calcular" }).click();
  await expect(resultado.getByTestId("resultado-valor")).toHaveText("30.000 ml");
  await expect(resultado).toHaveAttribute("data-simulacao", "sim");
  await expect(resultado).toContainText("Simulação");
  await expect(resultado).toContainText("Trocado à mão");
  await semEstouroDeLargura(page);
});

test("o supervisor vê só as 4 da cozinha, sem R$ no rendimento e no desperdício; nada de preço nem de CMV", async ({ page }) => {
  await entrar(page, "supervisor");
  await page.goto("/calculadoras");
  await expect(page.locator(".calc-item")).toHaveCount(4);
  for (const id of ["conversor", "escala_de_receita", "rendimento", "desperdicio"]) await expect(page.getByTestId(`calculadora-${id}`)).toBeVisible();
  for (const id of ["rendimento", "desperdicio"]) await expect(page.getByTestId(`calculadora-${id}`)).toContainText("Sem valores em R$");
  await expect(page.getByTestId("calculadora-preco_de_venda")).toHaveCount(0);
  await expect(page.getByTestId("calculadora-cmv_real")).toHaveCount(0);
});

test("celular: a cozinheira chega pelo aplicativo Cadastros e a gaveta vira folha de baixo", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "cozinheira");
  await page.goto("/calculadoras");
  await expect(page.locator(".calc-item")).toHaveCount(4);
  await page.getByRole("button", { name: "Abrir Conversor de unidades e embalagens" }).click();
  await expect(page.getByTestId("calculadora-aberta-conversor")).toBeVisible();
  await semEstouroDeLargura(page);
});

test("quem não tem a ação da tela é recusado na tela e na API", async ({ page }) => {
  await entrar(page, "atendente");
  await page.goto("/calculadoras");
  await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
  expect((await page.request.get("/api/calculadoras/conversor")).status()).toBe(403);
  expect((await page.request.post("/api/calculadoras/conversor", { data: { quantidade: "1", de: "kg", para: "g" } })).status()).toBe(403);
});

test("escala de receita: 2.500 g de massa (rende 1.000 g) é × 2,5; 1,5 kg de farinha; o rendimento simulado vira simulação", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await page.goto("/calculadoras");
  await page.getByRole("button", { name: "Abrir Escala de receita" }).click();
  const gaveta = page.getByTestId("calculadora-aberta-escala_de_receita");
  await expect(gaveta).toBeVisible();
  await gaveta.getByLabel("Ficha técnica", { exact: true }).selectOption({ label: `${MASSA} (rende 1000 g)` });
  await gaveta.getByLabel("Quanto fazer (g)", { exact: true }).fill("2500");
  await gaveta.getByRole("button", { name: "Calcular" }).click();
  const resultado = gaveta.getByTestId("resultado-da-calculadora");
  // À mão: 2.500 ÷ 1.000 = 2,5; 600 g × 2,5 = 1.500 g.
  await expect(resultado.getByTestId("resultado-valor")).toHaveText("× 2,5");
  await expect(resultado.getByTestId("grupo-do-resultado-Itens da receita")).toContainText("1,5 kg");
  await expect(resultado).toHaveAttribute("data-simulacao", "nao");
  await gaveta.getByLabel("Rendimento para simular (opcional)", { exact: true }).fill("1250");
  await gaveta.getByRole("button", { name: "Calcular" }).click();
  await expect(resultado.getByTestId("resultado-valor")).toHaveText("× 2");
  await expect(resultado).toHaveAttribute("data-simulacao", "sim");
  await semEstouroDeLargura(page);
});

test("rendimento: 1 kg bruto e 800 g limpo dão fator 1,25; com custo simulado de R$ 10,00 o kg, o limpo custa R$ 12,50", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await page.goto("/calculadoras");
  await page.getByRole("button", { name: "Abrir Rendimento (fator de correção e de cocção)" }).click();
  const gaveta = page.getByTestId("calculadora-aberta-rendimento");
  await expect(gaveta).toBeVisible();
  await gaveta.getByLabel("Peso bruto", { exact: true }).fill("1");
  await gaveta.getByLabel("Peso limpo", { exact: true }).fill("800");
  await gaveta.getByLabel("Custo comprado (R$ por kg)", { exact: true }).fill("10,00");
  await gaveta.getByRole("button", { name: "Calcular" }).click();
  const resultado = gaveta.getByTestId("resultado-da-calculadora");
  await expect(resultado.getByTestId("resultado-valor")).toHaveText("Fator de correção 1,25");
  await expect(resultado.getByTestId("grupo-do-resultado-Custo real do ingrediente")).toContainText("R$ 12,50");
  await expect(resultado).toHaveAttribute("data-simulacao", "sim");
});

test("rendimento sem custos.ver (supervisor): os fatores sim; nenhum campo nem valor em R$", async ({ page }) => {
  await entrar(page, "supervisor");
  await page.goto("/calculadoras");
  await page.getByRole("button", { name: "Abrir Rendimento (fator de correção e de cocção)" }).click();
  const gaveta = page.getByTestId("calculadora-aberta-rendimento");
  await gaveta.getByLabel("Peso cru", { exact: true }).fill("500");
  await gaveta.getByLabel("Peso pronto", { exact: true }).fill("1250");
  await gaveta.getByRole("button", { name: "Calcular" }).click();
  await expect(gaveta.getByTestId("resultado-valor")).toHaveText("Fator de cocção 0,4");
  // Só pesos digitados: o selo não diz "Números do sistema" (revisão do PR 718, L1).
  await expect(gaveta.getByTestId("resultado-da-calculadora")).toContainText("Pesos que você digitou");
  await expect(gaveta.getByTestId("resultado-da-calculadora")).not.toContainText("Números do sistema");
  await expect(gaveta.getByTestId("rendimento-custo")).toHaveCount(0);
  await expect(gaveta).not.toContainText("R$");
});

test("o conversor descarta a resposta que chega depois de mudar um campo (revisão do PR 702, N5)", async ({ page }) => {
  await entrar(page, "supervisor");
  await page.goto("/calculadoras");
  let pedidos = 0;
  // A primeira conta demora 1,5 s para voltar; a pessoa muda a quantidade antes de ela chegar.
  await page.route("**/api/calculadoras/conversor", async (rota) => {
    if (rota.request().method() !== "POST") return rota.continue();
    pedidos++;
    if (pedidos === 1) await new Promise((ok) => setTimeout(ok, 1500));
    return rota.continue();
  });
  await page.getByRole("button", { name: "Abrir Conversor de unidades e embalagens" }).click();
  const gaveta = page.getByTestId("calculadora-aberta-conversor");
  await gaveta.getByLabel("Quantidade", { exact: true }).fill("2");
  await gaveta.getByLabel("De", { exact: true }).selectOption("kg");
  await gaveta.getByLabel("Para", { exact: true }).selectOption("g");
  await gaveta.getByRole("button", { name: "Calcular" }).click();
  await gaveta.getByLabel("Quantidade", { exact: true }).fill("3");
  await page.waitForTimeout(2500);
  expect(pedidos).toBe(1);
  // A resposta antiga ("2.000 g") não aparece para a quantidade nova.
  await expect(gaveta.getByTestId("resultado-da-calculadora")).toHaveCount(0);
  await gaveta.getByRole("button", { name: "Calcular" }).click();
  await expect(gaveta.getByTestId("resultado-valor")).toHaveText("3.000 g");
});
