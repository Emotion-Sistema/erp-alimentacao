import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { BANCO, CODIGO_DO_SIMULADOR, URL_LOJA } from "./playwright.config";
import { abrirLojaParaOTeste, consultar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * Aplicativo instalável da loja online, E28 parte 2 (decisão 0070; RC-08 "Aplicativo do cliente"). No celular (390, claro)
 * e no computador (1440, escuro):
 * - o manifesto (ícone da marca, tela cheia, abre no cardápio) e o iPhone em tela cheia;
 * - SEM INTERNET (o navegador sem rede): o cardápio guardado abre com o aviso "Sem internet: o cardápio pode estar
 *   desatualizado; para pedir, conecte-se", e o "Pagar" não sai do aparelho; as outras páginas mostram "Sem internet";
 *   a internet volta e o aviso some sozinho;
 * - REDE QUE NÃO RESPONDE (o navegador acha que tem rede): o cardápio guardado aparece marcado, com o mesmo aviso e o
 *   "Pagar" travado; a rede volta e tudo volta;
 * - o último endereço do convidado fica no aparelho por 30 dias e NÃO preenche sozinho (celular emprestado): o botão
 *   "Usar o último endereço (bairro Y)" mostra só o bairro, e a rua aparece depois do toque; sai com a conta (a geração);
 *   o da conta, no servidor;
 * - "Pedir de novo" em "Meu pedido" (convidado) e em "Seus pedidos" (conta): os mesmos itens, o preço de agora avisado, o
 *   que acabou fora do carrinho.
 */
test.describe.configure({ mode: "serial" });
test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.70" } });

const AVISO = "Sem internet: o cardápio pode estar desatualizado; para pedir, conecte-se.";
const PAGAR_SEM_INTERNET = "Sem internet: para pedir, conecte-se.";
const ENDERECO_DO_APARELHO = "emotion-loja-endereco-v1";

const ligarPagamento = (ligado: boolean) =>
  sql(`INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa,
         faixa_minutos, prazo_extra_min, pagamento_online, por)
       SELECT * FROM (
         SELECT unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa, faixa_minutos,
           prazo_extra_min, ${ligado}, por FROM loja_online_config ORDER BY id DESC LIMIT 1) atual
       UNION ALL
       SELECT (SELECT id FROM site_unidade LIMIT 1), true, true, 0, NULL, NULL, 30, 0, ${ligado}, (SELECT id FROM usuario WHERE login = 'gerente')
       WHERE NOT EXISTS (SELECT 1 FROM loja_online_config)`);

test.beforeAll(() => {
  abrirLojaParaOTeste();
  ligarPagamento(true);
});
test.afterAll(() => {
  ligarPagamento(false);
  voltarHorarioDaLoja();
});

/** O gerente e a cozinha agem pelo caminho de verdade (o domínio), fora da tela do cliente. */
const dados = (...args: string[]) =>
  execFileSync("pnpm", ["exec", "tsx", "apps/gestao/testes-tela/loja-aplicativo-dados.ts", ...args], {
    cwd: join(import.meta.dirname, "..", "..", ".."),
    env: { ...process.env, DATABASE_URL: BANCO },
    encoding: "utf8",
  });
const produto = (page: Page, nome: string) => page.locator(".lo-produto", { has: page.getByText(nome, { exact: true }) });
const celular = (page: Page) => (page.viewportSize()?.width ?? 1440) < 1000;
async function verOPedido(page: Page) {
  if (celular(page)) await page.getByTestId("barra-do-carrinho").click();
}
/** O preço do produto no delivery agora (centavos). */
const precoNoDelivery = (nome: string) => Number(consultar(`SELECT coalesce(preco_delivery_centavos, preco_centavos) FROM produto WHERE nome = '${nome}' ORDER BY id LIMIT 1`));
const precoGravado = (nome: string) => consultar(`SELECT coalesce(preco_delivery_centavos::text, 'nulo') FROM produto WHERE nome = '${nome}' ORDER BY id LIMIT 1`);

async function adicionarXBacon(page: Page) {
  await produto(page, "X-Bacon").getByRole("button", { name: "Adicionar X-Bacon" }).click();
  const janela = page.getByRole("dialog", { name: "X-Bacon" });
  await janela.getByLabel("Ao ponto").check();
  await janela.getByRole("button", { name: /^Adicionar/ }).click();
  await expect(janela).toBeHidden();
}

/** O service worker instalado e o essencial guardado (a página do cardápio, a "Sem internet" e o cardápio). */
async function esperarOGuardado(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() => page.evaluate(async () => !!(await caches.match("/api/loja/cardapio")) && !!(await caches.match("/sem-internet")) && !!(await caches.match("/cardapio"))), { timeout: 20_000 })
    .toBe(true);
  // A página passa a ser controlada pelo service worker (o primeiro carregamento ainda não era).
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

/** Paga com o Pix de simulação na página do link (o banco simulado confirma). Devolve o segredo do link. */
async function pagarNaTela(page: Page): Promise<string> {
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  await page.getByTestId("botao-pagar").click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await page.getByTestId("codigo-de-teste").fill(CODIGO_DO_SIMULADOR);
  await page.getByTestId("simular-pagamento").click();
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
  return page.url().split("/").at(-1)!;
}

async function criarConta(page: Page, email: string) {
  await page.goto(URL_LOJA + "/entrar");
  await page.getByLabel("E-mail").fill(email);
  await page.getByRole("button", { name: "Receber o código" }).click();
  const codigo = (await page.getByTestId("codigo-de-teste").locator("strong").textContent())!.trim();
  await page.getByLabel("Código").fill(codigo);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.getByRole("textbox", { name: "Nome", exact: true }).fill("Cliente do Aplicativo");
  await page.getByLabel("Telefone com DDD").fill("(32) 98888-7070");
  await page.getByRole("checkbox", { name: /Autorizo a E-MOTION/ }).check();
  await page.getByRole("button", { name: "Criar a conta" }).click();
  await expect(page.getByRole("heading", { name: "Olá, Cliente do Aplicativo" })).toBeVisible();
}

/** Conta os "Pagar" que chegam ao servidor (de qualquer aba do navegador). */
function contarPagar(context: BrowserContext) {
  const vistos: string[] = [];
  context.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/loja/pedir") vistos.push(r.method());
  });
  return vistos;
}

test("manifesto: ícones da marca (do tamanho dito), tela cheia, abre no cardápio, atalhos; no iPhone, tela cheia com o nome curto", async ({ page, request }) => {
  const m = await (await request.get(URL_LOJA + "/manifest.webmanifest")).json();
  expect(m).toMatchObject({ id: "/cardapio", start_url: "/cardapio", scope: "/", display: "standalone", short_name: "E-MOTION", lang: "pt-BR" });
  expect(m.shortcuts.map((x: { url: string }) => x.url)).toEqual(["/cardapio", "/meu-pedido"]);
  expect(m.icons.some((i: { purpose: string }) => i.purpose === "maskable")).toBe(true);
  // Cada ícone existe e tem o tamanho que o manifesto diz (largura e altura do PNG).
  for (const i of m.icons as { src: string; sizes: string; type: string }[]) {
    const r = await request.get(URL_LOJA + i.src);
    expect(r.ok(), i.src).toBe(true);
    expect(r.headers()["content-type"]).toBe(i.type);
    const b = await r.body();
    expect(`${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`, i.src).toBe(i.sizes);
  }
  await page.goto(URL_LOJA + "/cardapio");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
  await expect(page.locator('meta[name="mobile-web-app-capable"], meta[name="apple-mobile-web-app-capable"]').first()).toHaveAttribute("content", "yes");
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "E-MOTION");
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", /apple-touch-icon\.png/);
});

for (const t of [
  { nome: "celular", width: 390, height: 844, tema: "claro" },
  { nome: "computador", width: 1440, height: 900, tema: "escuro" },
] as const) {
  test(`${t.nome}, ${t.tema}: sem internet, o cardápio guardado abre com o aviso e o "Pagar" não sai do aparelho; as outras páginas mostram "Sem internet"`, async ({ page, context }) => {
    await page.emulateMedia({ colorScheme: t.tema === "escuro" ? "dark" : "light" });
    await page.setViewportSize({ width: t.width, height: t.height });
    await page.goto(URL_LOJA + "/cardapio");
    await expect(produto(page, "Refrigerante lata")).toBeVisible();
    await esperarOGuardado(page);
    await expect(page.getByTestId("sem-conexao")).toHaveCount(0);
    // Um carrinho pronto para pagar, como convidado.
    await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
    await verOPedido(page);
    await page.getByLabel("Retirar na loja").check();
    await page.getByLabel("Seu nome").fill("Vera Sem Rede");
    await page.getByLabel("Telefone com DDD").fill("(32) 99777-1212");
    await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
    const pagar = contarPagar(context);

    await context.setOffline(true);
    try {
      // A internet cai com o carrinho já revisado ("Tudo certo"): o aviso aparece sem recarregar e o toque em "Pagar"
      // (no botão travado: a pessoa consegue tocar) não sai do aparelho.
      await expect(page.getByTestId("sem-conexao")).toHaveText(AVISO);
      await expect(page.getByTestId("botao-pagar")).toHaveAttribute("aria-disabled", "true");
      await page.getByTestId("botao-pagar").click({ force: true });
      await expect(page.getByTestId("aviso-pagar")).toHaveText(PAGAR_SEM_INTERNET);
      await expect(page).toHaveURL(/\/cardapio$/);
      expect(pagar).toEqual([]);
      // Abrir de novo sem internet: o cardápio guardado.
      await page.reload();
      await expect(page.getByTestId("sem-conexao")).toHaveText(AVISO);
      await expect(produto(page, "Refrigerante lata")).toBeVisible();
      await verOPedido(page);
      await expect(page.getByTestId("linha-do-carrinho")).toHaveCount(1);
      await expect(page.getByTestId("botao-pagar")).toHaveAttribute("aria-disabled", "true");
      // A pessoa consegue tocar no botão travado (aria-disabled): o toque não sai do aparelho.
      await page.getByTestId("botao-pagar").click({ force: true });
      await expect(page.getByTestId("aviso-pagar")).toHaveText(PAGAR_SEM_INTERNET);
      expect(pagar).toEqual([]);
      // O logo da marca também foi guardado (a casca não aparece quebrada sem internet).
      expect(await page.locator("header img").first().evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
      await semEstouroDeLargura(page);
      // As outras páginas (com dado pessoal: nunca guardadas) mostram "Sem internet", com o caminho para o cardápio.
      for (const caminho of ["/meu-pedido", "/entrar", "/pedido/" + "a".repeat(43)]) {
        await page.goto(URL_LOJA + caminho);
        await expect(page.getByRole("heading", { level: 1, name: "Sem internet" })).toBeVisible();
        await expect(page.getByTestId("sem-conexao")).toHaveText(AVISO);
      }
      await semEstouroDeLargura(page);
      await page.getByRole("link", { name: "Ver o cardápio guardado" }).click();
      await expect(produto(page, "Refrigerante lata")).toBeVisible();
      await expect(page.getByTestId("sem-conexao")).toHaveText(AVISO);
    } finally {
      await context.setOffline(false);
    }
    // A internet voltou: o aviso some sem recarregar (na hora, ou na nova tentativa de 5 s se a primeira leitura ainda
    // falhar enquanto a rede volta), o cardápio vem da rede e o "Pagar" funciona de novo.
    await expect(page.getByTestId("sem-conexao")).toHaveCount(0, { timeout: 12_000 });
    await verOPedido(page);
    await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
    await expect(page.getByTestId("botao-pagar")).toHaveAttribute("aria-disabled", "false");
    await expect(page.getByTestId("aviso-pagar")).not.toHaveText(PAGAR_SEM_INTERNET);
    // Nada da conta, do link ou de "Meu pedido" entrou no cache.
    const guardados = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const nome of await caches.keys()) for (const req of await (await caches.open(nome)).keys()) urls.push(new URL(req.url).pathname);
      return urls;
    });
    for (const u of guardados) expect(u).toMatch(/^(\/cardapio|\/sem-internet|\/api\/loja\/cardapio|\/_next\/static\/.+|\/marca\/[\w.-]+)$/);
  });
}

test("celular: a rede não responde (o navegador acha que tem rede): o cardápio guardado aparece marcado, o aviso e o 'Pagar' travado; a rede volta e tudo volta", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(URL_LOJA + "/cardapio");
  await esperarOGuardado(page);
  await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await verOPedido(page);
  await page.getByLabel("Retirar na loja").check();
  await page.getByLabel("Seu nome").fill("Rui Rede Ruim");
  await page.getByLabel("Telefone com DDD").fill("(32) 99777-3434");
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  const pagar = contarPagar(context);
  // O cardápio não chega da rede (a conexão cai no meio), mas o navegador continua "com rede".
  await context.route("**/api/loja/cardapio", (r) => r.abort("connectionreset"));
  try {
    await page.reload();
    expect(await page.evaluate(() => navigator.onLine)).toBe(true);
    await expect(page.getByTestId("sem-conexao")).toHaveText(AVISO);
    await verOPedido(page);
    // A revisão do carrinho (que vai à rede) deu certo: mesmo assim, com o cardápio guardado, o "Pagar" não sai daqui.
    await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
    await expect(page.getByTestId("botao-pagar")).toHaveAttribute("aria-disabled", "true");
    // A pessoa consegue tocar no botão travado (aria-disabled): o toque não sai do aparelho.
    await page.getByTestId("botao-pagar").click({ force: true });
    await expect(page.getByTestId("aviso-pagar")).toHaveText(PAGAR_SEM_INTERNET);
    await page.waitForTimeout(1_000);
    await expect(page).toHaveURL(/\/cardapio$/);
    expect(pagar).toEqual([]);
  } finally {
    await context.unroute("**/api/loja/cardapio");
  }
  // A rede volta: a próxima leitura do cardápio (a loja tenta de 5 em 5 s) tira o aviso e o "Pagar" volta.
  await expect(page.getByTestId("sem-conexao")).toHaveCount(0, { timeout: 12_000 });
  await expect(page.getByTestId("botao-pagar")).toHaveAttribute("aria-disabled", "false");

  // Rede LENTA (abertura rápida, H4 da decisão 0070): o cardápio demora 8 s; o guardado aparece antes (a loja não espera),
  // marcado; quando a rede responde de verdade, a próxima leitura tira o aviso.
  await context.route("**/api/loja/cardapio", async (r) => {
    await new Promise((ok) => setTimeout(ok, 8_000));
    await r.continue().catch(() => undefined);
  });
  try {
    const inicio = Date.now();
    await page.reload();
    await expect(produto(page, "Refrigerante lata")).toBeVisible({ timeout: 7_000 });
    await expect(page.getByTestId("sem-conexao")).toHaveText(AVISO);
    expect(Date.now() - inicio).toBeLessThan(7_500);
  } finally {
    await context.unroute("**/api/loja/cardapio");
  }
  await expect(page.getByTestId("sem-conexao")).toHaveCount(0, { timeout: 15_000 });
});

/** O bairro de exemplo da semente (o botão só aparece para um bairro que a loja ainda atende). */
const centro = () => Number(consultar(`SELECT bairro_id FROM loja_online_bairro_versao WHERE nome = 'Centro (exemplo)' ORDER BY id DESC LIMIT 1`));
/** O endereço do convidado gravado no aparelho com `dias` de idade (na geração atual, salvo outra), no bairro de exemplo. */
const enderecoComIdade = (page: Page, rua: string, dias: number, geracao?: string) =>
  page.evaluate(
    ([k, rua, dias, g, bairroId]) => {
      const em = new Date(Date.now() - (dias as number) * 24 * 3600_000).toISOString();
      localStorage.setItem(k as string, JSON.stringify({ bairroId, rua, numero: "1", complemento: "", referencia: "", cep: "", em, g: g ?? localStorage.getItem("emotion-loja-geracao-v1") ?? "0" }));
    },
    [ENDERECO_DO_APARELHO, rua, dias, geracao, centro()] as const,
  );
const usarUltimo = (page: Page) => page.getByTestId("usar-ultimo-endereco");

test("celular: o último endereço do convidado fica no aparelho, NÃO preenche sozinho (o botão mostra só o bairro), vale 30 dias e sai com a conta; o da conta fica no servidor", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(URL_LOJA + "/cardapio");
  await adicionarXBacon(page);
  await verOPedido(page);
  await page.getByLabel("Bairro").selectOption({ label: "Centro (exemplo) (R$ 5,00)" });
  await page.getByLabel("Rua", { exact: true }).fill("Rua do Convidado Lembrado");
  await page.getByLabel("Número (ou S/N)").fill("808");
  await page.getByLabel("Complemento (opcional)").fill("Fundos");
  await page.getByLabel("Seu nome").fill("Lia Convidada");
  await page.getByLabel("Telefone com DDD").fill("(32) 99777-5656");
  await pagarNaTela(page);
  // A página do link apagou o carrinho (pedido confirmado); o endereço ficou guardado à parte.
  const guardado = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), ENDERECO_DO_APARELHO);
  expect(guardado).toMatchObject({ rua: "Rua do Convidado Lembrado", numero: "808", complemento: "Fundos", g: "0" });
  expect(JSON.stringify(guardado)).not.toContain("Lia");

  // Celular emprestado: a pessoa B, também sem conta, abre o cardápio depois de A. Nada vem preenchido: só o botão, com o
  // bairro; a rua e o número de A não aparecem em lugar nenhum da tela antes do toque.
  await page.goto(URL_LOJA + "/cardapio");
  await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await verOPedido(page);
  await expect(usarUltimo(page)).toHaveText("Usar o último endereço (bairro Centro (exemplo))");
  await expect(page.getByLabel("Rua", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Número (ou S/N)")).toHaveValue("");
  await expect(page.getByLabel("Complemento (opcional)")).toHaveValue("");
  await expect(page.getByLabel("Bairro")).toHaveValue("");
  await expect(page.getByLabel("Seu nome")).toHaveValue("");
  expect(await page.locator("body").innerText()).not.toContain("Convidado Lembrado");
  expect(await page.locator("body").innerText()).not.toContain("Fundos");
  await semEstouroDeLargura(page);
  // A pessoa toca: agora sim a rua aparece (e o botão sai).
  await usarUltimo(page).click();
  await expect(page.getByLabel("Rua", { exact: true })).toHaveValue("Rua do Convidado Lembrado");
  await expect(page.getByLabel("Número (ou S/N)")).toHaveValue("808");
  await expect(page.getByLabel("Complemento (opcional)")).toHaveValue("Fundos");
  await expect(page.getByLabel("Bairro")).toHaveValue(/\d+/);
  await expect(page.getByLabel("Seu nome")).toHaveValue("");
  await expect(usarUltimo(page)).toHaveCount(0);
  // "Apagar o carrinho e o endereço deste aparelho" leva o endereço guardado junto (e o botão).
  await page.getByRole("button", { name: "Apagar o carrinho e o endereço deste aparelho" }).click();
  expect(await page.evaluate((k) => localStorage.getItem(k), ENDERECO_DO_APARELHO)).toBeNull();
  await expect(usarUltimo(page)).toHaveCount(0);
  await page.reload();
  await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await verOPedido(page);
  await expect(page.getByLabel("Bairro")).toBeVisible();
  await expect(usarUltimo(page)).toHaveCount(0);

  // 30 dias: com 29 dias o botão aparece; com 31, o endereço venceu (nem botão).
  await enderecoComIdade(page, "Rua Com Vinte E Nove Dias", 29);
  await page.reload();
  await verOPedido(page);
  await expect(usarUltimo(page)).toBeVisible();
  await enderecoComIdade(page, "Rua Com Trinta E Um Dias", 31);
  await page.reload();
  await verOPedido(page);
  await expect(page.getByLabel("Bairro")).toBeVisible();
  await expect(usarUltimo(page)).toHaveCount(0);
  await expect(page.getByLabel("Rua", { exact: true })).toHaveValue("");

  // Endereço de uma geração antiga (gravado junto com a saída de uma conta em outra aba): nem botão.
  await enderecoComIdade(page, "Rua de Antes da Saida", 0, "99");
  await page.reload();
  await verOPedido(page);
  await expect(page.getByLabel("Bairro")).toBeVisible();
  await expect(usarUltimo(page)).toHaveCount(0);
  await expect(page.getByLabel("Rua", { exact: true })).toHaveValue("");

  // De novo um endereço do convidado; uma conta entra neste aparelho e sai: o endereço sai junto (a geração sobe).
  await enderecoComIdade(page, "Rua Que Sai Com A Conta", 0);
  await criarConta(page, `tela.endereco.${Date.now()}@exemplo.com`);
  // Logada, a conta não vê o botão do convidado; paga uma entrega: o endereço fica na CONTA (servidor), não no aparelho.
  await page.goto(URL_LOJA + "/cardapio");
  await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await verOPedido(page);
  await expect(page.getByTestId("quem-pede")).toContainText("pela sua conta");
  await expect(usarUltimo(page)).toHaveCount(0);
  await page.getByLabel("Bairro").selectOption({ label: "Centro (exemplo) (R$ 5,00)" });
  await page.getByLabel("Rua", { exact: true }).fill("Rua Da Conta No Servidor");
  await page.getByLabel("Número (ou S/N)").fill("909");
  await pagarNaTela(page);
  expect(await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null")?.rua, ENDERECO_DO_APARELHO)).toBe("Rua Que Sai Com A Conta");
  await page.goto(URL_LOJA + "/cardapio");
  await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await verOPedido(page);
  // A conta (logada, no aparelho dela) continua com o endereço preenchido pelo servidor.
  await expect(page.getByLabel("Rua", { exact: true })).toHaveValue("Rua Da Conta No Servidor");
  await page.goto(URL_LOJA + "/entrar");
  await page.getByRole("button", { name: "Sair deste aparelho" }).click();
  await expect(page.getByRole("heading", { name: "Entrar ou criar conta" })).toBeVisible();
  expect(await page.evaluate((k) => localStorage.getItem(k), ENDERECO_DO_APARELHO)).toBeNull();
  await page.goto(URL_LOJA + "/cardapio");
  await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await verOPedido(page);
  await expect(page.getByLabel("Rua", { exact: true })).toHaveValue("");
  await expect(usarUltimo(page)).toHaveCount(0);
});

test("celular, claro: 'Pedir de novo' em Meu pedido (convidado): os mesmos itens, o preço de agora avisado, o que acabou fica de fora", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(URL_LOJA + "/cardapio");
  await adicionarXBacon(page);
  await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await verOPedido(page);
  await page.getByLabel("Retirar na loja").check();
  await page.getByLabel("Seu nome").fill("Nina Pede De Novo");
  await page.getByLabel("Telefone com DDD").fill("(32) 99777-7878");
  await pagarNaTela(page);

  const antes = precoNoDelivery("X-Bacon");
  const gravado = precoGravado("X-Bacon");
  const agora = antes + 250;
  dados("preco", "X-Bacon", String(agora));
  dados("acabou", "Refrigerante lata");
  try {
    await page.goto(URL_LOJA + "/meu-pedido");
    await page.getByTestId("pedidos-deste-aparelho").getByTestId("pedir-de-novo-deste").first().click();
    await expect(page).toHaveURL(/\/cardapio$/);
    // O carrinho tem só o X-Bacon (com a mesma escolha), com o preço de AGORA.
    await expect(page.getByTestId("linha-do-carrinho")).toHaveCount(1);
    await expect(page.getByTestId("linha-do-carrinho")).toContainText("X-Bacon");
    await expect(page.getByTestId("linha-do-carrinho")).toContainText("Ao ponto");
    await expect(page.getByTestId("linha-do-carrinho").locator(".lo-linha__preco")).toHaveText(textoDosCentavos(agora));
    await expect(page.getByTestId("pedir-de-novo-mudou")).toHaveText(`X-Bacon: O preço mudou: era ${textoDosCentavos(antes)}, agora é ${textoDosCentavos(agora)}.`);
    await expect(page.getByTestId("pedir-de-novo-fora")).toContainText("2x Refrigerante lata");
    await expect(page.getByTestId("resumo-produtos")).toHaveText(textoDosCentavos(agora));
    await expect(page.getByLabel("Retirar na loja")).toBeChecked();
    await semEstouroDeLargura(page);
    // O "Pedir de novo" vale uma vez: recarregar não monta de novo nem mostra o aviso antigo.
    await page.goto(URL_LOJA + "/cardapio?pedirDeNovo=pedido");
    await expect(page.getByText("Não deu para pedir de novo aqui.")).toBeVisible();
    await expect(page).toHaveURL(/\/cardapio$/);
    // Um "Pedir de novo" de outra geração (de antes da saída de uma conta) não monta nada.
    await page.evaluate(() =>
      sessionStorage.setItem(
        "emotion-loja-pedir-de-novo-v1",
        JSON.stringify({ g: "77", em: Date.now(), p: { receber: "retirada", itens: [{ situacao: "igual", produtoId: 1, nome: "Item Antigo", quantidade: 9, detalhe: [], unitarioCentavos: 1, aviso: null }] } }),
      ),
    );
    await page.goto(URL_LOJA + "/cardapio?pedirDeNovo=pedido");
    await expect(page.getByText("Não deu para pedir de novo aqui.")).toBeVisible();
    await verOPedido(page);
    await expect(page.getByTestId("linha-do-carrinho")).not.toContainText("Item Antigo");
  } finally {
    dados("preco", "X-Bacon", gravado);
    dados("voltou", "Refrigerante lata");
  }
});

test("computador, escuro: 'Pedir de novo' em Seus pedidos (conta) monta o carrinho; sem internet, avisa e não sai da página", async ({ page, context }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await criarConta(page, `tela.de.novo.${Date.now()}@exemplo.com`);
  await page.goto(URL_LOJA + "/cardapio");
  await adicionarXBacon(page);
  await page.getByLabel("Retirar na loja").check();
  await pagarNaTela(page);
  // Esvazia o carrinho para conferir que o "Pedir de novo" o monta.
  await page.goto(URL_LOJA + "/cardapio");
  await page.getByRole("button", { name: "Apagar o carrinho e o endereço deste aparelho" }).click();
  await expect(page.getByTestId("carrinho-vazio")).toBeVisible();

  await page.goto(URL_LOJA + "/entrar");
  const lista = page.getByTestId("pedidos-da-conta");
  await expect(lista.locator("li")).toHaveCount(1);
  // Sem internet: avisa e fica na página.
  await context.setOffline(true);
  try {
    await lista.getByTestId("pedir-de-novo-da-conta").click();
    await expect(page.getByText("Sem internet: para pedir de novo, conecte-se.")).toBeVisible();
    await expect(page).toHaveURL(/\/entrar$/);
  } finally {
    await context.setOffline(false);
  }
  await lista.getByTestId("pedir-de-novo-da-conta").click();
  await expect(page).toHaveURL(/\/cardapio$/);
  await expect(page.getByTestId("linha-do-carrinho")).toHaveCount(1);
  await expect(page.getByTestId("linha-do-carrinho")).toContainText("X-Bacon");
  await expect(page.getByTestId("pedir-de-novo-avisos")).toContainText("Pedido anterior no carrinho.");
  await expect(page.getByTestId("pedir-de-novo-mudou")).toHaveCount(0);
  await expect(page.getByTestId("pedir-de-novo-fora")).toHaveCount(0);
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  await semEstouroDeLargura(page);
  // Também em "Meu pedido" (a lista da conta).
  await page.goto(URL_LOJA + "/meu-pedido");
  await expect(page.getByTestId("pedidos-da-conta").getByTestId("pedir-de-novo-da-conta")).toHaveCount(1);
  await semEstouroDeLargura(page);
});
