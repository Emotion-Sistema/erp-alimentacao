import { expect, test, type Page } from "@playwright/test";
import { entrar, janelaEmGaveta, loginDoCargo, semEstouroDeLargura, sql } from "./ajudas";
import { lerDados } from "./rodar-dados";

// Contas a pagar (E30 PR 5, decisão 0079): a agenda em visões (lista padrão com gaveta), lançar pelo formulário, aprovar
// (só sócio e programador), registrar e estornar o pagamento, a situação de agora no reenvio, estados carregando, erro e
// vazio, 390, 1280 e 1440, claro e escuro, e quem pode. Os dados são feitos pelo domínio (contas-a-pagar-dados.ts).

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

type Conta = { id: number; descricao: string };
type Dados = { sufixo: string; banco: string; atrasada: Conta; aAprovar: Conta; semana: Conta; paga: Conta };
let d: Dados;

test.beforeAll(() => {
  d = lerDados<Dados>("contas-a-pagar-dados.ts");
});

const linha = (page: Page, c: Conta) => page.getByTestId(`conta-a-pagar-${c.id}`);
const visao = (page: Page, nome: string) => page.getByRole("tablist", { name: "Visões das contas a pagar" }).getByRole("tab", { name: new RegExp(`^${nome}`) });

test("a agenda: a pagar, atrasadas, vence hoje, próximos 7 dias, a aprovar e pagas, pelo dia da loja", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await page.goto("/financeiro/contas-a-pagar");
  await expect(page.getByRole("heading", { level: 1, name: "Contas a pagar" })).toBeVisible();
  // A pagar (padrão): tudo que falta pagar; a paga fica de fora.
  for (const c of [d.atrasada, d.aAprovar, d.semana]) await expect(linha(page, c)).toBeVisible();
  await expect(linha(page, d.paga)).toHaveCount(0);
  await expect(linha(page, d.atrasada)).toContainText("Atrasada");
  const casos: [string, Conta[], Conta[]][] = [
    ["Atrasadas", [d.atrasada], [d.aAprovar, d.semana, d.paga]],
    ["Vence hoje", [d.aAprovar], [d.atrasada, d.semana, d.paga]],
    ["Próximos 7 dias", [d.aAprovar, d.semana], [d.atrasada, d.paga]],
    ["A aprovar", [d.aAprovar], [d.atrasada, d.semana, d.paga]],
    ["Pagas", [d.paga], [d.atrasada, d.aAprovar, d.semana]],
  ];
  for (const [nome, estao, naoEstao] of casos) {
    await visao(page, nome).click();
    for (const c of estao) await expect(linha(page, c), `${nome}: ${c.descricao}`).toBeVisible();
    for (const c of naoEstao) await expect(linha(page, c), `${nome}: ${c.descricao}`).toHaveCount(0);
  }
  // O número do topo abre a visão dele.
  await page.locator('.pn-numero[data-numero="atrasado"] button').click();
  await expect(visao(page, "Atrasadas")).toHaveAttribute("aria-selected", "true");
});

test("o financeiro lança pelo formulário; a conta nasce a aprovar e ele não aprova", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await page.goto("/financeiro/contas-a-pagar");
  await page.getByTestId("lancar-conta").click();
  const form = page.getByTestId("janela-lancar-conta");
  await expect(form).toBeVisible();
  await janelaEmGaveta(page, form);
  await form.getByTestId("campo-descricao").fill(`Gás lançado na tela ${d.sufixo}`);
  const energia = await form.getByTestId("campo-categoria").locator("option", { hasText: "Energia" }).first().getAttribute("value");
  await form.getByTestId("campo-categoria").selectOption(energia!);
  await form.getByLabel("Valor da parcela 1").fill("321,09");
  await form.getByTestId("mais-parcela").click();
  await form.getByLabel("Valor da parcela 2").fill("100,00");
  await form.getByTestId("salvar-conta").click();
  const gaveta = page.getByTestId("janela-conta-a-pagar");
  await expect(gaveta).toContainText(`Gás lançado na tela ${d.sufixo}`);
  await expect(gaveta).toContainText("R$ 421,09");
  await expect(gaveta).toContainText("A aprovar");
  await expect(gaveta.getByTestId("aprovar-conta")).toHaveCount(0);
  await expect(gaveta.getByTestId("registrar-pagamento")).toHaveCount(0);
  await expect(gaveta.getByTestId("parcelas-da-conta").locator("li")).toHaveCount(2);
});

test("o sócio aprova, registra o pagamento e estorna; o reenvio do pagamento estornado mostra a situação de agora", async ({ page }) => {
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await page.goto("/financeiro/contas-a-pagar");
  await visao(page, "A aprovar").click();
  await linha(page, d.aAprovar).getByRole("button", { name: `Abrir a conta ${d.aAprovar.descricao}` }).click();
  const gaveta = page.getByTestId("janela-conta-a-pagar");
  await gaveta.getByTestId("aprovar-conta").click();
  await expect(gaveta).toContainText("Aprovada");
  // Registrar o pagamento: guarda o envio para reenviar depois com a mesma chave (o que a tela faria depois de uma falha de rede).
  let envio: unknown = null;
  page.on("request", (r) => {
    if (r.url().endsWith("/api/financeiro/contas-a-pagar/pagar") && r.method() === "POST") envio = r.postDataJSON();
  });
  await gaveta.getByTestId("registrar-pagamento").click();
  const form = gaveta.getByTestId("form-pagar");
  const origem = await form.getByTestId("campo-origem").locator("option", { hasText: d.banco }).getAttribute("value");
  await form.getByTestId("campo-origem").selectOption(origem!);
  await form.getByTestId("confirmar-pagamento").click();
  await expect(gaveta).toContainText("Paga");
  await gaveta.getByRole("tab", { name: "Pagamentos" }).click();
  await expect(gaveta.getByTestId("pagamentos")).toContainText("R$ 99,90");
  await gaveta.getByRole("button", { name: "Estornar" }).click();
  await gaveta.getByTestId("form-estornar").getByLabel("Motivo").fill("Registrado na conta errada");
  await gaveta.getByTestId("form-estornar").getByRole("button", { name: "Estornar" }).click();
  await expect(gaveta.getByTestId("pagamentos")).toContainText("Estornado");
  await gaveta.getByRole("tab", { name: "Conta" }).click();
  await expect(gaveta).toContainText("Aprovada");
  // O reenvio do pagamento já estornado (mesma chave): o servidor devolve a situação de agora e o aviso (revisão do PR 740, L5).
  expect(envio).not.toBeNull();
  const r = await page.request.post("/api/financeiro/contas-a-pagar/pagar", { data: envio });
  expect(r.status()).toBe(201);
  const corpo = (await r.json()) as { situacao: string; aviso?: string };
  expect(corpo.situacao).toBe("aprovada");
  expect(corpo.aviso).toContain("Este pagamento foi estornado");
  // A tela não mostra "Paga": a lista continua com a conta em "A pagar".
  await page.goto("/financeiro/contas-a-pagar");
  await visao(page, "A pagar").click();
  await expect(linha(page, d.aAprovar)).toContainText("Aprovada");
});

test("carregando, erro com \"Tentar de novo\" e vazio", async ({ page }) => {
  let modo: "erro" | "vazio" = "erro";
  await page.route("**/api/financeiro/contas-a-pagar?*", async (rota) => {
    await new Promise((r) => setTimeout(r, 600));
    if (modo === "erro") return rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste ao ler as contas a pagar." }) });
    return rota.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ contas: [], podeMudar: true }) });
  });
  await entrar(page, loginDoCargo("financeiro"));
  await page.goto("/financeiro/contas-a-pagar");
  await expect(page.getByTestId("lista-carregando")).toBeVisible();
  await expect(page.getByTestId("lista-erro")).toContainText("Falha de teste ao ler as contas a pagar.");
  modo = "vazio";
  await page.getByTestId("lista-erro").getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByText("Nenhuma conta a pagar lançada ainda.")).toBeVisible();
});

test("tamanhos (390, 1280, 1440) e temas (claro e escuro): sem estouro, cartões no celular", async ({ page }) => {
  const login = loginDoCargo("financeiro");
  await entrar(page, login);
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = '${login}'`);
    for (const largura of [390, 1280, 1440]) {
      await page.setViewportSize({ width: largura, height: 900 });
      await page.goto("/financeiro/contas-a-pagar");
      await expect(page.locator("html")).toHaveAttribute("data-tema", tema);
      await expect(linha(page, d.atrasada)).toBeVisible();
      await semEstouroDeLargura(page);
      if (largura === 390) await expect(page.locator("#contas-a-pagar tbody")).toHaveCount(0);
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = '${login}'`);
});

test.describe("quem pode", () => {
  for (const cargo of ["gerente", "caixa", "supervisor"])
    test(`${cargo} é recusado na tela e na API`, async ({ page }) => {
      await entrar(page, loginDoCargo(cargo));
      await page.goto("/financeiro/contas-a-pagar");
      await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
      for (const api of ["/api/financeiro/contas-a-pagar", `/api/financeiro/contas-a-pagar/conta?id=${d.atrasada.id}`]) expect((await page.request.get(api)).status(), api).toBe(403);
    });

  test("o administrador vê e lança, mas não aprova", async ({ page }) => {
    await entrar(page, loginDoCargo("administrador"), true);
    await page.goto("/financeiro/contas-a-pagar");
    await expect(page.getByTestId("lancar-conta")).toBeVisible();
    await visao(page, "A aprovar").click();
    const primeira = page.locator('[data-testid^="conta-a-pagar-"]').first();
    await primeira.getByRole("button").first().click();
    const gaveta = page.getByTestId("janela-conta-a-pagar");
    await expect(gaveta).toContainText("A aprovar");
    await expect(gaveta.getByTestId("aprovar-conta")).toHaveCount(0);
  });

  // Estornar só para quem pode (D23): quem registrou o pagamento (o financeiro, nos dados), os sócios e o programador. O
  // administrador tem financeiro.gerenciar, mas não registrou: não vê o botão (e a API o recusaria).
  for (const [cargo, doisFatores, ve] of [
    ["administrador", true, false],
    ["financeiro", true, true],
    ["dono", true, true],
  ] as const)
    test(`${cargo} ${ve ? "vê" : "não vê"} o Estornar do pagamento que o financeiro registrou`, async ({ page }) => {
      await entrar(page, loginDoCargo(cargo), doisFatores);
      await page.goto("/financeiro/contas-a-pagar");
      await visao(page, "Pagas").click();
      await linha(page, d.paga).getByRole("button", { name: `Abrir a conta ${d.paga.descricao}` }).click();
      const gaveta = page.getByTestId("janela-conta-a-pagar");
      await gaveta.getByRole("tab", { name: "Pagamentos" }).click();
      await expect(gaveta.getByTestId("pagamentos")).toContainText("R$ 40,00");
      await expect(gaveta.getByRole("button", { name: "Estornar" })).toHaveCount(ve ? 1 : 0);
    });
});
