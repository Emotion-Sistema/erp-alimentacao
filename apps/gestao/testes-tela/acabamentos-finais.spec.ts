import { expect, test, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * Segunda conferência do layout novo (decisão 0042, seção "Segunda conferência (08/12/2026)"): o que ela achou e foi
 * corrigido, para não voltar. Só layout e textos; rotas, permissões e regras são as de sempre.
 * Só dados fictícios (a semente dos testes de tela).
 */

const ERRO_500 = { status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste." }) };

/** Liga o tema da pessoa (decisão 0030: o tema é da pessoa, não do aparelho). */
function temaDe(login: string, tema: "claro" | "escuro") {
  sql(`UPDATE usuario SET tema = '${tema}' WHERE login = '${login}'`);
}

type Caixa = { nome: string; x: number; y: number; width: number; height: number };
const cruzam = (a: Caixa, b: Caixa) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** As medidas da barra de baixo: itens, rótulos, ícones e o botão grande (com o rótulo dele). */
async function medirABarra(page: Page) {
  return page.evaluate(() => {
    const caixa = (e: Element, nome: string) => {
      const r = e.getBoundingClientRect();
      return { nome, x: r.x, y: r.y, width: r.width, height: r.height };
    };
    const itens = Array.from(document.querySelectorAll(".barra .barra__item")).filter((e) => e.getClientRects().length > 0);
    const nomeDe = (e: Element) => (e.querySelector(".barra__texto")?.textContent ?? "").trim();
    const principal = document.querySelector(".barra .barra__principal");
    return {
      itens: itens.map((e) => ({ ...caixa(e, nomeDe(e)), href: e.getAttribute("href") })),
      rotulos: [
        ...itens.map((e) => caixa(e.querySelector(".barra__texto")!, `rótulo ${nomeDe(e)}`)),
        ...(principal ? [caixa(principal.querySelector(".barra__principal-texto")!, "rótulo do botão grande")] : []),
      ],
      icones: itens.map((e) => caixa(e.querySelector(".barra__icone")!, `ícone ${nomeDe(e)}`)),
      botao: principal ? caixa(principal.querySelector(".barra__principal-botao")!, "botão grande") : null,
    };
  });
}

/** O que está no ponto (x, y): o endereço do link (ou "Mais") que recebe o toque. */
async function quemRecebeOToque(page: Page, x: number, y: number) {
  return page.evaluate(([px, py]) => {
    const alvo = document.elementFromPoint(px!, py!)?.closest("a, button");
    return alvo?.getAttribute("href") ?? alvo?.textContent?.trim() ?? null;
  }, [x, y]);
}

/** Uma ficha de preparo para abrir (o banco de tela pode começar sem ficha). */
async function umaFicha(page: Page): Promise<string> {
  const FICHA = "Molho dos acabamentos";
  const ja = consultar(`SELECT id FROM ficha WHERE nome = '${FICHA}' AND ativo ORDER BY id DESC LIMIT 1`);
  if (ja) return ja;
  await page.goto("/cadastros/fichas");
  await page.getByRole("button", { name: "Nova ficha" }).first().click();
  const janela = page.getByRole("dialog", { name: "Nova ficha técnica" });
  await janela.getByLabel("Tipo da ficha").selectOption("preparo");
  await janela.getByLabel("O preparo rende em").selectOption("g");
  await janela.getByLabel("Nome do preparo").fill(FICHA);
  await janela.getByLabel("Rende quanto").fill("1");
  await janela.getByLabel("Unidade do rendimento").selectOption("kg");
  await janela.getByLabel("Procurar ingrediente ou preparo").fill("farinha");
  await janela.getByRole("button", { name: "Pôr Farinha de trigo (g)" }).click();
  await janela.getByLabel("Quantidade de Farinha de trigo").fill("400");
  await janela.getByRole("button", { name: "Criar ficha" }).click();
  await page.waitForURL(/\/cadastros\/fichas\/\d+$/);
  return new URL(page.url()).pathname.split("/").pop()!;
}

test.describe("Barra de baixo do atendente no celular (bloqueante)", () => {
  for (const tema of ["claro", "escuro"] as const) {
    test(`o botão Novo pedido fica no vão, sem cobrir item nem rótulo, em todas as telas (390, ${tema})`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      temaDe("atendente", tema);
      try {
        await entrar(page, "atendente");
        for (const caminho of ["/atendimento", "/atendimento/novo-pedido", "/atendimento/pedidos", "/historico"]) {
          await page.goto(caminho);
          await expect(page.locator("html")).toHaveAttribute("data-tema", tema);
          await expect(page.locator(".barra__principal")).toBeVisible();
          const m = await medirABarra(page);
          expect(m.itens.map((i) => i.nome), caminho).toEqual(["Mesas", "Meus pedidos", "Histórico"]);
          // Alvos de 48 px no celular.
          for (const i of m.itens) {
            expect(i.height, `${caminho}: ${i.nome} com ${i.height} px de altura`).toBeGreaterThanOrEqual(48);
            expect(i.width, `${caminho}: ${i.nome} com ${i.width} px de largura`).toBeGreaterThanOrEqual(48);
          }
          expect(m.botao!.width).toBeGreaterThanOrEqual(48);
          // Nenhum rótulo sobre outro; o botão grande não cobre ícone, rótulo nem item.
          for (let a = 0; a < m.rotulos.length; a++)
            for (let b = a + 1; b < m.rotulos.length; b++)
              expect(cruzam(m.rotulos[a]!, m.rotulos[b]!), `${caminho}: ${m.rotulos[a]!.nome} sobre ${m.rotulos[b]!.nome}`).toBe(false);
          for (const outro of [...m.icones, ...m.rotulos.filter((r) => r.nome !== "rótulo do botão grande"), ...m.itens])
            expect(cruzam(m.botao!, outro), `${caminho}: o botão grande cobre ${outro.nome}`).toBe(false);
          // O botão fica no vão: entre "Meus pedidos" e "Histórico".
          const meus = m.itens.find((i) => i.nome === "Meus pedidos")!;
          const historico = m.itens.find((i) => i.nome === "Histórico")!;
          const centro = m.botao!.x + m.botao!.width / 2;
          expect(centro, caminho).toBeGreaterThan(meus.x + meus.width);
          expect(centro, caminho).toBeLessThan(historico.x);
          // Cada item recebe o próprio toque, no meio e nas duas metades.
          for (const i of m.itens)
            for (const f of [0.2, 0.5, 0.8])
              expect(await quemRecebeOToque(page, i.x + i.width * f, i.y + i.height / 2), `${caminho}: toque em ${i.nome} (${f})`).toBe(i.href);
          await semEstouroDeLargura(page);
        }
        // O toque de verdade no meio de "Meus pedidos" abre Meus pedidos (antes abria o Novo pedido).
        await page.goto("/atendimento");
        const meus = (await medirABarra(page)).itens.find((i) => i.nome === "Meus pedidos")!;
        await page.mouse.click(meus.x + meus.width / 2, meus.y + meus.height / 2);
        await page.waitForURL(/\/atendimento\/pedidos$/);
        // E o botão grande continua abrindo o Novo pedido.
        await page.locator(".barra__principal").click();
        await page.waitForURL(/\/atendimento\/novo-pedido$/);
      } finally {
        temaDe("atendente", "claro");
      }
    });
  }

  test("a barra do caixa não muda: sem botão grande, itens da mesma largura, sem sobreposição", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await entrar(page, "caixa");
    await page.goto("/caixa/mesas");
    await expect(page.locator(".barra__nav")).toBeVisible();
    await expect(page.locator(".barra__principal")).toHaveCount(0);
    const m = await medirABarra(page);
    expect(m.itens.length).toBe(5);
    const larguras = m.itens.map((i) => Math.round(i.width));
    expect(Math.max(...larguras) - Math.min(...larguras)).toBeLessThanOrEqual(1);
    for (let a = 0; a < m.rotulos.length; a++)
      for (let b = a + 1; b < m.rotulos.length; b++) expect(cruzam(m.rotulos[a]!, m.rotulos[b]!)).toBe(false);
    for (const i of m.itens) expect(i.height).toBeGreaterThanOrEqual(48);
  });
});

test.describe("Menores da segunda conferência", () => {
  test("Configurações › Cardápio e site: a leitura que falha mostra Tentar de novo", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, "gerente");
    let falhar = true;
    let leituras = 0;
    await page.route("**/api/site/precos", (rota) => {
      if (rota.request().method() !== "GET") return rota.continue();
      leituras++;
      return falhar ? rota.fulfill(ERRO_500) : rota.continue();
    });
    await page.goto("/configuracoes?secao=cardapio");
    const erro = page.getByTestId("erro-de-leitura");
    await expect(erro).toContainText("Falha de teste.");
    const antes = leituras;
    falhar = false;
    await erro.getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.getByTestId("preco-inicio")).toBeVisible();
    await expect(page.getByTestId("erro-de-leitura")).toHaveCount(0);
    expect(leituras).toBe(antes + 1);
  });

  test("o título da Produção e do Estoque é o nome do item no menu de quem vê", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const titulo = page.getByTestId("titulo-da-tela");
    const h1 = page.locator(".casca__conteudo h1").first();
    await entrar(page, "gerente");
    await page.goto("/producao");
    await expect(titulo).toHaveText("Produção agora");
    await expect(h1).toHaveText("Produção agora");
    await page.context().clearCookies();
    await entrar(page, "cozinheira");
    await page.goto("/producao");
    await expect(titulo).toHaveText("Visão geral");
    await expect(h1).toHaveText("Visão geral");
    await page.goto("/estoque");
    await expect(titulo).toHaveText("Estoque da cozinha");
    await expect(h1).toHaveText("Estoque da cozinha");
  });

  test("cozinheira: o menu lateral com o nome inteiro, sem palavra quebrada; a barra com o curto", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, "cozinheira");
    await page.goto("/cadastros");
    const trilho = page.locator(".trilho__nav");
    await expect(trilho.locator(".trilho__texto")).toContainText(["Ingredientes", "Embalagens", "Fornecedores", "Produtos", "Fichas técnicas"]);
    await expect(page.getByTestId("titulo-da-tela")).toHaveText("Ingredientes");
    // Nenhuma palavra do menu lateral quebra no meio (uma palavra numa linha só).
    const quebradas = await trilho.locator(".trilho__texto").evaluateAll((els) =>
      els.flatMap((e) => {
        const texto = e.firstChild;
        if (!texto || texto.nodeType !== Node.TEXT_NODE) return [];
        const out: string[] = [];
        const s = texto.textContent ?? "";
        let i = 0;
        for (const palavra of s.split(" ")) {
          const r = document.createRange();
          r.setStart(texto, i);
          r.setEnd(texto, i + palavra.length);
          const linhas = new Set(Array.from(r.getClientRects()).map((c) => Math.round(c.top)));
          if (linhas.size > 1) out.push(palavra);
          i += palavra.length + 1;
        }
        return out;
      }),
    );
    expect(quebradas).toEqual([]);
    // No celular, a barra de baixo leva o nome curto (o inteiro fica no nome do link).
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/cadastros");
    const ingredientes = page.locator(".barra__nav").getByRole("link", { name: "Ingredientes" });
    await expect(ingredientes).toHaveText("Ingred.");
  });

  test("tela recusada no celular para quem tem mais de um aplicativo: Voltar ao início", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await entrar(page, "cozinheira");
    await page.goto("/historico");
    const recusa = page.getByTestId("tela-recusada");
    await expect(recusa).toBeVisible();
    await expect(recusa).not.toContainText("estão no menu");
    const voltar = recusa.getByRole("link", { name: "Voltar ao início" });
    await expect(voltar).toBeVisible();
    expect((await voltar.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await semEstouroDeLargura(page);
    await voltar.click();
    await page.waitForURL((u) => u.pathname === "/");
    await expect(page.getByTestId("tela-recusada")).toHaveCount(0);
  });

  test("Novo pedido: na gaveta de escolher a ajuda é o ?, sem Ver exemplo", async ({ page }) => {
    // A loja aberta só durante o teste: depois das 23h (o último pedido da semente) o produto fica "Fora do horário" e o
    // botão de escolher nem existe (falhou rodando às 23h56, 08/12/2026).
    abrirLojaParaOTeste();
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await entrar(page, "atendente");
      await page.goto("/atendimento/novo-pedido");
      await page.getByRole("button", { name: /^Escolher Porção de batata frita,/ }).click();
      const janela = page.getByTestId("janela-escolher");
      await expect(janela).toBeVisible();
      await expect(janela.getByRole("button", { name: /Ver exemplo/ })).toHaveCount(0);
      const ajudaTamanho = janela.getByRole("button", { name: "Ajuda de Tamanho" });
      await expect(ajudaTamanho).toBeVisible();
      await expect(janela.getByRole("button", { name: "Ajuda de Observação para a cozinha (opcional)" })).toBeVisible();
      await ajudaTamanho.click();
      await expect(janela.getByText("Escolha um tamanho. O preço muda conforme o tamanho.")).toBeVisible();
    } finally {
      voltarHorarioDaLoja();
    }
  });

  test("Importar planilha: o passo 1 não repete o título", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, "gerente");
    await page.goto("/cadastros/importar");
    await expect(page.getByRole("heading", { name: "1. O que vai importar" })).toBeVisible();
    await expect(page.getByText("O que vai importar", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Tipo da planilha" })).toBeVisible();
  });

  test("Ingredientes › Adicionar › Rápido: uma frase de introdução só", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, "gerente");
    await page.goto("/cadastros");
    await page.getByRole("button", { name: "Adicionar ingrediente", exact: true }).first().click();
    const janela = page.getByRole("dialog", { name: "Adicionar ingrediente" });
    await janela.getByRole("tab", { name: "Rápido", exact: true }).click();
    await expect(janela.getByRole("tab", { name: "Catálogo pronto" })).toBeVisible();
    // A frase à vista (o exemplo do "?" fica fechado e não conta).
    await expect(janela.locator("p:visible").filter({ hasText: /de uma vez/ })).toHaveCount(1);
    await expect(janela.getByText("sem digitar um por um")).toHaveCount(0);
  });

  test("ficha aberta no celular: o cabeçalho da tabela não quebra no meio da palavra", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, "gerente");
    const ficha = await umaFicha(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/cadastros/fichas/${ficha}`);
    const tabela = page.getByTestId("itens-da-receita");
    await expect(tabela).toBeVisible();
    await expect(tabela.getByRole("columnheader", { name: "Quantidade" })).toBeAttached();
    const quebradas = await tabela.locator("thead th").evaluateAll((els) =>
      els.flatMap((th) => {
        const out: string[] = [];
        const caminhante = document.createTreeWalker(th, NodeFilter.SHOW_TEXT);
        for (let n = caminhante.nextNode(); n; n = caminhante.nextNode()) {
          const pai = n.parentElement!;
          if (pai.getClientRects().length === 0 || getComputedStyle(pai).clipPath !== "none") continue;
          const s = n.textContent ?? "";
          let i = 0;
          for (const palavra of s.split(" ")) {
            const r = document.createRange();
            r.setStart(n, i);
            r.setEnd(n, i + palavra.length);
            if (new Set(Array.from(r.getClientRects()).map((c) => Math.round(c.top))).size > 1) out.push(palavra);
            i += palavra.length + 1;
          }
        }
        return out;
      }),
    );
    expect(quebradas).toEqual([]);
    // A quantidade com a unidade numa linha só ("400 g").
    const linhasDaQuantidade = await tabela.locator("td.fichas-tabela__qtd").first().evaluate((td) => {
      const r = document.createRange();
      r.selectNodeContents(td);
      return new Set(Array.from(r.getClientRects()).map((c) => Math.round(c.top))).size;
    });
    expect(linhasDaQuantidade).toBe(1);
    await semEstouroDeLargura(page);
  });

  test("Produtos vazio no celular: o botão Importar planilha centrado como o texto", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await entrar(page, "gerente");
    await page.route("**/api/cadastros/produtos/lista", (r) => r.fulfill({ status: 200, json: { podeGerenciar: true, podeVerCusto: false, linhas: [] } }));
    await page.goto("/cadastros/produtos");
    const vazio = page.getByTestId("lista-vazia");
    await expect(vazio).toBeVisible();
    const caixa = (await vazio.boundingBox())!;
    const botao = (await vazio.getByRole("link", { name: "Importar planilha" }).boundingBox())!;
    expect(Math.abs(botao.x + botao.width / 2 - (caixa.x + caixa.width / 2))).toBeLessThanOrEqual(2);
  });
});
