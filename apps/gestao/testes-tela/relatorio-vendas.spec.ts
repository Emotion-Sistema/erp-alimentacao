import { expect, test, type Page } from "@playwright/test";
import { NOME_DO_PERIODO_DO_RELATORIO, periodosDoRelatorio } from "../../../packages/dominio/src/relatorio-vendas-comum";
import { exigeSegundoFator } from "../../../packages/dominio/src/permissoes";
import { consultar, entrar, itensDoMenuAgrupado, loginDoCargo, semEstouroDeLargura, sql } from "./ajudas";

/**
 * Relatório de vendas (decisão 0042, parte 10), na tela: cada cargo vê só o que pode (os sócios e o financeiro
 * veem tudo; o gerente fica sem Mês, Personalizado e Lucro bruto; supervisor e caixa são recusados), trocar o
 * período, o personalizado, o detalhe na gaveta, o mesmo número da tela Hoje, a planilha e o celular. Os números
 * são testados contra o banco em `relatorio-vendas.teste.ts`; aqui, que a tela mostra o que veio do servidor.
 * Também as três telas de painel da parte 10: Custos do estoque, Consumo dos funcionários e Faturamento.
 */
test.describe.configure({ mode: "serial" });

const TELA = "/relatorios/vendas";

/**
 * Só no teste: duas vendas de hoje (enviadas há 2 minutos) na loja da semente, uma com item cancelado.
 * A virada do dia no relógio da loja: as vendas são de 3 minutos atrás e o arquivo confere "Hoje" por uns 2 minutos. Perto da
 * meia-noite da loja (das 23h50 às 00h03), elas cairiam em "Ontem" (o CI de 24/12/2026 rodou às 00h00 de São Paulo e o
 * "tabela-canais" veio vazio). Nessa janela, o teste espera até 00h03 antes de gravar.
 */
test.beforeAll(async () => {
  const marca = consultar(`SELECT count(*) FROM pedido WHERE nome = 'Relatório tela'`);
  if (marca !== "0") return;
  const fuso = `(SELECT coalesce(fuso_horario, 'America/Sao_Paulo') FROM unidade ORDER BY id LIMIT 1)`;
  const segundos = Number(consultar(`SELECT extract(epoch FROM (now() AT TIME ZONE ${fuso}) - date_trunc('day', now() AT TIME ZONE ${fuso}))::int`));
  const espera = segundos < 180 ? 180 - segundos + 5 : segundos > 86_400 - 600 ? 86_400 - segundos + 185 : 0;
  if (espera > 0) {
    test.setTimeout((espera + 120) * 1000);
    await new Promise((ok) => setTimeout(ok, espera * 1000));
  }
  const autor = `(SELECT id FROM usuario WHERE login = 'gerente.geral')`;
  const loja = `(SELECT id FROM unidade ORDER BY id LIMIT 1)`;
  const produto = `(SELECT id FROM produto WHERE ativo AND NOT combo ORDER BY id LIMIT 1)`;
  for (const [tipo, canal, centavos, qtd] of [
    ["balcao", "loja", 2590, 2],
    ["retirada", "delivery", 1200, 1],
  ] as const)
    sql(`WITH p AS (INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por, aberto_em)
          VALUES (${loja}, '${tipo}', 'Relatório tela', '${canal}', ${autor}, now() - interval '3 minutes') RETURNING id),
        r AS (INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em) SELECT id, 1, ${autor}, now() - interval '3 minutes' FROM p RETURNING id)
        INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por, lancado_em, unitario_centavos, total_centavos, preco)
        SELECT r.id, ${produto}, ${qtd}, ${autor}, now() - interval '3 minutes', ${centavos}, ${centavos * qtd}, '{}'::jsonb FROM r`);
  sql(`UPDATE pedido_rodada r SET estado = 'enviada', enviada_por = p.aberto_por, enviada_em = now() - interval '2 minutes'
       FROM pedido p WHERE p.id = r.pedido_id AND p.nome = 'Relatório tela' AND r.estado <> 'enviada'`);
});

const periodos = (page: Page) => page.locator(".pn-periodo").allTextContents();

for (const caso of [
  { cargo: "dono", titulo: "sócio investidor" },
  { cargo: "gerente_geral", titulo: "sócio gerente" },
  { cargo: "gerente", titulo: "gerente (não sócio)" },
] as const) {
  test(`${caso.titulo}: o item no menu; períodos e números do cargo`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, loginDoCargo(caso.cargo), exigeSegundoFator([caso.cargo]));
    expect(await itensDoMenuAgrupado(page)).toContain("Relatório de vendas");
    await page.goto(TELA);
    const tela = page.getByTestId("relatorio-vendas");
    await expect(tela).toHaveAttribute("data-periodo", "hoje");
    const esperado = periodosDoRelatorio(caso.cargo).map((p) => NOME_DO_PERIODO_DO_RELATORIO[p]);
    expect(await periodos(page)).toEqual(esperado);
    if (caso.cargo === "gerente") expect(esperado).toEqual(["Hoje", "Ontem", "7 dias"]);
    else expect(esperado).toEqual(["Hoje", "Ontem", "7 dias", "Mês", "Personalizado"]);
    await expect(page.getByTestId("numero-vendas")).toHaveText(/^R\$ [\d.]+,\d{2}$/);
    await expect(page.getByTestId("numero-pedidos")).toHaveText(/^\d[\d.]*$/);
    await expect(page.getByTestId("numero-ticket")).toHaveText(/^R\$ [\d.]+,\d{2}$/);
    // Lucro bruto e margem: ninguém vê ainda (falta a regra do custo); o gerente nunca.
    await expect(page.locator(".casca__conteudo")).not.toContainText(/Lucro bruto|Margem/);
    await expect(page.getByRole("heading", { name: "Vendas por hora" })).toBeVisible();
    await expect(page.getByTestId("tabela-canais")).toContainText("Balcão");
    await expect(page.getByTestId("tabela-canais")).toContainText("Delivery");

    // Mês e Personalizado pelo endereço: o gerente é recusado no servidor (aviso e volta ao Hoje).
    await page.goto(`${TELA}?periodo=mes`);
    if (caso.cargo === "gerente") {
      await expect(page.getByText("Seu cargo não vê este período. Mostrando o de hoje.")).toBeVisible();
      await expect(tela).toHaveAttribute("data-periodo", "hoje");
      await page.goto(`${TELA}?periodo=personalizado&de=2026-11-01&ate=2026-11-02`);
      await expect(page.getByText("Seu cargo não vê este período. Mostrando o de hoje.")).toBeVisible();
      await expect(tela).toHaveAttribute("data-periodo", "hoje");
      const recusas = Number(consultar(`SELECT count(*) FROM auditoria a JOIN usuario u ON u.id = a.usuario_id WHERE u.login = 'gerente' AND a.acao = 'faturamento.ver' AND a.resultado = 'recusado' AND a.alvo_tipo = 'relatorio_vendas'`));
      expect(recusas).toBeGreaterThanOrEqual(2);
    } else {
      await expect(tela).toHaveAttribute("data-periodo", "mes");
      await expect(page.getByRole("heading", { name: "Vendas por dia" })).toBeVisible();
    }
  });
}

test("financeiro: acha o relatório no aplicativo Financeiro e vê todos os períodos", async ({ page }) => {
  await entrar(page, "financeiro");
  await page.goto(TELA);
  await expect(page.getByTestId("relatorio-vendas")).toBeVisible();
  expect(await periodos(page)).toEqual(["Hoje", "Ontem", "7 dias", "Mês", "Personalizado"]);
  await expect(page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Relatório de vendas" }).first()).toBeAttached();
  // Quantidades seguem a regra da tela Hoje (pedidos.ver_todos): o financeiro vê o dinheiro, não a contagem.
  await expect(page.getByTestId("numero-vendas")).toHaveText(/^R\$ [\d.]+,\d{2}$/);
  await expect(page.locator(".pn-numero")).toHaveCount(1);
  await expect(page.getByTestId("numero-pedidos")).toHaveCount(0);
  await expect(page.getByTestId("numero-ticket")).toHaveCount(0);
  await expect(page.getByTestId("bloco-mais-vendidos")).toHaveCount(0);
  const canais = page.getByTestId("tabela-canais");
  await expect(canais).toContainText("Balcão");
  expect(await canais.locator("thead th").allTextContents()).toEqual(["Canal", "Vendas", "Participação"]);
  // A linha do gráfico ocupa a largura toda (sem o bloco ao lado).
  const linha = await page.getByTestId("bloco-linha").boundingBox();
  const canal = await page.getByTestId("bloco-canais").boundingBox();
  expect(Math.round(linha!.width)).toBe(Math.round(canal!.width));
  // O detalhe das vendas não mostra pedidos por canal (só o valor).
  await page.locator('.pn-numero[data-numero="vendas"] button').click();
  await expect(page.getByTestId("detalhe")).toContainText("Por canal");
  await expect(page.getByTestId("detalhe")).not.toContainText("Como é calculado");
});

for (const cargo of ["supervisor", "caixa"] as const)
  test(`${cargo}: sem o item no menu e recusado pelo endereço`, async ({ page }) => {
    await entrar(page, loginDoCargo(cargo));
    if (cargo === "supervisor") expect(await itensDoMenuAgrupado(page)).not.toContain("Relatório de vendas");
    await page.goto(TELA);
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    await expect(page.getByTestId("relatorio-vendas")).toHaveCount(0);
    await expect(page.locator(".casca__conteudo")).not.toContainText("R$");
  });

test("trocar o período, personalizado, comparação, detalhe, planilha e o mesmo número da tela Hoje", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente.geral", true);
  // O mesmo número da tela Hoje.
  await page.goto("/");
  const vendasDoHoje = (await page.getByTestId("numero-vendas").textContent())!.trim();
  await page.goto(TELA);
  await expect(page.getByTestId("numero-vendas")).toHaveText(vendasDoHoje);

  // Trocar o período (link: o servidor recalcula).
  await page.locator('.pn-periodo[data-periodo="7dias"]').click();
  await page.waitForURL(`**${TELA}?periodo=7dias`);
  await expect(page.getByTestId("relatorio-vendas")).toHaveAttribute("data-periodo", "7dias");
  await expect(page.getByRole("heading", { name: "Vendas por dia" })).toBeVisible();
  await expect(page.locator('.pn-periodo[data-periodo="7dias"]')).toHaveAttribute("aria-current", "page");

  // Comparar: desligado, as variações somem.
  await expect(page.locator(".pn-numero__comparacao").first()).toBeVisible();
  await page.getByTestId("comparar").click();
  await expect(page.locator(".pn-numero__comparacao")).toHaveCount(0);
  await page.getByTestId("comparar").click();

  // Detalhe: tocar no número abre a gaveta com o mesmo valor, o anterior e os canais; Esc fecha e o foco volta.
  const valor = (await page.getByTestId("numero-vendas").textContent())!.trim();
  const botao = page.locator('.pn-numero[data-numero="vendas"] button');
  await botao.click();
  const gaveta = page.getByTestId("detalhe");
  await expect(gaveta).toBeVisible();
  await expect(gaveta.getByTestId("detalhe-valor")).toHaveText(valor);
  await expect(gaveta).toContainText("Período anterior (7 dias antes)");
  await expect(gaveta).toContainText("Por canal");
  await page.keyboard.press("Escape");
  await expect(gaveta).toHaveCount(0);
  await expect(botao).toBeFocused();

  // Tíquete: mostra a conta.
  await page.locator('.pn-numero[data-numero="ticket"] button').click();
  await expect(page.getByTestId("detalhe")).toContainText("Como é calculado");
  await page.getByTestId("detalhe").getByRole("button", { name: "Fechar", exact: true }).click();

  // Planilha.
  const baixa = page.waitForEvent("download");
  await page.getByRole("button", { name: "Baixar planilha" }).click();
  expect((await baixa).suggestedFilename()).toMatch(/^vendas-\d{4}-\d{2}-\d{2}-a-\d{4}-\d{2}-\d{2}\.csv$/);

  // Personalizado: a janela confere as datas; depois o endereço leva as duas.
  await page.locator('.pn-periodo[data-periodo="personalizado"]').click();
  const janela = page.getByTestId("janela-personalizado");
  await expect(janela).toBeVisible();
  // Com a janela aberta, o botão forte é o dela.
  await expect(page.getByRole("button", { name: "Baixar planilha" })).toHaveClass(/erp-botao--secundario/);
  await janela.getByLabel("Data inicial").fill("2026-11-10");
  await janela.getByLabel("Data final").fill("2026-11-01");
  await janela.getByRole("button", { name: "Ver o período" }).click();
  await expect(janela).toContainText("A data inicial vem antes da final.");
  await janela.getByLabel("Data final").fill("2026-11-16");
  await janela.getByRole("button", { name: "Ver o período" }).click();
  await page.waitForURL(`**${TELA}?periodo=personalizado&de=2026-11-10&ate=2026-11-16`);
  await expect(page.getByTestId("relatorio-vendas")).toHaveAttribute("data-periodo", "personalizado");
  await expect(page.getByTestId("intervalo")).toHaveText("10/11 a 16/11/2026");

  // Período inválido pelo endereço: o servidor recusa e mostra o de hoje.
  await page.goto(`${TELA}?periodo=personalizado&de=2024-01-01&ate=2026-11-16`);
  await expect(page.getByText(/Período de no máximo 366 dias\. Mostrando o de hoje\./)).toBeVisible();
  // Ano zero (antes derrubava a página com erro 500): a data mínima avisa.
  const resposta = await page.goto(`${TELA}?periodo=personalizado&de=0000-01-01&ate=0000-12-31`);
  expect(resposta?.status()).toBe(200);
  await expect(page.getByText("A data inicial não pode ser antes de 01/01/2020. Mostrando o de hoje.")).toBeVisible();
  await page.goto(`${TELA}?periodo=semana`);
  await expect(page.getByText(/Período inválido\. Mostrando o de hoje\./)).toBeVisible();
});

test("celular: uma coluna, sem estouro, períodos e gaveta de baixo", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "gerente");
  await page.goto(`${TELA}?periodo=7dias`);
  await expect(page.getByTestId("relatorio-vendas")).toBeVisible();
  await semEstouroDeLargura(page);
  const caixas = await page.locator(".pn-numero").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().left));
  expect(new Set(caixas.map((x) => Math.round(x))).size).toBe(1);
  const blocos = await page.locator(".pn-bloco").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().left));
  expect(new Set(blocos.map((x) => Math.round(x))).size).toBe(1);
  // Alvos de 48 px nos períodos.
  const altura = await page.locator(".pn-periodo").first().evaluate((e) => e.getBoundingClientRect().height);
  expect(altura).toBeGreaterThanOrEqual(48);
  await page.locator('.pn-numero[data-numero="pedidos"] button').click();
  await expect(page.getByTestId("detalhe")).toBeVisible();
  await semEstouroDeLargura(page);
});

test("telas de painel da parte 10: Custos do estoque, Consumo dos funcionários e Faturamento", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");
  // Custos: período em pílulas, números com detalhe e os três relatórios de sempre.
  await page.goto("/estoque/custos");
  await expect(page.getByTestId("relatorio-perdas")).toBeVisible();
  await expect(page.locator('.pn-periodo[data-periodo="mes"]')).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("numero-perdas")).toBeVisible();
  await expect(page.getByTestId("numero-valor")).toHaveText(/^R\$ /);
  await page.locator('.pn-numero[data-numero="valor"] button').click();
  await expect(page.getByTestId("detalhe")).toContainText("Por área");
  await page.keyboard.press("Escape");
  const intervalo = await page.getByTestId("intervalo").textContent();
  await page.locator('.pn-periodo[data-periodo="mes-passado"]').click();
  await expect(page.getByTestId("intervalo")).not.toHaveText(intervalo!);
  await page.locator('.pn-periodo[data-periodo="personalizado"]').click();
  const janela = page.getByTestId("janela-personalizado");
  await janela.getByLabel("De", { exact: true }).fill("2026-11-01");
  await janela.getByLabel("Até", { exact: true }).fill("2026-11-30");
  await janela.getByRole("button", { name: "Ver o período" }).click();
  await expect(page.getByTestId("intervalo")).toHaveText("01/11 a 30/11/2026");
  await semEstouroDeLargura(page);

  // O gerente (não sócio) não abre o Faturamento nem o Consumo dos funcionários (dado do financeiro, decisão 0044).
  await page.goto("/financeiro/faturamento");
  await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
  await page.goto("/consumo-funcionarios");
  await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
  await page.context().clearCookies();
  await entrar(page, "financeiro");

  // Consumo dos funcionários (financeiro): mês em pílulas, números e o detalhe por pessoa.
  await page.goto("/consumo-funcionarios");
  await expect(page.getByTestId("consumo-dos-funcionarios")).toBeVisible();
  await expect(page.locator('.pn-periodo[data-periodo="este"]')).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("numero-consumoCentavos")).toHaveText(/^R\$ /);
  await page.locator('.pn-periodo[data-periodo="outro"]').click();
  await expect(page.getByTestId("janela-mes")).toBeVisible();
  await page.getByTestId("janela-mes").getByLabel("Mês").fill("2026-10");
  await page.getByTestId("janela-mes").getByRole("button", { name: "Ver o mês" }).click();
  await expect(page.getByTestId("mes")).toHaveText("outubro de 2026");
  await semEstouroDeLargura(page);

  // Faturamento (E21, decisão 0044): tem o caminho para o Relatório de vendas (só para quem vê o faturamento).
  await page.goto("/financeiro/faturamento");
  await page.getByTestId("ver-relatorio-de-vendas").getByRole("link", { name: "Relatório de vendas" }).click();
  await page.waitForURL(`**${TELA}`);
  await expect(page.getByTestId("relatorio-vendas")).toBeVisible();
});
