import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { abrirLojaParaOTeste, entrar, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * Fotos de antes e depois da parte 4 do layout novo (decisão 0042): Produtos na lista padrão, com a gaveta.
 * Só roda quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-4.spec.ts
 * Computador (1440), tablet (1280) e celular (390), no claro e no escuro, com o gerente (que vê custo e margem).
 * Na main (antes) a gaveta é a janela antiga; o botão "Editar X-Salada" abre as duas.
 */
const PASTA = process.env.FOTOS_LAYOUT;
test.skip(!PASTA, "só com FOTOS_LAYOUT=<pasta>");
test.describe.configure({ mode: "serial" });
// Fotos com a loja aberta (a situação de venda não depende da hora em que a foto é tirada).
test.beforeAll(() => abrirLojaParaOTeste());
test.afterAll(() => voltarHorarioDaLoja());

const TAMANHOS = [
  { nome: "computador", width: 1440, height: 900 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "celular", width: 390, height: 844 },
] as const;

/**
 * Duas fichas de exemplo, para a foto mostrar custo e margem: X-Salada (margem boa) e X-Bacon (margem baixa).
 * Sem estoque dos ingredientes, os dois aparecem "Sem estoque" (RC-09: a ficha completa limita a venda).
 * Se já existem (foto tirada de novo no mesmo banco), o servidor recusa e fica como está.
 */
async function fichasDeExemplo(page: import("@playwright/test").Page) {
  const painel = (await (await page.request.get("/api/fichas")).json()) as { ingredientes: { id: number; nome: string }[]; produtos: { id: number; nome: string }[] };
  const ing = (nome: string) => painel.ingredientes.find((i) => i.nome === nome)!.id;
  const prod = (nome: string) => painel.produtos.find((p) => p.nome === nome)!.id;
  await page.request.post("/api/fichas/custo", { data: { ingredienteId: ing("Queijo mussarela"), custoCentavos: 4500, quantidade: "1000" } });
  await page.request.post("/api/fichas/custo", { data: { ingredienteId: ing("Pão de hambúrguer"), custoCentavos: 120, quantidade: "1" } });
  await page.request.post("/api/fichas", { data: { tipo: "produto", produtoId: prod("X-Salada"), receita: { rende: "1", itens: [{ ingredienteId: ing("Pão de hambúrguer"), quantidade: "1" }, { ingredienteId: ing("Queijo mussarela"), quantidade: "60" }] } } });
  await page.request.post("/api/fichas", { data: { tipo: "produto", produtoId: prod("X-Bacon"), receita: { rende: "1", itens: [{ ingredienteId: ing("Pão de hambúrguer"), quantidade: "1" }, { ingredienteId: ing("Queijo mussarela"), quantidade: "300" }] } } });
}

test("produtos: lista e gaveta aberta", async ({ page }) => {
  await entrar(page, "gerente");
  await fichasDeExemplo(page);
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'gerente'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      const pasta = join(PASTA!, t.nome);
      mkdirSync(pasta, { recursive: true });
      await page.goto("/cadastros/produtos");
      await expect(page.getByTestId("cargo-ativo")).toBeVisible();
      await expect(page.getByTestId("produto-X-Salada").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      await page.screenshot({ path: join(pasta, `produtos-${tema}.png`) });
      // Celular: a folha abre tocando no cartão (o botão do nome); no computador, pelo nome na linha.
      await page.getByRole("button", { name: "Editar X-Salada", exact: true }).first().click();
      const gaveta = page.getByRole("dialog", { name: "Editar X-Salada" });
      await expect(gaveta).toBeVisible();
      await page.waitForTimeout(400); // a gaveta entra com uma animação curta
      await page.screenshot({ path: join(pasta, `produtos-gaveta-${tema}.png`) });
      await page.keyboard.press("Escape");
      await expect(gaveta).toBeHidden();
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'gerente'`);
});
