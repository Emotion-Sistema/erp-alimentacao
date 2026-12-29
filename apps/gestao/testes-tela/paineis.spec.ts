import { expect, test } from "@playwright/test";
import { exigeSegundoFator } from "../../../packages/dominio/src/permissoes";
import { consultar, entrar, itensDoMenuAgrupado, loginDoCargo, semEstouroDeLargura, sql } from "./ajudas";

/**
 * Painéis (E33, decisão 0081), na tela: o item no menu de quem abre a área, os números do cargo e o padrão "o número abre a
 * origem" (a gaveta com a lista e a mesma soma do número). Os números e as permissões são testados contra o banco em
 * `packages/dominio/testes/paineis.teste.ts`; aqui, que a tela mostra o que veio do servidor e que a gaveta abre e fecha.
 */
test.describe.configure({ mode: "serial" });

const TELA = "/relatorios/paineis";

/**
 * Só no teste: duas vendas de hoje (enviadas há 2 minutos) na loja da semente, uma no balcão e uma no delivery. Perto da
 * meia-noite da loja elas cairiam em "Ontem": como no Relatório de vendas, o teste espera a virada antes de gravar.
 */
test.beforeAll(async () => {
  if (consultar(`SELECT count(*) FROM pedido WHERE nome = 'Painéis tela'`) !== "0") return;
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
    ["balcao", "loja", 1990, 2],
    ["retirada", "delivery", 1500, 1],
  ] as const)
    sql(`WITH p AS (INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por, aberto_em)
          VALUES (${loja}, '${tipo}', 'Painéis tela', '${canal}', ${autor}, now() - interval '3 minutes') RETURNING id),
        r AS (INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em) SELECT id, 1, ${autor}, now() - interval '3 minutes' FROM p RETURNING id)
        INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por, lancado_em, unitario_centavos, total_centavos, preco)
        SELECT r.id, ${produto}, ${qtd}, ${autor}, now() - interval '3 minutes', ${centavos}, ${centavos * qtd}, '{}'::jsonb FROM r`);
  sql(`UPDATE pedido_rodada r SET estado = 'enviada', enviada_por = p.aberto_por, enviada_em = now() - interval '2 minutes'
       FROM pedido p WHERE p.id = r.pedido_id AND p.nome = 'Painéis tela' AND r.estado <> 'enviada'`);
});

test("gerente: o item no menu, os números do dia e cada número abre a lista que o forma", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, loginDoCargo("gerente"), exigeSegundoFator(["gerente"]));
  expect(await itensDoMenuAgrupado(page)).toContain("Painéis");
  await page.goto(TELA);
  const tela = page.getByTestId("paineis");
  await expect(tela).toHaveAttribute("data-periodo", "hoje");
  // O gerente (não sócio) não tem Mês nem Personalizado.
  await expect(page.locator(".pn-periodos").first().locator(".pn-periodo")).toHaveText(["Hoje", "Ontem", "7 dias"]);
  const vendas = (await page.getByTestId("numero-vendas").textContent())!.trim();
  expect(vendas).toMatch(/^R\$ [\d.]+,\d{2}$/);
  await expect(page.getByTestId("numero-pedidos")).toHaveText(/^\d[\d.]*$/);
  await expect(page.getByTestId("numero-ticket")).toHaveText(/^R\$ [\d.]+,\d{2}$/);
  await expect(page.locator(".casca__conteudo")).not.toContainText(/Lucro|Margem/);

  // O número abre a origem: a soma da lista é o número do painel.
  await page.locator('[data-numero="vendas"] button').click();
  const gaveta = page.getByTestId("origem");
  await expect(gaveta).toBeVisible();
  await expect(gaveta.getByTestId("origem-soma")).toContainText(vendas);
  await expect(gaveta.getByTestId("origem-lista")).toContainText("Balcão");
  await expect(gaveta.getByTestId("origem-lista").getByRole("link").first()).toHaveAttribute("href", /^\/historico\?pedido=\d+$/);
  // O período comparado também abre (a lista do mesmo dia da semana passada).
  await gaveta.getByRole("button", { name: /^Comparação/ }).click();
  await expect(gaveta.locator('[data-periodo="anterior"]')).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Escape");
  await expect(gaveta).toBeHidden();

  // Por hora do dia: a linha abre a lista daquela hora.
  await page.getByTestId("bloco-por-hora").locator("button").first().click();
  await expect(page.getByTestId("origem")).toContainText(/Às \d+h/);
  await page.keyboard.press("Escape");

  // O filtro de canal: só o delivery.
  await page.getByRole("navigation", { name: "Canal" }).getByRole("link", { name: "Delivery" }).click();
  await expect(tela).toHaveAttribute("data-canal", "delivery");
  await semEstouroDeLargura(page);
});

test("supervisor: os painéis do salão, em quantidade, sem R$ e sem o delivery", async ({ page }) => {
  await entrar(page, "supervisor");
  expect(await itensDoMenuAgrupado(page)).toContain("Painéis");
  await page.goto(TELA);
  await expect(page.getByTestId("paineis")).toBeVisible();
  await expect(page.getByTestId("numero-pedidos")).toBeVisible();
  await expect(page.getByTestId("numero-vendas")).toHaveCount(0);
  await expect(page.getByTestId("numero-ticket")).toHaveCount(0);
  await expect(page.locator(".casca__conteudo")).not.toContainText("R$");
  await expect(page.getByRole("navigation", { name: "Canal" })).not.toContainText("Delivery");
  await page.locator('[data-numero="pedidos"] button').click();
  const gaveta = page.getByTestId("origem");
  await expect(gaveta.getByTestId("origem-lista")).toBeVisible();
  await expect(gaveta).not.toContainText("R$");
  await expect(gaveta.getByTestId("origem-lista")).not.toContainText("Delivery");
  await page.keyboard.press("Escape");
  // O delivery pelo endereço: recusado no servidor (aviso e volta ao Hoje).
  await page.goto(`${TELA}?canal=delivery`);
  await expect(page.getByText("Seu cargo vê só os pedidos do salão. Mostrando o de hoje.")).toBeVisible();
});

test("financeiro: no aplicativo Financeiro, o dinheiro sem os pedidos; o número abre a soma por dia", async ({ page }) => {
  await entrar(page, "financeiro");
  await page.goto(TELA);
  await expect(page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Painéis" }).first()).toBeAttached();
  await expect(page.getByTestId("numero-vendas")).toBeVisible();
  await expect(page.getByTestId("numero-pedidos")).toHaveCount(0);
  await expect(page.getByTestId("bloco-mais-vendidos")).toHaveCount(0);
  await page.locator('[data-numero="vendas"] button').click();
  const gaveta = page.getByTestId("origem");
  await expect(gaveta.getByTestId("origem-lista")).toContainText("Dia");
  await expect(gaveta.getByTestId("origem-lista").getByRole("link")).toHaveCount(0);
});

for (const cargo of ["caixa", "atendente"] as const)
  test(`${cargo}: recusado pelo endereço`, async ({ page }) => {
    await entrar(page, cargo);
    await page.goto(TELA);
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
  });
