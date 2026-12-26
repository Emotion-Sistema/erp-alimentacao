import { expect, test, type Page, type Route } from "@playwright/test";
import { URL_LOJA } from "./playwright.config";

/**
 * A janela "Escolher" do cardápio e a da mesa: a mesma lógica (tamanho, partes do combo, adicionais com mínimo e máximo, preço
 * e o que falta) e desenhos próprios. O servidor é imitado: um produto com tudo isso junto, sem depender do cadastro.
 */
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });

const adicional = (id: number, nome: string, precoCentavos: number, esgotado = false) => ({ id, nome, precoCentavos, maximoPorItem: 1, esgotado });
const PRODUTO = {
  id: 1,
  nome: "Combo de teste",
  categoria: { id: 1, nome: "Lanches", ordem: 1 },
  precoCentavos: 3000,
  situacao: "disponivel",
  voltaAs: null,
  escolhas: {
    tamanhos: [
      { id: 1, nome: "Médio", acrescimoCentavos: 0, esgotado: false },
      { id: 2, nome: "Grande", acrescimoCentavos: 500, esgotado: false },
      { id: 3, nome: "Gigante", acrescimoCentavos: 900, esgotado: true },
    ],
    combo: [
      {
        id: 10,
        nome: "Bebida",
        opcoes: [
          { id: 1, nome: "Suco", acrescimoCentavos: 0, vendavel: true },
          { id: 2, nome: "Refrigerante", acrescimoCentavos: 150, vendavel: true },
          { id: 3, nome: "Vitamina", acrescimoCentavos: 0, vendavel: false },
        ],
      },
      {
        id: 11,
        nome: "Acompanhamento",
        opcoes: [
          { id: 4, nome: "Batata", acrescimoCentavos: 0, vendavel: true },
          { id: 5, nome: "Onion rings", acrescimoCentavos: 250, vendavel: true },
        ],
      },
    ],
    grupos: [
      { id: 20, nome: "Ponto da carne", minimo: 1, maximo: 1, itens: [adicional(8, "Bem passado", 0), adicional(7, "Ao ponto", 0)] },
      { id: 21, nome: "Extras", minimo: 0, maximo: 2, itens: [adicional(31, "Bacon", 500), adicional(30, "Queijo", 300), adicional(32, "Ovo", 200), adicional(33, "Trufa", 900, true)] },
    ],
  },
};
const json = (rota: Route, corpo: unknown) => rota.fulfill({ contentType: "application/json", body: JSON.stringify(corpo) });

async function abrirNoCardapio(page: Page) {
  const enviados: unknown[] = [];
  let leituras = 0;
  const loja = { aberta: true, cheia: false, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, aceitaEntrega: true, aceitaRetirada: true, pagamentoOnline: false, avisoPagamento: "", formas: [], simulacao: false, cartaoPedeCodigo: false };
  await page.route("**/api/loja/**", async (rota) => {
    const caminho = new URL(rota.request().url()).pathname;
    if (caminho === "/api/loja/cardapio") return json(rota, { loja: { ...loja, texto: `Leitura ${++leituras}` }, bairros: [], itens: [{ ...PRODUTO, foto: null, alergenicos: { conferido: true, contem: [], tracos: [], opcionais: [] } }] });
    if (caminho === "/api/loja/conta") return json(rota, { conta: null, entrarDisponivel: false });
    // A revisão recebe o item como a janela montou; a resposta não importa aqui.
    enviados.push((rota.request().postDataJSON() as { itens: unknown[] }).itens[0]);
    return rota.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ mensagem: "Fora do teste." }) });
  });
  await page.goto(URL_LOJA + "/cardapio");
  return enviados;
}

async function abrirNaMesa(page: Page) {
  const enviados: unknown[] = [];
  let leituras = 0;
  const mesa = { aberta: true, eu: { numero: 1, rotulo: "Pessoa 1", encerrou: false, chamou: null }, cardapio: [PRODUTO], naComanda: [], naCozinha: [], previsoes: [], servicoPorcento: 0, totalDaMesaCentavos: 0, meuTotalCentavos: 0, clube: null };
  await page.route("**/api/mesa/**", async (rota) => {
    if (rota.request().method() === "GET") return json(rota, { ...mesa, mesa: `Leitura ${++leituras}` });
    const item = rota.request().postDataJSON() as Record<string, unknown>;
    delete item.chave;
    enviados.push(item);
    return json(rota, { ok: true });
  });
  await page.goto(URL_LOJA + "/mesa/codigo-de-teste-da-janela");
  return enviados;
}

for (const tela of [
  { nome: "cardápio", abrir: abrirNoCardapio, limite: 140, semEstoque: "acabou" },
  { nome: "mesa", abrir: abrirNaMesa, limite: 200, semEstoque: "esgotado" },
] as const) {
  test(`janela Escolher (${tela.nome}): obrigatório trava, máximo do grupo, preço e o item que vai ao servidor`, async ({ page }) => {
    const enviados = await tela.abrir(page);
    const abrir = page.locator("li", { hasText: PRODUTO.nome }).getByRole("button").first();
    await abrir.click();
    const janela = page.getByRole("dialog", { name: PRODUTO.nome });
    const adicionar = janela.getByRole("button", { name: /^Adicionar/ });

    // Nada vem marcado; o que falta aparece na ordem da tela, e o esgotado não se marca.
    await expect(janela.locator("input:checked")).toHaveCount(0);
    await expect(janela).toContainText("Escolha o tamanho.");
    await expect(janela.getByLabel(`Gigante (+ R$ 9,00), ${tela.semEstoque}`)).toBeDisabled();
    await expect(janela.getByLabel("Vitamina, indisponível")).toBeDisabled();
    await expect(janela.getByLabel(`Trufa (+ R$ 9,00), ${tela.semEstoque}`)).toBeDisabled();
    await janela.getByLabel("Grande").check();
    await expect(janela).toContainText("Bebida: escolha uma opção.");
    await janela.getByLabel("Suco").check();
    await janela.getByLabel("Refrigerante").check();
    await expect(janela.getByLabel("Suco")).not.toBeChecked();
    // Escolher numa parte do combo não mexe na outra.
    await expect(janela).toContainText("Acompanhamento: escolha uma opção.");
    await janela.getByLabel("Onion rings").check();
    await expect(janela.getByLabel("Refrigerante")).toBeChecked();
    await expect(janela).toContainText("Ponto da carne: escolha uma opção.");
    await expect(adicionar).toBeDisabled();

    // No máximo do grupo, os outros travam (o marcado continua podendo sair); o outro grupo não muda.
    await janela.getByLabel("Ao ponto").check();
    await expect(janela.getByLabel("Bem passado")).toBeDisabled();
    await expect(adicionar).toBeEnabled();
    await janela.getByLabel("Bacon").check();
    await expect(janela.getByLabel("Queijo")).toBeEnabled();
    await janela.getByLabel("Ovo").check();
    await expect(janela.getByLabel("Queijo")).toBeDisabled();
    await janela.getByLabel("Bacon").uncheck();
    await janela.getByLabel("Queijo").check();
    await expect(janela.getByLabel("Bacon")).toBeDisabled();

    // 30,00 + 5,00 (grande) + 1,50 (refrigerante) + 2,50 (onion rings) + 3,00 (queijo) + 2,00 (ovo).
    await expect(janela.getByRole("button", { name: "Adicionar R$ 44,00" })).toBeEnabled();
    const observacao = janela.getByLabel("Observação para a cozinha (opcional)");
    await expect(observacao).toHaveAttribute("maxlength", String(tela.limite));
    await observacao.fill("  sem cebola ");
    await adicionar.click();
    await expect(janela).toBeHidden();
    await expect.poll(() => enviados.length).toBeGreaterThan(0);
    expect(enviados[0]).toEqual({
      produtoId: 1,
      quantidade: 1,
      escolha: { tamanhoId: 2, combo: [{ parteId: 10, opcaoId: 2 }, { parteId: 11, opcaoId: 5 }], adicionais: [{ id: 7, quantidade: 1 }, { id: 30, quantidade: 1 }, { id: 32, quantidade: 1 }] },
      observacao: "sem cebola",
    });

    // Abrir de novo começa limpa. Só a do cardápio põe o foco no título e fecha com Esc.
    await abrir.click();
    await expect(janela.locator("input:checked")).toHaveCount(0);
    if (tela.nome === "cardápio") {
      await expect(janela.getByRole("heading", { name: PRODUTO.nome })).toBeFocused();
      await page.keyboard.press("Escape");
    } else {
      await page.keyboard.press("Escape");
      await expect(janela).toBeVisible();
      await janela.getByRole("button", { name: "Voltar" }).click();
    }
    await expect(janela).toBeHidden();
  });
}

for (const tela of [
  { nome: "cardápio", abrir: abrirNoCardapio, lida: (page: Page) => page.getByTestId("loja-situacao"), intervalo: 60_000 },
  { nome: "mesa", abrir: abrirNaMesa, lida: (page: Page) => page.locator("h1"), intervalo: 2_000 },
] as const) {
  test(`janela Escolher (${tela.nome}): a tela se atualiza sozinha e o cursor continua na observação`, async ({ page }) => {
    await page.clock.install();
    await tela.abrir(page);
    await page.locator("li", { hasText: PRODUTO.nome }).getByRole("button").first().click();
    const observacao = page.getByRole("dialog", { name: PRODUTO.nome }).getByLabel("Observação para a cozinha (opcional)");
    await observacao.click();
    await page.keyboard.type("sem ");
    // Cada leitura do servidor (imitado) vem com um número novo: com ele na tela, ela já se redesenhou com a janela aberta.
    const antes = await tela.lida(page).innerText();
    await page.clock.runFor(tela.intervalo);
    await expect(tela.lida(page)).toContainText("Leitura");
    await expect(tela.lida(page)).not.toHaveText(antes, { useInnerText: true });
    await page.keyboard.type("cebola");
    await expect(observacao).toBeFocused();
    await expect(observacao).toHaveValue("sem cebola");
  });
}
