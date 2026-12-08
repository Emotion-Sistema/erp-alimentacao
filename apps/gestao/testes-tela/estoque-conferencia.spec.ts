import { expect, test, type Page, type Route } from "@playwright/test";
import { entrar, semEstouroDeLargura, sql } from "./ajudas";

/**
 * Conferência final do layout novo nas telas do Estoque (decisão 0042, "Conferência final — Estoque"). Só layout e
 * estados: as regras, as rotas e os corpos são os de sempre (os testes `estoque`, `reposicao`, `etiqueta`, `validade` e
 * `ajuda-nos-campos` continuam valendo para o que a tela faz).
 * - Estoque da cozinha e do salão: carregando com o esqueleto, erro com "Tentar de novo" e vazio com o próximo passo.
 * - Contagem: um laranja só ("Contar hoje" na cozinha ou, com itens marcados, "Começar a contar"; na tela de contar,
 *   "Fechar e acertar o estoque"), os itens para contar em pílulas de borda fina (sem a peça da tela de horários), os
 *   campos na largura certa e a lista com "Tentar de novo".
 * - Dar entrada (no estoque e nas Compras): um laranja só, no resumo fixo; os itens sem cartão dentro de cartão; os
 *   campos na largura certa; carregando e erro das listas com "Tentar de novo"; gravar continua igual.
 * - Custos do estoque: um nome só, a área em pílulas, carregando e erro de cada bloco com "Tentar de novo" (e sem ele
 *   quando o servidor recusa por permissão) e o detalhe com a frase quando não há perda.
 * Só dados fictícios.
 */
test.describe.configure({ mode: "serial" });

const SUFIXO = Math.random().toString(36).slice(2, 9).replace(/[0-9]/g, (c) => "qrstuvwxyz"[Number(c)]!);
const ITEM = `Pimenta conferência ${SUFIXO}`;
const FORNECEDOR = `Empório conferência ${SUFIXO}`;

/** Botões fortes (laranja) à vista na tela. */
const fortes = (page: Page) => page.locator(".erp-botao--primario:visible");
const falha = (mensagem: string, status = 500) => ({ status, contentType: "application/json", body: JSON.stringify({ mensagem }) });
const caminho = (p: string) => (u: URL) => u.pathname === p;

test.beforeAll(() => {
  sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque) VALUES ('${ITEM}', 'g', 'kg', 'cozinha')`);
  sql(`INSERT INTO fornecedor (nome) VALUES ('${FORNECEDOR}')`);
});

test("estoque da cozinha e do salão: carregando com o esqueleto, erro com Tentar de novo e vazio com o próximo passo", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");

  // A primeira leitura demora (esqueleto) e falha (erro); "Tentar de novo" lê de novo e a lista aparece.
  let soltar: () => void = () => undefined;
  const presa = new Promise<void>((r) => (soltar = r));
  // Toda leitura falha até o "Tentar de novo": o esqueleto aparece antes de a leitura sair, e ela pode chegar à rota só
  // depois de "soltar" (com a máquina carregada isso acontece; antes o teste já a deixava passar e o erro nunca aparecia).
  let modo: "presa" | "falha" | "normal" = "presa";
  await page.route(caminho("/api/estoque"), async (rota: Route) => {
    if (modo === "normal") return rota.continue();
    await presa;
    return rota.fulfill(falha("Falha de teste ao ler o estoque."));
  });
  await page.goto("/estoque");
  const carregando = page.getByTestId("lista-carregando");
  await expect(carregando).toContainText("Carregando o estoque...");
  await expect(carregando.locator(".lp-esqueleto")).toHaveCount(3);
  modo = "falha";
  soltar();
  const erro = page.getByTestId("lista-erro");
  await expect(erro).toContainText("Falha de teste ao ler o estoque.");
  modo = "normal";
  await erro.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByTestId("itens-do-estoque")).toBeVisible();
  await expect(page.getByTestId("lista-erro")).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // Vazio: o próximo passo é cadastrar os ingredientes da área (o gerente cadastra: o caminho para Ingredientes).
  await page.route(caminho("/api/estoque"), (rota) => rota.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await page.goto("/estoque");
  const vazio = page.getByTestId("lista-vazia");
  await expect(vazio).toContainText("Ainda não há itens desta área no cadastro. Cadastre os ingredientes da área e depois dê entrada no que chegou.");
  await expect(vazio.getByRole("link", { name: "Abrir Ingredientes" })).toHaveAttribute("href", "/cadastros");
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // O salão também: erro com "Tentar de novo".
  let falhar = true;
  await page.route(caminho("/api/estoque"), (rota) => (falhar ? rota.fulfill(falha("Falha de teste ao ler o salão.")) : rota.continue()));
  await page.goto("/estoque/salao");
  await expect(page.getByTestId("lista-erro")).toContainText("Falha de teste ao ler o salão.");
  falhar = false;
  await page.getByTestId("lista-erro").getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByTestId("itens-do-estoque")).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // Quem não cadastra (a cozinheira) vê a quem pedir, sem o caminho para Ingredientes.
  await page.context().clearCookies();
  await entrar(page, "cozinheira");
  await page.route(caminho("/api/estoque"), (rota) => rota.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await page.goto("/estoque");
  await expect(page.getByTestId("lista-vazia")).toContainText("Peça ao gerente para cadastrar os ingredientes da área.");
  await expect(page.getByRole("link", { name: "Abrir Ingredientes" })).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // Recusa por permissão: a mensagem do servidor, sem "Tentar de novo" (ler de novo não muda nada).
  await page.route(caminho("/api/estoque"), (rota) => rota.fulfill(falha("Seu cargo não permite esta ação.", 403)));
  await page.goto("/estoque");
  await expect(page.getByTestId("lista-erro")).toContainText("Seu cargo não permite esta ação.");
  await expect(page.getByTestId("lista-erro").getByRole("button", { name: "Tentar de novo" })).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("contagem: um laranja só, itens para contar de borda fina, campos na largura certa e a lista com Tentar de novo", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");
  await page.goto("/estoque");
  await page.getByRole("tab", { name: "Contagem" }).click();
  const rapida = page.getByTestId("contagem-rapida");
  await expect(rapida.getByRole("button", { name: "Contar hoje: Alimentos da cozinha" })).toBeVisible();
  // Uma área só (a cozinha): o forte é o "Contar hoje"; o "Começar a contar 0 itens" fica claro.
  await expect(fortes(page)).toHaveCount(1);
  await expect(fortes(page)).toHaveText("Contar hoje: Alimentos da cozinha");
  await expect(page.getByRole("button", { name: "Começar a contar 0 itens" })).toHaveClass(/erp-botao--secundario/);

  // Os itens para contar: pílulas de borda fina, sem a peça da tela de horários; os campos na largura certa.
  await expect(page.locator(".hor-escolha, .hor-escolhas")).toHaveCount(0);
  const busca = page.getByLabel("Buscar item para contar");
  await busca.fill(ITEM);
  await expect(page.locator(".est-escolha", { hasText: ITEM })).toHaveCSS("border-top-width", "1px");
  expect((await busca.boundingBox())!.width).toBeLessThan(400);
  expect((await page.getByLabel("Motivo da contagem").boundingBox())!.width).toBeLessThan(560);

  // Marcou um item: o forte passa a ser o "Começar a contar" e o "Contar hoje" fica claro.
  await page.getByRole("checkbox", { name: ITEM, exact: true }).check();
  await expect(page.locator(".est-escolha", { hasText: ITEM })).toHaveCSS("border-top-width", "1px");
  await expect(fortes(page)).toHaveCount(1);
  await expect(fortes(page)).toHaveText("Começar a contar 1 item");
  await expect(rapida.getByRole("button", { name: "Contar hoje: Alimentos da cozinha" })).toHaveClass(/erp-botao--secundario/);

  // Tela de contar: o forte é o "Fechar e acertar o estoque"; o Gravar de cada linha é claro. Continua cega.
  await page.getByRole("button", { name: "Começar a contar 1 item" }).click();
  const tela = page.getByTestId("tela-de-contar");
  await expect(tela.getByTestId("situacao-da-contagem")).toHaveText("Aberta");
  await expect(tela).not.toContainText("esperava");
  await expect(fortes(page)).toHaveCount(1);
  await expect(fortes(page)).toHaveText("Fechar e acertar o estoque");
  const gravar = tela.getByRole("button", { name: new RegExp(`^Gravar ${ITEM}`) });
  expect(await gravar.count()).toBeGreaterThan(0);
  for (const b of await gravar.all()) await expect(b).toHaveClass(/erp-botao--secundario/);
  // Cancelando, o forte é o da confirmação (vermelho): nenhum laranja.
  await tela.getByRole("button", { name: "Cancelar a contagem" }).click();
  await expect(fortes(page)).toHaveCount(0);
  await tela.getByLabel("Por que cancelar").fill("Teste da conferência do layout (fictício)");
  await tela.locator("form").getByRole("button", { name: "Cancelar a contagem" }).click();
  await expect(tela.getByTestId("situacao-da-contagem")).toHaveText("Cancelada");
  await tela.getByRole("button", { name: "Voltar para as contagens" }).click();
  // A escolha volta ao começo (nada marcado), como antes.
  await expect(page.getByRole("button", { name: "Começar a contar 0 itens" })).toBeVisible();
  await expect(fortes(page)).toHaveText("Contar hoje: Alimentos da cozinha");
  await expect(page.getByTestId("lista-de-contagens")).toContainText("Cancelada");

  // Celular: sem rolagem para o lado.
  await page.setViewportSize({ width: 390, height: 844 });
  await semEstouroDeLargura(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Salão: três áreas, nenhuma é a principal (nenhum laranja até marcar um item).
  await page.goto("/estoque/salao");
  await page.getByRole("tab", { name: "Contagem" }).click();
  await expect(page.getByLabel("Buscar item para contar")).toBeVisible();
  await expect(page.getByTestId("contagem-rapida").getByRole("button", { name: /^Contar hoje/ })).toHaveCount(3);
  await expect(fortes(page)).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Refrigerante lata", exact: true }).check();
  await expect(fortes(page)).toHaveCount(1);
  await expect(fortes(page)).toHaveText("Começar a contar 1 item");

  // A lista das contagens: carregando dentro do bloco (sem outro cartão) e erro com "Tentar de novo".
  let soltar: () => void = () => undefined;
  const presa = new Promise<void>((r) => (soltar = r));
  let falhar = true;
  const daLista = /\/api\/estoque\/contagens\?limite=30$/;
  await page.route(daLista, async (rota) => {
    if (!falhar) return rota.continue();
    await presa;
    return rota.fulfill(falha("Falha de teste ao ler as contagens."));
  });
  await page.goto("/estoque");
  await page.getByRole("tab", { name: "Contagem" }).click();
  const blocoDaLista = page.locator("section", { has: page.getByRole("heading", { name: "Contagens", exact: true }) });
  const carregandoLista = blocoDaLista.getByTestId("lista-carregando");
  await expect(carregandoLista).toContainText("Carregando as contagens...");
  await expect(carregandoLista).toHaveCSS("box-shadow", "none");
  await expect(carregandoLista).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  soltar();
  const erro = page.getByTestId("lista-erro");
  await expect(erro).toContainText("Falha de teste ao ler as contagens.");
  falhar = false;
  await erro.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByTestId("lista-de-contagens")).toContainText("Cancelada");
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("dar entrada: um laranja só no resumo, itens sem cartão dentro de cartão, campos na largura certa e as listas com Tentar de novo", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");

  // Sem a lista de ingredientes não dá para lançar: erro com "Tentar de novo"; depois, o formulário.
  let falhar = true;
  await page.route(caminho("/api/cadastros/ingredientes"), (rota) => (falhar ? rota.fulfill(falha("Falha de teste ao ler os ingredientes.")) : rota.continue()));
  await page.goto("/estoque");
  await page.getByRole("tab", { name: "Dar entrada" }).click();
  const erro = page.getByTestId("lista-erro");
  await expect(erro).toContainText("Falha de teste ao ler os ingredientes.");
  await expect(page.getByTestId("form-entrada")).toHaveCount(0);
  falhar = false;
  await erro.getByRole("button", { name: "Tentar de novo" }).click();
  const form = page.getByTestId("form-entrada");
  await expect(form).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // Um laranja só: o "Dar entrada em 1 item", no resumo fixo à direita.
  const resumo = page.getByRole("complementary", { name: "Para dar entrada" });
  await expect(fortes(page)).toHaveCount(1);
  await expect(resumo.getByRole("button", { name: "Dar entrada em 1 item" })).toHaveClass(/erp-botao--primario/);
  const blocos = (await form.locator(".est-entrada__blocos").boundingBox())!;
  expect((await resumo.boundingBox())!.x).toBeGreaterThan(blocos.x + blocos.width - 1);

  // Sem cartão dentro de cartão: cada item é uma parte do bloco (sem fundo nem sombra), com uma linha fina entre eles.
  const item1 = page.getByTestId("linha-da-entrada-1");
  await expect(item1).toHaveCSS("box-shadow", "none");
  await expect(item1).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(form.locator(".hor-secao .hor-secao, .hor-secao .est-linha")).toHaveCount(0);
  await page.getByRole("button", { name: "Adicionar outro item" }).click();
  await expect(page.getByTestId("linha-da-entrada-2")).toHaveCSS("border-top-width", "1px");
  await expect(page.getByTestId("linha-da-entrada-2")).toHaveCSS("box-shadow", "none");
  await expect(fortes(page)).toHaveCount(1);
  await expect(fortes(page)).toHaveText("Dar entrada em 2 itens");
  await expect(resumo).toContainText("2 itens");
  await page.getByRole("button", { name: "Tirar o item 2" }).click();
  await expect(page.getByTestId("linha-da-entrada-2")).toHaveCount(0);

  // Campos na largura certa (não a largura toda).
  const largura = async (rotulo: string) => (await item1.getByLabel(rotulo, { exact: true }).boundingBox())!.width;
  expect(await largura("Quantidade")).toBeLessThan(180);
  expect(await largura("Valor pago (R$)")).toBeLessThan(180);
  expect(await largura("Ingrediente")).toBeLessThanOrEqual(420);
  expect(await largura("Área")).toBeLessThan(260);
  expect((await form.getByLabel("Fornecedor", { exact: true }).boundingBox())!.width).toBeLessThanOrEqual(420);

  // Gravar continua igual; o resumo só repete a escolha.
  await form.getByLabel("Fornecedor", { exact: true }).selectOption({ label: FORNECEDOR });
  await form.getByLabel("Número da nota", { exact: true }).fill("C-77");
  await item1.getByLabel("Ingrediente", { exact: true }).selectOption({ label: ITEM });
  await item1.getByLabel("Quantidade", { exact: true }).fill("1");
  await expect(resumo).toContainText(FORNECEDOR);
  await expect(resumo).toContainText("Nº C-77");
  await expect(resumo).toContainText("1 item");
  await resumo.getByRole("button", { name: "Dar entrada em 1 item" }).click();
  await expect(page.getByTestId("entrada-gravada")).toHaveText("Entrada gravada: 1 item.");
  await expect(fortes(page)).toHaveCount(1);
  await expect(fortes(page)).toHaveText("Dar entrada em outra compra");

  // Compras do estoque: a mesma aba, um laranja só.
  await page.goto("/estoque/compras");
  await page.getByRole("tab", { name: "Dar entrada" }).click();
  await expect(page.getByTestId("form-entrada")).toBeVisible();
  await expect(fortes(page)).toHaveCount(1);
  await expect(fortes(page)).toHaveText("Dar entrada em 1 item");

  // Celular: o resumo desce para depois dos itens, sem rolagem para o lado, com o botão na largura toda.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("form-entrada")).toBeVisible();
  await semEstouroDeLargura(page);
  const noCelular = page.getByRole("complementary", { name: "Para dar entrada" });
  const itens = (await page.getByTestId("linha-da-entrada-1").boundingBox())!;
  expect((await noCelular.boundingBox())!.y).toBeGreaterThan(itens.y);
  expect((await noCelular.getByRole("button", { name: "Dar entrada em 1 item" }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test("dar entrada: sem a lista de fornecedores ainda dá para lançar; com a releitura do estoque falhando, o erro aparece e a tela fica", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");

  // A lista de fornecedores falha: o formulário abre (o fornecedor é opcional) e o aviso com "Tentar de novo" fica no campo.
  let falharFornecedores = true;
  await page.route(caminho("/api/cadastros/fornecedores"), (rota) => (falharFornecedores ? rota.fulfill(falha("Falha de teste ao ler os fornecedores.")) : rota.continue()));
  await page.goto("/estoque");
  await page.getByRole("tab", { name: "Dar entrada" }).click();
  const form = page.getByTestId("form-entrada");
  await expect(form).toBeVisible();
  const aviso = form.getByTestId("erro-dos-fornecedores");
  await expect(aviso).toContainText("Falha de teste ao ler os fornecedores.");
  await expect(aviso).toContainText("Dá para dar entrada sem fornecedor.");
  await expect(form.getByLabel("Fornecedor", { exact: true }).locator("option")).toHaveText(["Sem fornecedor"]);

  // Lança sem fornecedor; a releitura do estoque depois de gravar falha: o erro aparece em cima, com "Tentar de novo",
  // e a tela continua (o aviso da entrada gravada, as abas e a foto da nota).
  const item1 = page.getByTestId("linha-da-entrada-1");
  await item1.getByLabel("Ingrediente", { exact: true }).selectOption({ label: ITEM });
  await item1.getByLabel("Quantidade", { exact: true }).fill("1");
  let falharEstoque = true;
  await page.route(caminho("/api/estoque"), (rota) => (falharEstoque ? rota.fulfill(falha("Falha de teste ao reler o estoque.")) : rota.continue()));
  await page.getByRole("button", { name: "Dar entrada em 1 item" }).click();
  await expect(page.getByTestId("entrada-gravada")).toHaveText("Entrada gravada: 1 item.");
  const erro = page.getByTestId("lista-erro");
  await expect(erro).toContainText("Falha de teste ao reler o estoque.");
  await expect(page.getByRole("tab", { name: "Dar entrada" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Foto da nota")).toBeVisible();
  falharEstoque = false;
  await erro.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByTestId("lista-erro")).toHaveCount(0);
  await expect(page.getByTestId("entrada-gravada")).toBeVisible();

  // Na próxima compra, "Tentar de novo" lê a lista de fornecedores e o aviso some.
  await page.getByRole("button", { name: "Dar entrada em outra compra" }).click();
  falharFornecedores = false;
  await form.getByTestId("erro-dos-fornecedores").getByRole("button", { name: "Tentar de novo" }).click();
  await expect(form.getByTestId("erro-dos-fornecedores")).toHaveCount(0);
  await expect(form.getByLabel("Fornecedor", { exact: true }).locator("option", { hasText: FORNECEDOR })).toHaveCount(1);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("custos do estoque: um nome só, a área em pílulas, carregando e erro de cada bloco e o detalhe com a frase", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");
  await page.goto("/estoque/custos");
  await expect(page.getByTestId("numero-perdas")).toBeVisible();
  // Um nome só: o do menu, no topo e no título (o título fica para o leitor de tela).
  await expect(page.getByTestId("titulo-da-tela")).toHaveText("Custos do estoque");
  await expect(page.getByRole("heading", { level: 1, name: "Custos do estoque" })).toHaveCount(1);
  await expect(page.locator("body")).not.toContainText("Custos da área");
  // Nenhum botão forte no painel.
  await expect(fortes(page)).toHaveCount(0);

  // A área em pílulas, como o período (nada de campo de formulário).
  const areas = page.getByRole("navigation", { name: "Área" });
  await expect(areas.getByRole("button", { name: "Todas as áreas" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".pn__filtros select")).toHaveCount(0);
  const daCafeteria = page.waitForRequest((r) => r.url().includes("/api/estoque/relatorios/perdas") && r.url().includes("area=cafeteria"));
  await areas.getByRole("button", { name: "Cafeteria", exact: true }).click();
  await daCafeteria;
  await expect(areas.getByRole("button", { name: "Cafeteria", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("numero-perdas")).toBeVisible();

  // Detalhe de um período sem perda: a frase em "Por motivo" e em "Por item"; a gaveta com o mesmo nome da tela.
  await page.locator('.pn-periodo[data-periodo="personalizado"]').click();
  const janela = page.getByTestId("janela-personalizado");
  await expect(janela).toContainText("Custos do estoque");
  await janela.getByLabel("De", { exact: true }).fill("2021-01-01");
  await janela.getByLabel("Até", { exact: true }).fill("2021-01-31");
  await janela.getByRole("button", { name: "Ver o período" }).click();
  await expect(page.getByTestId("intervalo")).toHaveText("01/01 a 31/01/2021");
  await page.locator('.pn-numero[data-numero="perdas"] button').click();
  const detalhe = page.getByTestId("detalhe");
  await expect(detalhe).toContainText("Custos do estoque, 01/01 a 31/01/2021");
  await expect(detalhe.getByTestId("detalhe-por-motivo")).toContainText("Nenhuma perda no período.");
  await expect(detalhe.getByTestId("detalhe-por-item")).toContainText("Nenhuma perda no período.");
  await page.keyboard.press("Escape");
  await expect(detalhe).toBeHidden();

  // Carregando: o esqueleto nos números e em cada bloco (sem virar outro cartão dentro do bloco).
  let soltar: () => void = () => undefined;
  const presa = new Promise<void>((r) => (soltar = r));
  const relatorios = (u: URL) => u.pathname.startsWith("/api/estoque/relatorios/");
  await page.route(relatorios, async (rota) => {
    await presa;
    await rota.continue();
  });
  await page.goto("/estoque/custos");
  await expect(page.getByText("Carregando os números do período...")).toBeVisible();
  const carregandoPerdas = page.getByTestId("relatorio-perdas").getByTestId("lista-carregando");
  await expect(carregandoPerdas).toContainText("Carregando as perdas...");
  await expect(carregandoPerdas).toHaveCSS("box-shadow", "none");
  await expect(page.getByTestId("relatorio-valor").getByTestId("lista-carregando")).toBeVisible();
  soltar();
  await expect(page.getByTestId("numero-perdas")).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // Erro de um bloco: "Tentar de novo" lê de novo.
  let falhar = true;
  await page.route(caminho("/api/estoque/relatorios/perdas"), (rota) => (falhar ? rota.fulfill(falha("Falha de teste ao ler as perdas.")) : rota.continue()));
  await page.goto("/estoque/custos");
  const perdas = page.getByTestId("relatorio-perdas");
  await expect(perdas.getByTestId("lista-erro")).toContainText("Falha de teste ao ler as perdas.");
  falhar = false;
  await perdas.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(perdas.getByTestId("lista-erro")).toHaveCount(0);
  await expect(page.getByTestId("numero-perdas")).toHaveText(/^R\$ /);
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // Recusa por permissão: a mensagem do servidor, sem "Tentar de novo" (ler de novo não muda nada).
  await page.route(caminho("/api/estoque/relatorios/valor"), (rota) => rota.fulfill(falha("Seu cargo não permite esta ação.", 403)));
  await page.goto("/estoque/custos");
  const valor = page.getByTestId("relatorio-valor");
  await expect(valor.getByTestId("lista-erro")).toContainText("Seu cargo não permite esta ação.");
  await expect(valor.getByRole("button", { name: "Tentar de novo" })).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // Só vale a resposta do último período pedido: as perdas de "Este mês" demoram e chegam depois das de "Mês passado";
  // o número continua o do mês passado (antes a resposta antiga trocava o valor e ficava com o nome do período novo).
  const perdasDe = (centavos: string) => ({ status: 200, contentType: "application/json", body: JSON.stringify({ porMotivo: [], itens: [], totalCentavos: centavos }) });
  let soltarAntigas: () => void = () => undefined;
  const antigas = new Promise<void>((r) => (soltarAntigas = r));
  let pedidos = 0;
  let antigasEntregues = 0;
  await page.route(caminho("/api/estoque/relatorios/perdas"), async (rota) => {
    pedidos++;
    // As duas primeiras (o período e o anterior de "Este mês") ficam presas e voltam com um valor diferente.
    if (pedidos <= 2) {
      await antigas;
      await rota.fulfill(perdasDe("999900"));
      antigasEntregues++;
      return;
    }
    return rota.fulfill(perdasDe("12300"));
  });
  await page.goto("/estoque/custos");
  await expect.poll(() => pedidos).toBe(2);
  await page.locator('.pn-periodo[data-periodo="mes-passado"]').click();
  await expect(page.getByTestId("numero-perdas")).toHaveText("R$ 123,00");
  soltarAntigas();
  await expect.poll(() => antigasEntregues).toBe(2);
  // Dá tempo de a tela processar as respostas antigas antes de conferir que nada mudou.
  await page.waitForTimeout(500);
  await expect(page.getByTestId("numero-perdas")).toHaveText("R$ 123,00");
  await expect(page.locator('.pn-periodo[data-periodo="mes-passado"]')).toHaveAttribute("aria-current", "page");
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // Celular: uma coluna, as pílulas rolam para o lado dentro delas, sem rolagem da página.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/estoque/custos");
  await expect(page.getByTestId("numero-perdas")).toBeVisible();
  await semEstouroDeLargura(page);
});
