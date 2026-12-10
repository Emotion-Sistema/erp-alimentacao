import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { URL_SITE } from "./playwright.config";
import { consultar, entrar, semEstouroDeLargura, sql } from "./ajudas";

// E25.7 (decisão 0056): medição própria de ponta a ponta (o navegador abre o site, a visita e o toque no WhatsApp
// viram contagem no banco, sem cookie), o painel Visitas do site na gestão em 390, 1280 e 1440, claro e escuro, o kit
// em PDF e os dados estruturados no Início.

const TAMANHOS = [
  { nome: "celular", width: 390, height: 844 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "computador", width: 1440, height: 900 },
] as const;
const PASTA = join(import.meta.dirname, "..", "test-results", "site-final");
// Navegador comum (o "HeadlessChrome" dos testes é tratado como robô e não conta).
const NAVEGADOR_COMUM = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

async function foto(page: Page, nome: string) {
  mkdirSync(PASTA, { recursive: true });
  await page.screenshot({ path: join(PASTA, `${nome}.png`) });
}

const contagem = (tipo: string, caminho: string, extra: string) =>
  Number(
    consultar(
      `SELECT coalesce(sum(quantidade), 0) FROM site_medicao_dia WHERE tipo = '${tipo}' AND caminho = '${caminho}' AND (origem = '${extra}' OR alvo = '${extra}') AND dia = (now() AT TIME ZONE 'America/Sao_Paulo')::date`,
    ),
  );

test.describe.configure({ mode: "serial" });

test.afterAll(() => {
  sql("UPDATE usuario SET tema = 'claro' WHERE login = 'gerente'");
});

test("medição própria: a visita e o toque no WhatsApp viram contagem no banco, sem cookie", async ({ browser }) => {
  test.setTimeout(90_000);
  const visitas = contagem("visita", "/quem-somos", "direto");
  const toques = contagem("clique", "/quem-somos", "whatsapp");
  const contexto = await browser.newContext({ baseURL: URL_SITE, userAgent: NAVEGADOR_COMUM, locale: "pt-BR" });
  const page = await contexto.newPage();
  const medidas: string[] = [];
  page.on("request", (r) => r.url().endsWith("/medir") && medidas.push(r.postData() ?? ""));
  await page.goto("/quem-somos");
  await expect.poll(() => medidas.length).toBeGreaterThan(0);
  // O que o navegador manda: só a página e a categoria de onde veio (nada de endereço, cookie ou identificador).
  expect(JSON.parse(medidas[0]!)).toEqual({ t: "v", c: "/quem-somos", o: "direto" });
  // Toque no WhatsApp do rodapé (sem sair da página).
  const zap = page.locator('a[href^="https://wa.me/"]').first();
  await zap.evaluate((a) => a.addEventListener("click", (e) => e.preventDefault()));
  await zap.click();
  await expect.poll(() => medidas.length).toBeGreaterThan(1);
  expect(JSON.parse(medidas[1]!)).toEqual({ t: "c", c: "/quem-somos", a: "whatsapp" });
  expect(await contexto.cookies()).toEqual([]);
  // O site grava as somas a cada 2 s nos testes (no ar, a cada minuto).
  await expect.poll(() => contagem("visita", "/quem-somos", "direto"), { timeout: 30_000 }).toBe(visitas + 1);
  await expect.poll(() => contagem("clique", "/quem-somos", "whatsapp"), { timeout: 30_000 }).toBe(toques + 1);
  // Quem pede "não rastrear" não é contado.
  const semRastro = await browser.newContext({ baseURL: URL_SITE, userAgent: NAVEGADOR_COMUM, extraHTTPHeaders: { DNT: "1" } });
  const p2 = await semRastro.newPage();
  await p2.addInitScript(() => Object.defineProperty(navigator, "doNotTrack", { get: () => "1" }));
  const deP2: string[] = [];
  p2.on("request", (r) => r.url().endsWith("/medir") && deP2.push(r.url()));
  await p2.goto("/quem-somos");
  await p2.waitForLoadState("networkidle");
  expect(deP2).toEqual([]);
  await semRastro.close();
  await contexto.close();
});

test("Visitas do site na gestão: 390, 1280 e 1440, claro e escuro", async ({ page }) => {
  await entrar(page, "gerente");
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'gerente'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      await page.goto("/site/visitas");
      await expect(page.getByTestId("visitas-do-site")).toBeVisible();
      await expect(page.getByTestId("resumo-das-visitas")).toContainText("visita");
      await expect(page.getByTestId("paginas-mais-vistas")).toContainText("/quem-somos");
      await expect(page.getByTestId("toques-nos-contatos")).toContainText("WhatsApp");
      await semEstouroDeLargura(page);
      await foto(page, `gestao-visitas-${t.nome}-${tema}`);
    }
  }
  await page.getByRole("tab", { name: "7 dias" }).click();
  await expect(page.getByTestId("visitas-por-dia").locator("tbody tr")).toHaveCount(7);
});

test("kit em PDF e dados estruturados no site", async ({ page }) => {
  await page.goto(`${URL_SITE}/para-empresas`);
  await expect(page.getByTestId("kit-em-pdf")).toBeVisible();
  const kit = await page.request.get(`${URL_SITE}/para-empresas/kit.pdf`);
  expect(kit.status()).toBe(200);
  expect(kit.headers()["content-type"]).toBe("application/pdf");
  expect((await kit.body()).subarray(0, 5).toString()).toBe("%PDF-");
  await page.goto(`${URL_SITE}/`);
  const blocos = await page.locator('script[type="application/ld+json"]').allTextContents();
  const tipos = blocos.flatMap((b) => {
    const d = JSON.parse(b) as unknown;
    return (Array.isArray(d) ? d : [d]).map((x) => (x as { "@type": unknown })["@type"]);
  });
  expect(tipos).toContainEqual(["Restaurant", "CafeOrCoffeeShop"]);
});
