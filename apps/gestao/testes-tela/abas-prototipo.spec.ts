import { expect, test, type Locator, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, fecharPedidosAbertos, semEstouroDeLargura, voltarHorarioDaLoja } from "./ajudas";

// Abas novas no visual do protótipo A (pedido do responsável, 25/11/2026): Mesas, Novo pedido e
// Produção. Desde a E13 (decisão 0034) a comanda é gravada e vai para a cozinha; a tela Produção
// mostra os pedidos na E14. Nenhum número inventado.
// O servidor confere o horário de venda ao lançar: aqui a loja fica aberta o dia todo durante o
// arquivo (o horário de antes volta no fim), e cada teste começa com as mesas livres.

test.beforeAll(() => abrirLojaParaOTeste());
test.afterAll(() => voltarHorarioDaLoja());
test.beforeEach(() => fecharPedidosAbertos());

const TAMANHOS = [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;

/** Todo alvo de toque visível do conteúdo com 44 px ou mais (altura e largura). */
async function alvosGrandes(page: Page, alvos: Locator) {
  const medidas = await alvos.evaluateAll((els) =>
    els
      .filter((e) => e.getClientRects().length > 0)
      .map((e) => {
        const r = e.getBoundingClientRect();
        return { texto: (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 30), w: r.width, h: r.height };
      }),
  );
  expect(medidas.length).toBeGreaterThan(0);
  for (const m of medidas) {
    expect(m.h, `altura de "${m.texto}"`).toBeGreaterThanOrEqual(44);
    expect(m.w, `largura de "${m.texto}"`).toBeGreaterThanOrEqual(44);
  }
}

test.describe("Mesas", () => {
  test("atendente: mapa com as 11 mesas livres; o popup abre e leva ao novo pedido da mesa", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, "atendente");
    await page.goto("/atendimento");
    await expect(page.getByRole("heading", { level: 1, name: "Mesas" })).toBeAttached();
    const mesas = page.locator("button.mesa");
    await expect(mesas).toHaveCount(11);
    await expect(page.locator("button.mesa.mesa--livre")).toHaveCount(11);
    await expect(page.getByTestId("mesas-livres")).toHaveText("11 livres de 11");
    await expect(page.getByRole("button", { name: /^Todas/ })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Na mesa ocupada aparece há quanto tempo a comanda foi aberta.")).toBeVisible();

    // Filtro "Ocupadas": nenhuma está ocupada, então todas ficam apagadas (nada some do mapa).
    await page.getByRole("button", { name: /^Ocupadas/ }).click();
    await expect(page.locator("button.mesa.mesa--apagada")).toHaveCount(11);
    await page.getByRole("button", { name: /^Todas/ }).click();
    await expect(page.locator("button.mesa.mesa--apagada")).toHaveCount(0);

    // Popup sem rolar a página.
    const antes = await page.evaluate(() => window.scrollY);
    await page.getByTestId("mesa-9").click();
    const popup = page.getByRole("dialog", { name: /Mesa 9/ });
    await expect(popup).toBeVisible();
    await expect(popup).toContainText("Mesão");
    await expect(popup).toContainText("Livre");
    await expect(popup).toContainText("Frente, perto do caixa");
    await expect(popup).toContainText("6 lugares");
    expect(await page.evaluate(() => window.scrollY)).toBe(antes);
    // Espera a animação de entrada (o quadro cresce de 96% a 100%) antes de medir.
    await popup.evaluate((d) => Promise.all(d.getAnimations({ subtree: true }).map((a) => a.finished)));
    await alvosGrandes(page, popup.locator("a, button"));
    await popup.getByRole("button", { name: "Fechar" }).click();
    await expect(popup).toBeHidden();

    await page.getByTestId("mesa-4").click();
    await page.getByRole("dialog", { name: /Mesa 4/ }).getByRole("link", { name: "Abrir pedido" }).click();
    await page.waitForURL("**/atendimento/novo-pedido?mesa=4");
  });

  test("supervisor numera as mesas (troca duas e renumera a 11); repetido é recusado; atendente não vê o botão", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await entrar(page, "atendente");
    await page.goto("/atendimento");
    await expect(page.locator("button.mesa")).toHaveCount(11);
    await expect(page.getByRole("button", { name: "Numerar mesas" })).toHaveCount(0);

    await entrar(page, "supervisor");
    await page.goto("/atendimento");
    const padrao = { m1: 1, m2: 2, m3: 3, m4: 4, m5: 5, m6: 6, m7: 7, m8: 8, m9: 9, m10: 10, m11: 11 };
    try {
      await page.getByRole("button", { name: "Numerar mesas" }).click();
      const janela = page.getByTestId("janela-numerar");
      await expect(janela).toBeVisible();
      // Repetido: o servidor recusa e a gaveta continua aberta com o aviso.
      await janela.getByTestId("numero-m2").fill("1");
      await janela.getByRole("button", { name: "Gravar números" }).click();
      await expect(janela.getByText(/está em duas mesas/)).toBeVisible();
      // Troca 1 e 2 e muda a 11 para 40.
      await janela.getByTestId("numero-m1").fill("2");
      await janela.getByTestId("numero-m11").fill("40");
      await janela.getByRole("button", { name: "Gravar números" }).click();
      await expect(janela).toHaveCount(0);
      await expect(page.getByTestId("mesa-40")).toBeVisible();
      await expect(page.getByTestId("mesa-11")).toHaveCount(0);
      await page.getByTestId("mesa-2").click();
      const popup = page.getByRole("dialog", { name: /Mesa 2/ });
      await expect(popup).toContainText("Área da TV");
      await popup.getByRole("link", { name: "Abrir pedido" }).click();
      await page.waitForURL("**/atendimento/novo-pedido?mesa=2");
      await expect(page.getByText("Mesa 2", { exact: true }).first()).toBeVisible();
      await semEstouroDeLargura(page);
    } finally {
      await page.goto("/atendimento");
      const vista = Object.fromEntries(
        await page.locator("button.mesa").evaluateAll((els) => els.map((e) => [e.getAttribute("data-codigo"), Number(e.getAttribute("data-testid")!.slice(5))])),
      );
      const r = await page.request.post("/api/mesas/numeros", { data: { numeros: padrao, antes: vista } });
      expect(r.ok(), await r.text()).toBe(true);
    }
  });

  test("caixa vê o mapa sem o botão de abrir pedido", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await entrar(page, "caixa");
    await page.goto("/caixa/mesas");
    await expect(page.locator("button.mesa")).toHaveCount(11);
    await expect(page.getByTestId("mesas-livres")).toHaveText("11 livres de 11");
    await page.getByTestId("mesa-1").click();
    const popup = page.getByRole("dialog", { name: /Mesa 1/ });
    await expect(popup).toBeVisible();
    await expect(popup).toContainText("Área da TV");
    await expect(popup).toContainText("2 lugares");
    await expect(popup.getByRole("link", { name: "Abrir pedido" })).toHaveCount(0);
    await semEstouroDeLargura(page);
  });

  test("sem estouro de largura e alvos de 44 px nos 3 tamanhos", async ({ page }) => {
    await entrar(page, "atendente");
    for (const t of TAMANHOS) {
      await page.setViewportSize(t);
      await page.goto("/atendimento");
      await expect(page.locator("button.mesa")).toHaveCount(11);
      await semEstouroDeLargura(page);
      await alvosGrandes(page, page.locator(".casca__conteudo").locator("button.mesa, .balcao-chip"));
    }
  });
});

/** "R$ 1.234,56" a partir de centavos (o mesmo formato da tela). */
const reais = (c: number) => `R$ ${String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${String(c % 100).padStart(2, "0")}`;

test.describe("Novo pedido", () => {
  // O cardápio traz a situação de venda (E12), que depende da hora (horário de venda). Aqui o assunto é a
  // comanda: tudo vem "à venda". Os selos têm teste próprio (disponibilidade.spec.ts).
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/cardapio", async (rota) => {
      try {
        const resposta = await rota.fetch();
        const lista = ((await resposta.json()) as object[]).map((p) => ({ ...p, situacao: "disponivel", voltaAs: null }));
        await rota.fulfill({ response: resposta, json: lista });
      } catch {
        // A página saiu no meio da busca (o cardápio se atualiza sozinho): nada a responder.
      }
    });
  });
  test("atendente monta a comanda da mesa, ela fica gravada e vai para a cozinha uma vez", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, "atendente");
    // Preços vêm do servidor (semente inventada): a conta da tela tem de bater com eles.
    const cardapio = (await (await page.request.get("/api/cardapio")).json()) as { nome: string; precoCentavos: number; escolhas: unknown }[];
    const cafe = cardapio.find((p) => p.nome === "Café expresso")!;
    const refri = cardapio.find((p) => p.nome === "Refrigerante lata")!;
    expect(Number.isInteger(cafe.precoCentavos) && Number.isInteger(refri.precoCentavos)).toBe(true);

    await page.goto("/atendimento/novo-pedido?mesa=4");
    await expect(page.getByTestId("titulo-da-tela")).toHaveText("Novo pedido");
    await expect(page.getByTestId("comanda-mesa")).toHaveText("Mesa 4");
    await expect(page.getByRole("button", { name: /^(Lançar|Escolher) / })).toHaveCount(cardapio.length);
    await expect(page.getByRole("button", { name: /^Escolher / })).toHaveCount(cardapio.filter((p) => p.escolhas).length);

    const lancar = (nome: string) => page.getByRole("button", { name: new RegExp(`^Lançar ${nome},`) });
    await lancar("Café expresso").click();
    await expect(page.getByLabel("Quantidade de Café expresso")).toHaveText("1");
    await lancar("Café expresso").click();
    await expect(page.getByLabel("Quantidade de Café expresso")).toHaveText("2");
    await page.getByRole("searchbox", { name: "Buscar produto" }).fill("refri");
    await expect(page.getByRole("button", { name: /^Lançar / })).toHaveCount(1);
    await lancar("Refrigerante lata").click();
    await expect(page.getByLabel("Quantidade de Refrigerante lata")).toHaveText("1");
    await page.getByRole("button", { name: "Pôr mais um Refrigerante lata" }).click();
    await expect(page.getByLabel("Quantidade de Refrigerante lata")).toHaveText("2");
    await page.getByRole("button", { name: "Tirar um Refrigerante lata" }).click();
    await expect(page.getByLabel("Quantidade de Refrigerante lata")).toHaveText("1");

    const itens = cafe.precoCentavos * 2 + refri.precoCentavos;
    // A casa não cobra serviço (25/11/2026): sem a linha, total = itens.
    await expect(page.getByTestId("comanda-itens-valor")).toHaveText(reais(itens));
    await expect(page.getByTestId("comanda-servico")).toHaveCount(0);
    await expect(page.getByTestId("comanda-total")).toHaveText(reais(itens));

    // A comanda está gravada: recarregar a tela traz tudo de volta.
    await page.reload();
    await expect(page.getByLabel("Quantidade de Café expresso")).toHaveText("2");
    await expect(page.getByTestId("comanda-total")).toHaveText(reais(itens));

    // Observação por item.
    await page.getByTestId("item-na-comanda").filter({ hasText: "Café expresso" }).getByRole("button", { name: "Observação" }).click();
    const janela = page.getByTestId("janela-escolher");
    await janela.getByLabel("Observação para a cozinha (opcional)").fill("Bem quente");
    await janela.getByRole("button", { name: "Gravar observação" }).click();
    await expect(janela).toBeHidden();
    await expect(page.getByTestId("item-na-comanda").filter({ hasText: "Café expresso" })).toContainText("Obs.: Bem quente");

    // Envio: dois toques rápidos, uma rodada só.
    const enviar = page.getByTestId("enviar-cozinha");
    await enviar.click();
    await enviar.click({ force: true }).catch(() => undefined);
    await expect(page.getByRole("status")).toContainText("Enviado para a cozinha");
    await expect(page.getByTestId("item-enviado")).toHaveCount(2);
    await expect(page.getByTestId("item-na-comanda")).toHaveCount(0);
    await expect(page.getByTestId("comanda-total")).toHaveText(reais(itens));
    const pedidoId = consultar(`SELECT id FROM pedido WHERE mesa = 'm4' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = pedido.id)`);
    expect(consultar(`SELECT count(*) FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada'`)).toBe("1");
    expect(consultar(`SELECT count(*) FROM outbox_evento WHERE tipo = 'pedido.rodada_enviada' AND dados->>'pedidoId' = '${pedidoId}'`)).toBe("1");

    // No mapa, a mesa 4 aparece ocupada e leva de volta à comanda.
    await page.goto("/atendimento");
    await expect(page.getByTestId("mesa-4")).toHaveClass(/mesa--ocupada/);
    await page.getByTestId("mesa-4").click();
    const popup = page.getByRole("dialog", { name: /Mesa 4/ });
    await expect(popup.getByTestId("mesa-andamento")).toContainText("3 itens na cozinha");
    await popup.getByRole("link", { name: "Ver a comanda" }).click();
    await page.waitForURL("**/atendimento/novo-pedido?mesa=4");
    await expect(page.getByTestId("item-enviado")).toHaveCount(2);
  });

  test("produto com escolhas: a janela pede o obrigatório e soma os adicionais; envio por partes", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await entrar(page, "atendente");
    await page.goto("/atendimento/novo-pedido?mesa=5");
    await page.getByRole("button", { name: /^Escolher X-Salada,/ }).click();
    const janela = page.getByTestId("janela-escolher");
    const lancar = janela.getByRole("button", { name: /^Lançar/ });
    await expect(lancar).toBeDisabled();
    await expect(janela).toContainText("Ponto da carne: escolha uma opção.");
    await janela.getByRole("checkbox", { name: "Bem passado" }).check();
    await janela.getByRole("button", { name: "Pôr mais um Bacon extra" }).click();
    await janela.getByRole("button", { name: "Pôr mais um Bacon extra" }).click();
    await expect(lancar).toHaveText("Lançar R$ 35,90");
    await lancar.click();
    await expect(janela).toBeHidden();
    const xsalada = page.getByTestId("item-na-comanda").filter({ hasText: "X-Salada" });
    await expect(xsalada).toContainText("Bem passado. + 2x Bacon extra");
    await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
    await expect(page.getByTestId("item-na-comanda")).toHaveCount(2);

    // Só o café vai agora; o X-Salada fica guardado na comanda para depois.
    await xsalada.getByRole("checkbox", { name: "Enviar agora" }).uncheck();
    await page.getByTestId("enviar-cozinha").click();
    await expect(page.getByRole("status")).toContainText("Enviado para a cozinha");
    await expect(page.getByTestId("item-enviado")).toHaveCount(1);
    await expect(page.getByTestId("item-enviado")).toContainText("Café expresso");
    await expect(page.getByTestId("item-na-comanda")).toHaveCount(1);
    await expect(page.getByTestId("item-na-comanda")).toContainText("X-Salada");
    await page.getByTestId("enviar-cozinha").click();
    await expect(page.getByTestId("item-enviado")).toHaveCount(2);
    await semEstouroDeLargura(page);
  });

  test("sem mesa vira pedido de balcão; retirada pede o nome; celular mostra o resumo fixo embaixo", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await entrar(page, "atendente");
    await page.goto("/atendimento/novo-pedido?mesa=99");
    await expect(page.getByTestId("comanda-mesa")).toHaveText("Novo pedido");
    await page.getByRole("button", { name: "Retirada" }).click();
    await page.getByRole("button", { name: /^Lançar Pão de queijo,/ }).click();
    await expect(page.getByText("Retirada: diga o nome para chamar o cliente.")).toBeVisible();
    await page.getByLabel("Nome para chamar").fill("Ana");
    await page.getByRole("button", { name: /^Lançar Pão de queijo,/ }).click();
    await expect(page.getByTestId("comanda-mesa")).toHaveText("Retirada: Ana");
    const resumo = page.locator(".np-resumo");
    await expect(resumo).toBeVisible();
    await expect(resumo).toContainText("Retirada: Ana, 1 item");
    await expect(resumo.getByRole("button", { name: "Enviar" })).toBeEnabled();
    await semEstouroDeLargura(page);

    // O pedido aparece em Meus pedidos e abre de volta pela lista.
    await page.goto("/atendimento/pedidos");
    // Meus pedidos na lista padrão (decisão 0042, parte 12b): no celular, um cartão por pedido.
    const linha = page.getByTestId(/^pedido-\d+$/).filter({ hasText: "Retirada: Ana" });
    await expect(linha).toContainText("1 item sem enviar");
    await linha.getByRole("link", { name: /^Abrir a comanda/ }).click();
    await page.waitForURL(/\/atendimento\/novo-pedido\?pedido=\d+$/);
    await expect(page.getByTestId("comanda-mesa")).toHaveText("Retirada: Ana");
    await semEstouroDeLargura(page);
  });

  test("sem estouro de largura e alvos de 44 px nos 3 tamanhos", async ({ page }) => {
    await entrar(page, "atendente");
    for (const t of TAMANHOS) {
      await page.setViewportSize(t);
      await page.goto("/atendimento/novo-pedido?mesa=7");
      // A comanda da mesa chega depois da tela: contar antes disso dá 0 e a conta não fecha. (O toque antes de ela chegar
      // lançava uma linha repetida, a falha intermitente do CI de 06/12/2026; agora o cardápio espera por ela: apps-12b.spec.ts.)
      await expect(page.getByText("Carregando a comanda…")).toHaveCount(0);
      const antes = await page.getByTestId("item-na-comanda").count();
      await page.getByRole("button", { name: /^Lançar Pão de queijo,/ }).click();
      await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
      await expect(page.getByTestId("item-na-comanda")).toHaveCount(Math.max(antes, 2));
      await semEstouroDeLargura(page);
      await alvosGrandes(page, page.locator(".np").locator(".balcao-chip, .np-prod, .np-qtd button, .np-total .erp-botao, .np-item__link, .np-item__agora"));
    }
  });

  test("caixa não abre o novo pedido", async ({ page }) => {
    await entrar(page, "caixa");
    await page.goto("/atendimento/novo-pedido");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    await expect(page.locator(".np")).toHaveCount(0);
  });
});

test.describe("Produção", () => {
  test("cozinheira vê as 3 colunas com o que cada uma quer dizer (os pedidos andam sozinhos, E14)", async ({ page }) => {
    await entrar(page, "cozinheira");
    for (const t of TAMANHOS) {
      await page.setViewportSize(t);
      await page.goto("/producao");
      for (const nome of ["Na fila", "Em preparo", "Pronto"])
        await expect(page.getByRole("heading", { level: 2, name: new RegExp(`^${nome}`) })).toBeVisible();
      await expect(page.locator(".prod-coluna")).toHaveCount(3);
      // O que cada coluna quer dizer fica embaixo do nome dela (parte 12b; antes, numa legenda à parte).
      for (const legenda of ["Esperando começar.", "A cozinha está fazendo.", "Chamar o atendente."]) await expect(page.getByText(legenda, { exact: true })).toBeVisible();
      // Cada coluna: o número de pedidos e, sem nenhum, o aviso de vazio (sem cartão inventado).
      for (const e of ["fila", "preparo", "pronto"]) {
        const col = page.getByTestId(`coluna-${e}`);
        await expect(col.locator(".prod-coluna__qtd")).toHaveText(/^\d+$/);
        const qtd = Number(await col.locator(".prod-coluna__qtd").innerText());
        await expect(col.locator(".prod-tk")).toHaveCount(qtd);
        if (qtd === 0) await expect(col.getByText("Nenhum pedido aqui agora.")).toBeVisible();
      }
      await semEstouroDeLargura(page);
    }
  });

  test("atendente não abre a produção (o cargo não tem producao.ver)", async ({ page }) => {
    await entrar(page, "atendente");
    await page.goto("/producao");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    await expect(page.locator(".prod-coluna")).toHaveCount(0);
  });
});
