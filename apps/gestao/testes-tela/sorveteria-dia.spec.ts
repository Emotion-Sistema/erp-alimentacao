import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { consultar, entrar, semEstouroDeLargura, sql } from "./ajudas";

// Fechamento da sorveteria 60 Sabores (E21 parte 3, RC-11 caminho 5, decisão 0046). O supervisor lança o fechamento do
// dia pela tela (com a soma das formas conferida na hora e a revisão antes de gravar) e corrige com motivo, sem ver o
// valor depois de gravado; o sócio gerente vê os valores, corrige com o "era" na revisão e encontra a sorveteria no
// Faturamento (linha própria, com a origem e a data; o dia abre as versões) e na tela Hoje. O gerente (não sócio) lança,
// mas não vê o valor nem o bloco da sorveteria no Hoje. Caixa e cozinheira recusados na tela e na API. Estados:
// carregando, erro com "Tentar de novo", dia vazio e o conflito (outra pessoa lançou no meio). Celular: alvos de 48 px.
// Com FOTOS_SORVETERIA=<pasta>, salva as fotos (390 e 1440, claro e escuro). Só números inventados.

test.describe.configure({ mode: "serial" });

const PASTA = process.env.FOTOS_SORVETERIA;
const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const somar = (iso: string, dias: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);
const atras = (n: number) => somar(hoje(), -n);
const curta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const nomeDe = (login: string) => consultar(`SELECT nome FROM usuario WHERE login = '${login}'`).trim();

async function abrir(page: Page, dia: string) {
  await page.goto(`/estoque/sorvete/dia?dia=${dia}`);
  await expect(page.getByRole("heading", { level: 1, name: "Fechamento da sorveteria" })).toBeAttached();
  await expect(page.getByTestId("carregando-sorveteria")).toHaveCount(0);
  await expect(page.getByTestId("situacao-do-dia")).toBeVisible();
}

async function preencher(page: Page, v: { total: string; atendimentos: string; formas: Record<string, string>; peso?: string }) {
  await page.getByLabel("Total vendido (R$)").fill(v.total);
  await page.getByLabel("Atendimentos").fill(v.atendimentos);
  for (const nome of ["Dinheiro", "Pix", "Débito", "Crédito", "Vale-refeição", "Vale-alimentação"]) await page.getByLabel(`${nome} (R$)`).fill(v.formas[nome] ?? "");
  if (v.peso !== undefined) await page.getByLabel("Peso vendido (kg), se houver").fill(v.peso);
}

async function foto(page: Page, nome: string) {
  if (!PASTA) return;
  mkdirSync(PASTA, { recursive: true });
  await page.screenshot({ path: join(PASTA, `${nome}.png`), fullPage: true, animations: "disabled" });
}

test.describe("computador (1280)", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("supervisor: lança pela tela com a soma conferida e a revisão; corrige com motivo; não vê o valor gravado", async ({ page }) => {
    const dia = atras(3);
    const supervisor = nomeDe("supervisor");
    await entrar(page, "supervisor");
    await abrir(page, dia);
    await expect(page.getByText("Nada é escrito no sistema da franquia.")).toBeVisible();
    await expect(page.getByTestId("dia-vazio")).toContainText("Falta lançar");
    // Soma das formas conferida na hora, com palavra.
    await preencher(page, { total: "1.234,50", atendimentos: "87", formas: { Dinheiro: "300", Pix: "600,50" }, peso: "12,5" });
    await expect(page.getByTestId("soma-das-formas")).toContainText("Faltam R$ 334,00 para o total");
    // Revisar com a soma errada: recusado na tela (o servidor também recusa).
    await page.getByRole("button", { name: "Revisar e lançar" }).click();
    await expect(page.getByTestId("erros-do-form")).toContainText("A soma das formas de pagamento tem de dar o total vendido.");
    await page.getByLabel("Débito (R$)").fill("334");
    await expect(page.getByTestId("soma-das-formas")).toContainText("Bate com o total");
    await page.getByRole("button", { name: "Revisar e lançar" }).click();
    const revisao = page.getByTestId("revisao");
    await expect(revisao).toContainText("Confira antes de lançar");
    await expect(revisao).toContainText("R$ 1.234,50");
    await expect(revisao).toContainText("12,500 kg");
    // "Alterar" volta ao formulário com o que foi digitado.
    await revisao.getByRole("button", { name: "Alterar" }).click();
    await expect(page.getByLabel("Total vendido (R$)")).toHaveValue("1.234,50");
    await page.getByRole("button", { name: "Revisar e lançar" }).click();
    await page.getByTestId("gravar-sorveteria").click();
    await expect(page.getByTestId("resultado-sorveteria")).toContainText(`Fechamento de ${curta(dia)} lançado (versão 1). Origem: sistema da franquia (lançado à mão por ${supervisor} em ${curta(hoje())}).`);
    await expect(page.getByTestId("origem-do-dia")).toContainText(`lançado à mão por ${supervisor}`);
    // O supervisor lança, mas não vê o valor gravado (o servidor nem manda).
    await expect(page.getByTestId("sem-valores")).toBeVisible();
    await expect(page.getByTestId("valores-lancados")).toHaveCount(0);
    await expect(page.getByLabel("Total vendido (R$)")).toHaveValue("");
    await expect(page.getByTestId("dias-recentes").locator(`[data-dia="${dia}"]`)).toContainText("Lançado");

    // Correção: pede o motivo; grava a versão 2.
    await preencher(page, { total: "1234,50", atendimentos: "88", formas: { Dinheiro: "300", Pix: "600,50", Débito: "334" }, peso: "12,5" });
    await expect(page.getByText("Não escreva valores no motivo")).toBeVisible();
    await page.getByRole("button", { name: "Revisar a correção" }).click();
    await expect(page.getByTestId("erros-do-form")).toContainText("Diga por que está corrigindo");
    await page.getByLabel("Por que está corrigindo").fill("Faltou um atendimento");
    await page.getByRole("button", { name: "Revisar a correção" }).click();
    await expect(page.getByTestId("revisao")).toContainText("Faltou um atendimento");
    // Sem o valor de antes, a revisão não diz "era".
    await expect(page.getByTestId("revisao")).not.toContainText("(era ");
    await page.getByRole("button", { name: "Gravar a correção" }).click();
    await expect(page.getByTestId("resultado-sorveteria")).toContainText(`Correção do fechamento de ${curta(dia)} gravada (versão 2).`);
    await expect(page.getByTestId("situacao-do-dia")).toContainText("Versão 2 (1 correção; a última: Faltou um atendimento).");
  });

  test("conflito: outra pessoa lançou o mesmo dia no meio; a tela recusa e abre o dia de novo", async ({ page }) => {
    const dia = atras(4);
    await entrar(page, "supervisor");
    await abrir(page, dia);
    await preencher(page, { total: "100", atendimentos: "5", formas: { Dinheiro: "100" } });
    await page.getByRole("button", { name: "Revisar e lançar" }).click();
    // Enquanto isso, o mesmo dia é lançado (com outros números) por outra tela.
    const r = await page.request.post("/api/sorveteria/dia", {
      data: { dia, totalCentavos: 20000, atendimentos: 9, formas: { dinheiro: 0, pix: 20000, debito: 0, credito: 0, vale_refeicao: 0, vale_alimentacao: 0 }, pesoGramas: null, versaoVista: 0 },
    });
    expect(r.status(), await r.text()).toBe(200);
    await page.getByTestId("gravar-sorveteria").click();
    await expect(page.getByTestId("erro-ao-gravar")).toContainText(`O fechamento de ${curta(dia)} foi lançado agora há pouco`);
    await page.getByRole("button", { name: "Abrir o dia de novo" }).click();
    await expect(page.getByTestId("origem-do-dia")).toBeVisible();
    await expect(page.getByRole("button", { name: "Revisar a correção" })).toBeVisible();
    // O mesmo fechamento de novo pela API: nada muda.
    const de_novo = await page.request.post("/api/sorveteria/dia", {
      data: { dia, totalCentavos: 20000, atendimentos: 9, formas: { dinheiro: 0, pix: 20000, debito: 0, credito: 0, vale_refeicao: 0, vale_alimentacao: 0 }, pesoGramas: null, versaoVista: 0 },
    });
    expect(((await de_novo.json()) as { repetido: boolean; versao: number }).repetido).toBe(true);
  });

  test("sócio gerente: vê os valores, corrige com o 'era' na revisão; Faturamento e Hoje mostram a sorveteria com a origem", async ({ page }) => {
    const dia = atras(3);
    const socio = nomeDe("gerente.geral");
    await entrar(page, "gerente.geral", true);
    await abrir(page, dia);
    const valores = page.getByTestId("valores-lancados");
    await expect(valores).toContainText("R$ 1.234,50");
    await expect(valores).toContainText("88");
    // O formulário vem com os números lançados.
    await expect(page.getByLabel("Total vendido (R$)")).toHaveValue("1234,50");
    await expect(page.getByLabel("Pix (R$)")).toHaveValue("600,50");
    await page.getByLabel("Pix (R$)").fill("650,50");
    await page.getByLabel("Total vendido (R$)").fill("1284,50");
    await page.getByLabel("Por que está corrigindo").fill("Pix do fim do dia");
    await page.getByRole("button", { name: "Revisar a correção" }).click();
    await expect(page.getByTestId("revisao")).toContainText("R$ 1.284,50 (era R$ 1.234,50)");
    await expect(page.getByTestId("revisao")).toContainText("R$ 650,50 (era R$ 600,50)");
    await page.getByRole("button", { name: "Gravar a correção" }).click();
    await expect(page.getByTestId("resultado-sorveteria")).toContainText("(versão 3)");

    // Faturamento: a sorveteria como linha própria, com a origem e a data; o dia abre as versões.
    await page.goto("/financeiro/faturamento");
    const bloco = page.getByTestId("sorveteria");
    await expect(bloco).toBeVisible();
    await expect(bloco).toContainText("Fica fora do faturamento e do recebido nos caixas acima");
    const linhaDoDia = bloco.getByTestId("sorveteria-por-dia").getByRole("row").filter({ hasText: `lançado à mão por ${socio} em ${curta(hoje())}` });
    await expect(linhaDoDia).toContainText("R$ 1.284,50");
    await expect(linhaDoDia).toContainText("2 correções");
    await linhaDoDia.getByRole("button").click();
    const gaveta = page.getByTestId("origem-sorveteria");
    await expect(gaveta).toBeVisible();
    await expect(gaveta.getByTestId("valor-da-sorveteria")).toHaveText("R$ 1.284,50");
    await expect(gaveta.getByTestId("versoes-da-sorveteria").locator("li")).toHaveCount(3);
    await expect(gaveta).toContainText("Motivo: Pix do fim do dia");
    await expect(gaveta).toContainText("Motivo: Faltou um atendimento");
    await page.keyboard.press("Escape");
    await expect(gaveta).toHaveCount(0);

    // Hoje, 7 dias: o bloco da sorveteria com o total e a origem.
    await page.goto("/?periodo=7dias");
    const hojeBloco = page.getByTestId("bloco-sorveteria");
    await expect(hojeBloco).toBeVisible();
    await expect(hojeBloco.getByTestId("sorveteria-total")).toHaveText("R$ 1.484,50");
    await expect(hojeBloco.getByTestId("sorveteria-origem")).toContainText("origem: sistema da franquia (lançado à mão por");
    await expect(hojeBloco.getByRole("link", { name: "Lançar" })).toHaveAttribute("href", "/estoque/sorvete/dia");
  });

  test("gerente (não sócio) lança sem ver o valor e não vê a sorveteria no Hoje; caixa e cozinheira recusados", async ({ page }) => {
    await entrar(page, "gerente");
    await abrir(page, atras(5));
    await preencher(page, { total: "50", atendimentos: "2", formas: { Crédito: "50" } });
    await page.getByRole("button", { name: "Revisar e lançar" }).click();
    await page.getByTestId("gravar-sorveteria").click();
    await expect(page.getByTestId("resultado-sorveteria")).toContainText("(versão 1)");
    await expect(page.getByTestId("sem-valores")).toBeVisible();
    const api = await page.request.get(`/api/sorveteria/dia?dia=${atras(3)}`);
    expect(api.status()).toBe(200);
    const corpo = (await api.json()) as { podeVerValores: boolean; versoes: { valores: unknown }[] };
    expect(corpo.podeVerValores).toBe(false);
    expect(corpo.versoes.every((v) => v.valores === null)).toBe(true);
    await page.goto("/?periodo=7dias");
    await expect(page.getByTestId("tela-hoje")).toBeVisible();
    await expect(page.getByTestId("bloco-sorveteria")).toHaveCount(0);
    expect((await page.request.get(`/api/financeiro/faturamento?de=${atras(5)}&ate=${hoje()}`)).status()).toBe(403);

    for (const login of ["caixa", "cozinheira"]) {
      await page.context().clearCookies();
      await entrar(page, login);
      await page.goto("/estoque/sorvete/dia");
      await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
      await expect(page.getByTestId("fechamento-sorveteria")).toHaveCount(0);
      const r = await page.request.post("/api/sorveteria/dia", { data: { dia: atras(6), totalCentavos: 100, atendimentos: 1, formas: {}, versaoVista: 0 } });
      expect(r.status(), login).toBe(403);
    }
  });

  test("estados: carregando, erro com Tentar de novo e dia vazio", async ({ page }) => {
    await entrar(page, "supervisor");
    let falhar = true;
    await page.route("**/api/sorveteria/dia*", async (rota) => {
      if (rota.request().method() === "GET" && falhar) {
        await new Promise((r) => setTimeout(r, 400));
        return rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste no servidor." }) });
      }
      return rota.continue();
    });
    await page.goto(`/estoque/sorvete/dia?dia=${atras(7)}`);
    await expect(page.getByTestId("carregando-sorveteria")).toBeVisible();
    await expect(page.getByTestId("erro-sorveteria")).toContainText("Falha de teste no servidor.");
    falhar = false;
    await page.getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.getByTestId("erro-sorveteria")).toHaveCount(0);
    await expect(page.getByTestId("dia-vazio")).toContainText("Nenhum fechamento lançado para este dia.");
    // Trocar o dia pela lista dos últimos dias.
    await page.getByTestId("dias-recentes").locator(`[data-dia="${atras(3)}"]`).click();
    await expect(page.getByTestId("origem-do-dia")).toBeVisible();
    await expect(page.getByTestId("dias-recentes").locator(`[data-dia="${atras(3)}"]`)).toHaveAttribute("aria-pressed", "true");
  });
});

test.describe("celular (390)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("alvos de 48 px, campos um embaixo do outro e sem estouro", async ({ page }) => {
    await entrar(page, "supervisor");
    await abrir(page, atras(6));
    for (const b of await page.getByTestId("dias-recentes").getByRole("button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    const botao = page.getByRole("button", { name: "Revisar e lançar" });
    expect((await botao.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    for (const rotulo of ["Total vendido (R$)", "Atendimentos", "Pix (R$)"]) expect((await page.getByLabel(rotulo).boundingBox())!.height).toBeGreaterThanOrEqual(48);
    const [a, b] = [await page.getByLabel("Total vendido (R$)").boundingBox(), await page.getByLabel("Atendimentos").boundingBox()];
    expect(b!.y).toBeGreaterThan(a!.y);
    await semEstouroDeLargura(page);
    await preencher(page, { total: "10", atendimentos: "1", formas: { Dinheiro: "10" } });
    await botao.click();
    for (const nome of ["Alterar", "Lançar o fechamento"]) expect((await page.getByRole("button", { name: nome }).boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await semEstouroDeLargura(page);
  });
});

for (const tema of ["claro", "escuro"] as const) {
  test(`tamanhos 390, 1280 e 1440 no ${tema}: sem estouro e fotos`, async ({ page }) => {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'gerente.geral'`);
    try {
      await entrar(page, "gerente.geral", true);
      for (const [largura, altura] of [
        [390, 844],
        [1280, 800],
        [1440, 900],
      ] as const) {
        await page.setViewportSize({ width: largura, height: altura });
        await abrir(page, atras(3));
        await expect(page.locator("html")).toHaveAttribute("data-tema", tema);
        await semEstouroDeLargura(page);
        if (largura !== 1280) await foto(page, `sorveteria-${largura}-${tema}`);
        await page.goto("/financeiro/faturamento");
        await expect(page.getByTestId("sorveteria")).toBeVisible();
        await semEstouroDeLargura(page);
        if (largura !== 1280) await foto(page, `faturamento-sorveteria-${largura}-${tema}`);
        await page.goto("/?periodo=7dias");
        await expect(page.getByTestId("bloco-sorveteria")).toBeVisible();
        await semEstouroDeLargura(page);
        if (largura !== 1280) await foto(page, `hoje-sorveteria-${largura}-${tema}`);
      }
    } finally {
      sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'gerente.geral'`);
    }
  });
}
