import { expect, test, type Page } from "@playwright/test";
import { ITENS_DO_MENU_AGRUPADO, temAcaoDoItem } from "../../../packages/dominio/src/menu-da-gestao";
import { NOME_DO_PERIODO, acaoDoDinheiro } from "../../../packages/dominio/src/painel-hoje-comum";
import { exigeSegundoFator, pode } from "../../../packages/dominio/src/permissoes";
import { entrar, loginDoCargo, semEstouroDeLargura } from "./ajudas";

/**
 * Tela Hoje (decisão 0042, parte 2): entra com cada cargo do menu agrupado e confere o que aparece e o que
 * não aparece. Quem decide é o servidor (painel-hoje.teste.ts testa os números contra o banco); aqui, que a
 * tela mostra só o que veio e que cada botão do "Precisa de você" leva a uma tela que o cargo abre.
 */
test.describe.configure({ mode: "serial" });

const CASOS: { cargo: string; titulo: string; dinheiro: boolean; mes: boolean; caixas: boolean }[] = [
  { cargo: "dono", titulo: "sócio investidor", dinheiro: true, mes: true, caixas: true },
  { cargo: "gerente_geral", titulo: "sócio gerente", dinheiro: true, mes: true, caixas: true },
  { cargo: "gerente", titulo: "gerente (não sócio)", dinheiro: true, mes: false, caixas: true },
  { cargo: "supervisor", titulo: "supervisor", dinheiro: false, mes: false, caixas: false },
];

const numero = (page: Page, id: string) => page.locator(`.hoje-numero[data-numero="${id}"]`);

for (const caso of CASOS) {
  test(`${caso.titulo}: a tela Hoje mostra só o que o cargo pode ver`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, loginDoCargo(caso.cargo), exigeSegundoFator([caso.cargo]));
    expect(new URL(page.url()).pathname).toBe("/");
    const tela = page.getByTestId("tela-hoje");
    await expect(tela).toBeVisible();
    await expect(tela).toHaveAttribute("data-periodo", "hoje");

    // Períodos: Hoje, Ontem, 7 dias e, só com o faturamento, Mês.
    const periodos = await page.locator(".hoje__periodo").allTextContents();
    expect(periodos).toEqual(["hoje", "ontem", "7dias", ...(caso.mes ? ["mes"] : [])].map((p) => NOME_DO_PERIODO[p as "hoje"]));
    expect(pode(caso.cargo, acaoDoDinheiro("mes"))).toBe(caso.mes);

    // Números: vendas e tíquete só com o dinheiro do dia; pedidos, preparo e à venda para todos estes cargos.
    await expect(numero(page, "vendas")).toHaveCount(caso.dinheiro ? 1 : 0);
    await expect(numero(page, "ticket")).toHaveCount(caso.dinheiro ? 1 : 0);
    await expect(numero(page, "pedidos")).toBeVisible();
    await expect(numero(page, "preparo")).toBeVisible();
    await expect(numero(page, "a-venda")).toBeVisible();
    await expect(page.getByTestId("numero-a-venda")).toHaveText(/^\d+ de \d+$/);
    // Parte 3: o selo do À venda é coerente; com nada à venda ou sem ficha técnica, diz o motivo (nunca "Nada acabando").
    const selo = (await page.getByTestId("selo-a-venda").textContent())!.trim();
    if ((await page.getByTestId("numero-a-venda").textContent())!.startsWith("0 de") || /ficha/.test(selo)) {
      expect(selo).not.toBe("Nada acabando");
      await expect(page.getByTestId("motivo-a-venda")).toBeVisible();
    }
    if (caso.dinheiro) await expect(page.getByTestId("numero-vendas")).toHaveText(/^R\$ [\d.]+,\d{2}$/);
    else {
      // Supervisor: nenhum valor de vendas nem de caixa; o único "R$" possível é o da autorização que ele aprova.
      await expect(page.locator(".hoje-numeros")).not.toContainText("R$");
      await expect(numero(page, "pedidos")).toContainText("Pedidos do salão");
      const foraDaAutorizacao = await page.locator(".casca__conteudo").evaluate((main) => {
        const achados: string[] = [];
        const andar = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
        for (let t = andar.nextNode(); t; t = andar.nextNode()) {
          if (!/R\$/.test(t.textContent ?? "")) continue;
          const linha = t.parentElement?.closest('.hoje-precisa__item[data-chave^="autorizacao-"]');
          if (!linha || !linha.querySelector(".hoje-precisa__botao")?.textContent?.includes("Aprovar")) achados.push((t.textContent ?? "").trim());
        }
        return achados;
      });
      expect(foraDaAutorizacao).toEqual([]);
    }
    // Gráfico de vendas (dinheiro) com legenda e a tabela para leitor de tela.
    await expect(page.getByTestId("grafico-de-vendas")).toHaveCount(caso.dinheiro ? 1 : 0);
    if (caso.dinheiro) {
      await expect(page.getByRole("heading", { name: "Vendas por hora" })).toBeVisible();
      await expect(page.locator(".hoje-grafico table caption")).toHaveText(/Vendas por hora: Hoje e .+ passad[oa]/);
    }

    // Precisa de você: a lista ou "Tudo em dia"; cada botão leva a uma tela que o cargo abre.
    const precisa = page.getByTestId("precisa-de-voce");
    await expect(precisa).toBeVisible();
    const destinos = await precisa.locator(".hoje-precisa__botao").evaluateAll((els) => els.map((e) => e.getAttribute("href")!));
    if (destinos.length === 0) await expect(page.getByTestId("tudo-em-dia")).toBeVisible();
    for (const d of destinos) {
      const item = ITENS_DO_MENU_AGRUPADO.find((i) => i.caminho === d.split("?")[0]);
      expect(item, `destino ${d} é uma tela do menu`).toBeTruthy();
      expect(temAcaoDoItem(caso.cargo, item!.acao), `${caso.cargo} abre ${d}`).toBe(true);
    }
    // Um só laranja forte: no máximo um botão principal no "Precisa de você".
    expect(await precisa.locator(".erp-botao--primario").count()).toBeLessThanOrEqual(1);

    // Cozinha, caixas abertos e quem está trabalhando (o próprio cargo entrou agora: está no turno).
    await expect(page.getByTestId("bloco-cozinha")).toBeVisible();
    await expect(page.getByTestId("bloco-caixas")).toHaveCount(caso.caixas ? 1 : 0);
    await expect(page.getByTestId("bloco-equipe")).toBeVisible();
    await expect(page.getByTestId("bloco-equipe")).toContainText(`Teste ${caso.cargo.replace("_", " ")}`);
    // Ações rápidas são do celular.
    await expect(page.locator(".hoje-acoes")).toBeHidden();
    await semEstouroDeLargura(page);

    // Período "Mês": quem tem o faturamento abre; quem não tem volta ao Hoje com o aviso (o servidor recusa).
    await page.goto("/?periodo=mes");
    if (caso.mes) {
      await expect(tela).toHaveAttribute("data-periodo", "mes");
      await expect(numero(page, "vendas")).toContainText("Vendas do mês");
      await expect(page.getByRole("heading", { name: "Vendas por dia" })).toBeVisible();
    } else {
      await expect(page.getByRole("alert").filter({ hasText: "Seu cargo não vê este período" })).toBeVisible();
      await expect(tela).toHaveAttribute("data-periodo", "hoje");
      await expect(page.locator(".hoje-numeros")).not.toContainText("do mês");
    }
    // 7 dias pelo botão.
    await page.locator('.hoje__periodo[data-periodo="7dias"]').click();
    await expect(tela).toHaveAttribute("data-periodo", "7dias");
    await expect(page.locator('.hoje__periodo[aria-current="page"]')).toHaveText("7 dias");
  });
}

test("celular: números em 2 colunas, ações rápidas que existem e o cargo do topo inteiro", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "dono", true);
  await expect(page.getByTestId("tela-hoje")).toBeVisible();
  // O cargo não corta mais ("Sócio investid…"): a pílula inteira cabe no topo.
  const cargo = page.locator(".casca__cargo");
  await expect(page.getByTestId("cargo-ativo")).toHaveText("Sócio investidor");
  const corte = await cargo.evaluate((e) => {
    const quem = e.parentElement!.getBoundingClientRect();
    const r = e.getBoundingClientRect();
    return { sobra: e.scrollWidth - e.clientWidth, direita: r.right - quem.right };
  });
  expect(corte.sobra).toBeLessThanOrEqual(0);
  expect(corte.direita).toBeLessThanOrEqual(0.5);
  // Números em duas colunas.
  const lados = await page.locator(".hoje-numero").evaluateAll((els) => els.slice(0, 2).map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(lados[0]).toBe(lados[1]);
  // Ações rápidas: só telas que existem e que o cargo abre.
  const acoes = page.locator(".hoje-acoes__acao");
  await expect(acoes.first()).toBeVisible();
  for (const href of await acoes.evaluateAll((els) => els.map((e) => e.getAttribute("href")!))) {
    // A ação pode levar a uma seção (ex.: Pausar venda → Configurações, Loja e horários).
    const item = ITENS_DO_MENU_AGRUPADO.find((i) => i.caminho === href.split("?")[0]);
    expect(item, `ação rápida ${href} é uma tela que existe`).toBeTruthy();
    expect(temAcaoDoItem("dono", item!.acao)).toBe(true);
  }
  // Botões do "Precisa de você" com 48 px no celular.
  for (const a of await page.locator(".hoje-precisa__botao:visible").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height)))
    expect(a).toBeGreaterThanOrEqual(48);
  await semEstouroDeLargura(page);
});

test("caixa: continua no aplicativo dele (a tela Hoje é de quem usa a gestão inteira)", async ({ page }) => {
  await entrar(page, "caixa");
  expect(new URL(page.url()).pathname).toBe("/caixa");
  await page.goto("/");
  await expect(page.getByTestId("tela-hoje")).toHaveCount(0);
});
