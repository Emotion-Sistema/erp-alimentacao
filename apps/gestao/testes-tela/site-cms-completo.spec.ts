import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { URL_GESTAO, URL_SITE } from "./playwright.config";
import { consultar, entrar, semEstouroDeLargura, sql } from "./ajudas";

// Painel do site completo (E25.5, decisão 0054): a tela Almoço da semana (gerente escolhe os pratos e o site mostra na
// hora), o editor das páginas novas (Cardápio no site com produtos do catálogo, Avisos com data e hora) e o site com
// Quem somos, Agenda, Cardápio e o cardápio da semana do almoço corporativo. 390, 1280 e 1440, claro e escuro.

const TAMANHOS = [
  { nome: "celular", width: 390, height: 844 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "computador", width: 1440, height: 900 },
] as const;
const PASTA = join(import.meta.dirname, "..", "test-results", "site-cms-completo");
const sufixo = Date.now().toString(36);
const AVISO = `Aviso de teste ${sufixo}: fechado no feriado.`;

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

/** Data e hora da loja (Juiz de Fora) com tantas horas a mais, no formato do campo "AAAA-MM-DDTHH:MM". */
const horaDaLoja = (horas: number) => consultar(`SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo' + interval '${horas} hours', 'YYYY-MM-DD"T"HH24:MI')`);

test.describe.configure({ mode: "serial" });

test.afterAll(() => {
  sql("UPDATE usuario SET tema = 'claro' WHERE login IN ('gerente', 'dono')");
});

test("Almoço da semana: 390, 1280 e 1440, claro e escuro; o gerente escolhe o prato de hoje e o site mostra na hora", async ({ page }) => {
  test.setTimeout(120_000);
  await entrar(page, "gerente");
  const hoje = consultar("SELECT to_char((now() AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD')");
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'gerente'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      await page.goto("/site/almoco");
      await expect(page.getByTestId("almoco-da-semana")).toBeVisible();
      await expect(page.getByTestId(`dia-${hoje}`)).toContainText("Hoje");
      await semEstouroDeLargura(page);
      await foto(page, `gestao-almoco-${t.nome}-${tema}`);
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/site/almoco");
  await page.getByTestId(`dia-${hoje}`).getByRole("button").first().click();
  const gaveta = page.getByTestId("gaveta-do-dia");
  await expect(gaveta).toBeVisible();
  const opcao = gaveta.getByLabel("Prato para acrescentar");
  const prato = ((await opcao.locator("option:checked").textContent()) ?? "").replace(/\s*\([^)]*\)\s*$/, "").trim();
  expect(prato.length).toBeGreaterThan(1);
  await gaveta.getByRole("button", { name: "Acrescentar prato" }).click();
  await expect(gaveta.getByTestId("pratos-escolhidos")).toContainText(prato);
  await foto(page, "gestao-almoco-gaveta");
  await gaveta.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByTestId("almoco-salvo")).toContainText("O site já mostra");
  await expect(page.getByTestId(`dia-${hoje}`)).toContainText(prato);

  // O site mostra na hora (sem publicação): o cardápio da semana do almoço corporativo, só com o nome (sem preço).
  // O site guarda a leitura por até VITRINE_CACHE_SEGUNDOS: espera até aparecer.
  await expect
    .poll(async () => {
      const r = await page.request.get(`${URL_SITE}/para-empresas/almoco-corporativo`);
      return r.ok() ? await r.text() : "";
    }, { timeout: 45_000 })
    .toContain("Cardápio da semana");
  // Desfaz: o dia sem prato.
  sql(`INSERT INTO site_almoco_dia (unidade_id, data, produtos, por) SELECT id, '${hoje}', '{}', (SELECT id FROM usuario WHERE login = 'gerente') FROM site_unidade`);
});

test("editor: Cardápio no site escolhe produtos do catálogo; Avisos tem dia e hora; Agenda e Quem somos abrem", async ({ page }) => {
  await entrar(page, "gerente");
  for (const t of TAMANHOS) {
    await page.setViewportSize({ width: t.width, height: t.height });
    await page.goto("/site/cardapio");
    await expect(page.getByTestId("editor-do-site")).toBeVisible();
    await expect(page.getByTestId("secao-destaques")).toBeVisible();
    // O catálogo carregou: a lista para acrescentar tem os produtos que o site mostra.
    await expect(page.getByTestId("secao-destaques").getByLabel(/Produto para acrescentar/).locator("option").first()).toBeAttached();
    await semEstouroDeLargura(page);
    await foto(page, `gestao-editor-cardapio-${t.nome}`);
    for (const chave of ["avisos", "agenda", "quem-somos"]) {
      await page.goto(`/site/${chave}`);
      await expect(page.getByTestId("editor-do-site")).toBeVisible();
      await semEstouroDeLargura(page);
      await foto(page, `gestao-editor-${chave}-${t.nome}`);
    }
  }
  // Destaque escolhido no editor vai para o rascunho (sem publicar).
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/site/cardapio");
  const destaques = page.getByTestId("secao-destaques");
  await destaques.getByRole("button", { name: "Acrescentar produto" }).click();
  await expect(destaques.getByTestId("produtos-escolhidos").locator("li")).toHaveCount(1);
  await page.getByTestId("salvar-rascunho").click();
  await expect(page.getByTestId("mensagem-do-editor")).toContainText("salva. Ainda não está no site");
});

test("dono publica um aviso com entrada e saída; o site mostra a faixa; tirando o aviso, a faixa some", async ({ browser }) => {
  test.setTimeout(120_000);
  const { contexto, page } = await comoDono(browser);
  await page.goto("/site/avisos");
  await page.getByRole("button", { name: "Acrescentar aviso" }).click();
  const secao = page.getByTestId("secao-avisos");
  await secao.getByLabel("Texto do aviso").fill(AVISO);
  await secao.getByLabel("Entra em").fill(horaDaLoja(-1));
  await secao.getByLabel("Sai em").fill(horaDaLoja(24));
  await page.getByTestId("salvar-rascunho").click();
  await expect(page.getByTestId("mensagem-do-editor")).toContainText("salva");
  await page.getByTestId("abrir-publicar").click();
  const gaveta = page.getByTestId("gaveta-publicar");
  await expect(gaveta.getByTestId("bloqueios")).toHaveCount(0);
  await gaveta.getByTestId("confirmar-publicacao").click();
  await expect(page.getByTestId("mensagem-do-editor")).toContainText("publicada");
  await expect
    .poll(async () => (await (await page.request.get(`${URL_SITE}/visite`)).text()).includes(AVISO), { timeout: 45_000 })
    .toBe(true);

  // Tira o aviso e publica de novo: a faixa some.
  await page.reload();
  await page.getByRole("button", { name: "Tirar aviso 1" }).click();
  await page.getByTestId("salvar-rascunho").click();
  await expect(page.getByTestId("mensagem-do-editor")).toContainText("salva");
  await page.getByTestId("abrir-publicar").click();
  await page.getByTestId("gaveta-publicar").getByTestId("confirmar-publicacao").click();
  await expect(page.getByTestId("mensagem-do-editor")).toContainText("publicada");
  await expect
    .poll(async () => (await (await page.request.get(`${URL_SITE}/visite`)).text()).includes(AVISO), { timeout: 45_000 })
    .toBe(false);
  await contexto.close();
});

test("site: Quem somos, Agenda, Cardápio e Almoço corporativo em 390, 1280 e 1440, claro e escuro", async ({ browser }) => {
  test.setTimeout(180_000);
  for (const esquema of ["light", "dark"] as const) {
    for (const t of TAMANHOS) {
      const contexto = await browser.newContext({ baseURL: URL_SITE, viewport: { width: t.width, height: t.height }, colorScheme: esquema, locale: "pt-BR" });
      const page = await contexto.newPage();
      for (const caminho of ["/quem-somos", "/agenda", "/cardapio", "/para-empresas/almoco-corporativo"]) {
        const r = await page.goto(caminho);
        expect(r?.status(), caminho).toBe(200);
        await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
        await semEstouroDeLargura(page);
        await foto(page, `site${caminho.replace(/\//g, "-")}-${t.nome}-${esquema === "light" ? "claro" : "escuro"}`);
      }
      // Quem somos vem do painel com a nota de provisório (a história real ainda não chegou). A missão, a visão e os
      // valores são os oficiais (0119): sem a nota; cada valor com o título em negrito.
      await page.goto("/quem-somos");
      await expect(page.getByTestId("nota-provisoria").first()).toBeVisible();
      await expect(page.getByTestId("nota-provisoria")).toHaveCount(2);
      const valores = page.getByRole("region", { name: "Missão, visão e valores" });
      await expect(valores.locator("li strong")).toHaveCount(8);
      await expect(valores.locator("li strong").first()).toHaveText("Respeito:");
      // O retrato do bloco inteiro (a página não cabe na tela): para conferir os 8 valores nos 3 tamanhos e nos 2 temas.
      await valores.screenshot({ path: join(PASTA, `site-quem-somos-cultura-${t.nome}-${esquema === "light" ? "claro" : "escuro"}.png`) });
      await contexto.close();
    }
  }
});
