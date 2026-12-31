import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import QRCode from "qrcode";
import { abrirLojaParaOTeste, consultar, entrar, operadorDoCaixa, sql, turnoDoCaixa, voltarHorarioDaLoja } from "./ajudas";
import { URL_LOJA } from "./playwright.config";
import { lerDados } from "./rodar-dados";

/**
 * O papel da senha do balcão em 80 mm (plano da senha para todos, PR 9; decisão 0077, adendo do PR 9). O atendente abre o
 * pedido de balcão já enviado, toca "Imprimir senha" e a aba nova mostra o papel: a senha, o tipo, a hora e o QR do
 * "Acompanhe", sem nome, itens ou valores; a impressão do navegador abre sozinha UMA vez. Imprimir de novo é a mesma senha e
 * o mesmo QR, sem ticket novo nem baixa. Testado só pela impressão do Chrome em PDF de 80 mm (a impressora térmica da loja
 * precisa ser conferida pelo responsável). Com FOTOS_SENHA=<pasta>, a foto e o PDF de exemplo ficam também nessa pasta.
 */
test.describe.configure({ mode: "serial" });

type Novo = { pedidoId: number; senha: string; segredo: string };
const criados: number[] = [];
test.beforeAll(() => abrirLojaParaOTeste());
test.afterAll(() => {
  voltarHorarioDaLoja();
  if (criados.length)
    sql(`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT p.id, 'cancelado', (SELECT id FROM usuario WHERE login = 'gerente') FROM pedido p
         WHERE p.id IN (${criados.join(",")}) ON CONFLICT (pedido_id) DO NOTHING`);
});

/** A altura do papel na impressão, em milímetros (96 px por polegada). */
const alturaDoPapelMm = (papel: Page) => papel.getByTestId("papel-senha").evaluate((e) => (e.getBoundingClientRect().height * 25.4) / 96);

/** Tickets, baixas e rodadas do pedido (o que o RC-01 não deixa repetir). */
const doPedido = (id: number) =>
  consultar(`SELECT (SELECT count(*) FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${id}) || '/' ||
    (SELECT count(*) FROM pedido_rodada WHERE pedido_id = ${id}) || '/' || (SELECT count(*) FROM estoque_movimento) || '/' || (SELECT count(*) FROM outbox_evento)`);

test("Imprimir senha: o papel de 80 mm com a senha, o tipo, a hora e o QR; de novo, a mesma senha e nada na cozinha", async ({ context, page }, info) => {
  const [p] = lerDados<Novo[]>("acompanhe-dados.ts", ["novo", "1"]);
  criados.push(p!.pedidoId);
  // A impressão do navegador vira uma contagem (o diálogo de verdade não abre sem janela).
  await context.addInitScript(() => {
    const w = window as unknown as { __impressoes: number };
    w.__impressoes = 0;
    window.print = () => void w.__impressoes++;
  });
  await entrar(page, "atendente");
  await page.goto(`/atendimento/novo-pedido?pedido=${p!.pedidoId}`);
  const antes = doPedido(p!.pedidoId);
  const respostaDoPapel = context.waitForEvent("response", (r) => new URL(r.url()).pathname === "/api/pedidos/senha");
  const [papel] = await Promise.all([context.waitForEvent("page"), page.getByTestId("imprimir-senha").click()]);
  // O QR leva ao Acompanhe deste pedido na loja: <loja>/acompanhe/<segredo> (o mesmo link de linkDoAcompanhe).
  const { qrSvg } = (await (await respostaDoPapel).json()) as { qrSvg: string };
  expect(qrSvg).toBe(await QRCode.toString(`${URL_LOJA}/acompanhe/${p!.segredo}`, { type: "svg", margin: 0, width: 240, errorCorrectionLevel: "M" }));
  await papel.waitForLoadState();
  expect(new URL(papel.url()).pathname + new URL(papel.url()).search).toBe(`/imprimir-senha?pedido=${p!.pedidoId}`);
  const folha = papel.getByTestId("papel-senha");
  await expect(papel.getByTestId("papel-senha-numero")).toHaveText(p!.senha);
  await expect(folha).toContainText("Comer aqui (balcão)");
  await expect(folha).toContainText(/\d{2}\/\d{2}\/\d{4} às \d{2}:\d{2}/);
  await expect(papel.getByTestId("papel-senha-qr").locator("svg")).toBeVisible();
  await expect(folha).toContainText("acompanhe a sua senha pelo celular");
  // Nada de nome, itens, observação ou valores; nem o link em texto.
  const texto = (await folha.textContent()) ?? "";
  for (const proibido of ["Cliente Escondido", "Café Acompanhe", "Observação", "R$", p!.segredo]) expect(texto).not.toContain(proibido);
  await expect.poll(() => papel.evaluate(() => (window as unknown as { __impressoes: number }).__impressoes)).toBe(1);

  // Imprimir de novo e reabrir: a mesma senha, nada novo na cozinha nem no estoque.
  await papel.getByRole("button", { name: "Imprimir de novo" }).click();
  expect(await papel.evaluate(() => (window as unknown as { __impressoes: number }).__impressoes)).toBe(2);
  const svg = await papel.getByTestId("papel-senha-qr").innerHTML();
  await papel.reload();
  await expect(papel.getByTestId("papel-senha-numero")).toHaveText(p!.senha);
  expect(await papel.getByTestId("papel-senha-qr").innerHTML()).toBe(svg);
  expect(doPedido(p!.pedidoId)).toBe(antes);
  expect(Number(consultar(`SELECT count(*) FROM auditoria WHERE acao = 'pedido.senha_impressa' AND alvo_id = '${p!.pedidoId}'`))).toBe(2);

  // A foto do papel na tela e o PDF de 80 mm, como a impressão do Chrome faz.
  await papel.setViewportSize({ width: 420, height: 760 });
  const foto = info.outputPath("senha-80mm-tela.png");
  await papel.screenshot({ path: foto, fullPage: true });
  await papel.emulateMedia({ media: "print" });
  await expect(papel.getByRole("button", { name: "Imprimir de novo" })).toBeHidden();
  const pdf = info.outputPath("senha-80mm-exemplo.pdf");
  const conteudo = await papel.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true });
  // A página do PDF tem 80 mm de largura (226,77 pontos) e é uma só.
  const caixas = [...conteudo.toString("latin1").matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/g)];
  expect(caixas).toHaveLength(1);
  expect(Number(caixas[0]![1])).toBeCloseTo(226.77, 0);
  const pasta = process.env.FOTOS_SENHA;
  if (pasta) {
    mkdirSync(pasta, { recursive: true });
    copyFileSync(foto, join(pasta, "senha-80mm-tela.png"));
    copyFileSync(pdf, join(pasta, "senha-80mm-exemplo.pdf"));
    await papel.screenshot({ path: join(pasta, "senha-80mm-impressao.png"), fullPage: true });
  }
  // Folga no papel: o conteúdo cabe na página de 135 mm com sobra, também com a senha de 4 algarismos (de 1000 em diante).
  expect(await alturaDoPapelMm(papel)).toBeLessThan(135 - 8);
  await papel.evaluate(() => {
    const n = document.querySelector("[data-testid=papel-senha-numero]")!;
    n.textContent = "1234";
    n.classList.add("ps-numero--longa");
  });
  expect(await alturaDoPapelMm(papel)).toBeLessThan(135 - 8);
  const longa = await papel.pdf({ path: info.outputPath("senha-80mm-4-algarismos.pdf"), preferCSSPageSize: true, printBackground: true });
  expect([...longa.toString("latin1").matchAll(/\/MediaBox\s*\[/g)]).toHaveLength(1);
});

test("caixa: a senha e o botão continuam na conta depois de dividir (a conta que volta não traz a senha)", async ({ browser }) => {
  const [p] = lerDados<Novo[]>("acompanhe-dados.ts", ["novo", "1"]);
  criados.push(p!.pedidoId);
  const contexto = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const caixa = await contexto.newPage();
  await entrar(caixa, "caixa");
  const sit = (await (await caixa.request.get("/api/caixa")).json()) as { sessao: unknown; terminais: { id: number; ocupadoPor: string | null }[]; checklist: string[] };
  if (!sit.sessao) {
    const r = await caixa.request.post("/api/caixa/abrir", { data: { operador: await operadorDoCaixa(caixa.request), terminalId: sit.terminais.find((t) => !t.ocupadoPor)!.id, fundo: {}, checklist: sit.checklist, justificativa: "Teste de tela", chave: `tela-senha-${Date.now()}` } });
    expect(r.ok()).toBeTruthy();
  }
  await caixa.goto(`/caixa/receber?pedido=${p!.pedidoId}`);
  const janela = caixa.getByTestId("janela-conta");
  await expect(janela.getByTestId("senha-da-conta")).toContainText(`Senha ${p!.senha}`);
  await janela.getByTestId("dividir").click();
  await janela.getByTestId("confirmar-dividir").click();
  await expect(janela.getByRole("button", { name: "Receber de Pessoa 1" })).toBeVisible();
  await expect(janela.getByTestId("senha-da-conta")).toContainText(`Senha ${p!.senha}`);
  await expect(janela.getByTestId("imprimir-senha")).toBeVisible();
  if (!sit.sessao) await caixa.request.post("/api/caixa/fechar", { data: { turno: await turnoDoCaixa(caixa.request), contado: {}, deixado: {}, chave: `tela-senha-fechar-${Date.now()}` } });
  await contexto.close();
});

test("a cozinha não imprime a senha (a rota confere o cargo)", async ({ page }) => {
  const [p] = lerDados<Novo[]>("acompanhe-dados.ts", ["novo", "1"]);
  criados.push(p!.pedidoId);
  await entrar(page, "cozinheira");
  const r = await page.request.get(`/api/pedidos/senha?id=${p!.pedidoId}`);
  expect(r.status()).toBe(403);
  expect(await r.text()).not.toContain(p!.senha);
});
