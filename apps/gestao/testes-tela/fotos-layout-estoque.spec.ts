import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { consultar, entrar, sql } from "./ajudas";

/**
 * Fotos de antes e depois da correção das telas do Estoque na conferência final do layout novo (decisão 0042,
 * "Conferência final — Estoque"): Estoque da cozinha (itens, carregando, erro e vazio), as abas Contagem (com um
 * item marcado e a tela de contar) e Dar entrada, a Contagem do Estoque do salão (três áreas), a aba Dar entrada
 * das Compras e os Custos do estoque (painel, carregando, erro e o detalhe). Só roda quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-layout-estoque.spec.ts
 * Computador (1440), tablet (1280) e celular (390), no claro e no escuro (os estados, só no claro), com o gerente
 * (que compra e vê custo). Os mesmos passos valem na main e na branch. Só dados fictícios.
 */
const PASTA = process.env.FOTOS_LAYOUT;
test.skip(!PASTA, "só com FOTOS_LAYOUT=<pasta>");
test.describe.configure({ mode: "serial" });

const TAMANHOS = [
  { nome: "computador", width: 1440, height: 900 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "celular", width: 390, height: 844 },
] as const;

/** Um pouco de saldo (entradas com valor) para a lista e os custos não ficarem zerados. Uma vez por banco. */
async function prepararDados(page: Page) {
  if (consultar(`SELECT count(*) FROM estoque_movimento WHERE tipo = 'entrada'`) !== "0") return;
  const id = (nome: string) => Number(consultar(`SELECT id FROM ingrediente WHERE nome = '${nome}'`));
  const entradas: [string, string, string, "em_uso" | "guardado", number][] = [
    ["Ovo", "30", "un", "em_uso", 2400],
    ["Queijo mussarela", "2", "kg", "guardado", 9800],
    ["Farinha de trigo", "5", "kg", "guardado", 2750],
    ["Refrigerante lata", "24", "un", "guardado", 7200],
    ["Café em grãos", "1", "kg", "em_uso", 6900],
  ];
  for (const [nome, quantidade, unidade, local, valorCentavos] of entradas) {
    const r = await page.request.post("/api/estoque/entradas", { data: { chave: crypto.randomUUID(), itens: [{ ingredienteId: id(nome), quantidade, unidade, local, valorCentavos }] } });
    expect(r.status(), await r.text()).toBe(201);
  }
}

async function foto(page: Page, pasta: string, nome: string, inteira = false) {
  await page.waitForLoadState("networkidle");
  // A foto da página inteira sai torta se a página estiver rolada (o topo fixo aparece no meio).
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(pasta, `${nome}.png`), fullPage: inteira, animations: "disabled" });
}

/** Foto sem esperar a rede parar (a leitura fica presa de propósito, para o "carregando"). */
async function fotoJa(page: Page, pasta: string, nome: string, inteira = false) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(pasta, `${nome}.png`), fullPage: inteira, animations: "disabled" });
}

async function abrirAba(page: Page, nome: string) {
  await page.getByRole("tab", { name: nome, exact: true }).click();
  await expect(page.getByRole("tab", { name: nome, exact: true })).toHaveAttribute("aria-selected", "true");
}

test("estoque: itens, contagem, dar entrada, salão, compras e custos", async ({ page }) => {
  test.setTimeout(600_000);
  await entrar(page, "gerente");
  await prepararDados(page);
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'gerente'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      const pasta = join(PASTA!, t.nome);
      mkdirSync(pasta, { recursive: true });

      await page.goto("/estoque");
      await expect(page.getByTestId("cargo-ativo")).toBeVisible();
      await expect(page.getByText("Queijo mussarela").first()).toBeVisible();
      await foto(page, pasta, `estoque-itens-${tema}`);

      await abrirAba(page, "Contagem");
      await expect(page.getByLabel("Buscar item para contar")).toBeVisible();
      await foto(page, pasta, `estoque-contagem-${tema}`, true);
      await page.getByRole("checkbox", { name: "Ovo", exact: true }).check();
      await foto(page, pasta, `estoque-contagem-marcado-${tema}`, true);
      const aberta = page.waitForResponse((r) => r.url().endsWith("/api/estoque/contagens") && r.request().method() === "POST");
      await page.getByRole("button", { name: "Começar a contar 1 item" }).click();
      const contagemId = ((await (await aberta).json()) as { id: number }).id;
      await expect(page.getByTestId("tela-de-contar")).toBeVisible();
      await foto(page, pasta, `estoque-contar-${tema}`, true);
      // A contagem aberta deixa o item "em contagem": cancela pela API (nada do estoque muda).
      const cancelada = await page.request.post("/api/estoque/contagens/cancelar", { data: { contagemId, observacao: "Fotos do layout (fictício)" } });
      expect(cancelada.ok(), await cancelada.text()).toBe(true);

      await page.goto("/estoque");
      await abrirAba(page, "Dar entrada");
      await expect(page.getByTestId("form-entrada")).toBeVisible();
      await expect(page.getByTestId("linha-da-entrada-1").getByLabel("Ingrediente").locator("option", { hasText: "Ovo" })).toHaveCount(1);
      await foto(page, pasta, `estoque-dar-entrada-${tema}`, true);

      await page.goto("/estoque/salao");
      await expect(page.getByText("Refrigerante lata").first()).toBeVisible();
      await abrirAba(page, "Contagem");
      await expect(page.getByLabel("Buscar item para contar")).toBeVisible();
      await foto(page, pasta, `salao-contagem-${tema}`, true);

      await page.goto("/estoque/compras");
      await abrirAba(page, "Dar entrada");
      await expect(page.getByTestId("form-entrada")).toBeVisible();
      await expect(page.getByTestId("linha-da-entrada-1").getByLabel("Ingrediente").locator("option", { hasText: "Ovo" })).toHaveCount(1);
      await foto(page, pasta, `compras-dar-entrada-${tema}`, true);

      await page.goto("/estoque/custos");
      await expect(page.getByTestId("relatorio-valor")).toContainText("Total do estoque");
      await expect(page.getByTestId("relatorio-perdas")).toContainText("Nenhuma perda no período.");
      await foto(page, pasta, `custos-${tema}`, true);
      await page.locator('.pn-numero[data-numero="perdas"] button').click();
      await expect(page.getByTestId("detalhe")).toBeVisible();
      await page.waitForTimeout(400); // a gaveta entra com uma animação curta
      await foto(page, pasta, `custos-detalhe-${tema}`);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("detalhe")).toBeHidden();
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'gerente'`);
});

test("estoque e custos: carregando, erro e vazio", async ({ page }) => {
  test.setTimeout(300_000);
  await entrar(page, "gerente");
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'gerente'`);
  const falha = (mensagem: string) => ({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem }) });
  for (const t of TAMANHOS) {
    await page.setViewportSize({ width: t.width, height: t.height });
    const pasta = join(PASTA!, t.nome);
    mkdirSync(pasta, { recursive: true });

    // Estoque: a leitura dos itens fica presa (carregando), falha (erro) ou volta vazia.
    let soltar: () => void = () => undefined;
    const presa = new Promise<void>((r) => (soltar = r));
    await page.route("**/api/estoque", async (rota) => {
      await presa;
      await rota.fulfill(falha("Falha de teste ao ler o estoque."));
    });
    await page.goto("/estoque");
    await expect(page.getByText(/^Carregando/).first()).toBeVisible();
    await fotoJa(page, pasta, "estoque-carregando-claro");
    soltar();
    await expect(page.getByText("Falha de teste ao ler o estoque.")).toBeVisible();
    await foto(page, pasta, "estoque-erro-claro");
    await page.unroute("**/api/estoque");
    await page.route("**/api/estoque", (rota) => rota.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
    await page.goto("/estoque");
    await expect(page.getByText(/Ainda não há itens desta área/)).toBeVisible();
    await foto(page, pasta, "estoque-vazio-claro");
    await page.unroute("**/api/estoque");

    // Custos: os relatórios ficam presos (carregando) e depois falham (erro de cada bloco).
    let soltarCustos: () => void = () => undefined;
    const presaCustos = new Promise<void>((r) => (soltarCustos = r));
    await page.route("**/api/estoque/relatorios/**", async (rota) => {
      await presaCustos;
      await rota.fulfill(falha("Falha de teste ao ler o relatório."));
    });
    await page.goto("/estoque/custos");
    await expect(page.getByText(/^Carregando/).first()).toBeVisible();
    await fotoJa(page, pasta, "custos-carregando-claro", true);
    soltarCustos();
    await expect(page.getByTestId("relatorio-perdas")).toContainText("Falha de teste ao ler o relatório.");
    await expect(page.getByTestId("relatorio-valor")).toContainText("Falha de teste ao ler o relatório.");
    await foto(page, pasta, "custos-erro-claro", true);
    await page.unroute("**/api/estoque/relatorios/**");
  }
});
