import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Secret, TOTP } from "otpauth";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { aguardarInicio, consultar, janelaEmGaveta, semEstouroDeLargura, SENHA, sql, zerarSegundoFator } from "./ajudas";

/**
 * Aparelho liberado pelo QR do sócio (decisão 0075; skill tela-da-gestao): Configurações, Aparelhos e o aparelho novo, pela
 * tela, com o servidor de verdade.
 * - Em preparação, o sócio libera o próprio aparelho; a gaveta mostra o QR com o código em texto e a contagem de 2 minutos.
 * - O aparelho novo abre /liberar-aparelho#CÓDIGO (como a câmera faria) e fica liberado; o mesmo QR não serve de novo.
 * - O sócio liga "Exigir aparelho liberado"; o caixa, num aparelho não liberado, não entra só com a senha: a tela abre o
 *   campo do código de liberação; com o código digitado (o computador sem câmera), entra.
 * - Revogar pede o motivo; desligar pede o motivo e o código do aplicativo autenticador.
 * - Minha conta do sócio tem "Liberar um aparelho novo"; o caixa não tem. Fotos nos 3 tamanhos. Só dados fictícios.
 * No fim (e se algo falhar no meio), o portão volta a ficar desligado: os outros testes de tela entram só com a senha.
 */
test.describe.configure({ mode: "serial" });

const PASTA = join(import.meta.dirname, "..", "test-results", "telas-aparelhos");
const s = Math.random().toString(36).slice(2, 6);
const FORMATO = /^[2-9A-HJKMNP-Z]{5}-[2-9A-HJKMNP-Z]{5}$/;
const TAMANHOS = [
  { nome: "celular", width: 390, height: 844 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "computador", width: 1440, height: 900 },
] as const;

async function foto(page: Page, nome: string) {
  mkdirSync(PASTA, { recursive: true });
  await page.screenshot({ path: join(PASTA, `${nome}.png`), fullPage: true });
}

/** Entra pela tela, configura o segundo fator e devolve o segredo (para o código de desligar, depois). */
async function entrarComSegredo(page: Page, login: string): Promise<string> {
  zerarSegundoFator(login);
  await page.goto("/entrar");
  await page.getByLabel("Usuário").fill(login);
  await page.getByLabel("Senha").fill(SENHA);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL("**/segundo-fator");
  const segredo = (await page.getByTestId("segredo-2fa").textContent())!.trim();
  await page.getByLabel("Código do aplicativo autenticador").fill(TOTP.generate({ secret: Secret.fromBase32(segredo) }));
  await page.getByRole("button", { name: "Confirmar" }).click();
  await aguardarInicio(page);
  return segredo;
}

/** Um aparelho novo: outro navegador, sem cookie nenhum. */
async function aparelhoNovo(browser: Browser) {
  const contexto = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: "pt-BR" });
  return { contexto, page: await contexto.newPage() };
}

/** Desliga o portão direto no banco (só no banco de tela): a rede de segurança dos outros testes. */
function desligarPortaoNoBanco() {
  if (consultar("SELECT exigir FROM aparelho_portao ORDER BY id DESC LIMIT 1") === "t")
    sql("INSERT INTO aparelho_portao (exigir, mudado_por, motivo) SELECT false, id, 'Fim do teste de tela' FROM usuario WHERE login = 'gerente.geral'");
}

test.afterAll(() => desligarPortaoNoBanco());

const bloco = (page: Page) => page.getByTestId("bloco-aparelhos");
let segredo = "";
let codigoUsado = "";

test("em preparação: o sócio libera o próprio aparelho e gera o QR; o aparelho novo lê e fica liberado; o mesmo QR não serve de novo", async ({ page, browser }) => {
  desligarPortaoNoBanco();
  await page.setViewportSize({ width: 1440, height: 900 });
  segredo = await entrarComSegredo(page, "gerente.geral");
  await page.goto("/configuracoes?secao=aparelhos");
  await expect(page.getByRole("heading", { name: "Aparelhos", level: 2 })).toBeVisible();
  await expect(page.getByTestId("portao-desligado")).toHaveText("Em preparação (desligado)");

  // O próprio aparelho primeiro (sem QR, só em preparação). Antes disso, "Ligar" não anda.
  const este = page.getByTestId("form-liberar-este");
  if (await este.isVisible()) {
    await expect(page.getByTestId("ligar-portao")).toBeDisabled();
    await este.getByTestId("nome-deste-aparelho").fill(`Celular do sócio ${s}`);
    await este.getByTestId("liberar-este-aparelho").click();
    await expect(page.getByText("Este aparelho foi liberado")).toBeVisible();
  }
  await expect(bloco(page).getByText("Este aparelho", { exact: true })).toBeVisible();

  // A gaveta do QR: sem nome, o aviso; com nome, o QR, o código em texto e a contagem.
  await page.getByTestId("liberar-aparelho-novo").click();
  const gaveta = page.getByTestId("gaveta-qr");
  await janelaEmGaveta(page, gaveta);
  await expect(page.getByTestId("liberar-aparelho-novo")).toHaveClass(/erp-botao--secundario/);
  await gaveta.getByTestId("gerar-qr").click();
  await expect(gaveta.getByRole("alert")).toContainText("Dê um nome ao aparelho");
  await gaveta.getByTestId("nome-do-aparelho").fill(`Tablet do caixa ${s}`);
  await gaveta.getByTestId("gerar-qr").click();
  await expect(gaveta.getByTestId("qr-desenho").locator("svg")).toBeVisible();
  const codigo = (await gaveta.getByTestId("qr-codigo-texto").textContent())!.trim();
  expect(codigo).toMatch(FORMATO);
  await expect(gaveta.getByTestId("qr-prazo")).toContainText(/Vale mais [12]:\d\d e serve uma vez só/);
  await foto(page, "computador-gaveta-qr");
  codigoUsado = codigo;

  // O aparelho novo: a câmera abre o endereço do QR (o código depois do #).
  const novo = await aparelhoNovo(browser);
  await novo.page.goto(`/liberar-aparelho#${codigo}`);
  await expect(novo.page.getByTestId("aparelho-liberado")).toContainText(`Tablet do caixa ${s}`);
  // O código sai do endereço (não fica no histórico do aparelho).
  expect(new URL(novo.page.url()).hash).toBe("");
  await foto(novo.page, "celular-aparelho-liberado");
  // A gaveta do sócio percebe que o QR foi lido (em vez de seguir contando o prazo).
  await expect(gaveta.getByTestId("qr-lido")).toContainText(`Tablet do caixa ${s}`);
  await expect(gaveta.getByTestId("qr-prazo")).toHaveCount(0);
  await gaveta.getByTestId("fechar-gaveta-qr").click();
  await page.reload();
  await expect(bloco(page).getByTestId(`aparelho-Tablet do caixa ${s}`)).toBeVisible();

  // O mesmo QR num terceiro aparelho: a mesma recusa de sempre.
  const outro = await aparelhoNovo(browser);
  await outro.page.goto("/entrar");
  await outro.page.getByTestId("tenho-codigo-de-liberacao").click();
  await outro.page.getByTestId("codigo-de-liberacao").fill(codigo);
  await outro.page.getByTestId("enviar-codigo-de-liberacao").click();
  await expect(outro.page.getByTestId("erro-codigo-de-liberacao")).toContainText("Este QR não serviu");
  await novo.contexto.close();
  await outro.contexto.close();
});

test("ligado: o caixa num aparelho não liberado não entra só com a senha; com o código digitado, entra; revogar e desligar", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // Cada teste tem o seu navegador: o sócio entra (o portão ainda está desligado) e libera este aparelho também.
  sql("UPDATE usuario SET totp_ultimo_passo = NULL WHERE login = 'gerente.geral'");
  await page.goto("/entrar");
  await page.getByLabel("Usuário").fill("gerente.geral");
  await page.getByLabel("Senha").fill(SENHA);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.getByLabel("Código do aplicativo autenticador").fill(TOTP.generate({ secret: Secret.fromBase32(segredo) }));
  await page.getByRole("button", { name: "Confirmar" }).click();
  await aguardarInicio(page);
  await page.goto("/configuracoes?secao=aparelhos");
  await page.getByTestId("nome-deste-aparelho").fill(`Computador do sócio ${s}`);
  await page.getByTestId("liberar-este-aparelho").click();
  await expect(page.getByText("Este aparelho foi liberado")).toBeVisible();
  await page.getByTestId("ligar-portao").click();
  await expect(page.getByTestId("portao-ligado")).toHaveText("Ligado");
  await foto(page, "computador-portao-ligado");

  // O caixa num aparelho novo: senha certa, e mesmo assim não entra; a tela abre o campo do código.
  const caixa = await aparelhoNovo(browser);
  await caixa.page.goto("/entrar");
  await caixa.page.getByLabel("Usuário").fill("caixa");
  await caixa.page.getByLabel("Senha").fill(SENHA);
  await caixa.page.getByRole("button", { name: "Entrar" }).click();
  await expect(caixa.page.getByText("Este aparelho ainda não está liberado")).toBeVisible();
  await expect(caixa.page.getByTestId("codigo-de-liberacao")).toBeVisible();
  // O QR usado antes não serve.
  await caixa.page.getByTestId("codigo-de-liberacao").fill(codigoUsado);
  await caixa.page.getByTestId("enviar-codigo-de-liberacao").click();
  await expect(caixa.page.getByTestId("erro-codigo-de-liberacao")).toContainText("Este QR não serviu");

  // O sócio gera um QR novo; o caixa digita o código (o computador sem câmera) e entra com a senha.
  await page.getByTestId("liberar-aparelho-novo").click();
  const gaveta = page.getByTestId("gaveta-qr");
  await gaveta.getByTestId("nome-do-aparelho").fill(`Computador do caixa ${s}`);
  await gaveta.getByTestId("gerar-qr").click();
  const codigo = (await gaveta.getByTestId("qr-codigo-texto").textContent())!.trim();
  await caixa.page.getByTestId("codigo-de-liberacao").fill(codigo.toLowerCase().replace("-", ""));
  await caixa.page.getByTestId("enviar-codigo-de-liberacao").click();
  await expect(caixa.page.getByTestId("aparelho-liberado")).toContainText(`Computador do caixa ${s}`);
  await caixa.page.getByLabel("Usuário").fill("caixa");
  await caixa.page.getByLabel("Senha").fill(SENHA);
  await caixa.page.getByRole("button", { name: "Entrar" }).click();
  await aguardarInicio(caixa.page);
  await gaveta.getByTestId("fechar-gaveta-qr").click();

  // Fechar a gaveta com o QR aberto e não lido cancela o QR no servidor.
  await page.getByTestId("liberar-aparelho-novo").click();
  await page.getByTestId("gaveta-qr").getByTestId("nome-do-aparelho").fill(`Não lido ${s}`);
  await page.getByTestId("gaveta-qr").getByTestId("gerar-qr").click();
  await expect(page.getByTestId("gaveta-qr").getByTestId("qr-codigo-texto")).toHaveText(FORMATO);
  await page.getByTestId("gaveta-qr").getByTestId("fechar-gaveta-qr").click();
  await expect
    .poll(() => consultar(`SELECT encerramento FROM aparelho_qr WHERE nome = 'Não lido ${s}'`))
    .toBe("cancelado");

  // Revogar o computador do caixa: pede o motivo; a sessão do caixa cai.
  await page.reload();
  const linha = bloco(page).getByTestId(`aparelho-Computador do caixa ${s}`);
  await expect(linha).toContainText("1 sessão aberta agora");
  await linha.getByRole("button", { name: "Revogar" }).click();
  await linha.getByRole("button", { name: /Sim, revogar/ }).click();
  await expect(linha.getByRole("alert")).toContainText("Diga por que está revogando");
  await linha.getByLabel("Por que revogar").fill("Computador trocado");
  await foto(page, "computador-revogar");
  // Se o servidor pedir confirmação (a sessão é deste aparelho), a tela mostra o aviso dele e reenvia com a confirmação.
  let pedidos = 0;
  await page.route("**/api/aparelhos/*/revogar", async (rota) => {
    if (++pedidos === 1)
      return rota.fulfill({ status: 409, json: { erro: "conflito", mensagem: "Este é o aparelho em que você está agora. Confirme para revogar.", dados: { confirmar: true } } });
    return rota.continue();
  });
  await linha.getByRole("button", { name: /Sim, revogar/ }).click();
  await expect(linha.locator('[data-testid^="confirmar-proprio-"]')).toContainText("Confirme para revogar");
  const segundo = page.waitForRequest((r) => r.url().endsWith("/revogar") && r.method() === "POST");
  await linha.getByRole("button", { name: /Confirmo: revogar/ }).click();
  expect((await segundo).postDataJSON()).toMatchObject({ motivo: "Computador trocado", confirmado: true });
  await page.unroute("**/api/aparelhos/*/revogar");
  await expect(page.getByText(`Computador do caixa ${s} foi revogado. 1 sessão aberta nele foi encerrada.`)).toBeVisible();
  await expect(page.getByTestId("aparelhos-revogados")).toContainText(`Computador do caixa ${s}`);
  await caixa.page.goto("/");
  await caixa.page.waitForURL("**/entrar");
  await caixa.contexto.close();

  // Desligar: o motivo e o código do aplicativo autenticador, na hora.
  await page.getByTestId("desligar-portao").click();
  await page.getByTestId("motivo-desligar").fill("Fim do teste de tela");
  sql("UPDATE usuario SET totp_ultimo_passo = NULL WHERE login = 'gerente.geral'");
  const certo = TOTP.generate({ secret: Secret.fromBase32(segredo) });
  await page.getByTestId("codigo-desligar").fill(certo.replace(/.$/, (c) => String((Number(c) + 5) % 10)));
  await page.getByTestId("confirmar-desligar-portao").click();
  await expect(page.getByTestId("portao-dos-aparelhos").getByRole("alert").filter({ hasText: "errado" })).toBeVisible();
  await expect(page.getByTestId("portao-ligado")).toBeVisible();
  sql("UPDATE usuario SET totp_ultimo_passo = NULL, totp_erros = 0 WHERE login = 'gerente.geral'");
  await page.getByTestId("codigo-desligar").fill(TOTP.generate({ secret: Secret.fromBase32(segredo) }));
  await page.getByTestId("confirmar-desligar-portao").click();
  await expect(page.getByTestId("portao-desligado")).toBeVisible();
});

test("Minha conta: o sócio tem \"Liberar um aparelho novo\"; o caixa, não; Aparelhos e a página do aparelho novo nos 3 tamanhos", async ({ page }) => {
  sql("UPDATE usuario SET totp_ultimo_passo = NULL WHERE login = 'gerente.geral'");
  await page.goto("/entrar");
  await page.getByLabel("Usuário").fill("gerente.geral");
  await page.getByLabel("Senha").fill(SENHA);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.getByLabel("Código do aplicativo autenticador").fill(TOTP.generate({ secret: Secret.fromBase32(segredo) }));
  await page.getByRole("button", { name: "Confirmar" }).click();
  await aguardarInicio(page);
  await page.goto("/minha-conta");
  await expect(page.getByTestId("liberar-aparelho-novo")).toBeVisible();
  for (const t of TAMANHOS) {
    await page.setViewportSize({ width: t.width, height: t.height });
    await page.goto("/configuracoes?secao=aparelhos");
    await expect(page.getByTestId("portao-dos-aparelhos")).toBeVisible();
    await semEstouroDeLargura(page);
    await foto(page, `${t.nome}-aparelhos`);
    // Um # torto não quebra a página e sai do endereço (revisão do PR 616, L1).
    await page.goto("/liberar-aparelho#%E0");
    await expect(page.getByRole("heading", { name: "Liberar este aparelho", level: 1 })).toBeVisible();
    await expect.poll(() => new URL(page.url()).hash).toBe("");
    await expect(page.getByTestId("erro-codigo-de-liberacao")).toHaveCount(0);
    await semEstouroDeLargura(page);
    await foto(page, `${t.nome}-liberar-aparelho`);
  }
  await page.context().clearCookies();
  await page.goto("/entrar");
  await page.getByLabel("Usuário").fill("caixa");
  await page.getByLabel("Senha").fill(SENHA);
  await page.getByRole("button", { name: "Entrar" }).click();
  await aguardarInicio(page);
  await page.goto("/minha-conta");
  await expect(page.getByRole("heading", { name: "Minha conta" })).toBeVisible();
  await expect(page.getByTestId("liberar-aparelho-novo")).toHaveCount(0);
});
