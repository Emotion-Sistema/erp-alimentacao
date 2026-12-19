import { expect, test, type Page } from "@playwright/test";
import { URL_LOJA } from "./playwright.config";
import { abrirLojaParaOTeste, avisoNaTela, consultar, entrar, semEstouroDeLargura, voltarHorarioDaLoja } from "./ajudas";

/**
 * Conta do cliente e aplicativo instalável da loja online (E26 parte 2, decisão 0053). No celular (390), no tablet (1280)
 * e no computador (1440), no claro e no escuro. O código de entrada vem do simulador (a loja de teste roda como a
 * homologação: o código aparece na tela, com o aviso de ambiente de teste).
 */
test.describe.configure({ mode: "serial" });

const TAMANHOS = [
  { nome: "celular", width: 390, height: 844 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "computador", width: 1440, height: 900 },
] as const;

test.beforeAll(() => abrirLojaParaOTeste());
test.afterAll(() => voltarHorarioDaLoja());

const produto = (page: Page, nome: string) => page.locator(".lo-produto", { has: page.getByText(nome, { exact: true }) });
async function abrirPedidoNoCelular(page: Page) {
  if ((page.viewportSize()?.width ?? 1440) < 1000) await page.getByTestId("barra-do-carrinho").click();
}

/** Cria a conta pela tela: e-mail, código (do simulador), nome, telefone e o aceite. */
async function criarConta(page: Page, email: string) {
  await page.goto(URL_LOJA + "/entrar");
  await expect(page.getByRole("heading", { level: 1, name: "Sua conta" })).toBeVisible();
  await page.getByLabel("E-mail").fill(email);
  await page.getByRole("button", { name: "Receber o código" }).click();
  const codigo = (await page.getByTestId("codigo-de-teste").locator("strong").textContent())!.trim();
  await page.getByLabel("Código").fill(codigo);
  await page.getByRole("button", { name: "Entrar" }).click();
  // Primeira vez: nome, telefone e o aceite (sem o aceite, o botão fica travado).
  await expect(page.getByRole("group", { name: "Primeira vez por aqui" })).toBeVisible();
  await page.getByRole("textbox", { name: "Nome", exact: true }).fill("Cliente da Tela");
  await page.getByLabel("Telefone com DDD").fill("(32) 98888-1234");
  await expect(page.getByRole("button", { name: "Criar a conta" })).toBeDisabled();
  // O aceite traz o link da política de privacidade do site (E25.4).
  await expect(page.getByTestId("link-privacidade")).toHaveAttribute("href", /\/privacidade$/);
  await page.getByRole("checkbox", { name: /Autorizo a E-MOTION/ }).check();
  await page.getByRole("button", { name: "Criar a conta" }).click();
  await expect(page.getByRole("heading", { name: "Olá, Cliente da Tela" })).toBeVisible();
}

for (const t of TAMANHOS) {
  for (const tema of ["claro", "escuro"] as const) {
    test(`conta do cliente no ${t.nome}, ${tema}: cria pelo código, pede de novo e apaga`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: tema === "escuro" ? "dark" : "light" });
      await page.setViewportSize({ width: t.width, height: t.height });
      const email = `tela.${t.nome}.${tema}.${Date.now()}@exemplo.com`;
      await criarConta(page, email);
      await semEstouroDeLargura(page);

      // No cardápio, o pedido sai pela conta (sem pedir nome e telefone de novo).
      await page.goto(URL_LOJA + "/cardapio");
      await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
      await abrirPedidoNoCelular(page);
      await expect(page.getByTestId("quem-pede")).toContainText("Cliente da Tela, pela sua conta");
      await page.getByLabel("Retirar na loja").check();
      await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
      // O carrinho vai para a conta: apagar o deste aparelho e pedir de novo pela conta.
      await expect.poll(() => consultar(`SELECT jsonb_array_length(carrinho) FROM cliente_dados WHERE email = '${email}'`)).toBe("1");
      await page.getByRole("button", { name: "Apagar o carrinho e o endereço deste aparelho" }).click();
      await expect(page.getByTestId("carrinho-vazio")).toBeVisible();
      await page.goto(URL_LOJA + "/entrar");
      await page.getByTestId("pedir-de-novo").click();
      await expect(page).toHaveURL(/\/cardapio$/);
      await expect(page.getByTestId("linha-do-carrinho")).toHaveCount(1);
      await expect(page.getByTestId("linha-do-carrinho")).toContainText("Refrigerante lata");
      await semEstouroDeLargura(page);

      // Apagar a conta: some do banco e a página volta para "Entrar ou criar conta".
      await page.goto(URL_LOJA + "/entrar");
      await expect(page.getByRole("button", { name: "Apagar a minha conta" })).toBeDisabled();
      await page.getByTestId("confirmar-apagar").check();
      await page.getByRole("button", { name: "Apagar a minha conta" }).click();
      await expect(page.getByText("Sua conta foi apagada.")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Entrar ou criar conta" })).toBeVisible();
      expect(consultar(`SELECT count(*) FROM cliente_dados WHERE email = '${email}'`)).toBe("0");
      await semEstouroDeLargura(page);
    });
  }
}

test("funcionário liga a conta com o código gerado na gestão (sem senha na loja): 15% sobre produtos e entrega no resumo", async ({ page, context }) => {
  // Decisão 0061: o funcionário gera o código na gestão ("Ligar minha conta da loja online") e digita na loja.
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "atendente");
  await page.goto("/minha-conta/loja-online");
  await page.getByRole("button", { name: "Gerar código" }).click();
  const codigo = (await page.getByTestId("codigo-gerado").textContent())!.replace(/[\s-]/g, "");
  expect(codigo).toMatch(/^[2-9A-HJKMNP-Z]{10}$/);

  const loja = await context.newPage();
  await loja.setViewportSize({ width: 390, height: 844 });
  await criarConta(loja, `tela.func.${Date.now()}@exemplo.com`);
  const bloco = loja.getByTestId("conta-funcionario");
  // Nada de usuário e senha do sistema na loja: só o código, com o passo a passo.
  await expect(bloco.getByLabel("Senha do sistema")).toHaveCount(0);
  await expect(bloco.getByLabel("Usuário do sistema")).toHaveCount(0);
  await expect(bloco.getByTestId("passos-do-codigo")).toContainText("Ligar minha conta da loja online");
  await expect(bloco.getByTestId("passos-do-codigo")).toContainText("Gerar código");
  // Código errado: a mensagem única, e o campo esvazia (o código serve uma vez só).
  await bloco.getByLabel("Código gerado na gestão").fill("ABCDE 23456");
  await bloco.getByRole("button", { name: "Ligar o desconto" }).click();
  await expect(avisoNaTela(loja)).toContainText("Não deu para ligar o desconto de funcionário com estes dados.");
  await expect(bloco.getByLabel("Código gerado na gestão")).toHaveValue("");
  // Formato errado (com O e 1): explica o formato.
  await bloco.getByLabel("Código gerado na gestão").fill("OOOOO11111");
  await bloco.getByRole("button", { name: "Ligar o desconto" }).click();
  await expect(avisoNaTela(loja)).toContainText("O código tem 10 letras e números");
  // O código certo, digitado em minúsculas e com espaço.
  await bloco.getByLabel("Código gerado na gestão").fill(`${codigo.slice(0, 5).toLowerCase()} ${codigo.slice(5)}`);
  await bloco.getByRole("button", { name: "Ligar o desconto" }).click();
  await expect(bloco).toContainText("Sua conta está ligada ao cadastro de funcionário");
  await semEstouroDeLargura(loja);
  await loja.goto(URL_LOJA + "/cardapio");
  await produto(loja, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await abrirPedidoNoCelular(loja);
  await loja.getByLabel("Retirar na loja").check();
  // R$ 6,50 com 15%: R$ 0,98 de desconto (meio centavo para cima), total R$ 5,52.
  await expect(loja.getByTestId("resumo-desconto")).toHaveText("− R$ 0,98");
  await expect(loja.getByTestId("resumo-total")).toHaveText("R$ 5,52");
  await expect(loja.getByTestId("resumo")).toContainText("Desconto de funcionário (15%)");

  // Na gestão, a conta aparece ligada; o código já usado não aparece de novo.
  await page.reload();
  await expect(page.getByTestId("situacao-da-conta")).toContainText("Ligada");
  await expect(page.getByTestId("codigo-gerado")).toHaveCount(0);
  await expect(page.getByTestId("codigo-aberto")).toHaveCount(0);

  // Desliga na loja (o desconto some) e o mesmo código não serve de novo.
  await loja.goto(URL_LOJA + "/entrar");
  await loja.getByTestId("conta-funcionario").getByRole("button", { name: "Desligar" }).click();
  await expect(loja.getByTestId("conta-funcionario")).toContainText("Trabalha na E-MOTION?");
  await loja.getByTestId("conta-funcionario").getByLabel("Código gerado na gestão").fill(codigo);
  await loja.getByTestId("conta-funcionario").getByRole("button", { name: "Ligar o desconto" }).click();
  await expect(avisoNaTela(loja)).toContainText("Não deu para ligar o desconto de funcionário com estes dados.");
  expect(consultar("SELECT string_agg(resultado, ',' ORDER BY id) FROM loja_codigo_tentativa WHERE conta_id = (SELECT max(conta_id) FROM cliente_dados WHERE email LIKE 'tela.func.%')")).toBe("errado,ligou,usado");
});

test("convênio na loja: o pedido fica aguardando a confirmação, com a mesma resposta, sem dizer a empresa; dá para desistir", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await criarConta(page, `tela.conv.${Date.now()}@exemplo.com`);
  const bloco = page.getByTestId("conta-convenio");
  // CPF fictício que não está em nenhum convênio: a resposta é a mesma de quem está.
  await bloco.getByRole("textbox", { name: "CPF", exact: true }).fill("390.533.447-05");
  await bloco.getByRole("button", { name: "Pedir o vínculo" }).click();
  await expect(bloco.getByTestId("convenio-resposta")).toHaveText("Pedido enviado: a loja vai confirmar com a empresa. O desconto aparece quando for aprovado.");
  await page.reload();
  await expect(bloco.getByTestId("convenio-aguardando")).toBeVisible();
  // O código do pedido, para informar à empresa ou à loja (a gestão confere antes de aprovar).
  await expect(bloco.getByTestId("convenio-aguardando")).toContainText("Informe à empresa ou à loja este código");
  await expect(bloco.getByTestId("codigo-do-pedido")).toHaveText(/^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/);
  await expect(bloco.getByTestId("convenios-ligados")).toHaveCount(0);
  await semEstouroDeLargura(page);
  await bloco.getByRole("button", { name: "Desistir do pedido" }).click();
  await expect(bloco.getByTestId("convenio-aguardando")).toHaveCount(0);
  await expect(bloco.getByRole("button", { name: "Pedir o vínculo" })).toBeVisible();
});

test("aplicativo instalável: sem conexão, o cardápio guardado aparece e avisa que não dá para pedir (o resto em loja-aplicativo.spec.ts)", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(URL_LOJA + "/cardapio");
  await expect(produto(page, "Refrigerante lata")).toBeVisible();
  // O service worker guardou a página, os arquivos dela e o cardápio.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).length)).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(async () => !!(await caches.match("/api/loja/cardapio")))).toBe(true);
  const r = await page.request.get(URL_LOJA + "/manifest.webmanifest");
  expect((await r.json()).start_url).toBe("/cardapio");
  // Com o aparelho logado, a conta e a revisão do pedido passam pela rede e nunca entram no cache.
  await criarConta(page, `tela.cache.${Date.now()}@exemplo.com`);
  await page.goto(URL_LOJA + "/cardapio");
  await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await abrirPedidoNoCelular(page);
  await page.getByLabel("Retirar na loja").check();
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  const guardados = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const nome of await caches.keys()) for (const req of await (await caches.open(nome)).keys()) urls.push(`${nome} ${new URL(req.url).pathname}`);
    return urls;
  });
  expect(guardados.length).toBeGreaterThan(0);
  for (const u of guardados) {
    // E28 parte 2 (decisão 0070): também a página "Sem internet" (igual para todos, sem dado pessoal).
    expect(u, u).toMatch(/^emotion-loja-\S+ (\/cardapio|\/sem-internet|\/api\/loja\/cardapio|\/_next\/static\/.+|\/marca\/[\w.-]+)$/);
    expect(u).not.toMatch(/\/api\/loja\/(conta|revisar|pedir)/);
  }
  // A versão do cache é a desta montagem (o /sw.js carimba), uma só.
  const sw = await (await page.request.get(URL_LOJA + "/sw.js")).text();
  const versao = /const VERSAO = "(emotion-loja-[^"]+)"/.exec(sw)![1];
  expect(new Set(guardados.map((u) => u.split(" ")[0]))).toEqual(new Set([versao]));

  await context.setOffline(true);
  try {
    await page.reload();
    await expect(page.getByTestId("sem-conexao")).toHaveText("Sem internet: o cardápio pode estar desatualizado; para pedir, conecte-se.");
    await expect(produto(page, "Refrigerante lata")).toBeVisible();
    await semEstouroDeLargura(page);
  } finally {
    await context.setOffline(false);
  }
});
