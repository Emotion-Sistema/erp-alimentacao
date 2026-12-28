import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, sql, voltarHorarioDaLoja } from "./ajudas";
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
  const [papel] = await Promise.all([context.waitForEvent("page"), page.getByTestId("imprimir-senha").click()]);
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
});

test("a cozinha não imprime a senha (a rota confere o cargo)", async ({ page }) => {
  const [p] = lerDados<Novo[]>("acompanhe-dados.ts", ["novo", "1"]);
  criados.push(p!.pedidoId);
  await entrar(page, "cozinheira");
  const r = await page.request.get(`/api/pedidos/senha?id=${p!.pedidoId}`);
  expect(r.status()).toBe(403);
  expect(await r.text()).not.toContain(p!.senha);
});
