import { expect, test, type Page } from "@playwright/test";
import { entrar, nomesDoMenu, operadorDoCaixa, semEstouroDeLargura, SENHA, sql, turnoDoCaixa } from "./ajudas";

/**
 * Conferência final do layout novo (decisão 0042, seção "Conferência final"): o que a conferência achou e foi corrigido,
 * para não voltar. Só layout e acabamento; as regras são as de sempre e o servidor confere tudo de novo.
 * - Loja e horários sem borda grossa colorida e sem cartão dentro de cartão; Tipos de produção com linhas baixas.
 * - Receber: páginas de 50, espera longa em dias e, no celular, o valor numa linha só.
 * - Mapa de mesas: sem a primeira leitura, nenhuma mesa "Livre". Quitações do caixa: erro com "Tentar de novo".
 * - Recusa: o menu do próprio aplicativo e o topo "Sem acesso". Financeiro: sem Custos (não abre) e com o Cofre.
 * Só dados fictícios (a semente dos testes de tela e contas inventadas na resposta simulada).
 */

const ERRO_500 = { status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste." }) };

/** Bordas de 2 px ou mais com cor (fora o filete do aviso) e cartões dentro de cartões, no conteúdo da tela. */
async function bordasGrossasECartoesDentro(page: Page) {
  return page.evaluate(() => {
    const conteudo = document.querySelector(".casca__conteudo");
    if (!conteudo) return { grossas: ["sem conteúdo"], dentro: [] as string[] };
    const nome = (e: Element) => `${e.tagName.toLowerCase()}.${(e.getAttribute("class") ?? "").trim().replace(/\s+/g, ".")}`;
    const visivel = (e: Element) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden";
    };
    const comCor = (c: string) => c !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(c);
    const controle = "button, input, select, textarea, a, label, .erp-botao, .erp-aviso, .erp-aviso *, dialog, dialog *";
    const ehCartao = (e: Element) => {
      if (e.matches(controle)) return false;
      const s = getComputedStyle(e);
      const r = e.getBoundingClientRect();
      const raio = Number.parseFloat(s.borderTopLeftRadius);
      const contorno = Number.parseFloat(s.borderTopWidth) > 0 || s.boxShadow !== "none";
      return comCor(s.backgroundColor) && raio >= 12 && raio <= 40 && contorno && r.width >= 120 && r.height >= 40;
    };
    const grossas: string[] = [];
    const dentro: string[] = [];
    for (const e of Array.from(conteudo.querySelectorAll("*"))) {
      if (!visivel(e) || e.closest(".erp-aviso, dialog")) continue;
      const s = getComputedStyle(e);
      for (const lado of ["Top", "Right", "Bottom", "Left"] as const) {
        const largura = Number.parseFloat(s.getPropertyValue(`border-${lado.toLowerCase()}-width`));
        const cor = s.getPropertyValue(`border-${lado.toLowerCase()}-color`);
        if (largura >= 2 && s.getPropertyValue(`border-${lado.toLowerCase()}-style`) !== "none" && comCor(cor)) grossas.push(`${nome(e)} ${lado} ${largura}px`);
      }
      if (ehCartao(e)) {
        let pai = e.parentElement;
        while (pai && pai !== conteudo) {
          if (ehCartao(pai)) {
            dentro.push(`${nome(e)} dentro de ${nome(pai)}`);
            break;
          }
          pai = pai.parentElement;
        }
      }
    }
    return { grossas, dentro };
  });
}

test.describe("Configurações no layout novo (conferência C)", () => {
  // O escuro de verdade: o tema é da pessoa (decisão 0030), não do aparelho (`emulateMedia` não ligava o escuro: a página
  // diz `color-scheme: only light` e o atributo data-tema). Volta ao claro no fim, mesmo se o teste falhar.
  for (const [largura, tema] of [[1440, "claro"], [1440, "escuro"], [390, "escuro"]] as const) {
    test(`Loja e horários: sem borda grossa colorida e sem cartão dentro de cartão (${largura}, ${tema})`, async ({ page }) => {
      sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'gerente'`);
      try {
        await page.setViewportSize({ width: largura, height: 900 });
        await entrar(page, "gerente");
        await page.goto("/configuracoes?secao=loja&tela=horarios");
        await expect(page.locator("html")).toHaveAttribute("data-tema", tema);
        await expect(page.locator(".hor-dia:visible").first()).toBeVisible();
        await page.waitForLoadState("networkidle");
        const { grossas, dentro } = await bordasGrossasECartoesDentro(page);
        expect(grossas, "bordas grossas").toEqual([]);
        expect(dentro, "cartão dentro de cartão").toEqual([]);
        await semEstouroDeLargura(page);
      } finally {
        sql("UPDATE usuario SET tema = 'claro' WHERE login = 'gerente'");
      }
    });
  }

  test("Tipos de produção: as linhas ficam baixas (sem o vão da grade)", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, "gerente");
    await page.goto("/configuracoes?secao=cozinha&tela=tipos-producao");
    const linhas = page.locator("article.hor-cat[data-testid^='tipo-']");
    await expect(linhas.first()).toBeVisible();
    const alturas = await linhas.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
    expect(alturas.length).toBeGreaterThan(0);
    for (const a of alturas) expect(a, `alturas: ${alturas.join(", ")}`).toBeLessThanOrEqual(110);
  });
});

/** Contas inventadas para o painel do caixa: 120, a primeira esperando há 34 dias e meio (49687 min). */
function contasInventadas() {
  const agora = Date.now();
  return Array.from({ length: 120 }, (_, i) => ({
    pedidoId: 900000 + i,
    rotulo: `Balcão ${i + 1}`,
    tipo: "balcao",
    situacao: "aguardando_pagamento",
    totalCentavos: 9720,
    saldoCentavos: 9720,
    abertoEm: new Date(agora - (49700 - i) * 60000).toISOString(),
    esperandoDesde: new Date(agora - (49687 - i) * 60000).toISOString(),
  }));
}

test.describe("Caixa (conferência B)", () => {
  test("Receber: páginas de 50, como a lista padrão, e a espera longa em dias", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, "caixa");
    await page.route("**/api/caixa/contas", (rota) => rota.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(contasInventadas()) }));
    await page.goto("/caixa/receber");
    const linhas = page.locator(".lp-tabela tbody tr");
    await expect(linhas).toHaveCount(50);
    await expect(page.locator(".lp-paginacao")).toContainText("1–50 de 120 contas");
    await expect(page.getByTestId("conta-900000")).toContainText("há 34 dias");
    await expect(page.locator(".lp-tabela")).not.toContainText(/há \d{4,} min/);
    // Um laranja só: o da conta que espera há mais tempo, na primeira página.
    await expect(page.locator(".erp-botao--primario:visible")).toHaveCount(1);
    await page.getByRole("button", { name: "Próxima página" }).click();
    await expect(page.locator(".lp-paginacao")).toContainText("51–100 de 120 contas");
    await expect(page.getByTestId("conta-900050")).toBeVisible();
    // Mudar a visão volta para a primeira página.
    await page.getByRole("tab", { name: /^Todas/ }).click();
    await expect(page.locator(".lp-paginacao")).toContainText("1–50 de 120 contas");
  });

  test("Receber no celular: o selo comprido não espreme o cartão e o valor fica numa linha", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await entrar(page, "caixa");
    await page.route("**/api/caixa/contas", (rota) => rota.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(contasInventadas().slice(0, 3)) }));
    await page.goto("/caixa/receber");
    const cartao = page.locator(".lp-cartoes").getByTestId("conta-900000");
    await expect(cartao).toContainText("Entregue, aguardando pagamento");
    const valor = cartao.locator(".cx-cartao__falta strong");
    await expect(valor).toHaveText("R$ 97,20");
    const caixa = (await valor.boundingBox())!;
    const linha = await valor.evaluate((e) => Number.parseFloat(getComputedStyle(e).lineHeight) || 20);
    expect(caixa.height, "o valor numa linha só").toBeLessThan(linha * 1.5);
    await semEstouroDeLargura(page);
  });

  test("Quitações do caixa: a leitura que falha mostra o aviso com Tentar de novo", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await entrar(page, "caixa");
    let falhar = true;
    await page.route("**/api/caixa/funcionario/quitacoes", (rota) => (falhar ? rota.fulfill(ERRO_500) : rota.continue()));
    await page.goto("/caixa/funcionario");
    const erro = page.getByTestId("quitacoes-erro");
    await expect(erro).toContainText("Falha de teste.");
    falhar = false;
    await erro.getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.getByTestId("quitacoes-erro")).toHaveCount(0);
  });

  test("Mapa de mesas: sem a primeira leitura nenhuma mesa aparece Livre; depois de ler, sim", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await entrar(page, "atendente");
    let falhar = true;
    await page.route("**/api/pedidos/mesas", (rota) => (falhar ? rota.fulfill(ERRO_500) : rota.continue()));
    await page.goto("/atendimento");
    await expect(page.getByTestId("mesas-erro")).toBeVisible();
    await expect(page.locator("button.mesa.mesa--livre")).toHaveCount(0);
    await expect(page.locator("button.mesa.mesa--sem-leitura").first()).toContainText("Não lida");
    await expect(page.getByTestId("mesas-livres")).not.toContainText("livres");
    await expect(page.getByRole("button", { name: /^Livres/ })).toBeDisabled();
    falhar = false;
    await page.getByTestId("mesas-erro").getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.getByTestId("mesas-erro")).toHaveCount(0);
    await expect(page.getByTestId("mesas-livres")).toContainText(/livres de \d+/);
    await expect(page.locator("button.mesa.mesa--sem-leitura")).toHaveCount(0);
  });
});

test.describe("Menus e recusa (conferência A e B)", () => {
  test("recusa: o caixa vê o menu do aplicativo dele e o topo Sem acesso", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, "caixa");
    await page.goto("/fechamentos-do-caixa");
    await expect(page.getByTestId("tela-recusada")).toBeVisible();
    await expect(page.getByTestId("titulo-da-tela")).toHaveText("Sem acesso");
    expect(await nomesDoMenu(page)).toContain("Receber");
  });

  test("financeiro: no aplicativo Estoque e compras, Compras de materiais e Custos do estoque, só para ler (decisão 0064)", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, "financeiro");
    // Resposta do responsável em 15/12/2026: o financeiro vê os Custos do estoque (custos.ver_estoque), sem cuidar de
    // nenhuma área. O aplicativo Estoque e compras dele tem só Compras de materiais e Custos do estoque.
    await page.goto("/estoque/materiais");
    await expect(page.getByTestId("tela-recusada")).toHaveCount(0);
    await expect(page.getByTestId("nome-do-app")).toContainText("Estoque");
    const menu = await nomesDoMenu(page);
    expect(menu).toContain("Compras de materiais");
    expect(menu.filter((n) => n.startsWith("Custos"))).toEqual(["Custos do estoque"]);
    expect(menu.filter((n) => n.startsWith("Estoque da") || n === "Compras do estoque")).toEqual([]);
    // A tela abre com as três partes e valores em reais (nada de "Seu cargo não permite"), com as áreas em pílulas.
    await page.goto("/estoque/custos");
    const tela = page.getByTestId("custos-do-estoque");
    await expect(tela).toBeVisible();
    await expect(page.getByTestId("relatorio-perdas")).toBeVisible();
    await expect(page.getByTestId("relatorio-diferencas")).toBeVisible();
    await expect(page.getByTestId("relatorio-valor")).toBeVisible();
    await expect(tela).not.toContainText("Seu cargo não permite");
    // O valor (ou "nada no estoque", conforme a ordem dos testes): nunca a recusa.
    await expect(page.getByTestId("relatorio-valor")).toContainText(/R\$|Nada no estoque agora/, { timeout: 10_000 });
    await expect(tela.getByRole("button", { name: "Cafeteria", exact: true })).toBeVisible();
    // O estoque em si continua fechado para ele.
    await page.goto("/estoque");
    await expect(page.getByTestId("tela-recusada")).toBeVisible();
  });

  test("financeiro: o Cofre no menu do aplicativo Financeiro, só para ver (nada de Recontar)", async ({ page, browser }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    // Um envelope no cofre: o caixa fictício abre o caixa, lança uma sangria com envelope (o supervisor autoriza) e fecha.
    const numero = `CF${Date.now() % 1000000000}`;
    const ctx = await browser.newContext();
    const doCaixa = await ctx.newPage();
    await entrar(doCaixa, "caixa");
    const api = doCaixa.request;
    const sit = await (await api.get("/api/caixa")).json();
    if (!sit.sessao) {
      const livre = sit.terminais.find((t: { ocupadoPor: string | null }) => !t.ocupadoPor).id;
      const r = await api.post("/api/caixa/abrir", {
        data: { operador: await operadorDoCaixa(api), terminalId: livre, fundo: { "5000": 2 }, checklist: sit.checklist, justificativa: "Teste da conferência", chave: `cf-abrir-${numero}` },
      });
      expect(r.ok(), await r.text()).toBe(true);
    }
    const s = await api.post("/api/caixa/movimento", {
      data: { turno: await turnoDoCaixa(api), tipo: "sangria", valorCentavos: 4000, motivo: "Gaveta cheia, levado ao cofre", envelope: numero, autorizacao: { login: "supervisor", senha: SENHA }, chave: `cf-sangria-${numero}` },
    });
    expect(s.ok(), await s.text()).toBe(true);
    const f = await api.post("/api/caixa/fechar", { data: { turno: await turnoDoCaixa(api), contado: {}, deixado: {}, chave: `cf-fechar-${numero}` } });
    expect(f.ok(), await f.text()).toBe(true);
    await ctx.close();

    await entrar(page, "financeiro");
    await page.goto("/cofre");
    await expect(page.getByTestId("tela-recusada")).toHaveCount(0);
    expect(await nomesDoMenu(page)).toContain("Cofre");
    await expect(page.locator(".hor-tela__intro").first()).not.toContainText("conte e registre");
    const envelope = page.getByTestId(`envelope-${numero}`);
    await expect(envelope).toBeVisible();
    await expect(envelope.getByRole("button", { name: `Ver o envelope ${numero}` })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Recontar/ })).toHaveCount(0);
    await envelope.getByRole("button", { name: `Ver o envelope ${numero}` }).click();
    await expect(page.getByTestId("janela-recontar")).toHaveCount(0);
    await expect(page.getByTestId("gravar-recontagem")).toHaveCount(0);
  });
});

test.describe("Aviso do fim do turno (casca comum)", () => {
  /**
   * Força o fim do turno só na sessão de quem entrou, sem depender do relógio: a entrada passa a ser de dois dias atrás
   * (o turno daquela entrada já acabou) e sem "continuo". Há sempre um turno em andamento na semente de tela (00-12 e
   * 12-24), então o aviso vem com o campo "Precisa ficar? Digite sua senha".
   */
  function terminarOTurnoDe(login: string) {
    sql(`UPDATE sessao SET criada_em = now() - interval '2 days', turno_ate = NULL
      WHERE revogada_em IS NULL AND usuario_id = (SELECT id FROM usuario WHERE login = '${login}')`);
  }

  for (const largura of [390, 1440]) {
    test(`"Seu turno acabou" fica no começo do conteúdo e não passa da tela (${largura})`, async ({ page }) => {
      await page.setViewportSize({ width: largura, height: 844 });
      await entrar(page, "atendente");
      terminarOTurnoDe("atendente");
      await page.reload();
      const aviso = page.getByTestId("turno-acabou");
      await expect(aviso).toBeVisible();
      await expect(aviso).toContainText("fora do seu turno");
      // No conteúdo, não no topo.
      await expect(page.locator(".casca__conteudo").getByTestId("turno-acabou")).toBeVisible();
      await expect(page.locator(".casca__lado").getByTestId("turno-acabou")).toHaveCount(0);
      await expect(aviso.getByLabel("Precisa ficar? Digite sua senha")).toBeVisible();
      await expect(aviso.getByRole("button", { name: /^Continuo no / })).toBeVisible();
      await semEstouroDeLargura(page);
    });
  }
});
