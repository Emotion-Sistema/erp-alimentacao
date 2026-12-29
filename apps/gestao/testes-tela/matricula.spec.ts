import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { cpfFicticio, cpfFormatado, formatarMatricula } from "../../../packages/dominio/src/matricula-comum";
import { abrirConta, consultar, entrar, SENHA, semEstouroDeLargura, sql } from "./ajudas";

// Matrícula e CPF do funcionário (decisão 0063), no visual Balcão:
// - Entrar: "Matrícula ou usuário" (a senha continua); a matrícula no alto, ao lado do nome, na conta e em Minha conta;
// - Funcionários: coluna Matrícula e busca por ela; Novo funcionário com CPF; CPF mascarado na gaveta e "Mostrar CPF";
//   "CPF pendente" (selo e aviso) para quem é de antes; a volta de uma pessoa desligada com a mesma matrícula, com a
//   situação da chave "Desconto de funcionário" na confirmação e no aviso de sucesso (hipótese H11 da decisão 0063);
// - o supervisor vê a matrícula e nada do CPF.
// Só dados fictícios: CPFs gerados ao acaso (não há faixa reservada para teste, então podem coincidir com o de alguém;
// ficam só no banco de teste, que é apagado).

test.describe.configure({ mode: "serial" });

const PASTA = join(import.meta.dirname, "..", "test-results", "matricula");
const TAMANHOS = [
  { nome: "celular", width: 390, height: 844 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "computador", width: 1440, height: 900 },
] as const;
async function retrato(page: Page, nome: string) {
  mkdirSync(PASTA, { recursive: true });
  await page.screenshot({ path: join(PASTA, `${nome}.png`), fullPage: false });
}

const matriculaDe = (login: string) => Number(consultar(`SELECT matricula FROM usuario WHERE login = '${login}'`));
const marca = Date.now().toString(36);

async function abrirFuncionarios(page: Page) {
  await page.goto("/funcionarios");
  await expect(page.getByRole("heading", { level: 1, name: "Funcionários" })).toBeAttached();
  await expect(page.getByRole("table", { name: "Funcionários" }).or(page.locator(".lp-cartoes"))).toBeVisible();
}

test("entrar pela matrícula: a senha continua; a matrícula aparece no alto, na conta e em Minha conta", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const mat = formatarMatricula(matriculaDe("caixa"));
  await page.goto("/entrar");
  await expect(page.getByLabel("Matrícula ou usuário")).toBeVisible();
  await expect(page.getByText("Use a sua matrícula (ou o usuário)")).toBeVisible();
  // Senha errada pela matrícula: a mesma mensagem de sempre.
  await page.getByLabel("Matrícula ou usuário").fill(mat);
  await page.getByLabel("Senha").fill("senha-errada-de-proposito");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByText("Usuário ou senha incorretos.")).toBeVisible();
  await retrato(page, "entrar-erro-computador");
  // Sem os zeros da frente também entra.
  await page.getByLabel("Matrícula ou usuário").fill(String(Number(mat)));
  await page.getByLabel("Senha").fill(SENHA);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/entrar"));
  await expect(page.getByTestId("matricula-da-pessoa")).toHaveText(`Matrícula ${mat}`);
  await expect(page.getByTestId("nome-da-pessoa")).toHaveText("Teste caixa");
  await semEstouroDeLargura(page);
  await retrato(page, "topo-computador");
  await page.goto("/minha-conta");
  await expect(page.getByTestId("minha-matricula")).toHaveText(mat);
  await retrato(page, "minha-conta-computador");
  // No celular o nome sai do alto (cabe o cargo); a matrícula fica na conta.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByTestId("matricula-da-pessoa")).toBeHidden();
  await abrirConta(page);
  await expect(page.getByTestId("matricula-na-conta")).toHaveText(`Matrícula ${mat}`);
  await semEstouroDeLargura(page);
  await retrato(page, "conta-celular");
});

test("Funcionários: coluna e busca pela matrícula; novo funcionário com CPF; CPF mascarado e Mostrar CPF", async ({ page }) => {
  await entrar(page, "administrador", true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await abrirFuncionarios(page);
  const caixa = matriculaDe("caixa");
  await expect(page.getByRole("columnheader", { name: /^Matrícula/ })).toBeVisible();
  await expect(page.getByTestId("linha-caixa").getByTestId("matricula")).toHaveText(formatarMatricula(caixa));
  // Busca pela matrícula, com ou sem zeros.
  for (const termo of [formatarMatricula(caixa), String(caixa)]) {
    await page.getByRole("searchbox", { name: /Buscar funcionário/ }).fill(termo);
    await expect(page.getByTestId("linha-caixa")).toBeVisible();
    await expect(page.locator('tbody [data-testid^="linha-"]')).toHaveCount(1);
  }
  await page.getByRole("searchbox", { name: /Buscar funcionário/ }).fill("");

  // Cadastro: CPF obrigatório e válido.
  const cpf = cpfFicticio();
  const login = `mat.tela.${marca}`;
  await page.getByRole("button", { name: "Novo funcionário" }).click();
  const janela = page.getByTestId("janela-funcionario");
  await janela.getByLabel("Nome", { exact: true }).fill("Pessoa Matrícula Tela");
  await janela.getByLabel("Usuário (para entrar)").fill(login);
  await janela.getByLabel("Senha inicial").fill("uma-senha-longa-123");
  await janela.getByLabel("CPF", { exact: true }).fill("123.456.789-00");
  await janela.getByRole("button", { name: "Criar funcionário" }).click();
  await expect(janela.getByText("CPF inválido")).toBeVisible();
  await janela.getByLabel("CPF", { exact: true }).fill(cpfFormatado(cpf));
  await retrato(page, "novo-funcionario-computador");
  await janela.getByRole("button", { name: "Criar funcionário" }).click();
  // Lê a matrícula no banco só depois de a tela confirmar que criou. Lida logo depois do clique, a pessoa às vezes
  // ainda não existia (vinha 0) e o teste esperava "Matrícula 0000" enquanto a tela mostrava a de verdade.
  await expect(page.getByText(/Funcionário criado\. Matrícula \d+\./)).toBeVisible();
  const nova = matriculaDe(login);
  expect(nova).toBeGreaterThan(0);
  await expect(page.getByText(`Funcionário criado. Matrícula ${formatarMatricula(nova)}.`)).toBeVisible();

  // Gaveta: matrícula, CPF mascarado; Mostrar CPF mostra inteiro e Esconder volta.
  const linha = page.getByTestId(`linha-${login}`);
  await expect(linha.getByTestId("matricula")).toHaveText(formatarMatricula(nova));
  await expect(page.locator("tbody")).not.toContainText(cpf.slice(3, 9));
  await linha.click();
  const gaveta = page.getByTestId("gaveta-da-pessoa");
  await expect(gaveta.getByTestId("matricula-da-pessoa-na-gaveta")).toHaveText(formatarMatricula(nova));
  const mostrado = gaveta.getByTestId("cpf-mostrado");
  await expect(mostrado).toHaveText(`***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`);
  await retrato(page, "gaveta-cpf-mascarado-computador");
  await gaveta.getByRole("button", { name: "Mostrar CPF" }).click();
  await expect(mostrado).toHaveText(cpfFormatado(cpf));
  await gaveta.getByRole("button", { name: "Esconder" }).click();
  await expect(mostrado).toHaveText(`***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`);
  // Corrigir o CPF.
  const outro = cpfFicticio();
  await gaveta.getByLabel(/Corrigir o CPF de/).fill(cpfFormatado(outro));
  await gaveta.getByRole("button", { name: "Corrigir CPF" }).click();
  await expect(gaveta.getByText("CPF corrigido.")).toBeVisible();
  await expect(mostrado).toHaveText(`***.${outro.slice(3, 6)}.${outro.slice(6, 9)}-**`);
  await semEstouroDeLargura(page);
  await page.keyboard.press("Escape");
});

test("quem é de antes fica com CPF pendente (selo e aviso) até a gestão informar", async ({ page }) => {
  // Como quem existia antes da migração 0081: direto no banco, sem CPF.
  const login = `antiga.tela.${marca}`;
  sql(`INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Antiga Tela', '${login}', NULL);
       INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) SELECT id, 'auxiliar_cozinha', (SELECT min(id) FROM unidade) FROM usuario WHERE login = '${login}';`);
  await entrar(page, "gerente");
  for (const t of TAMANHOS) {
    await page.setViewportSize({ width: t.width, height: t.height });
    await abrirFuncionarios(page);
    await expect(page.getByTestId("aviso-cpf-pendente")).toContainText("sem CPF");
    await semEstouroDeLargura(page);
    await retrato(page, `cpf-pendente-${t.nome}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await abrirFuncionarios(page);
  const linha = page.getByTestId(`linha-${login}`);
  await expect(linha.getByTestId("situacao-da-pessoa")).toContainText("CPF pendente");
  await linha.click();
  const gaveta = page.getByTestId("gaveta-da-pessoa");
  await expect(gaveta.getByTestId("cpf-da-pessoa")).toContainText("CPF pendente");
  await gaveta.getByLabel(/Informar o CPF de/).fill(cpfFicticio());
  // A lista que a tela recarrega depois de informar: o aviso é conferido contra ELA, e não contra uma contagem de antes
  // (outros testes, em paralelo, criam e resolvem gente sem CPF no mesmo banco a qualquer momento).
  const recarga = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/usuarios" && r.request().method() === "GET");
  await gaveta.getByRole("button", { name: "Informar CPF" }).click();
  await expect(gaveta.getByText("CPF informado.")).toBeVisible();
  const lista = (await (await recarga).json()) as { login: string; ativo: boolean; cpf?: { situacao: string } }[];
  expect(lista.find((u) => u.login === login)?.cpf?.situacao).toBe("informado");
  await page.keyboard.press("Escape");
  await expect(linha.getByTestId("situacao-da-pessoa")).toHaveText("Ativo");
  // O aviso mostra exatamente as pessoas ativas pendentes da lista que a tela recebeu (some quando não há nenhuma).
  const pendentes = lista.filter((u) => u.ativo && !!u.cpf && u.cpf.situacao !== "informado").length;
  if (pendentes === 0) await expect(page.getByTestId("aviso-cpf-pendente")).toHaveCount(0);
  else await expect(page.getByTestId("aviso-cpf-pendente")).toContainText(`${pendentes} ${pendentes === 1 ? "pessoa ativa está" : "pessoas ativas estão"} sem CPF`);
});

test("readmissão: o mesmo CPF de uma pessoa desligada avisa que ela já existe e a traz de volta com a mesma matrícula", async ({ page }) => {
  await entrar(page, "gerente");
  await page.setViewportSize({ width: 390, height: 844 });
  const cpf = cpfFicticio();
  const login = `volta.tela.${marca}`;
  const r = await page.request.post("/api/usuarios", { data: { nome: "Pessoa Que Volta", login, senha: SENHA, cargo: "atendente", cpf } });
  expect(r.status()).toBe(201);
  const { id, matricula } = (await r.json()) as { id: number; matricula: number };
  expect((await page.request.post(`/api/usuarios/${id}/desligar`)).status()).toBe(200);

  await abrirFuncionarios(page);
  // No celular: a matrícula no cartão.
  await expect(page.getByTestId(`linha-${login}`)).toContainText(`Matrícula ${formatarMatricula(matricula)}`);
  await page.getByRole("button", { name: "Novo funcionário" }).click();
  const janela = page.getByTestId("janela-funcionario");
  await janela.getByLabel("Nome", { exact: true }).fill("Pessoa Que Volta");
  await janela.getByLabel("CPF", { exact: true }).fill(cpfFormatado(cpf));
  await janela.getByLabel("Usuário (para entrar)").fill(`${login}.nova`);
  await janela.getByLabel("Senha inicial").fill("uma-senha-longa-123");
  await janela.getByRole("button", { name: "Criar funcionário" }).click();
  const aviso = janela.getByTestId("aviso-readmissao");
  await expect(aviso).toContainText("Esta pessoa já trabalhou aqui.");
  await expect(aviso).toContainText(`matrícula ${formatarMatricula(matricula)}`);
  // H11: a confirmação já diz como a chave fica (atendente com "sim" volta com "sim").
  await expect(aviso.getByTestId("chave-na-volta")).toHaveText("Desconto de funcionário: sim.");
  await expect(janela.getByRole("button", { name: "Criar funcionário" })).toHaveCount(0);
  await semEstouroDeLargura(page);
  await retrato(page, "readmissao-celular");
  await janela.getByRole("button", { name: "Trazer de volta" }).click();
  await expect(page.getByText(`Pessoa Que Volta voltou com a mesma matrícula, ${formatarMatricula(matricula)}. Desconto de funcionário: sim.`, { exact: true })).toBeVisible();
  await expect(page.getByTestId(`linha-${login}.nova`)).toContainText(formatarMatricula(matricula));
  expect(consultar(`SELECT ativo || '/' || matricula FROM usuario WHERE id = ${id}`)).toBe(`true/${matricula}`);
});

test("readmissão como contador de quem tinha \"sim\": fica sem o desconto (o contador externo não tem), sem o aviso antigo", async ({ page }) => {
  // Só sócios e administrador dão o cargo de contador (e são eles que mudam a chave). H11 da 0063, respondida em
  // 17/12/2026: o contador externo não tem desconto (migração 0084).
  await entrar(page, "gerente.geral", true);
  await page.setViewportSize({ width: 1440, height: 900 });
  const cpf = cpfFicticio();
  const login = `volta.contador.${marca}`;
  const r = await page.request.post("/api/usuarios", { data: { nome: "Pessoa Volta Contador", login, senha: SENHA, cargo: "atendente", cpf } });
  expect(r.status()).toBe(201);
  const { id, matricula } = (await r.json()) as { id: number; matricula: number };
  expect((await page.request.post(`/api/usuarios/${id}/desligar`)).status()).toBe(200);

  // A API da confirmação: a previsão da chave vai para quem vê a chave, e para o contador é "não".
  const pedido = await page.request.post("/api/usuarios", { data: { nome: "Pessoa Volta Contador", login: `${login}.api`, senha: SENHA, cargo: "contador", cpf } });
  expect(pedido.status()).toBe(409);
  expect(((await pedido.json()) as { dados: { readmitir: unknown } }).dados.readmitir).toMatchObject({ matricula, desconto: false });

  await abrirFuncionarios(page);
  await page.getByRole("button", { name: "Novo funcionário" }).click();
  const janela = page.getByTestId("janela-funcionario");
  await janela.getByLabel("Nome", { exact: true }).fill("Pessoa Volta Contador");
  await janela.getByLabel("CPF", { exact: true }).fill(cpfFormatado(cpf));
  await janela.getByLabel("Usuário (para entrar)").fill(`${login}.nova`);
  await janela.getByLabel("Senha inicial").fill("uma-senha-longa-123");
  await janela.getByLabel("Cargo", { exact: true }).selectOption("contador");
  await janela.getByRole("button", { name: "Criar funcionário" }).click();
  const chave = janela.getByTestId("aviso-readmissao").getByTestId("chave-na-volta");
  await expect(chave).toHaveText("Desconto de funcionário: não (o contador externo não tem).");
  await expect(janela.getByTestId("aviso-readmissao")).not.toContainText("Atenção");
  await semEstouroDeLargura(page);
  await retrato(page, "readmissao-contador-computador");
  await janela.getByRole("button", { name: "Trazer de volta" }).click();
  await expect(
    page.getByText(`Pessoa Volta Contador voltou com a mesma matrícula, ${formatarMatricula(matricula)}. Desconto de funcionário: não (o contador externo não tem).`, { exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId(`linha-${login}.nova`)).toContainText("Sem desconto");
  // A chave gravada fica como estava (a regra do banco anula); na gaveta, "não", desabilitada, com a explicação.
  expect(consultar(`SELECT ligado::text || '/' || origem FROM funcionario_desconto_chave WHERE usuario_id = ${id}`)).toBe("true/cadastro");
  expect(consultar(`SELECT funcionario_tem_desconto(${id})::text`)).toBe("false");
  await page.getByTestId(`linha-${login}.nova`).click();
  const bloco = page.getByTestId("gaveta-da-pessoa").getByTestId("chave-do-desconto");
  const interruptor = bloco.getByRole("switch", { name: "Desconto de funcionário de Pessoa Volta Contador" });
  await expect(interruptor).toHaveAttribute("aria-checked", "false");
  await expect(interruptor).toBeDisabled();
  await expect(bloco.getByTestId("desconto-do-contador")).toContainText("O contador externo não tem desconto de funcionário");
});

test("contador com outro cargo (revisão do PR 343): o cargo de contador não vai a quem tem outro; o dado antigo fica sem desconto, e ninguém liga a chave", async ({ page }) => {
  // Responsável, 17/12/2026: o contador é terceirizado e não tem desconto, mesmo com outro cargo (decisão 0062, item 9).
  await entrar(page, "gerente.geral", true);
  await page.setViewportSize({ width: 1440, height: 900 });
  const login = `atendente.contador.${marca}`;
  const r = await page.request.post("/api/usuarios", { data: { nome: "Pessoa Atendente Contador", login, senha: SENHA, cargo: "atendente", cpf: cpfFicticio() } });
  expect(r.status()).toBe(201);
  const { id } = (await r.json()) as { id: number };
  expect(consultar(`SELECT funcionario_tem_desconto(${id})::text`)).toBe("true");
  // Desde 26/12/2026 (decisão 0041, item 9) quem tem outro cargo não ganha o de contador: 403 com a frase, nada gravado.
  const dar = await page.request.post(`/api/usuarios/${id}/cargos`, { data: { cargo: "contador" } });
  expect(dar.status()).toBe(403);
  expect(await dar.json()).toMatchObject({ erro: "sem_permissao", mensagem: expect.stringContaining("o cargo de contador não fica junto com outro cargo") });
  expect(consultar(`SELECT string_agg(perfil_codigo, ',') FROM usuario_perfil WHERE usuario_id = ${id} AND removido_em IS NULL`)).toBe("atendente");
  // O dado antigo (de antes da regra), direto no banco: a regra estrita do desconto continua valendo para ele. Desde a 0176
  // o banco também recusa; a trava sai e volta no mesmo comando (uma transação só: ninguém de fora a vê desligada). É o
  // mesmo que `cargoDeDadoAntigo` (packages/dominio/testes/apoio.ts) faz, repetido aqui porque o teste de tela fala com o
  // banco pelo psql (`sql` das ajudas), sem a conexão `Banco` que o helper recebe.
  sql(`ALTER TABLE usuario_perfil DISABLE TRIGGER usuario_perfil_contador_sozinho;
       INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) SELECT ${id}, 'contador', unidade_id, criado_por FROM usuario_perfil WHERE usuario_id = ${id};
       ALTER TABLE usuario_perfil ENABLE TRIGGER usuario_perfil_contador_sozinho`);
  // A chave gravada fica "sim" (nada se apaga); a regra do banco diz "não".
  expect(consultar(`SELECT ligado::text FROM funcionario_desconto_chave WHERE usuario_id = ${id}`)).toBe("true");
  expect(consultar(`SELECT funcionario_tem_desconto(${id})::text`)).toBe("false");
  // Desligar pode; ligar de novo, não (403 com a frase), mesmo com o cargo de atendente.
  expect((await page.request.post(`/api/usuarios/${id}/desconto`, { data: { ligado: false } })).status()).toBe(200);
  const ligar = await page.request.post(`/api/usuarios/${id}/desconto`, { data: { ligado: true } });
  expect(ligar.status()).toBe(403);
  expect(await ligar.json()).toMatchObject({ erro: "sem_permissao", mensagem: "O contador externo não tem desconto de funcionário." });
  expect(consultar(`SELECT ligado::text FROM funcionario_desconto_chave WHERE usuario_id = ${id}`)).toBe("false");

  await abrirFuncionarios(page);
  await expect(page.getByTestId(`linha-${login}`)).toContainText("Sem desconto");
  await page.getByTestId(`linha-${login}`).click();
  const bloco = page.getByTestId("gaveta-da-pessoa").getByTestId("chave-do-desconto");
  const interruptor = bloco.getByRole("switch", { name: "Desconto de funcionário de Pessoa Atendente Contador" });
  await expect(interruptor).toHaveAttribute("aria-checked", "false");
  await expect(interruptor).toBeDisabled();
  await expect(bloco.getByTestId("desconto-do-contador")).toContainText("O contador externo não tem desconto de funcionário, mesmo com outro cargo");
  await semEstouroDeLargura(page);
});

test("supervisor: vê a matrícula e nada do CPF", async ({ page }) => {
  await entrar(page, "supervisor");
  await page.setViewportSize({ width: 1440, height: 900 });
  const lista = page.waitForResponse((r) => r.url().endsWith("/api/usuarios") && r.request().method() === "GET");
  await abrirFuncionarios(page);
  const corpo = await (await lista).text();
  expect(corpo).not.toContain('"cpf"');
  await expect(page.getByTestId("linha-caixa").getByTestId("matricula")).toHaveText(formatarMatricula(matriculaDe("caixa")));
  await expect(page.getByTestId("aviso-cpf-pendente")).toHaveCount(0);
  await page.getByTestId("linha-caixa").click();
  const gaveta = page.getByTestId("gaveta-da-pessoa");
  await expect(gaveta.getByTestId("matricula-da-pessoa-na-gaveta")).toBeVisible();
  await expect(gaveta.getByTestId("cpf-da-pessoa")).toHaveCount(0);
  expect((await page.request.post(`/api/usuarios/${consultar("SELECT id FROM usuario WHERE login = 'caixa'")}/cpf/ver`, { data: {} })).status()).toBe(403);
});
