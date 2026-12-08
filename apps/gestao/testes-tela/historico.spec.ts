import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, fecharPedidosAbertos, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

// Histórico de pedidos e linha do tempo (E15 parte 2; RC-17; decisão 0036): o atendente envia um
// pedido; o gerente acha pelo número e pela mesa, abre a linha do tempo, imprime e baixa a planilha;
// o atendente vê só os dele, e outro atendente não abre o pedido do colega. Layout novo (decisão 0042,
// "Telas faltantes"): lista padrão com os filtros em chips e na gaveta "Mais filtros", e o pedido na gaveta
// (o endereço antigo /historico/N leva à lista com a gaveta aberta). O resto está em telas-faltantes.spec.ts.

test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);
test.beforeAll(() => {
  abrirLojaParaOTeste();
  fecharPedidosAbertos();
  sql(`INSERT INTO usuario (nome, login, senha_hash) SELECT 'Teste atendente dois', 'atendente.dois', senha_hash FROM usuario
       WHERE login = 'atendente' AND NOT EXISTS (SELECT 1 FROM usuario WHERE login = 'atendente.dois')`);
  sql(`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id)
       SELECT (SELECT id FROM usuario WHERE login = 'atendente.dois'), 'atendente', p.unidade_id FROM usuario_perfil p JOIN usuario u ON u.id = p.usuario_id
       WHERE u.login = 'atendente' AND NOT EXISTS (SELECT 1 FROM usuario_perfil x JOIN usuario y ON y.id = x.usuario_id WHERE y.login = 'atendente.dois')`);
});
test.afterAll(() => {
  fecharPedidosAbertos();
  voltarHorarioDaLoja();
});

let pedido = "";

test("o atendente envia um pedido e acha no próprio histórico", async ({ browser }) => {
  const atendente = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
  await entrar(atendente, "atendente");
  await atendente.goto("/atendimento/novo-pedido?mesa=6");
  await atendente.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await atendente.getByTestId("enviar-cozinha").click();
  await expect(atendente.getByRole("status")).toContainText("Enviado para a cozinha");
  pedido = consultar(`SELECT id FROM pedido WHERE mesa = 'm6' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = pedido.id)`);
  expect(pedido).toMatch(/^\d+$/);

  await atendente.goto("/historico");
  await expect(atendente.getByRole("heading", { level: 1, name: "Histórico de pedidos" })).toBeAttached();
  await expect(atendente.getByText("Os pedidos que você atendeu.")).toBeVisible();
  // O atendente não escolhe atendente nem cozinha (vê só os dele): os chips nem aparecem.
  await expect(atendente.getByRole("button", { name: /^Atendente/ })).toHaveCount(0);
  await expect(atendente.getByRole("button", { name: /^Cozinha/ })).toHaveCount(0);
  await expect(atendente.getByTestId(`historico-${pedido}`)).toBeVisible();
  await semEstouroDeLargura(atendente);
  await atendente.getByTestId(`historico-${pedido}`).getByRole("button", { name: /^Ver o pedido/ }).click();
  await expect(atendente.getByTestId("linha-do-tempo")).toContainText("Café expresso");
  await semEstouroDeLargura(atendente);
});

test("outro atendente não vê o pedido do colega", async ({ browser }) => {
  const colega = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
  await entrar(colega, "atendente.dois");
  await colega.goto(`/historico?numero=${pedido}`);
  await expect(colega.getByTestId(`historico-${pedido}`)).toHaveCount(0);
  await expect(colega.getByText("Nenhum pedido com esses filtros.")).toBeVisible();
  // O endereço antigo do pedido leva à lista com a gaveta: "Pedido não encontrado." e nada da linha do tempo.
  await colega.goto(`/historico/${pedido}`);
  await expect(colega).toHaveURL(new RegExp(`/historico\\?pedido=${pedido}$`));
  await expect(colega.getByTestId("linha-do-tempo")).toHaveCount(0);
  await expect(colega.getByTestId("gaveta-do-pedido").getByText("Pedido não encontrado.")).toBeVisible();
});

test("o gerente acha pelo número e pela mesa, abre a linha do tempo, imprime e baixa a planilha", async ({ browser }) => {
  const gerente = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true })).newPage();
  await entrar(gerente, "gerente");
  await gerente.goto("/historico");
  // Os campos de antes ficam na gaveta "Mais filtros"; "Filtrar" põe no endereço, como o "Buscar".
  await gerente.getByRole("button", { name: "Mais filtros", exact: true }).click();
  await gerente.getByTestId("gaveta-dos-filtros").getByLabel("Número do pedido").fill(pedido);
  await gerente.getByRole("button", { name: "Filtrar" }).click();
  await expect(gerente).toHaveURL(new RegExp(`numero=${pedido}`));
  await expect(gerente.locator("#lista-do-historico tbody tr")).toHaveCount(1);

  await gerente.goto("/historico");
  await gerente.getByRole("button", { name: "Mais filtros", exact: true }).click();
  await gerente.getByTestId("gaveta-dos-filtros").getByRole("textbox", { name: "Mesa" }).fill("6");
  await gerente.getByRole("button", { name: "Filtrar" }).click();
  await expect(gerente).toHaveURL(/mesa=6/);
  // Atendente virou um chip.
  await gerente.locator(".lp-barra").getByRole("button", { name: "Atendente", exact: true }).click();
  // Nome exato: o "Teste atendente dois" (criado acima) também aparece no chip.
  await gerente.getByRole("menuitemradio", { name: "Teste atendente", exact: true }).click();
  await expect(gerente).toHaveURL(/atendente=\d+/);
  await expect(gerente.getByTestId(`historico-${pedido}`)).toBeVisible();

  // O pedido abre na gaveta (o endereço ganha ?pedido=).
  await gerente.getByTestId(`historico-${pedido}`).getByRole("button", { name: /^Ver o pedido/ }).click();
  await expect(gerente).toHaveURL(new RegExp(`pedido=${pedido}`));
  const linha = gerente.getByTestId("linha-do-tempo");
  await expect(linha).toContainText("Café expresso");
  await expect(linha).toContainText("Teste atendente");
  // Cada evento tem hora, e são os mesmos horários gravados (critério 5).
  const horas = await linha.locator("time").evaluateAll((ts) => ts.map((t) => t.getAttribute("datetime")));
  expect(horas.length).toBeGreaterThan(2);
  for (const h of horas) expect(Number.isNaN(Date.parse(h ?? ""))).toBe(false);
  await semEstouroDeLargura(gerente);

  await gerente.evaluate(() => {
    (window as unknown as { __imprimiu: number }).__imprimiu = 0;
    window.print = () => {
      (window as unknown as { __imprimiu: number }).__imprimiu++;
    };
  });
  await gerente.getByRole("button", { name: "Imprimir" }).click();
  expect(await gerente.evaluate(() => (window as unknown as { __imprimiu: number }).__imprimiu)).toBe(1);

  const [baixado] = await Promise.all([gerente.waitForEvent("download"), gerente.getByRole("button", { name: "Baixar planilha" }).click()]);
  expect(baixado.suggestedFilename()).toBe(`pedido-${pedido}-linha-do-tempo.csv`);
  const csv = readFileSync((await baixado.path())!, "utf8");
  expect(csv.split("\r\n")[0]).toContain('"Quando";"O que";"Quem"');
  expect(csv).toContain("Café expresso");
});

test("o caixa acha o Histórico no aplicativo dele e vê o pedido", async ({ browser }) => {
  const caixa = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await entrar(caixa, "caixa");
  await caixa.goto(`/historico?numero=${pedido}`);
  await expect(caixa.locator("[data-app]")).toHaveAttribute("data-app", "caixa");
  await expect(caixa.getByTestId(`historico-${pedido}`)).toBeVisible();
});
