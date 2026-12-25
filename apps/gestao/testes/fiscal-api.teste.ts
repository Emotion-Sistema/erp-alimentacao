/**
 * Notas fiscais pela API (E20 parte 1; decisão 0048), contra PostgreSQL real: a lista e a gaveta, reenviar depois de
 * corrigir o cadastro fiscal do produto, cancelar dentro do prazo, a configuração fiscal (ambiente travado) e o que
 * cada cargo recebe (a matriz completa, cargo por cargo, está em matriz-api.teste.ts). O emissor é o de simulação,
 * injetado aqui; códigos fiscais FICTÍCIOS (só o formato vale).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TOTP } from "otpauth";
import { criarBanco, sql, type Banco } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  calcularConta,
  criarTerminal,
  cpfFicticio, criarUsuario,
  EmissorFiscalSimulado,
  enviarRodada,
  lancarItem,
  receberPagamento,
  rodarFiscal,
  salvarCategoria,
  salvarConfigFiscal,
  salvarProduto,
  salvarTipoDeProducao,
  semear,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  type Ator,
  type DetalheDaNota,
  type NotaNaLista,
  type TelaDaConfigFiscal,
} from "@erp/dominio";
import * as r from "../src/servidor/rotas";
import { abrirSempre, atorDoCargo } from "../../../packages/dominio/testes/apoio";

const BASE = "http://gestao.teste";
/** Sem limite de relógio (como em fiscal.teste.ts): numa máquina carregada, 300 ms estouravam no meio de uma chamada normal. */
const RAPIDO = { limiteEsgotado: () => new Promise<never>(() => undefined), esperaSegundos: 0, perdidoSegundos: 0 };
let db: Banco;
let emissor: EmissorFiscalSimulado;
let socio: Ator;
let atendente: Ator;
let caixa: Ator;
let cookies: Record<"socio" | "gerente" | "supervisor" | "caixa" | "financeiro" | "contador", string>;
let cat: number;
let tipo: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `fiscal-api-${sufixo}-${++n}`;
const configPadrao = { emissaoLigada: true, regime: "a_definir", numeracao: "provedor", serie: null, ultimoNumero: null, prazoCancelamentoMinutos: 30 };

function req(caminho: string, metodo: string, cookie?: string, corpo?: unknown) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  if (corpo !== undefined) headers.set("content-type", "application/json");
  return new Request(BASE + caminho, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
}

async function entrarComo(login: string): Promise<string> {
  const e = await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login, senha: SENHA_DE_TESTE }));
  expect(e.status, login).toBe(200);
  const cookie = (e.headers.get("set-cookie") ?? "").split(";")[0]!;
  const corpo = (await e.json()) as { segundoFator: string; id: number };
  if (corpo.segundoFator !== "pendente") return cookie;
  await db.updateTable("usuario").set({ totp_segredo: null, totp_pendente: null, totp_ultimo_passo: null }).where("id", "=", corpo.id).execute();
  const { segredo } = (await (await r.novoSegundoFator(req("/api/segundo-fator", "POST", cookie, {}))).json()) as { segredo: string };
  const codigo = TOTP.generate({ secret: new TOTP({ secret: segredo }).secret });
  expect((await r.confirmarSegundo(req("/api/sessao/segundo-fator", "POST", cookie, { codigo }))).status).toBe(200);
  return cookie;
}

const criados: number[] = [];
/** Um pedido pago de um produto (com ou sem cadastro fiscal) e a nota criada pelo worker. */
async function notaDeUmPedido(comFiscal: boolean): Promise<{ pedidoId: number; produtoId: number }> {
  const p = await salvarProduto(db, socio, { nome: `Prod fiscal api ${sufixo} ${++n}`, categoriaId: cat, precoCentavos: 1800, tipoProducaoId: tipo, tempoPreparoMin: 5 });
  if (comFiscal) await r.gravarFiscalDeProduto(req("/api/cadastros/produtos/fiscal", "POST", cookies.socio, { produtoId: p.id, ncm: "12345678", cfop: "1234", cst: "12", origem: "9" }));
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
  criados.push(pedidoId);
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  const total = (await calcularConta(db, pedidoId)).totalCentavos;
  await receberPagamento(db, caixa, { pedidoId, forma: "debito", valorCentavos: total, bandeira: "Teste", comprovante: "123456", chave: ch() });
  await rodarFiscal(db, emissor, RAPIDO);
  return { pedidoId, produtoId: p.id };
}
async function lista(cookie: string, situacao = "todas") {
  const resp = await r.verNotasFiscais(req(`/api/fiscal/notas?situacao=${situacao}`, "GET", cookie));
  return { status: resp.status, corpo: (await resp.json()) as NotaNaLista[] };
}
/**
 * Supervisor e caixa veem só as notas de hoje (decisão 0048, H2): a nota passa a ser "pedida" 12 horas à frente do agora do
 * banco, para o teste não depender da hora em que roda (perto da meia-noite). Só no banco de teste, por cima do gatilho.
 */
async function paraHoje(id: number) {
  if (!/_teste(\?|$)/.test(process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste")) throw new Error("Só no banco de teste.");
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE fiscal_documento SET criado_em = clock_timestamp() + interval '12 hours' WHERE id = ${id}`.execute(trx);
  });
}
const idDaNota = async (pedidoId: number) => (await sql<{ id: number }>`SELECT id FROM fiscal_documento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;

beforeAll(async () => {
  db = criarBanco(process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste", 5);
  r.usarBanco(() => db);
  await semear(db);
  await abrirSempre(db);
  emissor = new EmissorFiscalSimulado(db, { env: { NODE_ENV: "test" } });
  r.usarEmissorFiscal(() => emissor);
  socio = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, socio, { nome: `Fiscal api ${sufixo}` })).id;
  tipo = (await salvarTipoDeProducao(db, socio, { nome: `Chapa fiscal api ${sufixo}`, area: "cozinha" })).id;
  const login = `fiscal.api.cx.${sufixo}`;
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Caixa fiscal api ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, socio, { nome: `Fiscal api ${sufixo}` })).id;
  await abrirCaixa(db, caixa, { terminalId: t, fundo: {}, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
  cookies = {
    socio: await entrarComo("gerente.geral"),
    gerente: await entrarComo("gerente"),
    supervisor: await entrarComo("supervisor"),
    caixa: await entrarComo(login),
    financeiro: await entrarComo("financeiro"),
    contador: await entrarComo("contador"),
  };
  await salvarConfigFiscal(db, socio, configPadrao, emissor);
});
afterAll(async () => {
  await salvarConfigFiscal(db, socio, { ...configPadrao, emissaoLigada: false, prazoCancelamentoMinutos: null }, emissor);
  r.usarEmissorFiscal(() => null);
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criados}::int[]), 'cancelado', ${socio.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-fiscal-api-' || s.id, s.operador_id FROM caixa_sessao s WHERE s.fechada_em IS NULL AND s.operador_id = ${caixa.usuarioId}`.execute(db);
  await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = ${caixa.usuarioId}`.execute(db);
  await db.destroy();
});

describe("notas fiscais pela API", () => {
  it("produto sem NCM: a nota é rejeitada no sistema; corrige pelo cadastro, reenvia pela API e autoriza", async () => {
    const { pedidoId, produtoId } = await notaDeUmPedido(false);
    const id = await idDaNota(pedidoId);
    const l = await lista(cookies.gerente, "rejeitada");
    expect(l.status).toBe(200);
    expect(l.corpo.find((x) => x.id === id)).toMatchObject({ situacao: "rejeitada", motivo: expect.stringMatching(/^Falta o NCM/) });
    const g = (await (await r.verNotaFiscal(req(`/api/fiscal/nota?id=${id}`, "GET", cookies.gerente))).json()) as DetalheDaNota;
    expect(g).toMatchObject({ podeReenviar: true, simulacao: true });
    // O gerente (não sócio) não muda o cadastro fiscal; o sócio muda.
    expect((await r.gravarFiscalDeProduto(req("/api/cadastros/produtos/fiscal", "POST", cookies.gerente, { produtoId, ncm: "12345678", cfop: "1234", cst: "12", origem: "9" }))).status).toBe(403);
    const formato = await r.gravarFiscalDeProduto(req("/api/cadastros/produtos/fiscal", "POST", cookies.socio, { produtoId, ncm: "123", cfop: "1234", cst: "12", origem: "9" }));
    expect(formato.status).toBe(400);
    expect(((await formato.json()) as { erro: string; mensagem?: string }).mensagem ?? "").toMatch(/NCM: 8 números/);
    expect((await r.gravarFiscalDeProduto(req("/api/cadastros/produtos/fiscal", "POST", cookies.socio, { produtoId, ncm: "1234.56.78", cfop: "1234", cst: "12", origem: "9" }))).status).toBe(200);
    const lido = await (await r.verFiscalDeProduto(req(`/api/cadastros/produtos/fiscal?id=${produtoId}`, "GET", cookies.gerente))).json();
    expect(lido).toMatchObject({ fiscal: { ncm: "12345678" }, podeMudar: false });
    // O financeiro e o contador não reenviam. H2 respondida em 18/12/2026: o caixa reenvia (a resposta vem sem valores).
    await paraHoje(id);
    expect((await r.reenviarNotaFiscal(req("/api/fiscal/nota/reenviar", "POST", cookies.financeiro, { id }))).status).toBe(403);
    expect((await r.reenviarNotaFiscal(req("/api/fiscal/nota/reenviar", "POST", cookies.contador, { id }))).status).toBe(403);
    const re = await r.reenviarNotaFiscal(req("/api/fiscal/nota/reenviar", "POST", cookies.caixa, { id }));
    expect(re.status).toBe(200);
    const doCaixa = (await re.json()) as DetalheDaNota;
    expect(doCaixa).toMatchObject({ situacao: "pendente", totalCentavos: null, venda: null, envios: [] });
    expect(JSON.stringify(doCaixa)).not.toMatch(/Centavos":\d/);
    await rodarFiscal(db, emissor, RAPIDO);
    const depois = (await (await r.verNotaFiscal(req(`/api/fiscal/nota?id=${id}`, "GET", cookies.contador))).json()) as DetalheDaNota;
    expect(depois).toMatchObject({ situacao: "autorizada", podeReenviar: false, podeCancelar: false });
    expect(depois.chave).toMatch(/^SIMULADA-/);
  });

  it("o supervisor reenvia pela API (H2, 18/12/2026); o atendente não", async () => {
    const { pedidoId, produtoId } = await notaDeUmPedido(false);
    const id = await idDaNota(pedidoId);
    expect((await r.reenviarNotaFiscal(req("/api/fiscal/nota/reenviar", "POST", await entrarComo("atendente"), { id }))).status).toBe(403);
    await r.gravarFiscalDeProduto(req("/api/cadastros/produtos/fiscal", "POST", cookies.socio, { produtoId, ncm: "12345678", cfop: "1234", cst: "12", origem: "9" }));
    await paraHoje(id);
    const lidaPeloSupervisor = (await (await r.verNotaFiscal(req(`/api/fiscal/nota?id=${id}`, "GET", cookies.supervisor))).json()) as DetalheDaNota;
    expect(lidaPeloSupervisor).toMatchObject({ situacao: "rejeitada", podeReenviar: true, podeCancelar: false, podeDescartar: false, venda: null, totalCentavos: null });
    const re = await r.reenviarNotaFiscal(req("/api/fiscal/nota/reenviar", "POST", cookies.supervisor, { id }));
    expect(re.status).toBe(200);
    expect(((await re.json()) as DetalheDaNota).situacao).toBe("pendente");
    await rodarFiscal(db, emissor, RAPIDO);
    expect((await (await r.verNotaFiscal(req(`/api/fiscal/nota?id=${id}`, "GET", cookies.supervisor))).json()) as DetalheDaNota).toMatchObject({ situacao: "autorizada", podeCancelar: false });
  });

  it("cancelar dentro do prazo pela API: só a gerência (o caixa e o supervisor, não); o motivo é obrigatório; o worker cancela no emissor", async () => {
    const { pedidoId } = await notaDeUmPedido(true);
    const id = await idDaNota(pedidoId);
    expect((await r.cancelarNotaFiscal(req("/api/fiscal/nota/cancelar", "POST", cookies.contador, { id, motivo: "Cliente desistiu" }))).status).toBe(403);
    // H2 (18/12/2026): o caixa e o supervisor emitem, mas não cancelam (403, com a recusa na auditoria) nem descartam.
    for (const quem of ["caixa", "supervisor"] as const) {
      const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'fiscal.cancelar' AND resultado = 'recusado'`.execute(db)).rows[0]!.n;
      expect((await r.cancelarNotaFiscal(req("/api/fiscal/nota/cancelar", "POST", cookies[quem], { id, motivo: "Cliente desistiu" }))).status, quem).toBe(403);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'fiscal.cancelar' AND resultado = 'recusado'`.execute(db)).rows[0]!.n, quem).toBe(antes + 1);
      expect((await r.descartarNotaFiscal(req("/api/fiscal/nota/descartar", "POST", cookies[quem], { id, motivo: "Não vai" }))).status, quem).toBe(403);
    }
    expect((await (await r.verNotaFiscal(req(`/api/fiscal/nota?id=${id}`, "GET", cookies.gerente))).json()) as DetalheDaNota).toMatchObject({ situacao: "autorizada" });
    expect((await r.cancelarNotaFiscal(req("/api/fiscal/nota/cancelar", "POST", cookies.gerente, { id }))).status).toBe(400);
    const c = await r.cancelarNotaFiscal(req("/api/fiscal/nota/cancelar", "POST", cookies.gerente, { id, motivo: "Cliente desistiu" }));
    expect(c.status).toBe(200);
    expect(((await c.json()) as DetalheDaNota).situacao).toBe("cancelamento_pedido");
    await rodarFiscal(db, emissor, RAPIDO);
    const d = (await (await r.verNotaFiscal(req(`/api/fiscal/nota?id=${id}`, "GET", cookies.socio))).json()) as DetalheDaNota;
    expect(d.situacao).toBe("cancelada");
    expect(d.historico.find((h) => h.situacao === "cancelamento_pedido")).toMatchObject({ motivo: "Cliente desistiu" });
  });

  it("o caixa vê a situação na conta; a lista e a gaveta, ele e o supervisor veem só as notas de hoje e SEM valores (H2)", async () => {
    const { pedidoId } = await notaDeUmPedido(true);
    const id = await idDaNota(pedidoId);
    const conta = (await (await r.verContaDoPedido(req(`/api/caixa/conta?id=${pedidoId}`, "GET", cookies.caixa))).json()) as { notaFiscal: unknown };
    expect(conta.notaFiscal).toEqual({ situacao: "autorizada", texto: "Nota autorizada.", motivo: null });
    await paraHoje(id);
    for (const quem of ["caixa", "supervisor"] as const) {
      const l = await lista(cookies[quem]);
      expect(l.status, quem).toBe(200);
      expect(l.corpo.find((x) => x.id === id), quem).toMatchObject({ situacao: "autorizada", totalCentavos: null });
      expect(JSON.stringify(l.corpo), quem).not.toMatch(/Centavos":\d/);
      const g = await r.verNotaFiscal(req(`/api/fiscal/nota?id=${id}`, "GET", cookies[quem]));
      expect(g.status, quem).toBe(200);
      const texto = await g.text();
      expect(texto, quem).not.toMatch(/Centavos":\d/);
      expect(JSON.parse(texto), quem).toMatchObject({ venda: null, envios: [], podeCancelar: false, podeDescartar: false });
      // A configuração fiscal continua só para quem vê o fiscal.
      expect((await r.verConfiguracaoFiscal(req("/api/fiscal/config", "GET", cookies[quem]))).status, quem).toBe(403);
    }
    // A gerência vê com o valor.
    expect((await lista(cookies.gerente)).corpo.find((x) => x.id === id)!.totalCentavos).toBe(1800);
    // Quem nem vê nem emite (o atendente): 403, e a recusa fica na auditoria como "ver" (fiscal.ver; revisão do PR 350).
    const atendenteCookie = await entrarComo("atendente");
    const antes = (await sql<{ m: number | null }>`SELECT max(id)::int AS m FROM auditoria`.execute(db)).rows[0]!.m ?? 0;
    expect((await lista(atendenteCookie)).status).toBe(403);
    expect((await r.verNotaFiscal(req(`/api/fiscal/nota?id=${id}`, "GET", atendenteCookie))).status).toBe(403);
    expect((await sql<{ acao: string }>`SELECT acao FROM auditoria WHERE id > ${antes} AND resultado = 'recusado' ORDER BY id`.execute(db)).rows).toEqual([{ acao: "fiscal.ver" }, { acao: "fiscal.ver" }]);
  });

  it("configuração fiscal: o ambiente fica em homologação; o gerente lê e não muda; nota de outro id: não encontrada", async () => {
    const t = (await (await r.verConfiguracaoFiscal(req("/api/fiscal/config", "GET", cookies.gerente))).json()) as TelaDaConfigFiscal;
    expect(t).toMatchObject({ podeMudar: false, config: { ambiente: "homologacao" }, emissor: { simulacao: true } });
    expect((await r.gravarConfiguracaoFiscal(req("/api/fiscal/config", "POST", cookies.gerente, configPadrao))).status).toBe(403);
    expect((await r.gravarConfiguracaoFiscal(req("/api/fiscal/config", "POST", cookies.socio, { ...configPadrao, ambiente: "producao" }))).status).toBe(400);
    const ok = await r.gravarConfiguracaoFiscal(req("/api/fiscal/config", "POST", cookies.socio, { ...configPadrao, regime: "simples_nacional" }));
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as TelaDaConfigFiscal).config).toMatchObject({ regime: "simples_nacional", por: expect.any(String) });
    await r.gravarConfiguracaoFiscal(req("/api/fiscal/config", "POST", cookies.socio, configPadrao));
    expect((await r.verNotaFiscal(req("/api/fiscal/nota?id=999999999", "GET", cookies.socio))).status).toBe(404);
    expect((await r.verNotaFiscal(req("/api/fiscal/nota?id=abc", "GET", cookies.socio))).status).toBe(400);
  });
});

describe("revisão pela API: emitir de novo, descartar e o que o gerente vê", () => {
  it("cancelada com a conta ainda paga: o caixa e o supervisor recebem 403 (H12); a gerência emite de novo e cria a sequência 2; descartar pede motivo e fiscal.cancelar", async () => {
    const { pedidoId } = await notaDeUmPedido(true);
    const id = await idDaNota(pedidoId);
    await r.cancelarNotaFiscal(req("/api/fiscal/nota/cancelar", "POST", cookies.gerente, { id, motivo: "Cancelada por engano" }));
    await rodarFiscal(db, emissor, RAPIDO);
    expect((await r.emitirNotaFiscalDeNovo(req("/api/fiscal/nota/emitir-de-novo", "POST", cookies.financeiro, { id }))).status).toBe(403);
    // H12 (revisão do PR 350): a nota que a gerência cancelou, só a gerência emite de novo.
    await paraHoje(id);
    for (const quem of ["caixa", "supervisor"] as const) {
      const recusa = await r.emitirNotaFiscalDeNovo(req("/api/fiscal/nota/emitir-de-novo", "POST", cookies[quem], { id }));
      expect(recusa.status, quem).toBe(403);
      expect(((await recusa.json()) as { mensagem: string }).mensagem, quem).toBe("Esta nota foi cancelada pela gerência; só a gerência emite de novo.");
    }
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fiscal_documento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n).toBe(1);
    const novo = await r.emitirNotaFiscalDeNovo(req("/api/fiscal/nota/emitir-de-novo", "POST", cookies.gerente, { id }));
    expect(novo.status).toBe(200);
    const n = (await novo.json()) as DetalheDaNota;
    expect(n.id).not.toBe(id);
    expect(n.situacao).toBe("pendente");
    // Descartar: só nota nunca autorizada; motivo obrigatório; quem só vê é recusado.
    expect(n.venda).not.toBeNull();
    expect((await r.descartarNotaFiscal(req("/api/fiscal/nota/descartar", "POST", cookies.contador, { id: n.id, motivo: "Não vai" }))).status).toBe(403);
    expect((await r.descartarNotaFiscal(req("/api/fiscal/nota/descartar", "POST", cookies.caixa, { id: n.id, motivo: "Não vai" }))).status).toBe(403);
    expect((await r.descartarNotaFiscal(req("/api/fiscal/nota/descartar", "POST", cookies.gerente, { id: n.id }))).status).toBe(400);
    const desc = await r.descartarNotaFiscal(req("/api/fiscal/nota/descartar", "POST", cookies.gerente, { id: n.id, motivo: "Teste da API" }));
    expect(desc.status).toBe(200);
    expect(((await desc.json()) as DetalheDaNota).situacao).toBe("descartada");
    expect((await r.descartarNotaFiscal(req("/api/fiscal/nota/descartar", "POST", cookies.gerente, { id, motivo: "Já cancelada" }))).status).toBe(409);
  });

  it("compra na conta do funcionário: o gerente recebe outra forma e só o número do pedido; o sócio recebe tudo", async () => {
    const nome = `Func api ${sufixo}`;
    const login = `fiscal.api.func.${sufixo}`;
    await criarUsuario(db, socio, { cpf: cpfFicticio(), nome, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const p = await salvarProduto(db, socio, { nome: `Prod func api ${sufixo}`, categoriaId: cat, precoCentavos: 1100, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    await r.gravarFiscalDeProduto(req("/api/cadastros/produtos/fiscal", "POST", cookies.socio, { produtoId: p.id, ncm: "12345678", cfop: "1234", cst: "12", origem: "9" }));
    const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao", nome })).pedidoId;
    criados.push(pedidoId);
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    await receberPagamento(db, caixa, { pedidoId, forma: "conta_funcionario", valorCentavos: 1100, funcionario: { login, senha: SENHA_DE_TESTE }, chave: ch() });
    await rodarFiscal(db, emissor, RAPIDO);
    const id = await idDaNota(pedidoId);
    const doGerente = await (await r.verNotaFiscal(req(`/api/fiscal/nota?id=${id}`, "GET", cookies.gerente))).text();
    expect(doGerente).not.toContain("conta_funcionario");
    expect(doGerente).not.toContain(nome);
    expect(JSON.parse(doGerente)).toMatchObject({ rotulo: `Pedido ${pedidoId}`, venda: { pagamentos: [{ forma: "outra", valorCentavos: 1100 }] } });
    expect((await lista(cookies.gerente)).corpo.find((x) => x.id === id)!.rotulo).toBe(`Pedido ${pedidoId}`);
    const doSocio = (await (await r.verNotaFiscal(req(`/api/fiscal/nota?id=${id}`, "GET", cookies.socio))).json()) as DetalheDaNota;
    expect(doSocio.venda!.pagamentos).toEqual([{ forma: "conta_funcionario", valorCentavos: 1100 }]);
    expect(doSocio.rotulo).toContain(nome);
  });

  it("a parte do desconto fora dos itens (só o desconto de funcionário da loja online tem): o gerente não recebe; o sócio e o financeiro, sim", async () => {
    const { pedidoId } = await notaDeUmPedido(true);
    const id = await idDaNota(pedidoId);
    // A venda guardada como a de um pedido online com desconto de funcionário sobre a entrega (só no banco de teste).
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE fiscal_documento SET venda = venda || '{"descontoForaDosItensCentavos": 50}'::jsonb WHERE id = ${id}`.execute(trx);
    });
    const doGerente = await (await r.verNotaFiscal(req(`/api/fiscal/nota?id=${id}`, "GET", cookies.gerente))).text();
    expect(doGerente).not.toContain("descontoForaDosItensCentavos");
    // Nem o desconto de cada item (o total menos a soma dos itens daria a parte escondida).
    expect((JSON.parse(doGerente) as DetalheDaNota).venda!.itens.some((i) => "descontoCentavos" in i)).toBe(false);
    for (const quem of [cookies.socio, cookies.financeiro]) {
      const v = (await (await r.verNotaFiscal(req(`/api/fiscal/nota?id=${id}`, "GET", quem))).json()) as DetalheDaNota;
      expect(v.venda).toMatchObject({ descontoForaDosItensCentavos: 50, itens: [{ descontoCentavos: 0 }] });
    }
  });

  it("convênio: quem não vê o convênio (gerente) recebe só o desconto total, sem o desconto de cada item; o financeiro recebe tudo", async () => {
    const { pedidoId } = await notaDeUmPedido(true);
    const id = await idDaNota(pedidoId);
    // A venda guardada como a de um convênio com o desconto num item (só no banco de teste).
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE fiscal_documento SET venda = jsonb_set(venda || '{"descontoTipo": "convenio"}'::jsonb, '{itens,0,descontoCentavos}', '180'::jsonb) WHERE id = ${id}`.execute(trx);
    });
    const g = (await (await r.verNotaFiscal(req(`/api/fiscal/nota?id=${id}`, "GET", cookies.gerente))).json()) as DetalheDaNota;
    expect(g.venda).toMatchObject({ descontoTipo: "outro" });
    expect(g.venda!.itens.some((i) => "descontoCentavos" in i)).toBe(false);
    const f = (await (await r.verNotaFiscal(req(`/api/fiscal/nota?id=${id}`, "GET", cookies.financeiro))).json()) as DetalheDaNota;
    expect(f.venda).toMatchObject({ descontoTipo: "convenio", itens: [{ descontoCentavos: 180 }] });
  });
});
