import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, entrar, operadorDoCaixa, semEstouroDeLargura, sql, turnoDoCaixa, voltarHorarioDaLoja } from "./ajudas";
import { lerDados } from "./rodar-dados";

/**
 * A senha do balcão nas telas da gestão (plano da senha para todos, PR 2): "Meus pedidos" do atendente, a lista de contas do
 * caixa (Receber) e o Novo pedido depois do envio, junto do botão "Imprimir senha" (sem repetir). O mesmo visual do Histórico:
 * a coluna "Senha" em algarismos e, no celular, ", senha 047" no texto do cartão. Nos 3 tamanhos, com foto. Com
 * FOTOS_SENHA_TELAS=<pasta>, as fotos ficam também nessa pasta.
 */
test.describe.configure({ mode: "serial" });

type Novo = { pedidoId: number; senha: string; segredo: string };
const TAMANHOS = [
  { nome: "celular", width: 390, height: 844 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "computador", width: 1440, height: 900 },
] as const;
const criados: number[] = [];
let p: Novo;

test.beforeAll(() => {
  abrirLojaParaOTeste();
  p = lerDados<Novo[]>("acompanhe-dados.ts", ["novo", "1"])[0]!;
  criados.push(p.pedidoId);
});
test.afterAll(() => {
  voltarHorarioDaLoja();
  if (criados.length)
    sql(`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT p.id, 'cancelado', (SELECT id FROM usuario WHERE login = 'gerente') FROM pedido p
         WHERE p.id IN (${criados.join(",")}) ON CONFLICT (pedido_id) DO NOTHING`);
});

async function foto(page: Page, nome: string, info: { outputPath: (n: string) => string }) {
  const caminho = info.outputPath(`${nome}.png`);
  await page.screenshot({ path: caminho, fullPage: true });
  const pasta = process.env.FOTOS_SENHA_TELAS;
  if (pasta) {
    mkdirSync(pasta, { recursive: true });
    copyFileSync(caminho, join(pasta, `${nome}.png`));
  }
}

async function novaPagina(browser: Browser, t: (typeof TAMANHOS)[number], cargo: string) {
  const contexto = await browser.newContext({ viewport: { width: t.width, height: t.height } });
  const page = await contexto.newPage();
  await entrar(page, cargo);
  return { contexto, page };
}

test("Meus pedidos: a senha na coluna e no cartão do celular; a busca acha pela senha", async ({ browser }, info) => {
  for (const t of TAMANHOS) {
    const { contexto, page } = await novaPagina(browser, t, "atendente");
    await page.goto("/atendimento/pedidos");
    const linha = page.getByTestId(`pedido-${p.pedidoId}`);
    if (t.nome === "celular") await expect(linha).toContainText(`, senha ${p.senha}.`);
    else {
      await expect(page.getByRole("columnheader", { name: /^Senha/ })).toBeVisible();
      await expect(linha.locator(".lp-numero", { hasText: new RegExp(`^${p.senha}$`) })).toBeVisible();
    }
    // A busca pela senha deixa o pedido na lista.
    await page.getByLabel("Buscar pedido").fill(p.senha);
    await expect(linha).toBeVisible();
    await semEstouroDeLargura(page);
    await foto(page, `meus-pedidos-${t.nome}`, info);
    await contexto.close();
  }
});

test("caixa, Receber: a senha na lista de contas (coluna e cartão) e a busca pela senha", async ({ browser }, info) => {
  let abriu = false;
  for (const t of TAMANHOS) {
    const { contexto, page } = await novaPagina(browser, t, "caixa");
    if (!abriu) {
      const sit = (await (await page.request.get("/api/caixa")).json()) as { sessao: unknown; terminais: { id: number; ocupadoPor: string | null }[]; checklist: string[] };
      if (!sit.sessao) {
        const r = await page.request.post("/api/caixa/abrir", { data: { operador: await operadorDoCaixa(page.request), terminalId: sit.terminais.find((x) => !x.ocupadoPor)!.id, fundo: {}, checklist: sit.checklist, justificativa: "Teste de tela", chave: `tela-senha-lista-${Date.now()}` } });
        expect(r.ok()).toBeTruthy();
        abriu = true;
      }
    }
    await page.goto("/caixa/receber");
    // Enviado e ainda não entregue: a conta está "Em atendimento" (na visão Todas também).
    await page.getByRole("tab", { name: /^Todas/ }).click();
    const conta = page.getByTestId(`conta-${p.pedidoId}`);
    if (t.nome === "celular") await expect(conta).toContainText(`Senha ${p.senha}, total`);
    else {
      await expect(page.getByRole("columnheader", { name: /^Senha/ })).toBeVisible();
      await expect(conta.locator(".lp-numero", { hasText: new RegExp(`^${p.senha}$`) })).toBeVisible();
    }
    await page.getByLabel("Procurar conta").fill(p.senha);
    await expect(conta).toBeVisible();
    await semEstouroDeLargura(page);
    await foto(page, `caixa-contas-${t.nome}`, info);
    if (abriu && t.nome === "computador") await page.request.post("/api/caixa/fechar", { data: { turno: await turnoDoCaixa(page.request), contado: {}, deixado: {}, chave: `tela-senha-lista-fechar-${Date.now()}` } });
    await contexto.close();
  }
});

test("Novo pedido depois do envio: a senha junto do botão Imprimir senha, uma vez só", async ({ browser }, info) => {
  for (const t of TAMANHOS) {
    const { contexto, page } = await novaPagina(browser, t, "atendente");
    await page.goto(`/atendimento/novo-pedido?pedido=${p.pedidoId}`);
    const bloco = page.getByTestId("senha-do-pedido");
    await expect(bloco).toContainText(`Senha ${p.senha}`);
    await expect(bloco.getByTestId("imprimir-senha")).toBeVisible();
    // Sem repetir: um bloco da senha e um botão de imprimir na tela.
    await expect(page.getByTestId("senha-do-pedido")).toHaveCount(1);
    await expect(page.getByTestId("imprimir-senha")).toHaveCount(1);
    await bloco.scrollIntoViewIfNeeded();
    await semEstouroDeLargura(page);
    await foto(page, `novo-pedido-${t.nome}`, info);
    await contexto.close();
  }
});
