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
  await expect(page.getByRole("navigation", { name: "Período", exact: true }).locator(".pn-periodo")).toHaveText(["Hoje", "Ontem", "7 dias"]);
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

test("gerente: a gaveta é a do número na tela, mesmo com venda nova; recusa de instante velho atualiza o painel e avisa", async ({ page }) => {
  await entrar(page, loginDoCargo("gerente"), exigeSegundoFator(["gerente"]));
  await page.goto(TELA);
  const vendas = (await page.getByTestId("numero-vendas").textContent())!.trim();
  // Venda nova depois de o painel abrir: a gaveta ainda soma o número que está na tela (o instante do painel).
  const autor = `(SELECT id FROM usuario WHERE login = 'gerente.geral')`;
  const loja = `(SELECT id FROM unidade ORDER BY id LIMIT 1)`;
  const produto = `(SELECT id FROM produto WHERE ativo AND NOT combo ORDER BY id LIMIT 1)`;
  sql(`WITH p AS (INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por, aberto_em) VALUES (${loja}, 'balcao', 'Painéis tela nova', 'loja', ${autor}, now()) RETURNING id),
      r AS (INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em) SELECT id, 1, ${autor}, now() FROM p RETURNING id)
      INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por, lancado_em, unitario_centavos, total_centavos, preco)
      SELECT r.id, ${produto}, 1, ${autor}, now(), 777, 777, '{}'::jsonb FROM r`);
  sql(`UPDATE pedido_rodada r SET estado = 'enviada', enviada_por = p.aberto_por, enviada_em = now()
       FROM pedido p WHERE p.id = r.pedido_id AND p.nome = 'Painéis tela nova' AND r.estado <> 'enviada'`);
  await page.locator('[data-numero="vendas"] button').click();
  const gaveta = page.getByTestId("origem");
  await expect(gaveta.getByTestId("origem-soma")).toContainText(vendas);
  await expect(gaveta.getByTestId("origem-confere")).toHaveText(/soma o número do painel/);
  await expect(gaveta.getByTestId("origem-intervalo")).toContainText(/, até \d\d:\d\d$/);
  await page.keyboard.press("Escape");

  // O servidor recusa o instante (como na virada da meia-noite): a tela atualiza o painel, avisa e lê a lista de novo.
  let recusou = false;
  await page.route("**/api/paineis/origem?*", async (rota) => {
    if (recusou) return rota.continue();
    recusou = true;
    await rota.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ erro: "desatualizado", mensagem: "O painel ficou desatualizado. Atualize a tela." }) });
  });
  await page.locator('[data-numero="vendas"] button').click();
  await expect(page.getByTestId("origem-atualizado")).toHaveText("O painel foi atualizado.");
  // O painel novo (com a venda nova) chega pelo refresh: espera o número mudar.
  await expect(page.getByTestId("numero-vendas")).not.toHaveText(vendas);
  const depois = (await page.getByTestId("numero-vendas").textContent())!.trim();
  await expect(page.getByTestId("origem").getByTestId("origem-soma")).toContainText(depois);
  await page.unroute("**/api/paineis/origem?*");
});

test("a gaveta atualiza o painel no máximo 2 vezes por abertura; depois para e pede para fechar e abrir", async ({ page }) => {
  await entrar(page, loginDoCargo("gerente"), exigeSegundoFator(["gerente"]));
  await page.goto(TELA);
  // O servidor recusa todo instante (forçado): cada atualização traz um instante novo e seria recusada de novo, sem fim.
  let leituras = 0;
  await page.route("**/api/paineis/origem?*", async (rota) => {
    leituras += 1;
    await rota.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ erro: "desatualizado", mensagem: "O painel ficou desatualizado." }) });
  });
  await page.locator('[data-numero="vendas"] button').click();
  await expect(page.getByTestId("origem-parou")).toHaveText("Os números mudaram enquanto você olhava. Feche e abra de novo.");
  await page.waitForTimeout(3000);
  // A primeira leitura e uma depois de cada uma das 2 atualizações: 3, e para.
  expect(leituras).toBe(3);
  await expect(page.getByTestId("origem-carregando")).toHaveCount(0);
  await page.unroute("**/api/paineis/origem?*");
  // Fechar e abrir de novo: lê outra vez (com o painel de agora).
  await page.keyboard.press("Escape");
  await page.locator('[data-numero="vendas"] button').click();
  await expect(page.getByTestId("origem").getByTestId("origem-soma")).toBeVisible();
  await expect(page.getByTestId("origem-parou")).toHaveCount(0);
});

test("celular (390 px): a lista da gaveta em cartões, sem estourar a largura", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, loginDoCargo("gerente"), exigeSegundoFator(["gerente"]));
  await page.goto(TELA);
  await page.locator('[data-numero="vendas"] button').click();
  const lista = page.getByTestId("origem").getByTestId("origem-lista");
  await expect(lista).toBeVisible();
  const largura = await lista.evaluate((t) => ({ tabela: t.scrollWidth, caixa: (t.parentElement as HTMLElement).clientWidth }));
  expect(largura.tabela).toBeLessThanOrEqual(largura.caixa);
  const link = lista.getByRole("link").first();
  // "Pedido 123" numa linha só (o link não quebra em duas caixas).
  expect(await link.evaluate((a) => a.getClientRects().length)).toBe(1);
  await expect(lista.locator("td[data-rotulo='Valor']").first()).toBeInViewport();
});

/** Só no teste: 1 unidade cancelada ("cliente trocou") e um desconto de 10% no balcão do teste, agora (uma vez só). */
function cancelamentoEDescontoDoTeste() {
  if (consultar(`SELECT count(*) FROM pedido_item_cancelamento WHERE chave = 'teste-tela-paineis-cancelamento'`) !== "0") return;
  const gerente = `(SELECT id FROM usuario WHERE login = 'gerente')`;
  const item = `(SELECT i.id FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN pedido p ON p.id = r.pedido_id WHERE p.nome = 'Painéis tela' AND p.tipo = 'balcao' ORDER BY i.id LIMIT 1)`;
  sql(`INSERT INTO pedido_item_cancelamento (pedido_item_id, quantidade, material_serve, motivo, motivo_tipo, chave, por)
       VALUES (${item}, 1, false, 'Cliente trocou no teste', 'cliente_trocou', 'teste-tela-paineis-cancelamento', ${gerente})`);
  sql(`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, motivo, autorizado_por, chave, por)
       SELECT p.id, 'porcento', 10, 'Desconto no teste', ${gerente}, 'teste-tela-paineis-desconto', ${gerente} FROM pedido p WHERE p.nome = 'Painéis tela' AND p.tipo = 'balcao' LIMIT 1`);
  // O desconto de funcionário grava o próprio beneficiado como "autorizado por": vai para "Sem autorização de outra pessoa"
  // (sem pessoa, sem clique; N1 da revisão do PR 730).
  const atendente = `(SELECT id FROM usuario WHERE login = 'atendente')`;
  sql(`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, funcionario_id, motivo, autorizado_por, chave, por)
       SELECT p.id, 'funcionario', 15, ${atendente}, 'Funcionário do teste, 15%', ${atendente}, 'teste-tela-paineis-desconto-funcionario', ${gerente}
       FROM pedido p WHERE p.nome = 'Painéis tela' AND p.tipo = 'balcao' LIMIT 1`);
}

test("gerente: por atendente, por canal, cancelamentos e descontos; cada número abre a lista com a mesma soma", async ({ page }) => {
  cancelamentoEDescontoDoTeste();
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, loginDoCargo("gerente"), exigeSegundoFator(["gerente"]));
  await page.goto(TELA);
  // Por atendente (H2): a célula das vendas abre a lista com a mesma soma.
  const tabela = page.getByTestId("tabela-atendentes");
  await expect(tabela).toBeVisible();
  const celula = tabela.locator("tbody tr").first().locator("td[data-rotulo='Vendas'] button");
  const valor = (await celula.textContent())!.trim();
  await celula.click();
  const gaveta = page.getByTestId("origem");
  await expect(gaveta.getByTestId("origem-soma")).toContainText(valor);
  await expect(gaveta.getByTestId("origem-confere")).toHaveText(/soma o número do painel/);
  await page.keyboard.press("Escape");
  // Cancelamentos: o total abre a lista dos cancelamentos, com o motivo e quem cancelou.
  const cancelado = (await page.getByTestId("numero-cancelamentos").locator("strong").textContent())!.trim();
  await page.getByTestId("numero-cancelamentos").click();
  await expect(page.getByTestId("origem").getByTestId("origem-soma")).toContainText(cancelado);
  await expect(page.getByTestId("origem").getByTestId("origem-lista")).toContainText("Cliente trocou");
  await page.keyboard.press("Escape");
  // Descontos: a contagem, por tipo e por quem autorizou.
  await expect(page.getByTestId("bloco-descontos")).toContainText("Por quem autorizou");
  await page.getByTestId("numero-descontos").click();
  await expect(page.getByTestId("origem").getByTestId("origem-lista")).toContainText("Desconto em %");
  await page.keyboard.press("Escape");
  // "Sem autorização de outra pessoa" não tem pessoa: a linha aparece, mas sem clique (nada de pedir pessoa nula ao servidor).
  const porQuem = page.getByRole("list", { name: "Descontos por quem autorizou" });
  const semOutra = porQuem.locator("li", { hasText: "Sem autorização de outra pessoa" });
  await expect(semOutra).toHaveCount(1);
  await expect(semOutra.locator("button")).toHaveCount(0);
  // Quem autorizou de verdade abre a lista dele, com a mesma contagem.
  const doGerente = porQuem.locator("li button").first();
  const quantos = (await doGerente.locator(".pn-barras__valor").textContent())!.trim();
  await doGerente.click();
  await expect(page.getByTestId("origem").getByTestId("origem-soma")).toContainText(quantos);
  await expect(page.getByTestId("origem")).not.toContainText("Pessoa inválida");
  await page.keyboard.press("Escape");
  // Por canal: a linha abre as vendas daquele canal.
  await page.getByTestId("bloco-por-canal").locator("button").first().click();
  await expect(page.getByTestId("origem").getByTestId("origem-confere")).toHaveText(/soma o número do painel/);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("origem")).toBeHidden();
  // Filtro de categoria: os descontos (do pedido inteiro) dão lugar ao aviso.
  await page.getByRole("navigation", { name: "Categoria" }).locator(".pn-periodo").nth(1).click();
  await expect(page).toHaveURL(/[?&]categoria=\d+/, { timeout: 30_000 });
  await expect(page.getByTestId("bloco-descontos")).toContainText("tire o filtro de categoria");
  // Filtro de atendente.
  await page.getByRole("navigation", { name: "Atendente" }).locator(".pn-periodo").nth(1).click();
  await expect(page).toHaveURL(/[?&]atendente=\d+/, { timeout: 30_000 });
  await expect(page.getByTestId("tabela-atendentes").locator("tbody tr")).toHaveCount(1);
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
  // O desempenho dos colegas pelo nome, não (H2): sem a tabela por atendente, sem "por quem", sem o filtro de atendente.
  await expect(page.getByTestId("tabela-atendentes")).toHaveCount(0);
  await expect(page.locator(".casca__conteudo")).not.toContainText(/Por quem cancelou|Por quem autorizou/);
  await expect(page.getByRole("navigation", { name: "Atendente" })).toHaveCount(0);
  await expect(page.getByTestId("numero-cancelamentos")).toContainText(/unidade/);
  // O filtro de atendente pelo endereço: recusado no servidor (aviso e volta ao Hoje, sem o filtro).
  await page.goto(`${TELA}?atendente=1`);
  await expect(page.getByText("Seu cargo não vê o desempenho de cada pessoa. Mostrando o de hoje.")).toBeVisible();
  await page.goto(TELA);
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

/**
 * Só no teste: duas rodadas de hoje na loja da semente, com o prometido do envio e os toques da cozinha: uma pronta 5 min
 * depois do prometido e outra no prazo (B1 da revisão do PR 742: o atraso médio é só das atrasadas). Gravadas sem os
 * gatilhos (as horas são escolhidas).
 */
async function rodadasDosTemposDoTeste() {
  if (consultar(`SELECT count(*) FROM pedido WHERE nome = 'Tempos tela'`) !== "0") return;
  // Ontem ao meio-dia da loja (L3 da 2ª revisão do PR 742): o dia fica fixo e o teste não depende da hora em que roda.
  const fuso = `(SELECT coalesce(fuso_horario, 'America/Sao_Paulo') FROM unidade ORDER BY id LIMIT 1)`;
  const meioDiaDeOntem = (minutos: number) => `((date_trunc('day', now() AT TIME ZONE ${fuso}) - interval '1 day' + interval '12 hours' + interval '${minutos} minutes') AT TIME ZONE ${fuso})`;
  const autor = `(SELECT id FROM usuario WHERE login = 'gerente.geral')`;
  const coz = `(SELECT id FROM usuario WHERE login = 'cozinheira')`;
  const loja = `(SELECT id FROM unidade ORDER BY id LIMIT 1)`;
  const produto = `(SELECT id FROM produto WHERE ativo AND NOT combo AND tipo_producao_id IS NOT NULL ORDER BY id LIMIT 1)`;
  const tipo = `(SELECT tipo_producao_id FROM produto WHERE id = ${produto})`;
  sql(`INSERT INTO estacao (unidade_id, nome, token_hash, criada_por) SELECT ${loja}, 'Tablet tempos tela', md5(random()::text), ${autor}
       WHERE NOT EXISTS (SELECT 1 FROM estacao WHERE nome = 'Tablet tempos tela')`);
  for (const [atrasoMin, minutos] of [
    [5, 0],
    [-3, 2],
  ] as const)
    sql(`SET session_replication_role = replica;
      WITH p AS (INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por, aberto_em)
          VALUES (${loja}, 'balcao', 'Tempos tela', 'loja', ${autor}, ${meioDiaDeOntem(minutos)}) RETURNING id, aberto_em),
        r AS (INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em, estado, enviada_por, enviada_em)
          SELECT id, 1, ${autor}, aberto_em, 'enviada', ${autor}, aberto_em FROM p RETURNING id, enviada_em),
        e AS (INSERT INTO rodada_estimativa (rodada_id, motivo, pronto_s, previsto_para, faixa_de, faixa_ate, em)
          SELECT id, 'envio', 600, enviada_em + interval '10 minutes', 5, 10, enviada_em FROM r),
        i AS (INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por, lancado_em, unitario_centavos, total_centavos, preco)
          SELECT r.id, ${produto}, 1, ${autor}, r.enviada_em, 1000, 1000, '{}'::jsonb FROM r RETURNING id, rodada_id),
        t AS (INSERT INTO producao_ticket (rodada_id, tipo_producao_id, criado_em) SELECT r.id, ${tipo}, r.enviada_em FROM r RETURNING id, rodada_id, criado_em),
        ti AS (INSERT INTO producao_ticket_item (ticket_id, pedido_item_id, produto_id, quantidade, descricao)
          SELECT t.id, i.id, ${produto}, 1, 'Item do teste' FROM t JOIN i ON i.rodada_id = t.rodada_id RETURNING id, ticket_id)
      INSERT INTO producao_item_evento (ticket_item_id, situacao, prazo_s, por, estacao_id, em)
        SELECT ti.id, x.situacao, CASE WHEN x.situacao = 'preparo' THEN 600 END, ${coz}, (SELECT id FROM estacao WHERE nome = 'Tablet tempos tela'), t.criado_em + x.depois
        FROM ti JOIN t ON t.id = ti.ticket_id
        CROSS JOIN (VALUES ('preparo', interval '1 minute'), ('pronto', interval '${10 + atrasoMin} minutes')) AS x(situacao, depois)`);
}

test("aba Tempos: cozinha, entrega e preparo; o número abre a lista", async ({ page }) => {
  await rodadasDosTemposDoTeste();
  await entrar(page, loginDoCargo("gerente"), exigeSegundoFator(["gerente"]));
  await page.goto(TELA);
  await page.getByRole("navigation", { name: "Painel" }).getByRole("link", { name: "Tempos" }).click();
  await expect(page).toHaveURL(/painel=tempos/, { timeout: 30_000 });
  const tela = page.getByTestId("paineis-tempos");
  await expect(tela).toBeVisible();
  await expect(page.getByTestId("bloco-cozinha")).toBeVisible();
  await expect(page.getByTestId("bloco-entregas")).toBeVisible();
  await expect(page.getByTestId("bloco-preparo")).toBeVisible();
  // As rodadas do teste são de ontem (dia fixo): o número e a gaveta, no Ontem.
  await page.getByRole("navigation", { name: "Período", exact: true }).getByRole("link", { name: "Ontem" }).click();
  await expect(page.getByTestId("paineis-tempos")).toHaveAttribute("data-periodo", "ontem", { timeout: 30_000 });
  const total = (await page.getByTestId("numero-cozinha-total").textContent())!.trim();
  await page.locator('[data-numero="cozinha-total"] button').click();
  const gaveta = page.getByTestId("origem");
  await expect(gaveta.getByTestId("origem-soma")).toContainText(`${total} rodada`);
  // B1 da revisão do PR 742: a lista de todas as rodadas tem rodadas no prazo, e o atraso médio dela é o do painel (só das
  // atrasadas), conferido pela gaveta.
  const atrasoMedio = (await page.getByTestId("numero-cozinha-atraso-medio").textContent())!.trim();
  await expect(gaveta.getByTestId("origem-soma")).toContainText(`atraso médio ${atrasoMedio} (só d`);
  await expect(gaveta.getByTestId("origem-confere")).toHaveText(/soma o número do painel/);
  await page.keyboard.press("Escape");
  await expect(gaveta).toBeHidden();
  // De volta à aba Vendas.
  await page.getByRole("navigation", { name: "Painel" }).getByRole("link", { name: "Vendas" }).click();
  await expect(page.getByTestId("paineis")).toBeVisible({ timeout: 30_000 });
});

/**
 * Só no teste: dois períodos sem venda de ONTEM na loja da semente (dia fixo, sem espera), gravados com rondas (como o
 * worker): o A das 12h às 12h20, fechado, e o B desde as 23h30, ainda aberto. Uma ronda de agora mostra o worker no ar (sem
 * ela, o B terminaria na última ronda; H26).
 */
async function semVendaDoTeste() {
  if (consultar(`SELECT count(*) FROM produto_sem_venda s JOIN produto p ON p.id = s.produto_id WHERE p.nome LIKE 'Sem venda tela%'`) !== "0") return;
  // Ontem, em horas fixas da loja: o dia não depende da hora em que o teste roda.
  const fuso = `(SELECT coalesce(fuso_horario, 'America/Sao_Paulo') FROM unidade ORDER BY id LIMIT 1)`;
  const deOntem = (hora: string) => `((date_trunc('day', now() AT TIME ZONE ${fuso}) - interval '1 day' + interval '${hora}') AT TIME ZONE ${fuso})`;
  const loja = `(SELECT id FROM unidade ORDER BY id LIMIT 1)`;
  const categoria = `(SELECT id FROM categoria ORDER BY id LIMIT 1)`;
  sql(`INSERT INTO produto (nome, categoria_id, preco_centavos) VALUES ('Sem venda tela A', ${categoria}, 1200), ('Sem venda tela B', ${categoria}, 900)`);
  const periodo = (produto: string, inicio: string, fim: string | null) =>
    sql(`WITH r AS (INSERT INTO produto_sem_venda_ronda (unidade_id, em) VALUES (${loja}, ${deOntem(inicio)}) RETURNING id, em),
        s AS (INSERT INTO produto_sem_venda (unidade_id, produto_id, canal, motivo, ronda_id, inicio)
          SELECT ${loja}, (SELECT id FROM produto WHERE nome = '${produto}'), 'loja', 'esgotado', r.id, r.em FROM r RETURNING id)
        ${
          fim
            ? `, f AS (INSERT INTO produto_sem_venda_ronda (unidade_id, em) VALUES (${loja}, ${deOntem(fim)}) RETURNING id, em)
        INSERT INTO produto_sem_venda_fim (sem_venda_id, motivo, ronda_id, em) SELECT s.id, 'voltou', f.id, f.em FROM s, f`
            : "SELECT 1"
        }`);
  periodo("Sem venda tela A", "12 hours", "12 hours 20 minutes");
  periodo("Sem venda tela B", "23 hours 30 minutes", null);
  sql(`INSERT INTO produto_sem_venda_ronda (unidade_id) VALUES (${loja})`);
}

test("aba Venda perdida: o tempo sem venda, a estimativa com a conta à mostra; o número abre os períodos", async ({ page }) => {
  await semVendaDoTeste();
  await entrar(page, loginDoCargo("gerente"), exigeSegundoFator(["gerente"]));
  await page.goto(TELA);
  await page.getByRole("navigation", { name: "Painel" }).getByRole("link", { name: "Venda perdida" }).click();
  await expect(page).toHaveURL(/painel=venda-perdida/, { timeout: 30_000 });
  await expect(page.getByTestId("paineis-venda-perdida")).toBeVisible();
  // Os períodos do teste são de ontem (dia fixo).
  await page.getByRole("navigation", { name: "Período", exact: true }).getByRole("link", { name: "Ontem" }).click();
  await expect(page.getByTestId("paineis-venda-perdida")).toHaveAttribute("data-periodo", "ontem", { timeout: 30_000 });
  await expect(page.getByTestId("conta-da-estimativa")).toContainText("4 semanas anteriores");
  await expect(page.getByTestId("numero-sem-venda-reais")).toBeVisible();
  const tempo = (await page.getByTestId("numero-sem-venda-tempo").textContent())!.trim();
  await page.locator('[data-numero="sem-venda-tempo"] button').click();
  const gaveta = page.getByTestId("origem");
  await expect(gaveta.getByTestId("origem-soma")).toContainText(`${tempo} sem venda`);
  await expect(gaveta.getByTestId("origem-confere")).toHaveText(/soma o número do painel/);
  await expect(gaveta.getByTestId("origem-lista")).toContainText("Sem venda tela A");
  await expect(gaveta.getByTestId("origem-lista")).toContainText("ainda sem venda");
  await page.keyboard.press("Escape");
  await expect(gaveta).toBeHidden();
  // O produto abre os períodos dele.
  await page.getByRole("list", { name: "Tempo sem venda por produto" }).locator("li", { hasText: "Sem venda tela A" }).locator("button").click();
  await expect(gaveta.getByTestId("origem-soma")).toContainText("1 vez, 20 min sem venda");
  await expect(gaveta.getByTestId("origem-confere")).toHaveText(/soma o número do painel/);
  await page.keyboard.press("Escape");
  // Personalizado pelo endereço: cai para 7 dias, com a pílula marcada e o aviso.
  await page.goto(`${TELA}?painel=venda-perdida&periodo=personalizado&de=2026-12-01&ate=2026-12-02`);
  await expect(page.getByTestId("paineis-venda-perdida")).toHaveAttribute("data-periodo", "7dias");
  await expect(page.getByTestId("paineis-venda-perdida")).toContainText("não tem o período personalizado");
});

test("aba Venda perdida: o supervisor sem R$", async ({ page }) => {
  await semVendaDoTeste();
  await entrar(page, "supervisor");
  await page.goto(`${TELA}?painel=venda-perdida&periodo=ontem`);
  await expect(page.getByTestId("numero-sem-venda-tempo")).toBeVisible();
  await expect(page.getByTestId("numero-sem-venda-reais")).toHaveCount(0);
  await expect(page.getByTestId("paineis-venda-perdida")).not.toContainText("R$");
});

/**
 * Só no teste: um ingrediente da cozinha com 1000 g que entraram e 200 g consumidos ONTEM ao meio-dia da loja (dia fixo),
 * gravados sem os gatilhos, com o estoque consistente (saldo, linhas, totais e movimentos batem); o estoque de verdade é
 * testado em packages/dominio/testes/paineis-estoque.teste.ts.
 */
function estoqueDoTeste() {
  if (consultar(`SELECT count(*) FROM ingrediente WHERE nome = 'Farinha painéis tela'`) !== "0") return;
  const fuso = `(SELECT coalesce(fuso_horario, 'America/Sao_Paulo') FROM unidade ORDER BY id LIMIT 1)`;
  const ontem = (h: string) => `((date_trunc('day', now() AT TIME ZONE ${fuso}) - interval '1 day' + interval '${h}') AT TIME ZONE ${fuso})`;
  const autor = `(SELECT id FROM usuario WHERE login = 'gerente.geral')`;
  sql(`SET session_replication_role = replica;
    WITH g AS (INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque) VALUES ('Farinha painéis tela', 'g', 'g', 'cozinha') RETURNING id),
      e AS (INSERT INTO estoque_item (ingrediente_id, quantidade, valor_centavos) SELECT id, 800, 800 FROM g RETURNING id),
      m1 AS (INSERT INTO estoque_movimento (tipo, autor_id, criado_em) VALUES ('entrada', ${autor}, ${ontem("11 hours")}) RETURNING id),
      l AS (INSERT INTO estoque_lote (item_id, movimento_id, criado_em) SELECT e.id, m1.id, ${ontem("11 hours")} FROM e, m1 RETURNING id, item_id),
      m2 AS (INSERT INTO estoque_movimento (tipo, autor_id, criado_em) VALUES ('consumo', ${autor}, ${ontem("12 hours")}) RETURNING id),
      s AS (INSERT INTO estoque_saldo (lote_id, area, local, bloqueado, item_id, quantidade) SELECT l.id, 'cozinha', 'em_uso', false, l.item_id, 800 FROM l),
      mi AS (INSERT INTO estoque_movimento_item (movimento_id, item_id, quantidade, valor_centavos, quantidade_depois, valor_depois)
        SELECT m1.id, l.item_id, 1000, 1000, 1000, 1000 FROM m1, l UNION ALL SELECT m2.id, l.item_id, -200, -200, 800, 800 FROM m2, l)
    INSERT INTO estoque_movimento_linha (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade)
      SELECT m1.id, l.item_id, l.id, 'cozinha', 'em_uso', false, 1000 FROM m1, l
      UNION ALL SELECT m2.id, l.item_id, l.id, 'cozinha', 'em_uso', false, -200 FROM m2, l`);
}

test("aba Estoque: o giro com a conta à mostra; o consumo abre os movimentos; o supervisor sem a cozinha", async ({ page }) => {
  estoqueDoTeste();
  await entrar(page, loginDoCargo("gerente"), exigeSegundoFator(["gerente"]));
  await page.goto(TELA);
  await page.getByRole("navigation", { name: "Painel" }).getByRole("link", { name: "Estoque" }).click();
  await expect(page).toHaveURL(/painel=estoque/, { timeout: 30_000 });
  await page.getByRole("navigation", { name: "Período", exact: true }).getByRole("link", { name: "Ontem" }).click();
  await expect(page.getByTestId("paineis-estoque")).toHaveAttribute("data-periodo", "ontem", { timeout: 30_000 });
  await expect(page.getByTestId("conta-do-giro")).toContainText("consumo do período ÷ estoque médio");
  await expect(page.getByTestId("conta-do-giro")).toContainText("últimos 28 dias");
  // L3 da 2ª revisão do PR 761: o alerta é mais completo em 7 dias ou no Mês (o Hoje só lista o que teve consumo hoje).
  await expect(page.locator('[data-numero="estoque-acabando"]')).toContainText("mais completo em 7 dias ou no Mês");
  // L2: o item com menos de 28 dias de movimento avisa.
  await expect(page.getByTestId("tabela-giro").locator("tr", { hasText: "Farinha painéis tela" })).toContainText("menos de 28 dias de movimento");
  const linha = page.getByTestId("tabela-giro").locator("tr", { hasText: "Farinha painéis tela" });
  await expect(linha).toContainText("200 g");
  await linha.locator("td[data-rotulo='Consumo'] button").click();
  const gaveta = page.getByTestId("origem");
  await expect(gaveta.getByTestId("origem-soma")).toContainText("Consumo 200 (1 movimento)");
  await expect(gaveta.getByTestId("origem-confere")).toHaveText(/soma o número do painel/);
  await page.keyboard.press("Escape");
  // "Itens com consumo" abre a lista inteira, com a mesma contagem.
  const itens = (await page.getByTestId("numero-estoque-itens").textContent())!.trim();
  await page.locator('[data-numero="estoque-itens"] button').click();
  await expect(gaveta.getByTestId("origem-soma")).toContainText(`${itens} ite`);
  await expect(gaveta.getByTestId("origem-confere")).toHaveText(/soma o número do painel/);
  await page.keyboard.press("Escape");
  // O supervisor cuida só do salão: sem a cozinha.
  await entrar(page, "supervisor");
  await page.goto(`${TELA}?painel=estoque&periodo=ontem`);
  await expect(page.getByTestId("paineis-estoque")).toBeVisible();
  await expect(page.getByTestId("paineis-estoque")).not.toContainText("Farinha painéis tela");
  await page.goto(`${TELA}?painel=estoque&area=cozinha`);
  await expect(page.getByTestId("paineis-estoque")).toContainText("Seu cargo não cuida desta área do estoque.");
});

/**
 * Só no teste: duas mesas ocupadas ONTEM (dia fixo), em horas fixas da loja: a mesa 1 das 12h às 13h e o Mesão das 12h30 às
 * 13h. E uma no dia da comparação de Ontem (8 dias atrás), aberta às 12h e fechada só 2 dias depois: na comparação ela estava
 * aberta até essa hora, sem nenhuma mesa fechada. Gravadas sem os gatilhos (o salão de verdade é testado em
 * packages/dominio/testes/paineis-salao.teste.ts).
 */
function salaoDoTeste() {
  const fuso = `(SELECT coalesce(fuso_horario, 'America/Sao_Paulo') FROM unidade ORDER BY id LIMIT 1)`;
  const ontem = (h: string, dias = 1) => `((date_trunc('day', now() AT TIME ZONE ${fuso}) - interval '${dias} days' + interval '${h}') AT TIME ZONE ${fuso})`;
  if (consultar(`SELECT count(*) FROM pedido WHERE tipo = 'mesa' AND mesa = 'm9' AND aberto_em = ${ontem("12 hours 30 minutes")}`) !== "0") return;
  const autor = `(SELECT id FROM usuario WHERE login = 'gerente.geral')`;
  const loja = `(SELECT id FROM unidade ORDER BY id LIMIT 1)`;
  for (const [mesa, de, ate] of [
    ["m1", ontem("12 hours"), ontem("13 hours")],
    ["m9", ontem("12 hours 30 minutes"), ontem("13 hours")],
    ["m2", ontem("12 hours", 8), ontem("12 hours", 6)],
  ] as const)
    sql(`SET session_replication_role = replica;
      WITH p AS (INSERT INTO pedido (unidade_id, tipo, mesa, canal, aberto_por, aberto_em) VALUES (${loja}, 'mesa', '${mesa}', 'loja', ${autor}, ${de}) RETURNING id)
      INSERT INTO pedido_fim (pedido_id, situacao, por, em) SELECT id, 'fechado', ${autor}, ${ate} FROM p`);
}

test("aba Salão: as mesas ocupadas, o tempo médio, o giro por horário e as mais usadas; o número abre as ocupações", async ({ page }) => {
  salaoDoTeste();
  await entrar(page, loginDoCargo("gerente"), exigeSegundoFator(["gerente"]));
  await page.goto(TELA);
  await page.getByRole("navigation", { name: "Painel" }).getByRole("link", { name: "Salão" }).click();
  await expect(page).toHaveURL(/painel=salao/, { timeout: 30_000 });
  await page.getByRole("navigation", { name: "Período", exact: true }).getByRole("link", { name: "Ontem" }).click();
  await expect(page.getByTestId("paineis-salao")).toHaveAttribute("data-periodo", "ontem", { timeout: 30_000 });
  await expect(page.getByTestId("conta-do-salao")).toContainText("o pedido cancelado não conta");
  await expect(page.getByTestId("conta-do-salao")).toContainText("Pago e Entregue");
  const ocupacoes = (await page.getByTestId("numero-salao-ocupacoes").textContent())!.trim();
  const gaveta = page.getByTestId("origem");
  // As ocupações abrem a lista inteira (com as abertas); o tempo médio, só as fechadas.
  // L1 da 2ª revisão do PR 767: na comparação nenhuma mesa tinha fechado: "Ainda sem fechar", não "0 s".
  await expect(page.locator('[data-numero="salao-tempo-medio"]')).toContainText("Ainda sem fechar");
  await expect(page.locator('[data-numero="salao-tempo-medio"]')).not.toContainText(": 0 s");
  await page.locator('[data-numero="salao-ocupacoes"] button').click();
  await expect(gaveta.getByTestId("origem-soma")).toContainText(`${ocupacoes} ocupaç`);
  await expect(gaveta.getByTestId("origem-confere")).toHaveText(/soma o número do painel/);
  await expect(gaveta.getByTestId("origem-lista")).not.toContainText("aberta até essa hora");
  // L2: na lista da comparação, a mesa que fechou depois do corte estava "aberta até essa hora" (não "ainda aberta").
  await gaveta.getByRole("button", { name: /^Comparação/ }).click();
  await expect(gaveta.locator('[data-periodo="anterior"]')).toHaveAttribute("aria-current", "page");
  await expect(gaveta.getByTestId("origem-lista")).toContainText("aberta até essa hora");
  await expect(gaveta.getByTestId("origem-lista")).not.toContainText("ainda aberta");
  await page.keyboard.press("Escape");
  await page.locator('[data-numero="salao-tempo-medio"] button').click();
  await expect(gaveta.getByTestId("origem-soma")).toContainText("tempo médio");
  await expect(gaveta.getByTestId("origem-confere")).toHaveText(/soma o número do painel/);
  await expect(gaveta.getByTestId("origem-lista")).toContainText("Mesão");
  await page.keyboard.press("Escape");
  // A mesa abre as ocupações dela.
  await page.getByRole("list", { name: "Ocupações por mesa" }).locator("li", { hasText: "Mesão" }).locator("button").click();
  await expect(gaveta.getByTestId("origem-soma")).toContainText("tempo médio 30 min");
  await expect(gaveta.getByTestId("origem-confere")).toHaveText(/soma o número do painel/);
  await page.keyboard.press("Escape");
  // L3 da revisão do PR 767: em 7 dias, o giro divide por todos os dias, inclusive os de loja fechada.
  await page.getByRole("navigation", { name: "Período", exact: true }).getByRole("link", { name: "7 dias" }).click();
  await expect(page.getByTestId("paineis-salao")).toHaveAttribute("data-periodo", "7dias", { timeout: 30_000 });
  await expect(page.getByTestId("conta-do-salao")).toContainText("inclusive os dias com a loja fechada");
  // O financeiro não vê os pedidos: a aba fica vazia, com o porquê.
  await entrar(page, "financeiro");
  await page.goto(`${TELA}?painel=salao&periodo=ontem`);
  await expect(page.getByTestId("paineis-salao")).toContainText("seu cargo não vê os pedidos");
});

test("aba Tempos: o supervisor sem entregas (são do delivery)", async ({ page }) => {
  await entrar(page, "supervisor");
  await page.goto(`${TELA}?painel=tempos`);
  await expect(page.getByTestId("bloco-cozinha")).toBeVisible();
  await expect(page.getByTestId("bloco-entregas")).toHaveCount(0);
});

test("aba Tempos: o financeiro não vê os tempos (são listas de pedidos)", async ({ page }) => {
  await entrar(page, "financeiro");
  await page.goto(`${TELA}?painel=tempos`);
  await expect(page.getByTestId("paineis-tempos")).toContainText("seu cargo não vê os pedidos");
});

for (const cargo of ["caixa", "atendente"] as const)
  test(`${cargo}: recusado pelo endereço`, async ({ page }) => {
    await entrar(page, cargo);
    await page.goto(TELA);
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
  });
