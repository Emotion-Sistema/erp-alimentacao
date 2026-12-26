import { expect, test, type Page } from "@playwright/test";
import { cpfFicticio } from "../../../packages/dominio/src/matricula-comum";
import {
  abrirConta,
  aguardarInicio,
  avisoNaTela,
  entrar,
  semEstouroDeLargura,
} from "./ajudas";

test.use({ viewport: { width: 390, height: 844 } });

/** Abre a gaveta da pessoa (decisão 0042, parte 9) e vai à aba pedida. */
async function abrirPessoa(page: Page, login: string, nome: string, aba?: "Dados" | "Cargos" | "Acesso") {
  await page.getByTestId(`linha-${login}`).getByRole("button", { name: `Abrir ${nome}` }).click();
  const gaveta = page.getByTestId("gaveta-da-pessoa");
  await expect(gaveta).toBeVisible();
  if (aba) await gaveta.getByRole("tab", { name: aba }).click();
  return gaveta;
}

test("gerente cria um atendente, mas não consegue dar cargo de financeiro", async ({
  page,
}) => {
  await entrar(page, "gerente");
  await page.goto("/funcionarios");

  // Cadastro abre na gaveta (no celular, a folha de baixo), pelo "+" flutuante.
  await page.getByRole("button", { name: "Novo funcionário" }).click();
  await expect(page.getByTestId("janela-funcionario")).toBeVisible();
  // O gerente só vê os cargos que ele dá (QUEM_ATRIBUI): nada de financeiro, sócio ou administrador.
  const opcoes = await page.getByLabel("Cargo", { exact: true }).locator("option").allTextContents();
  expect(opcoes).toContain("Atendente");
  for (const nao of ["Financeiro", "Sócio investidor", "Sócio gerente", "Administrador", "Gerente"]) expect(opcoes).not.toContain(nao);
  await page.getByLabel("Nome", { exact: true }).fill("Ana Atendente");
  await page.getByLabel("Usuário (para entrar)").fill("ana.atendente");
  await page.getByLabel("Senha inicial").fill("uma-senha-longa-123");
  await page.getByLabel("CPF", { exact: true }).fill(cpfFicticio());
  await page.getByLabel("Cargo", { exact: true }).selectOption("atendente");
  await page.getByRole("button", { name: "Criar funcionário" }).click();
  await expect(page.getByText("Funcionário criado.")).toBeVisible();
  await expect(page.getByTestId("janela-funcionario")).toHaveCount(0);

  // Busca e visões.
  await page.getByRole("searchbox", { name: /Buscar funcionário/ }).fill("ana aten");
  await expect(page.getByTestId("linha-ana.atendente")).toBeVisible();
  await expect(page.locator('[data-testid^="linha-"]')).toHaveCount(1);
  await page.getByRole("tab", { name: /^Desligados/ }).click();
  await expect(page.getByTestId("lista-vazia")).toBeVisible();
  await page.getByRole("tab", { name: /^Todos/ }).click();
  await page.getByRole("searchbox", { name: /Buscar funcionário/ }).fill("");

  const linha = page.getByTestId("linha-ana.atendente");
  await expect(linha).toContainText("Ana Atendente");
  await expect(linha.getByTestId("cargos-da-pessoa")).toHaveText("Atendente");
  await expect(linha).toContainText("Ativo");
  await expect(linha).toContainText("Nunca entrou");

  // Na gaveta, "Dar cargo" também só oferece o que o gerente dá.
  const gaveta = await abrirPessoa(page, "ana.atendente", "Ana Atendente", "Cargos");
  const dar = await gaveta.getByLabel("Dar cargo a Ana Atendente").locator("option").allTextContents();
  expect(dar).toContain("Caixa");
  expect(dar).not.toContain("Financeiro");
  expect(dar).not.toContain("Atendente"); // já tem
  await expect(gaveta.getByTestId("cargos-na-gaveta")).toHaveText(/^Atendente/);
  await semEstouroDeLargura(page);
});

test("código pessoal só para a cozinha e a cafeteria: caixa recusado, atendente aceito, com segundo cargo", async ({
  page,
}) => {
  await entrar(page, "gerente");
  await page.goto("/funcionarios");
  // O caixa não usa tablet: recusado.
  const doCaixa = await abrirPessoa(page, "caixa", "Teste caixa", "Acesso");
  await doCaixa.getByLabel("Código de 4 números de Teste caixa").fill("2580");
  await doCaixa.getByRole("button", { name: "Definir código" }).click();
  await expect(doCaixa.getByText("Só quem trabalha na cozinha ou na cafeteria usa código pessoal.")).toBeVisible();
  await doCaixa.getByRole("button", { name: "Fechar", exact: true }).click();
  // O atendente opera a tela da cafeteria (decisão 0064): o código é aceito.
  const gaveta = await abrirPessoa(page, "ana.atendente", "Ana Atendente", "Acesso");
  await gaveta.getByLabel("Código de 4 números de Ana Atendente").fill("2580");
  await gaveta.getByRole("button", { name: "Definir código" }).click();
  await expect(gaveta.getByText("Código definido.")).toBeVisible();

  await gaveta.getByRole("tab", { name: "Cargos" }).click();
  await gaveta.getByLabel("Dar cargo a Ana Atendente").selectOption("cozinheira");
  await gaveta.getByRole("button", { name: "Dar cargo", exact: true }).click();
  await expect(gaveta.getByText("Cargo dado.")).toBeVisible();
  await expect(gaveta.getByTestId("cargos-na-gaveta")).toContainText("Cozinheira");
  await expect(gaveta.getByTestId("cargos-na-gaveta")).toContainText("Atendente");

  await gaveta.getByRole("tab", { name: "Acesso" }).click();
  await gaveta.getByLabel("Código de 4 números de Ana Atendente").fill("2580");
  await gaveta.getByRole("button", { name: "Definir código" }).click();
  await expect(gaveta.getByText("Código definido.")).toBeVisible();
  await expect(gaveta.getByRole("tabpanel")).toContainText("Definido");
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(page.getByTestId("linha-ana.atendente").getByTestId("cargos-da-pessoa")).toContainText("Cozinheira");
});

test("quem tem dois cargos vê o cargo ativo e troca de cargo", async ({
  page,
}) => {
  // Ana foi criada com a senha escolhida no primeiro teste.
  await page.goto("/entrar");
  await page.getByLabel("Usuário").fill("ana.atendente");
  await page.getByLabel("Senha").fill("uma-senha-longa-123");
  await page.getByRole("button", { name: "Entrar" }).click();
  await aguardarInicio(page);
  const ativo = page.getByTestId("cargo-ativo");
  const primeiro = (await ativo.textContent())!;
  const outro = primeiro === "Atendente" ? "Cozinheira" : "Atendente";
  // Trocar de cargo não recarrega a página (a tela cheia continua ligada).
  await page.evaluate(
    () =>
      ((window as unknown as { __mesmaPagina: boolean }).__mesmaPagina = true),
  );
  await abrirConta(page);
  await page.getByLabel("Trocar de cargo").selectOption({ label: outro });
  await expect(ativo).toHaveText(outro);
  // Trocar de cargo volta ao lançador: atendente (1 aplicativo) cai no Atendimento; cozinheira (2) fica no lançador.
  await expect(page).toHaveURL(
    outro === "Atendente" ? /\/atendimento$/ : /\/$/,
  );
  expect(
    await page.evaluate(
      () => (window as unknown as { __mesmaPagina?: boolean }).__mesmaPagina,
    ),
  ).toBe(true);
  await expect(page.locator("#casca-conta")).toBeHidden();
  await semEstouroDeLargura(page);
});

test("gerente desliga com confirmação (nada é apagado: a pessoa fica como Desligado)", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/funcionarios");
  const gaveta = await abrirPessoa(page, "ana.atendente", "Ana Atendente");
  await gaveta.getByRole("button", { name: "Desligar" }).click();
  await expect(
    gaveta.getByText("Desligar corta o acesso na hora. Confirmar?"),
  ).toBeVisible();
  await gaveta
    .getByRole("button", { name: "Sim, desligar Ana Atendente" })
    .click();
  await expect(gaveta.getByText("Ana Atendente foi desligado(a).")).toBeVisible();
  // Desligada: a gaveta fica só para leitura.
  await expect(gaveta.getByRole("button", { name: "Desligar" })).toHaveCount(0);
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(page.getByTestId("linha-ana.atendente")).toContainText(
    "Desligado",
  );
  await page.getByRole("tab", { name: /^Desligados/ }).click();
  await expect(page.getByTestId("linha-ana.atendente")).toBeVisible();
});

test("minha conta: trocar o código mostra a regra e recusa sequência", async ({
  page,
}) => {
  await entrar(page, "cozinheira");
  await page.goto("/minha-conta");
  await expect(page.getByText(/sem repetir/)).toBeVisible();
  await page.getByLabel("Novo código de 4 números").fill("1234");
  await page.getByRole("button", { name: "Trocar meu código" }).click();
  await expect(avisoNaTela(page)).toBeVisible();
  await page.getByLabel("Novo código de 4 números").fill("2580");
  await page.getByRole("button", { name: "Trocar meu código" }).click();
  await expect(page.getByText("Seu código foi trocado.")).toBeVisible();
});

test("auditoria mostra as recusas em destaque e filtra por resultado", async ({
  page,
}) => {
  await entrar(page, "gerente");
  // A própria recusa: sem ela, o teste só passava se outro arquivo tivesse deixado uma no banco antes.
  expect((await page.request.post("/api/caixa/funcionario/quitar", { data: {} })).status()).toBe(403);
  await page.goto("/auditoria");
  // Lista padrão (decisão 0042, parte 11b): no celular, cartões; o resultado virou a visão "Recusados", com a palavra no selo.
  await expect(
    page.getByRole("list", { name: "Registros de auditoria" }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Recusados" }).click();
  const linhas = page.locator("#lista-da-auditoria [data-resultado]");
  await expect(linhas.first()).toHaveAttribute("data-resultado", "recusado");
  await expect(linhas.first()).toContainText("Recusado");
  expect(await linhas.evaluateAll((l) => l.map((e) => e.getAttribute("data-resultado")))).toEqual(
    Array(await linhas.count()).fill("recusado"),
  );
  await semEstouroDeLargura(page);
});
