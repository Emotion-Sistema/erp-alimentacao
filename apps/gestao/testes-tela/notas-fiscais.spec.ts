import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, janelaEmGaveta, loginDoCargo, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";
import { BANCO } from "./playwright.config";

// Notas fiscais (E20 parte 1, decisão 0048), com o emissor de simulação: a lista padrão com gaveta, a rejeição local por
// falta do NCM, a correção na aba Fiscal do produto, o reenvio, o cancelamento dentro do prazo, a seção Nota fiscal das
// Configurações, a situação da nota na conta do caixa, quem pode, e os tamanhos (390, 1280, 1440) no claro e no escuro.
// Dados fictícios (códigos fiscais só no formato).

type Nota = { pedidoId: number; produtoId: number; nome: string; notaId: number; rotulo: string };
type Dados = { caixa: string; rejeitada: Nota; autorizada: Nota; descartavel: Nota; doCaixa: Nota; doFuncionario: Nota };
let d: Dados;

function dados(modo: "preparar" | "rodar" | "desligar"): string {
  return execFileSync("pnpm", ["exec", "tsx", "apps/gestao/testes-tela/notas-fiscais-dados.ts", modo], {
    cwd: join(import.meta.dirname, "..", "..", ".."),
    env: { ...process.env, DATABASE_URL: BANCO },
    encoding: "utf8",
  });
}
/** Uma volta do worker fiscal (nenhum worker fica de pé nos testes de tela). */
const worker = () => dados("rodar");
/**
 * Supervisor e caixa veem só as notas de hoje (decisão 0048, H2). Para o teste não depender da hora em que roda (perto da
 * meia-noite), as notas dos dados passam a ser "pedidas" 12 horas à frente do agora do banco: continuam "de hoje" mesmo
 * se a meia-noite passar no meio do teste (o recorte só olha o começo do dia). Só no banco de teste, por cima do gatilho.
 */
const notasParaHoje = () =>
  sql(
    `SET session_replication_role = replica; UPDATE fiscal_documento SET criado_em = clock_timestamp() + interval '12 hours' WHERE pedido_id IN (${[d.rejeitada, d.autorizada, d.descartavel, d.doCaixa, d.doFuncionario].map((n) => n.pedidoId).join(", ")})`,
  );

test.describe.configure({ mode: "serial" });

test.beforeAll(() => {
  // A loja aberta só enquanto os pedidos são lançados; o horário volta como estava.
  abrirLojaParaOTeste();
  let saida: string;
  try {
    saida = dados("preparar");
  } finally {
    voltarHorarioDaLoja();
  }
  d = JSON.parse(saida.trim().split("\n").at(-1)!) as Dados;
});
test.afterAll(() => {
  // Desliga a emissão e não deixa pedido nem caixa aberto para os outros arquivos.
  dados("desligar");
});

async function abrirNota(page: Page, n: Nota) {
  await page.goto("/notas-fiscais");
  await expect(page.getByRole("heading", { level: 1, name: "Notas fiscais" })).toBeAttached();
  await page.getByRole("button", { name: `Ver a nota de ${n.rotulo}` }).click();
  const janela = page.getByTestId("janela-nota");
  await expect(janela.getByTestId("detalhe-nota")).toBeVisible();
  return janela;
}

test("sócio: a nota rejeitada por falta do NCM, corrige na aba Fiscal do produto, reenvia e é autorizada", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await page.goto("/notas-fiscais");
  await expect(page.getByTestId(`nota-${d.rejeitada.notaId}`)).toContainText("Rejeitada");
  await expect(page.getByTestId(`nota-${d.rejeitada.notaId}`)).toContainText(`Falta o NCM, o CFOP, o CST/CSOSN e a origem de ${d.rejeitada.nome}.`);
  await expect(page.getByTestId(`nota-${d.autorizada.notaId}`)).toContainText("Autorizada");
  // Visões: a rejeitada em "Precisam de você"; a autorizada não.
  await page.getByRole("tab", { name: /^Precisam de você/ }).click();
  await expect(page.getByTestId(`nota-${d.rejeitada.notaId}`)).toBeVisible();
  await expect(page.getByTestId(`nota-${d.autorizada.notaId}`)).toHaveCount(0);
  await page.getByRole("tab", { name: /^Todas/ }).click();
  await semEstouroDeLargura(page);

  let janela = await abrirNota(page, d.rejeitada);
  await janelaEmGaveta(page, janela);
  await expect(janela.getByTestId("motivo-da-nota")).toContainText("Falta o NCM");
  await expect(janela).toContainText("Emissor de simulação");
  await expect(janela.getByTestId("historico-nota").locator("li")).toHaveCount(2);
  await expect(janela.getByTestId("reenviar-nota")).toBeVisible();
  await page.keyboard.press("Escape");

  // A aba Fiscal da gaveta do produto: o formato é conferido; grava junto com o Salvar.
  await page.goto("/cadastros/produtos");
  await page.getByLabel("Buscar produto").fill(d.rejeitada.nome);
  await page.getByRole("button", { name: `Editar ${d.rejeitada.nome}` }).first().click();
  const produto = page.getByTestId("janela-produto");
  await produto.getByRole("tab", { name: "Fiscal" }).click();
  const fiscal = produto.getByTestId("fiscal-na-gaveta");
  await expect(fiscal.getByTestId("fiscal-falta")).toContainText("Falta o NCM");
  await fiscal.getByTestId("fiscal-ncm").fill("123");
  await produto.getByRole("button", { name: "Salvar alteração" }).click();
  await expect(produto).toContainText("NCM: 8 números.");
  await fiscal.getByTestId("fiscal-ncm").fill("1234.56.78");
  await fiscal.getByTestId("fiscal-cfop").fill("1234");
  await fiscal.getByTestId("fiscal-cst").fill("12");
  await fiscal.getByTestId("fiscal-origem").fill("9");
  await expect(fiscal).toContainText("Cadastro fiscal completo.");
  await produto.getByRole("button", { name: "Salvar alteração" }).click();
  await expect(produto).toHaveCount(0);
  expect(consultar(`SELECT ncm FROM produto_fiscal WHERE produto_id = ${d.rejeitada.produtoId} ORDER BY id DESC LIMIT 1`)).toBe("12345678");

  janela = await abrirNota(page, d.rejeitada);
  await janela.getByTestId("reenviar-nota").click();
  await expect(janela.getByTestId("texto-da-situacao")).toContainText("vai ser enviada");
  await expect(page.getByRole("status")).toContainText("reenviada");
  worker();
  // A gaveta lê de novo sozinha enquanto a nota anda.
  await expect(janela.getByText("Nota autorizada.")).toBeVisible({ timeout: 15_000 });
  await expect(janela).toContainText("SIMULADA-");
  await expect(janela.getByTestId("cancelar-ate")).not.toContainText("a definir");
  expect(consultar(`SELECT count(*) FROM fiscal_documento WHERE pedido_id = ${d.rejeitada.pedidoId}`)).toBe("1");
});

test("sócio: cancela a nota autorizada dentro do prazo, com motivo; o histórico guarda quem pediu", async ({ page }) => {
  await entrar(page, loginDoCargo("gerente_geral"), true);
  const janela = await abrirNota(page, d.autorizada);
  await janela.getByTestId("cancelar-nota").click();
  await janela.getByTestId("confirmar-cancelamento").click();
  await expect(janela.getByTestId("motivo-cancelamento")).toBeVisible(); // sem motivo, o navegador não deixa enviar
  await janela.getByTestId("motivo-cancelamento").fill("Cliente desistiu (teste)");
  await janela.getByTestId("confirmar-cancelamento").click();
  await expect(janela.getByTestId("texto-da-situacao")).toContainText("cancelamento da nota foi pedido");
  worker();
  await expect(janela.getByText("Nota cancelada.")).toBeVisible({ timeout: 15_000 });
  await expect(janela.getByTestId("historico-nota")).toContainText("Cancelamento pedido: Cliente desistiu (teste)");
  await expect(janela.getByTestId("cancelar-nota")).toHaveCount(0);
  // A conta continua paga: "Emitir de novo" cria a próxima nota (sequência 2) com a conta de agora.
  await janela.getByTestId("emitir-de-novo").click();
  await expect(page.getByRole("status")).toContainText("Nota nova");
  const nova = page.getByTestId("janela-nota");
  await expect(nova.getByTestId("texto-da-situacao")).toContainText("vai ser enviada");
  worker();
  await expect(nova.getByText("Nota autorizada.")).toBeVisible({ timeout: 15_000 });
  expect(consultar(`SELECT count(*) FROM fiscal_documento WHERE pedido_id = ${d.autorizada.pedidoId}`)).toBe("2");
});

test("gerente descarta a nota rejeitada que não vai mais, com motivo; o histórico guarda o nome", async ({ page }) => {
  await entrar(page, "gerente");
  const janela = await abrirNota(page, d.descartavel);
  await janela.getByTestId("descartar-nota").click();
  await janela.getByTestId("motivo-descarte").fill("Venda de teste (tela)");
  await janela.getByTestId("confirmar-descarte").click();
  await expect(janela.getByTestId("texto-da-situacao")).toContainText("Nota descartada");
  await expect(janela.getByTestId("historico-nota")).toContainText("Descartada: Venda de teste (tela)");
  await expect(janela.getByTestId("emitir-de-novo")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: /^Encerradas/ }).click();
  await expect(page.getByTestId(`nota-${d.descartavel.notaId}`)).toContainText("Descartada");
});

test("o gerente (não sócio) não vê a conta do funcionário: só o número do pedido e outra forma; o sócio vê", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/notas-fiscais");
  await expect(page.getByTestId(`nota-${d.doFuncionario.notaId}`)).toContainText(`Pedido ${d.doFuncionario.pedidoId}`);
  await expect(page.getByTestId("notas-fiscais")).not.toContainText(d.doFuncionario.nome);
  await page.getByRole("button", { name: `Ver a nota de Pedido ${d.doFuncionario.pedidoId}` }).click();
  const janela = page.getByTestId("janela-nota");
  await expect(janela).toContainText("Pago com Outra forma");
  await expect(janela).not.toContainText("Conta do funcionário");
  await expect(janela).not.toContainText(d.doFuncionario.nome);
  await page.context().clearCookies();
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await page.goto("/notas-fiscais");
  await expect(page.getByTestId(`nota-${d.doFuncionario.notaId}`)).toContainText(d.doFuncionario.nome);
});

test("Configurações → Nota fiscal: ambiente travado em homologação, simulação avisada; muda o prazo e fica no histórico", async ({ page }) => {
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await page.goto("/configuracoes?secao=fiscal");
  await expect(page.getByTestId("fiscal-ambiente")).toContainText("Homologação");
  await expect(page.getByTestId("fiscal-emissor")).toContainText("Emissor de simulação");
  await expect(page.getByTestId("fiscal-ligada")).toBeChecked();
  const prazo = page.getByTestId("fiscal-prazo");
  await expect(prazo).toHaveValue("30");
  await prazo.fill("45");
  await page.getByTestId("fiscal-numeracao").selectOption("sistema");
  await expect(page.getByTestId("fiscal-serie")).toBeVisible();
  await page.getByTestId("barra-nao-salvas").getByRole("button", { name: "Salvar" }).click();
  // Numeração do sistema sem série: o servidor recusa, e o erro fica no bloco.
  await expect(page.locator("#bloco-fiscal-numeracao")).toContainText("informe a série");
  await page.getByTestId("fiscal-numeracao").selectOption("provedor");
  await page.getByTestId("barra-nao-salvas").getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByTestId("configuracoes-salvas")).toContainText("Nota fiscal");
  await expect(page.getByTestId("fiscal-quem")).toContainText("Mudado por último por");
  expect(consultar("SELECT prazo_cancelamento_minutos FROM fiscal_config ORDER BY id DESC LIMIT 1")).toBe("45");
  expect(consultar("SELECT ambiente FROM fiscal_config ORDER BY id DESC LIMIT 1")).toBe("homologacao");
  await semEstouroDeLargura(page);
});

test("o caixa vê a situação na conta paga e, em Notas fiscais, as notas de hoje sem valores: reenvia; não cancela, não descarta e não emite de novo a nota que a gerência descartou (H2 e H12)", async ({ page }) => {
  notasParaHoje();
  await page.setViewportSize({ width: 1280, height: 900 });
  await entrar(page, d.caixa);
  await page.goto(`/caixa/receber?pedido=${d.autorizada.pedidoId}`);
  const conta = page.getByTestId("janela-conta");
  // A primeira nota foi cancelada e a segunda (Emitir de novo) autorizada: o caixa vê a de agora.
  await expect(conta.getByTestId("nota-da-conta")).toContainText("Autorizada");
  // O item Notas fiscais no aplicativo Caixa (decisão 0048, H2 respondida em 18/12/2026).
  await page.goto("/notas-fiscais");
  await expect(page.getByRole("heading", { level: 1, name: "Notas fiscais" })).toBeAttached();
  await expect(page.getByTestId("notas-fiscais")).toContainText("As notas de hoje");
  await expect(page.getByTestId(`nota-${d.descartavel.notaId}`)).toContainText("Descartada");
  // Sem valores: nem a coluna Valor, nem R$ na lista; a compra na conta do funcionário só pelo número do pedido.
  await expect(page.getByRole("columnheader", { name: "Valor" })).toHaveCount(0);
  await expect(page.getByTestId("notas-fiscais")).not.toContainText("R$");
  await expect(page.getByTestId(`nota-${d.doFuncionario.notaId}`)).toContainText(`Pedido ${d.doFuncionario.pedidoId}`);
  await expect(page.getByTestId("notas-fiscais")).not.toContainText(d.doFuncionario.nome);
  await semEstouroDeLargura(page);
  // A descartada pela gerência (com a conta paga): só a gerência emite de novo (H12). Sem o botão; pela API, 403 com o motivo.
  let janela = await abrirNota(page, d.descartavel);
  await expect(janela).not.toContainText("R$");
  await expect(janela).not.toContainText("A venda (como estava no Pago)");
  await expect(janela).not.toContainText("Conversas com o emissor");
  await expect(janela.getByTestId("emitir-de-novo")).toHaveCount(0);
  await expect(janela.getByTestId("descartar-nota")).toHaveCount(0);
  await expect(janela.getByTestId("cancelar-nota")).toHaveCount(0);
  const deNovo = await page.request.post("/api/fiscal/nota/emitir-de-novo", { data: { id: d.descartavel.notaId } });
  expect(deNovo.status()).toBe(403);
  expect(((await deNovo.json()) as { mensagem: string }).mensagem).toBe("Esta nota foi descartada pela gerência; só a gerência emite de novo.");
  expect(consultar(`SELECT count(*) FROM fiscal_documento WHERE pedido_id = ${d.descartavel.pedidoId}`)).toBe("1");
  await page.keyboard.press("Escape");
  // A rejeitada (sem NCM): o caixa reenvia.
  janela = await abrirNota(page, d.doCaixa);
  await expect(janela.getByTestId("motivo-da-nota")).toContainText("Falta o NCM");
  await expect(janela.getByTestId("descartar-nota")).toHaveCount(0);
  await janela.getByTestId("reenviar-nota").click();
  await expect(page.getByRole("status")).toContainText("reenviada");
  await expect(janela.getByTestId("texto-da-situacao")).toContainText("vai ser enviada");
  expect(consultar(`SELECT count(*) FROM auditoria WHERE acao = 'fiscal.emitir' AND resultado = 'permitido' AND usuario_id = (SELECT id FROM usuario WHERE login = '${d.caixa}')`)).toBe("1");
  // Pela API: cancelar e descartar, 403; a configuração fiscal, 403.
  expect((await page.request.post("/api/fiscal/nota/cancelar", { data: { id: d.autorizada.notaId, motivo: "Teste do caixa" } })).status()).toBe(403);
  expect((await page.request.post("/api/fiscal/nota/descartar", { data: { id: d.doCaixa.notaId, motivo: "Teste do caixa" } })).status()).toBe(403);
  expect((await page.request.get("/api/fiscal/config")).status()).toBe(403);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await semEstouroDeLargura(page);
});

test.describe("quem pode", () => {
  test("o supervisor vê as notas de hoje sem valores pelo menu e reenvia; cancelar é recusado (H2)", async ({ page }) => {
    notasParaHoje();
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, loginDoCargo("supervisor"));
    await page.goto("/notas-fiscais");
    await expect(page.getByRole("heading", { level: 1, name: "Notas fiscais" })).toBeAttached();
    await expect(page.getByTestId("notas-fiscais")).not.toContainText("R$");
    const janela = await abrirNota(page, d.rejeitada);
    await expect(janela.getByText("Nota autorizada.")).toBeVisible();
    await expect(janela.getByTestId("cancelar-nota")).toHaveCount(0);
    await expect(janela).not.toContainText("R$");
    expect((await page.request.post("/api/fiscal/nota/cancelar", { data: { id: d.rejeitada.notaId, motivo: "Teste do supervisor" } })).status()).toBe(403);
    // Reenviar: a permissão passa (a nota autorizada não se reenvia: 409, não 403).
    expect((await page.request.post("/api/fiscal/nota/reenviar", { data: { id: d.rejeitada.notaId } })).status()).toBe(409);
    await semEstouroDeLargura(page);
  });

  test("atendente é recusado na tela e na API", async ({ page }) => {
    await entrar(page, loginDoCargo("atendente"));
    await page.goto("/notas-fiscais");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    expect((await page.request.get("/api/fiscal/notas")).status()).toBe(403);
    expect((await page.request.post("/api/fiscal/nota/reenviar", { data: { id: d.rejeitada.notaId } })).status()).toBe(403);
  });

  test("o contador vê as notas pelo aplicativo Financeiro, sem reenviar nem cancelar", async ({ page }) => {
    await entrar(page, loginDoCargo("contador"));
    const janela = await abrirNota(page, d.rejeitada);
    await expect(janela.getByText("Nota autorizada.")).toBeVisible();
    await expect(janela.getByTestId("reenviar-nota")).toHaveCount(0);
    await expect(janela.getByTestId("cancelar-nota")).toHaveCount(0);
    expect((await page.request.post("/api/fiscal/config", { data: {} })).status()).toBe(403);
  });

  test("o gerente (não sócio) não vê a seção Nota fiscal das Configurações; vê a aba Fiscal do produto só para ler", async ({ page }) => {
    await entrar(page, "gerente");
    await page.goto("/configuracoes?secao=fiscal");
    await expect(page.getByTestId("secao-fiscal")).toHaveCount(0);
    await page.goto("/cadastros/produtos");
    await page.getByLabel("Buscar produto").fill(d.rejeitada.nome);
    await page.getByRole("button", { name: `Editar ${d.rejeitada.nome}` }).first().click();
    const produto = page.getByTestId("janela-produto");
    await produto.getByRole("tab", { name: "Fiscal" }).click();
    await expect(produto.getByTestId("fiscal-ncm")).toBeDisabled();
    await expect(produto.getByTestId("fiscal-ncm")).toHaveValue("12345678");
  });
});

test("tamanhos (390, 1280, 1440) e temas (claro e escuro): sem estouro; cartões no celular; a gaveta cabe", async ({ page }) => {
  const login = "gerente";
  await entrar(page, login);
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = '${login}'`);
    for (const largura of [390, 1280, 1440]) {
      await page.setViewportSize({ width: largura, height: 900 });
      await page.goto("/notas-fiscais");
      await expect(page.locator("html")).toHaveAttribute("data-tema", tema);
      await expect(page.locator("#notas-fiscais")).toBeVisible();
      await semEstouroDeLargura(page);
      if (largura === 390) await expect(page.locator("#notas-fiscais tbody")).toHaveCount(0);
      // O pedido tem duas notas (a cancelada e a de "Emitir de novo"): abre a primeira da lista.
      await page.getByRole("button", { name: `Ver a nota de ${d.autorizada.rotulo}` }).first().click();
      await expect(page.getByTestId("detalhe-nota")).toBeVisible();
      await semEstouroDeLargura(page);
      await page.keyboard.press("Escape");
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = '${login}'`);
});
