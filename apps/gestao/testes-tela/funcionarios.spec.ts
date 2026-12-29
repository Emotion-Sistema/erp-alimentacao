import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ACOES, CARGOS, NOME_DO_CARGO, PERMISSOES, QUEM_ATRIBUI, type Cargo } from "../../../packages/dominio/src/permissoes";
import { cpfFicticio } from "../../../packages/dominio/src/matricula-comum";
import { aguardarInicio, entrar, SENHA, semEstouroDeLargura } from "./ajudas";

// Funcionários e cargos (decisão 0042, parte 9; imagens `funcionarios-v1` e `cargos-v1`): lista padrão com visões,
// busca, chip Cargo, Colunas, ordem, a gaveta da pessoa (Dados, Cargos, Acesso), o celular com cartões e a folha, e a
// aba Cargos com a tabela "Pode / Não pode". A expectativa da tabela sai de permissoes.ts (PERMISSOES e QUEM_ATRIBUI),
// nunca de valores escritos aqui. Só dados fictícios da semente.

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1440, height: 900 } });

const tabela = (page: Page) => page.getByRole("table", { name: "Funcionários" });
const nomesNaTabela = (page: Page) => tabela(page).locator("tbody .fun-pessoa__nome").allTextContents();

async function abrirFuncionarios(page: Page, endereco = "/funcionarios") {
  await page.goto(endereco);
  await expect(page.getByRole("heading", { level: 1, name: "Funcionários" })).toBeAttached();
}

/** Lê a tabela de cargos da tela: { acao: { "Sócio investidor": "Pode" | "Não pode", ... } }. */
async function lerTabelaDeCargos(page: Page): Promise<Record<string, Record<string, string>>> {
  return page.getByTestId("tabela-de-cargos").evaluate((t) => {
    const cabecas = Array.from(t.querySelectorAll("thead th[data-cargo]")).map((th) => th.textContent!.trim());
    const r: Record<string, Record<string, string>> = {};
    for (const tr of Array.from(t.querySelectorAll("tbody tr[data-acao]"))) {
      const celulas = Array.from(tr.querySelectorAll("td[data-cargo]")).map((td) => td.textContent!.trim());
      r[tr.getAttribute("data-acao")!] = Object.fromEntries(cabecas.map((c, i) => [c, celulas[i]!]));
    }
    return r;
  });
}
const palavra = (sim: boolean) => (sim ? "Pode" : "Não pode");

test("sócio gerente: lista com cargos, situação e último acesso; visões, busca, Cargo, Colunas e ordem", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await abrirFuncionarios(page);
  // As colunas da imagem: funcionário, cargos, situação e último acesso.
  for (const c of ["Funcionário", "Cargos", "Situação", "Último acesso"]) await expect(page.getByRole("columnheader", { name: new RegExp(`^${c}`) })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /Código da cozinha/ })).toHaveCount(0);

  const eu = page.getByTestId("linha-gerente.geral");
  await expect(eu.getByTestId("cargos-da-pessoa")).toHaveText("Sócio gerente");
  await expect(eu.getByTestId("situacao-da-pessoa")).toHaveText("Ativo");
  // Acabou de entrar: último acesso de hoje.
  await expect(eu.getByTestId("ultimo-acesso")).toContainText("Hoje");
  await expect(page.getByTestId("linha-caixa").getByTestId("cargos-da-pessoa")).toHaveText("Caixa");

  // Visões com contagem (Ativos + Desligados = Todos).
  const visoes = page.getByRole("tablist", { name: "Visões dos funcionários" });
  const numero = async (nome: string) => Number(await visoes.getByRole("tab", { name: new RegExp(`^${nome}`) }).locator(".lp-contagem").textContent());
  expect((await numero("Ativos")) + (await numero("Desligados"))).toBe(await numero("Todos"));

  // Busca por nome ou usuário, sem acento.
  await page.getByRole("searchbox", { name: /Buscar funcionário/ }).fill("AUXILIAR.coz");
  await expect(page.getByTestId("linha-auxiliar.cozinha")).toBeVisible();
  await expect(page.getByTestId("linha-caixa")).toHaveCount(0);
  await page.getByRole("searchbox", { name: /Buscar funcionário/ }).fill("teste cAixa");
  await expect(page.getByTestId("linha-caixa")).toBeVisible();
  await expect(page.getByTestId("linha-auxiliar.cozinha")).toHaveCount(0);
  await page.getByRole("searchbox", { name: /Buscar funcionário/ }).fill("");

  // Chip Cargo.
  await page.locator(".lp-barra").getByRole("button", { name: /^Cargo/ }).click();
  await page.getByRole("menuitemradio", { name: "Supervisor", exact: true }).click();
  await expect(page.locator(".lp-barra").getByRole("button", { name: "Cargo: Supervisor" })).toBeVisible();
  for (const login of await page.locator('tbody [data-testid^="linha-"]').evaluateAll((ls) => ls.map((l) => l.getAttribute("data-testid")))) {
    await expect(page.getByTestId(login!).getByTestId("cargos-da-pessoa")).toContainText("Supervisor");
  }
  await page.locator(".lp-barra").getByRole("button", { name: /^Cargo/ }).click();
  await page.getByRole("menuitemradio", { name: "Todos os cargos" }).click();

  // Colunas: o código da cozinha e o segundo fator começam escondidos; ligados, ficam guardados.
  await page.getByRole("button", { name: "Colunas" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Código da cozinha" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Segundo fator" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("linha-cozinheira")).toContainText("Definido");
  await expect(eu).toContainText("Configurado");
  await page.reload();
  await expect(page.getByRole("columnheader", { name: /Código da cozinha/ })).toBeVisible();

  // Ordem pelo nome: sobe e desce.
  await page.getByRole("button", { name: /^Funcionário/ }).click();
  const subindo = await nomesNaTabela(page);
  const comparavel = (v: string) => v.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
  expect(subindo).toEqual([...subindo].sort((a, b) => comparavel(a).localeCompare(comparavel(b), "pt-BR")));
  await page.getByRole("button", { name: /^Funcionário/ }).click();
  expect(await nomesNaTabela(page)).toEqual([...subindo].reverse());
  await semEstouroDeLargura(page);
});

test("gaveta da pessoa: abas por teclado, Esc fecha e o foco volta; sócio gerente não mexe no sócio investidor nem em si", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await abrirFuncionarios(page);
  // Enter no nome abre a gaveta.
  const nome = page.getByTestId("linha-caixa").getByRole("button", { name: "Abrir Teste caixa" });
  await nome.focus();
  await page.keyboard.press("Enter");
  const gaveta = page.getByTestId("gaveta-da-pessoa");
  await expect(gaveta).toBeVisible();
  await expect(page.getByTestId("linha-caixa")).toHaveAttribute("data-aberta", "true");
  await expect(gaveta.getByRole("tabpanel")).toContainText("caixa");
  await expect(gaveta.getByTestId("ultimo-acesso-da-pessoa")).toBeVisible();
  // Setas trocam de aba.
  await gaveta.getByRole("tab", { name: "Dados" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(gaveta.getByRole("tab", { name: "Cargos" })).toHaveAttribute("aria-selected", "true");
  const opcoes = await gaveta.getByLabel("Dar cargo a Teste caixa").locator("option").allTextContents();
  // O sócio gerente dá os cargos que não são de sócio; cargo de sócio, só o sócio investidor dá (responsável, 18/12/2026).
  expect(opcoes).not.toContain("Sócio investidor");
  expect(opcoes).not.toContain("Sócio gerente");
  expect(opcoes).not.toContain("Programador"); // só o sócio investidor e o programador dão (18/12/2026)
  expect(opcoes).toContain("Gerente");
  expect(opcoes).not.toContain("Caixa"); // já tem
  await page.keyboard.press("ArrowRight");
  await expect(gaveta.getByRole("tab", { name: "Acesso" })).toHaveAttribute("aria-selected", "true");
  await expect(gaveta.getByRole("button", { name: "Desligar" })).toBeVisible();
  // Com a gaveta aberta, o "Novo funcionário" deixa de ser o laranja.
  await expect(page.getByRole("button", { name: "Novo funcionário" })).not.toHaveClass(/erp-botao--primario/);
  await page.keyboard.press("Escape");
  await expect(gaveta).toHaveCount(0);
  await expect(nome).toBeFocused();
  await expect(page.getByRole("button", { name: "Novo funcionário" })).toHaveClass(/erp-botao--primario/);

  // Sócio investidor: o sócio gerente só lê (QUEM_ATRIBUI); o servidor recusaria de todo jeito.
  await page.getByTestId("linha-dono").click();
  await gaveta.getByRole("tab", { name: "Cargos" }).click();
  await expect(gaveta.getByText("Seu cargo não mexe nesta pessoa")).toBeVisible();
  await expect(gaveta.getByRole("button", { name: /^Tirar/ })).toHaveCount(0);
  await expect(gaveta.getByRole("button", { name: "Desligar" })).toHaveCount(0);
  await gaveta.getByRole("tab", { name: "Acesso" }).click();
  await expect(gaveta.getByTestId("segundo-fator-da-pessoa")).toBeVisible();
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();

  // A própria pessoa: não mexe nos próprios cargos.
  await page.getByTestId("linha-gerente.geral").click();
  await gaveta.getByRole("tab", { name: "Cargos" }).click();
  await expect(gaveta.getByText("Você não muda os seus próprios cargos")).toBeVisible();
  await expect(gaveta.getByRole("button", { name: "Desligar" })).toHaveCount(0);
});

test("administrador: o cargo de sócio não aparece no cadastro nem em Dar cargo, e quem é sócio fica só para ler (H11 da decisão 0069)", async ({ page }) => {
  await entrar(page, "administrador", true);
  await abrirFuncionarios(page);
  // Novo funcionário: os cargos que o administrador dá, sem os de sócio.
  await page.getByRole("button", { name: "Novo funcionário" }).click();
  await expect(page.getByTestId("janela-funcionario")).toBeVisible();
  const doCadastro = await page.getByLabel("Cargo", { exact: true }).locator("option").allTextContents();
  for (const nao of ["Sócio investidor", "Sócio gerente", "Programador"]) expect(doCadastro).not.toContain(nao);
  for (const sim of ["Administrador", "Gerente", "Financeiro", "Atendente"]) expect(doCadastro).toContain(sim);
  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByTestId("janela-funcionario")).toHaveCount(0);

  // Dar cargo a quem já trabalha aqui: também sem os de sócio.
  await page.getByTestId("linha-caixa").click();
  const gaveta = page.getByTestId("gaveta-da-pessoa");
  await gaveta.getByRole("tab", { name: "Cargos" }).click();
  const paraDar = await gaveta.getByLabel("Dar cargo a Teste caixa").locator("option").allTextContents();
  for (const nao of ["Sócio investidor", "Sócio gerente", "Programador"]) expect(paraDar).not.toContain(nao);
  expect(paraDar).toContain("Gerente");
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();

  // O sócio gerente e o programador: o administrador não tira cargo nem desliga (o servidor recusaria de todo jeito).
  for (const linha of ["linha-gerente.geral", "linha-programador"]) {
    await page.getByTestId(linha).click();
    await gaveta.getByRole("tab", { name: "Cargos" }).click();
    await expect(gaveta.getByText("Seu cargo não mexe nesta pessoa"), linha).toBeVisible();
    await expect(gaveta.getByRole("button", { name: /^Tirar/ })).toHaveCount(0);
    await expect(gaveta.getByRole("button", { name: "Desligar" })).toHaveCount(0);
    await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();
  }
});

test("programador (18/12/2026): dá todos os cargos, inclusive os de sócio e o de programador; mexe em quem é sócio; não mexe em si mesmo", async ({ page }) => {
  await entrar(page, "programador", true);
  await abrirFuncionarios(page);
  // Novo funcionário: todos os cargos, inclusive os de sócio e o de programador.
  await page.getByRole("button", { name: "Novo funcionário" }).click();
  await expect(page.getByTestId("janela-funcionario")).toBeVisible();
  const doCadastro = await page.getByLabel("Cargo", { exact: true }).locator("option").allTextContents();
  for (const sim of ["Sócio investidor", "Sócio gerente", "Programador", "Administrador", "Gerente", "Caixa"]) expect(doCadastro).toContain(sim);
  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByTestId("janela-funcionario")).toHaveCount(0);

  // Dar cargo a quem já trabalha aqui: os de sócio e o de programador aparecem.
  await page.getByTestId("linha-caixa").click();
  const gaveta = page.getByTestId("gaveta-da-pessoa");
  await gaveta.getByRole("tab", { name: "Cargos" }).click();
  const paraDar = await gaveta.getByLabel("Dar cargo a Teste caixa").locator("option").allTextContents();
  for (const sim of ["Sócio investidor", "Sócio gerente", "Programador"]) expect(paraDar).toContain(sim);
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();

  // O sócio gerente: o programador alcança (tira cargo e desliga).
  await page.getByTestId("linha-gerente.geral").click();
  await gaveta.getByRole("tab", { name: "Cargos" }).click();
  await expect(gaveta.getByText("Seu cargo não mexe nesta pessoa")).toHaveCount(0);
  await expect(gaveta.getByRole("button", { name: /^Tirar/ }).first()).toBeVisible();
  await expect(gaveta.getByRole("button", { name: "Desligar" })).toBeVisible();
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();

  // Ele mesmo: só para ler (ninguém mexe nos próprios cargos nem se desliga).
  await page.getByTestId("linha-programador").click();
  await gaveta.getByRole("tab", { name: "Cargos" }).click();
  await expect(gaveta.getByRole("button", { name: /^Tirar/ })).toHaveCount(0);
  await expect(gaveta.getByRole("button", { name: "Desligar" })).toHaveCount(0);
  await semEstouroDeLargura(page);
});

test("programador (19/12/2026): Definir nova senha na gaveta da pessoa (aba Acesso); a pessoa entra com a provisória e cria a dela; o sócio gerente não tem o botão", async ({ page, browser }) => {
  await entrar(page, "programador", true);
  const login = `senha.tela.${Date.now() % 1_000_000}`;
  const nome = `Pessoa Senha Tela ${login.slice(-6)}`;
  const criada = await page.request.post("/api/usuarios", { data: { nome, login, senha: SENHA, cargo: "atendente", cpf: cpfFicticio() } });
  expect(criada.status()).toBe(201);
  await abrirFuncionarios(page);
  await page.getByRole("searchbox", { name: /Buscar funcionário/ }).fill(login);
  await page.getByTestId(`linha-${login}`).click();
  const gaveta = page.getByTestId("gaveta-da-pessoa");
  await gaveta.getByRole("tab", { name: "Acesso" }).click();
  const secao = gaveta.getByTestId("nova-senha-da-pessoa");
  await expect(secao).toBeVisible();
  // Pede confirmação; Cancelar não faz nada.
  await secao.getByRole("button", { name: "Definir nova senha" }).click();
  await expect(secao.getByRole("alertdialog", { name: "Confirmar a senha nova" })).toContainText("sai de todos os aparelhos");
  await secao.getByRole("button", { name: "Cancelar" }).click();
  await expect(secao.getByTestId("senha-provisoria")).toHaveCount(0);
  await secao.getByRole("button", { name: "Definir nova senha" }).click();
  await secao.getByRole("button", { name: `Sim, definir nova senha de ${nome}` }).click();
  const provisoria = (await secao.getByTestId("senha-provisoria").innerText()).trim();
  expect(provisoria).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  await expect(secao).toContainText("aparece só agora");
  await semEstouroDeLargura(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await semEstouroDeLargura(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  // Fechada e aberta de novo, a gaveta não mostra mais a senha.
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();
  await page.getByTestId(`linha-${login}`).click();
  await gaveta.getByRole("tab", { name: "Acesso" }).click();
  await expect(gaveta.getByTestId("senha-provisoria")).toHaveCount(0);

  // A pessoa entra com a provisória: a tela pede a senha nova; com as duas iguais, entra.
  const outra = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await outra.goto("/entrar");
  await outra.getByLabel("Usuário").fill(login);
  await outra.getByLabel("Senha").fill(provisoria);
  await outra.getByRole("button", { name: "Entrar" }).click();
  const criar = outra.getByRole("form", { name: "Criar a sua senha" });
  await expect(criar).toContainText("senha provisória");
  await criar.getByLabel("Sua senha nova").fill("minha-senha-nova-da-tela");
  await criar.getByLabel("Repita a senha nova").fill("outra-coisa-qualquer");
  await criar.getByRole("button", { name: "Salvar a senha e entrar" }).click();
  await expect(criar.getByText("As duas senhas novas não são iguais")).toBeVisible();
  await criar.getByLabel("Repita a senha nova").fill("minha-senha-nova-da-tela");
  await criar.getByRole("button", { name: "Salvar a senha e entrar" }).click();
  await aguardarInicio(outra);
  await semEstouroDeLargura(outra);
  await outra.context().close();

  // O sócio gerente não tem o botão (só o sócio investidor e o programador; o servidor também recusa).
  await entrar(page, "gerente.geral", true);
  await abrirFuncionarios(page);
  await page.getByRole("searchbox", { name: /Buscar funcionário/ }).fill(login);
  await page.getByTestId(`linha-${login}`).click();
  await gaveta.getByRole("tab", { name: "Acesso" }).click();
  await expect(gaveta.getByTestId("nova-senha-da-pessoa")).toHaveCount(0);
});

test("sócio investidor em quarentena (decisão 0011, H5 e H7): a gaveta não mostra o que o servidor recusaria", async ({ page }) => {
  // A conta nova de sócio investidor, criada pelo programador, nasce na quarentena de 24 h.
  await entrar(page, "programador", true);
  const login = `quarentena.tela.${Date.now() % 1_000_000}`;
  const criada = await page.request.post("/api/usuarios", { data: { nome: `Sócio Quarentena ${login.slice(-6)}`, login, senha: SENHA, cargo: "dono", cpf: cpfFicticio() } });
  expect(criada.status()).toBe(201);
  const { id } = (await criada.json()) as { id: number };
  await entrar(page, login, true);
  await abrirFuncionarios(page);
  const gaveta = page.getByTestId("gaveta-da-pessoa");
  const frase = "Até completar 24 horas, você não mexe em quem é sócio ou Programador.";

  // Novo funcionário: o cargo de Programador não aparece (o servidor recusa dar na quarentena); os de sócio, sim.
  await page.getByRole("button", { name: "Novo funcionário" }).click();
  const doCadastro = await page.getByLabel("Cargo", { exact: true }).locator("option").allTextContents();
  expect(doCadastro).not.toContain("Programador");
  for (const sim of ["Sócio investidor", "Sócio gerente", "Caixa"]) expect(doCadastro).toContain(sim);
  await page.getByRole("button", { name: "Cancelar" }).click();

  // Quem é sócio (o sócio gerente, o sócio investidor) ou Programador: só para ler, com a frase da quarentena.
  for (const alvo of ["gerente.geral", "dono", "programador"]) {
    await page.getByTestId(`linha-${alvo}`).click();
    await gaveta.getByRole("tab", { name: "Cargos" }).click();
    await expect(gaveta.getByRole("button", { name: /^Tirar/ }), alvo).toHaveCount(0);
    await expect(gaveta.getByRole("button", { name: "Dar cargo" }), alvo).toHaveCount(0);
    await expect(gaveta.getByRole("button", { name: "Desligar" }), alvo).toHaveCount(0);
    await expect(gaveta.getByText(frase).first(), alvo).toBeVisible();
    await gaveta.getByRole("tab", { name: "Acesso" }).click();
    await expect(gaveta.getByRole("button", { name: "Definir código" }), alvo).toHaveCount(0);
    await expect(gaveta.getByRole("button", { name: "Reiniciar segundo fator" }), alvo).toHaveCount(0);
    await expect(gaveta.getByTestId("nova-senha-da-pessoa"), alvo).toHaveCount(0);
    await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();
  }

  // Os outros: dar e tirar cargo e desligar continuam; o cargo de Programador não aparece; a senha nova, para ninguém.
  await page.getByTestId("linha-caixa").click();
  await gaveta.getByRole("tab", { name: "Cargos" }).click();
  await expect(gaveta.getByRole("button", { name: /^Tirar/ }).first()).toBeVisible();
  await expect(gaveta.getByRole("button", { name: "Desligar" })).toBeVisible();
  const paraDar = await gaveta.getByLabel("Dar cargo a Teste caixa").locator("option").allTextContents();
  expect(paraDar).not.toContain("Programador");
  expect(paraDar).toContain("Sócio gerente");
  await gaveta.getByRole("tab", { name: "Acesso" }).click();
  await expect(gaveta.getByTestId("nova-senha-da-pessoa")).toHaveCount(0);
  await expect(gaveta.getByTestId("senha-na-quarentena")).toContainText("você não define senha nova para ninguém");
  await semEstouroDeLargura(page);
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();

  // A conta sai (o programador desliga; nada é apagado), para não ficar um sócio investidor a mais nos outros testes.
  await entrar(page, "programador", true);
  expect((await page.request.post(`/api/usuarios/${id}/desligar`)).status()).toBe(200);
});

test("desconto de funcionário (decisão 0062): coluna e selo; o sócio gerente liga e desliga na gaveta; não muda o próprio", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await abrirFuncionarios(page);
  await expect(page.getByRole("columnheader", { name: /^Desconto/ })).toBeVisible();
  // O padrão: "sim" para todos, menos o contador externo.
  await expect(page.getByTestId("linha-caixa")).toContainText("Com desconto");
  await expect(page.getByTestId("linha-contador")).toContainText("Sem desconto");

  await page.getByTestId("linha-caixa").click();
  const gaveta = page.getByTestId("gaveta-da-pessoa");
  const chave = gaveta.getByTestId("chave-do-desconto");
  await expect(chave).toBeVisible();
  await expect(chave).toContainText("Vale no caixa e na loja online.");
  const interruptor = chave.getByRole("switch", { name: "Desconto de funcionário de Teste caixa" });
  await expect(interruptor).toHaveAttribute("aria-checked", "true");
  // Foto da gaveta parada (depois da animação de entrada), para conferir o visual.
  await page.waitForTimeout(600);
  await gaveta.screenshot({ path: join(import.meta.dirname, "..", "test-results", "telas", "desconto-funcionario-gaveta.png") });
  await interruptor.click();
  await expect(chave.locator(".erp-aviso")).toContainText("Vale na hora");
  await expect(interruptor).toHaveAttribute("aria-checked", "false");
  await expect(chave.getByTestId("origem-do-desconto")).toContainText("Desligado por Teste gerente geral");
  await expect(page.getByTestId("linha-caixa")).toContainText("Sem desconto");
  // Ligar de novo (deixa a semente como estava para as outras telas).
  await interruptor.click();
  await expect(interruptor).toHaveAttribute("aria-checked", "true");
  await expect(chave.getByTestId("origem-do-desconto")).toContainText("Ligado por Teste gerente geral");
  await expect(page.getByTestId("linha-caixa")).toContainText("Com desconto");
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();

  // O contador externo (migração 0084): "não", desabilitado, com a explicação (nem o sócio gerente liga).
  await page.getByTestId("linha-contador").click();
  const doContador = gaveta.getByTestId("chave-do-desconto");
  const interruptorDoContador = doContador.getByRole("switch", { name: /^Desconto de funcionário de / });
  await expect(interruptorDoContador).toHaveAttribute("aria-checked", "false");
  await expect(interruptorDoContador).toBeDisabled();
  await expect(doContador.getByTestId("desconto-do-contador")).toHaveText(
    'O contador externo não tem desconto de funcionário, mesmo com outro cargo: ele é terceirizado, não é da empresa. Por isso a chave fica em "não" e não pode ser ligada.',
  );
  await expect(doContador.getByTestId("origem-do-desconto")).toHaveCount(0);
  await page.waitForTimeout(600);
  await gaveta.screenshot({ path: join(import.meta.dirname, "..", "test-results", "telas", "desconto-funcionario-contador.png") });
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();

  // A própria pessoa: só leitura.
  await page.getByTestId("linha-gerente.geral").click();
  await expect(gaveta.getByTestId("chave-do-desconto")).toContainText("Ninguém muda o próprio desconto");
  await expect(gaveta.getByRole("switch")).toHaveCount(0);
  await semEstouroDeLargura(page);
});

test("desconto de funcionário: o gerente (não sócio) e o supervisor só leem; no celular, o selo no cartão", async ({ page }) => {
  for (const login of ["gerente", "supervisor"]) {
    await entrar(page, login);
    await abrirFuncionarios(page);
    await expect(page.getByTestId("linha-caixa")).toContainText("Com desconto");
    await page.getByTestId("linha-caixa").click();
    const chave = page.getByTestId("gaveta-da-pessoa").getByTestId("chave-do-desconto");
    await expect(chave).toContainText("Com desconto");
    await expect(chave).toContainText("Só leitura: quem muda é");
    await expect(chave.getByRole("switch")).toHaveCount(0);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await abrirFuncionarios(page);
  const cartoes = page.getByRole("list", { name: "Funcionários" });
  await expect(cartoes.getByTestId("linha-contador")).toContainText("Sem desconto");
  await expect(cartoes.getByTestId("linha-caixa")).toContainText("Com desconto");
  // Quem só lê também vê por que o contador está sem desconto.
  await cartoes.getByTestId("linha-contador").click();
  await expect(page.getByTestId("gaveta-da-pessoa").getByTestId("desconto-do-contador")).toContainText("O contador externo não tem desconto de funcionário");
  await semEstouroDeLargura(page);
});

test("aba Cargos: a tabela Pode / Não pode é a matriz de permissoes.ts, com o link próprio", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await abrirFuncionarios(page);
  await page.getByRole("tab", { name: "Cargos" }).click();
  await expect(page).toHaveURL(/\?aba=cargos$/);
  await expect(page.getByRole("heading", { name: "Permissões por cargo" })).toBeVisible();
  // Na aba Cargos não há "Novo funcionário".
  await expect(page.getByRole("button", { name: "Novo funcionário" })).toHaveCount(0);

  // Os cabeçalhos são os nomes de exibição, na ordem da matriz.
  const cabecas = await page.getByTestId("tabela-de-cargos").locator("thead th[data-cargo]").allTextContents();
  expect(cabecas.map((c) => c.trim())).toEqual(CARGOS.map((c) => NOME_DO_CARGO[c]));

  const lida = await lerTabelaDeCargos(page);
  // Toda ação da matriz aparece (e nenhuma a mais), cada célula igual a PERMISSOES.
  expect(Object.keys(lida).filter((k) => !k.startsWith("dar:")).sort()).toEqual([...ACOES].sort());
  for (const a of ACOES) for (const c of CARGOS) expect(lida[a]![NOME_DO_CARGO[c]], `${NOME_DO_CARGO[c]} / ${a}`).toBe(palavra((PERMISSOES[c] as readonly string[]).includes(a)));
  // Quem dá cada cargo é o QUEM_ATRIBUI.
  for (const alvo of CARGOS) for (const c of CARGOS) expect(lida[`dar:${alvo}`]![NOME_DO_CARGO[c]], `${c} dá ${alvo}`).toBe(palavra(QUEM_ATRIBUI[c as Cargo].includes(alvo)));

  // As frases são simples (nada de código interno à vista).
  const frases = await page.getByTestId("tabela-de-cargos").locator("tbody tr[data-acao] th").allTextContents();
  for (const f of frases) expect(f).not.toMatch(/[a-z]+[._][a-z]+/);
  await expect(page.locator('tr[data-acao="pagamento.marcar_pago"] th')).toContainText("Marcar um pedido como pago");

  // Busca na tabela e Colunas (esconder um cargo).
  await page.getByRole("searchbox", { name: "Buscar o que a pessoa pode fazer" }).fill("marcar pago");
  await expect(page.locator("tbody tr[data-acao]")).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Buscar o que a pessoa pode fazer" }).fill("como pago");
  await expect(page.locator("tbody tr[data-acao]")).toHaveCount(1);
  await expect(page.locator('tbody tr[data-acao="pagamento.marcar_pago"]')).toHaveCount(1);
  await page.getByRole("searchbox", { name: "Buscar o que a pessoa pode fazer" }).fill("");
  await page.getByRole("button", { name: "Colunas" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Motoboy próprio" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("tabela-de-cargos").locator('thead th[data-cargo="motoboy"]')).toHaveCount(0);

  // O link com ?aba=cargos abre direto nela.
  await abrirFuncionarios(page, "/funcionarios?aba=cargos");
  await expect(page.getByRole("tab", { name: "Cargos" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("tabela-de-cargos")).toBeVisible();
  await semEstouroDeLargura(page);
});

test("supervisor vê a lista e os cargos, mas não cadastra, não dá cargo e não desliga", async ({ page }) => {
  await entrar(page, "supervisor");
  await abrirFuncionarios(page);
  await expect(page.getByTestId("linha-caixa")).toBeVisible();
  await expect(page.getByRole("button", { name: "Novo funcionário" })).toHaveCount(0);
  // Último acesso é dado de auditoria (auditoria.ver): o supervisor não vê a coluna nem o campo, e o servidor manda null.
  await expect(page.getByRole("columnheader", { name: /Último acesso/ })).toHaveCount(0);
  await expect(page.getByTestId("ultimo-acesso")).toHaveCount(0);
  const daApi = (await (await page.request.get("/api/usuarios")).json()) as { ultimoAcesso: string | null }[];
  expect(daApi.length).toBeGreaterThan(1);
  expect(daApi.every((u) => u.ultimoAcesso === null)).toBe(true);
  // Não é sócio: não vê a coluna do segundo fator.
  await page.getByRole("button", { name: "Colunas" }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: "Código da cozinha" })).toBeVisible();
  await expect(page.getByRole("menuitemcheckbox", { name: "Segundo fator" })).toHaveCount(0);
  await expect(page.getByRole("menuitemcheckbox", { name: "Último acesso" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByTestId("linha-caixa").click();
  const gaveta = page.getByTestId("gaveta-da-pessoa");
  await expect(gaveta.getByTestId("ultimo-acesso-da-pessoa")).toHaveCount(0);
  await expect(gaveta.getByRole("tabpanel")).not.toContainText("Último acesso");
  await gaveta.getByRole("tab", { name: "Cargos" }).click();
  await expect(gaveta.getByRole("button", { name: /^Tirar|^Dar cargo/ })).toHaveCount(0);
  await expect(gaveta.getByRole("button", { name: "Desligar" })).toHaveCount(0);
  await gaveta.getByRole("tab", { name: "Acesso" }).click();
  await expect(gaveta.getByRole("button", { name: "Definir código" })).toHaveCount(0);
  await expect(gaveta.getByRole("button", { name: "Reiniciar segundo fator" })).toHaveCount(0);
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();
  await page.getByRole("tab", { name: "Cargos" }).click();
  await expect(page.getByTestId("tabela-de-cargos")).toBeVisible();
});

test("cargo sem permissão é recusado e a página não leva a tabela nem a lista", async ({ page }) => {
  for (const cargo of ["caixa", "atendente", "cozinheira"]) {
    await entrar(page, cargo);
    const resposta = await page.goto("/funcionarios?aba=cargos");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    const html = (await resposta!.text()) + (await page.content());
    expect(html).not.toContain("pagamento.marcar_pago");
    expect(html).not.toContain("Permissões por cargo");
    // A API também recusa.
    expect((await page.request.get("/api/usuarios")).status()).toBe(403);
  }
});

test("o que vai para o navegador: só o resumo da pessoa, sem senha, segredo, IP ou aparelho", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  const lista = page.waitForResponse((r) => r.url().endsWith("/api/usuarios") && r.request().method() === "GET");
  const resposta = await page.goto("/funcionarios");
  const corpo = (await (await lista).json()) as Record<string, unknown>[];
  // Decisão 0063: a matrícula para todos; o CPF só mascarado e só de quem o sócio gerente pode mexer (nunca de quem é
  // sócio, nem o dele: cargo de sócio só o sócio investidor dá, 18/12/2026).
  for (const u of corpo) {
    expect(Object.keys(u).filter((k) => k !== "cpf").sort()).toEqual(["ativo", "cargos", "codigoBloqueado", "codigoDefinido", "desconto", "id", "login", "matricula", "nome", "segundoFatorConfigurado", "ultimoAcesso"]);
    if ("cpf" in u) expect(Object.keys(u.cpf as object).sort()).toEqual(["mascarado", "situacao"]);
    // A chave do desconto (decisão 0062): só sim ou não, de onde veio, quando, o nome de quem mudou e se é o contador
    // externo (migração 0084, que nunca tem o desconto).
    expect(Object.keys(u.desconto as object).sort()).toEqual(["contadorExterno", "ligado", "mudadoEm", "mudadoPor", "origem"]);
  }
  expect(corpo.find((u) => u.login === "dono")).not.toHaveProperty("cpf");
  expect(corpo.find((u) => u.login === "gerente.geral")).not.toHaveProperty("cpf");
  expect(corpo.find((u) => u.login === "programador")).not.toHaveProperty("cpf");
  expect(corpo.find((u) => u.login === "caixa")).toHaveProperty("cpf");
  const html = (await resposta!.text()) + JSON.stringify(corpo);
  for (const proibido of ["senha_hash", "totp", "codigo_hash", "argon2", "127.0.0.1", "HeadlessChrome", "cpf_resumo", "cpf_cifrado", '"v1.']) expect(html).not.toContain(proibido);
});

test("estados: carregando e erro com Tentar de novo", async ({ page }) => {
  await entrar(page, "gerente");
  let falhar = true;
  await page.route("**/api/usuarios", async (rota) => {
    if (falhar) return rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste ao carregar." }) });
    await new Promise((r) => setTimeout(r, 1200));
    return rota.continue();
  });
  await abrirFuncionarios(page);
  await expect(page.getByTestId("lista-erro")).toContainText("Falha de teste ao carregar.");
  falhar = false;
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByTestId("linha-caixa")).toBeVisible();
  await abrirFuncionarios(page);
  await expect(page.getByTestId("lista-carregando")).toBeVisible();
  await expect(page.getByTestId("linha-caixa")).toBeVisible();
  await page.unroute("**/api/usuarios");
});

test("celular (390 px): cartões, + flutuante, folha de baixo e a aba Cargos por cargo", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "gerente");
  await abrirFuncionarios(page);
  const cartoes = page.getByRole("list", { name: "Funcionários" });
  const caixa = cartoes.getByTestId("linha-caixa");
  await expect(caixa).toContainText("Teste caixa");
  await expect(caixa.getByTestId("cargos-da-pessoa")).toHaveText("Caixa");
  await expect(caixa).toContainText("Ativo");
  await expect(page.getByRole("button", { name: "Novo funcionário" })).toBeVisible(); // o "+"
  await caixa.getByRole("button", { name: "Abrir Teste caixa" }).click();
  const gaveta = page.getByTestId("gaveta-da-pessoa");
  await expect(gaveta).toBeVisible();
  // Folha de baixo: encostada no pé da tela.
  const caixaDaGaveta = (await gaveta.boundingBox())!;
  expect(Math.round(caixaDaGaveta.y + caixaDaGaveta.height)).toBeGreaterThanOrEqual(843);
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();
  await semEstouroDeLargura(page);

  await page.getByRole("tab", { name: "Cargos" }).click();
  const cargos = page.getByRole("tablist", { name: "Cargo" });
  await cargos.getByRole("tab", { name: "Caixa", exact: true }).click();
  const lista = page.getByTestId("permissoes-do-cargo");
  await expect(lista.locator('li[data-acao="pagamento.marcar_pago"]')).toContainText(palavra(PERMISSOES.caixa.includes("pagamento.marcar_pago")));
  await cargos.getByRole("tab", { name: "Sócio investidor", exact: true }).click();
  await expect(lista.locator('li[data-acao="pagamento.marcar_pago"]')).toContainText(palavra(PERMISSOES.dono.includes("pagamento.marcar_pago")));
  await expect(lista.locator('li[data-acao="faturamento.ver"]')).toContainText(palavra(PERMISSOES.dono.includes("faturamento.ver")));
  await semEstouroDeLargura(page);
});
