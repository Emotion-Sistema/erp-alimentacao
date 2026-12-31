import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, fecharPedidosAbertos, janelaEmGaveta, operadorDoCaixa, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * As telas que faltavam no layout novo (decisão 0042, "Telas faltantes"), só layout e navegação:
 * - Histórico de pedidos (/historico) na lista padrão: abas pela situação com o número, busca sem acento, chips no lugar do
 *   formulário (Período e "Mais filtros" abrem a gaveta; Canal, Atendente e Cozinha), Colunas guardadas, carregando, vazio,
 *   a recusa do domínio ("Data inválida.") e a falha com "Tentar de novo", páginas de 50, celular em cartões.
 * - O pedido (/historico/N) na gaveta: o endereço antigo leva à lista com a gaveta aberta, o topo e o menu no Histórico,
 *   imprimir e baixar a planilha; o supervisor só vê o salão.
 * - Autorizações (/autorizacoes) em cartões com ação: um laranja só (o pedido que vence primeiro), sem bolinhas, abas com o
 *   número, carregando e erro com "Tentar de novo", as mesmas rotas e corpos; quem não autoriza é recusado (API em 403).
 * - /gestao leva à tela Hoje (o atalho instalado continua), e quem não podia abrir o Resumo continua recusado.
 * Só dados fictícios.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

const MARCA = String(Date.now()).slice(-6);
const fortes = (page: Page) => page.locator(".erp-botao--primario:visible");
const usuario = (login: string) => consultar(`SELECT id FROM usuario WHERE login = '${login}'`);
const unidade = () => consultar(`SELECT up.unidade_id FROM usuario_perfil up JOIN usuario u ON u.id = up.usuario_id WHERE u.login = 'gerente' LIMIT 1`);
const hojeMenos = (dias: number) => consultar(`SELECT to_char((now() AT TIME ZONE 'America/Sao_Paulo')::date - ${dias}, 'YYYY-MM-DD')`);

/** Pedidos fictícios de balcão, sem item (o domínio os mostra abertos), abertos agora pelo atendente; devolve os números. */
function pedidos(nomes: string[], canal: "loja" | "delivery" = "loja"): number[] {
  const valores = nomes.map((n) => `('${n}')`).join(", ");
  const r = consultar(`WITH n AS (INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por)
      SELECT ${unidade()}, 'balcao', '${canal}', v.nome, ${usuario("atendente")} FROM (VALUES ${valores}) AS v(nome) RETURNING id)
    SELECT string_agg(id::text, ',' ORDER BY id) FROM n`);
  return r.split(",").map(Number);
}
const terminar = (id: number, situacao: "fechado" | "cancelado") =>
  sql(`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${id}, '${situacao}', ${usuario("gerente")})`);
const aba = (page: Page, nome: string) => page.getByRole("tab", { name: new RegExp(`^${nome}`) });
const numeroDaAba = async (page: Page, nome: string) => Number(await aba(page, nome).locator(".lp-contagem").textContent());

/** Fecha, às cegas e direto no banco, o caixa do operador fictício que ficou aberto (como o teste da parte 12a). */
function fecharCaixaAberto() {
  sql(`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT id, 0, '{}', 0, '{}', 'telas-faltantes-' || id, operador_id FROM caixa_sessao WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'caixa')`);
  sql(`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'caixa')`);
}

/** O caixa abre o caixa (se preciso) e pede as autorizações pelo sistema; devolve os números dos pedidos. */
async function pedirAutorizacoes(browser: Browser, pedidos: { operacao: "sangria" | "suprimento"; valorCentavos: number }[]): Promise<number[]> {
  const ctx = await browser.newContext();
  const caixa = await ctx.newPage();
  await entrar(caixa, "caixa");
  const sit = await (await caixa.request.get("/api/caixa")).json();
  if (!sit.sessao) {
    const livre = sit.terminais.find((t: { ocupadoPor: string | null }) => !t.ocupadoPor).id;
    const r = await caixa.request.post("/api/caixa/abrir", { data: { operador: await operadorDoCaixa(caixa.request), terminalId: livre, fundo: { "5000": 2 }, checklist: sit.checklist, justificativa: "Teste das telas faltantes", chave: `tf-abrir-${MARCA}-${Date.now()}` } });
    expect(r.ok(), await r.text()).toBe(true);
  }
  const ids: number[] = [];
  for (const [i, contexto] of pedidos.entries()) {
    const r = await caixa.request.post("/api/caixa/autorizacoes", { data: { contexto, chave: `tf-${MARCA}-${i}-${Date.now()}` } });
    expect(r.ok(), await r.text()).toBe(true);
    ids.push(((await r.json()) as { id: number }).id);
  }
  await ctx.close();
  return ids;
}

test.beforeAll(() => {
  abrirLojaParaOTeste();
  fecharCaixaAberto();
});
test.afterAll(() => {
  fecharPedidosAbertos();
  fecharCaixaAberto();
  voltarHorarioDaLoja();
});

test.describe("Histórico de pedidos na lista padrão", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("abas com o número, busca sem acento, chips, gaveta dos filtros, Colunas guardadas e as mensagens de sempre", async ({ page }) => {
    const [a, b, f, c] = pedidos([`Visão ${MARCA} A`, `Visão ${MARCA} B`, `Visão ${MARCA} F`, `Visão ${MARCA} C`]);
    terminar(f!, "fechado");
    terminar(c!, "cancelado");
    await entrar(page, "gerente");
    await page.goto("/historico");
    await expect(page.getByTestId("titulo-da-tela")).toHaveText("Histórico de pedidos");
    // Sem o formulário de antes: nem "Buscar" laranja, nem campos na tela; os chips e as abas no lugar.
    await expect(page.getByRole("button", { name: "Buscar", exact: true })).toHaveCount(0);
    await expect(page.locator(".casca__conteudo input:not([type=search])")).toHaveCount(0);
    await expect(fortes(page)).toHaveCount(0);
    await expect(page.getByTestId("chip-periodo")).toHaveText("Período: hoje");
    const barra = page.locator(".lp-barra");
    for (const nome of ["Canal", "Atendente", "Cozinha"]) await expect(barra.getByRole("button", { name: nome, exact: true })).toBeVisible();

    // "Mais filtros" abre a gaveta com os campos de antes (foco no número); "Filtrar" põe no endereço.
    await page.getByRole("button", { name: "Mais filtros", exact: true }).click();
    const filtros = page.getByTestId("gaveta-dos-filtros");
    await janelaEmGaveta(page, filtros);
    await expect(filtros.getByLabel("Número do pedido")).toBeFocused();
    await expect(fortes(page)).toHaveCount(1);
    await expect(fortes(page)).toHaveText("Filtrar");
    await filtros.getByLabel("Cliente").fill(`Visão ${MARCA}`);
    await filtros.getByRole("button", { name: "Filtrar" }).click();
    await expect(page).toHaveURL(new RegExp(`cliente=Vis%C3%A3o\\+${MARCA}`));
    await expect(page.getByRole("button", { name: `Mais filtros: cliente Visão ${MARCA}` })).toBeVisible();

    // As abas com o número (somam a de Todos), já com os filtros.
    await expect(aba(page, "Todos").locator(".lp-contagem")).toHaveText("4");
    expect([await numeroDaAba(page, "Abertos"), await numeroDaAba(page, "Entregues"), await numeroDaAba(page, "Fechados"), await numeroDaAba(page, "Cancelados")]).toEqual([2, 0, 1, 1]);
    await expect(page.locator("#lista-do-historico tbody tr")).toHaveCount(4);
    await expect(page.getByTestId(`historico-${c}`)).toContainText("Cancelado");

    // Busca sem acento, nos pedidos da lista: as abas contam junto.
    await page.getByRole("searchbox", { name: "Buscar nos pedidos da lista" }).fill(`visao ${MARCA} b`);
    await expect(page.locator("#lista-do-historico tbody tr")).toHaveCount(1);
    await expect(page.getByTestId(`historico-${b}`)).toBeVisible();
    await expect(aba(page, "Todos").locator(".lp-contagem")).toHaveText("1");
    // Sem achar: oferece procurar o nome do cliente (o filtro de sempre).
    await page.getByRole("searchbox", { name: "Buscar nos pedidos da lista" }).fill("ninguem com este nome");
    await expect(page.getByTestId("lista-vazia")).toContainText('Nada encontrado para "ninguem com este nome"');
    await expect(page.getByRole("button", { name: 'Procurar "ninguem com este nome" no nome do cliente' })).toBeVisible();
    await page.getByRole("button", { name: "Limpar a busca" }).click();
    await expect(page.locator("#lista-do-historico tbody tr")).toHaveCount(4);

    // A aba é o filtro `situacao` de antes, no endereço.
    await aba(page, "Cancelados").click();
    await expect(page).toHaveURL(/situacao=cancelado/);
    await expect(aba(page, "Cancelados")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#lista-do-historico tbody tr")).toHaveCount(1);
    await expect(page.getByTestId(`historico-${c}`)).toBeVisible();
    await aba(page, "Todos").click();
    await expect(page).not.toHaveURL(/situacao=/);

    // Chip Canal: no endereço, com a mensagem de sempre quando nada aparece.
    await barra.getByRole("button", { name: "Canal", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Delivery" }).click();
    await expect(page).toHaveURL(/canal=delivery/);
    await expect(page.getByTestId("lista-vazia")).toHaveText("Nenhum pedido com esses filtros. Tire um filtro ou mude a data.");
    await expect(barra.getByRole("button", { name: "Canal: Delivery" })).toBeVisible();
    // "Tirar os filtros" volta a hoje (a aba fica).
    await page.getByRole("button", { name: "Tirar os filtros" }).click();
    await expect(page).toHaveURL(/\/historico$/);
    await expect(page.getByTestId("chip-periodo")).toHaveText("Período: hoje");

    // Período: o chip abre a gaveta no "De"; o período escolhido vai no endereço e aparece no chip.
    await page.getByTestId("chip-periodo").click();
    await expect(filtros.getByLabel("De", { exact: true })).toBeFocused();
    const de = hojeMenos(3);
    await filtros.getByLabel("De", { exact: true }).fill(de);
    await filtros.getByRole("button", { name: "Filtrar" }).click();
    await expect(page).toHaveURL(new RegExp(`de=${de}`));
    await expect(page.getByTestId("chip-periodo")).toHaveText(`Período: ${de.split("-").reverse().join("/")} a ${hojeMenos(0).split("-").reverse().join("/")}`);
    await expect(page.getByTestId(`historico-${a}`)).toBeVisible();

    // Um número que não está na lista: a busca oferece procurar aquele pedido em todos os dias, sem os outros filtros.
    await page.goto("/historico?canal=delivery");
    await expect(page.getByTestId("chip-periodo")).toHaveText("Período: hoje");
    await page.getByRole("searchbox", { name: "Buscar nos pedidos da lista" }).fill(String(a));
    await expect(page.getByTestId("lista-vazia")).toContainText(`Nada encontrado para "${a}"`);
    await page.getByRole("button", { name: `Procurar o pedido ${a} em todos os dias` }).click();
    await expect(page).toHaveURL(new RegExp(`/historico\\?numero=${a}$`));
    await expect(page.getByTestId(`historico-${a}`)).toBeVisible();
    await expect(page.getByTestId("chip-periodo")).toHaveText("Período: todos os dias");
    await expect(page.getByRole("searchbox", { name: "Buscar nos pedidos da lista" })).toHaveValue("");

    // Colunas guardadas neste aparelho, por pessoa: continuam depois de recarregar.
    await expect(page.getByRole("columnheader", { name: "Aberto por" })).toBeVisible();
    await page.getByRole("button", { name: "Colunas" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Aberto por" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("columnheader", { name: "Aberto por" })).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId(`historico-${a}`)).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Aberto por" })).toHaveCount(0);

    // A recusa do domínio continua com a mesma mensagem ("Data inválida."), e leva de volta aos filtros.
    await page.goto("/historico?de=2026-02-31");
    await expect(page.getByTestId("historico-recusa")).toContainText("Data inválida.");
    await page.getByRole("button", { name: "Mudar os filtros" }).click();
    await expect(filtros).toBeVisible();
    await page.keyboard.press("Escape");
    // Sem filtro e sem nada no dia: a mensagem de sempre (aqui, um dia sem pedidos, pelo filtro de produto).
    await page.goto(`/historico?produto=Produto-${MARCA}-que-nao-existe`);
    await expect(page.getByTestId("lista-vazia")).toHaveText("Nenhum pedido com esses filtros. Tire um filtro ou mude a data.");
    await semEstouroDeLargura(page);
  });

  test("o pedido abre na gaveta: clique, teclado, Esc, o endereço antigo, topo e menu no Histórico, imprimir e planilha", async ({ page }) => {
    test.setTimeout(150_000);
    const [p] = pedidos([`Gaveta ${MARCA}`]);
    await entrar(page, "gerente");
    await page.goto(`/historico?cliente=Gaveta+${MARCA}`);
    const nome = page.getByRole("button", { name: `Ver o pedido ${p}: Balcão: Gaveta ${MARCA}` });
    await nome.click();
    const gaveta = page.getByTestId("gaveta-do-pedido");
    await janelaEmGaveta(page, gaveta);
    await expect(page).toHaveURL(new RegExp(`pedido=${p}`));
    await expect(page).toHaveURL(new RegExp(`cliente=Gaveta`));
    await expect(gaveta.getByTestId("linha-do-tempo")).toContainText(`Pedido ${p} aberto: Balcão: Gaveta ${MARCA}`);
    await expect(page.getByRole("dialog", { name: `Balcão: Gaveta ${MARCA} (pedido ${p})` })).toBeVisible();
    // A linha aberta fica marcada; o topo e o menu continuam no Histórico.
    await expect(page.getByTestId(`historico-${p}`)).toHaveAttribute("data-aberta", "true");
    await expect(page.getByTestId("titulo-da-tela")).toHaveText("Histórico de pedidos");
    await expect(page.locator('.menu-g a[aria-current="page"]').first()).toHaveText("Histórico de pedidos");
    // Esc fecha, o endereço volta e o foco volta ao nome; fechar e abrir de novo o mesmo pedido não lê a página de novo.
    let leituras = 0;
    const contar = (r: { url: () => string; headers: () => Record<string, string> }) => {
      if (new URL(r.url()).pathname === "/historico" && !r.headers()["next-router-prefetch"]) leituras++;
    };
    page.on("request", contar);
    await page.keyboard.press("Escape");
    await expect(gaveta).toHaveCount(0);
    await expect(page).not.toHaveURL(/pedido=/);
    await expect(nome).toBeFocused();
    // Pelo teclado: Enter no nome abre de novo.
    await page.keyboard.press("Enter");
    await expect(gaveta.getByTestId("linha-do-tempo")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`pedido=${p}`));
    await page.keyboard.press("Escape");
    await expect(gaveta).toHaveCount(0);
    expect(leituras).toBe(0);
    page.off("request", contar);

    // O endereço antigo do pedido (a busca geral usa) abre a lista com a gaveta: topo "Histórico de pedidos", não "Início".
    await page.goto(`/historico/${p}`);
    await expect(page).toHaveURL(new RegExp(`/historico\\?pedido=${p}$`));
    await expect(gaveta.getByTestId("linha-do-tempo")).toContainText(`Pedido ${p} aberto`);
    await expect(page.getByTestId("titulo-da-tela")).toHaveText("Histórico de pedidos");
    await expect(page.locator('.menu-g a[aria-current="page"]').first()).toHaveText("Histórico de pedidos");
    // Nada da linha do tempo sumiu: cada evento com a hora gravada, imprimir e a planilha.
    const horas = await gaveta.getByTestId("linha-do-tempo").locator("time").evaluateAll((ts) => ts.map((t) => t.getAttribute("datetime")));
    expect(horas.length).toBeGreaterThan(0);
    for (const h of horas) expect(Number.isNaN(Date.parse(h ?? ""))).toBe(false);
    await page.evaluate(() => {
      (window as unknown as { __imprimiu: number }).__imprimiu = 0;
      window.print = () => {
        (window as unknown as { __imprimiu: number }).__imprimiu++;
      };
    });
    await gaveta.getByRole("button", { name: "Imprimir" }).click();
    expect(await page.evaluate(() => (window as unknown as { __imprimiu: number }).__imprimiu)).toBe(1);
    // Na impressão sai só o pedido: a lista, o menu e os botões ficam de fora.
    await page.emulateMedia({ media: "print" });
    await expect(gaveta.getByTestId("linha-do-tempo")).toBeVisible();
    await expect(page.locator("#lista-do-historico")).toBeHidden();
    await expect(gaveta.getByRole("button", { name: "Imprimir" })).toBeHidden();
    await page.emulateMedia({ media: "screen" });
    const [baixado] = await Promise.all([page.waitForEvent("download"), gaveta.getByRole("button", { name: "Baixar planilha" }).click()]);
    expect(baixado.suggestedFilename()).toBe(`pedido-${p}-linha-do-tempo.csv`);
    const csv = readFileSync((await baixado.path())!, "utf8");
    expect(csv.split("\r\n")[0]).toContain('"Quando";"O que";"Quem"');
    expect(csv).toContain(`Pedido ${p} aberto`);

    // Pedido que não existe: a mensagem de sempre, na gaveta.
    await page.goto("/historico/999999999");
    await expect(gaveta).toContainText("Pedido não encontrado.");
    await expect(gaveta.getByTestId("linha-do-tempo")).toHaveCount(0);
  });

  test("carregando ao trocar de aba, e a falha ao ler com 'Tentar de novo'", async ({ page }) => {
    const [p] = pedidos([`Falha ${MARCA}`]);
    await entrar(page, "gerente");
    await page.goto("/historico");
    // A troca de aba pede a página de novo ao servidor: enquanto isso, "carregando".
    const daLista = (u: URL) => u.pathname === "/historico";
    await page.route(daLista, async (route) => {
      if (route.request().headers()["rsc"]) await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });
    await aba(page, "Abertos").click();
    await expect(page.getByTestId("lista-carregando")).toBeVisible();
    await expect(page.getByTestId("lista-carregando")).toHaveCount(0);
    await expect(page).toHaveURL(/situacao=aberto/);
    await page.unroute(daLista);

    // O banco recusa a leitura: só neste teste, a unidade fica com um fuso que o PostgreSQL não conhece (a consulta da busca
    // usa o fuso e falha). É um dado, não permissão nem esquema: vale com qualquer papel, inclusive superusuário, e volta no
    // fim. A gaveta do pedido não usa o fuso na consulta: o estado de falha dela está em historico-leitura.teste.ts.
    const unidadeId = unidade();
    const fuso = consultar(`SELECT fuso_horario FROM unidade WHERE id = ${unidadeId}`);
    sql(`UPDATE unidade SET fuso_horario = 'Fuso/Que-Nao-Existe' WHERE id = ${unidadeId}`);
    try {
      await page.goto(`/historico?pedido=${p}`);
      await expect(page.getByTestId("lista-erro")).toContainText("Não deu para ler os pedidos agora.");
      // A gaveta continua de pé (a hora cai no fuso de São Paulo em vez de quebrar a tela).
      await expect(page.getByTestId("gaveta-do-pedido").getByTestId("linha-do-tempo")).toContainText(`Pedido ${p} aberto`);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("button", { name: "Tentar de novo" })).toBeVisible();
    } finally {
      sql(`UPDATE unidade SET fuso_horario = '${fuso}' WHERE id = ${unidadeId}`);
    }
    await page.getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.locator("#lista-do-historico")).toBeVisible();
    await expect(page.getByTestId("lista-erro")).toHaveCount(0);
  });

  test("mais de 200 pedidos: as páginas vêm do servidor, 50 por vez, e as abas ficam sem número (só a aberta, se couber)", async ({ page }) => {
    const nomes = Array.from({ length: 205 }, (_, i) => `Muitos ${MARCA} ${i + 1}`);
    const ids = pedidos(nomes);
    terminar(ids[0]!, "cancelado");
    terminar(ids[1]!, "cancelado");
    await entrar(page, "gerente");
    await page.goto(`/historico?cliente=Muitos+${MARCA}`);
    await expect(page.locator("#lista-do-historico tbody tr")).toHaveCount(50);
    await expect(aba(page, "Todos").locator(".lp-contagem")).toHaveCount(0);
    const paginas = page.getByRole("navigation", { name: "Páginas da lista" });
    await expect(paginas).toContainText("Pedidos 1 a 50 (há mais)");
    await paginas.getByRole("button", { name: "Próxima página" }).click();
    await expect(page).toHaveURL(/pagina=1/);
    await expect(paginas).toContainText("Pedidos 51 a 100 (há mais)");
    await paginas.getByRole("button", { name: "Página anterior" }).click();
    await expect(page).not.toHaveURL(/pagina=/);
    // A aba Cancelados cabe numa página: só ela mostra quantos achou.
    await aba(page, "Cancelados").click();
    await expect(aba(page, "Cancelados").locator(".lp-contagem")).toHaveText("2");
    await expect(aba(page, "Todos").locator(".lp-contagem")).toHaveCount(0);
    await expect(page.locator("#lista-do-historico tbody tr")).toHaveCount(2);
    // Até 200, a página tem tudo: 50 por página aqui mesmo, com o total.
    await page.goto(`/historico?cliente=Muitos+${MARCA}+1`);
    // "Muitos X 1", "Muitos X 10..19", "Muitos X 100..199" = 1 + 10 + 100 = 111 pedidos.
    await expect(aba(page, "Todos").locator(".lp-contagem")).toHaveText("111");
    await expect(paginas).toContainText("1–50 de 111 pedidos");
    // A página vai no endereço sem pedir a página de novo ao servidor; "voltar" e recarregar caem na mesma página.
    // (O pré-carregamento do link do menu, `next-router-prefetch`, não é leitura da página.)
    const leituras: string[] = [];
    page.on("request", (r) => {
      if (new URL(r.url()).pathname === "/historico" && !r.headers()["next-router-prefetch"]) leituras.push(r.url());
    });
    await paginas.getByRole("button", { name: "Próxima página" }).click();
    await expect(paginas).toContainText("51–100 de 111 pedidos");
    await expect(page).toHaveURL(/pagina=1/);
    await expect(page.locator("#lista-do-historico tbody tr")).toHaveCount(50);
    await paginas.getByRole("button", { name: "Próxima página" }).click();
    await expect(paginas).toContainText("101–111 de 111 pedidos");
    expect(leituras).toEqual([]);
    await page.goBack();
    await expect(paginas).toContainText("51–100 de 111 pedidos");
    await page.reload();
    await expect(paginas).toContainText("51–100 de 111 pedidos");
    await expect(page).toHaveURL(/pagina=1/);
  });

  test("celular: chips e abas no alto, cartões, a gaveta como folha de baixo e sem rolagem de lado", async ({ browser }) => {
    const [p] = pedidos([`Celular ${MARCA}`]);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await ctx.newPage();
    await entrar(page, "gerente");
    await page.goto("/historico");
    // O formulário de antes ocupava a primeira tela: agora a busca, os chips, as abas e o primeiro cartão cabem nela.
    await expect(page.getByRole("list", { name: "Pedidos" })).toBeVisible();
    const primeiro = await page.getByRole("list", { name: "Pedidos" }).locator("li").first().boundingBox();
    expect(primeiro!.y).toBeLessThan(844);
    const cartao = page.getByTestId(`historico-${p}`);
    await expect(cartao).toContainText(`Pedido ${p}`);
    await expect(cartao).toContainText("Aberto");
    await semEstouroDeLargura(page);
    await cartao.getByRole("button", { name: new RegExp(`^Ver o pedido ${p}`) }).click();
    const gaveta = page.getByTestId("gaveta-do-pedido");
    await janelaEmGaveta(page, gaveta);
    await expect(gaveta.getByTestId("linha-do-tempo")).toContainText(`Pedido ${p} aberto`);
    await semEstouroDeLargura(page);
    await gaveta.getByRole("button", { name: "Fechar" }).last().click();
    await expect(gaveta).toHaveCount(0);
    // Os filtros também abrem em folha de baixo.
    await page.getByRole("button", { name: "Mais filtros", exact: true }).click();
    await janelaEmGaveta(page, page.getByTestId("gaveta-dos-filtros"));
    await semEstouroDeLargura(page);
    await ctx.close();
  });

  test("quem vê o quê: o supervisor só o salão (nem pela gaveta), a cozinheira recusada (nem pelo endereço do pedido)", async ({ browser }) => {
    const [salao] = pedidos([`Salão ${MARCA}`]);
    const [entrega] = pedidos([`Entrega ${MARCA}`], "delivery");
    const gerente = await (await browser.newContext()).newPage();
    await entrar(gerente, "gerente");
    await gerente.goto(`/historico?cliente=${MARCA}`);
    await expect(gerente.getByTestId(`historico-${salao}`)).toBeVisible();
    await expect(gerente.getByTestId(`historico-${entrega}`)).toBeVisible();

    const supervisor = await (await browser.newContext()).newPage();
    await entrar(supervisor, "supervisor");
    await supervisor.goto(`/historico?cliente=${MARCA}`);
    await expect(supervisor.getByTestId(`historico-${salao}`)).toBeVisible();
    await expect(supervisor.getByTestId(`historico-${entrega}`)).toHaveCount(0);
    await supervisor.goto(`/historico/${entrega}`);
    await expect(supervisor.getByTestId("gaveta-do-pedido")).toContainText("Pedido não encontrado.");
    await expect(supervisor.getByTestId("linha-do-tempo")).toHaveCount(0);
    // Pelo número também não acha (nem em todos os dias), e as contagens dele não contam o delivery.
    await supervisor.goto(`/historico?numero=${entrega}`);
    await expect(supervisor.getByTestId("lista-vazia")).toHaveText("Nenhum pedido com esses filtros. Tire um filtro ou mude a data.");
    await expect(aba(supervisor, "Todos").locator(".lp-contagem")).toHaveText("0");
    const [sSalao] = pedidos([`Sup${MARCA} salão`]);
    pedidos([`Sup${MARCA} entrega`], "delivery");
    await gerente.goto(`/historico?cliente=Sup${MARCA}`);
    await expect(aba(gerente, "Todos").locator(".lp-contagem")).toHaveText("2");
    await expect(aba(gerente, "Abertos").locator(".lp-contagem")).toHaveText("2");
    await supervisor.goto(`/historico?cliente=Sup${MARCA}`);
    await expect(aba(supervisor, "Todos").locator(".lp-contagem")).toHaveText("1");
    await expect(aba(supervisor, "Abertos").locator(".lp-contagem")).toHaveText("1");
    await expect(supervisor.getByTestId(`historico-${sSalao}`)).toBeVisible();

    const cozinheira = await (await browser.newContext()).newPage();
    await entrar(cozinheira, "cozinheira");
    for (const caminho of ["/historico", `/historico/${salao}`]) {
      await cozinheira.goto(caminho);
      await expect(cozinheira.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
      await expect(cozinheira.locator("#lista-do-historico")).toHaveCount(0);
      await expect(cozinheira.getByTestId("gaveta-do-pedido")).toHaveCount(0);
      await expect(cozinheira.locator("body")).not.toContainText(`Salão ${MARCA}`);
    }
  });
});

test.describe("Autorizações em cartões com ação", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("cartões sem bolinha, abas com os números certos, um laranja só no que vence primeiro, a trava de 1 s e os mesmos corpos", async ({ page, browser }) => {
    await entrar(page, "gerente");
    await page.goto("/autorizacoes");
    await expect(page.locator("#lista-de-autorizacoes").or(page.getByTestId("lista-vazia"))).toBeVisible();
    const antes = { esperando: await numeroDaAba(page, "Esperando"), respondidos: await numeroDaAba(page, "Respondidos"), todos: await numeroDaAba(page, "Todos") };

    const [primeiro, segundo, terceiro] = await pedirAutorizacoes(browser, [
      { operacao: "sangria", valorCentavos: 1234 },
      { operacao: "suprimento", valorCentavos: 567 },
      { operacao: "sangria", valorCentavos: 890 },
    ]);
    // Um quarto pedido, criado depois dos três mas que vence antes deles (o caixa não escolhe o prazo; só no teste, direto no
    // banco, como a rota grava): a ordem é a de vencer, não a de chegar.
    const vencePrimeiro = Number(
      consultar(`INSERT INTO caixa_autorizacao_pedido (unidade_id, sessao_id, pedido_por, operacao, contexto, resumo, chave, expira_em)
        SELECT s.unidade_id, s.id, s.operador_id, 'sangria', '{"operacao": "sangria", "valorCentavos": 777}'::jsonb, 'Sangria de R$ 7,77',
          'tf-vence-${MARCA}-${Date.now()}', clock_timestamp() + interval '4 minutes'
        FROM caixa_sessao s WHERE s.fechada_em IS NULL AND s.operador_id = (SELECT id FROM usuario WHERE login = 'caixa') RETURNING id`),
    );
    expect(vencePrimeiro).toBeGreaterThan(terceiro!);
    await page.reload();
    const lista = page.locator("#lista-de-autorizacoes");
    await expect(page.getByTestId(`autorizacao-${vencePrimeiro}`)).toBeVisible();
    await expect(aba(page, "Esperando")).toHaveAttribute("aria-selected", "true");
    // Sem as bolinhas de antes (não depende do horarios.css).
    expect(await lista.evaluate((ul) => getComputedStyle(ul).listStyleType)).toBe("none");
    // Os números: os 4 novos esperam; nada mudou nos respondidos.
    await expect(aba(page, "Esperando").locator(".lp-contagem")).toHaveText(String(antes.esperando + 4));
    await expect(aba(page, "Respondidos").locator(".lp-contagem")).toHaveText(String(antes.respondidos));
    await expect(aba(page, "Todos").locator(".lp-contagem")).toHaveText(String(antes.todos + 4));
    // Ordem de vencer: o criado por último vem antes dos três.
    const ordem = await lista.locator(':scope > li[data-situacao="esperando"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")));
    const posicao = (id: number) => ordem.indexOf(`autorizacao-${id}`);
    expect(posicao(vencePrimeiro)).toBeGreaterThanOrEqual(0);
    expect(posicao(vencePrimeiro)).toBeLessThan(posicao(primeiro!));
    expect(posicao(primeiro!)).toBeLessThan(posicao(segundo!));
    expect(posicao(segundo!)).toBeLessThan(posicao(terceiro!));
    // Um laranja só, no primeiro cartão (o que vence primeiro). Decisão 0069: é uma sangria e o gerente pode recontar
    // envelopes, então ela chega sem o valor e o laranja é "Ver o valor" (Aprovar e Recusar só depois de ver).
    await expect(fortes(page)).toHaveCount(1);
    await expect(lista.locator(":scope > li").first().locator(".erp-botao--primario")).toHaveText("Ver o valor");
    await expect(page.getByTestId(`autorizacao-${vencePrimeiro}`)).not.toContainText("R$");
    await expect(page.getByTestId(`autorizacao-${vencePrimeiro}`).getByRole("button", { name: /^Aprovar/ })).toHaveCount(0);
    const cartao = page.getByTestId(`autorizacao-${segundo}`);
    // Decisão 0069: o suprimento também mexe no dinheiro da gaveta; para o gerente, sem o valor até "Ver o valor".
    await expect(cartao).toContainText("Suprimento");
    await expect(cartao).not.toContainText("R$");
    await page.getByTestId(`ver-valor-${segundo}`).click();
    await expect(cartao).toContainText("Suprimento de R$ 5,67");
    await expect(cartao).toContainText("Teste caixa no");
    await expect(cartao).toContainText("Vence às");
    await expect(cartao).toContainText("Esperando você");

    // Recusar: a mesma rota e o mesmo corpo de antes; o pedido passa para Respondidos e os números acompanham.
    const [pedido] = await Promise.all([
      page.waitForRequest((r) => r.url().endsWith("/api/caixa/autorizacoes/responder") && r.method() === "POST"),
      cartao.getByRole("button", { name: /^Recusar/ }).click(),
    ]);
    expect(pedido.postDataJSON()).toEqual({ id: segundo, aprovado: false });
    await expect(page.getByTestId("tela-de-autorizacoes").getByRole("status")).toHaveText(/^Recusado: Suprimento de R\$ 5,67 \(Teste caixa\)\.$/);
    await expect(page.getByTestId(`autorizacao-${segundo}`)).toHaveCount(0);
    await expect(aba(page, "Esperando").locator(".lp-contagem")).toHaveText(String(antes.esperando + 3));
    await expect(aba(page, "Respondidos").locator(".lp-contagem")).toHaveText(String(antes.respondidos + 1));
    await expect(aba(page, "Todos").locator(".lp-contagem")).toHaveText(String(antes.todos + 4));
    await expect(fortes(page)).toBeEnabled();

    // Aprovar o do laranja (o primeiro): mesmo corpo de antes. O de baixo sobe para o lugar dele com os botões travados por
    // 1 segundo (o toque rápido que ia no de cima não aprova o que subiu); depois destrava.
    const idDoForte = Number((await lista.locator(":scope > li").first().getAttribute("data-testid"))!.replace("autorizacao-", ""));
    // Primeiro "Ver o valor" (fica gravado no servidor); o valor aparece e o laranja vira "Aprovar".
    const [ver] = await Promise.all([
      page.waitForRequest((r) => r.url().endsWith("/api/caixa/autorizacoes/ver-valor") && r.method() === "POST"),
      fortes(page).click(),
    ]);
    expect(ver.postDataJSON()).toEqual({ id: idDoForte });
    await expect(page.getByTestId(`autorizacao-${idDoForte}`)).toContainText("Sangria de R$ 7,77");
    await expect(fortes(page)).toHaveText("Aprovar");
    const [aprovar] = await Promise.all([
      page.waitForRequest((r) => r.url().endsWith("/api/caixa/autorizacoes/responder") && r.method() === "POST"),
      fortes(page).click(),
    ]);
    expect(aprovar.postDataJSON()).toEqual({ id: idDoForte, aprovado: true });
    await expect(page.getByTestId(`autorizacao-${idDoForte}`)).toHaveCount(0);
    // O que subiu é a sangria de R$ 12,34, ainda sem o valor: o botão dela é "Ver o valor", travado por 1 segundo.
    const subiu = lista.locator(":scope > li").first();
    await expect(subiu.getByRole("button", { name: /^Ver o valor/ })).toBeDisabled();
    await expect(subiu.getByRole("button", { name: /^Ver o valor/ })).toBeEnabled({ timeout: 3000 });
    // Ainda um laranja só (agora no seguinte).
    await expect(fortes(page)).toHaveCount(1);
    await expect(page.getByTestId("tela-de-autorizacoes").getByRole("status")).toContainText("Aprovado:");

    // Respondidos: quem respondeu, a situação com a palavra e nenhum botão.
    await aba(page, "Respondidos").click();
    const respondido = page.getByTestId(`autorizacao-${segundo}`);
    await expect(respondido).toContainText("Recusada");
    await expect(respondido).toContainText("Respondido por Teste gerente.");
    await expect(respondido.getByRole("button")).toHaveCount(0);
    await expect(fortes(page)).toHaveCount(0);
    await semEstouroDeLargura(page);
  });

  test("carregando, erro com 'Tentar de novo' e a releitura que falha deixa a lista na tela", async ({ page }) => {
    await entrar(page, "gerente");
    await page.route("**/api/caixa/autorizacoes/pendentes", async (r) => {
      await new Promise((ok) => setTimeout(ok, 1500));
      await r.continue();
    });
    await page.goto("/autorizacoes");
    await expect(page.getByTestId("lista-carregando")).toBeVisible();
    await expect(page.getByTestId("lista-carregando")).toHaveCount(0);
    await page.unroute("**/api/caixa/autorizacoes/pendentes");

    await page.route("**/api/caixa/autorizacoes/pendentes", (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ erro: "falha", mensagem: "Falha de teste nas autorizações." }) }));
    await page.goto("/autorizacoes");
    await expect(page.getByTestId("lista-erro")).toContainText("Falha de teste nas autorizações.");
    await page.unroute("**/api/caixa/autorizacoes/pendentes");
    await page.getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.getByTestId("lista-erro")).toHaveCount(0);
    await expect(page.locator("#lista-de-autorizacoes")).toBeVisible();

    // A lista na tela e a releitura (a cada 5 s) falha: o aviso com "Tentar de novo", sem tirar a lista.
    await page.route("**/api/caixa/autorizacoes/pendentes", (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ erro: "falha", mensagem: "Falha na releitura." }) }));
    await expect(page.getByTestId("autorizacoes-releitura")).toContainText("Falha na releitura.", { timeout: 15_000 });
    await expect(page.locator("#lista-de-autorizacoes")).toBeVisible();
    await page.unroute("**/api/caixa/autorizacoes/pendentes");
    await page.getByTestId("autorizacoes-releitura").getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.getByTestId("autorizacoes-releitura")).toHaveCount(0);
  });

  test("celular: cartões com os botões de 48 px, um laranja só e sem rolagem de lado", async ({ browser }) => {
    await pedirAutorizacoes(browser, [{ operacao: "sangria", valorCentavos: 4321 }]);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await ctx.newPage();
    await entrar(page, "supervisor");
    await page.goto("/autorizacoes");
    await expect(page.getByRole("list", { name: /^Pedidos de autorização/ })).toBeVisible();
    await expect(fortes(page)).toHaveCount(1);
    const alturas = await page.locator("#lista-de-autorizacoes .aut-acoes .erp-botao").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    expect(alturas.length).toBeGreaterThan(0);
    for (const h of alturas) expect(h).toBeGreaterThanOrEqual(48);
    await semEstouroDeLargura(page);
    await ctx.close();
  });

  test("quem acompanha (administrador) vê sem botões; atendente, caixa e cozinheira recusados, e a API em 403", async ({ browser }) => {
    await pedirAutorizacoes(browser, [{ operacao: "suprimento", valorCentavos: 1111 }]);
    const adm = await (await browser.newContext()).newPage();
    await entrar(adm, "administrador", true);
    await adm.goto("/autorizacoes");
    await expect(adm.getByText("O caixa pede e quem libera (Supervisor, Sócio gerente, Gerente ou Programador) aprova ou recusa.", { exact: false })).toBeVisible();
    await expect(adm.locator('#lista-de-autorizacoes > li[data-situacao="esperando"]').first()).toContainText("Esperando resposta");
    await expect(adm.locator('[data-testid^="aprovar-"]')).toHaveCount(0);
    await expect(fortes(adm)).toHaveCount(0);

    for (const login of ["atendente", "caixa", "cozinheira"]) {
      const page = await (await browser.newContext()).newPage();
      await entrar(page, login);
      await page.goto("/autorizacoes");
      await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
      await expect(page.locator("#lista-de-autorizacoes")).toHaveCount(0);
      expect((await page.request.get("/api/caixa/autorizacoes/pendentes")).status(), login).toBe(403);
      expect((await page.request.post("/api/caixa/autorizacoes/responder", { data: { id: 1, aprovado: true } })).status(), login).toBe(403);
      await page.context().close();
    }
  });
});

test.describe("/gestao leva à tela Hoje", () => {
  test("gerente e supervisor caem na tela Hoje (o atalho instalado continua no escopo); o caixa continua recusado", async ({ browser, request }) => {
    for (const login of ["gerente", "supervisor"]) {
      const page = await (await browser.newContext()).newPage();
      await entrar(page, login);
      const r = await page.request.get("/gestao", { maxRedirects: 0 });
      expect(r.status(), login).toBe(307);
      expect(r.headers().location, login).toBe("/");
      await page.goto("/gestao");
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByTestId("tela-hoje")).toBeVisible();
      await expect(page.getByTestId("titulo-da-tela")).toHaveText("Hoje");
      await page.context().close();
    }
    // O atalho instalado da Gestão abre em /gestao, com o escopo "/": a tela Hoje está dentro dele.
    const manifesto = await (await request.get("/aplicativo/gestao/manifest.webmanifest")).json();
    expect(manifesto).toMatchObject({ start_url: "/gestao", scope: "/" });

    const caixa = await (await browser.newContext()).newPage();
    await entrar(caixa, "caixa");
    await caixa.goto("/gestao");
    await expect(caixa).toHaveURL(/\/gestao$/);
    await expect(caixa.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    await expect(caixa.getByTestId("tela-hoje")).toHaveCount(0);
  });
});
