import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { consultar, entrar, sql } from "./ajudas";

/**
 * Fotos de antes e depois da parte 6 do layout novo (decisão 0042): Reposição, Estoque da cozinha, Estoque do
 * salão e Compras do estoque. Só roda quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-6.spec.ts
 * Computador (1440), tablet (1280) e celular (390), no claro e no escuro, com o gerente (que compra e vê custo).
 * Os dados são inventados (fornecedores e ingredientes "(fictício)"), como na imagem `reposicao-v1`: itens esgotados,
 * em emergência e para repor, um sem fornecedor, na cozinha e no salão.
 */
const PASTA = process.env.FOTOS_LAYOUT;
test.skip(!PASTA, "só com FOTOS_LAYOUT=<pasta>");
test.describe.configure({ mode: "serial" });

const TAMANHOS = [
  { nome: "computador", width: 1440, height: 900 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "celular", width: 390, height: 844 },
] as const;

type Item = { nome: string; base: "g" | "un" | "ml"; exibe: string; area: string; fornecedor: string | null; custo: number; porQtd: string; entrada?: [string, "em_uso" | "guardado"][]; saudavel: string; emergencia: string };
const FRIGORIFICO = "Frigorífico Exemplo (fictício)";
const HORTA = "Horta Exemplo (fictício)";
const LATICINIOS = "Laticínios Exemplo (fictício)";
const ATACADO = "Atacado Exemplo (fictício)";
const ITENS: Item[] = [
  { nome: "Bacon em manta", base: "g", exibe: "kg", area: "cozinha", fornecedor: FRIGORIFICO, custo: 3400, porQtd: "1000", saudavel: "5", emergencia: "2" },
  { nome: "Queijo cheddar", base: "g", exibe: "kg", area: "cozinha", fornecedor: LATICINIOS, custo: 3200, porQtd: "1000", saudavel: "3", emergencia: "1" },
  { nome: "Cebola roxa", base: "g", exibe: "kg", area: "cozinha", fornecedor: null, custo: 600, porQtd: "1000", saudavel: "2", emergencia: "0,5" },
  { nome: "Peito de frango", base: "g", exibe: "kg", area: "cozinha", fornecedor: FRIGORIFICO, custo: 1800, porQtd: "1000", entrada: [["1", "em_uso"]], saudavel: "10", emergencia: "4" },
  { nome: "Tomate", base: "g", exibe: "kg", area: "cozinha", fornecedor: HORTA, custo: 800, porQtd: "1000", entrada: [["0,8", "em_uso"], ["1", "guardado"]], saudavel: "5", emergencia: "1" },
  { nome: "Alface", base: "un", exibe: "un", area: "cozinha", fornecedor: HORTA, custo: 400, porQtd: "1", entrada: [["2", "em_uso"], ["1", "guardado"]], saudavel: "12", emergencia: "2" },
  { nome: "Refrigerante 2 L", base: "un", exibe: "un", area: "bebidas_salao", fornecedor: ATACADO, custo: 900, porQtd: "1", entrada: [["4", "em_uso"], ["6", "guardado"]], saudavel: "24", emergencia: "6" },
  { nome: "Chocolate em pó", base: "g", exibe: "kg", area: "cafeteria", fornecedor: ATACADO, custo: 4200, porQtd: "1000", entrada: [["0,3", "em_uso"]], saudavel: "2", emergencia: "0,5" },
];

/** Cria fornecedores, ingredientes, entradas com valor e linhas (uma vez por banco). */
async function prepararDados(page: Page) {
  if (consultar(`SELECT count(*) FROM ingrediente WHERE nome = 'Bacon em manta'`) !== "0") return;
  for (const [nome, prazo] of [[FRIGORIFICO, 2], [HORTA, 1]] as const)
    sql(`INSERT INTO fornecedor (nome, prazo_entrega_dias) SELECT '${nome}', ${prazo} WHERE NOT EXISTS (SELECT 1 FROM fornecedor WHERE nome = '${nome}')`);
  for (const i of ITENS) {
    const forn = i.fornecedor ? `(SELECT id FROM fornecedor WHERE nome = '${i.fornecedor}')` : "NULL";
    sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque, fornecedor_id) VALUES ('${i.nome}', '${i.base}', '${i.exibe}', '${i.area}', ${forn})`);
    const id = Number(consultar(`SELECT id FROM ingrediente WHERE nome = '${i.nome}'`));
    const custo = await page.request.post("/api/fichas/custo", { data: { ingredienteId: id, custoCentavos: i.custo, quantidade: i.porQtd } });
    expect(custo.ok(), await custo.text()).toBe(true);
    for (const [q, local] of i.entrada ?? []) {
      const qBase = i.exibe === "kg" ? Math.round(Number(q.replace(",", ".")) * 1000) : Number(q);
      const valor = Math.round((qBase * i.custo) / Number(i.porQtd));
      const r = await page.request.post("/api/estoque/entradas", { data: { chave: crypto.randomUUID(), itens: [{ ingredienteId: id, quantidade: q.replace(",", "."), unidade: i.exibe, local, valorCentavos: valor }] } });
      expect(r.status(), await r.text()).toBe(201);
    }
    const l = await page.request.post("/api/estoque/linhas", { data: { ingredienteId: id, saudavel: i.saudavel.replace(",", "."), emergencia: i.emergencia.replace(",", "."), unidade: i.exibe } });
    expect(l.ok(), await l.text()).toBe(true);
  }
}

async function foto(page: Page, pasta: string, nome: string) {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(pasta, `${nome}.png`) });
}

test("estoque, reposição e compras", async ({ page }) => {
  test.setTimeout(240_000);
  await entrar(page, "gerente");
  await prepararDados(page);
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'gerente'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      const pasta = join(PASTA!, t.nome);
      mkdirSync(pasta, { recursive: true });

      await page.goto("/estoque/compras");
      await expect(page.getByTestId("cargo-ativo")).toBeVisible();
      await expect(page.getByText("Bacon em manta").first()).toBeVisible();
      await foto(page, pasta, `reposicao-${tema}`);
      await page.getByRole("tab", { name: "Entradas", exact: true }).click();
      await expect(page.getByText("Tomate").first()).toBeVisible();
      await foto(page, pasta, `compras-entradas-${tema}`);

      await page.goto("/estoque");
      await expect(page.getByTestId("cargo-ativo")).toBeVisible();
      await expect(page.getByText("Tomate").first()).toBeVisible();
      await foto(page, pasta, `estoque-cozinha-${tema}`);
      await page.getByRole("button", { name: "Abrir Tomate", exact: true }).first().click();
      await expect(page.getByTestId("detalhe-do-item")).toBeVisible();
      await page.waitForTimeout(400); // a gaveta entra com uma animação curta
      await foto(page, pasta, `estoque-gaveta-${tema}`);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("detalhe-do-item")).toBeHidden();

      await page.goto("/estoque/salao");
      await expect(page.getByTestId("cargo-ativo")).toBeVisible();
      await expect(page.getByText("Refrigerante 2 L").first()).toBeVisible();
      await foto(page, pasta, `estoque-salao-${tema}`);
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'gerente'`);
});
