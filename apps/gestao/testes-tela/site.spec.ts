import { expect, test, type Page } from "@playwright/test";
import { URL_SITE } from "./playwright.config";
import { entrar, semEstouroDeLargura, sql } from "./ajudas";

// Site emotionjf.com.br, E25 partes 1 e 2 (decisão 0040): casca, páginas institucionais, busca,
// acessibilidade e o cardápio ligado ao sistema (vitrine só de leitura, preço por página).

const PAGINAS = [
  { caminho: "/", titulo: "E-MOTION: café, almoço e hambúrguer na brasa em Juiz de Fora" },
  { caminho: "/quem-somos", titulo: "Quem somos | E-MOTION" },
  { caminho: "/visite", titulo: "Visite: endereço e horários | E-MOTION" },
  { caminho: "/perguntas", titulo: "Perguntas frequentes | E-MOTION" },
  { caminho: "/privacidade", titulo: "Política de privacidade | E-MOTION" },
  { caminho: "/cardapio", titulo: "Cardápio | E-MOTION" },
  { caminho: "/para-empresas", titulo: "Para empresas | E-MOTION" },
];

const TAMANHOS = [
  { nome: "celular", width: 360, height: 780 },
  { nome: "computador", width: 1440, height: 900 },
];

// Conteúdo que não pode estar no ar (decisão 0040): avaliação, iFood, pedido e pagamento online,
// consulta de CEP ("seu CEP"; o CEP da casa, confirmado em 06/12/2026, pode aparecer), pessoa fictícia,
// e o que é interno (custo, saldo, estoque: E25.2). Sem diferenciar maiúsculas, e só a palavra inteira.
const PROIBIDO = [
  "★",
  "avaliações",
  "ifood",
  "fazer pedido",
  "pessoa fictícia",
  "seu cep",
  "sacola",
  "adicionar",
  "leve junto",
  "custo",
  "saldo",
  "estoque",
  "porções disponíveis",
  "pedir de novo",
  "pedindo direto",
  "pague online",
  "pix pelo site",
];
const regraProibida = (termo: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${termo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu");

/** Texto que a pessoa e o Google veem: corpo, metadados (título, descrição, prévia) e JSON-LD. */
async function textoPublico(page: Page): Promise<string> {
  const corpo = await page.locator("body").innerText();
  const meta = await page.locator("head title, head meta[content]").evaluateAll((els) =>
    els.map((e) => e.getAttribute("content") ?? e.textContent ?? "").join("\n"),
  );
  const alts = await page.locator("img[alt]").evaluateAll((els) => els.map((e) => e.getAttribute("alt")).join("\n"));
  const jsonLd = (await page.locator('script[type="application/ld+json"]').allTextContents()).join("\n");
  return [corpo, meta, alts, jsonLd].join("\n");
}

async function semConteudoProibidoNemScriptDeFora(page: Page) {
  const texto = await textoPublico(page);
  for (const p of PROIBIDO) expect(texto, `a página ${page.url()} contém "${p}"`).not.toMatch(regraProibida(p));
  const scripts = await page.locator("script[src]").evaluateAll((els) => els.map((e) => (e as HTMLScriptElement).src));
  for (const s of scripts) expect(new URL(s).origin, `script de outro domínio: ${s}`).toBe(new URL(URL_SITE).origin);
}

test("a lista de proibidos pega palavra inteira, sem diferenciar maiúsculas", () => {
  expect("Digite seu CEP aqui").toMatch(regraProibida("seu cep"));
  expect("Pedidos no IFOOD").toMatch(regraProibida("ifood"));
  expect("receptivo, cepa, excepcional, CEP 36046-000").not.toMatch(regraProibida("seu cep"));
  expect("Custo do prato").toMatch(regraProibida("custo"));
  expect("Pague Online já").toMatch(regraProibida("pague online"));
});

for (const t of TAMANHOS) {
  test(`site no ${t.nome}: cada página com título certo, sem rolagem lateral e sem conteúdo proibido`, async ({ page }) => {
    await page.setViewportSize({ width: t.width, height: t.height });
    for (const p of PAGINAS) {
      const r = await page.goto(URL_SITE + p.caminho);
      expect(r?.status()).toBe(200);
      await expect(page).toHaveTitle(p.titulo);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByRole("contentinfo")).toBeVisible();
      await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /.{40,}/);
      await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", /^https:\/\/emotionjf\.com\.br\/compartilhar\/.+\.jpg$/);
      // Toda foto tem tamanho e texto alternativo declarados.
      const semTamanho = await page.locator("main img:not([width]), main img:not([height]), main img:not([alt])").count();
      expect(semTamanho).toBe(0);
      await semEstouroDeLargura(page);
      await semConteudoProibidoNemScriptDeFora(page);
    }
    // O 404 da marca também.
    await page.goto(URL_SITE + "/pagina-que-nao-existe");
    await semEstouroDeLargura(page);
    await semConteudoProibidoNemScriptDeFora(page);
  });
}

test("títulos e descrições são diferentes em cada página", async ({ page }) => {
  const titulos = new Set<string>();
  const descricoes = new Set<string>();
  for (const p of PAGINAS) {
    await page.goto(URL_SITE + p.caminho);
    titulos.add(await page.title());
    descricoes.add((await page.locator('meta[name="description"]').getAttribute("content")) ?? "");
  }
  expect(titulos.size).toBe(PAGINAS.length);
  expect(descricoes.size).toBe(PAGINAS.length);
});

test("menu do topo e botão Menu do celular", async ({ page }) => {
  await page.goto(URL_SITE + "/");
  const menu = page.getByRole("navigation", { name: "Menu", exact: true });
  expect(await menu.getByRole("link").allTextContents()).toEqual(["Cardápio", "Para empresas", "Quem somos", "Visite", "Perguntas"]);
  await expect(page.getByRole("link", { name: "Ver cardápio" }).first()).toBeVisible();

  await page.setViewportSize({ width: 360, height: 780 });
  await page.reload();
  await expect(menu).toBeHidden();
  const botao = page.getByRole("button", { name: "Menu" });
  await expect(botao).toHaveAttribute("aria-expanded", "false");

  // Pelo teclado: Tab até o botão, Enter abre, Esc fecha e o foco volta ao botão.
  for (let i = 0; i < 10 && !(await botao.evaluate((b) => b === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(botao).toBeFocused();
  await page.keyboard.press("Enter");
  const gaveta = page.getByRole("navigation", { name: "Páginas" });
  await expect(gaveta).toBeVisible();
  const botaoAberto = page.locator("button.site-menu-botao");
  await expect(botaoAberto).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(gaveta).toBeHidden();
  await expect(botaoAberto).toHaveAttribute("aria-expanded", "false");
  await expect(botaoAberto).toBeFocused();

  // Pelo toque: abre e leva à página.
  await botaoAberto.click();
  await expect(gaveta).toBeVisible();
  await gaveta.getByRole("link", { name: "Visite" }).click();
  await expect(page).toHaveURL(/\/visite$/);
});

test("o 404 é da marca, com links para o Início e o Cardápio", async ({ page }) => {
  const r = await page.goto(URL_SITE + "/pagina-que-nao-existe");
  expect(r?.status()).toBe(404);
  await expect(page).toHaveTitle("Página não encontrada | E-MOTION");
  await expect(page.getByRole("heading", { level: 1, name: "Não achamos esta página" })).toBeVisible();
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: "Ir para o início" })).toHaveAttribute("href", "/");
  await expect(main.getByRole("link", { name: "Ver cardápio" })).toHaveAttribute("href", "/cardapio");
  await expect(page.getByRole("contentinfo")).toBeVisible();
});

test("mapa do site e robots respondem no endereço oficial", async ({ request }) => {
  const mapa = await request.get(`${URL_SITE}/sitemap.xml`);
  expect(mapa.ok()).toBe(true);
  const xml = await mapa.text();
  for (const c of ["", "/cardapio", "/para-empresas", "/quem-somos", "/visite", "/perguntas", "/privacidade"])
    expect(xml).toContain(`<loc>https://emotionjf.com.br${c}</loc>`);
  // Cardápio (E25.2): cada categoria e cada produto, pelo endereço com nome (nunca id).
  expect(xml).toContain("<loc>https://emotionjf.com.br/cardapio/hamburgueres</loc>");
  expect(xml).toContain("<loc>https://emotionjf.com.br/cardapio/hamburgueres/x-bacon</loc>");
  expect(xml).not.toContain("<loc>https://www.");
  expect(xml).not.toContain("<loc>http:");
  expect(xml).not.toContain("/contato");

  const robots = await request.get(`${URL_SITE}/robots.txt`);
  expect(robots.ok()).toBe(true);
  expect(await robots.text()).toContain("Sitemap: https://emotionjf.com.br/sitemap.xml");
});

test("dados para o Google (JSON-LD) válidos, com nome, endereço e horários", async ({ page }) => {
  for (const c of ["/", "/visite"]) {
    await page.goto(URL_SITE + c);
    const blocos = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(blocos.length).toBeGreaterThan(0);
    const dados = JSON.parse(blocos[0]!);
    expect(dados["@type"]).toEqual(expect.arrayContaining(["Restaurant", "CafeOrCoffeeShop"]));
    expect(dados.name).toBe("E-MOTION");
    expect(dados.address.addressLocality).toBe("Juiz de Fora");
    expect(dados.openingHoursSpecification.length).toBeGreaterThan(0);
    expect(JSON.stringify(dados)).not.toMatch(/aggregateRating|review/i);
  }
});

test("Letra grande e Alto contraste mudam a classe do html e continuam ao recarregar", async ({ page, context }) => {
  // No celular, onde a letra grande mais aperta a tela.
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(URL_SITE + "/");
  const html = page.locator("html");
  await expect(html).not.toHaveClass(/letra-grande/);
  const tamanhoAntes = await page.evaluate(() => getComputedStyle(document.documentElement).fontSize);

  await page.getByRole("button", { name: "Letra grande" }).click();
  await expect(html).toHaveClass(/letra-grande/);
  await expect(page.getByRole("button", { name: "Letra grande" })).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).not.toBe(tamanhoAntes);

  await page.getByRole("button", { name: "Alto contraste" }).click();
  await expect(html).toHaveClass(/alto-contraste/);

  await page.reload();
  await expect(html).toHaveClass(/letra-grande/);
  await expect(html).toHaveClass(/alto-contraste/);
  await expect(page.getByRole("button", { name: "Letra grande" })).toHaveAttribute("aria-pressed", "true");
  await semEstouroDeLargura(page);

  // Nada de cookie: a escolha fica só no localStorage.
  expect(await context.cookies(URL_SITE)).toEqual([]);

  await page.getByRole("button", { name: "Letra grande" }).click();
  await page.reload();
  await expect(html).not.toHaveClass(/letra-grande/);
  await expect(html).toHaveClass(/alto-contraste/);
});

test("/contato redireciona para /visite (permanente)", async ({ page, request }) => {
  const r = await request.get(`${URL_SITE}/contato`, { maxRedirects: 0 });
  expect([301, 308]).toContain(r.status());
  expect(r.headers()["location"]).toMatch(/\/visite$/);
  await page.goto(URL_SITE + "/contato");
  await expect(page).toHaveURL(/\/visite$/);
});

test("Visite: mapa só por link (nada de iframe) e WhatsApp por wa.me", async ({ page }) => {
  await page.goto(URL_SITE + "/visite");
  await expect(page.locator("iframe")).toHaveCount(0);
  const mapa = page.getByRole("link", { name: "Ver no mapa" });
  await expect(mapa).toHaveAttribute("href", /^https:\/\/www\.google\.com\/maps\//);
  await expect(mapa).toHaveAttribute("target", "_blank");
  await expect(page.getByRole("main").getByRole("link", { name: "Chamar no WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/\d+$/);
  await expect(page.getByRole("link", { name: "Fazer um evento aqui" })).toHaveAttribute("href", "/para-empresas");
});

test("Perguntas abrem e fecham, sem falar de pedido ou pagamento pelo site", async ({ page }) => {
  await page.goto(URL_SITE + "/perguntas");
  const perguntas = page.locator(".site-faq details");
  expect(await perguntas.count()).toBeGreaterThan(5);
  const texto = (await page.locator(".site-faq").innerText()).toLowerCase();
  for (const p of ["pelo site", "cep", "criar conta", "acompanhe"]) expect(texto).not.toContain(p);
  const segunda = perguntas.nth(1);
  await expect(segunda).not.toHaveAttribute("open", "");
  await segunda.locator("summary").click();
  await expect(segunda).toHaveAttribute("open", "");
});

test("Início: Conheça a casa desce até a história", async ({ page }) => {
  await page.goto(URL_SITE + "/");
  await page.getByRole("link", { name: "Conheça a casa" }).click();
  await expect(page).toHaveURL(/#historia$/);
  await expect(page.getByRole("heading", { name: "Café, almoço e brasa no mesmo balcão" })).toBeInViewport();
});

test("cabeçalhos de segurança, sem X-Powered-By, e a página funciona com a política de conteúdo", async ({ page, request }) => {
  const r = await request.get(`${URL_SITE}/`);
  const h = r.headers();
  expect(h["x-powered-by"]).toBeUndefined();
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["referrer-policy"]).toBe("same-origin");
  expect(h["permissions-policy"]).toContain("camera=()");
  expect(h["content-security-policy"]).toContain("default-src 'self'");
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");

  // Nada bloqueado pela política: sem erro de CSP no console e o botão do celular (React) funciona.
  const erros: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") erros.push(m.text());
  });
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(URL_SITE + "/");
  await page.getByRole("button", { name: "Menu" }).click();
  await expect(page.getByRole("navigation", { name: "Páginas" })).toBeVisible();
  expect(erros.filter((e) => /Content Security Policy|Refused/i.test(e))).toEqual([]);
});

// ---------------------------------------------------------------- cardápio (E25.2)

/** Loja aberta o dia todo e o almoço do dia aberto (true) ou fechado (false) em todos os dias. */
function horarioDoTeste(almocoAberto: boolean) {
  sql("UPDATE horario_unidade SET aberta = true, abre = '00:00', ultimo_pedido = '24:00', fecha = '24:00'");
  sql(`INSERT INTO horario_venda (unidade_id, canal, categoria_id, dia, modo, inicio, fim)
    SELECT u.id, 'loja', c.id, d, ${almocoAberto ? "'aberto', '00:00', '23:59'" : "'fechado', NULL, NULL"}
    FROM unidade u CROSS JOIN categoria c CROSS JOIN generate_series(1, 7) d WHERE c.nome = 'Almoço'
    ON CONFLICT (unidade_id, canal, categoria_id, dia) DO UPDATE SET modo = excluded.modo, inicio = excluded.inicio, fim = excluded.fim`);
}

test.describe("cardápio do site", () => {
  test.beforeAll(() => horarioDoTeste(false));
  test.afterAll(() => sql("UPDATE horario_venda SET modo = 'segue', inicio = NULL, fim = NULL WHERE categoria_id IS NOT NULL"));

  for (const t of TAMANHOS) {
    test(`no ${t.nome}: entrada do turno, categoria, produto e busca`, async ({ page }) => {
      await page.setViewportSize({ width: t.width, height: t.height });
      await page.goto(URL_SITE + "/cardapio");
      await expect(page.getByTestId("situacao-da-casa")).toContainText("Aberto agora");
      await expect(page.getByTestId("faixa-do-turno")).toBeVisible();
      const mais = page.getByTestId("mais-pedidos").getByTestId("cartao-do-produto");
      expect(await mais.count()).toBeGreaterThan(0);
      expect(await mais.count()).toBeLessThanOrEqual(3);
      await expect(page.getByTestId("portas-do-turno").locator("a")).not.toHaveCount(0);
      await semEstouroDeLargura(page);
      await semConteudoProibidoNemScriptDeFora(page);

      // Categoria: abas sempre à mostra, sem rolagem lateral.
      await page.goto(URL_SITE + "/cardapio/hamburgueres");
      await expect(page.getByRole("heading", { level: 1, name: "Hambúrgueres" })).toBeVisible();
      const abas = page.getByRole("navigation", { name: "Categorias do cardápio" });
      await expect(abas.getByRole("link", { name: "Hambúrgueres" })).toHaveAttribute("aria-current", "page");
      for (const aba of await abas.getByRole("link").all()) await expect(aba).toBeInViewport();
      await semEstouroDeLargura(page);
      await semConteudoProibidoNemScriptDeFora(page);

      // Produto: nome, alergênicos, sem botão de pedir nem preço (chaves desligadas).
      await page.getByTestId("lista-da-categoria").getByRole("link", { name: /X-Bacon/ }).click();
      await expect(page).toHaveURL(/\/cardapio\/hamburgueres\/x-bacon$/);
      await expect(page.getByRole("heading", { level: 1, name: "X-Bacon" })).toBeVisible();
      await expect(page.getByTestId("alergenicos")).toBeVisible();
      await expect(page.locator(".site-preco")).toHaveCount(0);
      await expect(page.getByRole("button", { name: /adicionar|pedir/i })).toHaveCount(0);
      await semEstouroDeLargura(page);
      await semConteudoProibidoNemScriptDeFora(page);

      // Busca e filtro.
      await page.goto(URL_SITE + "/cardapio");
      await page.getByRole("searchbox", { name: "Buscar no cardápio" }).fill("bacon");
      await page.getByRole("button", { name: "Buscar" }).click();
      await expect(page.getByTestId("resultado-da-busca").getByTestId("produto")).toHaveCount(1);
      await expect(page.getByTestId("resultado-da-busca")).toContainText("X-Bacon");
      await page.getByText("Sem glúten", { exact: true }).click();
      await expect(page.getByText("Nada encontrado. Tente outra palavra ou tire um filtro.")).toBeVisible();
      await semEstouroDeLargura(page);
    });
  }

  test("almoço do dia só no turno do almoço", async ({ page }) => {
    horarioDoTeste(false);
    await page.goto(URL_SITE + "/cardapio");
    await expect(page.getByTestId("faixa-do-turno")).not.toHaveAttribute("data-turno", "almoco");
    await expect(page.locator('main a[href="/cardapio/almoco"]')).toHaveCount(0);
    await page.goto(URL_SITE + "/cardapio/almoco");
    await expect(page.getByTestId("almoco-fora-do-turno")).toContainText("O almoço do dia volta");
    await expect(page.getByTestId("lista-da-categoria")).toHaveCount(0);

    horarioDoTeste(true);
    await page.goto(URL_SITE + "/cardapio");
    await expect(page.getByTestId("faixa-do-turno")).toHaveAttribute("data-turno", "almoco");
    await expect(page.locator('main a[href="/cardapio/almoco"]').first()).toBeVisible();
    await page.goto(URL_SITE + "/cardapio/almoco");
    await expect(page.getByTestId("lista-da-categoria").getByTestId("produto")).not.toHaveCount(0);
    horarioDoTeste(false);
  });

  test("Início: aberto agora, Agora na casa e os cartões do dia levam às categorias", async ({ page }) => {
    await page.goto(URL_SITE + "/");
    await expect(page.getByTestId("situacao-da-casa")).toContainText("Aberto agora");
    await expect(page.getByTestId("agora-na-casa").getByTestId("cartao-do-produto")).not.toHaveCount(0);
    await expect(page.locator(".site-dia__cartao").first()).toHaveAttribute("href", "/cardapio/cafeteria");
    await expect(page.locator(".site-dia__cartao").last()).toHaveAttribute("href", "/cardapio/hamburgueres");
    await expect(page.getByTestId("selo-agora")).toHaveCount(1);
  });

  test("preço por página: o gerente liga na gestão e o site mostra só onde está ligado", async ({ page }) => {
    await entrar(page, "gerente.geral");
    await page.goto("/site/precos");
    await expect(page.getByRole("heading", { level: 1, name: "Preços no site" })).toBeVisible();
    await expect(page.getByTestId("preco-sacola")).toContainText("Sempre");
    await expect(page.getByTestId("preco-empresas")).toContainText("Nunca");
    const cardapio = page.getByTestId("preco-cardapio");
    await expect(cardapio).toContainText("Sem preço");
    await page.getByRole("button", { name: "Ligar o preço em Cardápio" }).click();
    await expect(cardapio).toContainText("Preço aparece");
    await expect(cardapio).toContainText(/Última mudança: .+, \d{2}\/\d{2}\/\d{4}/);
    await semEstouroDeLargura(page);

    await page.goto(URL_SITE + "/cardapio/hamburgueres");
    await expect(page.getByTestId("lista-da-categoria").locator(".site-preco").first()).toContainText("R$");
    await page.goto(URL_SITE + "/cardapio/hamburgueres/x-bacon");
    await expect(page.locator(".site-preco")).toHaveCount(0); // a página do produto segue desligada
    // JSON-LD do cardápio só com preço quando a chave está ligada.
    await page.goto(URL_SITE + "/cardapio");
    const menu = JSON.parse((await page.locator('script[type="application/ld+json"]').last().textContent())!);
    expect(menu["@type"]).toBe("Menu");
    expect(JSON.stringify(menu)).toContain('"priceCurrency":"BRL"');

    await page.goto("/site/precos");
    await page.getByRole("button", { name: "Desligar o preço em Cardápio" }).click();
    await expect(cardapio).toContainText("Sem preço");
    await page.goto(URL_SITE + "/cardapio/hamburgueres");
    await expect(page.locator(".site-preco")).toHaveCount(0);
    await page.goto(URL_SITE + "/cardapio");
    expect(await page.locator('script[type="application/ld+json"]').last().textContent()).not.toContain("priceCurrency");
  });

  test("quem não é gerente não abre Preços no site", async ({ page }) => {
    await entrar(page, "supervisor");
    const r = await page.goto("/site/precos");
    expect(r?.status()).toBeLessThan(500);
    await expect(page.getByTestId("precos-no-site")).toHaveCount(0);
  });
});
