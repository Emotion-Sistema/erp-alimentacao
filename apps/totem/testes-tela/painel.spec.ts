import { expect, test, type Page } from "@playwright/test";
import { QUANDO } from "./ajudas";

/**
 * Painel de retirada (T4): a TV deitada, 1920 x 1080, com a fonte fictícia (roteiro em fonte/painel-ficticio.ts).
 * O relógio do navegador é controlado pelo teste; a TV lê a fonte a cada 3 s.
 */
test.use({ viewport: { width: 1920, height: 1080 } });

const preparando = (page: Page) => page.getByRole("region", { name: "Preparando" });
const pronto = (page: Page) => page.getByRole("region", { name: "Pronto", exact: true });
const senha = (onde: ReturnType<typeof preparando>, s: string) => onde.locator(`[data-senha="${s}"]`);

async function abrirPainel(page: Page, busca = "") {
  await page.clock.install({ time: new Date(QUANDO.noite) });
  await page.goto(`/painel${busca}`);
}

/** Avança o relógio e deixa a TV fazer a leitura que venceu. */
async function andar(page: Page, ms: number) {
  await page.clock.fastForward(ms);
}

test("a senha passa de Preparando para Pronto e entra suave, sem piscar", async ({ page }) => {
  await abrirPainel(page);
  await expect(senha(preparando(page), "047")).toBeVisible();
  await expect(senha(pronto(page), "046")).toBeVisible();
  await expect(senha(pronto(page), "045")).toBeVisible();
  await expect(page.getByText("Dados de exemplo")).toBeVisible();
  // Ao ligar a TV, nada entra mexendo.
  await expect(pronto(page).locator(".senha-tv--nova")).toHaveCount(0);

  await andar(page, 11_000);
  await expect(senha(pronto(page), "047")).toBeVisible();
  await expect(senha(preparando(page), "047")).toHaveCount(0);
  // Entra no alto da coluna, com a animação de entrada (uma vez, sem repetir).
  await expect(pronto(page).locator(".senha-tv").first()).toHaveAttribute("data-senha", "047");
  await expect(senha(pronto(page), "047")).toHaveClass(/senha-tv--nova/);
  const animacao = await senha(pronto(page), "047").evaluate((e) => {
    const s = getComputedStyle(e);
    return { nome: s.animationName, vezes: s.animationIterationCount };
  });
  expect(animacao).toEqual({ nome: "senha-entra", vezes: "1" });
  await expect(senha(pronto(page), "046")).not.toHaveClass(/senha-tv--nova/);
  // O primeiro nome aparece junto da senha, e o modo embaixo (047 é Comer aqui, mesa 3).
  await expect(senha(pronto(page), "047").locator(".senha-tv-linha")).toHaveText("047Ana");
  await expect(senha(pronto(page), "047").locator(".senha-tv-modo")).toHaveText("O atendente leva até a mesa 3");
});

test("cada senha pronta diz o que acontece: Comer aqui, o atendente leva; Levar, retire no caixa", async ({ page }) => {
  await abrirPainel(page);
  // 045 é Comer aqui, mesa 7 (H90: o número aparece na TV); 046 é Levar.
  await expect(senha(pronto(page), "045")).toHaveAttribute("data-modo", "aqui");
  await expect(senha(pronto(page), "045").locator(".senha-tv-modo")).toHaveText("O atendente leva até a mesa 7");
  await expect(senha(pronto(page), "045")).toHaveAttribute("aria-label", "Senha 045, Carla, O atendente leva até a mesa 7");
  await expect(senha(pronto(page), "046")).toHaveAttribute("data-modo", "levar");
  await expect(senha(pronto(page), "046").locator(".senha-tv-modo")).toHaveText("Retire no caixa");
  await expect(senha(pronto(page), "046")).toHaveAttribute("aria-label", "Senha 046, Retire no caixa");
  // Em preparo não tem etiqueta (ainda não há o que fazer).
  await expect(preparando(page).locator(".senha-tv-modo")).toHaveCount(0);
  // Nenhuma frase manda ao balcão.
  await expect(page.locator("body")).not.toContainText(/balc[aã]o/i);
  // A etiqueta cabe numa linha, dentro do cartão.
  await semEstourar(page);
});

test("H96: o símbolo do app aparece só nas senhas feitas pelo app, nas duas colunas, sem cobrir o número", async ({ page }) => {
  await abrirPainel(page);
  // Ao abrir: a 048 (app) está em preparo; nenhuma outra tem o símbolo.
  await expect(page.locator(".senha-tv-app")).toHaveCount(1);
  await expect(senha(preparando(page), "048").getByRole("img", { name: "Pedido pelo app" })).toBeVisible();
  await expect(senha(preparando(page), "048")).toHaveAttribute("aria-label", /pedido pelo app/);
  await expect(senha(preparando(page), "047").locator(".senha-tv-app")).toHaveCount(0);
  await expect(senha(pronto(page), "045").locator(".senha-tv-app")).toHaveCount(0);
  // 51 s: a 048 ficou pronta (o símbolo vai junto) e a 050 (app) entrou na cozinha.
  await andar(page, 51_000);
  await expect(senha(pronto(page), "048").getByRole("img", { name: "Pedido pelo app" })).toBeVisible();
  await expect(senha(preparando(page), "050").getByRole("img", { name: "Pedido pelo app" })).toBeVisible();
  await expect(page.locator(".senha-tv-app")).toHaveCount(2);
  for (const s of await page.locator('[data-origem="totem"]').all()) await expect(s.locator(".senha-tv-app")).toHaveCount(0);
  await semEstourar(page);
});

/** Nada passa do cartão nem da TV: etiqueta numa linha, cartões dentro da coluna, símbolo do app longe do número. */
async function semEstourar(page: Page) {
  const problemas = await page.evaluate(() => {
    const ruins: string[] = [];
    const tv = document.querySelector(".painel-tv")!.getBoundingClientRect();
    for (const el of document.querySelectorAll<HTMLElement>(".senha-tv-modo")) {
      const cartao = el.closest(".senha-tv")!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      if (el.scrollWidth > el.clientWidth + 1) ruins.push(`etiqueta cortada: ${el.textContent}`);
      if (r.left < cartao.left - 1 || r.right > cartao.right + 1 || r.bottom > cartao.bottom + 1) ruins.push(`etiqueta fora do cartão: ${el.textContent}`);
      // Cartão pequeno: uma linha. Cartão grande (até 4 prontas): no máximo duas linhas.
      const limite = el.closest(".senhas--poucas") ? 100 : 60;
      if (r.height > limite) ruins.push(`etiqueta alta demais: ${el.textContent}`);
    }
    const cruza = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    for (const img of document.querySelectorAll<HTMLElement>(".senha-tv-app")) {
      const cartao = img.closest(".senha-tv")!;
      const r = img.getBoundingClientRect();
      const c = cartao.getBoundingClientRect();
      if (r.left < c.left - 1 || r.right > c.right + 1 || r.top < c.top - 1 || r.bottom > c.bottom + 1) ruins.push(`símbolo fora do cartão ${cartao.getAttribute("data-senha")}`);
      if (cruza(r, cartao.querySelector("b")!.getBoundingClientRect())) ruins.push(`símbolo em cima do número ${cartao.getAttribute("data-senha")}`);
    }
    for (const col of document.querySelectorAll<HTMLElement>(".coluna")) {
      const c = col.getBoundingClientRect();
      if (c.bottom > tv.bottom + 1) ruins.push("coluna passou da TV");
      for (const filho of col.querySelectorAll<HTMLElement>(".senha-tv, .coluna-mais")) {
        if (filho.getBoundingClientRect().bottom > c.bottom + 1) ruins.push(`passou da coluna: ${filho.textContent}`);
      }
    }
    return ruins;
  });
  expect(problemas).toEqual([]);
}

test("sai do Pronto quando o cliente retira ou depois do tempo", async ({ page }) => {
  await abrirPainel(page);
  await expect(senha(pronto(page), "046")).toBeVisible();
  // 40 s: a 046 foi retirada.
  await andar(page, 41_000);
  await expect(senha(pronto(page), "046")).toHaveCount(0);
  await expect(senha(preparando(page), "046")).toHaveCount(0);
  await expect(senha(pronto(page), "045")).toBeVisible();
  // 100 s: a 045 completou 5 minutos no Pronto e sai sozinha.
  await andar(page, 61_000);
  await expect(senha(pronto(page), "045")).toHaveCount(0);
  // A 047 ficou pronta aos 10 s: ainda está aos 300 s e sai depois dos 310 s.
  await andar(page, 198_000);
  await expect(senha(pronto(page), "047")).toBeVisible();
  await andar(page, 13_000);
  await expect(senha(pronto(page), "047")).toHaveCount(0);
});

test("sem conexão: aviso no topo, sem apagar as senhas; volta sozinho", async ({ page, context }) => {
  await abrirPainel(page);
  await expect(senha(pronto(page), "046")).toBeVisible();
  await context.setOffline(true);
  await andar(page, 3_500);
  const aviso = page.getByRole("alert").filter({ hasText: "Sem conexão" });
  await expect(aviso).toHaveText("Sem conexão: se precisar, pergunte no caixa.");
  await expect(senha(pronto(page), "046")).toBeVisible();
  await expect(page.locator(".painel-tv")).toHaveAttribute("data-sem-conexao", "");
  await context.setOffline(false);
  await andar(page, 3_500);
  await expect(aviso).toHaveCount(0);
  await expect(page.locator(".painel-tv")).not.toHaveAttribute("data-sem-conexao", "");
});

test("sem conexão desde o começo: manda perguntar no caixa", async ({ page }) => {
  await abrirPainel(page, "?simular=semrede");
  await expect(page.getByText("O painel está sem conexão. Se precisar, pergunte no caixa.")).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "Sem conexão" })).toBeVisible();
  await expect(preparando(page)).toHaveCount(0);
});

test("muitas senhas: só senha, primeiro nome e modo, e o resto vira 'e mais'", async ({ page }) => {
  await abrirPainel(page, "?simular=cheio");
  await expect(preparando(page).locator(".senha-tv")).toHaveCount(12);
  await expect(pronto(page).locator(".senha-tv")).toHaveCount(8);
  await expect(preparando(page)).toContainText("e mais 4 em preparo");
  await expect(pronto(page)).toContainText("e mais 2 prontas: pergunte no caixa");
  // Cada cartão: a senha (3 dígitos) e, às vezes, UMA palavra (o primeiro nome). Nada de sobrenome, telefone ou e-mail.
  const textos = await preparando(page).locator(".senha-tv").allInnerTexts();
  for (const t of textos) expect(t.replace(/\s+/g, " ").trim()).toMatch(/^\d{3}( [A-Za-zÀ-ÿ]+)?$/);
  // Os prontos: o mesmo e a etiqueta do modo; os dois modos aparecem.
  const prontos = await pronto(page).locator(".senha-tv").allInnerTexts();
  for (const t of prontos) expect(t.replace(/\s+/g, " ").trim()).toMatch(/^\d{3}( [A-Za-zÀ-ÿ]+)? (O atendente leva até (a mesa( \d{1,3})?|a bancada)|Retire no caixa)$/);
  // Com mesa de 3 algarismos e sem mesa (Comer aqui sem número): os dois cabem.
  await expect(pronto(page).getByText("O atendente leva até a mesa 108", { exact: true })).toBeVisible();
  await expect(pronto(page).getByText("O atendente leva até a mesa", { exact: true })).toBeVisible();
  // H97: a bancada.
  await expect(pronto(page).getByText("O atendente leva até a bancada", { exact: true })).toBeVisible();
  // H96: o símbolo do app nas duas colunas.
  await expect(pronto(page).locator(".senha-tv-app").first()).toBeVisible();
  await expect(preparando(page).locator(".senha-tv-app").first()).toBeVisible();
  await expect(pronto(page).locator('[data-modo="aqui"]').first()).toBeVisible();
  await expect(pronto(page).locator('[data-modo="levar"]').first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/@|CPF|\(\d{2}\)/);
  await expect(page.locator("body")).not.toContainText(/balc[aã]o/i);
  // A TV cheia não estoura: etiquetas numa linha, cartões e "e mais" dentro das colunas.
  await semEstourar(page);
});
