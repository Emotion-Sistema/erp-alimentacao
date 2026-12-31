import { expect, test, type Page } from "@playwright/test";
import { entrar, janelaEmGaveta, loginDoCargo, nomesDoMenu, semEstouroDeLargura } from "./ajudas";
import { lerDados } from "./rodar-dados";
import { reais } from "../../../packages/dominio/src/dinheiro-comum";

// Resultado do mês (E30 PR 18, decisão 0079), no modelo Painel: o financeiro vê o resultado por competência, por frente, com a
// despesa fixa rateada na linha da categoria dela; cada valor abre a origem numa gaveta, e a soma da lista é o número da tela;
// o pró-labore aparece somado, sem o nome do sócio, e não abre; o sócio vê o de cada sócio e abre; por caixa, a conta que não
// foi paga não entra; o mês anterior e o seguinte; o gerente (não sócio) e o caixa não veem o item, a tela nem a API; o celular
// (390) sem estouro. Só dados fictícios (resultado-dados.ts).

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

type Dados = { sufixo: string; mes: string; hoje: string; categoria: number; nomeDaCategoria: string; descricao: string; contaId: number; gerenteGeral: { id: number; nome: string } };
let d: Dados;
test.beforeAll(() => {
  d = lerDados<Dados>("resultado-dados.ts");
});

const linha = (page: Page, chave: string) => page.locator(`tr[data-linha="${chave}"]`);
async function abrirTela(page: Page) {
  await page.goto("/financeiro/resultado");
  await expect(page.getByRole("heading", { level: 1, name: "Resultado do mês" })).toBeAttached();
  await expect(page.getByTestId("tabela-do-resultado")).toBeVisible();
}

test("o financeiro vê o resultado por frente; o valor da despesa fixa rateada abre a origem, com a soma do número; Esc fecha e o foco volta", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"), true);
  await page.goto("/financeiro");
  expect(await nomesDoMenu(page)).toContain("Resultado do mês");
  await abrirTela(page);
  await expect(page.getByTestId("como-conta")).toContainText("Por competência");
  // O rateio da despesa fixa (50%, 30%, 20% de R$ 1.000,00), na linha da categoria, no grupo Ocupação.
  const l = linha(page, `cat.${d.categoria}`);
  await expect(l.locator("th")).toContainText(d.nomeDaCategoria);
  await expect(l.locator("th")).toContainText("Ocupação");
  await expect(l.locator('td[data-rotulo="Cozinha"]')).toHaveText("-R$ 500,00");
  await expect(l.locator('td[data-rotulo="Cafeteria"]')).toHaveText("-R$ 300,00");
  await expect(l.locator('td[data-rotulo="Delivery"]')).toHaveText("-R$ 200,00");
  await expect(l.locator('td[data-rotulo="Comum"]')).toHaveText("R$ 0,00");
  await expect(l.locator('td[data-rotulo="Total"]')).toHaveText("-R$ 1.000,00");
  // A tela mostra o que o servidor somou (não soma nada).
  const api = (await (await page.request.get(`/api/financeiro/resultado?mes=${d.mes}&regime=competencia`)).json()) as { operacao: { totalCentavos: number }; resultado: unknown };
  await expect(page.getByTestId("numero-operacao")).toHaveText(reais(api.operacao.totalCentavos));
  // R6: o financeiro não tem as linhas dos sócios nem o resultado do mês (B2 da revisão do PR 798).
  expect(api.resultado).toBeNull();
  await expect(page.getByTestId("numero-resultado")).toHaveCount(0);

  const total = l.locator('td[data-rotulo="Total"]').getByRole("button");
  await total.click();
  const gaveta = page.getByTestId("origem");
  await janelaEmGaveta(page, gaveta);
  await expect(gaveta.getByTestId("origem-soma")).toHaveText("-R$ 1.000,00");
  await expect(gaveta.getByTestId("origem-registros")).toContainText("1 registro");
  await expect(gaveta.getByTestId("origem-lista")).toContainText(d.descricao);
  await expect(gaveta.getByTestId("origem-lista")).toContainText("Pelo rateio da despesa fixa");
  await page.keyboard.press("Escape");
  await expect(gaveta).toHaveCount(0);
  await expect(total).toBeFocused();

  // Só a parte de uma frente: o valor inteiro e a parte da cozinha.
  await l.locator('td[data-rotulo="Cozinha"]').getByRole("button").click();
  await expect(gaveta.getByTestId("origem-soma")).toHaveText("-R$ 500,00");
  await expect(gaveta.getByTestId("origem-lista").locator('td[data-rotulo="Parte de Cozinha"]')).toHaveText("-R$ 500,00");
  await expect(gaveta.getByTestId("origem-lista").locator('td[data-rotulo="Valor"]')).toHaveText("-R$ 1.000,00");
  await page.keyboard.press("Escape");

  // As linhas dos sócios aparecem só para os sócios: nem o pró-labore, nem o resultado do mês, nem o nome de um sócio.
  await expect(linha(page, "pro_labore")).toHaveCount(0);
  await expect(page.getByTestId("total-resultado")).toHaveCount(0);
  await expect(page.getByTestId("so-para-os-socios")).toHaveText("As linhas dos sócios aparecem só para os sócios.");
  await expect(page.getByTestId("pro-labore-do-socio")).toHaveCount(0);
  await expect(page.getByTestId("resultado-do-mes")).not.toContainText(d.gerenteGeral.nome);
  // A sorveteria fica à parte.
  await expect(page.getByTestId("sorveteria")).toBeVisible();
  // As compras do estoque ficam fora da soma, com o aviso do item fora de ficha técnica (D114).
  await expect(page.getByTestId("aviso-fora-de-ficha")).toHaveText(
    "Item fora de ficha técnica (limpeza, embalagem) só entra no resultado por competência quando é lançado como perda no estoque.",
  );
});

test("o sócio vê o pró-labore de cada sócio e abre a origem dele", async ({ page }) => {
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await abrirTela(page);
  await expect(page.getByTestId("pro-labore-do-socio").filter({ hasText: d.gerenteGeral.nome })).toBeVisible();
  await expect(page.getByTestId("numero-resultado")).toBeVisible();
  await expect(page.getByTestId("total-resultado")).toBeVisible();
  await expect(page.getByTestId("so-para-os-socios")).toHaveCount(0);
  await linha(page, "pro_labore").locator('td[data-rotulo="Total"]').getByRole("button").click();
  const gaveta = page.getByTestId("origem");
  await expect(gaveta.getByTestId("origem-lista")).toContainText(d.gerenteGeral.nome);
  await expect(gaveta.getByTestId("origem-lista")).toContainText(`Pró-labore da tela ${d.sufixo}`);
});

test("por caixa: a conta que não foi paga não entra; o mês anterior e o seguinte", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"), true);
  await abrirTela(page);
  await page.locator('[data-periodo="caixa"]').click();
  await expect(page.getByTestId("como-conta")).toContainText("Por caixa");
  // O mês de hoje, por caixa, inclui o que ainda vai cair dos cartões até o fim do mês (L5).
  await expect(page.getByTestId("pendencias")).toContainText("incluem o que ainda vai cair dos cartões até o fim do mês");
  await expect(linha(page, "conta_funcionarios")).toBeVisible();
  await expect(linha(page, `cat.${d.categoria}`)).toHaveCount(0);
  await expect(page.getByTestId("mes-seguinte")).toBeDisabled();
  const agora = await page.getByTestId("mes").innerText();
  await page.getByTestId("mes-anterior").click();
  await expect(page.getByTestId("mes")).not.toHaveText(agora);
  await expect(page.getByTestId("tabela-do-resultado")).toBeVisible();
  await expect(linha(page, `cat.${d.categoria}`)).toHaveCount(0);
  await page.getByTestId("mes-seguinte").click();
  await expect(page.getByTestId("mes")).toHaveText(agora);
});

for (const [cargo, doisFatores] of [
  ["gerente", false],
  ["caixa", false],
] as const)
  test(`${cargo} não vê o item do menu nem a tela, e a API recusa`, async ({ page }) => {
    await entrar(page, loginDoCargo(cargo), doisFatores);
    await page.goto("/");
    const nomes = await nomesDoMenu(page);
    expect(nomes).not.toContain("Resultado do mês");
    expect(nomes).not.toContain("Resultado");
    await page.goto("/financeiro/resultado");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    await expect(page.getByTestId("resultado-do-mes")).toHaveCount(0);
    expect((await page.request.get("/api/financeiro/resultado")).status()).toBe(403);
    expect((await page.request.get(`/api/financeiro/resultado/origem?mes=${d.mes}&regime=competencia&linha=vendas`)).status()).toBe(403);
  });

test("o administrador vê a tela até o resultado da operação; a origem do pró-labore é recusada pela API (só os sócios)", async ({ page }) => {
  await entrar(page, loginDoCargo("administrador"), true);
  await abrirTela(page);
  await expect(page.getByTestId("so-para-os-socios")).toBeVisible();
  await expect(linha(page, "pro_labore")).toHaveCount(0);
  expect((await page.request.get(`/api/financeiro/resultado/origem?mes=${d.mes}&regime=competencia&linha=pro_labore`)).status()).toBe(403);
});

test.describe("no celular", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("a tabela em cartões, sem estouro de largura; a origem abre na folha de baixo", async ({ page }) => {
    await entrar(page, loginDoCargo("financeiro"), true);
    await abrirTela(page);
    await semEstouroDeLargura(page);
    await linha(page, `cat.${d.categoria}`).locator('td[data-rotulo="Total"]').getByRole("button").click();
    await expect(page.getByTestId("origem-soma")).toHaveText("-R$ 1.000,00");
    await semEstouroDeLargura(page);
  });
});
