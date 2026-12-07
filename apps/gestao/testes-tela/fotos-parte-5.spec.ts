import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { entrar, sql } from "./ajudas";

/**
 * Fotos de antes e depois da parte 5 do layout novo (decisão 0042): Fichas técnicas na lista padrão, a edição
 * com o custo ao vivo e a revisão antes de salvar. Só roda quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-5.spec.ts
 * Computador (1440), tablet (1280) e celular (390), no claro e no escuro, com o gerente (que vê custo e margem).
 * Na main (antes) a edição é a janela antiga e não há revisão (a página de comparação mostra "Sem foto").
 */
const PASTA = process.env.FOTOS_LAYOUT;
test.skip(!PASTA, "só com FOTOS_LAYOUT=<pasta>");
test.describe.configure({ mode: "serial" });

const TAMANHOS = [
  { nome: "computador", width: 1440, height: 900 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "celular", width: 390, height: 844 },
] as const;

/**
 * Fichas de exemplo, para a foto mostrar custo e margem: X-Salada (margem boa), X-Bacon (custo acima do limite) e
 * a do Café expresso sem quantidade (incompleta). Se já existem (foto tirada de novo no mesmo banco), o servidor
 * recusa e fica como está.
 */
async function fichasDeExemplo(page: Page): Promise<number> {
  const painel = (await (await page.request.get("/api/fichas")).json()) as { ingredientes: { id: number; nome: string }[]; produtos: { id: number; nome: string }[] };
  const ing = (nome: string) => painel.ingredientes.find((i) => i.nome === nome)!.id;
  const prod = (nome: string) => painel.produtos.find((p) => p.nome === nome)!.id;
  await page.request.post("/api/fichas/custo", { data: { ingredienteId: ing("Queijo mussarela"), custoCentavos: 4500, quantidade: "1000" } });
  await page.request.post("/api/fichas/custo", { data: { ingredienteId: ing("Pão de hambúrguer"), custoCentavos: 120, quantidade: "1" } });
  await page.request.post("/api/fichas/custo", { data: { ingredienteId: ing("Ovo"), custoCentavos: 90, quantidade: "1" } });
  await page.request.post("/api/fichas", {
    data: {
      tipo: "produto",
      produtoId: prod("X-Salada"),
      receita: {
        rende: "1",
        tempoMin: 12,
        itens: [
          { ingredienteId: ing("Pão de hambúrguer"), quantidade: "1" },
          { ingredienteId: ing("Queijo mussarela"), quantidade: "60", medidaCaseira: "2 fatias" },
          { ingredienteId: ing("Ovo"), quantidade: "1", opcional: true },
        ],
        etapas: [{ texto: "Grelhar o pão e montar o lanche", minutos: 5 }],
      },
    },
  });
  await page.request.post("/api/fichas", { data: { tipo: "produto", produtoId: prod("X-Bacon"), receita: { rende: "1", itens: [{ ingredienteId: ing("Pão de hambúrguer"), quantidade: "1" }, { ingredienteId: ing("Queijo mussarela"), quantidade: "300" }] } } });
  await page.request.post("/api/fichas", { data: { tipo: "produto", produtoId: prod("Café expresso"), receita: { rende: "1", itens: [{ ingredienteId: ing("Café em grãos"), quantidade: null }] } } });
  const depois = (await (await page.request.get("/api/fichas")).json()) as { fichas: { id: number; nome: string }[] };
  return depois.fichas.find((f) => f.nome === "X-Salada")!.id;
}

test("fichas: lista, edição e revisão", async ({ page }) => {
  await entrar(page, "gerente");
  const idDaSalada = await fichasDeExemplo(page);
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'gerente'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      const pasta = join(PASTA!, t.nome);
      mkdirSync(pasta, { recursive: true });
      await page.goto("/cadastros/fichas");
      await expect(page.getByTestId("cargo-ativo")).toBeVisible();
      await expect(page.getByText("X-Salada").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      await page.screenshot({ path: join(pasta, `fichas-lista-${tema}.png`) });

      await page.goto(`/cadastros/fichas/${idDaSalada}`);
      await page.getByRole("button", { name: "Editar receita" }).click();
      const revisar = page.getByRole("button", { name: "Revisar e salvar" });
      const janela = page.getByRole("dialog", { name: "Editar a receita de X-Salada" });
      await expect(revisar.or(janela)).toBeVisible();
      await page.getByLabel("Quantidade de Queijo mussarela").fill("80");
      if (await revisar.isVisible()) {
        // A conta ao vivo chega do servidor (prévia): espera o custo novo.
        await expect(page.getByTestId("custo-total")).toHaveText("R$ 5,70");
        await page.waitForLoadState("networkidle");
        await page.screenshot({ path: join(pasta, `fichas-edicao-${tema}.png`) });
        await revisar.click();
        await expect(page.getByRole("button", { name: "Salvar a ficha" })).toBeVisible();
        await page.waitForLoadState("networkidle");
        await page.screenshot({ path: join(pasta, `fichas-revisao-${tema}.png`) });
      } else {
        await page.waitForTimeout(400);
        await page.screenshot({ path: join(pasta, `fichas-edicao-${tema}.png`) });
      }
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'gerente'`);
});
