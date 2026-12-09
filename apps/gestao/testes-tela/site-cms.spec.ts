import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { URL_GESTAO, URL_SITE } from "./playwright.config";
import { entrar, semEstouroDeLargura, sql } from "./ajudas";

// Painel do site, o CMS base (E25.4, decisão 0052): a lista das páginas, a biblioteca de fotos, a página aberta para
// editar (rascunho, prévia, conferência, publicar), duas pessoas editando a mesma página, o gerente que só pede a
// publicação e o site mostrando o que foi publicado. Fotos da gestão e do site em 390, 1280 e 1440, claro e escuro.

const TAMANHOS = [
  { nome: "celular", width: 390, height: 844 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "computador", width: 1440, height: 900 },
] as const;
const PASTA = join(import.meta.dirname, "..", "test-results", "site-cms");
const sufixo = Date.now().toString(36);
const ENDERECO = `/festival-${sufixo}`;
const TEXTO_PUBLICADO = `Festival da brasa ${sufixo}: hambúrguer na brasa e música ao vivo no sábado.`;
const DESCRICAO = "Festival da brasa na casa: hambúrguer na brasa, porções e música ao vivo no sábado à noite.";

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

test.describe.configure({ mode: "serial" });

test.afterAll(() => {
  sql("UPDATE usuario SET tema = 'claro' WHERE login IN ('gerente', 'dono')");
});

test("lista do painel e biblioteca de fotos: 390, 1280 e 1440, claro e escuro (gerente)", async ({ page }) => {
  await entrar(page, "gerente");
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'gerente'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      await page.goto("/site");
      await expect(page.getByTestId("pagina-inicio")).toBeVisible();
      await expect(page.getByTestId("pagina-geral")).toBeVisible();
      // A versão 1 veio do arquivo do site e está no ar, com as partes provisórias marcadas.
      await expect(page.getByTestId("pagina-visite")).toContainText("No ar");
      await expect(page.getByTestId("pagina-visite")).toContainText("partes provisórias");
      // O gerente edita, mas não publica: a frase do topo diz que ele pede.
      await expect(page.getByText("peça a publicação", { exact: false }).first()).toBeVisible();
      await semEstouroDeLargura(page);
      await foto(page, `gestao-lista-${t.nome}-${tema}`);
      await page.getByRole("tab", { name: "Fotos" }).click();
      await expect(page.getByTestId("biblioteca-de-fotos").getByText("Cappuccino com chantili e canela")).toBeVisible();
      await semEstouroDeLargura(page);
      await foto(page, `gestao-fotos-${t.nome}-${tema}`);
      await page.goto("/site/visite");
      await expect(page.getByTestId("editor-do-site")).toBeVisible();
      await expect(page.getByTestId("secao-antesDeVir")).toBeVisible();
      await semEstouroDeLargura(page);
      await foto(page, `gestao-pagina-${t.nome}-${tema}`);
    }
  }
});

test("gerente: muda o texto, salva o rascunho e pede a publicação; não tira o selo de provisório", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/site/perguntas");
  const secao = page.getByTestId("secao-perguntas");
  await expect(secao.getByText("Provisório", { exact: true })).toBeVisible();
  // O selo de provisório que veio da versão anterior: só quem publica tira.
  await expect(secao.getByLabel("Parte provisória (texto a confirmar com o responsável)")).toBeDisabled();
  await expect(page.getByTestId("abrir-publicar")).toHaveText("Pedir publicação");
  await page.getByTestId("secao-titulo").getByLabel("Título da página").fill("Perguntas da casa");
  await expect(page.getByTestId("salvar-rascunho")).toBeEnabled();
  await page.getByTestId("salvar-rascunho").click();
  await expect(page.getByTestId("mensagem-do-editor")).toContainText("salva. Ainda não está no site");
  // O site continua com o que está no ar.
  const site = await page.request.get(`${URL_SITE}/perguntas`);
  expect(await site.text()).not.toContain("Perguntas da casa");
  await page.getByTestId("abrir-publicar").click();
  const gaveta = page.getByTestId("gaveta-publicar");
  await expect(gaveta.getByTestId("o-que-muda")).toContainText("Título da página");
  await gaveta.getByTestId("confirmar-publicacao").click();
  await expect(page.getByTestId("mensagem-do-editor")).toContainText("Pedido enviado");
  await expect(page.getByTestId("resumo-do-site")).toContainText("Esperando publicação");
});

test("dono: cria uma página livre, monta, vê a prévia, publica e o site mostra; duas pessoas editando: a segunda é avisada", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { contexto, page: dono } = await comoDono(browser);
  await dono.goto("/site");
  await dono.getByRole("button", { name: "Nova página" }).first().click();
  const nova = dono.getByTestId("gaveta-nova-pagina");
  await nova.getByLabel("Título da página").fill(`Festival ${sufixo}`);
  await nova.getByLabel("Endereço no site").fill(ENDERECO);
  await nova.getByRole("button", { name: "Criar e editar" }).click();
  await dono.waitForURL(`**/site/livre-festival-${sufixo}`);
  await dono.getByLabel("Descrição para o Google").fill(DESCRICAO);
  await dono.getByRole("button", { name: "Acrescentar bloco" }).click();
  await dono.getByTestId("bloco-1").getByLabel("Texto", { exact: true }).fill(TEXTO_PUBLICADO);
  await dono.getByTestId("salvar-rascunho").click();
  await expect(dono.getByTestId("mensagem-do-editor")).toContainText("Versão 2 salva");

  // Rascunho: o site ainda não tem a página.
  expect((await dono.request.get(`${URL_SITE}${ENDERECO}`)).status()).toBe(404);

  // Prévia no computador: o rascunho como fica no site, com a faixa da prévia.
  const [previa] = await Promise.all([dono.context().waitForEvent("page"), dono.getByTestId("previa-computador").click()]);
  await previa.waitForURL(/\/previa\//);
  await expect(previa.getByTestId("faixa-da-previa")).toBeVisible();
  await expect(previa.getByText(TEXTO_PUBLICADO)).toBeVisible();
  await previa.close();

  // Publicar agora: a conferência passa e o site mostra.
  await dono.getByTestId("abrir-publicar").click();
  const gaveta = dono.getByTestId("gaveta-publicar");
  await expect(gaveta.getByTestId("o-que-muda")).toBeVisible();
  await expect(gaveta.getByTestId("bloqueios")).toHaveCount(0);
  await gaveta.getByTestId("confirmar-publicacao").click();
  await expect(dono.getByTestId("mensagem-do-editor")).toContainText("Versão 2 publicada");
  const noSite = await dono.request.get(`${URL_SITE}${ENDERECO}`);
  expect(noSite.status()).toBe(200);
  expect(await noSite.text()).toContain(TEXTO_PUBLICADO);

  // Duas pessoas abrem a mesma versão; a primeira salva; a segunda é avisada com o nome de quem salvou.
  await entrar(page, "gerente");
  await page.goto(`/site/livre-festival-${sufixo}`);
  await dono.reload();
  await dono.getByTestId("bloco-1").getByLabel("Texto", { exact: true }).fill(`${TEXTO_PUBLICADO} Mudança do sócio.`);
  await page.getByTestId("bloco-1").getByLabel("Texto", { exact: true }).fill(`${TEXTO_PUBLICADO} Mudança do gerente.`);
  await dono.getByTestId("salvar-rascunho").click();
  await expect(dono.getByTestId("mensagem-do-editor")).toContainText("Versão 3 salva");
  await page.getByTestId("salvar-rascunho").click();
  await expect(page.getByTestId("mensagem-do-editor")).toContainText("salvou a versão 3");
  await page.getByRole("button", { name: "Abrir a versão nova" }).click();
  await expect(page.getByTestId("bloco-1").getByLabel("Texto", { exact: true })).toHaveValue(`${TEXTO_PUBLICADO} Mudança do sócio.`);

  // Histórico: voltar para a versão 2 grava a versão 4 igual (nada se apaga).
  await dono.getByTestId("abrir-historico").click();
  const historico = dono.getByTestId("gaveta-historico");
  await historico.getByTestId("versao-2").getByRole("button", { name: "Voltar para esta versão" }).click();
  await expect(dono.getByTestId("mensagem-do-editor")).toContainText("virou a versão 4");
  await contexto.close();
});

test("site: a página livre publicada e as páginas do painel em 390, 1280 e 1440, claro e escuro", async ({ browser }) => {
  for (const esquema of ["light", "dark"] as const) {
    for (const t of TAMANHOS) {
      const contexto = await browser.newContext({ baseURL: URL_SITE, viewport: { width: t.width, height: t.height }, colorScheme: esquema, locale: "pt-BR" });
      const page = await contexto.newPage();
      for (const caminho of ["/", "/visite", "/para-empresas", ENDERECO]) {
        const r = await page.goto(caminho);
        expect(r?.status(), caminho).toBe(200);
        await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
        await semEstouroDeLargura(page);
        await foto(page, `site${caminho === "/" ? "-inicio" : caminho.replace(/\//g, "-")}-${t.nome}-${esquema === "light" ? "claro" : "escuro"}`);
      }
      await expect(page.getByText(TEXTO_PUBLICADO)).toBeVisible();
      await contexto.close();
    }
  }
});
