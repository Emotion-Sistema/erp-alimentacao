import { expect, test, type Page } from "@playwright/test";
import { consultar, entrar, janelaEmGaveta, loginDoCargo, nomesDoMenu, semEstouroDeLargura } from "./ajudas";
import { lerDados, rodarDados } from "./rodar-dados";
import { reais } from "../../../packages/dominio/src/dinheiro-comum";
import { AVISO_DA_CONCILIACAO_RESTRITA, AVISO_DE_EXTRATO_QUE_FALTA } from "../../../packages/dominio/src/financeiro-conciliacao-comum";
import { ofxSgml } from "../../../packages/dominio/testes/extrato-ficticio";

// Conciliação do extrato (E30 PR 15; decisão 0079, adendos dos PRs 13 e 14): as duas colunas e o saldo que o banco informou; a
// conciliação do aporte "restrita" para quem não é sócio; "confirmar os exatos" (com o par que ficou ambíguo); conciliar pela
// sugestão (N para 1) e à mão (o valor diferente e o depósito do cofre pedem observação); desfazer com motivo; as divergências,
// com "sem extrato para conferir" (importe, ou aguardando o próximo extrato); importar o OFX pela tela; estornar a importação
// (recusado com linha conciliada; avisa as incompletas); o modelo de colunas do CSV; a resposta perdida, o duplo toque e o
// "Descartar"; e quem não pode ver. Só dados FICTÍCIOS (conciliacao-dados.ts e extratos inventados aqui).

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

type Conta = { id: number; nome: string };
type Dados = {
  sufixo: string;
  hoje: string;
  d0: string;
  contas: { A: Conta; B: Conta; C: Conta; D: Conta };
  importacoes: { A: number; B: number; C: number };
  linhas: Record<"L1" | "L2" | "L3" | "L4" | "L5" | "L6" | "L7" | "L8" | "L9" | "B7" | "C0", number>;
  transferencia: number;
  pagamentos: Record<"p1" | "p2" | "p3" | "p4a" | "p4b" | "p5" | "p7" | "p8", { id: number; descricao: string }>;
  aporte: number;
  restrita: number;
};
let d: Dados;
test.beforeAll(() => {
  d = lerDados<Dados>("conciliacao-dados.ts");
});
// As conciliações deste arquivo são desfeitas no fim: a limpeza das contas a pagar (outro arquivo) estorna os pagamentos em
// aberto, e o pagamento conciliado não se estorna (D136).
test.afterAll(() => {
  if (d) rodarDados("conciliacao-dados.ts", ["limpar", ...Object.values(d.contas).map((c) => String(c.id))]);
});
const maisDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const curta = (dia: string) => dia.split("-").reverse().join("/");
const vigentes = (linhaId: number) =>
  Number(consultar(`SELECT count(*) FROM fin_conciliacao_linha cl JOIN fin_conciliacao_vigente v ON v.id = cl.conciliacao_id WHERE cl.linha_id = ${linhaId}`));
const conciliacoesDaLinha = (linhaId: number) => Number(consultar(`SELECT count(*) FROM fin_conciliacao_linha WHERE linha_id = ${linhaId} AND papel = 'extrato'`));
const importacoesDaConta = (contaId: number) => Number(consultar(`SELECT count(*) FROM fin_extrato_importacao WHERE conta_id = ${contaId}`));

async function abrirTela(page: Page, conta: Conta, aba = "") {
  await page.goto(`/financeiro/conciliacao?conta=${conta.id}${aba ? `&aba=${aba}` : ""}`);
  await expect(page.getByRole("heading", { level: 1, name: "Conciliação do extrato" })).toBeAttached();
  await expect(page.getByTestId("campo-conta")).toHaveValue(String(conta.id));
  await expect(page.getByTestId("numero-sem-par")).toBeVisible();
}
async function abrirLinha(page: Page, linhaId: number) {
  await page.getByRole("tab", { name: "Conciliar" }).click();
  await page.getByTestId(`linha-${linhaId}`).getByRole("button").click();
  const g = page.getByTestId("janela-linha");
  await expect(g).toBeVisible();
  return g;
}
/** O envio chega ao servidor e grava, mas a resposta se perde (como a rede caindo na volta). */
async function perderAResposta(page: Page, caminho: string) {
  await page.route(`**${caminho}`, async (r) => {
    if (r.request().method() !== "POST" || new URL(r.request().url()).pathname !== caminho) return r.fallback();
    expect((await r.fetch()).ok()).toBe(true);
    await r.abort("internetdisconnected");
  });
}
/** Um OFX inventado (a conta no banco também), como um arquivo escolhido na tela. */
const arquivoOfx = (nome: string, conta: string, lancamentos: { dia: string; centavos: number; fitid: string; memo: string }[]) => ({
  name: nome,
  mimeType: "application/x-ofx",
  buffer: Buffer.from(ofxSgml(lancamentos.map((l) => ({ dia: l.dia, valor: (l.centavos / 100).toFixed(2), fitid: l.fitid, memo: l.memo })), { conta })),
});

test("as duas colunas, o saldo que o banco informou e o aporte do sócio restrito para o financeiro", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page, d.contas.A);
  const extrato = page.getByTestId("coluna-extrato");
  for (const l of ["L1", "L2", "L3", "L4", "L5", "L6", "L7", "L8", "L9"] as const) await expect(extrato.getByTestId(`linha-${d.linhas[l]}`)).toBeVisible();
  await expect(extrato.getByTestId(`linha-${d.linhas.L1}`)).toContainText(`- ${reais(12_345)}`);
  await expect(extrato.getByTestId(`linha-${d.linhas.L1}`)).toContainText("Exata");
  const sistema = page.getByTestId("coluna-sistema");
  await expect(sistema.getByTestId(`sistema-b${d.pagamentos.p1.id}`)).toContainText(d.pagamentos.p1.descricao);
  await expect(sistema.getByTestId(`sistema-b${d.pagamentos.p3.id}`)).toContainText("Sem par");
  // A outra ponta da transferência (a conta B) aparece no lado do sistema.
  await expect(sistema.getByTestId(`sistema-l${d.linhas.B7}`)).toContainText(d.contas.B.nome);
  // O financeiro não vê o movimento dos sócios: nem o grupo dos aportes, nem o aporte.
  await expect(page.getByTestId("sistema-aportes")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(`Aporte fictício para o caixa ${d.sufixo}`);
  // O saldo: só o que veio no arquivo (o OFX inventado traz 1.000,00 no último dia), e a frase de que a comparação vem depois.
  const saldo = page.getByTestId("saldo-do-banco");
  await expect(saldo.getByTestId("saldo-informado")).toContainText(`${reais(100_000)} em ${curta(maisDias(d.d0, 10))}`);
  await expect(saldo).toContainText("A comparação com o saldo calculado pelo sistema entra com o fluxo de caixa");
  // A conciliação do aporte (feita pelo sócio) aparece restrita: só a frase, sem o aporte, sem quem conciliou, sem Desfazer.
  await expect(extrato.getByTestId(`linha-${d.linhas.L6}`)).toContainText("Conciliada (só os sócios veem)");
  const g = await abrirLinha(page, d.linhas.L6);
  await expect(g.getByTestId("conciliacao-restrita")).toHaveText(AVISO_DA_CONCILIACAO_RESTRITA);
  await expect(g).not.toContainText("Aporte de sócio");
  await expect(g).not.toContainText("Conciliada por");
  await expect(g.getByTestId("desfazer")).toHaveCount(0);
  await g.getByRole("button", { name: "Fechar" }).first().click();
  await page.getByRole("tab", { name: /^Conciliadas/ }).click();
  await expect(page.getByTestId(`conciliada-${d.restrita}`)).toContainText(AVISO_DA_CONCILIACAO_RESTRITA);
  await expect(page.getByTestId(`desfazer-conciliada-${d.restrita}`)).toHaveCount(0);
});

test("o sócio vê o aporte conciliado, com o Desfazer à mão", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await abrirTela(page, d.contas.A);
  await expect(page.getByTestId("sistema-aportes")).toContainText(`Aporte fictício para o caixa ${d.sufixo}`);
  const g = await abrirLinha(page, d.linhas.L6);
  await expect(g.getByTestId(`conciliacao-${d.restrita}`)).toContainText("Aporte de sócio");
  await expect(g.getByTestId(`conciliacao-${d.restrita}`)).toContainText("Conciliada por");
  await expect(g.getByTestId("desfazer")).toBeVisible();
});

test("confirmar os exatos: a gaveta mostra os pares; o que ficou ambíguo depois da leitura não entra e volta para conferir um a um", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page, d.contas.A);
  await expect(page.getByTestId("abrir-exatos")).toHaveText(/Confirmar os exatos \(2\)/);
  await page.getByTestId("abrir-exatos").click();
  const g = page.getByTestId("janela-exatos");
  await janelaEmGaveta(page, g);
  await expect(g.getByTestId(`exato-${d.linhas.L1}`)).toContainText(d.pagamentos.p1.descricao);
  await expect(g.getByTestId(`exato-${d.linhas.L7}`)).toContainText(`Transferência: a linha de ${d.contas.B.nome}`);
  // Depois da leitura, outro pagamento igual ao do L1 (mesmo valor e dia): o servidor confere de novo e deixa o par de fora.
  rodarDados("conciliacao-dados.ts", ["ambiguo", String(d.contas.A.id), d.d0, "12345"]);
  await g.getByTestId("confirmar-exatos").click();
  await expect(g.getByTestId("exatos-conciliados")).toHaveText("1 par conciliado.");
  await expect(g.getByTestId("exatos-ambiguos")).toContainText("1 par ficou de fora");
  await expect(g.getByTestId(`pulada-${d.linhas.L1}`)).toContainText("Apareceu outro par igual");
  expect(vigentes(d.linhas.L7)).toBe(1);
  expect(vigentes(d.linhas.B7)).toBe(1);
  expect(vigentes(d.linhas.L1)).toBe(0);
  // "Abrir a linha" leva à gaveta da linha, que agora tem duas sugestões (os dois pagamentos iguais).
  await g.getByTestId(`abrir-pulada-${d.linhas.L1}`).click();
  const linha = page.getByTestId("janela-linha");
  await expect(linha.getByTestId("sugestoes-da-linha").locator("li")).toHaveCount(2);
  await linha.getByTestId("escolher-sugestao-0").click();
  await linha.getByTestId("conciliar").click();
  await expect(linha.getByTestId("aviso-da-linha")).toHaveText("Conciliado.");
  expect(vigentes(d.linhas.L1)).toBe(1);
});

test("conciliar pela sugestão, N para 1: dois pagamentos de um dia numa linha só", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page, d.contas.A);
  const g = await abrirLinha(page, d.linhas.L3);
  const s = g.getByTestId("sugestao-0");
  await expect(s).toContainText("2 pagamentos juntos");
  await expect(s).toContainText(d.pagamentos.p4a.descricao);
  await expect(s).toContainText(d.pagamentos.p4b.descricao);
  await expect(s).toContainText("1 dia útil de distância");
  await g.getByTestId("escolher-sugestao-0").click();
  await expect(g.getByTestId("soma-escolhida")).toContainText("Valor igual");
  await g.getByTestId("conciliar").click();
  await expect(g.getByTestId("aviso-da-linha")).toHaveText("Conciliado.");
  await expect(g.getByTestId("dados-da-linha")).toContainText("Conciliada");
  expect(vigentes(d.linhas.L3)).toBe(1);
  expect(Number(consultar(`SELECT count(*) FROM fin_conciliacao_item i JOIN fin_conciliacao_vigente v ON v.id = i.conciliacao_id WHERE i.baixa_id IN (${d.pagamentos.p4a.id}, ${d.pagamentos.p4b.id})`))).toBe(2);
});

test("à mão com valor diferente: a observação é obrigatória; fica em \"valor diferente\"; desfazer pede motivo e deixa a linha livre", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page, d.contas.A);
  const g = await abrirLinha(page, d.linhas.L2);
  await expect(g.getByTestId("sem-sugestao")).toBeVisible();
  await g.getByTestId("escolher-a-mao").click();
  await expect(g.getByTestId("campo-tipo-do-par")).toHaveValue("baixa");
  await g.getByTestId(`item-b${d.pagamentos.p2.id}`).getByRole("checkbox").click();
  await expect(g.getByTestId("soma-escolhida")).toContainText(`Diferença de - ${reais(200)}`);
  await g.getByTestId("conciliar").click();
  await expect(g.getByTestId("erro-da-linha")).toHaveText("O valor é diferente: escreva a observação (por que a diferença).");
  expect(vigentes(d.linhas.L2)).toBe(0);
  await g.getByTestId("campo-observacao").fill("O banco cobrou a tarifa do boleto junto");
  await g.getByTestId("conciliar").click();
  await expect(g.getByTestId("aviso-da-linha")).toHaveText("Conciliado.");
  await expect(g.getByTestId("dados-da-linha")).toContainText("Conciliada com diferença");
  await g.getByRole("button", { name: "Fechar" }).first().click();
  // Nas divergências, "valor diferente", com a observação e o Desfazer à mão.
  await page.getByRole("tab", { name: /^Divergências/ }).click();
  const id = Number(consultar(`SELECT cl.conciliacao_id FROM fin_conciliacao_linha cl JOIN fin_conciliacao_vigente v ON v.id = cl.conciliacao_id WHERE cl.linha_id = ${d.linhas.L2}`));
  const div = page.getByTestId(`valor-diferente-${id}`);
  await expect(div).toContainText("O banco cobrou a tarifa do boleto junto");
  await expect(div).toContainText(`diferença`);
  await expect(div).toContainText(reais(200));
  await div.getByTestId(`desfazer-diferente-${id}`).click();
  const gd = page.getByTestId("janela-linha");
  await expect(gd.getByTestId("form-desfazer")).toBeVisible();
  await gd.getByTestId("confirmar-desfazer").click();
  await expect(gd.getByTestId("erro-da-linha")).toHaveText("Escreva o motivo de desfazer.");
  await gd.getByTestId("campo-motivo-desfazer").fill("Conciliei com o boleto errado");
  await gd.getByTestId("confirmar-desfazer").click();
  await expect(gd.getByTestId("aviso-da-linha")).toContainText("Conciliação desfeita.");
  await expect(gd.getByTestId("dados-da-linha")).toContainText("Sem par");
  await expect(gd.getByTestId("desfeitas-da-linha")).toContainText("Conciliei com o boleto errado");
  expect(vigentes(d.linhas.L2)).toBe(0);
  expect(consultar(`SELECT motivo FROM fin_conciliacao_desfeita WHERE conciliacao_id = ${id}`)).toBe("Conciliei com o boleto errado");
});

test("o depósito do cofre pede observação; o duplo toque não envia duas vezes; a lista e o total dos depósitos do período", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page, d.contas.A);
  const g = await abrirLinha(page, d.linhas.L4);
  await g.getByTestId("escolher-a-mao").click();
  // Para quem não é sócio, a ajuda do tipo não fala do aporte: pede para um sócio conferir o que não reconhecer (L2 da revisão do PR 818).
  const ajudaDoTipo = await g.getByTestId("campo-tipo-do-par").evaluate((e) => document.getElementById((e.getAttribute("aria-describedby") ?? "").split(" ")[0]!)?.textContent ?? "");
  expect(ajudaDoTipo).toContain("Se não reconhecer esta entrada, peça a um sócio para conferir.");
  expect(ajudaDoTipo).not.toContain("aporte");
  await g.getByTestId("campo-tipo-do-par").selectOption("deposito_cofre");
  await g.getByTestId("conciliar").click();
  await expect(g.getByTestId("erro-da-linha")).toHaveText("Escreva de onde veio o dinheiro do cofre (a observação).");
  await g.getByTestId("campo-observacao").fill("Dinheiro do cofre de sexta e sábado");
  let envios = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === "/api/financeiro/conciliacao") envios++;
  });
  await g.getByTestId("conciliar").dblclick();
  await expect(g.getByTestId("aviso-da-linha")).toHaveText("Conciliado.");
  expect(envios).toBe(1);
  expect(conciliacoesDaLinha(d.linhas.L4)).toBe(1);
  await g.getByRole("button", { name: "Fechar" }).first().click();
  const depositos = page.getByTestId("depositos-do-cofre");
  await expect(depositos).toContainText("Dinheiro do cofre de sexta e sábado");
  await expect(depositos.getByTestId("total-dos-depositos")).toContainText(reais(30_000));
});

test("a resposta perdida: a tela relê e mostra o que entrou; sem leitura, o aviso fica até a tela confirmar", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page, d.contas.A);
  let g = await abrirLinha(page, d.linhas.L9);
  await g.getByTestId("escolher-sugestao-0").click();
  // A resposta do envio se perde, e a leitura de depois também falha: a pendência fica.
  await perderAResposta(page, "/api/financeiro/conciliacao");
  await page.route("**/api/financeiro/conciliacao?*", (r) => r.abort("internetdisconnected"));
  await g.getByTestId("conciliar").click();
  await expect(g.getByTestId("erro-da-linha")).toContainText("Sem conexão com o servidor.");
  await expect(g.getByTestId("aviso-pendente")).toContainText("Tocar em Conciliar com o mesmo par confere sem gravar de novo.");
  expect(vigentes(d.linhas.L9)).toBe(1);
  await g.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByTestId(`aviso-pendente-linha-${d.linhas.L9}`)).toBeVisible();
  // A rede volta: tocar de novo no mesmo par confere sem gravar outra vez (o servidor devolve a que existe).
  await page.unroute("**/api/financeiro/conciliacao");
  await page.unroute("**/api/financeiro/conciliacao?*");
  await page.getByTestId(`conferir-pendente-${d.linhas.L9}`).click();
  g = page.getByTestId("janela-linha");
  // A gaveta abriu com a leitura antiga (a linha ainda sem par), com o par guardado: Conciliar de novo.
  await g.getByTestId("conciliar").click();
  await expect(g.getByTestId("aviso-da-linha")).toHaveText("Este par já estava conciliado: nada mudou.");
  await expect(g.getByTestId("aviso-pendente")).toHaveCount(0);
  expect(conciliacoesDaLinha(d.linhas.L9)).toBe(1);
  await g.getByRole("button", { name: "Fechar" }).first().click();
  await expect(page.getByTestId(`aviso-pendente-linha-${d.linhas.L9}`)).toHaveCount(0);
});

test("divergências: sem par no sistema, sem par no extrato e sem extrato para conferir (importe; ou aguardando o próximo extrato)", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page, d.contas.A, "divergencias");
  await expect(page.getByTestId(`sem-par-sistema-${d.linhas.L5}`)).toContainText("TARIFA FICTICIA");
  await expect(page.getByTestId(`sem-par-extrato-baixa-${d.pagamentos.p3.id}`)).toContainText(d.pagamentos.p3.descricao);
  const semExtrato = page.getByTestId("sem-extrato-para-conferir");
  await expect(semExtrato.getByTestId("aviso-de-extrato")).toHaveText(AVISO_DE_EXTRATO_QUE_FALTA);
  await expect(semExtrato).toContainText(`Sem extrato importado a partir de ${curta(maisDias(d.d0, 11))}: importe o extrato desses dias.`);
  await expect(semExtrato).toContainText(d.pagamentos.p5.descricao);
  await expect(semExtrato.getByTestId("importar-da-divergencia")).toBeVisible();
  // A conta C tem extrato até hoje: o pagamento de ontem ainda não pode estar no extrato. A tela diz "aguardando", não "importe".
  await page.getByTestId("campo-conta").selectOption(String(d.contas.C.id));
  const c = page.getByTestId("sem-extrato-para-conferir");
  await expect(c.getByTestId("aviso-aguardando-extrato")).toContainText("Aguardando o próximo extrato");
  await expect(c).toContainText(`Aguardando o próximo extrato (a partir de ${curta(maisDias(d.hoje, 1))}).`);
  await expect(c).toContainText(d.pagamentos.p7.descricao);
  await expect(c).not.toContainText("importe");
  await expect(c.getByTestId("aviso-de-extrato")).toHaveCount(0);
  await expect(c.getByTestId("importar-da-divergencia")).toHaveCount(0);
});

test("importar o OFX pela tela: a resposta perdida, o mesmo arquivo de novo não duplica, \"Descartar\" com confirmação; o original com o aviso", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page, d.contas.D, "extratos");
  await expect(page.getByTestId("sem-importacao")).toBeVisible();
  const conta = `${Date.now() % 1_000_000}${Math.floor(Math.random() * 1000)}`;
  const X = arquivoOfx("extrato-x.ofx", conta, [
    { dia: maisDias(d.d0, 1), centavos: 1_111, fitid: `X1${d.sufixo}`, memo: "CREDITO X UM" },
    { dia: maisDias(d.d0, 2), centavos: 2_222, fitid: `X2${d.sufixo}`, memo: "CREDITO X DOIS" },
  ]);
  const Y = arquivoOfx("extrato-y.ofx", conta, [
    { dia: maisDias(d.d0, 2), centavos: 2_222, fitid: `X2${d.sufixo}`, memo: "CREDITO X DOIS" },
    { dia: maisDias(d.d0, 3), centavos: 3_333, fitid: `Y3${d.sufixo}`, memo: "CREDITO Y TRES" },
  ]);
  await page.getByTestId("importar-extrato").click();
  const g = page.getByTestId("janela-importar");
  await janelaEmGaveta(page, g);
  await expect(g.getByTestId("campo-conta-do-extrato")).toHaveValue(String(d.contas.D.id));
  await expect(g.getByTestId("campo-modelo-do-extrato")).toHaveValue("");
  await g.getByTestId("enviar-extrato").click();
  await expect(g.getByTestId("erro-do-importar")).toContainText("Escolha o arquivo do extrato");
  await g.getByTestId("arquivo-do-extrato").setInputFiles(X);
  await expect(g.getByTestId("arquivo-escolhido")).toContainText("extrato-x.ofx");
  await perderAResposta(page, "/api/financeiro/extratos");
  await g.getByTestId("enviar-extrato").click();
  await expect(g.getByTestId("erro-do-importar")).toContainText("Sem conexão com o servidor.");
  await expect(g.getByTestId("aviso-pendente")).toContainText("Envie o mesmo arquivo (extrato-x.ofx) de novo");
  expect(importacoesDaConta(d.contas.D.id)).toBe(1);
  await page.unroute("**/api/financeiro/extratos");
  // O mesmo arquivo de novo: o servidor devolve a importação que já existe (nada novo) e a pendência some.
  await g.getByTestId("arquivo-do-extrato").setInputFiles(X);
  await g.getByTestId("enviar-extrato").click();
  await expect(g.getByTestId("aviso-do-importar")).toHaveText("Este arquivo já tinha sido importado nesta conta: nada novo entrou.");
  await expect(g.getByTestId("aviso-pendente")).toHaveCount(0);
  expect(importacoesDaConta(d.contas.D.id)).toBe(1);
  // O Y se sobrepõe ao X: grava só o lançamento novo. A resposta se perde; a pessoa descarta o aviso (com confirmação).
  await g.getByTestId("arquivo-do-extrato").setInputFiles(Y);
  await perderAResposta(page, "/api/financeiro/extratos");
  await g.getByTestId("enviar-extrato").click();
  await expect(g.getByTestId("aviso-pendente")).toBeVisible();
  await g.getByTestId("descartar-envio").click();
  await expect(g.getByTestId("aviso-pendente")).toContainText("descartar só tira este aviso");
  await g.getByTestId("confirmar-descartar-envio").click();
  await expect(g.getByTestId("aviso-pendente")).toHaveCount(0);
  await page.unroute("**/api/financeiro/extratos");
  expect(importacoesDaConta(d.contas.D.id)).toBe(2);
  expect(consultar(`SELECT linhas_novas || '/' || linhas_ja_importadas FROM fin_extrato_importacao WHERE conta_id = ${d.contas.D.id} ORDER BY id DESC LIMIT 1`)).toBe("1/1");
  await g.getByRole("button", { name: "Cancelar" }).click();
  // A lista das importações com o original para baixar e, ao lado, o aviso das fórmulas (L3 da revisão do PR 787).
  const x = Number(consultar(`SELECT min(id) FROM fin_extrato_importacao WHERE conta_id = ${d.contas.D.id}`));
  await expect(page.getByTestId(`importacao-${x}`)).toBeVisible();
  await expect(page.getByTestId(`aviso-do-original-${x}`)).toHaveText("O CSV original pode ter fórmulas: abra com cuidado numa planilha (como texto, ou importando sem fórmulas).");
  const baixar = page.getByTestId(`baixar-original-${x}`);
  await expect(baixar).toHaveAttribute("href", `/api/financeiro/extratos/arquivo?id=${x}`);
  const resposta = await page.request.get(`/api/financeiro/extratos/arquivo?id=${x}`);
  expect(resposta.headers()["content-disposition"]).toMatch(/^attachment;/);
  expect(await resposta.text()).toBe(X.buffer.toString());
});

test("estornar a importação: com linha conciliada, a mensagem do servidor; sem, estorna e avisa as que ficaram incompletas", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page, d.contas.A, "extratos");
  await page.getByTestId(`abrir-importacao-${d.importacoes.A}`).click();
  let g = page.getByTestId("janela-importacao");
  await expect(g.getByTestId(`baixar-original-${d.importacoes.A}`)).toBeVisible();
  await expect(g.getByTestId(`aviso-do-original-${d.importacoes.A}`)).toBeVisible();
  await g.getByTestId("estornar-importacao").click();
  await g.getByTestId("campo-motivo-estorno").fill("Conta errada no teste");
  await g.getByTestId("confirmar-estorno-importacao").click();
  // O aporte conciliado é de um sócio: o financeiro lê que um sócio precisa desfazer (sem dizer o que é; L4 da revisão do PR 802).
  await expect(g.getByTestId("erro-da-importacao")).toContainText("um sócio precisa desfazer a conciliação antes de estornar");
  expect(consultar(`SELECT count(*) FROM fin_extrato_estorno WHERE importacao_id = ${d.importacoes.A}`)).toBe("0");
  await g.getByRole("button", { name: "Voltar" }).click();
  await g.getByRole("button", { name: "Fechar" }).first().click();
  // A conta D: o X estornado deixa o Y incompleto (a linha que o Y tinha como "já importada" era do X).
  await page.getByTestId("campo-conta").selectOption(String(d.contas.D.id));
  const [x, y] = consultar(`SELECT string_agg(id::text, ',' ORDER BY id) FROM fin_extrato_importacao WHERE conta_id = ${d.contas.D.id}`).split(",").map(Number) as [number, number];
  await page.getByTestId(`abrir-importacao-${x}`).click();
  g = page.getByTestId("janela-importacao");
  await g.getByTestId("estornar-importacao").click();
  await g.getByTestId("confirmar-estorno-importacao").click();
  await expect(g.getByTestId("erro-da-importacao")).toHaveText("Escreva o motivo do estorno.");
  await g.getByTestId("campo-motivo-estorno").fill("Extrato baixado do período errado");
  await g.getByTestId("confirmar-estorno-importacao").click();
  await expect(g.getByTestId("aviso-do-estorno")).toContainText("Importação estornada");
  await expect(g.getByTestId("aviso-das-incompletas")).toHaveText(`A importação ${y} tinha linhas desta. Envie de novo esse arquivo para completar.`);
  await expect(g).toContainText("Estornada");
  await expect(g.getByTestId("estornar-importacao")).toHaveCount(0);
  expect(consultar(`SELECT motivo FROM fin_extrato_estorno WHERE importacao_id = ${x}`)).toBe("Extrato baixado do período errado");
});

test("o modelo de colunas do CSV: confere antes, cadastra e aparece no importar; o CSV no período do OFX é recusado com a mensagem do servidor", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page, d.contas.D, "extratos");
  await page.getByTestId("cadastrar-modelo").click();
  const m = page.getByTestId("janela-modelo");
  await m.getByTestId("campo-nome-do-modelo").fill(`Modelo fictício ${d.sufixo}`);
  await m.getByTestId("campo-coluna-data").fill("Data");
  await m.getByTestId("campo-coluna-descricao").fill("Histórico");
  await m.getByTestId("salvar-modelo").click();
  await expect(m.getByTestId("erro-do-modelo")).toHaveText("Escreva o nome da coluna do valor.");
  await m.getByTestId("campo-coluna-valor").fill("Valor");
  await m.getByTestId("salvar-modelo").click();
  // Cadastrado: a gaveta do importar abre de novo, com o modelo na lista do formato.
  const g = page.getByTestId("janela-importar");
  await expect(g).toBeVisible();
  const opcao = g.getByTestId("campo-modelo-do-extrato").locator("option", { hasText: `CSV: Modelo fictício ${d.sufixo}` });
  await expect(opcao).toHaveCount(1);
  await g.getByTestId("campo-modelo-do-extrato").selectOption({ label: `CSV: Modelo fictício ${d.sufixo}` });
  const csv = `Data;Histórico;Valor\n${curta(maisDias(d.d0, 2))};CREDITO CSV;44,44\n`;
  await g.getByTestId("arquivo-do-extrato").setInputFiles({ name: "extrato.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await g.getByTestId("enviar-extrato").click();
  await expect(g.getByTestId("erro-do-importar")).toContainText("Importe no mesmo formato.");
  await expect(g.getByTestId("aviso-pendente")).toHaveCount(0);
});

for (const cargo of ["caixa", "gerente"])
  test(`${cargo} não vê o item do menu nem a tela, e a API recusa`, async ({ page }) => {
    await entrar(page, loginDoCargo(cargo));
    const nomes = await nomesDoMenu(page);
    expect(nomes.length).toBeGreaterThan(0);
    expect(nomes).not.toContain("Conciliação do extrato");
    expect(nomes).not.toContain("Conciliação");
    await page.goto(`/financeiro/conciliacao?conta=${d.contas.A.id}`);
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    await expect(page.getByTestId("conciliacao")).toHaveCount(0);
    expect((await page.request.get(`/api/financeiro/conciliacao?contaId=${d.contas.A.id}`)).status()).toBe(403);
    expect((await page.request.get(`/api/financeiro/extratos?contaId=${d.contas.A.id}`)).status()).toBe(403);
    expect((await page.request.post("/api/financeiro/conciliacao", { data: { linhaId: d.linhas.L5, tipo: "deposito_cofre", observacao: "Não pode" } })).status()).toBe(403);
    expect(vigentes(d.linhas.L5)).toBe(0);
  });

test("o financeiro tem o item no menu, com o mesmo nome da tela", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page, d.contas.A);
  expect(await nomesDoMenu(page)).toContain("Conciliação do extrato");
});

test("a leitura que falha com a tela cheia: o erro com \"Tentar de novo\" e o aviso de que é da leitura anterior", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page, d.contas.A);
  await page.route("**/api/financeiro/conciliacao?*", (r) => r.abort("internetdisconnected"));
  await page.getByRole("button", { name: "Este mês" }).click();
  const aviso = page.getByTestId("erro-com-dados-anteriores");
  await expect(aviso).toContainText("Sem conexão com o servidor.");
  await expect(aviso).toContainText("O que está abaixo é da leitura anterior");
  await expect(page.getByTestId("coluna-extrato")).toBeVisible();
  await page.unroute("**/api/financeiro/conciliacao?*");
  await aviso.getByTestId("tentar-de-novo").click();
  await expect(page.getByTestId("erro-com-dados-anteriores")).toHaveCount(0);
  await expect(page.getByTestId("numero-sem-par")).toBeVisible();
});

test.describe("no celular", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("as duas colunas uma embaixo da outra, sem estouro de largura, e a gaveta da linha", async ({ page }) => {
    await entrar(page, loginDoCargo("financeiro"));
    await abrirTela(page, d.contas.A);
    await expect(page.getByTestId("coluna-extrato")).toBeVisible();
    await expect(page.getByTestId("coluna-sistema")).toBeVisible();
    await semEstouroDeLargura(page);
    await abrirLinha(page, d.linhas.L8);
    await semEstouroDeLargura(page);
  });
});
