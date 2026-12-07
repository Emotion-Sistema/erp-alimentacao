import { expect, test, type Page } from "@playwright/test";
import { URL_SITE } from "./playwright.config";
import { consultar, entrar, semEstouroDeLargura, sql } from "./ajudas";

// Site emotionjf.com.br, E25 partes 1 e 2 (decisão 0040): casca, páginas institucionais, busca,
// acessibilidade e o cardápio ligado ao sistema (vitrine só de leitura, preço por página). Parte 3: Para
// empresas (pacotes sem preço, formulário de orçamento em 3 etapas, com e sem JavaScript) e as páginas de
// cada serviço para o Google.

const PAGINAS = [
  { caminho: "/", titulo: "E-MOTION: café, almoço e hambúrguer na brasa em Juiz de Fora" },
  { caminho: "/quem-somos", titulo: "Quem somos | E-MOTION" },
  { caminho: "/visite", titulo: "Visite: endereço e horários | E-MOTION" },
  { caminho: "/perguntas", titulo: "Perguntas frequentes | E-MOTION" },
  { caminho: "/privacidade", titulo: "Política de privacidade | E-MOTION" },
  { caminho: "/cardapio", titulo: "Cardápio | E-MOTION" },
  { caminho: "/para-empresas", titulo: "Para empresas | E-MOTION" },
  { caminho: "/para-empresas/coffee-break", titulo: "Coffee break em Juiz de Fora para empresas | E-MOTION" },
  { caminho: "/para-empresas/almoco-corporativo", titulo: "Almoço corporativo em Juiz de Fora para equipes | E-MOTION" },
  { caminho: "/para-empresas/eventos", titulo: "Espaço para eventos e confraternização em Juiz de Fora | E-MOTION" },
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
  for (const c of ["", "/cardapio", "/para-empresas", "/para-empresas/coffee-break", "/para-empresas/almoco-corporativo", "/para-empresas/eventos", "/quem-somos", "/visite", "/perguntas", "/privacidade"])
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
    await entrar(page, "gerente");
    // Configurações › Cardápio e site (decisão 0042, parte 8): o interruptor vai pela barra "Alterações não salvas".
    await page.goto("/site/precos");
    await expect(page.getByRole("heading", { level: 2, name: "Cardápio e site" })).toBeVisible();
    await expect(page.getByTestId("preco-sacola")).toContainText("Sempre");
    await expect(page.getByTestId("preco-empresas")).toContainText("Nunca");
    const cardapio = page.getByTestId("preco-cardapio");
    await expect(cardapio).toContainText("Sem preço");
    await page.getByRole("switch", { name: "Preço em Cardápio" }).click();
    await page.getByTestId("salvar-configuracoes").click();
    await expect(page.getByTestId("configuracoes-salvas")).toBeVisible();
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
    await page.getByRole("switch", { name: "Preço em Cardápio" }).click();
    await page.getByTestId("salvar-configuracoes").click();
    await expect(page.getByTestId("configuracoes-salvas")).toBeVisible();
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
    await expect(page.getByTestId("preco-inicio")).toHaveCount(0);
    await expect(page.getByTestId("tela-negada")).toContainText("Seu cargo não permite Preços no site.");
  });
});

// ---------------------------------------------------------------- Para empresas (E25.3)

/** Hoje no fuso da loja, mais n dias ("AAAA-MM-DD"). */
function diaDaLoja(n = 0): string {
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  return new Date(Date.parse(`${hoje}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
/** Nome de empresa fictício e único (só letras e números: vai numa consulta de teste). */
const empresaDeTeste = () => `Empresa Ficticia ${Math.random().toString(36).slice(2, 8)}`;
const pedidosDa = (empresa: string) => Number(consultar(`SELECT count(*) FROM empresa_orcamento WHERE empresa = '${empresa}'`));

async function preencherContatos(page: Page, empresa: string, extra: { cnpj?: string } = {}) {
  const f = page.getByTestId("formulario-orcamento");
  await f.locator('input[name="empresa"]').fill(empresa);
  if (extra.cnpj !== undefined) await f.locator('input[name="cnpj"]').fill(extra.cnpj);
  await f.locator('input[name="nome"]').fill("Pessoa de Teste");
  await f.locator('input[name="whatsapp"]').fill("(32) 98888-0000");
  await f.locator('input[name="consentimento"]').check();
}

/** Com JavaScript: uma etapa por vez, Continuar entre elas. */
async function preencherComJs(page: Page, o: { servico: string; data: string; empresa: string }) {
  const f = page.getByTestId("formulario-orcamento");
  await f.locator(`input[name="servico"][value="${o.servico}"]`).check();
  await f.getByRole("button", { name: "Continuar" }).click();
  await expect(f.locator('fieldset[data-etapa="2"]')).toBeVisible();
  await expect(f.locator('fieldset[data-etapa="1"]')).toBeHidden();
  await f.locator('input[name="data"]').fill(o.data);
  await f.locator('input[name="pessoas"]').fill("20");
  await f.getByRole("button", { name: "Continuar" }).click();
  await expect(f.locator('fieldset[data-etapa="3"]')).toBeVisible();
  await preencherContatos(page, o.empresa);
}

test.describe("Para empresas", () => {
  for (const t of TAMANHOS) {
    test(`no ${t.nome}: pacotes sem preço, abas, uma etapa por tela e pedido registrado`, async ({ page }) => {
      await page.setViewportSize({ width: t.width, height: t.height });
      await page.goto(URL_SITE + "/para-empresas");
      const main = page.getByRole("main");
      await expect(main).not.toContainText("R$");
      await expect(main.getByTestId("pacote")).toHaveCount(3);
      // Abas: troca sem recarregar.
      await page.getByRole("tab", { name: "Almoço" }).click();
      await expect(page.getByTestId("painel-de-pacotes")).toHaveAttribute("data-aba", "almoco");
      await expect(page.getByTestId("painel-de-pacotes")).toContainText("Buffet da equipe");
      await expect(page.getByRole("tab", { name: "Almoço" })).toHaveAttribute("aria-selected", "true");
      // Sem logos, sem depoimentos e sem "Eventos que já fizemos" (não há fotos reais de eventos).
      await expect(main).not.toContainText(/Eventos que já fizemos|Empresas que confiam|depoimento/i);

      // "Pedir orçamento deste": marca o serviço e o pacote, sem recarregar.
      await page.getByRole("link", { name: "Pedir orçamento do pacote Buffet da equipe (Almoço)" }).click();
      const f = page.getByTestId("formulario-orcamento");
      await expect(f.locator('input[name="servico"][value="almoco"]')).toBeChecked();
      await expect(f.getByTestId("pacote-escolhido")).toContainText("Buffet da equipe");
      await expect(f.locator('fieldset[data-etapa="2"]')).toBeHidden();
      await expect(f.getByTestId("enviar-orcamento")).toBeHidden();
      await semEstouroDeLargura(page);

      // Continuar sem escolher nada não passa (o navegador avisa o campo).
      const empresa = empresaDeTeste();
      await f.getByRole("button", { name: "Continuar" }).click();
      await expect(f.locator('fieldset[data-etapa="2"]')).toBeVisible();
      await f.getByRole("button", { name: "Continuar" }).click();
      await expect(f.locator('fieldset[data-etapa="2"]')).toBeVisible(); // faltou data e pessoas
      await f.locator('input[name="data"]').fill(diaDaLoja(20));
      await f.locator('input[name="pessoas"]').fill("25");
      await f.getByRole("button", { name: "Continuar" }).click();
      await preencherContatos(page, empresa);
      await semEstouroDeLargura(page);
      await f.getByTestId("enviar-orcamento").click();
      await expect(page.getByTestId("orcamento-recebido")).toContainText("Recebemos.");
      await expect(page.getByTestId("orcamento-recebido")).toContainText("no contato informado");
      expect(pedidosDa(empresa)).toBe(1);
      expect(consultar(`SELECT pacote || '|' || servico || '|' || autor FROM empresa_orcamento WHERE empresa = '${empresa}'`)).toBe("Buffet da equipe|almoco|site");
      await semConteudoProibidoNemScriptDeFora(page);
    });

    test(`no ${t.nome}, sem JavaScript: as 3 etapas juntas, envio normal, erro volta com o que foi digitado`, async ({ browser }) => {
      const contexto = await browser.newContext({ javaScriptEnabled: false, viewport: { width: t.width, height: t.height }, locale: "pt-BR" });
      const page = await contexto.newPage();
      try {
        // O link do pacote marca o serviço pelo endereço (feito no servidor).
        await page.goto(URL_SITE + "/para-empresas?servico=noite&pacote=Noite%20Burger#orcamento");
        const f = page.getByTestId("formulario-orcamento");
        await expect(f.locator('input[name="servico"][value="noite"]')).toBeChecked();
        await expect(f.getByTestId("pacote-escolhido")).toContainText("Noite Burger");
        for (const e of ["1", "2", "3"]) await expect(f.locator(`fieldset[data-etapa="${e}"]`)).toBeVisible();
        await expect(f.getByRole("button", { name: "Continuar" })).toBeHidden();
        await expect(page.locator(".site-orc__armadilha input")).not.toBeInViewport();
        await semEstouroDeLargura(page);
        // Aba sem JavaScript: link que volta com a aba escolhida.
        await expect(page.getByTestId("painel-de-pacotes")).toHaveAttribute("data-aba", "noite");

        const empresa = empresaDeTeste();
        await f.locator('input[name="data"]').fill(diaDaLoja(30));
        await f.locator('input[name="pessoas"]').fill("40");
        await preencherContatos(page, empresa, { cnpj: "11.222.333/0001-82" });
        await f.getByTestId("enviar-orcamento").click();
        // CNPJ errado: volta com o aviso no campo e o resto preenchido.
        await expect(page.getByText("CNPJ inválido")).toBeVisible();
        await expect(page.getByTestId("formulario-orcamento").locator('input[name="empresa"]')).toHaveValue(empresa);
        await expect(page.getByTestId("formulario-orcamento").locator('input[name="servico"][value="noite"]')).toBeChecked();
        await expect(page.getByTestId("formulario-orcamento").locator('input[name="data"]')).toHaveValue(diaDaLoja(30));
        expect(pedidosDa(empresa)).toBe(0);

        await page.getByTestId("formulario-orcamento").locator('input[name="cnpj"]').fill("11.222.333/0001-81");
        await page.getByTestId("formulario-orcamento").locator('input[name="consentimento"]').check();
        await page.getByTestId("enviar-orcamento").click();
        await expect(page.getByTestId("orcamento-recebido")).toContainText("Recebemos.");
        expect(pedidosDa(empresa)).toBe(1);
        expect(consultar(`SELECT cnpj || '|' || coalesce(pacote, '') FROM empresa_orcamento WHERE empresa = '${empresa}'`)).toBe("11222333000181|Noite Burger");
      } finally {
        await contexto.close();
      }
    });
  }

  test("data perto: avisa o prazo na hora (P10), aceita o pedido e o aviso some com data boa", async ({ page }) => {
    await page.goto(URL_SITE + "/para-empresas#orcamento");
    const f = page.getByTestId("formulario-orcamento");
    await f.locator('input[name="servico"][value="noite"]').check();
    await f.getByRole("button", { name: "Continuar" }).click();
    const aviso = f.getByTestId("aviso-prazo");
    await expect(aviso).toBeHidden();
    await f.locator('input[name="data"]').fill(diaDaLoja(2));
    await expect(aviso).toBeVisible();
    await expect(aviso).toContainText("pedimos 7 dias de antecedência");
    await expect(aviso).toContainText("Pode enviar");
    await f.locator('input[name="data"]').fill(diaDaLoja(10));
    await expect(aviso).toBeHidden();
    await f.getByRole("button", { name: "Voltar" }).click();
    await f.locator('input[name="servico"][value="coffee_break"]').check();
    await f.getByRole("button", { name: "Continuar" }).click();
    await f.locator('input[name="data"]').fill(diaDaLoja(1));
    await expect(aviso).toContainText("pedimos 2 dias");
    await f.locator('input[name="pessoas"]').fill("12");
    await f.getByRole("button", { name: "Continuar" }).click();
    const empresa = empresaDeTeste();
    await preencherContatos(page, empresa);
    await f.getByTestId("enviar-orcamento").click();
    await expect(page.getByTestId("orcamento-recebido")).toContainText("A data está perto");
    expect(consultar(`SELECT prazo_curto FROM empresa_orcamento WHERE empresa = '${empresa}'`)).toBe("t");
  });

  test("duplo envio (dois toques seguidos) cria um pedido só", async ({ page }) => {
    await page.goto(URL_SITE + "/para-empresas");
    const empresa = empresaDeTeste();
    await preencherComJs(page, { servico: "coffee_break", data: diaDaLoja(15), empresa });
    await page.getByTestId("formulario-orcamento").evaluate((form: HTMLFormElement) => {
      form.requestSubmit();
      form.requestSubmit();
    });
    await expect(page.getByTestId("orcamento-recebido")).toContainText("Recebemos.");
    await expect.poll(() => pedidosDa(empresa)).toBe(1);
    // Um pouco depois, ainda um só (o segundo envio já respondeu).
    await page.waitForLoadState("networkidle");
    expect(pedidosDa(empresa)).toBe(1);
  });

  test("campo-armadilha preenchido (robô): responde Recebemos e não grava nada", async ({ page }) => {
    await page.goto(URL_SITE + "/para-empresas");
    const empresa = empresaDeTeste();
    await preencherComJs(page, { servico: "almoco", data: diaDaLoja(15), empresa });
    await page.locator('.site-orc__armadilha input').evaluate((i: HTMLInputElement) => (i.value = "https://robo.exemplo"));
    await page.getByTestId("enviar-orcamento").click();
    await expect(page.getByTestId("orcamento-recebido")).toContainText("Recebemos.");
    await page.waitForLoadState("networkidle");
    expect(pedidosDa(empresa)).toBe(0);
  });

  test("Fazer outro pedido: formulário do zero, com chave nova (o segundo pedido não se confunde com o primeiro)", async ({ page }) => {
    await page.goto(URL_SITE + "/para-empresas");
    const primeira = empresaDeTeste();
    await preencherComJs(page, { servico: "coffee_break", data: diaDaLoja(15), empresa: primeira });
    const chave1 = await page.locator('input[name="chave"]').inputValue();
    await page.getByTestId("enviar-orcamento").click();
    await expect(page.getByTestId("orcamento-recebido")).toBeVisible();
    await page.getByTestId("outro-pedido").click();
    const f = page.getByTestId("formulario-orcamento");
    await expect(f.locator('fieldset[data-etapa="1"]')).toBeVisible();
    const chave2 = await page.locator('input[name="chave"]').inputValue();
    expect(chave2).toMatch(/^[0-9a-f-]{36}$/);
    expect(chave2).not.toBe(chave1);
    const segunda = empresaDeTeste();
    await preencherComJs(page, { servico: "almoco", data: diaDaLoja(16), empresa: segunda });
    await expect(f.locator('input[name="empresa"]')).toHaveValue(segunda);
    await page.getByTestId("enviar-orcamento").click();
    await expect(page.getByTestId("orcamento-recebido")).toBeVisible();
    expect(pedidosDa(primeira)).toBe(1);
    expect(pedidosDa(segunda)).toBe(1);

    // Sem JavaScript: o link recarrega com ?novo=1 e uma chave nova do servidor.
    expect(await page.getByTestId("outro-pedido").getAttribute("href")).toBe("/para-empresas?novo=1#orcamento");
  });

  test("envio de outro site (Origin diferente) é recusado e nada é gravado (CSRF)", async ({ request }) => {
    const html = await (await request.get(URL_SITE + "/para-empresas")).text();
    const des = (v: string) => v.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    const ocultos: Record<string, string> = {};
    for (const m of html.matchAll(/<input type="hidden" name="([^"]+)"(?: value="([^"]*)")?\/>/g)) ocultos[des(m[1]!)] = des(m[2] ?? "");
    expect(Object.keys(ocultos).some((k) => k.startsWith("$ACTION"))).toBe(true);
    const formulario = (empresa: string) => ({
      ...ocultos,
      chave: crypto.randomUUID(),
      servico: "coffee_break",
      data: diaDaLoja(20),
      horario: "09:00",
      pessoas: "20",
      onde: "na_empresa",
      empresa,
      nome: "Pessoa de Teste",
      whatsapp: "(32) 98888-0000",
      consentimento: "sim",
    });
    const deFora = empresaDeTeste();
    const r = await request.post(URL_SITE + "/para-empresas", { multipart: formulario(deFora), headers: { Origin: "https://site-de-fora.example" }, maxRedirects: 0 });
    expect(r.status()).toBeGreaterThanOrEqual(400);
    expect(pedidosDa(deFora)).toBe(0);
    // Controle: o mesmo envio, do próprio site, grava (o teste acima não passou por acaso).
    const daCasa = empresaDeTeste();
    const ok = await request.post(URL_SITE + "/para-empresas", { multipart: formulario(daCasa), headers: { Origin: URL_SITE }, maxRedirects: 0 });
    expect(ok.status()).toBe(200);
    expect(await ok.text()).toContain("Recebemos.");
    expect(pedidosDa(daCasa)).toBe(1);
  });

  test("páginas de cada serviço: dados Service para o Google que levam ao formulário, sem preço", async ({ page }) => {
    const servicos = [
      { caminho: "/para-empresas/coffee-break", servico: "coffee_break", h1: "Coffee break em Juiz de Fora" },
      { caminho: "/para-empresas/almoco-corporativo", servico: "almoco", h1: "Almoço corporativo em Juiz de Fora" },
      { caminho: "/para-empresas/eventos", servico: "noite", h1: "Eventos no nosso espaço em Juiz de Fora" },
    ];
    for (const s of servicos) {
      await page.goto(URL_SITE + s.caminho);
      await expect(page.getByRole("heading", { level: 1, name: s.h1 })).toBeVisible();
      await expect(page.getByRole("main")).not.toContainText("R$");
      const blocos = (await page.locator('script[type="application/ld+json"]').allTextContents()).map((b) => JSON.parse(b));
      const servico = blocos.find((b) => b["@type"] === "Service");
      expect(servico, s.caminho).toBeDefined();
      expect(servico.provider.name).toBe("E-MOTION");
      expect(servico.areaServed.name).toBe("Juiz de Fora");
      expect(servico.potentialAction.target.urlTemplate).toBe(`https://emotionjf.com.br/para-empresas?servico=${s.servico}#orcamento`);
      expect(JSON.stringify(servico)).not.toMatch(/price|offers|aggregateRating|review/i);
      await expect(page.locator(".site-faq details")).not.toHaveCount(0);
      await page.getByTestId("pedir-orcamento-servico").click();
      await expect(page).toHaveURL(new RegExp(`/para-empresas\\?servico=${s.servico}#orcamento$`));
      await expect(page.getByTestId("formulario-orcamento").locator(`input[name="servico"][value="${s.servico}"]`)).toBeChecked();
    }
  });
});

test("tela larga: blocos do Início alinhados à mesma margem (números com a abertura)", async ({ page }) => {
  await page.setViewportSize({ width: 2000, height: 1000 });
  await page.goto(`${URL_SITE}/`);
  const esquerda = async (sel: string) => (await page.locator(sel).first().boundingBox())!.x;
  const abertura = await esquerda(".site-abre__grade");
  expect(Math.abs((await esquerda(".site-numeros")) - abertura)).toBeLessThan(2);
  expect(Math.abs((await esquerda(".site-historia")) - abertura)).toBeLessThan(2);
});
