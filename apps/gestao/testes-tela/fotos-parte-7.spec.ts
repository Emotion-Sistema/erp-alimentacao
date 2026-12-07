import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { entrar, SENHA, sql } from "./ajudas";

/**
 * Fotos de antes e depois da parte 7 do layout novo (decisão 0042): Fechamentos do caixa (lista e gaveta do
 * relatório) e Cofre (lista e gaveta da recontagem). Só roda quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-7.spec.ts
 * Computador (1440), tablet (1280) e celular (390), no claro e no escuro, com o gerente.
 * Os seletores servem para as duas versões (a da main e a nova): os mesmos nomes e data-testid.
 */
const PASTA = process.env.FOTOS_LAYOUT;
test.skip(!PASTA, "só com FOTOS_LAYOUT=<pasta>");
test.describe.configure({ mode: "serial" });

const TAMANHOS = [
  { nome: "computador", width: 1440, height: 900 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "celular", width: 390, height: 844 },
] as const;

let comFalta = 0;
let envelopeDaSangria = "";

/**
 * Movimento de exemplo pela API do caixa (só dados fictícios): um caixa com sangria (envelope) que fecha com
 * R$ 20,00 a menos (para conferir), um que fecha exato (conferido pelo sistema) e um que fica aberto.
 */
async function movimentoDeExemplo(browser: Browser) {
  const ctx = await browser.newContext();
  const caixa = await ctx.newPage();
  await entrar(caixa, "caixa");
  const marca = Date.now() % 100000;
  const abrir = async (fundo: Record<string, number>) => {
    const sit = await (await caixa.request.get("/api/caixa")).json();
    if (sit.sessao) return;
    const livre = sit.terminais.find((t: { ocupadoPor: string | null }) => !t.ocupadoPor).id;
    const r = await caixa.request.post("/api/caixa/abrir", { data: { terminalId: livre, fundo, checklist: sit.checklist, justificativa: "Foto do layout", chave: `foto-abrir-${marca}-${Math.random()}` } });
    expect(r.ok()).toBe(true);
  };
  // 1. Fundo de R$ 150,00, sangria de R$ 100,00 (envelope) e fecha contando R$ 30,00: esperado R$ 50,00, falta R$ 20,00.
  await abrir({ "5000": 3 });
  envelopeDaSangria = `S${marca}`;
  const s = await caixa.request.post("/api/caixa/movimento", {
    data: { tipo: "sangria", valorCentavos: 10000, motivo: "Levado ao cofre", envelope: envelopeDaSangria, autorizacao: { login: "supervisor", senha: SENHA }, chave: `foto-sangria-${marca}` },
  });
  expect(s.ok()).toBe(true);
  const f1 = await caixa.request.post("/api/caixa/fechar", { data: { contado: { "1000": 3 }, deixado: {}, envelope: `F${marca}`, chave: `foto-fechar-1-${marca}` } });
  expect(f1.ok()).toBe(true);
  comFalta = ((await f1.json()) as { sessaoId: number }).sessaoId;
  // 2. Abre com R$ 150,00 e fecha exato, deixando tudo de troco (sem envelope).
  await abrir({ "5000": 3 });
  const f2 = await caixa.request.post("/api/caixa/fechar", { data: { contado: { "5000": 3 }, deixado: { "5000": 3 }, chave: `foto-fechar-2-${marca}` } });
  expect(f2.ok()).toBe(true);
  // 3. Fica aberto (Caixas abertos agora).
  await abrir({ "5000": 3 });
  await ctx.close();
}

async function fotografar(page: Page, nome: string) {
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: nome });
}

test("fechamentos do caixa e cofre: lista e gaveta", async ({ page, browser }) => {
  await movimentoDeExemplo(browser);
  await entrar(page, "gerente");
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'gerente'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      const pasta = join(PASTA!, t.nome);
      mkdirSync(pasta, { recursive: true });

      // Fechamentos: a lista (aba inicial "Para conferir") e o relatório na gaveta.
      await page.goto("/fechamentos-do-caixa");
      await expect(page.getByTestId("cargo-ativo")).toBeVisible();
      const linha = page.getByTestId(`fechamento-${comFalta}`);
      await expect(linha).toBeVisible();
      await expect(page.getByTestId("caixas-abertos")).toBeVisible();
      await fotografar(page, join(pasta, `fechamentos-${tema}.png`));
      await linha.getByRole("button", { name: /^Ver o fechamento/ }).click();
      const gaveta = page.getByTestId("janela-fechamento");
      await expect(gaveta.getByTestId("relatorio")).toBeVisible();
      await page.waitForTimeout(400); // a gaveta entra com uma animação curta
      await fotografar(page, join(pasta, `fechamentos-gaveta-${tema}.png`));
      await page.keyboard.press("Escape");
      await expect(gaveta).toBeHidden();

      // Cofre: a lista (Para recontar) e a recontagem cega na gaveta.
      await page.goto("/cofre");
      const envelope = page.getByTestId(`envelope-${envelopeDaSangria}`);
      await expect(envelope).toBeVisible();
      await fotografar(page, join(pasta, `cofre-${tema}.png`));
      await envelope.getByRole("button", { name: `Recontar o envelope ${envelopeDaSangria}` }).click();
      const recontar = page.getByTestId("janela-recontar");
      await expect(recontar).toBeVisible();
      await page.waitForTimeout(400);
      await fotografar(page, join(pasta, `cofre-gaveta-${tema}.png`));
      await page.keyboard.press("Escape");
      await expect(recontar).toBeHidden();
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'gerente'`);
});
