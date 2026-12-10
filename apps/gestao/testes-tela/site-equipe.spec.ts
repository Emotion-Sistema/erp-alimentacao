import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { URL_GESTAO, URL_SITE } from "./playwright.config";
import { consultar, entrar, semEstouroDeLargura, sql } from "./ajudas";

// Equipe no site (E25.6, decisão 0055): a tela da gestão em 390, 1280 e 1440, claro e escuro; o sócio registra a
// autorização assinada de uma pessoa fictícia (a atendente da semente), o site mostra o cartão em Quem somos e, tirando
// do site, o cartão some. A foto é uma das que vieram com o site (nada de rosto real).

const TAMANHOS = [
  { nome: "celular", width: 390, height: 844 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "computador", width: 1440, height: 900 },
] as const;
const PASTA = join(import.meta.dirname, "..", "test-results", "site-equipe");
const sufixo = Date.now().toString(36);
const NOME = `Atendente ${sufixo}`;
const FOTO = join(import.meta.dirname, "..", "..", "site", "public", "fotos", "cappuccino.webp");

async function foto(page: Page, nome: string) {
  mkdirSync(PASTA, { recursive: true });
  await page.screenshot({ path: join(PASTA, `${nome}.png`) });
}

async function comoDono(browser: Browser) {
  const contexto = await browser.newContext({ baseURL: URL_GESTAO, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  const page = await contexto.newPage();
  await entrar(page, "dono", true);
  return { contexto, page };
}

const quemSomos = async (page: Page) => {
  const r = await page.request.get(`${URL_SITE}/quem-somos`);
  return r.ok() ? await r.text() : "";
};

test.describe.configure({ mode: "serial" });

test.afterAll(() => {
  sql("UPDATE usuario SET tema = 'claro' WHERE login = 'dono'");
});

test("Equipe no site: 390, 1280 e 1440, claro e escuro; o sócio registra a autorização e o site mostra; tirando, some", async ({ browser }) => {
  test.setTimeout(180_000);
  const { contexto, page } = await comoDono(browser);
  const atendente = consultar("SELECT id FROM usuario WHERE login = 'atendente'");
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'dono'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      await page.goto("/site/equipe");
      await expect(page.getByTestId("equipe-no-site")).toBeVisible();
      await expect(page.getByTestId(`pessoa-${atendente}`)).toBeVisible();
      await expect(page.getByTestId("texto-provisorio")).toBeVisible();
      await semEstouroDeLargura(page);
      await foto(page, `gestao-equipe-${t.nome}-${tema}`);
      await page.getByRole("tab", { name: "Texto da autorização" }).click();
      await expect(page.getByTestId("texto-da-autorizacao")).toBeVisible();
      await semEstouroDeLargura(page);
      await foto(page, `gestao-equipe-texto-${t.nome}-${tema}`);
    }
  }

  // Registrar a autorização assinada (no computador).
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/site/equipe");
  await page.getByTestId(`pessoa-${atendente}`).getByRole("button").first().click();
  const gaveta = page.getByTestId("gaveta-da-pessoa");
  await expect(gaveta).toBeVisible();
  await gaveta.getByLabel("Nome que aparece no site").fill(NOME);
  await gaveta.getByLabel("Função").fill("Atendimento");
  await gaveta.getByTestId("foto-da-pessoa").setInputFiles(FOTO);
  await gaveta.getByLabel("Dia em que a pessoa assinou").fill(consultar("SELECT to_char((now() AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD')"));
  // Sem marcar que a pessoa leu e assinou, o servidor recusa.
  await gaveta.getByRole("button", { name: "Registrar e pôr no site" }).click();
  await expect(gaveta.getByText("Confirme que a pessoa leu e assinou")).toBeVisible();
  await gaveta.getByLabel("A pessoa leu e assinou este texto da autorização").check();
  await foto(page, "gestao-equipe-gaveta");
  await gaveta.getByRole("button", { name: "Registrar e pôr no site" }).click();
  await expect(page.getByTestId("equipe-ok")).toContainText("está no site");
  await expect(page.getByTestId(`pessoa-${atendente}`)).toContainText("No site");
  await expect.poll(async () => (await quemSomos(page)).includes(NOME), { timeout: 45_000 }).toBe(true);

  // O site em 390, 1280 e 1440, claro e escuro, com o cartão.
  for (const esquema of ["light", "dark"] as const) {
    for (const t of TAMANHOS) {
      const site = await browser.newContext({ baseURL: URL_SITE, viewport: { width: t.width, height: t.height }, colorScheme: esquema, locale: "pt-BR" });
      const p = await site.newPage();
      await p.goto("/quem-somos");
      const cartao = p.getByTestId("pessoa-da-equipe").filter({ hasText: NOME });
      await expect(cartao).toBeVisible();
      await cartao.scrollIntoViewIfNeeded();
      // A foto carregou de verdade (imagem quebrada também fica "complete", mas com largura 0).
      await expect.poll(() => cartao.locator("img").evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), { timeout: 10_000 }).toBe(true);
      await semEstouroDeLargura(p);
      await foto(p, `site-equipe-${t.nome}-${esquema === "light" ? "claro" : "escuro"}`);
      await site.close();
    }
  }

  // Tirar do site: o cartão some.
  await page.getByTestId(`pessoa-${atendente}`).getByRole("button").first().click();
  await page.getByTestId("gaveta-da-pessoa").getByTestId("tirar-do-site").click();
  await expect(page.getByTestId("equipe-ok")).toContainText("saiu do site");
  await expect.poll(async () => (await quemSomos(page)).includes(NOME), { timeout: 45_000 }).toBe(false);
  await contexto.close();
});
