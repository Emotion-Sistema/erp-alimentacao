import { expect, test } from "@playwright/test";
import { abrirConta, avisoNaTela, consultar, entrar, semEstouroDeLargura } from "./ajudas";

/**
 * "Ligar minha conta da loja online" (decisão 0061): o funcionário gera na gestão o código de uso único do desconto de
 * funcionário (10 caracteres em 2 grupos de 5, 10 minutos, uma vez só) e digita na loja online. Modelo Configurações da pessoa (decisão
 * 0042), nos 3 tamanhos, no claro e no escuro. O uso na loja está em loja-conta.spec.ts.
 */
test.describe.configure({ mode: "serial" });

const TAMANHOS = [
  { nome: "celular", width: 390, height: 844 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "computador", width: 1440, height: 900 },
] as const;

for (const t of TAMANHOS) {
  for (const tema of ["claro", "escuro"] as const) {
    test(`no ${t.nome}, ${tema}: gera o código grande, conta o tempo e "Gerar outro" troca o código`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: tema === "escuro" ? "dark" : "light" });
      await page.setViewportSize({ width: t.width, height: t.height });
      await entrar(page, "cozinheira");
      // Pela conta (o círculo com a inicial), como o passo a passo da loja ensina; onde a conta não está à vista, por
      // Minha conta.
      await abrirConta(page);
      const pelaConta = page.locator("#casca-conta").getByRole("link", { name: "Ligar minha conta da loja online" });
      if (await pelaConta.isVisible()) await pelaConta.click();
      else {
        await page.goto("/minha-conta");
        await page.getByTestId("ir-para-loja-online").click();
      }
      await expect(page).toHaveURL(/\/minha-conta\/loja-online$/);
      await expect(page.getByRole("heading", { level: 1, name: "Ligar minha conta da loja online" })).toBeAttached();
      await expect(page.getByTestId("cargo-ativo")).toBeVisible();
      await expect(page.getByTestId("situacao-da-conta")).toContainText(/Ainda não ligada|Ligada/);
      await expect(page.getByTestId("passo-a-passo")).toContainText("Desconto de funcionário");
      await semEstouroDeLargura(page);

      await page.getByRole("button", { name: /^(Gerar código|Gerar outro)$/ }).click();
      const codigo = page.getByTestId("codigo-gerado");
      await expect(codigo).toHaveText(/^[2-9A-HJKMNP-Z]{5}-[2-9A-HJKMNP-Z]{5}$/);
      // Grande de verdade (fácil de ler e digitar no celular) e dentro da tela.
      expect(await codigo.evaluate((e) => Number(getComputedStyle(e).fontSize.replace("px", "")))).toBeGreaterThanOrEqual(32);
      await expect(page.getByTestId("tempo-que-falta")).toContainText(/Vale por (10:00|9:[0-5]\d)/);
      const primeiro = await codigo.textContent();
      await semEstouroDeLargura(page);
      // Alvos de 44 px (48 px no celular).
      const minimo = t.width <= 640 ? 48 : 44;
      expect((await page.getByRole("button", { name: "Gerar outro" }).boundingBox())!.height).toBeGreaterThanOrEqual(minimo);

      await page.getByRole("button", { name: "Gerar outro" }).click();
      await expect(codigo).not.toHaveText(primeiro!);
      // No banco: o primeiro "substituido", o novo aberto; nunca o código, só o resumo.
      const doBanco = consultar(
        "SELECT string_agg(coalesce(encerramento, 'aberto'), ',' ORDER BY id DESC) FROM (SELECT * FROM loja_codigo_funcionario WHERE usuario_id = (SELECT id FROM usuario WHERE login = 'cozinheira') ORDER BY id DESC LIMIT 2) x",
      );
      expect(doBanco).toBe("aberto,substituido");
      // Ao recarregar, o código não aparece de novo (só até quando vale), e o botão vira "Gerar outro".
      await page.reload();
      await expect(page.getByTestId("codigo-aberto")).toContainText("só aparece uma vez");
      await expect(page.getByTestId("codigo-gerado")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Gerar outro" })).toBeVisible();
    });
  }
}

test("o código vence em 10 minutos na tela: some e pede outro", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "motoboy");
  await page.goto("/minha-conta/loja-online");
  await page.getByRole("button", { name: /^(Gerar código|Gerar outro)$/ }).click();
  await expect(page.getByTestId("codigo-gerado")).toBeVisible();
  await page.clock.fastForward("09:30");
  await expect(page.getByTestId("tempo-que-falta")).toContainText(/Vale por 0:[0-3]\d/);
  // Menos de 1 minuto: o selo vira "atenção".
  await expect(page.getByTestId("tempo-que-falta").locator("[data-situacao]")).toHaveAttribute("data-situacao", "atencao");
  await page.clock.fastForward("00:45");
  await expect(page.getByTestId("codigo-vencido")).toContainText("O código venceu");
  await expect(page.getByTestId("codigo-gerado")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Gerar outro" })).toBeVisible();
});

test("Minha conta leva à tela; sócio também gera (todos os funcionários, H15 revista)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente.geral", true);
  await page.goto("/minha-conta");
  await page.getByTestId("ir-para-loja-online").click();
  await expect(page).toHaveURL(/\/minha-conta\/loja-online$/);
  await page.getByRole("button", { name: /^(Gerar código|Gerar outro)$/ }).click();
  await expect(page.getByTestId("codigo-gerado")).toBeVisible();
});

for (const t of [TAMANHOS[0], TAMANHOS[2]]) {
  test(`no ${t.nome}: o contador externo não tem a tela (decisão 0062, H7): fora da conta, de Minha conta e da busca; a página e a rota recusam`, async ({ page }) => {
    await page.setViewportSize({ width: t.width, height: t.height });
    const link = page.locator("#casca-conta").getByRole("link", { name: "Ligar minha conta da loja online" });
    // A prova de que o seletor acha o item: o motoboy (um cargo de função, como o contador) tem.
    await entrar(page, "motoboy");
    await abrirConta(page);
    await expect(link).toHaveCount(1);
    await page.context().clearCookies();

    await entrar(page, "contador");
    await abrirConta(page);
    await expect(page.locator("#casca-conta").getByRole("link", { name: "Minha conta" })).toHaveCount(1);
    await expect(link).toHaveCount(0);
    await page.goto("/minha-conta");
    await expect(page.getByRole("heading", { level: 1, name: "Minha conta" })).toBeAttached();
    await expect(page.getByTestId("ir-para-loja-online")).toHaveCount(0);
    await semEstouroDeLargura(page);
    // A busca geral (a mesma rota da tela) não oferece o atalho.
    const busca = await page.request.get("/api/busca?q=loja%20online");
    expect(busca.status()).toBe(200);
    expect(JSON.stringify(await busca.json())).not.toContain("/minha-conta/loja-online");
    // Digitando o endereço: a tela recusa, sem o conteúdo; a rota responde 403 e nada é gravado.
    await page.goto("/minha-conta/loja-online");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    await expect(page.getByTestId("passo-a-passo")).toHaveCount(0);
    await semEstouroDeLargura(page);
    const antes = consultar("SELECT count(*) FROM loja_codigo_funcionario WHERE usuario_id = (SELECT id FROM usuario WHERE login = 'contador')");
    expect((await page.request.get("/api/eu/loja-online")).status()).toBe(403);
    expect((await page.request.post("/api/eu/loja-online/codigo", { data: {} })).status()).toBe(403);
    expect(consultar("SELECT count(*) FROM loja_codigo_funcionario WHERE usuario_id = (SELECT id FROM usuario WHERE login = 'contador')")).toBe(antes);
  });
}

test("erro ao ler mostra a mensagem e \"Tentar de novo\"; o carregando aparece antes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "caixa");
  let falhar = true;
  await page.route("**/api/eu/loja-online", async (rota) => {
    if (falhar) {
      await new Promise((r) => setTimeout(r, 300));
      await rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste ao ler." }) });
    } else await rota.continue();
  });
  await page.goto("/minha-conta/loja-online");
  await expect(page.getByTestId("loja-online-carregando")).toBeVisible();
  await expect(page.getByTestId("loja-online-erro")).toContainText("Falha de teste ao ler.");
  falhar = false;
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByTestId("situacao-da-conta")).toBeVisible();
  // Gerar com o servidor recusando: a mensagem aparece no bloco.
  await page.route("**/api/eu/loja-online/codigo", (rota) =>
    rota.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ mensagem: "Muitos códigos nesta hora." }) }),
  );
  await page.getByRole("button", { name: /^(Gerar código|Gerar outro)$/ }).click();
  await expect(avisoNaTela(page)).toContainText("Muitos códigos nesta hora.");
});

test("a rota exige quem entrou: sem sessão, 401 e nada gravado", async ({ request }) => {
  const antes = consultar("SELECT count(*) FROM loja_codigo_funcionario");
  expect((await request.post("/api/eu/loja-online/codigo", { data: {} })).status()).toBe(401);
  expect((await request.get("/api/eu/loja-online")).status()).toBe(401);
  expect(consultar("SELECT count(*) FROM loja_codigo_funcionario")).toBe(antes);
});
