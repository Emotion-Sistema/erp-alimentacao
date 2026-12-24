import { expect, test, type Page } from "@playwright/test";
import { consultar, entrar, itensDoMenuAgrupado, semEstouroDeLargura, sql } from "./ajudas";

/**
 * Entradas no Clube para conferir (decisão 0072, H44; migração 0097), na gestão. O banco de teste de tela recebe, montadas
 * aqui (só dados fictícios): uma conta que está no Clube (Ana) e duas entradas que bateram com ela, uma pelo nascimento e o
 * telefone (Bea) e outra pelo CPF (Caio). O gerente vê a lista e o que bateu (só o NOME do critério, nunca o dado), libera
 * a de Bea com motivo e recusa a de Caio (com o CPF ainda na conta da Ana, liberar fica travado). O administrador e o caixa
 * não veem o item e recebem o bloqueio (e 403 na API). No celular, a lista vira cartões e nada estoura a largura.
 * Migração 0098 (24/12/2026): a tela vira "Clube: para conferir" e também lista as ALTERAÇÕES: dois membros (Eva e Fábio)
 * que trocaram o endereço para o de outro membro com o mesmo nascimento (Davi); o gerente marca "Está certo" na da Eva e
 * "Tirar do Clube" na do Fábio.
 */
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

const S = Math.random().toString(36).slice(2, 7);
const TELEFONE = `329${String(Date.now()).slice(-8)}`;
const NASCIMENTO = "1980-02-03";
const CPF_DA_ANA = "52998224725";
const ENDERECO = (numero: string) => JSON.stringify({ rua: "Rua da Tela", numero, bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" });
const resumo = (texto: string) => `encode(sha256(convert_to('${texto}', 'UTF8')), 'hex')`;
let ana = 0;
let bea = 0;
let caio = 0;
let entradaDaBea = 0;
let entradaDoCaio = 0;
let davi = 0;
let eva = 0;
let fabio = 0;
let alteracaoDaEva = 0;
let alteracaoDoFabio = 0;
const NASCIMENTO_DO_DAVI = "1977-08-09";

/** Uma conta fictícia da loja (nome, e-mail e telefone). */
function conta(nome: string, email: string, telefone: string): number {
  const id = Number(consultar("INSERT INTO cliente_conta DEFAULT VALUES RETURNING id"));
  sql(`INSERT INTO cliente_dados (conta_id, nome, email, telefone) VALUES (${id}, '${nome}', '${email}', '${telefone}')`);
  return id;
}
/** Uma entrada para conferir da conta, que bateu com a da Ana pelos critérios (com o cadastro guardado). */
function entradaParaConferir(contaId: number, criterios: string, cpf: string): number {
  const id = Number(consultar(`INSERT INTO clube_entrada_conferencia (conta_id) VALUES (${contaId}) RETURNING id`));
  sql(`INSERT INTO clube_entrada_conferencia_conta (conferencia_id, conta_id, criterios) VALUES (${id}, ${ana}, '${criterios}')`);
  sql(`INSERT INTO clube_entrada_conferencia_dados (conferencia_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco, ofertas)
       VALUES (${id}, ${resumo(`${cpf}-${S}`)}, 'v1.QQ==.QQ==.QQ==', '${NASCIMENTO}', '36010999', '${ENDERECO(`2${contaId}`)}'::jsonb, false)`);
  return id;
}

const TODO_DIA = JSON.stringify([1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null })));
/** Uma versão das regras do Clube, ligada ou não (liberar uma entrada pede o Clube ligado). */
const regrasDoClube = (ligado: boolean, pb = 500) =>
  sql(`INSERT INTO clube_regras_versao (ligado, desconto_pb, todas_as_categorias, categorias, pontos_por_real, horarios)
       VALUES (${ligado}, ${pb}, true, '{}', 0, '${TODO_DIA}'::jsonb)`);

// No fim, as regras de antes (o padrão: desligado, 10%), para as telas seguintes (clube.spec.ts) começarem do mesmo jeito.
test.afterAll(() => regrasDoClube(false, 1000));

test.beforeAll(() => {
  regrasDoClube(true);
  ana = conta(`Ana Tela ${S}`, `ana.tela.${S}@exemplo.com`, TELEFONE);
  sql(`INSERT INTO clube_membro (conta_id) VALUES (${ana})`);
  sql(`INSERT INTO clube_membro_dados (conta_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco)
       VALUES (${ana}, ${resumo(`${CPF_DA_ANA}-${S}`)}, 'v1.QQ==.QQ==.QQ==', '${NASCIMENTO}', '36010123', '${ENDERECO("9")}'::jsonb)`);
  bea = conta(`Bea Tela ${S}`, `bea.tela.${S}@exemplo.com`, TELEFONE);
  caio = conta(`Caio Tela ${S}`, `caio.tela.${S}@exemplo.com`, `329${String(Date.now() + 7).slice(-8)}`);
  entradaDaBea = entradaParaConferir(bea, "{nascimento,telefone}", "11144477735");
  entradaDoCaio = entradaParaConferir(caio, "{cpf}", CPF_DA_ANA);
  // As alterações (0098): Davi no Clube; Eva e Fábio no Clube com o mesmo nascimento e outro endereço, que depois trocam o
  // endereço para o do Davi (o gatilho do banco grava a alteração para conferir).
  const membroDaTela = (id: number, cpf: string, numero: string) =>
    sql(`INSERT INTO clube_membro (conta_id) VALUES (${id});
         INSERT INTO clube_membro_dados (conta_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco)
         VALUES (${id}, ${resumo(`${cpf}-${S}`)}, 'v1.QQ==.QQ==.QQ==', '${NASCIMENTO_DO_DAVI}', '36010124', '${ENDERECO(numero)}'::jsonb)`);
  davi = conta(`Davi Tela ${S}`, `davi.tela.${S}@exemplo.com`, `329${String(Date.now() + 11).slice(-8)}`);
  eva = conta(`Eva Tela ${S}`, `eva.tela.${S}@exemplo.com`, `329${String(Date.now() + 13).slice(-8)}`);
  fabio = conta(`Fabio Tela ${S}`, `fabio.tela.${S}@exemplo.com`, `329${String(Date.now() + 17).slice(-8)}`);
  membroDaTela(davi, "39053344705", `7${S}`);
  membroDaTela(eva, "71428793860", `8${S}`);
  membroDaTela(fabio, "87748248800", `6${S}`);
  for (const id of [eva, fabio]) sql(`UPDATE clube_membro_dados SET endereco = '${ENDERECO(`7${S}`)}'::jsonb WHERE conta_id = ${id}`);
  alteracaoDaEva = Number(consultar(`SELECT id FROM clube_alteracao_conferencia WHERE conta_id = ${eva}`));
  alteracaoDoFabio = Number(consultar(`SELECT id FROM clube_alteracao_conferencia WHERE conta_id = ${fabio}`));
});

async function abrirEntradas(page: Page) {
  await page.goto("/clube/entradas");
  await expect(page.getByRole("heading", { name: "Clube: para conferir" })).toBeVisible();
}

test("o gerente vê o que bateu (sem o dado) e libera a entrada da Bea com motivo; ela entra no Clube", async ({ page }) => {
  await entrar(page, "gerente");
  expect(await itensDoMenuAgrupado(page)).toContain("Clube: para conferir");
  await abrirEntradas(page);
  await expect(page.getByRole("tab", { name: /Para conferir/ })).toHaveAttribute("aria-selected", "true");
  const linha = page.getByTestId(`entrada-${entradaDaBea}`);
  await expect(linha).toContainText(`Bea Tela ${S}`);
  await expect(linha).toContainText(`Ana Tela ${S}`);
  await expect(linha.getByTestId("o-que-bateu")).toHaveText("Data de nascimento e telefone");
  await expect(linha).toContainText("Para conferir");
  // Nenhum dado pessoal na tela: nem o telefone, nem o nascimento, nem o CPF, nem o e-mail inteiro.
  for (const dado of [TELEFONE, "03/02/1980", NASCIMENTO, CPF_DA_ANA, `bea.tela.${S}@exemplo.com`]) await expect(page.locator("body")).not.toContainText(dado);
  await semEstouroDeLargura(page);

  await linha.getByRole("button", { name: `Abrir a entrada de Bea Tela ${S}` }).click();
  const gaveta = page.getByTestId("janela-entrada");
  await expect(gaveta).toBeVisible();
  await expect(gaveta.getByTestId("batidas")).toHaveText(`Data de nascimento e telefone igual ao de Ana Tela ${S} (an***@exemplo.com), que está no Clube.`);
  await expect(gaveta.getByTestId("cpf-em-outra-conta")).toHaveCount(0);
  // Com o Clube desligado, liberar é recusado com a mensagem clara (revisão do PR 396, item 5); nada muda.
  regrasDoClube(false);
  await gaveta.getByTestId("liberar-entrada").click();
  await gaveta.getByTestId("confirmar-decisao").click();
  await expect(gaveta.getByRole("alert")).toHaveText("O Clube está desligado: ninguém entra agora. Ligue o Clube (sócios) antes de liberar, ou recuse a entrada.");
  expect(consultar(`SELECT clube_membro_ativo(${bea}) IS NULL`)).toBe("t");
  regrasDoClube(true);
  await gaveta.getByRole("button", { name: "Voltar" }).click();
  await gaveta.getByTestId("liberar-entrada").click();
  await expect(gaveta).toContainText("A pessoa entra no Clube agora, com o cadastro que mandou, e recebe as boas-vindas normalmente.");
  await gaveta.getByTestId("motivo-da-decisao").fill("Irmãs na mesma casa, conferido na loja");
  await gaveta.getByTestId("confirmar-decisao").click();
  await expect(page.getByTestId("aviso-entradas")).toHaveText(`Entrada de Bea Tela ${S} liberada: a pessoa já está no Clube. Ficou registrado com o seu nome.`);
  await expect(gaveta.getByTestId("decisao-da-entrada")).toContainText("Irmãs na mesma casa, conferido na loja");
  await expect(gaveta.getByTestId("liberar-entrada")).toHaveCount(0);
  // No banco: a Bea no Clube; a decisão com o gerente e o motivo; o cadastro guardado apagado.
  expect(consultar(`SELECT clube_membro_ativo(${bea}) IS NOT NULL`)).toBe("t");
  expect(consultar(`SELECT d.decisao || '|' || u.login || '|' || d.motivo FROM clube_entrada_decisao d JOIN usuario u ON u.id = d.por WHERE d.conferencia_id = ${entradaDaBea}`)).toBe(
    "liberada|gerente|Irmãs na mesma casa, conferido na loja",
  );
  expect(consultar(`SELECT count(*) FROM clube_entrada_conferencia_dados WHERE conferencia_id = ${entradaDaBea}`)).toBe("0");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: /Liberadas/ }).click();
  await expect(page.getByTestId(`entrada-${entradaDaBea}`)).toContainText("Liberada");
});

test("CPF ainda em outra conta do Clube: Liberar travado com o aviso; o gerente recusa a entrada do Caio", async ({ page }) => {
  await entrar(page, "gerente");
  await abrirEntradas(page);
  await page.getByTestId(`entrada-${entradaDoCaio}`).getByRole("button", { name: `Abrir a entrada de Caio Tela ${S}` }).click();
  const gaveta = page.getByTestId("janela-entrada");
  await expect(gaveta.getByTestId("batidas")).toHaveText(`CPF igual ao de Ana Tela ${S} (an***@exemplo.com), que está no Clube.`);
  await expect(gaveta.getByTestId("cpf-em-outra-conta")).toBeVisible();
  await expect(gaveta.getByTestId("liberar-entrada")).toBeDisabled();
  // O servidor também recusa liberar (um CPF por conta).
  const r = await page.request.post("/api/clube/entradas/liberar", { data: { id: entradaDoCaio } });
  expect(r.status()).toBe(409);
  await gaveta.getByTestId("recusar-entrada").click();
  await gaveta.getByTestId("confirmar-decisao").click();
  await expect(page.getByTestId("aviso-entradas")).toHaveText(`Entrada de Caio Tela ${S} recusada: a conta continua sem o Clube e pode pedir de novo. Ficou registrado com o seu nome.`);
  expect(consultar(`SELECT decisao FROM clube_entrada_decisao WHERE conferencia_id = ${entradaDoCaio}`)).toBe("recusada");
  expect(consultar(`SELECT clube_membro_ativo(${caio}) IS NULL`)).toBe("t");
});

for (const cargo of [
  { login: "administrador", segundoFator: true },
  { login: "caixa", segundoFator: false },
] as const) {
  test(`${cargo.login} não vê o item e recebe o bloqueio`, async ({ page }) => {
    await entrar(page, cargo.login, cargo.segundoFator);
    if (cargo.login === "administrador") expect(await itensDoMenuAgrupado(page)).not.toContain("Clube: para conferir");
    await page.goto("/clube/entradas");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    await expect(page.getByTestId(`entrada-${entradaDaBea}`)).toHaveCount(0);
    expect((await page.request.get("/api/clube/entradas")).status()).toBe(403);
    expect((await page.request.post("/api/clube/entradas/recusar", { data: { id: entradaDaBea } })).status()).toBe(403);
    expect((await page.request.get("/api/clube/alteracoes")).status()).toBe(403);
    expect((await page.request.post("/api/clube/alteracoes/tirar", { data: { id: alteracaoDoFabio } })).status()).toBe(403);
    expect(consultar(`SELECT count(*) FROM clube_alteracao_decisao WHERE alteracao_id = ${alteracaoDoFabio}`)).toBe("0");
  });
}

test("alterações (24/12/2026): o gerente vê quem mudou o endereço e com quem bateu; marca \"Está certo\" na da Eva", async ({ page }) => {
  await entrar(page, "gerente");
  await abrirEntradas(page);
  const linha = page.getByTestId(`alteracao-${alteracaoDaEva}`);
  await expect(linha).toContainText(`Eva Tela ${S}`);
  await expect(linha).toContainText(`Davi Tela ${S}`);
  await expect(linha.getByTestId("o-que-foi")).toHaveText("Mudou o endereço");
  await expect(linha.getByTestId("o-que-bateu")).toHaveText("Data de nascimento e endereço");
  for (const dado of ["09/08/1977", NASCIMENTO_DO_DAVI, `7${S}`, `eva.tela.${S}@exemplo.com`]) await expect(page.locator("body")).not.toContainText(dado);
  await linha.getByRole("button", { name: `Abrir a alteração de Eva Tela ${S}` }).click();
  const gaveta = page.getByTestId("janela-alteracao");
  await expect(gaveta.getByTestId("batidas")).toHaveText(`Data de nascimento e endereço igual ao de Davi Tela ${S} (da***@exemplo.com), que está no Clube.`);
  await gaveta.getByTestId("esta-certo").click();
  await gaveta.getByTestId("motivo-da-alteracao").fill("Mãe e filha na mesma casa");
  await gaveta.getByTestId("confirmar-alteracao").click();
  await expect(page.getByTestId("aviso-entradas")).toHaveText(`Alteração de Eva Tela ${S} conferida: está certo, a pessoa continua no Clube. Ficou registrado com o seu nome.`);
  await expect(gaveta.getByTestId("decisao-da-alteracao")).toContainText("Mãe e filha na mesma casa");
  expect(consultar(`SELECT d.decisao || '|' || u.login || '|' || d.motivo FROM clube_alteracao_decisao d JOIN usuario u ON u.id = d.por WHERE d.alteracao_id = ${alteracaoDaEva}`)).toBe(
    "certo|gerente|Mãe e filha na mesma casa",
  );
  expect(consultar(`SELECT clube_membro_ativo(${eva}) IS NOT NULL`)).toBe("t");
  await semEstouroDeLargura(page);
});

test("alterações: \"Tirar do Clube\" na do Fábio (como sair: a conta fica, o fim é do gerente); a visão das conferidas", async ({ page }) => {
  await entrar(page, "gerente");
  await abrirEntradas(page);
  await page.getByTestId(`alteracao-${alteracaoDoFabio}`).getByRole("button", { name: `Abrir a alteração de Fabio Tela ${S}` }).click();
  const gaveta = page.getByTestId("janela-alteracao");
  await gaveta.getByTestId("tirar-do-clube").click();
  await expect(gaveta).toContainText("Como se a pessoa saísse do Clube");
  await gaveta.getByTestId("confirmar-alteracao").click();
  await expect(page.getByTestId("aviso-entradas")).toHaveText(`Fabio Tela ${S} saiu do Clube: a conta continua e os pontos ficam parados. Ficou registrado com o seu nome.`);
  expect(consultar(`SELECT clube_membro_ativo(${fabio}) IS NULL`)).toBe("t");
  expect(consultar(`SELECT f.motivo FROM clube_membro_fim f JOIN clube_membro m ON m.id = f.membro_id WHERE m.conta_id = ${fabio}`)).toBe("gerente");
  expect(consultar(`SELECT count(*) FROM cliente_dados WHERE conta_id = ${fabio}`)).toBe("1");
  expect(consultar(`SELECT count(*) FROM clube_membro_dados WHERE conta_id = ${fabio}`)).toBe("0");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: /Alterações conferidas/ }).click();
  await expect(page.getByTestId(`alteracao-${alteracaoDoFabio}`)).toContainText("Tirada do Clube");
  await expect(page.getByTestId(`alteracao-${alteracaoDaEva}`)).toContainText("Está certo");
});

test.describe("celular", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a lista em cartões e a gaveta sem rolagem de lado", async ({ page }) => {
    await entrar(page, "gerente");
    await abrirEntradas(page);
    await page.getByRole("tab", { name: /Todas/ }).click();
    const cartao = page.getByTestId(`entrada-${entradaDaBea}`);
    await expect(cartao).toContainText(`Bea Tela ${S}`);
    await expect(cartao).toContainText("Data de nascimento e telefone");
    await semEstouroDeLargura(page);
    await cartao.getByRole("button", { name: `Abrir a entrada de Bea Tela ${S}` }).click();
    await expect(page.getByTestId("janela-entrada")).toBeVisible();
    await semEstouroDeLargura(page);
  });
});
