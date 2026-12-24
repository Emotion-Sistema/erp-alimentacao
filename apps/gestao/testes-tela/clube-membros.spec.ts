import { expect, test } from "@playwright/test";
import { consultar, entrar, itensDoMenuAgrupado, semEstouroDeLargura, sql } from "./ajudas";

/**
 * Clube: membros, a aba dos sócios (decisão 0072, parte 7; migração 0100), na gestão. O banco de teste de tela recebe,
 * montadas aqui (só dados fictícios): um membro no Clube (Gil), com o cadastro do Clube (CPF de mentira, cifrado de
 * mentira), um endereço de entrega na conta e um carrinho que não virou compra; e um que saiu do Clube (Hugo). O sócio gerente
 * vê a lista (No Clube e Saíram), abre a ficha do Gil (dados, compras, pontos, carrinhos) e a abertura fica na auditoria;
 * nada do CPF nem do nascimento aparece. O gerente (não sócio) e o administrador não veem o item e recebem o bloqueio (e 403
 * na API). No celular, a lista vira cartões e nada estoura a largura.
 */
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

const S = Math.random().toString(36).slice(2, 7);
const TELEFONE_DO_GIL = `329${String(Date.now()).slice(-8)}`;
const CPF_DO_GIL = "52998224725";
const NASCIMENTO_DO_GIL = "1981-04-05";
const resumo = (texto: string) => `encode(sha256(convert_to('${texto}', 'UTF8')), 'hex')`;
let gil = 0;
let hugo = 0;
let produto = "";

function conta(nome: string, email: string, telefone: string, endereco = "NULL"): number {
  const id = Number(consultar("INSERT INTO cliente_conta DEFAULT VALUES RETURNING id"));
  sql(`INSERT INTO cliente_dados (conta_id, nome, email, telefone, endereco) VALUES (${id}, '${nome}', '${email}', '${telefone}', ${endereco})`);
  return id;
}

test.beforeAll(() => {
  const p = consultar("SELECT id || '|' || nome FROM produto ORDER BY id LIMIT 1").split("|");
  produto = p[1]!;
  const bairro = consultar("SELECT bairro_id FROM loja_online_bairro_versao ORDER BY id LIMIT 1") || "0";
  gil = conta(`Gil Tela ${S}`, `gil.tela.${S}@exemplo.com`, TELEFONE_DO_GIL, `'${JSON.stringify({ bairroId: Number(bairro), rua: "Rua da Ficha", numero: "77" })}'::jsonb`);
  sql(`INSERT INTO clube_membro (conta_id) VALUES (${gil});
       INSERT INTO clube_membro_dados (conta_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco)
       VALUES (${gil}, ${resumo(`${CPF_DO_GIL}-${S}`)}, 'v1.QQ==.QQ==.QQ==', '${NASCIMENTO_DO_GIL}', '36010125', '${JSON.stringify({ rua: "Rua do Clube Secreta", numero: `5${S}`, bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" })}'::jsonb);
       INSERT INTO clube_carrinho (conta_id, chave, itens) VALUES (${gil}, 'tela-membros-${S}', '[{"produtoId": ${p[0]}, "quantidade": 2}]'::jsonb)`);
  hugo = conta(`Hugo Tela ${S}`, `hugo.tela.${S}@exemplo.com`, `329${String(Date.now() + 9).slice(-8)}`);
  sql(`INSERT INTO clube_membro (conta_id) VALUES (${hugo});
       INSERT INTO clube_membro_fim (membro_id, motivo) SELECT id, 'cliente' FROM clube_membro WHERE conta_id = ${hugo}`);
});

test("o sócio gerente vê a lista (No Clube e Saíram) e a ficha do Gil, sem o CPF nem o nascimento; a abertura fica na auditoria", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  expect(await itensDoMenuAgrupado(page)).toContain("Clube: membros");
  await page.goto("/clube/membros");
  await expect(page.getByRole("heading", { name: "Clube: membros" })).toBeVisible();
  await expect(page.getByTestId("o-que-nao-aparece")).toContainText("O CPF e as alergias nunca aparecem aqui.");
  await expect(page.getByRole("tab", { name: /No Clube/ })).toHaveAttribute("aria-selected", "true");
  const linha = page.getByTestId(`membro-${gil}`);
  await expect(linha).toContainText(`Gil Tela ${S}`);
  await expect(linha).toContainText(`gil.tela.${S}@exemplo.com`);
  await expect(linha).toContainText(`(${TELEFONE_DO_GIL.slice(0, 2)}) ${TELEFONE_DO_GIL.slice(2, 7)}-${TELEFONE_DO_GIL.slice(7)}`);
  await expect(linha).toContainText("No Clube");
  await expect(page.getByTestId(`membro-${hugo}`)).toHaveCount(0);
  await page.getByRole("tab", { name: /Saíram/ }).click();
  await expect(page.getByTestId(`membro-${hugo}`)).toContainText("Saiu");
  await page.getByRole("tab", { name: /No Clube/ }).click();
  await semEstouroDeLargura(page);

  const antes = Number(consultar(`SELECT count(*) FROM auditoria WHERE acao = 'clube.ver_membros' AND alvo_tipo = 'clube_membro' AND alvo_id = '${gil}'`));
  await linha.getByRole("button", { name: `Abrir a ficha de Gil Tela ${S}` }).click();
  const ficha = page.getByTestId("ficha-do-membro");
  await expect(ficha).toBeVisible();
  await expect(ficha.getByTestId("ficha-dados")).toContainText("Rua da Ficha, 77");
  await expect(ficha.getByTestId("ficha-periodos")).toContainText("está no Clube");
  await ficha.getByRole("tab", { name: "Compras" }).click();
  await expect(ficha.getByTestId("ficha-compras")).toContainText("Nenhuma compra enquanto no Clube.");
  await ficha.getByRole("tab", { name: "Pontos" }).click();
  await expect(ficha.getByTestId("ficha-pontos")).toContainText("Saldo: 0 pontos");
  await ficha.getByRole("tab", { name: "Carrinhos sem compra" }).click();
  await expect(ficha.getByTestId("ficha-carrinhos")).toContainText(`2x ${produto}`);
  // Nada do cadastro do Clube: nem o CPF, nem o nascimento, nem o endereço do Clube.
  for (const dado of [CPF_DO_GIL, "529.982", "05/04/1981", NASCIMENTO_DO_GIL, "Rua do Clube Secreta", "36010125"]) await expect(page.locator("body")).not.toContainText(dado);
  // Só consulta: nenhum botão além de fechar e as abas.
  await expect(ficha.getByRole("button", { name: /Enviar|Mensagem|Campanha|Tirar|Apagar|Salvar/ })).toHaveCount(0);
  expect(Number(consultar(`SELECT count(*) FROM auditoria WHERE acao = 'clube.ver_membros' AND alvo_tipo = 'clube_membro' AND alvo_id = '${gil}'`))).toBe(antes + 1);
  expect(consultar(`SELECT u.login || '|' || a.detalhes::text FROM auditoria a JOIN usuario u ON u.id = a.usuario_id WHERE a.acao = 'clube.ver_membros' AND a.alvo_id = '${gil}' ORDER BY a.id DESC LIMIT 1`)).toBe(
    'gerente.geral|{"operacao": "abrir_ficha"}',
  );
  await page.keyboard.press("Escape");
  await expect(ficha).toHaveCount(0);
});

test("no celular: a lista vira cartões e a ficha abre como folha, sem estourar a largura", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "gerente.geral", true);
  await page.goto("/clube/membros");
  const cartao = page.getByTestId(`membro-${gil}`);
  await expect(cartao).toContainText(`Gil Tela ${S}`);
  await semEstouroDeLargura(page);
  await cartao.getByRole("button", { name: `Abrir a ficha de Gil Tela ${S}` }).click();
  await expect(page.getByTestId("ficha-dados")).toContainText(`gil.tela.${S}@exemplo.com`);
  await semEstouroDeLargura(page);
});

for (const cargo of [
  { login: "gerente", segundoFator: false },
  { login: "administrador", segundoFator: true },
] as const) {
  test(`${cargo.login} não vê o item e recebe o bloqueio (e 403 na API)`, async ({ page }) => {
    await entrar(page, cargo.login, cargo.segundoFator);
    expect(await itensDoMenuAgrupado(page)).not.toContain("Clube: membros");
    await page.goto("/clube/membros");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    await expect(page.getByTestId(`membro-${gil}`)).toHaveCount(0);
    expect((await page.request.get("/api/clube/membros")).status()).toBe(403);
    expect((await page.request.post("/api/clube/membros/ficha", { data: { contaId: gil } })).status()).toBe(403);
  });
}
