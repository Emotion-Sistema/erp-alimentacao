import { expect, test } from "@playwright/test";
import { entrar, janelaEmGaveta, semEstouroDeLargura } from "./ajudas";

// Calculadoras (E32 PR 1, decisão 0083): a tela lista só as calculadoras que o cargo vê (H1), por assunto; o conversor abre na
// gaveta, faz a conta com as embalagens do cadastro, mostra a conta e as fontes e marca "Simulação" quando a pessoa digita
// uma embalagem à mão. Quem não tem a ação da tela é recusado. Nada é gravado.

test.use({ viewport: { width: 1280, height: 900 } });

test("o sócio gerente vê as 16, por assunto; o conversor converte pelo cadastro e marca a simulação", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await page.goto("/calculadoras");
  await expect(page.getByRole("heading", { level: 1, name: "Calculadoras" })).toBeAttached();
  await expect(page.locator(".calc-item")).toHaveCount(16);
  for (const g of ["Cozinha", "Desperdício", "CMV", "Preço", "Negócio", "Compras e entrega"]) await expect(page.getByTestId(`grupo-${g}`)).toBeVisible();
  await expect(page.getByTestId("calculadora-conversor")).toContainText("Pronta");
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
