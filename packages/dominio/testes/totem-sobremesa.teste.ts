/**
 * Totem T2c: a sobremesa no fim do pedido (decisão 0066, H17 a H23; migração 0154; hipóteses H140 a H153) e a regra das 3. Contra o
 * PostgreSQL de verdade e com os papéis de verdade: o totem como `erp_totem`, o app como `erp_loja`, a confirmação do Pix e o
 * "Enviar agora" pela gestão (`erp_app`) e o envio pelo worker (`erp_worker`). Cobre: só com a conta do app, no Comer aqui e da
 * categoria marcada (o servidor e o banco conferem); o pagamento junto, com as duas reservas e os tetos somados; a confirmação que
 * manda só a principal, a conta igual ao valor pago e a reserva da sobremesa renovada (55 min, as mesmas linhas); "Pode preparar"
 * no app (uma vez, a baixa uma vez), o prazo de 45 minutos (o banco recusa antes), o "Enviar agora" da equipe (e quem não pode); o
 * toque duplo, o prazo e a equipe ao mesmo tempo (um envio, uma baixa, sem 40P01); a falta (o alerta uma vez, continua guardada);
 * o cancelamento do pedido pago (a reserva solta, nada vai); o servidor do totem adulterado; e a regra das 3 (some do app e do
 * totem; o balcão vende até acabar). Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  abrirPedido,
  atorDoTotemTecnico,
  cadastrarTotem,
  calcularConta,
  calcularPrecoDoItem,
  cancelarPedidoOnlinePago,
  cardapioDaUnidade,
  cardapioDoTotem,
  confirmarContaNoTotem,
  conectarContaAoTotem,
  conferirEstoque,
  contaDaSessao,
  DEPOIS_COM_ALGO_AGORA,
  DEPOIS_SO_COM_A_CONTA,
  DEPOIS_SO_DA_SOBREMESA,
  encerrarSemPagamento,
  enviadorSimulado,
  enviarSobremesaAgora,
  enviarSobremesasDevidas,
  encerrarSobremesa,
  enviarRodada,
  esquecerTentativasDasSobremesas,
  ATENDENTE_JA_ENTREGOU,
  marcarRodadaEntregue,
  SOBREMESA_ENCERRADA,
  SOBREMESA_JA_FOI,
  entrarComCodigo,
  ErroDeRegra,
  hashToken,
  inserirItem,
  lancarItem,
  marcarAcabou,
  marcarVoltou,
  pagarNoTotem,
  parearTotem,
  pedidosDaConta,
  pedirCodigoDeEntrada,
  pedirSobremesaNaConta,
  processarDevolucoesOnline,
  ProvedorPixSimulado,
  qrDaContaNoTotem,
  registrarEntrada,
  revisarNoTotem,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  tratarAvisoPix,
  travarPedido,
  VERSAO_DO_ACEITE,
  type Ator,
  type TotemNoServidor,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoTotem, prepararDados, telefoneDeTeste, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let app: Banco;
let worker: Banco;
let loja: Banco;
let totemDb: Banco;
let socio: Ator;
let atendente: Ator;
let caixa: Ator;
let cozinheira: Ator;
let pix: ProvedorPixSimulado;
let pixDoTotem: ProvedorPixSimulado;
let catPrato: number;
let catDoce: number;
let chapa: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
let ips = 0;
const ip = () => `10.81.${(ips >> 8) & 255}.${ips++ & 255}`;
const REGRAS_DA_LOJA = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
/** O prato custa R$ 25,90 na loja; o brownie, R$ 12,00. */
const PRATO = 2590;
const DOCE = 1200;

function bancoDoPapel(papel: "erp_app" | "erp_worker"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel} -c plan_cache_mode=force_generic_plan`);
  return criarBanco(u.href, 5);
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  totemDb = await bancoDoTotem(db);
  loja = await bancoDaLoja(db);
  app = bancoDoPapel("erp_app");
  worker = bancoDoPapel("erp_worker");
  socio = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  caixa = await atorDoCargo(db, "caixa");
  cozinheira = await atorDoCargo(db, "cozinheira");
  catPrato = (await salvarCategoria(db, socio, { nome: `Pratos sobremesa ${s}` })).id;
  catDoce = (await salvarCategoria(db, socio, { nome: `Doces depois ${s}`, podeFicarParaDepois: true })).id;
  chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa sobremesa ${s}`, area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  pix = new ProvedorPixSimulado(db);
  pixDoTotem = new ProvedorPixSimulado(totemDb);
});

const zerarCodigos = () => sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%' OR chave LIKE 'totem_conta:%'`.execute(db);

beforeEach(async () => {
  await zerarJanelaDoTotem(db);
  await zerarCodigos();
  esquecerTentativasDasSobremesas();
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await processarDevolucoesOnline(db, { pix, cartao: null }, { porVolta: 10_000 });
  if (socio) await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false });
  for (const b of [app, worker, loja, totemDb]) await b?.destroy();
  await db?.destroy();
});

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}
async function erroDoBanco(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("era esperada uma recusa do banco e a gravação foi aceita");
}
const semGatilhos = (q: ReturnType<typeof sql>) =>
  db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await q.execute(trx);
  });

type Totem = TotemNoServidor & { token: string; ref: string };
async function novoTotem(): Promise<Totem> {
  await zerarCodigos();
  const c = await cadastrarTotem(db, socio, { nome: nome("Totem") });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: ip() });
  const ref = (await sql<{ ref: string }>`SELECT ref FROM totem WHERE id = ${r.totem.id}`.execute(db)).rows[0]!.ref;
  return { ...r.totem, token: r.token, tokenResumo: hashToken(r.token), ref };
}

/** Uma conta da loja logada num celular (dados fictícios), sem o Clube (sem desconto: o total é o preço cheio). */
async function novaConta() {
  const email = `sobremesa.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Ana Lima ${s}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
}
type Conta = Awaited<ReturnType<typeof novaConta>>;

async function conectar(t: Totem, c: Conta) {
  const qr = await qrDaContaNoTotem(totemDb, t.token);
  await conectarContaAoTotem(loja, c.segredo, { codigo: qr.codigo, totemRef: t.ref }, { ip: ip() });
  await confirmarContaNoTotem(totemDb, t.token);
}

/** Dois insumos (o do prato e o do doce, `emUso` g cada), o prato (categoria comum) e o brownie (categoria "pode ficar para depois"). */
async function base(emUso = "10", doceEmUso = emUso, categoriaDoDoce = catDoce) {
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  const choco = (await salvarIngrediente(db, socio, { nome: nome("Chocolate"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: emUso, local: "em_uso", valorCentavos: 1000 }] });
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: choco, quantidade: doceEmUso, local: "em_uso", valorCentavos: 1000 }] });
  const prato = (await salvarProduto(db, socio, { nome: nome("Burger"), categoriaId: catPrato, precoCentavos: PRATO, precoDeliveryCentavos: 3000, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  const doce = (await salvarProduto(db, socio, { nome: nome("Brownie"), categoriaId: categoriaDoDoce, precoCentavos: DOCE, precoDeliveryCentavos: 1400, tipoProducaoId: chapa, tempoPreparoMin: 3 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: doce, receita: { rende: "1", itens: [{ ingredienteId: choco, quantidade: "1" }] } });
  await sql`UPDATE produto SET vende_no_totem = true WHERE id IN (${prato}, ${doce})`.execute(db);
  return { carne, choco, prato, doce };
}

/** Prato agora e `doces` brownies depois (no Comer aqui). */
const comSobremesa = (b: { prato: number; doce: number }, doces = 1, extra: Record<string, unknown> = {}) => ({
  modo: "aqui",
  itens: [
    { produtoId: b.prato, quantidade: 1 },
    { produtoId: b.doce, quantidade: doces, depois: true },
  ],
  ...extra,
});
const revisar = (t: Totem, corpo: Record<string, unknown>) => revisarNoTotem(totemDb, t, corpo, { pix: pixDoTotem });
const pagar = (t: Totem, corpo: Record<string, unknown>, totalVistoCentavos: number, comConta = true) =>
  pagarNoTotem(totemDb, t, { ...corpo, chave: `totem-${randomUUID()}`, totalVistoCentavos, comConta }, pixDoTotem);
const bancoPaga = async (txid: string) => {
  const { aviso } = await pix.pagar(txid);
  return tratarAvisoPix(app, pix, aviso);
};

/** O que o pedido do totem gravou (lido como dono). */
async function doPedido(cobrancaId: number) {
  return (
    await sql<{ loja_pedido_id: number; pedido_id: number; total: number; txid: string | null }>`
      SELECT o.id AS loja_pedido_id, o.pedido_id, o.total_centavos AS total, lp.txid FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${cobrancaId}`.execute(db)
  ).rows[0]!;
}
/** As rodadas do pedido: para depois, estado, baixa, tickets e reservas ativas (e quanto cada uma segura). */
async function rodadas(pedidoId: number) {
  return (
    await sql<{ numero: number; para_depois: boolean; estado: string; baixa: boolean; tickets: number; reservas: number; segura: string | null; minutos: number | null; motivo: string | null }>`
      SELECT r.numero, r.para_depois, r.estado, r.movimento_id IS NOT NULL AS baixa,
        (SELECT count(*)::int FROM producao_ticket t WHERE t.rodada_id = r.id) AS tickets,
        (SELECT count(*)::int FROM estoque_reserva x WHERE x.rodada_id = r.id AND x.expira_em > now() AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = x.id)) AS reservas,
        (SELECT sum(l.quantidade)::text FROM estoque_reserva x JOIN estoque_reserva_linha l ON l.reserva_id = x.id
          WHERE x.rodada_id = r.id AND x.expira_em > now() AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = x.id)) AS segura,
        (SELECT round(extract(epoch FROM x.expira_em - x.em) / 60)::int FROM estoque_reserva x
          WHERE x.rodada_id = r.id AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = x.id) ORDER BY x.id DESC LIMIT 1) AS minutos,
        (SELECT e.motivo FROM pedido_rodada_depois_envio e WHERE e.rodada_id = r.id) AS motivo
      FROM pedido_rodada r WHERE r.pedido_id = ${pedidoId} ORDER BY r.numero`.execute(db)
  ).rows;
}
/** Quanto foi baixado de um insumo (somando os movimentos de venda). */
const baixado = async (ingredienteId: number) =>
  (
    await sql<{ q: string }>`SELECT coalesce(-sum(mi.quantidade), 0)::text AS q FROM estoque_movimento_item mi JOIN estoque_movimento m ON m.id = mi.movimento_id
      JOIN estoque_item e ON e.id = mi.item_id WHERE e.ingrediente_id = ${ingredienteId} AND m.motivo = 'venda'`.execute(db)
  ).rows[0]!.q;

/** Monta o pedido pago com a sobremesa guardada: conecta, paga e o banco confirma. */
async function pagoComSobremesa(doces = 1) {
  const b = await base();
  const t = await novoTotem();
  const c = await novaConta();
  await conectar(t, c);
  const cob = await pagar(t, comSobremesa(b, doces), PRATO + doces * DOCE);
  const p = await doPedido(cob.cobrancaId);
  expect((await bancoPaga(p.txid!)).resultados).toEqual(["pago"]);
  return { b, t, c, cob, p };
}

describe("a sobremesa para depois no totem (H17 a H19): quem pode, o pagamento e a confirmação", () => {
  it("com a conta e no Comer aqui: o Revisar oferece só o doce; pagar grava as duas rodadas e reserva as duas; o Pix manda só a principal, a conta é o valor pago e a reserva da sobremesa passa a 55 min", async () => {
    const b = await base();
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const r = await revisar(t, comSobremesa(b));
    expect(r).toMatchObject({ totalCentavos: PRATO + DOCE, podePagar: true, impedimentos: [], sobremesa: { podeDepois: [false, true], depois: [false, true], prazoMinutos: 45 } });
    const cob = await pagar(t, comSobremesa(b), PRATO + DOCE);
    expect(cob.valorCentavos).toBe(PRATO + DOCE);
    const p = await doPedido(cob.cobrancaId);
    expect(p.total).toBe(PRATO + DOCE);
    // Antes do Pix: duas rodadas abertas, cada uma com a sua reserva (1 g de cada insumo).
    expect(await rodadas(p.pedido_id)).toMatchObject([
      { numero: 1, para_depois: false, estado: "aberta", reservas: 1, segura: "1.0000", minutos: 20 },
      { numero: 2, para_depois: true, estado: "aberta", reservas: 1, segura: "1.0000", minutos: 20 },
    ]);
    expect((await bancoPaga(p.txid!)).resultados).toEqual(["pago"]);
    // Depois: a principal foi (baixa e ticket); a sobremesa continua guardada, com a reserva de 55 min das mesmas linhas.
    expect(await rodadas(p.pedido_id)).toMatchObject([
      { numero: 1, estado: "enviada", baixa: true, tickets: 1, reservas: 0 },
      { numero: 2, para_depois: true, estado: "aberta", baixa: false, tickets: 0, reservas: 1, segura: "1.0000", minutos: 55, motivo: null },
    ]);
    expect(await baixado(b.carne)).toBe("1.0000");
    expect(await baixado(b.choco)).toBe("0");
    // A conta (o que o caixa e a nota veem) é o valor pago, com a sobremesa; o pedido não está todo entregue.
    const conta = await calcularConta(db, p.pedido_id);
    expect(conta.totalCentavos).toBe(PRATO + DOCE);
    expect(conta.naoEnviados).toBe(0);
    expect(conta.linhas.map((l) => l.totalCentavos).sort()).toEqual([DOCE, PRATO].sort());
    expect((await sql<{ tipo: string; total: number }>`SELECT tipo, total_centavos AS total FROM pedido_conta_evento WHERE pedido_id = ${p.pedido_id}`.execute(db)).rows).toEqual([
      { tipo: "quitada", total: PRATO + DOCE },
    ]);
    // O app da conta vê a sobremesa guardada, com a hora em que vai sozinha (45 min depois do pagamento).
    const lista = await pedidosDaConta(loja, c.contaId);
    const doTotem = lista.find((x) => x.ref === p.loja_pedido_id)!;
    expect(doTotem).toMatchObject({ doTotem: true, sobremesa: { estado: "guardada", previsao: null } });
    expect(doTotem.sobremesa!.itens).toEqual([expect.stringMatching(/^1x Brownie/)]);
    // H144 (revisão do PR 611, L3): os 45 minutos contam da confirmação do pagamento (o Pago gravado pelo sistema).
    const confirmadoEm = (await sql<{ em: Date }>`SELECT encerrado_em AS em FROM loja_pagamento WHERE id = ${cob.cobrancaId}`.execute(db)).rows[0]!.em;
    expect(Date.parse(doTotem.sobremesa!.vaiAs) - new Date(confirmadoEm).getTime()).toBe(45 * 60_000);
  });

  it("sem a conta, no Levar ou o que não é sobremesa: o Revisar não oferece e o Pagar recusa; só sobremesa para depois também não", async () => {
    const b = await base();
    const t = await novoTotem();
    // Sem a conta do app (H17).
    const sem = await revisar(t, comSobremesa(b));
    expect(sem.sobremesa.podeDepois).toEqual([false, false]);
    expect(sem.impedimentos).toContain(DEPOIS_SO_COM_A_CONTA);
    expect((await erroDe(pagar(t, comSobremesa(b), PRATO + DOCE, false))).message).toBe(DEPOIS_SO_COM_A_CONTA);
    const c = await novaConta();
    await conectar(t, c);
    // No Levar, não (resposta do responsável de 25/12, item 4).
    const levar = await revisar(t, { ...comSobremesa(b), modo: "levar" });
    expect(levar.sobremesa.podeDepois).toEqual([false, false]);
    expect(levar.impedimentos).toContain(DEPOIS_SO_COM_A_CONTA);
    // O prato (categoria sem a marca) não fica para depois (H18).
    const prato = await revisar(t, { modo: "aqui", itens: [{ produtoId: b.prato, quantidade: 1, depois: true }, { produtoId: b.doce, quantidade: 1 }] });
    expect(prato.impedimentos).toContain(DEPOIS_SO_DA_SOBREMESA);
    // Só a sobremesa, toda para depois: precisa de algo agora.
    const so = await revisar(t, { modo: "aqui", itens: [{ produtoId: b.doce, quantidade: 1, depois: true }] });
    expect(so.impedimentos).toContain(DEPOIS_COM_ALGO_AGORA);
    expect(so.podePagar).toBe(false);
    // O doce "agora" segue como sempre (uma rodada só).
    const agora = await pagar(t, { modo: "aqui", itens: [{ produtoId: b.prato, quantidade: 1 }, { produtoId: b.doce, quantidade: 1 }] }, PRATO + DOCE);
    expect((await rodadas((await doPedido(agora.cobrancaId)).pedido_id)).map((x) => x.para_depois)).toEqual([false]);
  });

  it("tetos somados: com a loja online reservando no máximo 50% do livre, prato e doce do MESMO insumo passam juntos só até o teto", async () => {
    const carne = (await salvarIngrediente(db, socio, { nome: nome("Massa"), unidadeBase: "g", area: "cozinha" })).id;
    await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "4", local: "em_uso", valorCentavos: 1000 }] });
    const prato = (await salvarProduto(db, socio, { nome: nome("Pastel"), categoriaId: catPrato, precoCentavos: PRATO, precoDeliveryCentavos: 3000, tipoProducaoId: chapa, tempoPreparoMin: 5 })).id;
    const doce = (await salvarProduto(db, socio, { nome: nome("Pastel doce"), categoriaId: catDoce, precoCentavos: DOCE, precoDeliveryCentavos: 1400, tipoProducaoId: chapa, tempoPreparoMin: 5 })).id;
    for (const id of [prato, doce]) await salvarFicha(db, socio, { tipo: "produto", produtoId: id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
    await sql`UPDATE produto SET vende_no_totem = true WHERE id IN (${prato}, ${doce})`.execute(db);
    await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, porcentoDoLivre: 50, porcentoGeralDoLivre: 100 });
    try {
      const t = await novoTotem();
      await conectar(t, await novaConta());
      // 4 g livres, teto de 2 g: 1 prato + 2 doces (3 g) passaria se cada rodada fosse conferida sozinha; somadas, não.
      expect((await erroDe(pagar(t, { modo: "aqui", itens: [{ produtoId: prato, quantidade: 1 }, { produtoId: doce, quantidade: 2, depois: true }] }, PRATO + 2 * DOCE))).message).toMatch(/acabou/);
      const ok = await pagar(t, { modo: "aqui", itens: [{ produtoId: prato, quantidade: 1 }, { produtoId: doce, quantidade: 1, depois: true }] }, PRATO + DOCE);
      expect((await rodadas((await doPedido(ok.cobrancaId)).pedido_id)).map((x) => x.segura)).toEqual(["1.0000", "1.0000"]);
    } finally {
      await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
    }
  });

  it("o Pix que vence ou é cancelado solta as DUAS reservas e não manda nada", async () => {
    const b = await base();
    const t = await novoTotem();
    await conectar(t, await novaConta());
    const cob = await pagar(t, comSobremesa(b), PRATO + DOCE);
    const p = await doPedido(cob.cobrancaId);
    expect(await encerrarSemPagamento(db, cob.cobrancaId, "expirado")).toBe(true);
    expect(await rodadas(p.pedido_id)).toMatchObject([
      { estado: "aberta", reservas: 0 },
      { estado: "aberta", reservas: 0 },
    ]);
    expect((await enviarSobremesasDevidas(worker)).enviadas).toBe(0);
  });
});

describe("a sobremesa vai para a cozinha uma vez (H20 e H21; RC-01)", () => {
  it("\"Pode preparar\" no app: grava o pedido, o worker manda (a reserva vira a baixa, um ticket) e o app vê a previsão; o toque repetido não faz nada", async () => {
    const { b, c, p } = await pagoComSobremesa();
    // O app pede; o worker (que olha a cada 2 s) manda: aqui o worker roda junto, como faria na loja.
    const pedida = pedirSobremesaNaConta(loja, c.segredo, { ref: p.loja_pedido_id }, { esperaMs: 5_000 });
    await new Promise((ok) => setTimeout(ok, 300));
    expect(await enviarSobremesasDevidas(worker)).toEqual({ enviadas: 1, faltas: 0, desistencias: 0, erros: 0 });
    const s1 = await pedida;
    expect(s1.estado).toBe("enviada");
    expect(s1.previsao?.texto).toMatch(/min/);
    expect(await rodadas(p.pedido_id)).toMatchObject([
      { estado: "enviada", baixa: true, tickets: 1 },
      { para_depois: true, estado: "enviada", baixa: true, tickets: 1, reservas: 0, motivo: "cliente" },
    ]);
    expect(await baixado(b.choco)).toBe("1.0000");
    // De novo: nada muda (nem baixa, nem ticket, nem motivo).
    expect((await pedirSobremesaNaConta(loja, c.segredo, { ref: p.loja_pedido_id }, { esperaMs: 0 })).estado).toBe("enviada");
    expect(await enviarSobremesasDevidas(worker)).toEqual({ enviadas: 0, faltas: 0, desistencias: 0, erros: 0 });
    expect(await baixado(b.choco)).toBe("1.0000");
    expect((await rodadas(p.pedido_id))[1]).toMatchObject({ tickets: 1 });
    expect((await calcularConta(db, p.pedido_id)).totalCentavos).toBe(PRATO + DOCE);
  });

  it("outra conta, pedido sem sobremesa ou de outro canal: não encontrado; a loja não manda nem grava o motivo direto", async () => {
    const { c, p } = await pagoComSobremesa();
    const outra = await novaConta();
    expect((await erroDe(pedirSobremesaNaConta(loja, outra.segredo, { ref: p.loja_pedido_id }, { esperaMs: 0 }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(pedirSobremesaNaConta(loja, "x".repeat(43), { ref: p.loja_pedido_id }, { esperaMs: 0 }))).codigo).toBe("nao_autenticado");
    expect((await erroDe(pedirSobremesaNaConta(loja, c.segredo, { ref: "1" }, { esperaMs: 0 }))).codigo).toBe("dados_invalidos");
    const rodada = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${p.pedido_id} AND para_depois`.execute(db)).rows[0]!.id;
    // O papel da loja não grava o envio (nem pela tabela do motivo) e não pede pela conta de outro.
    expect(await erroDoBanco(sql`INSERT INTO pedido_rodada_depois_envio (rodada_id, motivo) VALUES (${rodada}, 'cliente')`.execute(loja))).toMatch(/permission denied|permissão negada/);
    expect(await erroDoBanco(sql`INSERT INTO pedido_rodada_depois_pedido (rodada_id, conta_id) VALUES (${rodada}, ${outra.contaId})`.execute(loja))).toMatch(/Só a conta do pedido/);
    expect((await rodadas(p.pedido_id))[1]).toMatchObject({ estado: "aberta" });
  });

  it("o prazo de 45 minutos: antes, o worker não manda e o banco recusa o motivo \"prazo\"; depois, vai sozinha", async () => {
    const { b, p, cob } = await pagoComSobremesa();
    expect(await enviarSobremesasDevidas(worker)).toEqual({ enviadas: 0, faltas: 0, desistencias: 0, erros: 0 });
    const rodada = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${p.pedido_id} AND para_depois`.execute(db)).rows[0]!.id;
    expect(await erroDoBanco(sql`INSERT INTO pedido_rodada_depois_envio (rodada_id, motivo) VALUES (${rodada}, 'prazo')`.execute(worker))).toMatch(/prazo da sobremesa ainda não passou/);
    expect(await erroDoBanco(sql`INSERT INTO pedido_rodada_depois_envio (rodada_id, motivo) VALUES (${rodada}, 'cliente')`.execute(worker))).toMatch(/pedido do cliente só com o pedido dele/);
    // O relógio: o pagamento foi confirmado há 46 minutos (a hora que o provedor diz que o cliente pagou não conta: L3).
    await semGatilhos(sql`UPDATE loja_pagamento SET pago_em = now() - interval '2 hours' WHERE id = ${cob.cobrancaId}`);
    expect(await enviarSobremesasDevidas(worker)).toEqual({ enviadas: 0, faltas: 0, desistencias: 0, erros: 0 });
    await semGatilhos(sql`UPDATE loja_pagamento SET encerrado_em = now() - interval '46 minutes' WHERE id = ${cob.cobrancaId}`);
    expect(await enviarSobremesasDevidas(worker)).toEqual({ enviadas: 1, faltas: 0, desistencias: 0, erros: 0 });
    expect((await rodadas(p.pedido_id))[1]).toMatchObject({ estado: "enviada", baixa: true, motivo: "prazo" });
    expect(await baixado(b.choco)).toBe("1.0000");
  });

  it("\"Enviar agora\" da equipe: o atendente manda (com o nome no motivo), o repetido não faz nada; o caixa não pode", async () => {
    const { b, p } = await pagoComSobremesa();
    expect((await erroDe(enviarSobremesaAgora(app, caixa, { pedidoId: p.pedido_id }))).codigo).toBe("sem_permissao");
    expect(await enviarSobremesaAgora(app, atendente, { pedidoId: p.pedido_id })).toEqual({ pedidoId: p.pedido_id, repetido: false });
    expect(await enviarSobremesaAgora(app, atendente, { pedidoId: p.pedido_id })).toEqual({ pedidoId: p.pedido_id, repetido: true });
    expect((await rodadas(p.pedido_id))[1]).toMatchObject({ estado: "enviada", motivo: "equipe" });
    expect((await sql<{ por: number }>`SELECT e.por FROM pedido_rodada_depois_envio e JOIN pedido_rodada r ON r.id = e.rodada_id WHERE r.pedido_id = ${p.pedido_id}`.execute(db)).rows).toEqual([
      { por: atendente.usuarioId },
    ]);
    expect(await baixado(b.choco)).toBe("1.0000");
    // Pedido sem sobremesa guardada.
    const outro = await abrirPedido(app, atendente, { tipo: "balcao" });
    expect((await erroDe(enviarSobremesaAgora(app, atendente, { pedidoId: outro.pedidoId }))).codigo).toBe("nao_encontrado");
  });

  it("o toque do app, o prazo e a equipe ao mesmo tempo: um envio só, uma baixa, um ticket, sem impasse", async () => {
    for (let k = 0; k < 3; k++) {
      const { b, c, p, cob } = await pagoComSobremesa();
      await semGatilhos(sql`UPDATE loja_pagamento SET encerrado_em = now() - interval '50 minutes' WHERE id = ${cob.cobrancaId}`);
      const r = await Promise.allSettled([
        pedirSobremesaNaConta(loja, c.segredo, { ref: p.loja_pedido_id }, { esperaMs: 3_000 }),
        enviarSobremesasDevidas(worker),
        enviarSobremesasDevidas(worker),
        enviarSobremesaAgora(app, atendente, { pedidoId: p.pedido_id }),
      ]);
      for (const x of r) if (x.status === "rejected") throw x.reason;
      expect((await rodadas(p.pedido_id))[1]).toMatchObject({ estado: "enviada", baixa: true, tickets: 1 });
      expect(await baixado(b.choco)).toBe("1.0000");
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada_depois_envio e JOIN pedido_rodada r ON r.id = e.rodada_id WHERE r.pedido_id = ${p.pedido_id}`.execute(db)).rows[0]!.n).toBe(1);
    }
  });
});

describe("a falta e o cancelamento (decisões do responsável de 25/12)", () => {
  it("acabou o doce na hora de ir: nada vai, o alerta sai uma vez, a sobremesa continua guardada; voltou, a equipe manda", async () => {
    const { b, c, p } = await pagoComSobremesa();
    await marcarAcabou(db, cozinheira, { produtoId: b.doce, motivo: "Caiu no chão" });
    try {
      await sql`INSERT INTO pedido_rodada_depois_pedido (rodada_id, conta_id) SELECT id, ${c.contaId} FROM pedido_rodada WHERE pedido_id = ${p.pedido_id} AND para_depois`.execute(loja);
      expect(await enviarSobremesasDevidas(worker)).toEqual({ enviadas: 0, faltas: 1, desistencias: 0, erros: 0 });
      // Menos de um minuto depois: o worker espera (e não grava nada a cada volta).
      expect(await enviarSobremesasDevidas(worker)).toEqual({ enviadas: 0, faltas: 0, desistencias: 0, erros: 0 });
      // O app nunca diz "a cozinha já vai preparar" (revisão do PR 611, B1): diz que acabou.
      expect((await pedirSobremesaNaConta(loja, c.segredo, { ref: p.loja_pedido_id }, { esperaMs: 0 })).estado).toBe("acabou");
      // O texto da falta é o da sobremesa guardada (L2): sem "tire o item" nem "o supervisor libera".
      const falta = (await sql<{ motivo: string }>`SELECT f.motivo FROM pedido_rodada_depois_falta f JOIN pedido_rodada r ON r.id = f.rodada_id WHERE r.pedido_id = ${p.pedido_id}`.execute(db)).rows;
      expect(falta).toHaveLength(1);
      expect(falta[0]!.motivo).not.toMatch(/Tire o item|supervisor|Não dá para enviar/);
      expect((await rodadas(p.pedido_id))[1]).toMatchObject({ estado: "aberta", baixa: false, reservas: 1 });
      expect(await baixado(b.choco)).toBe("0");
      // A equipe tenta: recusa com o porquê; o alerta continua um só.
      expect((await erroDe(enviarSobremesaAgora(app, atendente, { pedidoId: p.pedido_id }))).message).toMatch(/Não deu para enviar a sobremesa: .*acabou/i);
      const alertas = (await sql<{ texto: string; cargos: string[] }>`SELECT texto, para_cargos AS cargos FROM aviso WHERE tipo = 'totem.sobremesa_falta' AND dados ->> 'pedidoId' = ${String(p.pedido_id)}`.execute(db)).rows;
      expect(alertas).toHaveLength(1);
      expect(alertas[0]!.cargos).toContain("supervisor");
      expect(alertas[0]!.texto).not.toMatch(/Ana/);
      // Antes de entregar o resto, cancelar o pedido (o valor inteiro) ainda é uma saída.
      expect(alertas[0]!.texto).toMatch(/cancelar o pedido/);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada_depois_falta f JOIN pedido_rodada r ON r.id = f.rodada_id WHERE r.pedido_id = ${p.pedido_id}`.execute(db)).rows[0]!.n).toBe(1);
    } finally {
      await marcarVoltou(db, cozinheira, { produtoId: b.doce });
    }
    expect(await enviarSobremesaAgora(app, atendente, { pedidoId: p.pedido_id })).toEqual({ pedidoId: p.pedido_id, repetido: false });
    expect(await baixado(b.choco)).toBe("1.0000");
  });

  it("o pedido pago cancelado pela gerência: o valor inteiro volta, a reserva da sobremesa é solta e ela nunca vai", async () => {
    const { b, c, p } = await pagoComSobremesa();
    const r = await cancelarPedidoOnlinePago(app, socio, { pedidoId: p.pedido_id, motivo: "Cliente desistiu", materialServe: true, chave: `cancela-${randomUUID()}` }, null);
    expect(r.estornoId).not.toBeNull();
    expect((await sql<{ valor: number }>`SELECT valor_centavos AS valor FROM loja_estorno WHERE id = ${r.estornoId}`.execute(db)).rows[0]!.valor).toBe(PRATO + DOCE);
    expect((await rodadas(p.pedido_id))[1]).toMatchObject({ estado: "aberta", reservas: 0 });
    expect((await calcularConta(db, p.pedido_id)).totalCentavos).toBe(0);
    expect((await erroDe(pedirSobremesaNaConta(loja, c.segredo, { ref: p.loja_pedido_id }, { esperaMs: 0 }))).message).toMatch(/não está mais aberto/);
    expect(await enviarSobremesasDevidas(worker)).toEqual({ enviadas: 0, faltas: 0, desistencias: 0, erros: 0 });
    expect((await erroDe(enviarSobremesaAgora(app, atendente, { pedidoId: p.pedido_id }))).message).toMatch(/não está pago ou já foi encerrado/);
    expect(await baixado(b.choco)).toBe("0");
    expect((await pedidosDaConta(loja, c.contaId)).find((x) => x.ref === p.loja_pedido_id)?.sobremesa ?? null).toBeNull();
  });
});

describe("o banco confere a sobremesa para depois (servidor do totem adulterado)", () => {
  /** Monta um pedido do totem direto no papel do totem (como um servidor adulterado) e devolve a recusa (ou "aceito"). */
  async function gravarDireto(t: Totem, b: { prato: number; doce: number }, extra: { tipo?: "balcao" | "retirada"; conexao?: string | null; doceDepois?: number; pratoDepois?: boolean }) {
    try {
      await totemDb.transaction().execute(async (trx) => {
        const ator = await atorDoTotemTecnico(trx, t.unidadeId);
        const pid = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${t.unidadeId}, ${extra.tipo ?? "balcao"}, 'loja', ${ator.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
        const linha = await travarPedido(trx, ator, pid);
        let total = 0;
        for (const [produtoId, depois] of [
          [b.prato, extra.pratoDepois === true],
          [extra.doceDepois ?? b.doce, true],
        ] as const) {
          const r = await inserirItem(trx, t.unidadeId, linha, { pedidoId: pid, produtoId, quantidade: 1 }, { usuarioId: ator.usuarioId }, { paraDepois: depois });
          const preco = await calcularPrecoDoItem(trx, produtoId, "loja", {});
          await sql`UPDATE pedido_item SET unitario_centavos = ${preco.unitarioCentavos}, total_centavos = ${preco.unitarioCentavos}, preco = ${JSON.stringify(preco)}::jsonb WHERE id = ${r.itemId}`.execute(trx);
          total += preco.unitarioCentavos;
        }
        const lp = (
          await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id, totem_conexao_id)
            VALUES (${pid}, ${`totem-${randomUUID()}`}, 'retirada', ${total}, 0, 0, ${total}, 'totem', ${t.id}, ${extra.conexao ?? null}::bigint) RETURNING id`.execute(trx)
        ).rows[0]!.id;
        await sql`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos) VALUES (${lp}, 'pix', 'simulador', ${total})`.execute(trx);
        await sql`SET CONSTRAINTS ALL IMMEDIATE`.execute(trx);
        throw new Error("aceito");
      });
    } catch (e) {
      return (e as Error).message;
    }
    return "sem erro";
  }
  const conexaoDe = async (t: Totem) => (await sql<{ id: string }>`SELECT id::text FROM totem_conta_conexao WHERE totem_id = ${t.id} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;

  it("sem a conexão da conta, no Levar, com o prato para depois ou com item de categoria sem a marca: recusado", async () => {
    const b = await base();
    const t = await novoTotem();
    await conectar(t, await novaConta());
    const conexao = await conexaoDe(t);
    expect(await gravarDireto(t, b, { conexao })).toBe("aceito");
    expect(await gravarDireto(t, b, { conexao: null })).toMatch(/sobremesa para depois é só do pedido do totem/);
    expect(await gravarDireto(t, b, { conexao, tipo: "retirada" })).toMatch(/só nasce no pedido do totem de comer aqui/);
    expect(await gravarDireto(t, b, { conexao, pratoDepois: true })).toMatch(/sobremesa para depois é só do pedido do totem/);
    // A rodada para depois não muda nem deixa de ser; e nada entra nela depois do pedido do totem gravado.
    const { p } = await pagoComSobremesa();
    const rodada = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${p.pedido_id} AND para_depois`.execute(db)).rows[0]!.id;
    expect(await erroDoBanco(sql`UPDATE pedido_rodada SET para_depois = false WHERE id = ${rodada}`.execute(db))).toMatch(/nasce assim e não muda/);
    expect(await erroDoBanco(sql`UPDATE pedido_item SET quantidade = 5 WHERE rodada_id = ${rodada}`.execute(db))).toMatch(/já foi paga|não mudam/);
    expect(
      await erroDoBanco(sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, origem, lancado_por) SELECT rodada_id, produto_id, 1, '{}', 'atendente', lancado_por
        FROM pedido_item WHERE rodada_id = ${rodada} LIMIT 1`.execute(db)),
    ).toMatch(/já foi paga|não mudam|não entra/);
    expect(await erroDoBanco(sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = criada_por, enviada_em = now() WHERE id = ${rodada}`.execute(db))).toMatch(
      /só vai para a cozinha com o motivo|pagamento online|baixa do estoque/,
    );
  });
});

describe("a regra das 3: a sobremesa some do app e do totem com 3 ou menos; o balcão vende até acabar", () => {
  it("com 4 porções o totem vende 1 (não 2); com 3, esgotado no totem e na loja online; o atendente lança", async () => {
    const cat = (await salvarCategoria(db, socio, { nome: `Sobremesas 3 ${s}`, podeFicarParaDepois: true, esconderOnlineCom: 3 })).id;
    expect((await sql<{ x: number }>`SELECT esconder_online_com AS x FROM categoria WHERE id = ${cat}`.execute(db)).rows[0]!.x).toBe(3);
    const b = await base("10", "4", cat);
    const t = await novoTotem();
    const doTotem = async () => (await cardapioDoTotem(totemDb, t, { pix: pixDoTotem })).itens.find((i) => i.id === b.doce)!;
    expect((await doTotem()).situacao).toBe("ultimas");
    const dois = await revisar(t, { modo: "aqui", itens: [{ produtoId: b.doce, quantidade: 2 }] });
    expect(dois.itens[0]!.problema).toBe("Restam poucas: peça no máximo 1.");
    expect(dois.podePagar).toBe(false);
    const um = await pagar(t, { modo: "aqui", itens: [{ produtoId: b.doce, quantidade: 1 }] }, DOCE, false);
    expect(um.valorCentavos).toBe(DOCE);
    // Reservado 1: restam 3 livres, que ficam para o balcão e a mesa.
    expect((await doTotem()).situacao).toBe("esgotado");
    expect((await revisar(t, { modo: "aqui", itens: [{ produtoId: b.doce, quantidade: 1 }] })).itens[0]!.problema).toBe("Acabou por hoje.");
    const unidade = t.unidadeId;
    expect((await cardapioDaUnidade(db, unidade, "delivery", { publico: true })).find((i) => i.id === b.doce)!.situacao).toBe("esgotado");
    // O balcão (o atendente) vê e lança até acabar.
    expect((await cardapioDaUnidade(db, unidade, "loja")).find((i) => i.id === b.doce)!.situacao).toBe("ultimas");
    const balcao = await abrirPedido(app, atendente, { tipo: "balcao" });
    await lancarItem(app, atendente, { pedidoId: balcao.pedidoId, produtoId: b.doce, quantidade: 3 });
  });
});

describe("revisão do PR 611: a falta com o resto entregue, a desistência e o encerramento (B1)", () => {
  const rodadasDo = async (pedidoId: number) =>
    (await sql<{ id: number; para_depois: boolean }>`SELECT id, para_depois FROM pedido_rodada WHERE pedido_id = ${pedidoId} ORDER BY numero`.execute(db)).rows;
  const fim = async (pedidoId: number) => (await sql<{ s: string }>`SELECT situacao AS s FROM pedido_fim WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]?.s ?? null;
  const alertasDe = async (pedidoId: number, tipo: string) =>
    (await sql<{ texto: string; cargos: string[] }>`SELECT texto, para_cargos AS cargos FROM aviso WHERE tipo = ${tipo} AND dados ->> 'pedidoId' = ${String(pedidoId)}`.execute(db)).rows;
  /** Pago, a principal entregue ao cliente, o cliente pediu a sobremesa e ela acabou (marcada pela cozinha). */
  async function faltouDepoisDeEntregar() {
    const x = await pagoComSobremesa();
    const [principal] = await rodadasDo(x.p.pedido_id);
    await marcarRodadaEntregue(app, atendente, { pedidoId: x.p.pedido_id, rodadaId: principal!.id });
    await marcarAcabou(db, cozinheira, { produtoId: x.b.doce, motivo: "Acabou o brownie" });
    await sql`INSERT INTO pedido_rodada_depois_pedido (rodada_id, conta_id) SELECT id, ${x.c.contaId} FROM pedido_rodada WHERE pedido_id = ${x.p.pedido_id} AND para_depois`.execute(loja);
    expect(await enviarSobremesasDevidas(worker)).toEqual({ enviadas: 0, faltas: 1, desistencias: 0, erros: 0 });
    return x;
  }

  it("o resto já entregue: o pedido não cancela, o alerta não manda cancelar; 10 minutos depois o worker desiste (uma vez) e para, mesmo com o saldo de volta", async () => {
    const { b, p } = await faltouDepoisDeEntregar();
    try {
      // O pedido não está todo entregue nem fecha: a sobremesa paga não foi (B2, RODADA_COM_ITEM).
      expect(await fim(p.pedido_id)).toBeNull();
      expect((await erroDe(cancelarPedidoOnlinePago(app, socio, { pedidoId: p.pedido_id, motivo: "Acabou a sobremesa", materialServe: true, chave: `cancela-${randomUUID()}` }, null))).message).toBe(
        ATENDENTE_JA_ENTREGOU,
      );
      const [primeira] = await alertasDe(p.pedido_id, "totem.sobremesa_falta");
      expect(primeira!.texto).toMatch(/O cliente já recebeu o resto do pedido: fale com ele/);
      expect(primeira!.texto).not.toMatch(/cancelar o pedido/);
      // Passados 10 minutos da primeira falta: desiste, registra e avisa uma vez; depois, nada (nem linha nova a cada volta).
      await semGatilhos(sql`UPDATE pedido_rodada_depois_falta f SET em = now() - interval '11 minutes' FROM pedido_rodada r WHERE r.id = f.rodada_id AND r.pedido_id = ${p.pedido_id}`);
      expect(await enviarSobremesasDevidas(worker)).toEqual({ enviadas: 0, faltas: 0, desistencias: 1, erros: 0 });
      expect(await enviarSobremesasDevidas(worker)).toEqual({ enviadas: 0, faltas: 0, desistencias: 0, erros: 0 });
      expect((await sql<{ tipo: string }>`SELECT f.tipo FROM pedido_rodada_depois_falta f JOIN pedido_rodada r ON r.id = f.rodada_id WHERE r.pedido_id = ${p.pedido_id} ORDER BY f.id`.execute(db)).rows).toEqual([
        { tipo: "falta" },
        { tipo: "desistiu" },
      ]);
      const desistiu = await alertasDe(p.pedido_id, "totem.sobremesa_desistiu");
      expect(desistiu).toHaveLength(1);
      expect(desistiu[0]!.texto).toMatch(/acabou: depois de 10 minutos o sistema parou de tentar/);
    } finally {
      await marcarVoltou(db, cozinheira, { produtoId: b.doce });
    }
    // O saldo voltou: o worker não manda sozinho (esperando a equipe); a equipe manda.
    esquecerTentativasDasSobremesas();
    expect(await enviarSobremesasDevidas(worker)).toEqual({ enviadas: 0, faltas: 0, desistencias: 0, erros: 0 });
    expect(await baixado(b.choco)).toBe("0");
    expect(await enviarSobremesaAgora(app, atendente, { pedidoId: p.pedido_id })).toEqual({ pedidoId: p.pedido_id, repetido: false });
    expect(await baixado(b.choco)).toBe("1.0000");
  });

  it("\"A sobremesa acabou: encerrar\": quem lança pedidos; solta a reserva, o pedido fecha, a conta mostra o pago, o alerta de devolver à mão; depois nada a envia", async () => {
    const { b, c, p } = await faltouDepoisDeEntregar();
    const rodada = (await rodadasDo(p.pedido_id))[1]!.id;
    expect((await erroDe(encerrarSobremesa(app, caixa, { pedidoId: p.pedido_id, motivo: "Acabou" }))).codigo).toBe("sem_permissao");
    expect((await erroDe(encerrarSobremesa(app, atendente, { pedidoId: p.pedido_id, motivo: "x" }))).codigo).toBe("dados_invalidos");
    expect(await encerrarSobremesa(app, atendente, { pedidoId: p.pedido_id, motivo: "Acabou o brownie; cliente avisado" })).toEqual({ pedidoId: p.pedido_id, fechado: true, devolverCentavos: DOCE });
    expect((await sql<{ motivo: string; por: number }>`SELECT motivo, por FROM pedido_rodada_depois_encerrada WHERE rodada_id = ${rodada}`.execute(db)).rows).toEqual([
      { motivo: "Acabou o brownie; cliente avisado", por: atendente.usuarioId },
    ]);
    expect((await rodadas(p.pedido_id))[1]).toMatchObject({ estado: "aberta", reservas: 0, baixa: false });
    expect(await fim(p.pedido_id)).toBe("fechado");
    // Nada mexe em dinheiro: o pagamento continua pago, sem devolução; a conta mostra o que foi pago.
    expect((await sql<{ estado: string }>`SELECT lp.estado FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.pedido_id = ${p.pedido_id}`.execute(db)).rows).toEqual([{ estado: "pago" }]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_estorno e JOIN loja_pagamento lp ON lp.id = e.loja_pagamento_id JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.pedido_id = ${p.pedido_id}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await calcularConta(db, p.pedido_id)).totalCentavos).toBe(PRATO + DOCE);
    const devolver = await alertasDe(p.pedido_id, "totem.sobremesa_devolver");
    expect(devolver).toHaveLength(1);
    expect(devolver[0]!.texto).toMatch(/Devolva R\$\s?12,00 à mão, no painel do provedor/);
    expect(devolver[0]!.cargos).not.toContain("caixa");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'pedido_rodada' AND alvo_id = ${String(rodada)} AND detalhes ->> 'operacao' = 'encerrar_sobremesa_guardada'`.execute(db)).rows[0]!.n).toBe(1);
    // Depois: o saldo volta e nada a envia; o app diz que acabou; encerrar de novo e "Enviar agora" recusam com o porquê.
    await marcarVoltou(db, cozinheira, { produtoId: b.doce });
    esquecerTentativasDasSobremesas();
    expect(await enviarSobremesasDevidas(worker)).toEqual({ enviadas: 0, faltas: 0, desistencias: 0, erros: 0 });
    expect((await erroDe(enviarSobremesaAgora(app, atendente, { pedidoId: p.pedido_id }))).message).toBe(SOBREMESA_ENCERRADA);
    expect((await erroDe(encerrarSobremesa(app, atendente, { pedidoId: p.pedido_id, motivo: "De novo" }))).message).toBe(SOBREMESA_ENCERRADA);
    expect((await pedidosDaConta(loja, c.contaId)).find((x) => x.ref === p.loja_pedido_id)?.sobremesa?.estado).toBe("acabou");
    expect(await baixado(b.choco)).toBe("0");
    // O banco também: o motivo do envio e o pedido do cliente não entram na encerrada.
    expect(await erroDoBanco(sql`INSERT INTO pedido_rodada_depois_envio (rodada_id, motivo, por) VALUES (${rodada}, 'equipe', ${atendente.usuarioId})`.execute(app))).toMatch(/não encerrada/);
  });

  it("encerrar x \"Enviar agora\" x worker ao mesmo tempo: um ganha, os outros recebem a recusa de regra; nunca os dois", async () => {
    for (let k = 0; k < 3; k++) {
      const { c, p, b } = await pagoComSobremesa();
      await sql`INSERT INTO pedido_rodada_depois_pedido (rodada_id, conta_id) SELECT id, ${c.contaId} FROM pedido_rodada WHERE pedido_id = ${p.pedido_id} AND para_depois`.execute(loja);
      const r = await Promise.allSettled([
        encerrarSobremesa(app, atendente, { pedidoId: p.pedido_id, motivo: "Corrida do teste" }),
        enviarSobremesaAgora(app, atendente, { pedidoId: p.pedido_id }),
        enviarSobremesasDevidas(worker),
      ]);
      for (const x of r) if (x.status === "rejected") expect(x.reason, String(x.reason)).toBeInstanceOf(ErroDeRegra);
      const rodada = (await rodadasDo(p.pedido_id))[1]!.id;
      const encerrada = (await sql`SELECT 1 FROM pedido_rodada_depois_encerrada WHERE rodada_id = ${rodada}`.execute(db)).rows.length;
      const enviada = (await sql`SELECT 1 FROM pedido_rodada_depois_envio WHERE rodada_id = ${rodada}`.execute(db)).rows.length;
      expect(encerrada + enviada).toBe(1);
      expect(await baixado(b.choco)).toBe(enviada ? "1.0000" : "0");
      if (encerrada) expect((r[1] as PromiseRejectedResult).reason.message).toBe(SOBREMESA_ENCERRADA);
      if (enviada && r[0].status === "rejected") expect(r[0].reason.message).toBe(SOBREMESA_JA_FOI);
    }
  });
});

describe("revisão do PR 611: o que faltava testar (B2)", () => {
  it("RODADA_COM_ITEM: com a principal entregue e a sobremesa paga sem ir, o pedido não fecha; ela entregue, fecha", async () => {
    const { p } = await pagoComSobremesa();
    const [principal, sobremesa] = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${p.pedido_id} ORDER BY numero`.execute(db)).rows;
    await marcarRodadaEntregue(app, atendente, { pedidoId: p.pedido_id, rodadaId: principal!.id });
    expect((await sql`SELECT 1 FROM pedido_fim WHERE pedido_id = ${p.pedido_id}`.execute(db)).rows).toHaveLength(0);
    await enviarSobremesaAgora(app, atendente, { pedidoId: p.pedido_id });
    await marcarRodadaEntregue(app, atendente, { pedidoId: p.pedido_id, rodadaId: sobremesa!.id });
    expect((await sql<{ s: string }>`SELECT situacao AS s FROM pedido_fim WHERE pedido_id = ${p.pedido_id}`.execute(db)).rows).toEqual([{ s: "fechado" }]);
  });

  /** Paga e, antes de o banco confirmar, a reserva da sobremesa vence (a confirmação chegou tarde). */
  async function comAReservaDaSobremesaVencida(doceEmUso: string) {
    const b = await base("10", doceEmUso);
    const t = await novoTotem();
    await conectar(t, await novaConta());
    const cob = await pagar(t, comSobremesa(b), PRATO + DOCE);
    const p = await doPedido(cob.cobrancaId);
    await semGatilhos(sql`UPDATE estoque_reserva x SET em = now() - interval '30 minutes', expira_em = now() - interval '1 minute'
      FROM pedido_rodada r WHERE r.id = x.rodada_id AND r.pedido_id = ${p.pedido_id} AND r.para_depois`);
    return { b, p, cob };
  }

  it("H142: a reserva da sobremesa venceu antes da confirmação; com saldo, reserva de novo por 55 minutos e o pedido vai", async () => {
    const { p } = await comAReservaDaSobremesaVencida("5");
    expect((await rodadas(p.pedido_id))[1]).toMatchObject({ reservas: 0 });
    expect((await bancoPaga(p.txid!)).resultados).toEqual(["pago"]);
    expect(await rodadas(p.pedido_id)).toMatchObject([
      { estado: "enviada", baixa: true },
      { para_depois: true, estado: "aberta", reservas: 1, segura: "1.0000", minutos: 55 },
    ]);
  });

  it("H142: a reserva venceu e o saldo foi para outro pedido: nada vai para a cozinha e o valor inteiro volta", async () => {
    const { b, p, cob } = await comAReservaDaSobremesaVencida("1");
    // O balcão leva o último brownie (o livre era 1 g, sem a reserva vencida).
    const balcao = await abrirPedido(app, atendente, { tipo: "balcao" });
    const item = await lancarItem(app, atendente, { pedidoId: balcao.pedidoId, produtoId: b.doce, quantidade: 1 });
    await enviarRodada(app, atendente, { pedidoId: balcao.pedidoId, rodadaId: item.rodadaId });
    expect((await bancoPaga(p.txid!)).resultados).not.toEqual(["pago"]);
    expect((await rodadas(p.pedido_id)).map((x) => x.estado)).toEqual(["aberta", "aberta"]);
    expect((await sql<{ estado: string }>`SELECT estado FROM loja_pagamento WHERE id = ${cob.cobrancaId}`.execute(db)).rows[0]!.estado).toBe("estorno_pendente");
    expect(await baixado(b.carne)).toBe("0");
  });

  it("o banco barra o prêmio do Clube na rodada para depois (loja_pedido_para_depois_confere, isolado dos outros gatilhos)", async () => {
    const b = await base();
    const t = await novoTotem();
    const usuario = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.totem'`.execute(db)).rows[0]!.id;
    /** Grava como dono, com SÓ este gatilho ligado (os outros, que têm os próprios testes, desligados), e desfaz. */
    async function soOGatilho(extra: { premio?: boolean; pratoDepois?: boolean; semConexao?: boolean }): Promise<string> {
      try {
        await db.transaction().execute(async (trx) => {
          await sql`ALTER TABLE loja_pedido ENABLE ALWAYS TRIGGER loja_pedido_para_depois_confere`.execute(trx);
          await sql`SET LOCAL session_replication_role = replica`.execute(trx);
          const pid = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${t.unidadeId}, 'balcao', 'loja', ${usuario}) RETURNING id`.execute(trx)).rows[0]!.id;
          const r1 = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${pid}, 1, ${usuario}) RETURNING id`.execute(trx)).rows[0]!.id;
          const r2 = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por, para_depois) VALUES (${pid}, 2, ${usuario}, true) RETURNING id`.execute(trx)).rows[0]!.id;
          const item = async (rodada: number, produto: number) =>
            (await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, origem, lancado_por)
              VALUES (${rodada}, ${produto}, 1, '{}', 'atendente', ${usuario}) RETURNING id`.execute(trx)).rows[0]!.id;
          await item(r1, extra.pratoDepois ? b.doce : b.prato);
          const doDepois = await item(r2, extra.pratoDepois ? b.prato : b.doce);
          if (extra.premio)
            await sql`INSERT INTO clube_resgate_item (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos) VALUES (${doDepois}, ${pid}, 1, 1, 100, 100)`.execute(trx);
          // A conta e a conexão juntas (a regra da tabela, que vale mesmo com os gatilhos desligados).
          await sql`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id,
              totem_conexao_id, conta_id)
            VALUES (${pid}, ${`totem-${randomUUID()}`}, 'retirada', 200, 0, 0, 200, 'totem', ${t.id}, ${extra.semConexao ? null : 1}::bigint, ${extra.semConexao ? null : 1}::int)`.execute(trx);
          throw new Error("aceito");
        });
      } catch (e) {
        return (e as Error).message;
      }
      return "sem erro";
    }
    expect(await soOGatilho({})).toBe("aceito");
    expect(await soOGatilho({ premio: true })).toMatch(/sobremesa para depois é só do pedido do totem/);
    expect(await soOGatilho({ pratoDepois: true })).toMatch(/sobremesa para depois é só do pedido do totem/);
    expect(await soOGatilho({ semConexao: true })).toMatch(/sobremesa para depois é só do pedido do totem/);
  });
});
