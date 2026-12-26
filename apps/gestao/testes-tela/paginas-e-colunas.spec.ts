import { expect, test, type Page } from "@playwright/test";
import { entrar } from "./ajudas";

/**
 * O botão "Colunas" e a volta à página 1 das listas (faxina, item 60). As duas coisas estão prontas na lista padrão
 * (lista-padrao/colunas-e-pagina.ts); aqui, tela por tela, com 120 linhas (a resposta da API é trocada no navegador; o
 * servidor não muda): mudar a busca volta à página 1, esconder uma coluna não, e cada tela mantém o próprio jeito ao
 * mudar a ordem (umas voltam à página 1, outras ficam onde estão).
 */
const TOTAL = 120;
const nome = (n: number) => `Linha ${String(n).padStart(3, "0")}`;
const varias = <T,>(uma: (n: number) => T) => Array.from({ length: TOTAL }, (_, i) => uma(i + 1));
const QUANDO = "2026-12-20T15:00:00.000Z";

type Lista = {
  nome: string;
  caminho: string;
  api: string;
  /** Monta a resposta com 120 linhas a partir da de verdade. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- cada API tem a própria forma
  resposta: (deVerdade: any) => unknown;
  coluna: string;
  ordemVolta: boolean;
};
const LISTAS: Lista[] = [
  { nome: "Produtos", caminho: "/cadastros/produtos", api: "/api/cadastros/produtos/lista", coluna: "Categoria", ordemVolta: false,
    resposta: (d) => ({ ...d, linhas: varias((n) => ({ ...d.linhas[0], produto: { ...d.linhas[0].produto, id: 900000 + n, nome: nome(n) } })) }) },
  { nome: "Ingredientes", caminho: "/cadastros", api: "/api/cadastros/ingredientes", coluna: "Área", ordemVolta: false,
    resposta: (d) => ({ ...d, ingredientes: varias((n) => ({ ...d.ingredientes[0], id: 900000 + n, nome: nome(n) })) }) },
  { nome: "Fichas técnicas", caminho: "/cadastros/fichas", api: "/api/fichas", coluna: "Tipo", ordemVolta: false,
    resposta: (d) => ({ ...d, fichas: varias((n) => ({ id: 900000 + n, tipo: "preparo", nome: nome(n), produtoId: null, tamanhoId: null, adicionalId: null, unidadeRendimento: "g", ativo: true, versao: 1, atualizadaEm: QUANDO, completa: true, pendencias: 0, custoCentavos: 100, custoParcial: false, custoPbLoja: null, custoPbDelivery: null, foraDoCardapio: false, alergenicos: { situacao: "conferido", contem: [], podeConter: [], aConferir: [] } })) }) },
  { nome: "Funcionários", caminho: "/funcionarios", api: "/api/usuarios", coluna: "Cargos", ordemVolta: false,
    resposta: (d) => varias((n) => ({ ...d[0], id: 900000 + n, nome: nome(n), login: `linha.${n}`, ativo: true })) },
  { nome: "Empresas", caminho: "/empresas", api: "/api/empresas/orcamentos*", coluna: "Pessoas", ordemVolta: true,
    resposta: () => varias((n) => ({ id: 900000 + n, recebidoEm: QUANDO, servico: "evento", pacote: null, dataEvento: "2027-03-10", pessoas: n, empresa: nome(n), situacao: "novo", prazoCurto: false })) },
  { nome: "Devoluções online", caminho: "/devolucoes-online", api: "/api/devolucoes-online?*", coluna: "Valor", ordemVolta: true,
    resposta: () => ({ devolucoes: varias((n) => ({ id: 900000 + n, pedidoId: n, forma: "pix", valorCentavos: 100 * n, motivo: nome(n), situacao: "pendente", falhas: 0, erro: null, proximaEm: null, criadaEm: QUANDO, devolvidaEm: null, simulacao: true })), cortado: false, podeDevolver: true }) },
  { nome: "Clube: membros", caminho: "/clube/membros", api: "/api/clube/membros", coluna: "E-mail", ordemVolta: true,
    resposta: () => ({ membros: varias((n) => ({ contaId: 900000 + n, nome: nome(n), email: `linha${n}@exemplo.test`, telefone: "11900000000", situacao: "no_clube", motivoDaSaida: null, entrouEm: QUANDO, saiuEm: null, compras: n, carrinhosSemCompra: 0, saldoDePontos: 0 })), cortada: false }) },
  { nome: "Clube: para conferir", caminho: "/clube/entradas", api: "/api/clube/entradas", coluna: "Situação", ordemVolta: true,
    resposta: () => varias((n) => ({ id: 900000 + n, pedidaEm: QUANDO, situacao: "para_conferir", quem: { contaId: 900000 + n, nome: nome(n), emailMascarado: "l***@exemplo.test" }, batidas: [], decisao: null, cpfAindaEmOutraConta: false })) },
  { nome: "Alterações de pedidos", caminho: "/alteracoes", api: "/api/pedidos/alteracoes*", coluna: "Estoque", ordemVolta: true,
    resposta: () => ({ alteracoes: varias((n) => ({ id: 900000 + n, em: QUANDO, por: "Teste", pedidoId: n, pedido: `Mesa ${n}`, produto: nome(n), quantidade: 1, motivoTipo: "lancado_errado", motivo: "teste", materialServe: true, valorCentavos: 100 })), cortado: false }) },
  { nome: "Notas fiscais", caminho: "/notas-fiscais", api: "/api/fiscal/notas*", coluna: "Valor", ordemVolta: true,
    resposta: () => varias((n) => ({ id: 900000 + n, pedidoId: n, rotulo: nome(n), situacao: "autorizada", serie: 1, numero: n, totalCentavos: 100, criadaEm: new Date().toISOString(), atualizadaEm: QUANDO, motivo: null, aInutilizar: false })) },
];

const paginacao = (page: Page) => page.getByRole("navigation", { name: "Páginas da lista" });
const proxima = (page: Page) => page.getByRole("button", { name: "Próxima página" }).click();
const titulos = (page: Page) => page.locator("table.lp-tabela thead th").evaluateAll((l) => l.map((x) => x.textContent!.replace(/[↕↑↓]/g, "").trim()));

for (const l of LISTAS) {
  test(`${l.nome}: colunas e página`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, "programador", true);
    await page.route(`**${l.api}`, async (rota) => {
      const r = await rota.fetch();
      await rota.fulfill({ response: r, json: l.resposta(await r.json()) });
    });
    await page.goto(l.caminho);
    await expect(paginacao(page)).toContainText("1–50 de 120");
    await expect(page.locator("table.lp-tabela tbody tr")).toHaveCount(50);

    // Coluna: some e volta, sem sair da página 2.
    await proxima(page);
    await expect(paginacao(page)).toContainText("51–100 de 120");
    const antes = await titulos(page);
    expect(antes).toContain(l.coluna);
    await page.getByRole("button", { name: /^Colunas/ }).click();
    const item = page.getByRole("menuitemcheckbox", { name: l.coluna, exact: true });
    await expect(page.getByRole("menuitemcheckbox", { name: /\(sempre\)/ }).first()).toBeDisabled();
    await item.click();
    await expect.poll(() => titulos(page)).toEqual(antes.filter((t) => t !== l.coluna));
    await item.click();
    await expect.poll(() => titulos(page)).toEqual(antes);
    await page.keyboard.press("Escape");
    await expect(paginacao(page)).toContainText("51–100 de 120");

    // Ordem: cada tela do seu jeito.
    await page.locator("table.lp-tabela thead .lp-tabela__ordenar").first().click();
    await expect(page.locator("th[aria-sort=ascending]")).toHaveCount(1);
    await expect(paginacao(page)).toContainText(l.ordemVolta ? "1–50 de 120" : "51–100 de 120");

    // Última página e volta ao mudar a busca (que acha todas de novo) e ao limpar.
    while (await page.getByRole("button", { name: "Próxima página" }).isEnabled()) await proxima(page);
    await expect(paginacao(page)).toContainText("101–120 de 120");
    await expect(page.locator("table.lp-tabela tbody tr")).toHaveCount(20);
    const busca = page.locator(".lp-busca input");
    await busca.fill("Linha");
    await expect(paginacao(page)).toContainText("1–50 de 120");
    await proxima(page);
    await busca.fill("");
    await expect(paginacao(page)).toContainText("1–50 de 120");
  });
}

test("Produtos: mudar a busca limpa o que estava marcado", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "programador", true);
  await page.goto("/cadastros/produtos");
  await page.locator("table.lp-tabela tbody [role=checkbox]").first().click();
  await expect(page.locator(".lp-selecao")).toContainText("1 selecionado");
  await page.locator(".lp-busca input").fill("a");
  await expect(page.locator(".lp-selecao")).toHaveCount(0);
});

test("Reposição: mudar a busca, o fornecedor ou a aba limpa o que estava marcado (o pedido de compra nunca leva item fora da vista)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "programador", true);
  const item = (n: number, area: string, fornecedor: string) => ({
    itemId: 900000 + n, ingredienteId: n, preparoId: null, nome: nome(n), unidade: "kg", area, situacao: "repor", quantidade: "1", aReceber: "0", saudavel: "5", emergencia: "1",
    paraRepor: "4", usandoGuardado: false, fornecedor: { id: 900000 + n, nome: fornecedor, prazoEntregaDias: 2 }, desde: QUANDO, emUso: "1", guardado: "0", duraDias: 3, valorSugeridoCentavos: "400",
  });
  await page.route("**/api/estoque/reposicao", (rota) =>
    rota.fulfill({ json: { itens: [item(1, "cozinha", "Moinho teste"), item(2, "cozinha", "Mercado teste"), item(3, "bebidas_salao", "Bebidas teste")], podeVerCusto: true, diasDoRitmo: 28 } }),
  );
  await page.goto("/estoque/compras");
  const tela = page.getByTestId("reposicao");
  const caixas = tela.locator("table.lp-tabela tbody [role=checkbox]");
  const barra = tela.locator(".lp-selecao");
  const marcarAsDuas = async () => {
    await expect(caixas).toHaveCount(2);
    for (const i of [0, 1]) await caixas.nth(i).click();
    await expect(barra).toContainText("2 selecionados");
  };
  const nadaMarcado = async () => {
    await expect(barra).toHaveCount(0);
    await expect(tela.locator("table.lp-tabela tbody [role=checkbox][aria-checked=true]")).toHaveCount(0);
  };

  // Busca: some a seleção, e o que saiu da vista não volta marcado ao limpar a busca.
  await marcarAsDuas();
  await tela.locator(".lp-busca input").fill("001");
  await expect(caixas).toHaveCount(1);
  await nadaMarcado();
  await tela.locator(".lp-busca input").fill("");
  await expect(caixas).toHaveCount(2);
  await nadaMarcado();

  // Fornecedor.
  await marcarAsDuas();
  await tela.locator(".lp-chip", { hasText: /^Fornecedor/ }).click();
  await page.getByRole("menuitemradio", { name: "Mercado teste" }).click();
  await expect(caixas).toHaveCount(1);
  await nadaMarcado();
  await tela.locator(".lp-chip", { hasText: /^Fornecedor/ }).click();
  await page.getByRole("menuitemradio").first().click();
  await expect(caixas).toHaveCount(2);

  // Aba.
  await marcarAsDuas();
  await tela.getByRole("tab", { name: /^Salão/ }).click();
  await expect(caixas).toHaveCount(1);
  await nadaMarcado();
});

test("a lista encolheu com a pessoa na última página: mostra a última que existe, nunca uma página vazia", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.install();
  await entrar(page, "programador", true);
  // Devoluções lê de novo sozinha a cada 30 s: ninguém mexeu em filtro, então a chave não muda.
  const lista = LISTAS.find((l) => l.nome === "Devoluções online")!;
  let quantas = TOTAL;
  await page.route(`**${lista.api}`, (rota) => {
    const r = lista.resposta(null) as { devolucoes: unknown[] };
    return rota.fulfill({ json: { ...r, devolucoes: r.devolucoes.slice(0, quantas) } });
  });
  await page.goto(lista.caminho);
  await proxima(page);
  await proxima(page);
  await expect(paginacao(page)).toContainText("101–120 de 120");
  quantas = 60;
  await page.clock.runFor(31_000);
  await expect(paginacao(page)).toContainText("51–60 de 60");
  await expect(paginacao(page)).toContainText("Página 2 de 2");
  await expect(page.locator("table.lp-tabela tbody tr")).toHaveCount(10);
});
