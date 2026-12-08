import { expect, test, type Page } from "@playwright/test";
import { entrar, semEstouroDeLargura, sql } from "./ajudas";

/**
 * Central de alertas e busca geral (decisão 0042, parte 3), com cargos diferentes. Quem decide o que aparece é o
 * servidor (central-de-alertas.teste.ts e busca-geral.teste.ts testam contra o banco); aqui, a tela: abas e
 * contagem, um só botão laranja, Resolver e deslizar só no aviso simples, Desfazer, quem resolveu, e o teclado
 * da busca (Ctrl+K, setas, Enter, Esc).
 */
test.describe.configure({ mode: "serial" });

const marca = `p3${Date.now().toString(36)}`;
const UNIDADE = `(SELECT up.unidade_id FROM usuario_perfil up JOIN usuario u ON u.id = up.usuario_id WHERE u.login = 'gerente' AND up.removido_em IS NULL ORDER BY up.id LIMIT 1)`;

/** Um alerta para os cargos dados, gravado como o sistema grava. */
function alerta(tipo: string, texto: string, cargos: string[], prioridade = "normal", dados = "{}") {
  sql(`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em, dados)
    VALUES (${UNIDADE}, ARRAY[${cargos.map((c) => `'${c}'`).join(",")}]::text[], '${tipo}', '${texto}', '${prioridade}', 'alerta', now() + interval '7 days', '${dados}'::jsonb)`);
}

const TEXTO_DIFERENCA = `Fechamento do Caixa teste com falta de R$ 20,00 (${marca}).`;
const TEXTO_SIMPLES = `Pão de hambúrguer entrou em reposição (${marca}).`;
const TEXTO_SIMPLES_2 = `Usando o guardado de Queijo (${marca}).`;

test.beforeAll(() => {
  alerta("caixa.diferenca", TEXTO_DIFERENCA, ["gerente", "supervisor"], "urgente", `{"sessaoId": 999999}`);
  alerta("estoque.emergencia", TEXTO_SIMPLES, ["gerente", "supervisor"], "normal");
  alerta("estoque.usando_guardado", TEXTO_SIMPLES_2, ["gerente"], "normal");
});

const cartao = (page: Page, texto: string) => page.getByTestId("alerta").filter({ hasText: texto });

test("gerente no computador: abas, um só botão laranja, dinheiro sem Resolver, Resolver com Desfazer e quem resolveu", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");
  // O sino do topo abre a central.
  await page.getByTestId("sino").click();
  await page.waitForURL("**/avisos");
  await expect(page.getByTestId("titulo-da-tela")).toHaveText("Alertas");
  const central = page.getByTestId("central-de-alertas");
  await expect(cartao(page, TEXTO_DIFERENCA)).toBeVisible();

  // "N em aberto" = número da aba Todos = cartões em aberto.
  const abertos = await page.locator('[data-testid="alerta"][data-estado="aberto"]').count();
  await expect(page.getByTestId("conta-todos")).toHaveText(String(abertos));
  await expect(page.getByTestId("alertas-abertos")).toHaveText(abertos === 1 ? "1 em aberto" : `${abertos} em aberto`);
  // Um só laranja forte: o botão do primeiro cartão.
  await expect(central.locator(".erp-botao--primario")).toHaveCount(1);
  await expect(page.getByTestId("alerta").first().locator(".erp-botao--primario")).toHaveCount(1);

  // Dinheiro: Conferir, sem Resolver e sem deslizar.
  const dif = cartao(page, TEXTO_DIFERENCA);
  await expect(dif.getByRole("link", { name: /^Conferir/ })).toHaveAttribute("href", "/fechamentos-do-caixa");
  await expect(dif.getByRole("button", { name: /^Resolver/ })).toHaveCount(0);
  await expect(dif).not.toHaveAttribute("data-desliza", "true");
  await expect(dif).toContainText("Sai da lista quando a ação for feita.");

  // Aviso simples: Repor e Resolver; resolve, aparece o Desfazer; desfaz e volta.
  const simples = cartao(page, TEXTO_SIMPLES);
  await expect(simples.getByRole("link", { name: /^Repor/ })).toHaveAttribute("href", "/estoque/compras");
  await simples.getByRole("button", { name: /^Resolver/ }).click();
  await expect(page.getByTestId("desfazer")).toBeVisible();
  await expect(simples).toHaveAttribute("data-estado", "resolvido");
  await page.getByTestId("desfazer").getByRole("button", { name: "Desfazer" }).click();
  await expect(simples).toHaveAttribute("data-estado", "aberto");

  // Resolve de novo e confere em Resolvidos: quem e quando.
  await simples.getByRole("button", { name: /^Resolver/ }).click();
  await expect(simples).toHaveAttribute("data-estado", "resolvido");
  await page.getByRole("tab", { name: /Resolvidos/ }).click();
  await expect(cartao(page, TEXTO_SIMPLES).getByTestId("quem-resolveu")).toHaveText(/^Resolvido por Teste gerente, hoje, \d{2}h\d{2}\.$/);
  await expect(cartao(page, TEXTO_DIFERENCA)).toHaveCount(0);
  // Urgentes: só os urgentes em aberto.
  await page.getByRole("tab", { name: /Urgentes/ }).click();
  await expect(cartao(page, TEXTO_DIFERENCA)).toBeVisible();
  await expect(cartao(page, TEXTO_SIMPLES_2)).toHaveCount(0);
  await semEstouroDeLargura(page);

  // O botão de ação leva direto à tela.
  await page.getByRole("tab", { name: /Todos/ }).click();
  await cartao(page, TEXTO_DIFERENCA).getByRole("link", { name: /^Conferir/ }).click();
  await page.waitForURL("**/fechamentos-do-caixa");
});

test("gerente no celular: deslizar para a direita resolve o aviso simples; a barra Alertas abre a central", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "gerente");
  await page.getByTestId("barra-alertas").click();
  await page.waitForURL("**/avisos");
  const c = cartao(page, TEXTO_SIMPLES_2);
  await expect(c).toHaveAttribute("data-estado", "aberto");
  await expect(c).toHaveAttribute("data-desliza", "true");
  const caixa = (await c.locator(".alerta__texto").boundingBox())!;
  const y = caixa.y + caixa.height / 2;
  await page.mouse.move(caixa.x + 10, y);
  await page.mouse.down();
  for (let x = 10; x <= 260; x += 25) await page.mouse.move(caixa.x + x, y);
  await page.mouse.up();
  await expect(c).toHaveAttribute("data-estado", "resolvido");
  await expect(page.getByTestId("desfazer")).toBeVisible();
  for (const b of await page.locator('[data-testid="alerta"] .alerta__acoes .erp-botao').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await semEstouroDeLargura(page);
});

test("gerente: Dar ciência com justificativa num alerta de dinheiro; Ver mais antigos traz o que tem mais de 30 dias", async ({ page }) => {
  const SURPRESA = `Contagem surpresa com falta (${marca}).`;
  alerta("caixa.surpresa", SURPRESA, ["gerente", "supervisor"], "urgente");
  // Um aviso de 40 dias, já resolvido pelo gerente (entregue naquela época). O número dele vem antes de todos,
  // como seria se tivesse sido gravado há 40 dias (só no teste: número abaixo do primeiro).
  sql(`WITH a AS (INSERT INTO aviso (id, unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em, criado_em)
      OVERRIDING SYSTEM VALUE
      VALUES ((SELECT least(min(id), 1) - 1 FROM aviso), ${UNIDADE}, ARRAY['gerente']::text[], 'estoque.repor', 'Aviso antigo (${marca}).', 'normal', 'alerta', now() - interval '33 days', now() - interval '40 days') RETURNING id)
    INSERT INTO aviso_destino (aviso_id, usuario_id, cargo, entregue_em, visto_em, resolvido_em)
    SELECT a.id, u.id, 'gerente', now() - interval '40 days', now() - interval '40 days', now() - interval '39 days' FROM a, usuario u WHERE u.login = 'gerente'`);
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "gerente");
  await page.goto("/avisos");
  const c = cartao(page, SURPRESA);
  await expect(c.getByRole("button", { name: /^Resolver/ })).toHaveCount(0);
  await c.getByRole("button", { name: /^Dar ciência/ }).click();
  const campo = c.getByLabel("Justificativa (o que foi verificado)");
  await campo.fill("curta");
  await expect(c.getByRole("button", { name: "Confirmar ciência" })).toBeDisabled();
  await campo.fill("Conferi a gaveta com o operador.");
  await c.getByRole("button", { name: "Confirmar ciência" }).click();
  await expect(c).toHaveAttribute("data-estado", "resolvido");
  await expect(c.getByTestId("quem-resolveu")).toContainText("Ciência dada por Teste gerente");
  await expect(c.getByTestId("justificativa")).toHaveText("Justificativa: Conferi a gaveta com o operador.");

  await page.getByRole("tab", { name: /Resolvidos/ }).click();
  await expect(cartao(page, `Aviso antigo (${marca}).`)).toHaveCount(0);
  await page.getByTestId("ver-mais-antigos").click();
  await expect(cartao(page, `Aviso antigo (${marca}).`)).toBeVisible();
  await semEstouroDeLargura(page);
});

test("supervisor: o alerta de dinheiro que nasceu para ele não aparece (ele não abre Fechamentos)", async ({ page }) => {
  await entrar(page, "supervisor");
  await page.goto("/avisos");
  await expect(page.getByTestId("alertas-abertos")).toBeVisible();
  await expect(cartao(page, TEXTO_DIFERENCA)).toHaveCount(0);
  await expect(cartao(page, TEXTO_SIMPLES)).toHaveCount(0); // Repor é das compras
  const r = await page.request.get("/api/avisos/central");
  expect(JSON.stringify(await r.json())).not.toContain(marca);
});

/**
 * Ctrl+K logo depois de a página chegar: o atalho só existe depois que a tela "acorda" no navegador (o React liga o
 * teclado). Sem esperar, o teste apertava antes e a busca não abria (falhou uma vez na suíte inteira, 08/12/2026).
 * Apertar de novo com a busca aberta não fecha nada (só seleciona o campo), então repetir até abrir é seguro.
 */
async function ctrlK(page: Page) {
  const caixa = page.getByRole("combobox", { name: "Busca geral" });
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(caixa).toBeFocused({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
}

test("busca no computador: Ctrl+K, setas, Enter e Esc (gerente)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");
  await ctrlK(page);
  const caixa = page.getByRole("combobox", { name: "Busca geral" });
  await expect(caixa).toBeFocused();
  await expect(page.getByTestId("busca")).toBeVisible();
  // Esc fecha.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("busca")).toBeHidden();

  // O botão do topo também abre.
  await page.getByTestId("abrir-busca").click();
  await expect(caixa).toBeFocused();
  await caixa.fill("fechamento");
  const resultados = page.getByTestId("busca-resultado");
  await expect(resultados.first()).toBeVisible();
  await expect(page.getByRole("group", { name: "Telas" }).getByRole("option", { name: /Fechamentos do caixa/ })).toBeVisible();
  // Setas mudam o selecionado; Enter abre.
  await expect(resultados.first()).toHaveAttribute("aria-selected", "true");
  await caixa.fill("agua");
  await expect(page.getByRole("group", { name: "Produtos" }).getByRole("option", { name: /Água mineral/ })).toBeVisible();
  const n = await resultados.count();
  if (n > 1) {
    await caixa.press("ArrowDown");
    await expect(resultados.nth(1)).toHaveAttribute("aria-selected", "true");
    await caixa.press("ArrowUp");
  }
  await expect(resultados.first()).toHaveAttribute("aria-selected", "true");
  const destino = await resultados.first().getAttribute("data-caminho");
  await caixa.press("Enter");
  await page.waitForURL(`**${destino}`);
  await expect(page.getByTestId("busca")).toBeHidden();
  await semEstouroDeLargura(page);
});

test("busca por cargo: o caixa não acha pessoas e acha Abrir o caixa; o supervisor não acha Fechamentos", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, "caixa");
  await ctrlK(page);
  const caixa = page.getByRole("combobox", { name: "Busca geral" });
  await caixa.fill("teste");
  await expect(page.getByTestId("busca-resultado").first().or(page.getByTestId("busca-nada"))).toBeVisible();
  await expect(page.getByRole("group", { name: "Pessoas" })).toHaveCount(0);
  await caixa.fill("abrir");
  await expect(page.getByRole("group", { name: "Ações" }).getByRole("option", { name: /Abrir o caixa/ })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.context().clearCookies();
  await entrar(page, "supervisor");
  await ctrlK(page);
  await page.getByRole("combobox", { name: "Busca geral" }).fill("fechamento");
  await expect(page.getByTestId("busca-nada").or(page.getByTestId("busca-resultado").first())).toBeVisible();
  await expect(page.getByRole("option", { name: /Fechamentos do caixa/ })).toHaveCount(0);
  await expect(page.getByTestId("busca")).not.toContainText("R$");
  await page.getByRole("combobox", { name: "Busca geral" }).fill("teste gerente");
  await expect(page.getByRole("group", { name: "Pessoas" }).getByRole("option", { name: /^Teste gerente Gerente/ })).toBeVisible();
});

test("busca no celular: o caixa abre pela lupa do topo; a caixa cabe na tela", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "caixa");
  await page.getByTestId("abrir-busca").click();
  await expect(page.getByRole("combobox", { name: "Busca geral" })).toBeFocused();
  await page.getByRole("combobox", { name: "Busca geral" }).fill("receber");
  await expect(page.getByTestId("busca-resultado").first()).toBeVisible();
  expect((await page.getByTestId("busca-resultado").first().boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await semEstouroDeLargura(page);
  await page.getByTestId("busca-resultado").first().click();
  await page.waitForURL("**/caixa/receber");
});
