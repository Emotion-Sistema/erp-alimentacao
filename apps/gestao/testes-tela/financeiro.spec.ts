import { expect, test, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, janelaEmGaveta, loginDoCargo, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";
import { lerDados } from "./rodar-dados";

// Financeiro básico (E21 parte 1, decisão 0044): Faturamento (modelo Painel) e Contas a receber dos funcionários (lista
// padrão com gaveta). Os dados são feitos pelo caminho de verdade (o caixa recebe e fecha; a volta do worker lança): o
// Faturamento mostra o fechamento conferido sem digitação, o não conferido como "esperando", e cada número abre a origem
// com a mesma soma. Estados carregando, vazio e erro com "Tentar de novo"; 390, 1280 e 1440; claro e escuro; quem pode.

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

type Dados = {
  sessaoId: number;
  terminal: string;
  paraConferir: number;
  terminalParaConferir: string;
  faturamentoCentavos: number;
  recebidoCentavos: number;
  fernanda: { id: number; nome: string; saldoCentavos: number };
  gustavo: { id: number; nome: string; saldoCentavos: number };
  totemCentavos: number;
};
let d: Dados;

test.beforeAll(() => {
  // A loja aberta só enquanto os pedidos são lançados; o horário volta como estava (o horarios.spec conta com a segunda fechada).
  abrirLojaParaOTeste();
  try {
    d = lerDados<Dados>("financeiro-dados.ts");
  } finally {
    voltarHorarioDaLoja();
  }
});

const reais = (c: number) => `R$ ${Math.floor(c / 100).toLocaleString("pt-BR")},${String(c % 100).padStart(2, "0")}`;
const numero = (page: Page, id: string) => page.getByTestId(`numero-${id}`);

test.describe("Faturamento", () => {
  test("o fechamento conferido aparece sem digitação; cada número abre a origem com a mesma soma; o não conferido espera", async ({ page }) => {
    await entrar(page, loginDoCargo("financeiro"));
    await page.goto("/financeiro/faturamento");
    await expect(page.getByRole("heading", { level: 1, name: "Faturamento" })).toBeAttached();
    await expect(page.getByText("Esta tela chega na etapa")).toHaveCount(0);
    // O fechamento que espera o gerente aparece à parte (ainda não entrou).
    await expect(page.getByTestId("esperando")).toContainText(d.terminalParaConferir);
    await expect(page.getByTestId("esperando").getByRole("link", { name: "Ver em Fechamentos do caixa" })).toBeVisible();
    // O conferido está na tabela dos fechamentos, com o recebido dele.
    const linha = page.getByTestId("fechamentos").locator("tr", { hasText: d.terminal });
    await expect(linha).toContainText(reais(d.recebidoCentavos));
    await expect(linha).toContainText("Pelo sistema");
    await expect(page.getByTestId("fechamentos")).not.toContainText(d.terminalParaConferir);

    // Cada número abre a origem e a soma da origem é o número.
    for (const id of ["faturamento", "recebido", "caixas", "totem", "conta", "quitacoes"]) {
      const valor = (await numero(page, id).textContent())!.trim();
      await page.locator(`.pn-numero[data-numero="${id}"] button`).click();
      const gaveta = page.getByTestId("origem");
      await expect(gaveta).toBeVisible();
      await janelaEmGaveta(page, gaveta);
      await expect(gaveta.getByTestId("valor-da-origem")).toHaveText(valor);
      await expect(gaveta.locator(".pn-detalhe__linha--forte")).toContainText(valor);
      await page.keyboard.press("Escape");
      await expect(gaveta).toHaveCount(0);
    }

    // Por forma: crédito Visa abre os pagamentos com o fechamento de cada um.
    await page.getByTestId("por-forma").getByRole("button", { name: /Crédito Visa/ }).click();
    const visa = page.getByTestId("origem");
    await expect(visa.getByTestId("itens-da-origem")).toContainText(d.terminal);
    await page.keyboard.press("Escape");

    // O fechamento abre a origem dele e, dela, o relatório do fechamento (Fechamentos do caixa).
    await linha.getByRole("button").first().click();
    const origem = page.getByTestId("origem");
    await expect(origem.getByTestId("valor-da-origem")).toHaveText(reais(d.recebidoCentavos));
    await expect(origem.locator(".pn-detalhe__linha--forte")).toContainText(reais(d.recebidoCentavos));
    // Recebido: o dinheiro, o crédito Visa e o pagamento da conta (as duas compras na conta ficam fora: o dinheiro não veio).
    await expect(origem.getByTestId("itens-da-origem").locator("li")).toHaveCount(3);
    await origem.getByRole("link", { name: "Abrir o relatório deste fechamento" }).click();
    await page.waitForURL(`**/fechamentos-do-caixa?sessao=${d.sessaoId}`);
    await expect(page.getByRole("dialog", { name: new RegExp(d.terminal) })).toBeVisible();
    await semEstouroDeLargura(page);
  });

  test("o dia do totem (sem caixa) aparece ao lado dos fechamentos e abre a origem com a mesma soma", async ({ page }) => {
    await entrar(page, loginDoCargo("financeiro"));
    await page.goto("/financeiro/faturamento");
    const dias = page.getByTestId("dias-sem-caixa");
    const linha = dias.locator("tr", { hasText: /^Totem/ }).first();
    await expect(linha).toBeVisible();
    const valor = (await linha.locator('td[data-rotulo="Faturamento"]').textContent())!.trim();
    await linha.getByRole("button", { name: /^Totem, / }).click();
    const origem = page.getByTestId("origem");
    await janelaEmGaveta(page, origem);
    await expect(origem.getByTestId("valor-da-origem")).toHaveText(valor);
    await expect(origem.locator(".pn-detalhe__linha--forte")).toContainText(valor);
    await expect(origem.getByTestId("itens-da-origem")).toContainText(`${reais(d.totemCentavos)}`);
    await expect(origem.getByTestId("itens-da-origem")).toContainText("Totem (sem caixa)");
    await expect(origem.getByRole("link", { name: "Abrir o relatório deste fechamento" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    // O recebido no total (revisão do PR 780, L4) é a soma dos caixas, da loja online e do totem; a frase diz que os caixas são só os caixas.
    const centavos = async (id: string) => {
      const n = numero(page, id);
      if ((await n.count()) === 0) return 0;
      const t = (await n.textContent())!.replace(/[^\d,-]/g, "");
      return Math.round(Number(t.replace(",", ".")) * 100);
    };
    await expect(numero(page, "recebido")).toBeVisible();
    expect(await centavos("recebido")).toBe((await centavos("caixas")) + (await centavos("online")) + (await centavos("totem")));
    expect(await centavos("totem")).toBeGreaterThanOrEqual(d.totemCentavos);
    await expect(page.getByTestId("nota-recebido")).toContainText("“Recebido nos caixas” agora conta só os caixas");
    await expect(page.locator('.pn-numero[data-numero="recebido"]')).toContainText("Recebido no total");
    // O totem também como canal.
    await expect(page.getByTestId("por-canal")).toContainText("Totem");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(dias).toBeVisible();
    await semEstouroDeLargura(page);
  });

  test("carregando, erro com \"Tentar de novo\" e período sem fechamento", async ({ page }) => {
    let falhar = true;
    await page.route("**/api/financeiro/faturamento?*", async (rota) => {
      if (!falhar) return rota.fallback();
      await new Promise((r) => setTimeout(r, 600));
      await rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste ao ler o faturamento." }) });
    });
    await entrar(page, loginDoCargo("financeiro"));
    await page.goto("/financeiro/faturamento");
    await expect(page.getByTestId("lista-carregando")).toBeVisible();
    await expect(page.getByTestId("lista-erro")).toContainText("Falha de teste ao ler o faturamento.");
    falhar = false;
    await page.getByTestId("lista-erro").getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.getByTestId("lista-erro")).toHaveCount(0);
    await expect(numero(page, "faturamento")).toBeVisible();
    // Outro período, sem fechamento: vazio com a explicação.
    await page.getByRole("button", { name: "Outro período" }).click();
    const janela = page.getByTestId("janela-periodo");
    await janela.getByLabel("De").fill("2020-01-01");
    await janela.getByLabel("Até").fill("2020-01-31");
    await janela.getByRole("button", { name: "Ver o período" }).click();
    await expect(page.getByTestId("intervalo")).toHaveText("01/01 a 31/01/2020");
    await expect(page.getByTestId("vazio")).toContainText("Nada entrou no faturamento neste período");
    await expect(numero(page, "faturamento")).toHaveText("R$ 0,00");
  });
});

test.describe("Contas a receber dos funcionários", () => {
  test("o saldo de cada um, o fechamento do mês, o desligado em destaque e o extrato na gaveta", async ({ page }) => {
    await entrar(page, loginDoCargo("financeiro"));
    await page.goto("/financeiro");
    await expect(page.getByRole("heading", { level: 1, name: "Contas" })).toBeAttached();
    await expect(page.getByText("Esta tela chega na etapa")).toHaveCount(0);
    const fer = page.getByTestId(`conta-${d.fernanda.id}`);
    await expect(fer).toContainText(reais(d.fernanda.saldoCentavos));
    // Comprou 18,00 e pagou 5,00 no mês.
    await expect(fer).toContainText("R$ 18,00");
    await expect(fer).toContainText("R$ 5,00");
    // O desligado com saldo: aviso, selo e a visão própria.
    await expect(page.getByTestId("aviso-desligados")).toContainText(d.gustavo.nome);
    await page.getByRole("tab", { name: /^Desligados com saldo/ }).click();
    await expect(page.getByTestId(`conta-${d.gustavo.id}`)).toContainText("Desligado");
    await expect(page.getByTestId(`conta-${d.fernanda.id}`)).toHaveCount(0);
    await page.getByRole("tab", { name: /^Devem/ }).click();
    // Busca sem acento.
    await page.getByLabel("Buscar funcionário").fill(d.fernanda.nome.toLowerCase());
    await expect(page.locator("#contas-a-receber tbody tr")).toHaveCount(1);
    // A gaveta com o extrato (pelo teclado: Enter no nome).
    await fer.getByRole("button", { name: `Ver o extrato de ${d.fernanda.nome}` }).focus();
    await page.keyboard.press("Enter");
    const gaveta = page.getByTestId("janela-extrato");
    await expect(gaveta).toBeVisible();
    await janelaEmGaveta(page, gaveta);
    await expect(gaveta.getByTestId("extrato").locator("li")).toHaveCount(2);
    await page.keyboard.press("Escape");
    await expect(gaveta).toHaveCount(0);
    // Mês passado: o fechamento do mês anterior (a Fernanda ainda não devia).
    await page.getByRole("button", { name: /^Mês/ }).click();
    await page.getByRole("menuitemradio").nth(1).click();
    await expect(fer).toContainText("R$ 0,00");
  });

  test("carregando, erro com \"Tentar de novo\" e vazio", async ({ page }) => {
    let modo: "erro" | "vazio" | "normal" = "erro";
    await page.route("**/api/financeiro/funcionarios*", async (rota) => {
      if (new URL(rota.request().url()).pathname !== "/api/financeiro/funcionarios" || modo === "normal") return rota.fallback();
      await new Promise((r) => setTimeout(r, 600));
      if (modo === "erro") return rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste ao ler as contas." }) });
      return rota.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ mes: "2026-12", mesAberto: true, limiteDoAvisoCentavos: 20000, contas: [] }) });
    });
    await entrar(page, loginDoCargo("financeiro"));
    await page.goto("/financeiro");
    await expect(page.getByTestId("lista-carregando")).toBeVisible();
    await expect(page.getByTestId("lista-erro")).toContainText("Falha de teste ao ler as contas.");
    modo = "vazio";
    await page.getByTestId("lista-erro").getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.getByText("Nenhum funcionário comprou na conta ainda.")).toBeVisible();
  });
});

test("tamanhos (390, 1280, 1440) e temas (claro e escuro): sem estouro, uma coluna no celular", async ({ page }) => {
  const login = loginDoCargo("financeiro");
  await entrar(page, login);
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = '${login}'`);
    for (const largura of [390, 1280, 1440]) {
      await page.setViewportSize({ width: largura, height: 900 });
      for (const caminho of ["/financeiro/faturamento", "/financeiro"]) {
        await page.goto(caminho);
        await expect(page.locator("html")).toHaveAttribute("data-tema", tema);
        await expect(caminho === "/financeiro" ? page.getByTestId(`conta-${d.fernanda.id}`) : numero(page, "faturamento")).toBeVisible();
        await semEstouroDeLargura(page);
        if (largura === 390 && caminho === "/financeiro") await expect(page.locator("#contas-a-receber tbody")).toHaveCount(0);
      }
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = '${login}'`);
});

test.describe("quem pode", () => {
  for (const [cargo, doisFatores] of [
    ["dono", true],
    ["gerente_geral", true],
    ["administrador", true],
  ] as const)
    test(`${cargo} vê o Faturamento e as Contas`, async ({ page }) => {
      await entrar(page, loginDoCargo(cargo), doisFatores);
      await page.goto("/financeiro/faturamento");
      await expect(numero(page, "faturamento")).toBeVisible();
      await page.goto("/financeiro");
      await expect(page.getByTestId(`conta-${d.fernanda.id}`)).toBeVisible();
    });

  for (const cargo of ["gerente", "caixa", "supervisor"])
    test(`${cargo} é recusado na tela e na API`, async ({ page }) => {
      await entrar(page, loginDoCargo(cargo));
      for (const caminho of ["/financeiro/faturamento", "/financeiro"]) {
        await page.goto(caminho);
        await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
      }
      const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
      for (const api of [
        `/api/financeiro/faturamento?de=${hoje}&ate=${hoje}`,
        `/api/financeiro/faturamento/origem?de=${hoje}&ate=${hoje}&grupo=faturamento`,
        "/api/financeiro/funcionarios",
        `/api/financeiro/funcionarios/extrato?id=${d.fernanda.id}`,
      ])
        expect((await page.request.get(api)).status(), api).toBe(403);
    });
});

test.describe("Configurações, Caixa: o valor do aviso da conta do funcionário (só os sócios e o programador mudam)", () => {
  test("o sócio gerente salva o valor, os sócios e o administrador recebem o alerta, e volta", async ({ page }) => {
    await entrar(page, loginDoCargo("gerente_geral"), true);
    await page.goto("/configuracoes?secao=caixa");
    const campo = page.getByTestId("aviso-conta-funcionario").getByTestId("limite-aviso-conta");
    await expect(campo).toBeVisible();
    const antes = await campo.inputValue();
    const novo = antes === "321,00" ? "322,00" : "321,00";
    await campo.fill(novo);
    await expect(page.getByTestId("aviso-limite-conta")).toContainText("recebem um alerta");
    await expect(page.getByTestId("barra-nao-salvas").getByTestId("pendencias")).toHaveText("Aviso da conta do funcionário");
    await page.getByTestId("salvar-configuracoes").click();
    await expect(page.getByTestId("configuracoes-salvas")).toHaveText("Salvo: Aviso da conta do funcionário.");
    await page.reload();
    await expect(campo).toHaveValue(novo);
    const centavos = Number(novo.replace(",", ""));
    expect(consultar(`SELECT array_to_string(para_cargos, ',') FROM aviso WHERE tipo = 'funcionario.conta_limite' AND (dados->>'para')::int = ${centavos} ORDER BY id DESC LIMIT 1`)).toBe(
      "dono,gerente_geral,administrador",
    );
    await campo.fill(antes);
    await page.getByTestId("salvar-configuracoes").click();
    await expect(page.getByTestId("configuracoes-salvas")).toBeVisible();
  });

  test("o gerente e o administrador veem só para ler; a API recusa quem não é sócio nem programador", async ({ page }) => {
    for (const [cargo, doisFatores] of [
      ["gerente", false],
      ["administrador", true],
    ] as const) {
      await entrar(page, loginDoCargo(cargo), doisFatores);
      await page.goto("/configuracoes?secao=caixa");
      const bloco = page.getByTestId("aviso-conta-funcionario");
      await expect(bloco.getByTestId("aviso-conta-so-leitura")).toContainText("Quem muda: Sócio investidor, Sócio gerente ou Programador.");
      await expect(bloco.getByTestId("limite-aviso-conta")).toHaveCount(0);
      expect((await page.request.post("/api/caixa/conta-funcionario/aviso", { data: { limiteCentavos: 5000 } })).status()).toBe(403);
      await page.context().clearCookies();
    }
  });

  test("o financeiro não vê o bloco (nem a seção Caixa) e a API recusa", async ({ page }) => {
    await entrar(page, loginDoCargo("financeiro"));
    await page.goto("/configuracoes?secao=caixa");
    await expect(page.getByTestId("aviso-conta-funcionario")).toHaveCount(0);
    expect((await page.request.get("/api/caixa/conta-funcionario/aviso")).status()).toBe(403);
    expect((await page.request.post("/api/caixa/conta-funcionario/aviso", { data: { limiteCentavos: 5000 } })).status()).toBe(403);
  });
});

test("o gerente (não sócio) não vê o Consumo dos funcionários nem a conta de outra pessoa; vê a própria", async ({ page }) => {
  await entrar(page, loginDoCargo("gerente"));
  await page.goto("/consumo-funcionarios");
  await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
  expect((await page.request.get("/api/funcionarios/consumo?mes=2026-12")).status()).toBe(403);
  expect((await page.request.get(`/api/caixa/funcionario?login=${encodeURIComponent("atendente")}`)).status()).toBe(403);
  expect((await page.request.get("/api/minha-conta/extrato")).status()).toBe(200);
});

test("Auditoria do gerente (não sócio): as compras na conta e as quitações aparecem sem valores nem a pessoa", async ({ page }) => {
  await entrar(page, loginDoCargo("gerente"));
  const r = await page.request.get("/api/auditoria?acao=pagamento.marcar_pago&limite=200");
  expect(r.status()).toBe(200);
  const linhas = (await r.json()) as { detalhes: Record<string, unknown> | null; alvoTipo: string | null; alvoId: string | null }[];
  const ocultas = linhas.filter((l) => l.detalhes && "oculto" in l.detalhes);
  // Os dados do teste (financeiro-dados.ts) têm duas compras na conta e uma quitação.
  expect(ocultas.length).toBeGreaterThanOrEqual(3);
  expect(linhas.some((l) => l.detalhes?.forma === "conta_funcionario")).toBe(false);
  expect(linhas.filter((l) => l.alvoTipo === "funcionario_conta").every((l) => l.alvoId === null && "oculto" in (l.detalhes ?? {}))).toBe(true);
  // A tela da Auditoria mostra o registro com o aviso, sem os valores.
  await page.goto("/auditoria");
  await expect(page.getByRole("heading", { level: 1, name: "Auditoria" })).toBeAttached();
  // O sócio vê os detalhes.
  await page.context().clearCookies();
  await entrar(page, loginDoCargo("gerente_geral"), true);
  const doSocio = (await (await page.request.get("/api/auditoria?acao=pagamento.marcar_pago&limite=200")).json()) as { detalhes: Record<string, unknown> | null }[];
  expect(doSocio.some((l) => l.detalhes?.forma === "conta_funcionario")).toBe(true);
});
