import { expect, test, type Locator, type Page } from "@playwright/test";
import { consultar, entrar, janelaEmGaveta, loginDoCargo, nomesDoMenu, semEstouroDeLargura } from "./ajudas";
import { lerDados } from "./rodar-dados";

// Movimento dos sócios (E30 PR 9b, decisão 0079, H19 com as respostas R6 e R9): a lista padrão com gaveta; o sócio lança aporte,
// retirada e pró-labore pelo formulário (cada um entra nos totais por sócio e por tipo); o aporte que paga uma conta a pagar (o
// valor vem da conta e não muda; a conta fica paga pelo sócio, com os links nas duas gavetas); estornar com motivo, uma vez só,
// e o estornado sai dos totais; o duplo toque; a resposta perdida (a pendência, Conferir, Descartar com confirmação, o 409
// ja_gravado); a resposta atrasada que não fecha nem troca outro formulário; e quem não pode (administrador, financeiro e
// gerente: nem o item do menu, nem a tela, nem a API). Só dados fictícios (socios-dados.ts e a própria tela).

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

type Conta = { id: number; descricao: string; valorCentavos: number };
type Dados = {
  sufixo: string;
  hoje: string;
  banco: string;
  bancoId: number;
  cofre: string;
  cartao: string;
  paraPagar: Conta;
  paraOFinanceiro: Conta;
  dono: { id: number; nome: string };
  gerenteGeral: { id: number; nome: string };
};
let d: Dados;
test.beforeAll(() => {
  d = lerDados<Dados>("socios-dados.ts");
});

const COLUNA = { aporte: 0, retirada: 1, pro_labore: 2 } as const;
type Tipo = keyof typeof COLUNA;
const NOME: Record<Tipo, string> = { aporte: "Aporte", retirada: "Retirada", pro_labore: "Pró-labore" };
const centavos = (t: string) => Number(t.replace(/\D/g, "") || "0");
/** O total do sócio no tipo, como a tabela mostra (0 sem linha). */
async function totalDoSocio(page: Page, socioId: number, tipo: Tipo): Promise<number> {
  const linha = page.getByTestId(`totais-do-socio-${socioId}`);
  if ((await linha.count()) === 0) return 0;
  return centavos(await linha.locator("td").nth(COLUNA[tipo]).innerText());
}
async function totalDoTipo(page: Page, tipo: Tipo): Promise<number> {
  const linha = page.getByTestId("totais-por-tipo");
  if ((await linha.count()) === 0) return 0;
  return centavos(await linha.locator("td").nth(COLUNA[tipo]).innerText());
}
async function abrirTela(page: Page) {
  await page.goto("/financeiro/socios");
  await expect(page.getByRole("heading", { level: 1, name: "Movimento dos sócios" })).toBeAttached();
  await expect(page.getByTestId("totais-dos-socios")).toBeVisible();
}
const quantos = (descricao: string) => consultar(`SELECT count(*) FROM fin_socio_movimento WHERE descricao = '${descricao}'`);
/** Preenche o formulário (já aberto) com uma conta do financeiro. */
async function preencher(form: Locator, o: { tipo: Tipo; socio: string; valor: string; descricao: string }) {
  await form.getByTestId("campo-tipo").selectOption(o.tipo);
  await form.getByTestId("campo-socio").selectOption({ label: o.socio });
  await form.getByTestId("campo-conta").selectOption({ label: `${d.banco} (Conta no banco)` });
  await form.getByTestId("campo-valor").fill(o.valor);
  await form.getByTestId("campo-descricao").fill(o.descricao);
}
/** O envio chega ao servidor e grava, mas a resposta se perde (como a rede caindo na volta). */
async function perderAResposta(page: Page, caminho: string) {
  await page.route(`**${caminho}`, async (r) => {
    if (r.request().method() !== "POST" || new URL(r.request().url()).pathname !== caminho) return r.fallback();
    expect((await r.fetch()).ok()).toBe(true);
    await r.abort("internetdisconnected");
  });
}

test("o sócio lança um aporte, uma retirada e um pró-labore; cada um entra nos totais por sócio e por tipo", async ({ page }) => {
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await abrirTela(page);
  const casos: [Tipo, { id: number; nome: string }, string, number][] = [
    ["aporte", d.dono, "5.000,00", 500_000],
    ["retirada", d.gerenteGeral, "1.200,50", 120_050],
    ["pro_labore", d.gerenteGeral, "3.000,00", 300_000],
  ];
  for (const [tipo, socio, valor, emCentavos] of casos) {
    const antesDoSocio = await totalDoSocio(page, socio.id, tipo);
    const antesDoTipo = await totalDoTipo(page, tipo);
    const descricao = `${NOME[tipo]} fictício ${d.sufixo}`;
    await page.getByTestId("lancar-movimento").click();
    const form = page.getByTestId("janela-lancar-movimento");
    await janelaEmGaveta(page, form);
    await preencher(form, { tipo, socio: socio.nome, valor, descricao });
    await form.getByTestId("salvar-movimento").click();
    const gaveta = page.getByTestId("janela-movimento");
    await expect(gaveta.getByTestId("dados-do-movimento")).toContainText(NOME[tipo]);
    await expect(gaveta.getByTestId("dados-do-movimento")).toContainText(socio.nome);
    await expect(gaveta.getByTestId("dados-do-movimento")).toContainText(`R$ ${valor}`);
    await expect(gaveta.getByTestId("dados-do-movimento")).toContainText(d.hoje.split("-").reverse().join("/"));
    await expect(gaveta.getByTestId("por-onde")).toContainText(d.banco);
    await expect(gaveta).toContainText("Em vigor");
    await gaveta.getByRole("button", { name: "Fechar" }).first().click();
    await expect.poll(() => totalDoSocio(page, socio.id, tipo)).toBe(antesDoSocio + emCentavos);
    await expect.poll(() => totalDoTipo(page, tipo)).toBe(antesDoTipo + emCentavos);
    expect(quantos(descricao)).toBe("1");
  }
  // As visões: Retiradas mostra a retirada e não o aporte.
  await page.getByRole("tab", { name: /^Retiradas/ }).click();
  await expect(page.getByRole("row").filter({ hasText: `Retirada fictício ${d.sufixo}` })).toHaveCount(1);
  await expect(page.getByRole("row").filter({ hasText: `Aporte fictício ${d.sufixo}` })).toHaveCount(0);
  await page.getByRole("tab", { name: /^Todos/ }).click();
});

test("o aporte que paga uma conta a pagar: o valor vem da conta e não muda; a conta fica paga pelo sócio, com os links", async ({ page }) => {
  await entrar(page, loginDoCargo("dono"), true);
  await abrirTela(page);
  await page.getByTestId("lancar-movimento").click();
  const form = page.getByTestId("janela-lancar-movimento");
  await form.getByTestId("campo-tipo").selectOption("aporte");
  await form.getByTestId("campo-socio").selectOption({ label: d.dono.nome });
  await form.getByTestId("caminho-pagar").check();
  // Um caminho só: sem a conta do financeiro.
  await expect(form.getByTestId("campo-conta")).toHaveCount(0);
  await form.getByTestId("campo-conta-a-pagar").selectOption(String(d.paraPagar.id));
  await expect(form.getByTestId("campo-valor")).toHaveValue("187,50");
  await expect(form.getByTestId("campo-valor")).toHaveAttribute("readonly", "");
  await expect(form.getByTestId("campo-descricao")).toHaveValue(new RegExp(`^Pagou a conta nº ${d.paraPagar.id}`));
  // A retirada não paga conta: o caminho some e volta a conta do financeiro.
  await form.getByTestId("campo-tipo").selectOption("retirada");
  await expect(form.getByTestId("caminho-pagar")).toHaveCount(0);
  await expect(form.getByTestId("campo-conta")).toBeVisible();
  await form.getByTestId("campo-tipo").selectOption("aporte");
  await form.getByTestId("caminho-pagar").check();
  await form.getByTestId("campo-conta-a-pagar").selectOption(String(d.paraPagar.id));
  await form.getByTestId("salvar-movimento").click();
  const gaveta = page.getByTestId("janela-movimento");
  await expect(gaveta.getByTestId("por-onde")).toContainText(`Abrir a conta a pagar nº ${d.paraPagar.id}`);
  await expect(gaveta).toContainText("R$ 187,50");
  expect(consultar(`SELECT count(*) FROM fin_socio_movimento WHERE conta_pagar_id = ${d.paraPagar.id} AND conta_financeira_id IS NULL`)).toBe("1");
  // O link leva à gaveta da conta, que diz "Paga pelo sócio" e tem o link de volta (o sócio vê o movimento).
  await gaveta.getByTestId("link-da-conta-a-pagar").click();
  await page.waitForURL(`**/financeiro/contas-a-pagar?conta=${d.paraPagar.id}`);
  const conta = page.getByTestId("janela-conta-a-pagar");
  await expect(conta.getByTestId("paga-pelo-socio")).toContainText(`Paga pelo sócio ${d.dono.nome}`);
  await conta.getByTestId("link-do-movimento-do-socio").click();
  await page.waitForURL("**/financeiro/socios?conta=*");
  await expect(page.getByTestId("janela-movimento").getByTestId("por-onde")).toContainText(`nº ${d.paraPagar.id}`);
  // A conta já paga pelo sócio não aparece de novo para pagar.
  await page.getByTestId("janela-movimento").getByRole("button", { name: "Fechar" }).first().click();
  await page.getByTestId("lancar-movimento").click();
  await form.getByTestId("campo-tipo").selectOption("aporte");
  await form.getByTestId("caminho-pagar").check();
  await expect(form.getByTestId("campo-conta-a-pagar").locator(`option[value="${d.paraPagar.id}"]`)).toHaveCount(0);
  await expect(form.getByTestId("campo-conta-a-pagar").locator(`option[value="${d.paraOFinanceiro.id}"]`)).toHaveCount(1);
});

test("o aporte entra só no banco ou no cofre: o cartão de crédito da empresa não aparece no aporte, só na retirada e no pró-labore", async ({ page }) => {
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await abrirTela(page);
  await page.getByTestId("lancar-movimento").click();
  const form = page.getByTestId("janela-lancar-movimento");
  const opcoes = () => form.getByTestId("campo-conta").locator("option").allTextContents();
  // Na retirada, o cartão aparece (o dinheiro pode sair dele); escolhido e depois trocado para aporte, sai da escolha.
  await form.getByTestId("campo-tipo").selectOption("retirada");
  await expect.poll(opcoes).toContain(`${d.cartao} (Cartão de crédito da empresa)`);
  await form.getByTestId("campo-conta").selectOption({ label: `${d.cartao} (Cartão de crédito da empresa)` });
  await form.getByTestId("campo-tipo").selectOption("aporte");
  await expect(form.getByTestId("campo-conta")).toHaveValue("");
  const doAporte = await opcoes();
  expect(doAporte).toContain(`${d.banco} (Conta no banco)`);
  expect(doAporte).toContain(`${d.cofre} (Cofre da loja)`);
  expect(doAporte.some((t) => t.includes("Cartão de crédito"))).toBe(false);
  // A ajuda do campo no aporte fala em banco ou cofre (L4).
  expect(await form.textContent()).toContain("A conta do banco ou o cofre da loja");
  // O pró-labore volta a mostrar o cartão.
  await form.getByTestId("campo-tipo").selectOption("pro_labore");
  await expect.poll(opcoes).toContain(`${d.cartao} (Cartão de crédito da empresa)`);
  // O aporte no cofre entra.
  const descricao = `Aporte no cofre ${d.sufixo}`;
  await form.getByTestId("campo-tipo").selectOption("aporte");
  await form.getByTestId("campo-socio").selectOption({ label: d.dono.nome });
  await form.getByTestId("campo-conta").selectOption({ label: `${d.cofre} (Cofre da loja)` });
  await form.getByTestId("campo-valor").fill("15,00");
  await form.getByTestId("campo-descricao").fill(descricao);
  await form.getByTestId("salvar-movimento").click();
  await expect(page.getByTestId("janela-movimento").getByTestId("por-onde")).toContainText(d.cofre);
  expect(quantos(descricao)).toBe("1");
});

test("estornar pede o motivo e vale uma vez só; o estornado sai dos totais e a conta paga pelo sócio volta a ficar em aberto", async ({ page }) => {
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await abrirTela(page);
  // A retirada do primeiro teste.
  const descricao = `Retirada fictício ${d.sufixo}`;
  const antes = await totalDoSocio(page, d.gerenteGeral.id, "retirada");
  await page.getByRole("row").filter({ hasText: descricao }).getByRole("button", { name: /^Abrir o movimento/ }).click();
  const gaveta = page.getByTestId("janela-movimento");
  await gaveta.getByTestId("estornar-movimento").click();
  await page.getByTestId("confirmar-estorno").click();
  await expect(gaveta).toContainText("Escreva o motivo do estorno.");
  await gaveta.getByTestId("campo-motivo").fill("Lançada com o valor errado");
  // O duplo toque: um estorno só.
  await page.getByTestId("confirmar-estorno").dblclick();
  await expect(gaveta.getByTestId("aviso-do-movimento")).toContainText("Movimento estornado");
  await expect(gaveta.getByTestId("estorno-do-movimento")).toContainText("Lançada com o valor errado");
  await expect(gaveta).toContainText("Estornado");
  await expect(gaveta.getByTestId("estornar-movimento")).toHaveCount(0);
  const id = consultar(`SELECT id FROM fin_socio_movimento WHERE descricao = '${descricao}'`);
  expect(consultar(`SELECT count(*) FROM fin_socio_movimento_estorno WHERE movimento_id = ${id}`)).toBe("1");
  await gaveta.getByRole("button", { name: "Fechar" }).first().click();
  await expect.poll(() => totalDoSocio(page, d.gerenteGeral.id, "retirada")).toBe(antes - 120_050);
  await page.getByRole("tab", { name: /^Estornados/ }).click();
  await expect(page.getByRole("row").filter({ hasText: descricao })).toHaveCount(1);
  await page.getByRole("tab", { name: /^Retiradas/ }).click();
  await expect(page.getByRole("row").filter({ hasText: descricao })).toHaveCount(0);
  await page.getByRole("tab", { name: /^Todos/ }).click();

  // Uma vez só: a gaveta aberta antes de outro estornar (outra aba) mostra que nada mudou, e o estorno continua um só.
  const pagador = consultar(`SELECT id FROM fin_socio_movimento WHERE conta_pagar_id = ${d.paraPagar.id}`);
  await page.getByTestId(`movimento-${pagador}`).getByRole("button", { name: /^Abrir o movimento/ }).click();
  await gaveta.getByTestId("estornar-movimento").click();
  const outra = await page.request.post("/api/financeiro/socios/estornar", { data: { id: Number(pagador), motivo: "A compra foi paga pela empresa" } });
  expect(outra.status()).toBe(200);
  await gaveta.getByTestId("campo-motivo").fill("Estorno de novo, por engano");
  await page.getByTestId("confirmar-estorno").click();
  await expect(gaveta.getByTestId("aviso-do-movimento")).toContainText("já tinha sido estornado");
  await expect(gaveta.getByTestId("estorno-do-movimento")).toContainText("A compra foi paga pela empresa");
  expect(consultar(`SELECT count(*) FROM fin_socio_movimento_estorno WHERE movimento_id = ${pagador}`)).toBe("1");
  // A conta paga pelo sócio volta a ficar em aberto (sem o "Paga pelo sócio").
  await page.goto(`/financeiro/contas-a-pagar?conta=${d.paraPagar.id}`);
  const conta = page.getByTestId("janela-conta-a-pagar");
  await expect(conta.getByTestId("numero-da-conta")).toContainText(`Nº ${d.paraPagar.id}`);
  await expect(conta.getByTestId("paga-pelo-socio")).toHaveCount(0);
});

test("o duplo toque em Lançar movimento grava um só", async ({ page }) => {
  const descricao = `Aporte do duplo toque ${d.sufixo}`;
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await abrirTela(page);
  await page.getByTestId("lancar-movimento").click();
  const form = page.getByTestId("janela-lancar-movimento");
  await preencher(form, { tipo: "aporte", socio: d.dono.nome, valor: "10,00", descricao });
  await form.getByTestId("salvar-movimento").dblclick();
  await expect(page.getByTestId("janela-movimento")).toContainText(descricao);
  expect(quantos(descricao)).toBe("1");
});

test("o envio saindo trava todos os campos (roteiro do revisor, L1): aporte lento, trocar o tipo não dá, resposta perdida", async ({ page }) => {
  const descricao = `Aporte lento ${d.sufixo}`;
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await abrirTela(page);
  let soltar: () => void = () => {};
  const solto = new Promise<void>((r) => (soltar = r));
  await page.route("**/api/financeiro/socios", async (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    expect((await r.fetch()).ok()).toBe(true);
    await solto;
    await r.abort("internetdisconnected");
  });
  await page.getByTestId("lancar-movimento").click();
  const form = page.getByTestId("janela-lancar-movimento");
  await preencher(form, { tipo: "aporte", socio: d.dono.nome, valor: "64,00", descricao });
  await form.getByTestId("salvar-movimento").click();
  await expect.poll(() => quantos(descricao)).toBe("1");
  // Enquanto o envio sai, nada muda: tipo, sócio, caminho, conta, valor, dia e descrição travados.
  for (const campo of ["campo-tipo", "campo-socio", "caminho-conta", "caminho-pagar", "campo-conta", "campo-valor", "campo-dia", "campo-descricao"])
    await expect(form.getByTestId(campo), campo).toBeDisabled();
  await expect(form.getByTestId("salvar-movimento")).toBeDisabled();
  soltar();
  // A resposta se perdeu: os campos destravam, o tipo continua o do envio e a pendência aparece no formulário.
  await expect(form.getByTestId("erro-do-movimento")).toContainText("Sem conexão com o servidor.");
  await expect(form.getByTestId("campo-tipo")).toBeEnabled();
  await expect(form.getByTestId("campo-tipo")).toHaveValue("aporte");
  await expect(form.getByTestId("aviso-pendente")).toBeVisible();
  await page.unroute("**/api/financeiro/socios");
  await form.getByTestId("salvar-movimento").click();
  await expect(page.getByTestId("janela-movimento")).toContainText(descricao);
  expect(quantos(descricao)).toBe("1");
});

test("o estorno com a resposta perdida: a releitura mostra o movimento estornado e a gaveta sai do modo de estornar, sem erro (L2)", async ({ page }) => {
  const descricao = `Aporte do duplo toque ${d.sufixo}`;
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await abrirTela(page);
  await page.getByRole("row").filter({ hasText: descricao }).getByRole("button", { name: /^Abrir o movimento/ }).click();
  const gaveta = page.getByTestId("janela-movimento");
  await gaveta.getByTestId("estornar-movimento").click();
  await gaveta.getByTestId("campo-motivo").fill("Lançado só para o teste");
  await perderAResposta(page, "/api/financeiro/socios/estornar");
  await page.getByTestId("confirmar-estorno").click();
  await expect(gaveta.getByTestId("estorno-do-movimento")).toContainText("Lançado só para o teste");
  await expect(gaveta.getByTestId("form-estornar-movimento")).toHaveCount(0);
  await expect(page.getByTestId("confirmar-estorno")).toHaveCount(0);
  await expect(gaveta.getByText("Sem conexão com o servidor.", { exact: false })).toHaveCount(0);
  await expect(gaveta).toContainText("Estornado");
  const id = consultar(`SELECT id FROM fin_socio_movimento WHERE descricao = '${descricao}'`);
  expect(consultar(`SELECT count(*) FROM fin_socio_movimento_estorno WHERE movimento_id = ${id}`)).toBe("1");
  await page.unroute("**/api/financeiro/socios/estornar");
});

test("com mais de 500 contas em aberto, o formulário avisa que mostra as 500 que vencem primeiro (L3)", async ({ page }) => {
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await abrirTela(page);
  await page.getByTestId("lancar-movimento").click();
  let form = page.getByTestId("janela-lancar-movimento");
  await form.getByTestId("campo-tipo").selectOption("aporte");
  await form.getByTestId("caminho-pagar").check();
  await expect(form.getByTestId("campo-conta-a-pagar").locator("option").nth(1)).toBeAttached();
  await expect(form.getByTestId("aviso-mais-contas")).toHaveCount(0);
  await form.getByRole("button", { name: "Cancelar" }).click();
  await form.getByRole("button", { name: "Descartar", exact: true }).click();
  // O servidor diz que cortou a lista (maisContas): a tela avisa.
  await page.route("**/api/financeiro/contas-a-pagar?*", async (r) => {
    const resposta = await r.fetch();
    await r.fulfill({ response: resposta, json: { ...(await resposta.json()), maisContas: true } });
  });
  await page.getByTestId("lancar-movimento").click();
  form = page.getByTestId("janela-lancar-movimento");
  await form.getByTestId("campo-tipo").selectOption("aporte");
  await form.getByTestId("caminho-pagar").check();
  await expect(form.getByTestId("aviso-mais-contas")).toHaveText("Mostrando as 500 contas que vencem primeiro.");
  await page.unroute("**/api/financeiro/contas-a-pagar?*");
});

test("a resposta perdida: a lista avisa por tipo, Conferir abre o mesmo conteúdo e grava um só; trocar o tipo troca a pendência", async ({ page }) => {
  const descricao = `Aporte perdido ${d.sufixo}`;
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await abrirTela(page);
  await page.getByTestId("lancar-movimento").click();
  let form = page.getByTestId("janela-lancar-movimento");
  await preencher(form, { tipo: "aporte", socio: d.dono.nome, valor: "77,70", descricao });
  await perderAResposta(page, "/api/financeiro/socios");
  await form.getByTestId("salvar-movimento").click();
  await expect(form.getByTestId("erro-do-movimento")).toContainText("Sem conexão com o servidor.");
  expect(quantos(descricao)).toBe("1");
  await page.unroute("**/api/financeiro/socios");
  await form.getByRole("button", { name: "Cancelar" }).click();
  await form.getByRole("button", { name: "Descartar", exact: true }).click();
  // A lista avisa o envio do aporte (e só dele).
  await expect(page.getByTestId("aviso-pendente-aporte")).toBeVisible();
  await expect(page.getByTestId("aviso-pendente-retirada")).toHaveCount(0);
  // Recarregar não perde a pendência (fica na aba).
  await page.reload();
  await page.getByTestId("conferir-pendente-aporte").click();
  form = page.getByTestId("janela-lancar-movimento");
  await expect(form.getByTestId("aviso-pendente")).toBeVisible();
  await expect(form.getByTestId("campo-valor")).toHaveValue("77,70");
  await expect(form.getByTestId("campo-descricao")).toHaveValue(descricao);
  // Outro tipo: sem pendência (o que foi digitado fica); de volta ao aporte, a pendência dele.
  await form.getByTestId("campo-tipo").selectOption("pro_labore");
  await expect(form.getByTestId("aviso-pendente")).toHaveCount(0);
  await expect(form.getByTestId("campo-valor")).toHaveValue("77,70");
  await form.getByTestId("campo-tipo").selectOption("aporte");
  await expect(form.getByTestId("aviso-pendente")).toBeVisible();
  // Conferir: o mesmo envio de novo devolve o que entrou (nenhum outro).
  await form.getByTestId("salvar-movimento").click();
  await expect(page.getByTestId("janela-movimento")).toContainText(descricao);
  expect(quantos(descricao)).toBe("1");
  await page.getByTestId("janela-movimento").getByRole("button", { name: "Fechar" }).first().click();
  await expect(page.getByTestId("aviso-pendente-aporte")).toHaveCount(0);
});

test("a resposta perdida e outros dados no reenvio: o 409 ja_gravado diz que o anterior entrou; Descartar pede confirmação", async ({ page }) => {
  const descricao = `Retirada perdida ${d.sufixo}`;
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await abrirTela(page);
  await page.getByTestId("lancar-movimento").click();
  let form = page.getByTestId("janela-lancar-movimento");
  await preencher(form, { tipo: "retirada", socio: d.gerenteGeral.nome, valor: "50,00", descricao });
  await perderAResposta(page, "/api/financeiro/socios");
  await form.getByTestId("salvar-movimento").click();
  await expect(form.getByTestId("erro-do-movimento")).toContainText("Sem conexão com o servidor.");
  await page.unroute("**/api/financeiro/socios");
  // Mudou o valor e tocou de novo (a mesma chave): o servidor recusa com 409 ja_gravado; nada de segundo lançamento.
  await form.getByTestId("campo-valor").fill("55,00");
  await form.getByTestId("salvar-movimento").click();
  await expect(form.getByTestId("erro-do-movimento")).toContainText("O envio anterior já entrou");
  await expect(form.getByTestId("salvar-movimento")).toBeDisabled();
  expect(quantos(descricao)).toBe("1");
  expect(consultar(`SELECT valor_centavos FROM fin_socio_movimento WHERE descricao = '${descricao}'`)).toBe("5000");
  await form.getByRole("button", { name: "Cancelar" }).click();
  await form.getByRole("button", { name: "Descartar", exact: true }).click();
  // O 409 ja_gravado apagou a pendência: a lista não avisa mais.
  await expect(page.getByTestId("aviso-pendente-retirada")).toHaveCount(0);

  // Outra resposta perdida, e "Descartar este envio" pede confirmação.
  const outra = `Pró-labore descartado ${d.sufixo}`;
  await page.getByTestId("lancar-movimento").click();
  form = page.getByTestId("janela-lancar-movimento");
  await preencher(form, { tipo: "pro_labore", socio: d.gerenteGeral.nome, valor: "20,00", descricao: outra });
  await perderAResposta(page, "/api/financeiro/socios");
  await form.getByTestId("salvar-movimento").click();
  await expect(form.getByTestId("erro-do-movimento")).toContainText("Sem conexão com o servidor.");
  await page.unroute("**/api/financeiro/socios");
  await form.getByRole("button", { name: "Cancelar" }).click();
  await form.getByRole("button", { name: "Descartar", exact: true }).click();
  await page.getByTestId("conferir-pendente-pro_labore").click();
  await form.getByTestId("descartar-envio").click();
  await expect(form.getByTestId("aviso-pendente")).toContainText("Descartar?");
  await form.getByRole("button", { name: "Não", exact: true }).click();
  await expect(form.getByTestId("aviso-pendente")).toBeVisible();
  await form.getByTestId("descartar-envio").click();
  await form.getByTestId("confirmar-descartar-envio").click();
  await expect(form.getByTestId("aviso-pendente")).toHaveCount(0);
  // Nada foi digitado neste formulário: Cancelar fecha sem perguntar.
  await form.getByRole("button", { name: "Cancelar" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByTestId("aviso-pendente-pro_labore")).toHaveCount(0);
  expect(quantos(outra)).toBe("1");
});

test("a resposta atrasada não fecha nem troca outro formulário", async ({ page }) => {
  const primeiro = `Aporte atrasado ${d.sufixo}`;
  const segundo = `Retirada depois do atraso ${d.sufixo}`;
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await abrirTela(page);
  let soltar: () => void = () => {};
  const solto = new Promise<void>((r) => (soltar = r));
  let vez = 0;
  await page.route("**/api/financeiro/socios", async (r) => {
    if (r.request().method() !== "POST" || vez++ > 0) return r.fallback();
    const resposta = await r.fetch();
    await solto;
    await r.fulfill({ response: resposta });
  });
  await page.getByTestId("lancar-movimento").click();
  const form = page.getByTestId("janela-lancar-movimento");
  await preencher(form, { tipo: "aporte", socio: d.dono.nome, valor: "30,00", descricao: primeiro });
  await form.getByTestId("salvar-movimento").click();
  await expect.poll(() => quantos(primeiro)).toBe("1");
  // Fecha antes da resposta e abre outro formulário, de outro tipo.
  await form.getByRole("button", { name: "Cancelar" }).click();
  await form.getByRole("button", { name: "Descartar", exact: true }).click();
  await page.getByTestId("lancar-movimento").click();
  await preencher(form, { tipo: "retirada", socio: d.gerenteGeral.nome, valor: "40,00", descricao: segundo });
  // Espera a resposta velha chegar e a lista ser lida de novo por causa dela (senão as conferências abaixo passariam antes).
  const doCaminho = (metodo: string) => (r: { url(): string; request(): { method(): string } }) =>
    new URL(r.url()).pathname === "/api/financeiro/socios" && r.request().method() === metodo;
  const respostaVelha = page.waitForResponse(doCaminho("POST"));
  const releitura = page.waitForResponse(doCaminho("GET"));
  soltar();
  await respostaVelha;
  await releitura;
  // A resposta velha chegou: o formulário novo continua aberto, com o que foi digitado, e nenhuma gaveta abriu por cima.
  await expect(page.getByTestId("aviso-pendente-aporte")).toHaveCount(0);
  await expect(page.getByTestId("janela-movimento")).toHaveCount(0);
  await expect(form.getByTestId("campo-descricao")).toHaveValue(segundo);
  await expect(form.getByTestId("campo-tipo")).toHaveValue("retirada");
  await expect(form.getByTestId("salvar-movimento")).toBeEnabled();
  await form.getByTestId("salvar-movimento").click();
  await expect(page.getByTestId("janela-movimento")).toContainText(segundo);
  expect(quantos(primeiro)).toBe("1");
  expect(quantos(segundo)).toBe("1");
});

test("na conta a pagar paga pelo sócio, o financeiro vê \"Paga pelo sócio\", mas não o link do movimento", async ({ page }) => {
  await entrar(page, loginDoCargo("dono"), true);
  await abrirTela(page);
  await page.getByTestId("lancar-movimento").click();
  const form = page.getByTestId("janela-lancar-movimento");
  await form.getByTestId("campo-tipo").selectOption("aporte");
  await form.getByTestId("campo-socio").selectOption({ label: d.gerenteGeral.nome });
  await form.getByTestId("caminho-pagar").check();
  await form.getByTestId("campo-conta-a-pagar").selectOption(String(d.paraOFinanceiro.id));
  await form.getByTestId("salvar-movimento").click();
  await expect(page.getByTestId("janela-movimento").getByTestId("por-onde")).toContainText(`nº ${d.paraOFinanceiro.id}`);
  await entrar(page, loginDoCargo("financeiro"));
  await page.goto(`/financeiro/contas-a-pagar?conta=${d.paraOFinanceiro.id}`);
  const conta = page.getByTestId("janela-conta-a-pagar");
  await expect(conta.getByTestId("paga-pelo-socio")).toContainText(`Paga pelo sócio ${d.gerenteGeral.nome}`);
  await expect(conta.getByTestId("link-do-movimento-do-socio")).toHaveCount(0);
});

for (const [cargo, doisFatores] of [
  ["administrador", true],
  ["financeiro", true],
  ["gerente", false],
] as const)
  test(`${cargo} não vê o item do menu nem a tela, e a API recusa`, async ({ page }) => {
    await entrar(page, loginDoCargo(cargo), doisFatores);
    await page.goto(cargo === "gerente" ? "/" : "/financeiro/contas-a-pagar");
    const nomes = await nomesDoMenu(page);
    expect(nomes.length).toBeGreaterThan(0);
    expect(nomes).not.toContain("Movimento dos sócios");
    expect(nomes).not.toContain("Sócios");
    await page.goto("/financeiro/socios");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    await expect(page.getByTestId("movimento-dos-socios")).toHaveCount(0);
    expect((await page.request.get("/api/financeiro/socios")).status()).toBe(403);
    const lancar = await page.request.post("/api/financeiro/socios", {
      data: { chave: `tela-recusa-${d.sufixo}-${cargo}-xxxxxxxx`, socioId: d.dono.id, tipo: "aporte", valorCentavos: 100, dia: d.hoje, contaFinanceiraId: d.bancoId, descricao: "Não pode" },
    });
    expect(lancar.status()).toBe(403);
    expect((await page.request.post("/api/financeiro/socios/estornar", { data: { id: 1, motivo: "Não pode" } })).status()).toBe(403);
  });

test("o programador vê o item do menu e a tela", async ({ page }) => {
  await entrar(page, loginDoCargo("programador"), true);
  await page.goto("/financeiro/socios");
  expect(await nomesDoMenu(page)).toContain("Movimento dos sócios");
  await expect(page.getByTestId("totais-dos-socios")).toBeVisible();
});

test.describe("no celular", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("a lista em cartões, sem estouro de largura, e o botão flutuante de lançar", async ({ page }) => {
    await entrar(page, loginDoCargo("gerente_geral"), true);
    await abrirTela(page);
    await expect(page.getByRole("button", { name: /^Abrir o movimento nº \d+: Aporte de/ }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Lançar movimento" })).toBeVisible();
    await semEstouroDeLargura(page);
    await page.getByRole("button", { name: "Lançar movimento" }).click();
    await expect(page.getByTestId("janela-lancar-movimento")).toBeVisible();
    await semEstouroDeLargura(page);
  });
});
