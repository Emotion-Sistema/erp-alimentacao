import { expect, test } from "@playwright/test";
import { URL_LOJA } from "./playwright.config";
import { semEstouroDeLargura } from "./ajudas";

/**
 * "Sua conta" com a rede travada (revisão do PR 806): a leitura da conta não responde. Antes a tela ficava em "Carregando…"
 * para sempre; agora, passado o tempo limite, "Não conseguimos carregar. Tente de novo." e o botão, que carrega de novo.
 * O relógio da página é o do Playwright (avança na hora, sem esperar os 15 segundos de verdade). No celular (360 de largura),
 * no claro e no escuro.
 */

/**
 * O tempo limite da leitura da loja (`LIMITE_DA_LEITURA_MS`, apps/loja/app/entrar/chamar.ts), repetido aqui: as suítes de tela
 * não importam do código da loja (scripts/ci/areas.teste.sh). Se o da loja mudar, este teste fica vermelho dos dois lados: com
 * um limite menor, a tela sai do "Carregando…" antes; com um maior, não sai depois.
 */
const LIMITE_DA_LEITURA_MS = 15_000;
for (const esquema of ["light", "dark"] as const) {
  test(`conta com a rede travada: sem "Carregando…" para sempre; "Tentar de novo" carrega (${esquema})`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.emulateMedia({ colorScheme: esquema });
    await page.clock.install();
    // A rede trava SÓ na leitura da conta: o pedido chega ao navegador do teste e fica sem resposta até o fim.
    let soltar = () => {};
    const travada = new Promise<void>((ok) => (soltar = ok));
    let leituras = 0;
    await page.route("**/api/loja/conta", async (r) => {
      leituras++;
      await travada;
      await r.abort().catch(() => {});
    });
    await page.goto(URL_LOJA + "/entrar");
    await expect(page.getByRole("status").getByText("Carregando…")).toBeVisible();
    await expect.poll(() => leituras).toBe(1);

    // Um pouco antes do limite, ainda carregando; passado o limite, o aviso e o botão.
    await page.clock.runFor(LIMITE_DA_LEITURA_MS - 1_000);
    await expect(page.getByText("Carregando…")).toBeVisible();
    await page.clock.runFor(2_000);
    const aviso = page.getByTestId("conta-sem-carregar");
    await expect(aviso.getByRole("alert")).toHaveText("Não conseguimos carregar. Tente de novo.");
    await expect(page.getByText("Carregando…")).toHaveCount(0);
    await semEstouroDeLargura(page);

    // A rede volta: "Tentar de novo" (pelo teclado) lê a conta de novo e mostra o "Entrar" (sem conta neste aparelho).
    await page.unroute("**/api/loja/conta");
    soltar();
    const botao = aviso.getByRole("button", { name: "Tentar de novo" });
    await botao.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("E-mail")).toBeVisible();
    await expect(page.getByTestId("conta-sem-carregar")).toHaveCount(0);
    await semEstouroDeLargura(page);
  });
}

test(`"Meu pedido" com a rede travada na leitura da conta: passado o tempo limite, os pedidos deste aparelho (sem "Carregando…" para sempre)`, async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.clock.install();
  let soltar = () => {};
  const travada = new Promise<void>((ok) => (soltar = ok));
  await page.route("**/api/loja/conta", async (r) => {
    await travada;
    await r.abort().catch(() => {});
  });
  await page.goto(URL_LOJA + "/meu-pedido");
  await expect(page.getByText("Carregando…")).toBeVisible();
  await page.clock.runFor(LIMITE_DA_LEITURA_MS + 1_000);
  await expect(page.getByTestId("sem-pedidos")).toBeVisible();
  await expect(page.getByText("Carregando…")).toHaveCount(0);
  await semEstouroDeLargura(page);
  soltar();
  await page.unroute("**/api/loja/conta");
});
