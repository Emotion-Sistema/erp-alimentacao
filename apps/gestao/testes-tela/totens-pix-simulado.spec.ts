import { expect, test, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, voltarHorarioDaLoja } from "./ajudas";
import { BANCO, BANCO_DO_TOTEM } from "./playwright.config";
import { lerDados } from "./rodar-dados";

/**
 * Configurações, Totens, "Pix dos totens (teste)" (decisão 0066, H310 a H314; revisão do PR 639, M1; skill tela-da-gestao): com o
 * Pix de simulação (o servidor de teste roda como a homologação), o sócio vê o Pix que um totem está mostrando e toca "Simular
 * pagamento (teste)". O banco de teste recebe o pagamento e quem confirma é a conferência do worker (aqui, o conferente dos
 * testes de tela): o pedido fica pago, e a simulação fica na auditoria. Só dados fictícios.
 */
test.describe.configure({ mode: "serial" });
// O "Pagar" do totem confere o horário de venda (H2): a loja aberta o dia todo só durante este teste.
test.beforeAll(abrirLojaParaOTeste);
test.afterAll(voltarHorarioDaLoja);

const s = Math.random().toString(36).slice(2, 6).toUpperCase();
const bloco = (page: Page) => page.getByTestId("bloco-pix-dos-totens");

/** Cadastra e pareia um totem pela gaveta; o aparelho (papel erp_totem) gera um Pix de simulação, como no "Pagar". */
async function totemComPix(page: Page, nome: string): Promise<{ id: number; cobrancaId: number }> {
  await page.getByTestId("parear-totem").click();
  const gaveta = page.getByTestId("gaveta-totem");
  await gaveta.getByTestId("nome-do-totem").fill(nome);
  await gaveta.getByTestId("gerar-codigo-do-totem").click();
  const codigo = (await gaveta.getByTestId("codigo-do-totem-texto").textContent())!.trim();
  await gaveta.getByRole("button", { name: "Pronto" }).click();
  const t: { id: number; cobrancaId: number } = lerDados("totens-dados.ts", ["parear-e-pix", codigo], { DATABASE_URL: BANCO_DO_TOTEM, DATABASE_URL_DONO: BANCO, ERP_AMBIENTE: "homologacao" });
  await page.reload();
  return t;
}

test("sócio: o Pix do totem esperando aparece; Simular pagamento (teste) paga no banco de teste e o sistema confirma", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente.geral", true);
  await page.goto("/configuracoes?secao=totens");
  await expect(page.getByRole("heading", { name: "Maquininhas dos totens" })).toBeVisible();
  const nome = `Totem do Pix ${s}`;
  const { cobrancaId } = await totemComPix(page, nome);
  await expect(bloco(page).getByRole("heading", { name: "Pix dos totens (teste)" })).toBeVisible();
  const item = page.getByTestId(`pix-do-totem-${cobrancaId}`);
  await expect(item).toContainText(nome);
  await expect(item).toContainText("Esperando o Pix");
  expect(consultar(`SELECT estado FROM loja_pagamento WHERE id = ${cobrancaId}`)).toBe("aguardando");

  await item.getByTestId(`simular-pix-do-totem-${cobrancaId}`).click();
  await expect(bloco(page).getByText(`Pago no banco de teste e confirmado pelo sistema. O ${nome} mostra a senha.`)).toBeVisible({ timeout: 20_000 });
  // Pago pelo caminho de verdade (a conferência do worker), e na auditoria com quem simulou.
  expect(consultar(`SELECT estado FROM loja_pagamento WHERE id = ${cobrancaId}`)).toBe("pago");
  expect(
    consultar(
      `SELECT count(*) FROM auditoria a JOIN usuario u ON u.id = a.usuario_id WHERE u.login = 'gerente.geral' AND a.acao = 'totens.gerenciar' AND a.detalhes->>'operacao' = 'simular_pix_do_totem' AND (a.detalhes->>'cobrancaId')::int = ${cobrancaId}`,
    ),
  ).toBe("1");
  // Saiu da lista (não espera mais).
  await expect(page.getByTestId(`pix-do-totem-${cobrancaId}`)).toHaveCount(0);
});

test("com a simulação desligada (a produção, ou outro provedor), a seção não aparece", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente.geral", true);
  // O servidor de teste roda com o simulador: aqui a resposta é a de um servidor sem a simulação (a mesma forma da rota).
  await page.route("**/api/totens/pix", (r) => r.fulfill({ json: { simulacao: false, cobrancas: [] } }));
  const respondeu = page.waitForResponse("**/api/totens/pix");
  await page.goto("/configuracoes?secao=totens");
  await respondeu;
  await expect(page.getByRole("heading", { name: "Maquininhas dos totens" })).toBeVisible();
  // A tela já leu a resposta (a seção some depois da leitura, não antes): dá tempo de ela aparecer, se fosse aparecer.
  await page.waitForTimeout(1_000);
  await expect(bloco(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Pix dos totens (teste)" })).toHaveCount(0);
});
