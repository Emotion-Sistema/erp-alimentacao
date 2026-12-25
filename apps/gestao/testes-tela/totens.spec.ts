import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { consultar, entrar, janelaEmGaveta, semEstouroDeLargura, sql } from "./ajudas";
import { BANCO_DO_TOTEM } from "./playwright.config";

/**
 * Configurações, Totens (decisão 0066, PR T1a; skill tela-da-gestao): o sócio pareia um totem pela gaveta (o código
 * aparece só ali), o aparelho digita o código (pelo domínio, com o login do erp_totem: a tela do totem ainda não pareia), a
 * lista mostra a situação com a palavra, "Gerar outro código" e "Revogar" com confirmação; o gerente (não sócio) não vê a
 * seção e a API recusa (H35); o sinal do totem e a última conexão (PR T1b); fotos nos 3 tamanhos, no claro e no escuro. Só dados fictícios.
 */
test.describe.configure({ mode: "serial" });

const PASTA = join(import.meta.dirname, "..", "test-results", "telas-totens");
const s = Math.random().toString(36).slice(2, 6);
const FORMATO = /^[2-9A-HJKMNP-Z]{5}-[2-9A-HJKMNP-Z]{5}$/;

function parear(codigo: string, modo: "parear" | "parear-e-bater" = "parear"): { id: number; nome: string } {
  const saida = execFileSync("pnpm", ["exec", "tsx", "apps/gestao/testes-tela/totens-dados.ts", modo, codigo], {
    cwd: join(import.meta.dirname, "..", "..", ".."),
    // O aparelho pelo papel dele (erp_totem, login de verdade), como o app do totem fará: só as funções do aparelho.
    env: { ...process.env, DATABASE_URL: BANCO_DO_TOTEM },
    encoding: "utf8",
  });
  return JSON.parse(saida.trim().split("\n").at(-1)!) as { id: number; nome: string };
}

async function foto(page: Page, nome: string) {
  mkdirSync(PASTA, { recursive: true });
  await page.screenshot({ path: join(PASTA, `${nome}.png`) });
}

const bloco = (page: Page) => page.getByTestId("bloco-totens");

test("sócio: parear pela gaveta, o aparelho digita o código, gerar outro código e revogar com confirmação", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente.geral", true);
  await page.goto("/configuracoes?secao=totens");
  await expect(page.getByRole("heading", { name: "Totens", level: 2 })).toBeVisible();
  await expect(bloco(page).getByRole("heading", { name: "Totens de autoatendimento" })).toBeVisible();

  // Gaveta: sem nome, o aviso; com nome, o código (10 caracteres em dois grupos), valendo 10 minutos.
  await page.getByTestId("parear-totem").click();
  const gaveta = page.getByTestId("gaveta-totem");
  await expect(gaveta).toBeVisible();
  await janelaEmGaveta(page, gaveta);
  // Um só laranja forte: com a gaveta aberta, "Parear totem" vira secundário e o forte é o "Gerar código" da gaveta.
  await expect(page.getByTestId("parear-totem")).toHaveClass(/erp-botao--secundario/);
  await expect(gaveta.getByTestId("gerar-codigo-do-totem")).toHaveClass(/erp-botao--primario/);
  await gaveta.getByTestId("gerar-codigo-do-totem").click();
  await expect(gaveta.getByRole("alert")).toContainText("Dê um nome ao totem");
  const nome = `Totem da entrada ${s}`;
  await gaveta.getByTestId("nome-do-totem").fill(nome);
  await foto(page, "computador-gaveta-nome-claro");
  await gaveta.getByTestId("gerar-codigo-do-totem").click();
  const texto = gaveta.getByTestId("codigo-do-totem-texto");
  await expect(texto).toHaveText(FORMATO);
  await expect(gaveta.getByTestId("codigo-do-totem-prazo")).toContainText("faltam 10 min");
  await foto(page, "computador-gaveta-codigo-claro");
  const codigo = (await texto.textContent())!.trim();
  await gaveta.getByRole("button", { name: "Pronto" }).click();
  await expect(gaveta).toHaveCount(0);
  await expect(page.getByTestId("parear-totem")).toHaveClass(/erp-botao--primario/);
  const item = page.getByTestId(`totem-${nome}`);
  await expect(item).toContainText("Esperando o código");

  // O aparelho digita o código (hífen opcional): a lista passa a Pareado, com quem gerou o código.
  const t = parear(codigo);
  expect(t.nome).toBe(nome);
  await page.reload();
  await expect(item).toContainText("Pareado");
  await expect(item).toContainText("com o código gerado por");
  await expect(item.getByRole("button", { name: "Gerar outro código" })).toHaveCount(0);
  // PR T1b: pareado e ainda sem batida, o sinal diz que espera a primeira conexão.
  await expect(page.getByTestId(`sinal-do-totem-${t.id}`)).toHaveText("Esperando a primeira conexão");
  await expect(page.getByTestId(`ultima-conexao-${t.id}`)).toHaveText("Ainda não se conectou.");

  // Outro totem, que fica sem parear: "Gerar outro código" abre a gaveta com um código novo.
  const nome2 = `Totem do caixa ${s}`;
  await page.getByTestId("parear-totem").click();
  await gaveta.getByTestId("nome-do-totem").fill(nome2);
  await gaveta.getByTestId("gerar-codigo-do-totem").click();
  const primeiro = (await gaveta.getByTestId("codigo-do-totem-texto").textContent())!.trim();
  await page.keyboard.press("Escape");
  await expect(gaveta).toHaveCount(0);
  const item2 = page.getByTestId(`totem-${nome2}`);
  await item2.getByRole("button", { name: "Gerar outro código" }).click();
  await expect(gaveta.getByTestId("codigo-do-totem-texto")).toHaveText(FORMATO);
  const segundo = (await gaveta.getByTestId("codigo-do-totem-texto").textContent())!.trim();
  expect(segundo).not.toBe(primeiro);
  await gaveta.getByRole("button", { name: "Pronto" }).click();
  await foto(page, "computador-lista-claro");

  // Revogar pergunta antes; Cancelar não muda nada; confirmar revoga e o totem vai para os revogados.
  await item.getByRole("button", { name: "Revogar" }).click();
  await expect(item).toContainText("tira o acesso deste aparelho na hora");
  await foto(page, "computador-revogar-claro");
  await item.getByRole("button", { name: "Cancelar" }).click();
  await expect(item).toContainText("Pareado");
  await item.getByRole("button", { name: "Revogar" }).click();
  await item.getByTestId("confirmar-revogar-totem").click();
  await expect(bloco(page)).toContainText(`${nome} foi revogado. O aparelho perdeu o acesso.`);
  await expect(page.getByTestId(`totem-${nome}`)).toHaveCount(0);
  const revogados = page.getByTestId("totens-revogados");
  await revogados.locator("summary").click();
  await expect(revogados).toContainText(nome);
  await expect(revogados).toContainText("Revogado por");
  expect(consultar(`SELECT revogado_por IS NOT NULL FROM totem WHERE id = ${t.id}`)).toBe("t");
  await semEstouroDeLargura(page);
});

test("sinal do totem (PR T1b): com sinal logo depois da batida; sem sinal e \"há X min\" quando o aparelho some", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente.geral", true);
  await page.goto("/configuracoes?secao=totens");
  const nome = `Totem do sinal ${s}`;
  await page.getByTestId("parear-totem").click();
  const gaveta = page.getByTestId("gaveta-totem");
  await gaveta.getByTestId("nome-do-totem").fill(nome);
  await gaveta.getByTestId("gerar-codigo-do-totem").click();
  const codigo = (await gaveta.getByTestId("codigo-do-totem-texto").textContent())!.trim();
  await gaveta.getByRole("button", { name: "Pronto" }).click();
  const t = parear(codigo, "parear-e-bater");
  await page.reload();
  const sinal = page.getByTestId(`sinal-do-totem-${t.id}`);
  await expect(sinal).toHaveText("Com sinal");
  await expect(sinal).toHaveAttribute("data-situacao", "ok");
  await expect(page.getByTestId(`ultima-conexao-${t.id}`)).toHaveText("Última conexão: há menos de 1 min.");
  // O aparelho some há 12 minutos (só no banco de teste, com os gatilhos desligados nesta conexão).
  sql(`SET session_replication_role = replica; UPDATE totem_conexao SET ultima_em = now() - interval '12 minutes 5 seconds' WHERE totem_id = ${t.id}`);
  await page.reload();
  await expect(sinal).toHaveText("Sem sinal");
  await expect(sinal).toHaveAttribute("data-situacao", "urgente");
  await expect(page.getByTestId(`ultima-conexao-${t.id}`)).toHaveText("Última conexão: há 12 min. Confira se o aparelho está ligado e com internet.");
  await foto(page, "computador-sem-sinal-claro");
  await semEstouroDeLargura(page);
});

test("gerente (não sócio): sem a seção Totens, a tela diz que o cargo não permite e a API recusa", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=totens");
  await expect(page.getByRole("navigation", { name: "Seções das configurações" }).getByRole("button", { name: "Totens" })).toHaveCount(0);
  await expect(page.getByTestId("tela-negada")).toContainText("Seu cargo não permite a seção Totens");
  await expect(page.getByTestId("bloco-totens")).toHaveCount(0);
  expect((await page.request.get("/api/totens")).status()).toBe(403);
  expect((await page.request.post("/api/totens", { data: { nome: "Invasor" } })).status()).toBe(403);
  expect((await page.request.post("/api/totens/1/revogar", { data: {} })).status()).toBe(403);
});

test("fotos: celular, tablet e computador, no claro e no escuro (a gaveta vira folha de baixo no celular)", async ({ page }) => {
  await entrar(page, "dono", true);
  try {
    for (const tema of ["claro", "escuro"] as const) {
      sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'dono'`);
      for (const tam of [
        { nome: "celular", width: 390, height: 844 },
        { nome: "tablet", width: 1280, height: 800 },
        { nome: "computador", width: 1440, height: 900 },
      ]) {
        await page.setViewportSize({ width: tam.width, height: tam.height });
        await page.goto("/configuracoes?secao=totens");
        await expect(page.getByTestId("lista-de-totens")).toBeVisible();
        // O totem sem sinal do teste anterior: o selo e a última conexão cabem em cada tamanho (PR T1b).
        await expect(page.getByText("Sem sinal", { exact: true }).first()).toBeVisible();
        await expect(page.getByText(/Última conexão: há 1[2-9] min\./).first()).toBeVisible();
        await semEstouroDeLargura(page);
        await foto(page, `${tam.nome}-lista-${tema}`);
        await page.getByTestId("parear-totem").click();
        const gaveta = page.getByTestId("gaveta-totem");
        await janelaEmGaveta(page, gaveta);
        await gaveta.getByTestId("nome-do-totem").fill(`Totem ${tam.nome} ${tema} ${s}`);
        await gaveta.getByTestId("gerar-codigo-do-totem").click();
        await expect(gaveta.getByTestId("codigo-do-totem-texto")).toHaveText(FORMATO);
        await foto(page, `${tam.nome}-gaveta-${tema}`);
        await gaveta.getByRole("button", { name: "Pronto" }).click();
      }
    }
  } finally {
    sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'dono'`);
  }
});
