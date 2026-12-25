import { expect, test, type Page } from "@playwright/test";
import { QUANDO } from "./ajudas";

/**
 * Painel de retirada (T4): a TV deitada, 1920 x 1080, com a fonte fictícia (roteiro em fonte/painel-ficticio.ts).
 * O relógio do navegador é controlado pelo teste; a TV lê a fonte a cada 3 s.
 */
test.use({ viewport: { width: 1920, height: 1080 } });

const preparando = (page: Page) => page.getByRole("region", { name: "Preparando" });
const pronto = (page: Page) => page.getByRole("region", { name: "Pronto! Retire no balcão" });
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
  // O primeiro nome aparece junto da senha.
  await expect(senha(pronto(page), "047")).toHaveText("047Ana");
});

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
  await expect(aviso).toHaveText("Sem conexão: confira as senhas no balcão.");
  await expect(senha(pronto(page), "046")).toBeVisible();
  await expect(page.locator(".painel-tv")).toHaveAttribute("data-sem-conexao", "");
  await context.setOffline(false);
  await andar(page, 3_500);
  await expect(aviso).toHaveCount(0);
  await expect(page.locator(".painel-tv")).not.toHaveAttribute("data-sem-conexao", "");
});

test("sem conexão desde o começo: diz que as senhas são chamadas no balcão", async ({ page }) => {
  await abrirPainel(page, "?simular=semrede");
  await expect(page.getByText("O painel está sem conexão. Chamamos as senhas no balcão.")).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "Sem conexão" })).toBeVisible();
  await expect(preparando(page)).toHaveCount(0);
});

test("muitas senhas: só senha e primeiro nome, e o resto vira 'e mais'", async ({ page }) => {
  await abrirPainel(page, "?simular=cheio");
  await expect(preparando(page).locator(".senha-tv")).toHaveCount(12);
  await expect(pronto(page).locator(".senha-tv")).toHaveCount(8);
  await expect(preparando(page)).toContainText("e mais 4 em preparo");
  await expect(pronto(page)).toContainText("e mais 2 prontas: chame no balcão");
  // Cada cartão: a senha (3 dígitos) e, às vezes, UMA palavra (o primeiro nome). Nada de sobrenome, telefone ou e-mail.
  const textos = await page.locator(".senha-tv").allInnerTexts();
  for (const t of textos) expect(t.replace(/\s+/g, " ").trim()).toMatch(/^\d{3}( [A-Za-zÀ-ÿ]+)?$/);
  await expect(page.locator("body")).not.toContainText(/@|CPF|\(\d{2}\)/);
});
