import { expect, test, type Page } from "@playwright/test";
import { entrar, janelaEmGaveta, semEstouroDeLargura, sql } from "./ajudas";
import { BANCO_DO_TOTEM } from "./playwright.config";
import { lerDados } from "./rodar-dados";

/**
 * Configurações, Totens e TVs, tela "TVs de senhas" (decisão 0077; ideia 28, PR 5a; skill tela-da-gestao): o sócio pareia uma TV
 * pela gaveta (o código aparece só ali), a TV digita o código (pelo domínio, com o login do erp_totem: o app do totem não roda
 * nos testes da gestão), a lista mostra a situação com a palavra, "Gerar outro código" e "Revogar" com confirmação; quem não tem
 * `tvs.gerenciar` (o gerente, não sócio, H1 da 0077) não vê a tela e a API recusa; nos 3 tamanhos, sem estourar. Só dados
 * fictícios.
 */
test.describe.configure({ mode: "serial" });

const s = Math.random().toString(36).slice(2, 6);
const FORMATO = /^[2-9A-HJKMNP-Z]{5}-[2-9A-HJKMNP-Z]{5}$/;
const bloco = (page: Page) => page.getByTestId("bloco-tvs");
const parear = (codigo: string): { id: number; nome: string } => lerDados("tvs-dados.ts", ["parear", codigo], { DATABASE_URL: BANCO_DO_TOTEM });

test("sócio: parear pela gaveta, a TV digita o código, gerar outro código e revogar com confirmação", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente.geral", true);
  await page.goto("/configuracoes?secao=totens&tela=tvs");
  await expect(page.getByRole("heading", { name: "Totens e TVs", level: 2 })).toBeVisible();
  await expect(bloco(page).getByRole("heading", { name: "TVs de senhas" })).toBeVisible();

  await page.getByTestId("parear-tv").click();
  const gaveta = page.getByTestId("gaveta-tv");
  await expect(gaveta).toBeVisible();
  await janelaEmGaveta(page, gaveta);
  // Um só laranja forte: com a gaveta aberta, "Parear TV" vira secundário e o forte é o "Gerar código" da gaveta.
  await expect(page.getByTestId("parear-tv")).toHaveClass(/erp-botao--secundario/);
  await expect(gaveta.getByTestId("gerar-codigo-da-tv")).toHaveClass(/erp-botao--primario/);
  await gaveta.getByTestId("gerar-codigo-da-tv").click();
  await expect(gaveta.getByRole("alert")).toContainText("Dê um nome à TV");
  const nome = `TV do balcão ${s}`;
  await gaveta.getByTestId("nome-da-tv").fill(nome);
  await gaveta.getByTestId("gerar-codigo-da-tv").click();
  const texto = gaveta.getByTestId("codigo-da-tv-texto");
  await expect(texto).toHaveText(FORMATO);
  await expect(gaveta.getByTestId("codigo-da-tv-prazo")).toContainText("faltam 10 min");
  const codigo = (await texto.textContent())!.trim();
  await gaveta.getByRole("button", { name: "Pronto" }).click();
  await expect(gaveta).toHaveCount(0);
  const item = page.getByTestId(`tv-${nome}`);
  await expect(item).toContainText("Esperando o código");

  // A TV digita o código (hífen opcional): a lista passa a Pareada, com quem gerou o código.
  const tv = parear(codigo.replace("-", ""));
  expect(tv.nome).toBe(nome);
  await page.reload();
  await expect(item).toContainText("Pareada");
  await expect(item).toContainText("com o código gerado por");
  await expect(item.getByRole("button", { name: "Gerar outro código" })).toHaveCount(0);

  // Outra TV, sem parear: "Gerar outro código" abre a gaveta com um código novo, diferente do primeiro.
  const nome2 = `TV da entrada ${s}`;
  await page.getByTestId("parear-tv").click();
  await gaveta.getByTestId("nome-da-tv").fill(nome2);
  await gaveta.getByTestId("gerar-codigo-da-tv").click();
  const primeiro = (await gaveta.getByTestId("codigo-da-tv-texto").textContent())!.trim();
  await gaveta.getByRole("button", { name: "Pronto" }).click();
  const item2 = page.getByTestId(`tv-${nome2}`);
  await item2.getByRole("button", { name: "Gerar outro código" }).click();
  await expect(gaveta.getByTestId("codigo-da-tv-texto")).toHaveText(FORMATO);
  await expect(gaveta.getByTestId("codigo-da-tv-texto")).not.toHaveText(primeiro);
  await gaveta.getByRole("button", { name: "Pronto" }).click();

  // Revogar pergunta antes; Cancelar não muda nada; confirmado, a TV vai para as revogadas.
  await item.getByRole("button", { name: "Revogar" }).click();
  await expect(item.getByText(`Revogar ${nome} tira o acesso desta TV na hora`)).toBeVisible();
  await item.getByRole("button", { name: "Cancelar" }).click();
  await expect(item).toContainText("Pareada");
  await item.getByRole("button", { name: "Revogar" }).click();
  await page.getByTestId("confirmar-revogar-tv").click();
  await expect(page.getByText(`${nome} foi revogada.`)).toBeVisible();
  await expect(item).toHaveCount(0);
  await page.getByTestId("tvs-revogadas").locator("summary").click();
  await expect(page.getByTestId("tvs-revogadas")).toContainText(nome);
  await expect(page.getByTestId("tvs-revogadas")).toContainText("Revogada por");
});

test("gerente (não sócio): sem a tela TVs de senhas, e a API recusa", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=totens&tela=tvs");
  await expect(page.getByTestId("bloco-tvs")).toHaveCount(0);
  await expect(page.getByTestId("tela-negada")).toBeVisible();
  expect((await page.request.get("/api/tvs")).status()).toBe(403);
  expect((await page.request.post("/api/tvs", { data: { nome: "Invasora" } })).status()).toBe(403);
  expect((await page.request.post("/api/tvs/1/codigo", { data: {} })).status()).toBe(403);
  expect((await page.request.post("/api/tvs/1/revogar", { data: {} })).status()).toBe(403);
});

test("celular, tablet e computador, no claro e no escuro: a lista e a gaveta cabem", async ({ page }) => {
  await entrar(page, "dono", true);
  try {
    for (const tema of ["claro", "escuro"] as const) {
      sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'dono'`);
      for (const tam of [
        { width: 390, height: 844 },
        { width: 1280, height: 800 },
        { width: 1440, height: 900 },
      ]) {
        await page.setViewportSize(tam);
        await page.goto("/configuracoes?secao=totens&tela=tvs");
        await expect(page.getByTestId("lista-de-tvs")).toBeVisible();
        await semEstouroDeLargura(page);
        await page.getByTestId("parear-tv").click();
        const gaveta = page.getByTestId("gaveta-tv");
        await janelaEmGaveta(page, gaveta);
        await gaveta.getByTestId("nome-da-tv").fill(`TV ${tam.width} ${tema} ${s}`);
        await gaveta.getByTestId("gerar-codigo-da-tv").click();
        await expect(gaveta.getByTestId("codigo-da-tv-texto")).toHaveText(FORMATO);
        await gaveta.getByRole("button", { name: "Pronto" }).click();
      }
    }
  } finally {
    sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'dono'`);
  }
});
