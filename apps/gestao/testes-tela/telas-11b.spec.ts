import { expect, test, type Page } from "@playwright/test";
import { consultar, entrar, janelaEmGaveta, janelaSemEstouro, loginDoCargo, mostrarColuna, semEstouroDeLargura, sql } from "./ajudas";

// Parte 11b do layout novo (decisão 0042): Alterações de pedidos, Auditoria, Comunicados, Empresas e o Clube (prêmios e
// campanhas) na LISTA PADRÃO; Minha conta no modelo Configurações; Pacote contábil e Compras de materiais continuam (Contas ganhou tela na E21)
// "em construção". O que se confere: visões que somam, busca sem acento, chips, Colunas guardadas, gaveta pelo teclado,
// um laranja só, carregando e erro com "Tentar de novo", celular com cartões, e quem pode o quê (a tela recusa e a API
// responde 403). Só dados fictícios.

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

const SUFIXO = Math.random().toString(36).slice(2, 7).replace(/[0-9]/g, (c) => "qrstuvwxyz"[Number(c)]!);
const numero = async (page: Page, visao: RegExp) => Number(((await page.getByRole("tab", { name: visao }).textContent()) ?? "").replace(/\D/g, ""));
/** Botões fortes (laranja) à vista na tela. */
const fortes = (page: Page) => page.locator(".erp-botao--primario:visible, .lp-flutuante:visible");

/** A primeira leitura demora e falha; "Tentar de novo" lê de novo e mostra a lista. */
async function carregandoEErro(page: Page, caminho: string, api: string) {
  let falhar = true;
  await page.route(`**${api}`, async (rota) => {
    if (rota.request().method() !== "GET" || !falhar) return rota.fallback();
    await new Promise((r) => setTimeout(r, 600));
    await rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste ao ler a lista." }) });
  });
  await page.goto(caminho);
  await expect(page.getByTestId("lista-carregando")).toBeVisible();
  await expect(page.getByTestId("lista-erro")).toContainText("Falha de teste ao ler a lista.");
  falhar = false;
  await page.getByTestId("lista-erro").getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByTestId("lista-erro")).toHaveCount(0);
  await page.unroute(`**${api}`);
}

// ---------------------------------------------------------------- Alterações de pedidos

/** Alterações de mentira (a tela só lê): uma de cada motivo, uma que virou perda. */
const ALTERACOES = [
  { id: 9001, em: "2026-12-01T15:00:00.000Z", por: "Pessoa de Teste", pedidoId: 501, pedido: "Mesa 5", produto: "Pão de queijo", quantidade: 2, motivoTipo: "lancado_errado", motivo: "Lançou na mesa errada", materialServe: true, valorCentavos: 1200 },
  { id: 9002, em: "2026-12-01T16:00:00.000Z", por: "Pessoa de Teste", pedidoId: 502, pedido: "Balcão", produto: "Açaí 300 ml", quantidade: 1, motivoTipo: "cliente_trocou", motivo: "Cliente trocou", materialServe: false, valorCentavos: 1890 },
  { id: 9003, em: "2026-12-01T17:00:00.000Z", por: "Outra Pessoa", pedidoId: 503, pedido: "Mesa 2", produto: "Café expresso", quantidade: 1, motivoTipo: null, motivo: "Caiu no chão", materialServe: false, valorCentavos: 600 },
];

test.describe("Alterações de pedidos", () => {
  test("visões que somam, busca sem acento, chips, Colunas guardadas e o resumo", async ({ page }) => {
    const dias: string[] = [];
    await page.route("**/api/pedidos/alteracoes?*", async (rota) => {
      dias.push(new URL(rota.request().url()).searchParams.get("dias") ?? "");
      await rota.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ alteracoes: ALTERACOES, cortado: false }) });
    });
    await entrar(page, "gerente");
    await page.goto("/alteracoes");
    await expect(page.getByRole("heading", { level: 1, name: "Alterações de pedidos" })).toBeAttached();
    await expect(page.getByTestId("alteracao-9001")).toBeVisible();
    expect(await numero(page, /^Todas/)).toBe(3);
    expect((await numero(page, /^Lançado errado/)) + (await numero(page, /^Cliente trocou/)) + (await numero(page, /^Outro motivo/))).toBe(3);
    await expect(page.getByTestId("alteracoes-resumo")).toHaveText("3 alterações nos últimos 7 dias, R$ 36,90 em itens tirados; R$ 24,90 viraram perda.");
    // Busca sem acento.
    await page.getByLabel("Buscar alteração").fill("acai");
    await expect(page.locator("#lista-de-alteracoes tbody tr")).toHaveCount(1);
    await expect(page.getByTestId("alteracao-9002")).toBeVisible();
    await page.getByLabel("Buscar alteração").fill("");
    // Chip Estoque.
    await page.locator(".lp-barra").getByRole("button", { name: "Estoque", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Virou perda", exact: true }).click();
    await expect(page.locator("#lista-de-alteracoes tbody tr")).toHaveCount(2);
    expect(await numero(page, /^Todas/)).toBe(2);
    await page.getByRole("button", { name: "Estoque: Virou perda" }).click();
    await page.getByRole("menuitemradio", { name: "Voltou ou virou perda" }).click();
    // Chip Período: a mesma rota, com ?dias=.
    await page.locator(".lp-barra").getByRole("button", { name: "Período", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Últimos 30 dias" }).click();
    await expect(page.getByTestId("alteracoes-resumo")).toContainText("nos últimos 30 dias");
    expect(dias).toContain("30");
    // Visão e Colunas ficam guardadas neste aparelho.
    await page.getByRole("tab", { name: /^Outro motivo/ }).click();
    await page.getByRole("button", { name: "Colunas" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Motivo escrito" }).click();
    await page.keyboard.press("Escape");
    await page.reload();
    await expect(page.getByRole("tab", { name: /^Outro motivo/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("columnheader", { name: /^Motivo escrito/ })).toHaveCount(0);
    await expect(page.locator("#lista-de-alteracoes tbody tr")).toHaveCount(1);
    await mostrarColuna(page, "Motivo escrito");
    await semEstouroDeLargura(page);
  });

  test("carregando e erro com \"Tentar de novo\"", async ({ page }) => {
    await entrar(page, "gerente");
    await carregandoEErro(page, "/alteracoes", "/api/pedidos/alteracoes?*");
  });

  test("celular: cartões sem estouro", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/pedidos/alteracoes?*", (rota) => rota.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ alteracoes: ALTERACOES, cortado: false }) }));
    await entrar(page, "gerente");
    await page.goto("/alteracoes");
    await expect(page.locator("ul#lista-de-alteracoes")).toBeVisible();
    await expect(page.getByTestId("alteracao-9003")).toContainText("Caiu no chão");
    await semEstouroDeLargura(page);
  });

  test("atendente e supervisor: a tela recusa e a API responde 403", async ({ page }) => {
    for (const login of ["atendente", "supervisor"]) {
      await page.context().clearCookies();
      await entrar(page, login);
      await page.goto("/alteracoes");
      await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
      await expect(page.locator("#lista-de-alteracoes")).toHaveCount(0);
      expect((await page.request.get("/api/pedidos/alteracoes?dias=7")).status()).toBe(403);
    }
  });
});

// ---------------------------------------------------------------- Auditoria

test.describe("Auditoria", () => {
  test("visões pelo resultado, busca, filtro de ação e a gaveta do registro pelo teclado (só leitura)", async ({ page }) => {
    // Uma recusa conhecida: o atendente tenta abrir a auditoria pela API.
    await entrar(page, "atendente");
    expect((await page.request.get("/api/auditoria")).status()).toBe(403);
    await page.context().clearCookies();
    await entrar(page, "gerente");
    await page.goto("/auditoria");
    await expect(page.getByRole("heading", { level: 1, name: "Auditoria" })).toBeAttached();
    await expect(page.locator("#lista-da-auditoria tbody tr").first()).toBeVisible();
    // Visão Recusados: a rota recebe resultado=recusado.
    const pedido = page.waitForRequest((r) => r.url().includes("/api/auditoria?") && r.url().includes("resultado=recusado"));
    await page.getByRole("tab", { name: "Recusados" }).click();
    await pedido;
    const linhas = page.locator("#lista-da-auditoria tbody tr");
    await expect(linhas.first()).toHaveAttribute("data-resultado", "recusado");
    expect(new Set(await linhas.evaluateAll((l) => l.map((e) => e.getAttribute("data-resultado"))))).toEqual(new Set(["recusado"]));
    // Busca sem acento nos registros carregados.
    await page.getByLabel("Buscar nos registros carregados").fill("TESTE ATENDENTE");
    await expect(linhas.first()).toContainText("Teste atendente");
    await page.getByLabel("Buscar nos registros carregados").fill("");
    // Ação e período: a gaveta dos filtros; vale na rota.
    await page.getByTestId("filtros-da-auditoria").click();
    const filtros = page.getByTestId("gaveta-dos-filtros");
    await janelaEmGaveta(page, filtros);
    await filtros.getByLabel("Ação (nome exato, ex.: usuarios.gerenciar)").fill("auditoria.ver");
    const comAcao = page.waitForRequest((r) => r.url().includes("acao=auditoria.ver"));
    await filtros.getByRole("button", { name: "Filtrar" }).click();
    await comAcao;
    await expect(page.getByTestId("filtros-da-auditoria")).toHaveText("Filtro: ação auditoria.ver");
    await expect(linhas.first()).toContainText("auditoria.ver");
    expect(new Set(await linhas.locator("td:nth-child(3)").allTextContents())).toEqual(new Set(["auditoria.ver"]));
    // Enter no "quando" abre a gaveta do registro; Esc fecha e o foco volta.
    const abrir = linhas.first().getByRole("button", { name: /^Ver o registro de / });
    await abrir.focus();
    await page.keyboard.press("Enter");
    const gaveta = page.getByTestId("gaveta-do-registro");
    await janelaEmGaveta(page, gaveta);
    await expect(gaveta).toContainText("Só para ler");
    await expect(gaveta).toContainText("auditoria.ver");
    // Só leitura: nenhum campo, nada de apagar ou mudar.
    await expect(gaveta.locator("input, select, textarea")).toHaveCount(0);
    await expect(gaveta.getByRole("button", { name: /Apagar|Excluir|Editar|Salvar/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(gaveta).toHaveCount(0);
    await expect(abrir).toBeFocused();
    // Tirar o filtro volta a tudo.
    await page.getByRole("button", { name: "Tirar o filtro" }).click();
    await expect(page.getByTestId("filtros-da-auditoria")).toHaveText("Ação e período");
    await semEstouroDeLargura(page);
  });

  test("carregando e erro com \"Tentar de novo\"", async ({ page }) => {
    await entrar(page, "gerente");
    await carregandoEErro(page, "/auditoria", "/api/auditoria?*");
    await expect(page.locator("#lista-da-auditoria tbody tr").first()).toBeVisible();
  });

  test("celular: cartões e a gaveta como folha de baixo, com detalhe longo quebrando a linha", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // Um registro de mentira com detalhes longos (texto sem espaço e um objeto grande): a gaveta quebra a linha e rola
    // para baixo, nunca para o lado.
    const longo = "x".repeat(400);
    const registro = {
      id: 999999,
      ocorridoEm: "2026-12-01T15:00:00.000Z",
      usuarioId: null,
      usuarioNome: "Pessoa de Teste",
      acao: "cadastros.gerenciar",
      resultado: "permitido",
      alvoTipo: "produto",
      alvoId: 1,
      detalhes: { texto: longo, antes: { nome: longo, itens: Array.from({ length: 30 }, (_, i) => ({ id: i, nome: `item ${i} ${longo.slice(0, 60)}` })) } },
    };
    await page.route("**/api/auditoria?*", (rota) => rota.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([registro]) }));
    await entrar(page, "gerente");
    await page.goto("/auditoria");
    await expect(page.locator("ul#lista-da-auditoria")).toBeVisible();
    await page.locator("ul#lista-da-auditoria").getByRole("button", { name: /^Ver o registro de / }).first().click();
    const gaveta = page.getByTestId("gaveta-do-registro");
    await janelaEmGaveta(page, gaveta);
    await expect(gaveta.getByTestId("detalhes-do-registro")).toContainText("item 29");
    await janelaSemEstouro(page);
    await semEstouroDeLargura(page);
  });

  test("supervisor e caixa: a tela recusa e a API responde 403", async ({ page }) => {
    for (const login of ["supervisor", "caixa"]) {
      await page.context().clearCookies();
      await entrar(page, login);
      await page.goto("/auditoria");
      await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
      await expect(page.locator("#lista-da-auditoria")).toHaveCount(0);
      expect((await page.request.get("/api/auditoria?limite=5")).status()).toBe(403);
    }
  });
});

// ---------------------------------------------------------------- Comunicados

test.describe("Comunicados", () => {
  const URGENTE = `Câmara fria ${SUFIXO}: não abrir até o técnico chegar.`;
  const INFORMATIVO = `Aniversário ${SUFIXO}: bolo às 16h.`;

  test("visões que somam, chips, busca sem acento, gaveta de quem leu e um laranja só", async ({ page }) => {
    await entrar(page, "gerente");
    expect((await page.request.post("/api/comunicados", { data: { texto: URGENTE, cargos: ["cozinheira"], prioridade: "urgente" } })).status()).toBe(201);
    expect((await page.request.post("/api/comunicados", { data: { texto: INFORMATIVO, cargos: ["caixa", "atendente"], prioridade: "informativo" } })).status()).toBe(201);
    await page.goto("/comunicados");
    await expect(page.getByRole("heading", { level: 1, name: "Comunicados" })).toBeAttached();
    await expect(page.getByTestId("comunicado-enviado").first()).toBeVisible();
    expect(await numero(page, /^Todos \d/)).toBe((await numero(page, /^Esperando leitura/)) + (await numero(page, /^Todos leram/)));
    // Busca sem acento.
    await page.getByLabel("Buscar comunicado").fill(`camara fria ${SUFIXO}`);
    await expect(page.getByTestId("comunicado-enviado")).toHaveCount(1);
    await expect(page.getByTestId("comunicado-enviado")).toContainText("Urgente");
    await page.getByLabel("Buscar comunicado").fill(SUFIXO);
    await expect(page.getByTestId("comunicado-enviado")).toHaveCount(2);
    // Chip Prioridade e chip Para.
    await page.locator(".lp-barra").getByRole("button", { name: "Prioridade", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Informativo" }).click();
    await expect(page.getByTestId("comunicado-enviado")).toHaveCount(1);
    await expect(page.getByTestId("comunicado-enviado")).toContainText("Informativo");
    await page.getByRole("button", { name: "Prioridade: Informativo" }).click();
    await page.getByRole("menuitemradio", { name: "Todas as prioridades" }).click();
    await page.locator(".lp-barra").getByRole("button", { name: "Para", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Cozinheira" }).click();
    await expect(page.getByTestId("comunicado-enviado")).toHaveCount(1);
    await expect(page.getByTestId("comunicado-enviado")).toContainText("Câmara fria");
    // Um laranja só: o "Novo comunicado".
    await expect(fortes(page)).toHaveCount(1);
    await expect(fortes(page)).toHaveText(/Novo comunicado/);
    // A gaveta: o recado inteiro e quem leu, com a palavra.
    const abrir = page.getByTestId("comunicado-enviado").getByRole("button", { name: /^Ver o comunicado de / });
    await abrir.focus();
    await page.keyboard.press("Enter");
    const gaveta = page.getByTestId("gaveta-do-comunicado");
    await janelaEmGaveta(page, gaveta);
    await expect(gaveta).toContainText(URGENTE);
    await expect(gaveta).toContainText("Cozinheira");
    await expect(gaveta.getByTestId("quem-leu")).toContainText("Teste cozinheira");
    await expect(gaveta.getByTestId("quem-leu")).toContainText("Ainda não recebeu");
    await expect(gaveta.locator("input, select, textarea")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(gaveta).toHaveCount(0);
    await expect(abrir).toBeFocused();
    // Novo comunicado: com a gaveta aberta, o forte é o "Enviar comunicado".
    await page.getByRole("button", { name: "Novo comunicado" }).click();
    const novo = page.getByTestId("gaveta-novo-comunicado");
    await janelaEmGaveta(page, novo);
    await expect(fortes(page)).toHaveCount(1);
    await expect(fortes(page)).toHaveText(/Enviar comunicado/);
    // O servidor confere: sem cargo, recusa (a mensagem dele aparece na gaveta).
    await novo.getByLabel("Recado").fill(`Teste sem cargo ${SUFIXO}`);
    await novo.getByRole("button", { name: "Enviar comunicado" }).click();
    await expect(novo.locator(".lp-gaveta-erro .erp-aviso")).toBeVisible();
    expect(consultar(`SELECT count(*) FROM aviso WHERE texto = 'Teste sem cargo ${SUFIXO}'`)).toBe("0");
    await novo.getByLabel("Caixa", { exact: true }).check();
    await novo.getByRole("button", { name: "Enviar comunicado" }).click();
    await expect(novo).toHaveCount(0);
    await expect(page.getByTestId("aviso-rapido")).toContainText("Comunicado enviado.");
    // O aviso flutua embaixo da tela também com a página aberta direto (antes, sem estilo, saía no fim da página).
    await expect(page.getByTestId("aviso-rapido")).toHaveCSS("position", "fixed");
    await expect(page.getByTestId("aviso-rapido")).toBeInViewport();
    expect(consultar(`SELECT count(*) FROM aviso WHERE texto = 'Teste sem cargo ${SUFIXO}'`)).toBe("1");
    await semEstouroDeLargura(page);
  });

  test("carregando e erro com \"Tentar de novo\"", async ({ page }) => {
    await entrar(page, "gerente");
    await carregandoEErro(page, "/comunicados", "/api/comunicados");
    await expect(page.getByTestId("comunicado-enviado").first()).toBeVisible();
  });

  test("releitura que falha depois de enviar: a lista fica, com o aviso e \"Tentar de novo\"", async ({ page }) => {
    await entrar(page, "gerente");
    await page.goto("/comunicados");
    await expect(page.getByTestId("comunicado-enviado").first()).toBeVisible();
    let falhar = true;
    await page.route("**/api/comunicados", (rota) =>
      rota.request().method() === "GET" && falhar
        ? rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste ao reler." }) })
        : rota.fallback(),
    );
    await page.getByRole("button", { name: "Novo comunicado" }).click();
    const novo = page.getByTestId("gaveta-novo-comunicado");
    await novo.getByLabel("Recado").fill(`Releitura ${SUFIXO}`);
    await novo.getByLabel("Caixa", { exact: true }).check();
    await novo.getByRole("button", { name: "Enviar comunicado" }).click();
    await expect(page.getByTestId("aviso-rapido")).toContainText("Comunicado enviado.");
    await expect(page.getByTestId("erro-da-releitura")).toContainText("Falha de teste ao reler.");
    await expect(page.getByTestId("comunicado-enviado").first()).toBeVisible();
    falhar = false;
    await page.getByTestId("erro-da-releitura").getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.getByTestId("erro-da-releitura")).toHaveCount(0);
    await expect(page.getByTestId("comunicado-enviado").filter({ hasText: `Releitura ${SUFIXO}` })).toBeVisible();
  });

  test("celular: cartões, o \"+\" e a folha de baixo", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await entrar(page, "gerente");
    await page.goto("/comunicados");
    await expect(page.locator("ul#lista-de-comunicados")).toBeVisible();
    await expect(page.locator(".lp-flutuante")).toBeVisible();
    await semEstouroDeLargura(page);
    await page.locator(".lp-flutuante").click();
    await janelaEmGaveta(page, page.getByTestId("gaveta-novo-comunicado"));
    await janelaSemEstouro(page);
    await expect(page.locator(".lp-flutuante")).toHaveCount(0);
  });

  test("supervisor e caixa: a tela recusa e a API responde 403", async ({ page }) => {
    for (const login of ["supervisor", "caixa"]) {
      await page.context().clearCookies();
      await entrar(page, login);
      await page.goto("/comunicados");
      await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Novo comunicado" })).toHaveCount(0);
      expect((await page.request.get("/api/comunicados")).status()).toBe(403);
      expect((await page.request.post("/api/comunicados", { data: { texto: "Não pode", cargos: ["caixa"] } })).status()).toBe(403);
    }
  });
});

// ---------------------------------------------------------------- Empresas

/** Registra um pedido como o site registraria (pela função do banco). Empresa só com letras. */
function pedidoDoSite(empresa: string, servico = "coffee_break", dias = 12) {
  sql(`SELECT registrar_orcamento('teste-de-tela', '${servico}', NULL, current_date + ${dias}, '09:00', 25, 'na_empresa',
    NULL, '${empresa}', NULL, 'Pessoa de Teste', 'teste@exemplo.com.br', '32988880000',
    (SELECT texto FROM empresa_consentimento ORDER BY id DESC LIMIT 1), 2)`);
  return Number(consultar(`SELECT id FROM empresa_orcamento WHERE empresa = '${empresa}'`));
}

test.describe("Empresas", () => {
  test("visões que somam, chips, busca sem acento, Colunas guardadas e a gaveta", async ({ page }) => {
    const almoco = pedidoDoSite(`Construtora Ação ${SUFIXO}`, "almoco");
    const cafe = pedidoDoSite(`Escritório Lima ${SUFIXO}`, "coffee_break");
    await entrar(page, "gerente");
    await page.goto("/empresas");
    await expect(page.getByTestId(`orcamento-${almoco}`)).toBeVisible();
    const soma = await Promise.all(["Novo", "Em conversa", "Proposta enviada", "Fechado", "Perdido"].map((n) => numero(page, new RegExp(`^${n}\\s*\\d`))));
    expect(await numero(page, /^Todos/)).toBe(soma.reduce((a, b) => a + b, 0));
    // Busca sem acento.
    await page.getByLabel("Buscar pedido").fill(`construtora acao ${SUFIXO}`);
    await expect(page.locator("#orcamentos tbody tr")).toHaveCount(1);
    await page.getByLabel("Buscar pedido").fill(SUFIXO);
    await expect(page.locator("#orcamentos tbody tr")).toHaveCount(2);
    // Chip Serviço.
    await page.locator(".lp-barra").getByRole("button", { name: "Serviço", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Almoço" }).click();
    await expect(page.getByTestId(`orcamento-${almoco}`)).toBeVisible();
    await expect(page.getByTestId(`orcamento-${cafe}`)).toHaveCount(0);
    await page.getByRole("button", { name: "Serviço: Almoço" }).click();
    await page.getByRole("menuitemradio", { name: "Todos os serviços" }).click();
    // Colunas guardadas.
    await page.getByRole("button", { name: "Colunas" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Chegou em" }).click();
    await page.keyboard.press("Escape");
    await page.reload();
    await expect(page.getByTestId(`orcamento-${almoco}`)).toBeVisible();
    await expect(page.getByRole("columnheader", { name: /^Chegou em/ })).toHaveCount(0);
    await mostrarColuna(page, "Chegou em");
    // Gaveta pelo teclado; um laranja só (o "Mudar a situação" da gaveta).
    const abrir = page.getByRole("button", { name: `Ver o pedido de Construtora Ação ${SUFIXO}` });
    await abrir.focus();
    await page.keyboard.press("Enter");
    const gaveta = page.getByTestId("janela-orcamento");
    await janelaEmGaveta(page, gaveta);
    await expect(gaveta.getByTestId("detalhe-orcamento")).toBeVisible();
    await expect(fortes(page)).toHaveCount(1);
    await expect(fortes(page)).toHaveText(/Mudar a situação/);
    await page.keyboard.press("Escape");
    await expect(gaveta).toHaveCount(0);
    await expect(abrir).toBeFocused();
    await semEstouroDeLargura(page);
  });

  test("carregando e erro com \"Tentar de novo\"", async ({ page }) => {
    await entrar(page, "gerente");
    await carregandoEErro(page, "/empresas", "/api/empresas/orcamentos?*");
    await expect(page.locator("#orcamentos tbody tr").first()).toBeVisible();
  });

  test("celular: cartões e a folha de baixo", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await entrar(page, "gerente");
    await page.goto("/empresas");
    await expect(page.locator("ul#orcamentos")).toBeVisible();
    await page.locator("ul#orcamentos").getByRole("button", { name: /^Ver o pedido de / }).first().click();
    await janelaEmGaveta(page, page.getByTestId("janela-orcamento"));
    await expect(page.getByTestId("detalhe-orcamento")).toBeVisible();
    await janelaSemEstouro(page);
    await semEstouroDeLargura(page);
  });

  test("com mais de 500 pedidos: a visão pede a situação ao servidor e as visões ficam sem número", async ({ page }) => {
    const pedido = (id: number, situacao: string, empresa: string) => ({
      id,
      recebidoEm: "2026-12-01T15:00:00.000Z",
      servico: "coffee_break",
      pacote: null,
      dataEvento: "2026-12-20",
      pessoas: 20,
      empresa,
      situacao,
      prazoCurto: false,
    });
    const quinhentos = Array.from({ length: 500 }, (_, i) => pedido(800000 + i, "em_conversa", `Empresa Recente ${i}`));
    const situacoesPedidas: string[] = [];
    await page.route("**/api/empresas/orcamentos?*", (rota) => {
      const situacao = new URL(rota.request().url()).searchParams.get("situacao") ?? "";
      situacoesPedidas.push(situacao);
      const corpo = situacao === "todos" ? quinhentos : situacao === "novo" ? [pedido(700001, "novo", "Empresa Antiga Novo")] : [];
      return rota.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(corpo) });
    });
    await entrar(page, "gerente");
    await page.goto("/empresas");
    await expect(page.getByTestId("orcamento-800000")).toBeVisible();
    await expect(page.getByText(/São mais de 500 pedidos/)).toBeVisible();
    // Nenhum número enganoso nas visões.
    await expect(page.locator(".lp-visoes .lp-contagem")).toHaveCount(0);
    // O "Novo" antigo, fora dos 500 mais recentes, aparece na visão Novo (a rota recebe situacao=novo).
    await page.getByRole("tab", { name: "Novo" }).click();
    await expect(page.getByTestId("orcamento-700001")).toBeVisible();
    expect(situacoesPedidas).toContain("novo");
    await expect(page.getByRole("tab", { name: /^Novo/ }).locator(".lp-contagem")).toHaveText("1");
    await expect(page.locator(".lp-visoes .lp-contagem")).toHaveCount(1);
  });

  test("quem só vê (a rota diz podeMudar: false) não recebe o \"Mudar a situação\"", async ({ page }) => {
    const id = pedidoDoSite(`Empresa So Ver ${SUFIXO}`);
    // Nenhum cargo de hoje tem empresas.ver sem empresas.gerenciar: a resposta da rota é trocada no navegador (o servidor
    // continua recusando a gravação de quem não pode, conferido no teste de supervisor e caixa).
    await page.route("**/api/empresas/orcamento?id=*", async (rota) => {
      const resposta = await rota.fetch();
      const corpo = (await resposta.json()) as Record<string, unknown>;
      await rota.fulfill({ response: resposta, body: JSON.stringify({ ...corpo, podeMudar: false }) });
    });
    await entrar(page, "gerente");
    await page.goto("/empresas");
    await page.getByRole("button", { name: `Ver o pedido de Empresa So Ver ${SUFIXO}` }).click();
    const gaveta = page.getByTestId("janela-orcamento");
    await expect(gaveta.getByTestId("detalhe-orcamento")).toBeVisible();
    await expect(gaveta.getByTestId("mudar-situacao")).toHaveCount(0);
    await expect(gaveta.getByTestId("situacao")).toHaveCount(0);
    await expect(gaveta.locator("input, select, textarea")).toHaveCount(0);
    await expect(fortes(page)).toHaveCount(0);
    await expect(gaveta.locator(".janela__rodape").getByRole("button", { name: "Fechar" })).toBeVisible();
    expect(consultar(`SELECT count(*) FROM empresa_orcamento_situacao WHERE orcamento_id = ${id}`)).toBe("1");
  });

  test("supervisor e caixa: a tela recusa e a API responde 403 (ler e mudar)", async ({ page }) => {
    const id = pedidoDoSite(`Empresa Recusa ${SUFIXO}`);
    for (const login of ["supervisor", "caixa"]) {
      await page.context().clearCookies();
      await entrar(page, login);
      await page.goto("/empresas");
      await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
      expect((await page.request.get("/api/empresas/orcamentos?situacao=todos")).status()).toBe(403);
      expect((await page.request.post("/api/empresas/orcamento/situacao", { data: { id, situacao: "fechado", motivo: null } })).status()).toBe(403);
    }
    expect(consultar(`SELECT count(*) FROM empresa_orcamento_situacao WHERE orcamento_id = ${id}`)).toBe("1");
  });
});

// ---------------------------------------------------------------- Clube (prêmios e campanhas)

test.describe("Clube: prêmios e campanhas na lista padrão", () => {
  // Desde a parte 2 da decisão 0072, só os sócios (e o programador) mudam o Clube: entra o sócio gerente.
  const PREMIO_A = `Pão de queijo ${SUFIXO}`;
  const PREMIO_B = `Suco ${SUFIXO}`;

  test("prêmios: visões que somam, busca sem acento, Colunas guardadas e a gaveta", async ({ page }) => {
    await entrar(page, "gerente.geral", true);
    for (const nome of [PREMIO_A, PREMIO_B]) expect((await page.request.post("/api/clube/premios", { data: { nome, pontos: 80, descricao: "", produtoId: null } })).status()).toBeLessThan(300);
    await page.goto("/clube");
    await page.getByRole("tab", { name: "Pontos e prêmios" }).click();
    await expect(page.getByTestId(`premio-${PREMIO_A}`)).toBeVisible();
    expect(await numero(page, /^Todos/)).toBe((await numero(page, /^Ativos/)) + (await numero(page, /^Desativados/)));
    await page.getByLabel("Buscar prêmio").fill(`pao de queijo ${SUFIXO}`);
    await expect(page.locator("#lista-de-premios tbody tr")).toHaveCount(1);
    await page.getByLabel("Buscar prêmio").fill("");
    // Um laranja só na aba: o "Adicionar prêmio" (o "Salvar pontos" é secundário).
    await expect(fortes(page)).toHaveCount(1);
    await expect(fortes(page)).toHaveText(/Adicionar prêmio/);
    // Colunas guardadas.
    await page.getByRole("button", { name: "Colunas" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Produto" }).click();
    await page.keyboard.press("Escape");
    await page.reload();
    await page.getByRole("tab", { name: "Pontos e prêmios" }).click();
    await expect(page.getByTestId(`premio-${PREMIO_A}`)).toBeVisible();
    await expect(page.getByRole("columnheader", { name: /^Produto/ })).toHaveCount(0);
    await mostrarColuna(page, "Produto");
    // A gaveta pelo teclado; com ela aberta, o forte é o Salvar dela.
    const abrir = page.getByRole("button", { name: `Editar ${PREMIO_A}` });
    await abrir.focus();
    await page.keyboard.press("Enter");
    const gaveta = page.getByRole("dialog", { name: `Editar ${PREMIO_A}` });
    await janelaEmGaveta(page, gaveta);
    await expect(fortes(page)).toHaveCount(1);
    await expect(fortes(page)).toHaveText(/Salvar alteração/);
    await page.keyboard.press("Escape");
    await expect(gaveta).toHaveCount(0);
    await expect(abrir).toBeFocused();
  });

  test("carregando e erro com \"Tentar de novo\"", async ({ page }) => {
    await entrar(page, "gerente.geral", true);
    await carregandoEErro(page, "/clube", "/api/clube");
    await expect(page.getByTestId("aba-desconto")).toBeVisible();
  });

  test("celular: prêmios e campanhas em cartões, sem estouro", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await entrar(page, "gerente.geral", true);
    await page.goto("/clube");
    await page.getByRole("tab", { name: "Pontos e prêmios" }).click();
    await expect(page.locator("ul#lista-de-premios")).toBeVisible();
    await semEstouroDeLargura(page);
    await page.locator("ul#lista-de-premios").getByRole("button", { name: `Editar ${PREMIO_A}` }).click();
    await janelaEmGaveta(page, page.getByRole("dialog", { name: `Editar ${PREMIO_A}` }));
    await janelaSemEstouro(page);
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: "Campanhas" }).click();
    await semEstouroDeLargura(page);
  });

  test("atendente: a tela recusa e as gravações do Clube respondem 403", async ({ page }) => {
    await entrar(page, "atendente");
    await page.goto("/clube");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    await expect(page.locator("#lista-de-premios")).toHaveCount(0);
    expect((await page.request.post("/api/clube/premios", { data: { nome: "Não pode", pontos: 10, descricao: "", produtoId: null } })).status()).toBe(403);
    expect((await page.request.post("/api/clube/campanhas/cancelar", { data: { id: 1, motivo: "Não pode" } })).status()).toBe(403);
  });
});

// ---------------------------------------------------------------- Minha conta (modelo Configurações)

test.describe("Minha conta", () => {
  test("blocos de configurações: seus dados e o código, para qualquer cargo", async ({ page }) => {
    await entrar(page, "cozinheira");
    await page.goto("/minha-conta");
    await expect(page.getByRole("heading", { level: 1, name: "Minha conta" })).toBeAttached();
    const dados = page.getByTestId("bloco-dados");
    await expect(dados).toContainText("cozinheira");
    await expect(dados).toContainText("Cozinheira");
    await expect(page.getByTestId("bloco-codigo")).toContainText("tablet da cozinha");
    await expect(page.getByTestId("bloco-codigo").getByLabel("Novo código de 4 números")).toBeVisible();
    // Um laranja só: o "Trocar meu código".
    await expect(fortes(page)).toHaveCount(1);
    await expect(fortes(page)).toHaveText(/Trocar meu código/);
  });

  test("erro ao ler as compras tem \"Tentar de novo\"", async ({ page }) => {
    let falhar = true;
    await page.route("**/api/minha-conta/extrato", (rota) =>
      falhar ? rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste ao ler as compras." }) }) : rota.fallback(),
    );
    await entrar(page, "gerente");
    await page.goto("/minha-conta");
    await expect(page.getByTestId("minha-conta-erro")).toContainText("Falha de teste ao ler as compras.");
    falhar = false;
    await page.getByTestId("minha-conta-erro").getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.getByTestId("minha-conta-erro")).toHaveCount(0);
  });

  test("celular: um bloco embaixo do outro, sem estouro", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await entrar(page, "caixa");
    await page.goto("/minha-conta");
    const bloco = page.getByTestId("bloco-codigo");
    await expect(bloco).toBeVisible();
    const [texto, campo] = await Promise.all([bloco.locator(".cfg-bloco__texto").boundingBox(), bloco.locator(".cfg-bloco__campo").boundingBox()]);
    expect(campo!.y).toBeGreaterThanOrEqual(texto!.y + texto!.height - 1);
    await semEstouroDeLargura(page);
  });
});

// ---------------------------------------------------------------- telas ainda em construção

test("Pacote contábil e Compras de materiais continuam em construção, com a mesma permissão (Contas é da E21: financeiro.spec.ts)", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  for (const [caminho, titulo, etapa] of [
    ["/financeiro/contabil", "Pacote contábil", "E21"],
    ["/estoque/materiais", "Compras de materiais", "E10"],
  ] as const) {
    await page.goto(caminho);
    await expect(page.getByRole("heading", { level: 1, name: titulo })).toBeAttached();
    await expect(page.getByText(`Esta tela chega na etapa ${etapa}.`)).toBeVisible();
  }
  // O gerente (não sócio) não abre o financeiro (decisão 0041).
  await page.context().clearCookies();
  await entrar(page, "gerente");
  await page.goto("/financeiro");
  await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
});
