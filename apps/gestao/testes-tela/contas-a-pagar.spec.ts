import { expect, test, type Page } from "@playwright/test";
import {
  consultar,
  entrar,
  janelaEmGaveta,
  loginDoCargo,
  semEstouroDeLargura,
  sql,
} from "./ajudas";
import { lerDados } from "./rodar-dados";
import { modulo10, modulo11Banco } from "../../../packages/dominio/src/boleto-comum";

/** Uma linha de boleto de banco inventada (como no teste do boleto): banco, fator, valor e 25 números livres. */
function linhaDeBanco(banco: string, fator: number, valor: number, livre: string): string {
  const f = String(fator).padStart(4, "0");
  const v = String(valor).padStart(10, "0");
  const dv = modulo11Banco(`${banco}9${f}${v}${livre}`);
  const c1 = `${banco}9${livre.slice(0, 5)}`;
  const c2 = livre.slice(5, 15);
  const c3 = livre.slice(15, 25);
  return `${c1}${modulo10(c1)}${c2}${modulo10(c2)}${c3}${modulo10(c3)}${dv}${f}${v}`;
}

// Contas a pagar (E30 PR 5, decisão 0079): a agenda em visões (lista padrão com gaveta), lançar pelo formulário, aprovar
// (só sócio e programador), registrar e estornar o pagamento, a situação de agora no reenvio, estados carregando, erro e
// vazio, 390, 1280 e 1440, claro e escuro, e quem pode. Os dados são feitos pelo domínio (contas-a-pagar-dados.ts).

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

type Conta = { id: number; descricao: string };
type Dados = {
  sufixo: string;
  banco: string;
  atrasada: Conta;
  aAprovar: Conta;
  semana: Conta;
  paga: Conta;
  tres: Conta;
  bancoId: number;
  energia: number;
  paraMudar: Conta;
  pagaPorOutro: Conta;
  paraDescartar: Conta;
  direto: Conta;
  compra: Conta & { entradaId: number };
};
let d: Dados;

/**
 * Os números do topo somam tudo que está em aberto: as contas de outro arquivo (a ajuda dos campos também faz um jogo de dados)
 * ou de uma repetição mudariam a soma. Antes dos dados deste arquivo, as contas em aberto saem do caminho como a casa faria:
 * os pagamentos em vigor são estornados (pelo sócio) e a conta é cancelada, com motivo (nada se apaga). Só dados fictícios.
 */
function limparContasEmAberto() {
  const socio = "(SELECT id FROM usuario WHERE login = 'gerente.geral')";
  sql(`INSERT INTO fin_conta_pagar_baixa_estorno (baixa_id, motivo, por)
    SELECT b.id, 'Limpeza do teste de tela', ${socio} FROM fin_conta_pagar_baixa b
    WHERE NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)
      AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = b.conta_id)`);
  sql(`INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por)
    SELECT c.id, 'Limpeza do teste de tela', ${socio} FROM fin_conta_pagar c
    WHERE NOT EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = c.id)`);
}

test.beforeAll(() => {
  limparContasEmAberto();
  d = lerDados<Dados>("contas-a-pagar-dados.ts");
});

const linha = (page: Page, c: Conta) =>
  page.getByTestId(`conta-a-pagar-${c.id}`);
const visao = (page: Page, nome: string) =>
  page
    .getByRole("tablist", { name: "Visões das contas a pagar" })
    .getByRole("tab", { name: new RegExp(`^${nome}`) });

test("a agenda: a pagar, atrasadas, vence hoje, próximos 7 dias, a aprovar e pagas, pelo dia da loja", async ({
  page,
}) => {
  await entrar(page, loginDoCargo("financeiro"));
  await page.goto("/financeiro/contas-a-pagar");
  await expect(
    page.getByRole("heading", { level: 1, name: "Contas a pagar" }),
  ).toBeVisible();
  // A pagar (padrão): tudo que falta pagar; a paga fica de fora.
  for (const c of [d.atrasada, d.aAprovar, d.semana])
    await expect(linha(page, c)).toBeVisible();
  await expect(linha(page, d.paga)).toHaveCount(0);
  await expect(linha(page, d.atrasada)).toContainText("Atrasada");
  const casos: [string, Conta[], Conta[]][] = [
    // A de três parcelas (ontem, hoje e daqui a 20 dias) aparece em toda visão em que tem parcela (B2).
    ["Atrasadas", [d.atrasada, d.tres], [d.aAprovar, d.semana, d.paga]],
    ["Vence hoje", [d.aAprovar, d.tres], [d.atrasada, d.semana, d.paga]],
    ["Próximos 7 dias", [d.aAprovar, d.semana, d.tres], [d.atrasada, d.paga]],
    ["A aprovar", [d.aAprovar], [d.atrasada, d.semana, d.paga]],
    ["Pagas", [d.paga], [d.atrasada, d.aAprovar, d.semana]],
  ];
  for (const [nome, estao, naoEstao] of casos) {
    await visao(page, nome).click();
    for (const c of estao)
      await expect(linha(page, c), `${nome}: ${c.descricao}`).toBeVisible();
    for (const c of naoEstao)
      await expect(linha(page, c), `${nome}: ${c.descricao}`).toHaveCount(0);
  }
  // Cada número soma só as parcelas da visão (B2): atrasado = 123,45 + 10,00; vence hoje = 99,90 + 20,00; os 40,00 de daqui a
  // 20 dias não entram em nenhum dos dois.
  await expect(page.getByTestId("numero-atrasado")).toHaveText("R$ 133,45");
  await expect(page.getByTestId("numero-hoje")).toHaveText("R$ 119,90");
  await expect(page.getByTestId("numero-semana")).toHaveText("R$ 2.619,90");
  // A busca aceita o número da conta (L5).
  await visao(page, "A pagar").click();
  await page
    .getByRole("searchbox", { name: "Buscar conta" })
    .fill(`nº ${d.tres.id}`);
  await expect(linha(page, d.tres)).toBeVisible();
  await expect(linha(page, d.atrasada)).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Buscar conta" }).fill("");
  // O número do topo abre a visão dele.
  await page.locator('.pn-numero[data-numero="atrasado"] button').click();
  await expect(visao(page, "Atrasadas")).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("o financeiro lança pelo formulário; a conta nasce a aprovar e ele não aprova", async ({
  page,
}) => {
  await entrar(page, loginDoCargo("financeiro"));
  await page.goto("/financeiro/contas-a-pagar");
  await page.getByTestId("lancar-conta").click();
  const form = page.getByTestId("janela-lancar-conta");
  await expect(form).toBeVisible();
  await janelaEmGaveta(page, form);
  await form
    .getByTestId("campo-descricao")
    .fill(`Gás lançado na tela ${d.sufixo}`);
  const energia = await form
    .getByTestId("campo-categoria")
    .locator("option", { hasText: "Energia" })
    .first()
    .getAttribute("value");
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
  await expect(
    gaveta.getByTestId("parcelas-da-conta").locator("li"),
  ).toHaveCount(2);
});

test("o sócio aprova, registra o pagamento e estorna; o reenvio do pagamento estornado mostra a situação de agora", async ({
  page,
}) => {
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await page.goto("/financeiro/contas-a-pagar");
  await visao(page, "A aprovar").click();
  await linha(page, d.aAprovar)
    .getByRole("button", { name: `Abrir a conta ${d.aAprovar.descricao}` })
    .click();
  const gaveta = page.getByTestId("janela-conta-a-pagar");
  await gaveta.getByTestId("aprovar-conta").click();
  await expect(gaveta).toContainText("Aprovada");
  // Registrar o pagamento: guarda o envio para reenviar depois com a mesma chave (o que a tela faria depois de uma falha de rede).
  let envio: unknown = null;
  page.on("request", (r) => {
    if (
      r.url().endsWith("/api/financeiro/contas-a-pagar/pagar") &&
      r.method() === "POST"
    )
      envio = r.postDataJSON();
  });
  await gaveta.getByTestId("registrar-pagamento").click();
  const form = gaveta.getByTestId("form-pagar");
  const origem = await form
    .getByTestId("campo-origem")
    .locator("option", { hasText: d.banco })
    .getAttribute("value");
  await form.getByTestId("campo-origem").selectOption(origem!);
  await gaveta.getByTestId("confirmar-pagamento").click();
  await expect(gaveta).toContainText("Paga");
  await gaveta.getByRole("tab", { name: "Pagamentos" }).click();
  await expect(gaveta.getByTestId("pagamentos")).toContainText("R$ 99,90");
  await gaveta.getByRole("button", { name: "Estornar" }).click();
  await gaveta
    .getByTestId("form-estornar")
    .getByLabel("Motivo")
    .fill("Registrado na conta errada");
  await gaveta
    .getByTestId("form-estornar")
    .getByRole("button", { name: "Estornar" })
    .click();
  await expect(gaveta.getByTestId("pagamentos")).toContainText("Estornado");
  await gaveta.getByRole("tab", { name: "Conta" }).click();
  await expect(gaveta).toContainText("Aprovada");
  // O reenvio do pagamento já estornado (mesma chave): o servidor devolve a situação de agora e o aviso (revisão do PR 740, L5).
  expect(envio).not.toBeNull();
  const r = await page.request.post("/api/financeiro/contas-a-pagar/pagar", {
    data: envio,
  });
  expect(r.status()).toBe(201);
  const corpo = (await r.json()) as { situacao: string; aviso?: string };
  expect(corpo.situacao).toBe("aprovada");
  expect(corpo.aviso).toContain("Este pagamento foi estornado");
  // A tela não mostra "Paga": a lista continua com a conta em "A pagar".
  await page.goto("/financeiro/contas-a-pagar");
  await visao(page, "A pagar").click();
  await expect(linha(page, d.aAprovar)).toContainText("Aprovada");
});

/**
 * A resposta que se perde DEPOIS de gravar (revisão do PR 748, B1): o servidor recebe e grava, mas a resposta não chega (a
 * internet cai). Devolve as chaves que a tela mandou.
 */
async function perderAResposta(page: Page, caminho: string) {
  const chaves: string[] = [];
  await page.route(`**${caminho}`, async (r) => {
    if (
      r.request().method() !== "POST" ||
      new URL(r.request().url()).pathname !== caminho
    )
      return r.fallback();
    chaves.push((r.request().postDataJSON() as { chave: string }).chave);
    expect((await r.fetch()).ok()).toBe(true);
    await r.abort("internetdisconnected");
  });
  return chaves;
}

test("lançar com a resposta perdida, fechar a gaveta e lançar de novo: uma conta só (B1)", async ({
  page,
}) => {
  const descricao = `Resposta perdida ${d.sufixo}`;
  const quantas = () =>
    consultar(
      `SELECT count(DISTINCT conta_id) FROM fin_conta_pagar_versao WHERE descricao = '${descricao}'`,
    );
  await entrar(page, loginDoCargo("financeiro"));
  await page.goto("/financeiro/contas-a-pagar");
  await page.getByTestId("lancar-conta").click();
  const form = page.getByTestId("janela-lancar-conta");
  await form.getByTestId("campo-descricao").fill(descricao);
  const energia = await form
    .getByTestId("campo-categoria")
    .locator("option", { hasText: "Energia" })
    .first()
    .getAttribute("value");
  await form.getByTestId("campo-categoria").selectOption(energia!);
  await form.getByLabel("Valor da parcela 1").fill("77,70");
  const chaves = await perderAResposta(page, "/api/financeiro/contas-a-pagar");
  await form.getByTestId("salvar-conta").click();
  await expect(
    form.getByText("Sem conexão com o servidor.", { exact: false }),
  ).toBeVisible();
  expect(quantas()).toBe("1");
  // Fecha a gaveta (descartando) e abre de novo pelo aviso: o mesmo conteúdo, com o aviso de que pode ter entrado.
  await form.getByRole("button", { name: "Cancelar" }).click();
  await form.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(form).toBeHidden();
  await page.getByTestId("conferir-lancamento").click();
  await expect(form.getByTestId("aviso-pendente")).toBeVisible();
  await expect(form.getByTestId("campo-descricao")).toHaveValue(descricao);
  await expect(form.getByLabel("Valor da parcela 1")).toHaveValue("77,70");
  await page.unroute("**/api/financeiro/contas-a-pagar");
  const depois: string[] = [];
  page.on("request", (r) => {
    if (
      r.method() === "POST" &&
      new URL(r.url()).pathname === "/api/financeiro/contas-a-pagar"
    )
      depois.push((r.postDataJSON() as { chave: string }).chave);
  });
  await form.getByTestId("salvar-conta").click();
  await expect(page.getByTestId("janela-conta-a-pagar")).toContainText(
    descricao,
  );
  expect(depois).toEqual(chaves);
  expect(quantas()).toBe("1");
  // Respondido: o aviso some.
  await page
    .getByTestId("janela-conta-a-pagar")
    .getByRole("button", { name: "Fechar", exact: true })
    .last()
    .click();
  await expect(page.getByTestId("aviso-lancamento-pendente")).toHaveCount(0);
});

test("pagar com a resposta perdida, tocar em Voltar e pagar de novo: um pagamento só (B1)", async ({
  page,
}) => {
  const baixas = () =>
    consultar(
      `SELECT count(*) || ':' || coalesce(sum(principal_centavos), 0) FROM fin_conta_pagar_baixa WHERE conta_id = ${d.semana.id}`,
    );
  await entrar(page, loginDoCargo("financeiro"));
  await page.goto("/financeiro/contas-a-pagar");
  await linha(page, d.semana)
    .getByRole("button", { name: `Abrir a conta ${d.semana.descricao}` })
    .click();
  const gaveta = page.getByTestId("janela-conta-a-pagar");
  await gaveta.getByTestId("registrar-pagamento").click();
  const form = gaveta.getByTestId("form-pagar");
  await form.getByTestId("campo-valor-pago").fill("400,00");
  const origem = await form
    .getByTestId("campo-origem")
    .locator("option", { hasText: d.banco })
    .getAttribute("value");
  await form.getByTestId("campo-origem").selectOption(origem!);
  const chaves = await perderAResposta(
    page,
    "/api/financeiro/contas-a-pagar/pagar",
  );
  await gaveta.getByTestId("confirmar-pagamento").click();
  await expect(
    form.getByText("Sem conexão com o servidor.", { exact: false }),
  ).toBeVisible();
  expect(baixas()).toBe("1:40000");
  // Voltar: a aba Conta avisa do envio que pode ter entrado e não oferece um pagamento novo.
  await gaveta.getByRole("button", { name: "Voltar" }).click();
  await expect(gaveta.getByTestId("aviso-pagamento-pendente")).toBeVisible();
  await expect(gaveta.getByTestId("registrar-pagamento")).toHaveCount(0);
  await gaveta.getByTestId("conferir-pagamento").click();
  await expect(form.getByTestId("aviso-pendente")).toBeVisible();
  await expect(form.getByTestId("campo-valor-pago")).toHaveValue("400,00");
  await page.unroute("**/api/financeiro/contas-a-pagar/pagar");
  const depois: string[] = [];
  page.on("request", (r) => {
    if (
      r.method() === "POST" &&
      new URL(r.url()).pathname === "/api/financeiro/contas-a-pagar/pagar"
    )
      depois.push((r.postDataJSON() as { chave: string }).chave);
  });
  await gaveta.getByTestId("confirmar-pagamento").click();
  await expect(gaveta.getByTestId("aviso-pagamento-pendente")).toHaveCount(0);
  await expect(gaveta).toContainText("Paga em parte");
  expect(depois).toEqual(chaves);
  expect(baixas()).toBe("1:40000");
  // Fechar e abrir de novo: nada pendente (o servidor respondeu).
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).last().click();
  await linha(page, d.semana)
    .getByRole("button", { name: `Abrir a conta ${d.semana.descricao}` })
    .click();
  await expect(gaveta.getByTestId("registrar-pagamento")).toBeVisible();
  await expect(gaveta.getByTestId("aviso-pagamento-pendente")).toHaveCount(0);
});

test("mais uma parcela no dia 31: o último dia do mês seguinte (L1)", async ({
  page,
}) => {
  await entrar(page, loginDoCargo("financeiro"));
  await page.goto("/financeiro/contas-a-pagar");
  await page.getByTestId("lancar-conta").click();
  const form = page.getByTestId("janela-lancar-conta");
  await form.getByLabel("Vencimento da parcela 1").fill("2027-01-31");
  await form.getByTestId("mais-parcela").click();
  await expect(form.getByLabel("Vencimento da parcela 2")).toHaveValue(
    "2027-02-28",
  );
  // Só categorias de custo, despesa e investimento (L3): nenhuma de receita nem de sócios.
  const opcoes = await form
    .getByTestId("campo-categoria")
    .locator("option")
    .allTextContents();
  expect(
    opcoes.some((o) => /\((Receita|Sócios)\)/i.test(o)),
    opcoes.join(" | "),
  ).toBe(false);
});

/** Abre a conta e o formulário de pagamento, com a conta do banco escolhida. */
async function abrirPagamento(page: Page, c: Conta) {
  await page.goto("/financeiro/contas-a-pagar");
  await linha(page, c).getByRole("button", { name: `Abrir a conta ${c.descricao}` }).click();
  const gaveta = page.getByTestId("janela-conta-a-pagar");
  await gaveta.getByTestId("registrar-pagamento").click();
  const form = gaveta.getByTestId("form-pagar");
  await form.getByTestId("campo-origem").selectOption(String(d.bancoId));
  return { gaveta, form };
}
const baixasDa = (c: Conta) => consultar(`SELECT count(*) || ':' || coalesce(sum(principal_centavos), 0) FROM fin_conta_pagar_baixa WHERE conta_id = ${c.id}`);
const hojeNaLoja = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

test("a compra recebida vira conta a pagar: a gaveta mostra a origem e o vencimento que o gerente informou (E30 PR 6)", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await page.goto("/financeiro/contas-a-pagar");
  await linha(page, d.compra).getByRole("button", { name: `Abrir a conta ${d.compra.descricao}` }).click();
  const gaveta = page.getByTestId("janela-conta-a-pagar");
  await expect(gaveta.getByTestId("origem-da-conta")).toContainText(`Compra recebida (entrada de mercadoria nº ${d.compra.entradaId})`);
  await expect(gaveta).toContainText("A aprovar");
  await expect(gaveta).toContainText("R$ 77,00");
  await gaveta.getByRole("tab", { name: "Histórico" }).click();
  await expect(gaveta.getByTestId("historico")).toContainText("Nasceu da compra recebida");
});

test.describe("segunda rodada da revisão do PR 748", () => {
  test("L1: a conta mudou enquanto a pessoa olhava (zero pagamentos): manda abrir de novo, nunca diz que o envio entrou", async ({ page }) => {
    await entrar(page, loginDoCargo("financeiro"));
    const { gaveta, form } = await abrirPagamento(page, d.paraMudar);
    // Outra gaveta (a mesma pessoa, pela API) muda a conta: versão 2.
    const mudou = await page.request.post("/api/financeiro/contas-a-pagar/mudar", {
      data: { chave: `tela-mudar-${d.sufixo}`, id: d.paraMudar.id, versao: 1, motivo: "Valor certo", categoriaId: d.energia, descricao: d.paraMudar.descricao, competencia: hojeNaLoja().slice(0, 7), parcelas: [{ vencimento: hojeNaLoja(), valorCentavos: 9_000 }] },
    });
    expect(mudou.ok()).toBe(true);
    await gaveta.getByTestId("confirmar-pagamento").click();
    await expect(form.getByText("A conta mudou enquanto você olhava", { exact: false })).toBeVisible();
    await expect(form.getByText("Toque em Voltar: a conta já foi lida de novo.", { exact: false })).toBeVisible();
    await expect(form.getByText("já entrou", { exact: false })).toHaveCount(0);
    expect(baixasDa(d.paraMudar)).toBe("0:0");
    // A recusa clara com um envio só apaga a pendência (L2): ao voltar, nada pendente.
    await gaveta.getByRole("button", { name: "Voltar" }).click();
    await expect(gaveta.getByTestId("aviso-pagamento-pendente")).toHaveCount(0);
  });

  test("L2: a parcela que outra pessoa pagou: a recusa apaga a pendência (um envio só)", async ({ page }) => {
    await entrar(page, loginDoCargo("financeiro"));
    const { gaveta, form } = await abrirPagamento(page, d.pagaPorOutro);
    // Outra pessoa paga a parcela inteira antes.
    const pagou = await page.request.post("/api/financeiro/contas-a-pagar/pagar", {
      data: { chave: `tela-outro-${d.sufixo}`, id: d.pagaPorOutro.id, versao: 1, parcela: 1, contaFinanceiraId: d.bancoId, dia: hojeNaLoja(), valorCentavos: 5_000 },
    });
    expect(pagou.ok()).toBe(true);
    await gaveta.getByTestId("confirmar-pagamento").click();
    await expect(form.getByText("O pagamento passa do que falta pagar desta parcela.")).toBeVisible();
    expect(baixasDa(d.pagaPorOutro)).toBe("1:5000");
    await gaveta.getByRole("button", { name: "Voltar" }).click();
    await expect(gaveta.getByTestId("aviso-pagamento-pendente")).toHaveCount(0);
    expect(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith("erp-contas-a-pagar:")))).toEqual([]);
  });

  test("L2: o boleto repetido: a recusa apaga a pendência do lançamento (um envio só)", async ({ page }) => {
    // Um boleto inventado, sem valor nem vencimento (fator 0, valor 0), diferente a cada rodada.
    const livre = `${Date.now()}`.padStart(25, "7").slice(-25);
    const linhaDoBoleto = linhaDeBanco("341", 0, 0, livre);
    await entrar(page, loginDoCargo("financeiro"));
    const primeira = await page.request.post("/api/financeiro/contas-a-pagar", {
      data: { chave: `tela-boleto-${d.sufixo}`, categoriaId: d.energia, descricao: `Boleto primeiro ${d.sufixo}`, competencia: hojeNaLoja().slice(0, 7), parcelas: [{ vencimento: hojeNaLoja(), valorCentavos: 1_000, linhaDigitavel: linhaDoBoleto }] },
    });
    expect(primeira.status()).toBe(201);
    await page.goto("/financeiro/contas-a-pagar");
    await page.getByTestId("lancar-conta").click();
    const form = page.getByTestId("janela-lancar-conta");
    await form.getByTestId("campo-descricao").fill(`Boleto repetido ${d.sufixo}`);
    await form.getByTestId("campo-categoria").selectOption(String(d.energia));
    await form.getByLabel("Linha do boleto da parcela 1").fill(linhaDoBoleto);
    await form.getByLabel("Valor da parcela 1").fill("10,00");
    await form.getByTestId("salvar-conta").click();
    await expect(form.locator(".lp-gaveta-erro")).toContainText("boleto");
    await form.getByRole("button", { name: "Cancelar" }).click();
    await form.getByRole("button", { name: "Descartar", exact: true }).click();
    await expect(page.getByTestId("aviso-lancamento-pendente")).toHaveCount(0);
    expect(consultar(`SELECT count(*) FROM fin_conta_pagar_versao WHERE descricao = 'Boleto repetido ${d.sufixo}'`)).toBe("0");
  });

  test('L2: "Descartar este envio", com confirmação, tira o aviso do pagamento que pode ter entrado', async ({ page }) => {
    await entrar(page, loginDoCargo("financeiro"));
    const { gaveta, form } = await abrirPagamento(page, d.paraDescartar);
    await form.getByTestId("campo-valor-pago").fill("10,00");
    await perderAResposta(page, "/api/financeiro/contas-a-pagar/pagar");
    await gaveta.getByTestId("confirmar-pagamento").click();
    await expect(form.getByText("Sem conexão com o servidor.", { exact: false })).toBeVisible();
    await page.unroute("**/api/financeiro/contas-a-pagar/pagar");
    await gaveta.getByRole("button", { name: "Voltar" }).click();
    const aviso = gaveta.getByTestId("aviso-pagamento-pendente");
    await aviso.getByTestId("descartar-envio").click();
    await expect(aviso).toBeVisible();
    await aviso.getByTestId("confirmar-descartar-envio").click();
    await expect(aviso).toHaveCount(0);
    await expect(gaveta.getByTestId("registrar-pagamento")).toBeVisible();
    // O envio tinha entrado: descartar não desfaz nada (o pagamento está lá, uma vez só).
    expect(baixasDa(d.paraDescartar)).toBe("1:1000");
  });

  test('L3: o reenvio com a mesma chave vai direto ao servidor (sem "passa do que falta")', async ({ page }) => {
    await entrar(page, loginDoCargo("financeiro"));
    const { gaveta, form } = await abrirPagamento(page, d.direto);
    // A parcela inteira; a resposta se perde e a conta é lida de novo (falta zero).
    await form.getByTestId("campo-valor-pago").fill("80,00");
    const chaves = await perderAResposta(page, "/api/financeiro/contas-a-pagar/pagar");
    await gaveta.getByTestId("confirmar-pagamento").click();
    await expect(form.getByText("Sem conexão com o servidor.", { exact: false })).toBeVisible();
    await page.unroute("**/api/financeiro/contas-a-pagar/pagar");
    const depois: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && new URL(r.url()).pathname === "/api/financeiro/contas-a-pagar/pagar") depois.push((r.postDataJSON() as { chave: string }).chave);
    });
    // Toca de novo no mesmo formulário: vai ao servidor, que devolve o que já entrou.
    await gaveta.getByTestId("confirmar-pagamento").click();
    await expect(form).toHaveCount(0);
    await expect(gaveta).toContainText("Paga");
    expect(depois).toEqual(chaves);
    expect(baixasDa(d.direto)).toBe("1:8000");
  });

  test("L4: a resposta que chega depois de fechar a gaveta de lançar só relê a lista; não abre a gaveta da conta", async ({ page }) => {
    const descricao = `Resposta atrasada ${d.sufixo}`;
    await entrar(page, loginDoCargo("financeiro"));
    await page.goto("/financeiro/contas-a-pagar");
    await page.getByTestId("lancar-conta").click();
    const form = page.getByTestId("janela-lancar-conta");
    await form.getByTestId("campo-descricao").fill(descricao);
    await form.getByTestId("campo-categoria").selectOption(String(d.energia));
    await form.getByLabel("Valor da parcela 1").fill("12,00");
    let soltar: () => void = () => undefined;
    const solto = new Promise<void>((r) => (soltar = r));
    await page.route("**/api/financeiro/contas-a-pagar", async (r) => {
      if (r.request().method() !== "POST") return r.fallback();
      const resposta = await r.fetch();
      await solto;
      await r.fulfill({ response: resposta });
    });
    await form.getByTestId("salvar-conta").click();
    await form.getByRole("button", { name: "Cancelar" }).click();
    await form.getByRole("button", { name: "Descartar", exact: true }).click();
    await expect(form).toBeHidden();
    soltar();
    // A lista relê e mostra a conta; nenhuma gaveta abre sozinha.
    await expect(page.getByText(descricao).first()).toBeVisible();
    await expect(page.getByTestId("janela-conta-a-pagar")).toHaveCount(0);
    await page.unroute("**/api/financeiro/contas-a-pagar");
  });
});

test('carregando, erro com "Tentar de novo" e vazio', async ({ page }) => {
  let modo: "erro" | "vazio" = "erro";
  await page.route("**/api/financeiro/contas-a-pagar?*", async (rota) => {
    await new Promise((r) => setTimeout(r, 600));
    if (modo === "erro")
      return rota.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          mensagem: "Falha de teste ao ler as contas a pagar.",
        }),
      });
    return rota.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ contas: [], podeMudar: true, maisContas: false }),
    });
  });
  await entrar(page, loginDoCargo("financeiro"));
  await page.goto("/financeiro/contas-a-pagar");
  await expect(page.getByTestId("lista-carregando")).toBeVisible();
  await expect(page.getByTestId("lista-erro")).toContainText(
    "Falha de teste ao ler as contas a pagar.",
  );
  modo = "vazio";
  await page
    .getByTestId("lista-erro")
    .getByRole("button", { name: "Tentar de novo" })
    .click();
  await expect(
    page.getByText("Nenhuma conta a pagar em aberto.", { exact: false }),
  ).toBeVisible();
});

test("tamanhos (390, 1280, 1440) e temas (claro e escuro): sem estouro, cartões no celular", async ({
  page,
}) => {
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
      if (largura === 390)
        await expect(page.locator("#contas-a-pagar tbody")).toHaveCount(0);
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = '${login}'`);
});

test.describe("quem pode", () => {
  for (const cargo of ["gerente", "caixa", "supervisor"])
    test(`${cargo} é recusado na tela e na API`, async ({ page }) => {
      await entrar(page, loginDoCargo(cargo));
      await page.goto("/financeiro/contas-a-pagar");
      await expect(
        page.getByRole("heading", { name: "Seu cargo não permite esta tela" }),
      ).toBeVisible();
      for (const api of [
        "/api/financeiro/contas-a-pagar",
        `/api/financeiro/contas-a-pagar/conta?id=${d.atrasada.id}`,
      ])
        expect((await page.request.get(api)).status(), api).toBe(403);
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
    test(`${cargo} ${ve ? "vê" : "não vê"} o Estornar do pagamento que o financeiro registrou`, async ({
      page,
    }) => {
      await entrar(page, loginDoCargo(cargo), doisFatores);
      await page.goto("/financeiro/contas-a-pagar");
      await visao(page, "Pagas").click();
      await linha(page, d.paga)
        .getByRole("button", { name: `Abrir a conta ${d.paga.descricao}` })
        .click();
      const gaveta = page.getByTestId("janela-conta-a-pagar");
      await gaveta.getByRole("tab", { name: "Pagamentos" }).click();
      await expect(gaveta.getByTestId("pagamentos")).toContainText("R$ 40,00");
      await expect(
        gaveta.getByRole("button", { name: "Estornar" }),
      ).toHaveCount(ve ? 1 : 0);
    });
});

// D58 fechada pelo PR 6b: o aporte grava o pagamento pelo sócio na conta, e ela aparece em "Pagas" (não mais "aguardando o registro").
test("a conta paga pelo sócio (D58): a lista e a gaveta dizem \"Paga pelo sócio\", a conta está em Pagas e nunca \"Atrasada\"", async ({ page }) => {
  const descricao = `Paga pelo sócio ${d.sufixo}`;
  // A conta (vencida há 3 dias) e o aporte do sócio investidor que a pagou, pelo banco de teste (só dados fictícios).
  sql(`WITH c AS (
      INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por)
      SELECT u.id, 'manual', (SELECT x.id FROM usuario x WHERE x.login = 'financeiro') FROM unidade u ORDER BY u.id LIMIT 1 RETURNING id, unidade_id),
    v AS (
      INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por)
      SELECT c.id, 1, ${d.energia}, '${descricao}', date_trunc('month', now())::date, 5000, 1, 'tela-socio-${d.sufixo}-conta', (SELECT id FROM usuario WHERE login = 'financeiro') FROM c RETURNING id)
    INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) SELECT id, 1, (now() AT TIME ZONE 'America/Sao_Paulo')::date - 3, 5000 FROM v`);
  sql(`INSERT INTO fin_socio_movimento (unidade_id, socio_id, tipo, valor_centavos, dia, conta_pagar_id, descricao, chave, por)
    SELECT c.unidade_id, (SELECT id FROM usuario WHERE login = 'dono'), 'aporte', 5000, (now() AT TIME ZONE 'America/Sao_Paulo')::date, c.id,
      'Compra paga pelo sócio investidor', 'tela-socio-${d.sufixo}-aporte', (SELECT id FROM usuario WHERE login = 'gerente.geral')
    FROM fin_conta_pagar c JOIN fin_conta_pagar_versao v ON v.conta_id = c.id WHERE v.descricao = '${descricao}'`);
  const contaId = consultar(`SELECT conta_id FROM fin_conta_pagar_versao WHERE descricao = '${descricao}'`);
  await entrar(page, loginDoCargo("financeiro"));
  await page.goto("/financeiro/contas-a-pagar");
  // Fora das visões A pagar e Atrasadas.
  await expect(page.getByTestId(`conta-a-pagar-${contaId}`)).toHaveCount(0);
  await page.getByRole("tab", { name: /Atrasadas/ }).click();
  await expect(page.getByTestId(`conta-a-pagar-${contaId}`)).toHaveCount(0);
  await page.getByRole("tab", { name: /Pagas/ }).click();
  const linha = page.getByTestId(`conta-a-pagar-${contaId}`);
  await expect(linha.getByTestId(`paga-pelo-socio-${contaId}`)).toContainText("Paga pelo sócio");
  await expect(linha.getByTestId(`paga-pelo-socio-${contaId}`)).toContainText("(aporte do sócio)");
  await expect(linha).not.toContainText("Atrasada");
  await page.getByRole("button", { name: `Abrir a conta ${descricao}` }).click();
  const gaveta = page.getByTestId("janela-conta-a-pagar");
  await expect(gaveta.getByTestId("paga-pelo-socio")).toContainText("Paga pelo sócio");
  await expect(gaveta).not.toContainText("Atrasada");
  // O pagamento pelo sócio, na aba Pagamentos: sem "Estornar" (desfaz-se pelo estorno do aporte).
  await gaveta.getByRole("tab", { name: "Pagamentos" }).click();
  await expect(gaveta.getByTestId("pagamentos")).toContainText("pago com o dinheiro do sócio");
  await expect(gaveta.getByTestId("pagamentos")).toContainText("um sócio estorna o aporte em Movimento dos sócios");
  await expect(gaveta.getByRole("button", { name: "Estornar" })).toHaveCount(0);
});
