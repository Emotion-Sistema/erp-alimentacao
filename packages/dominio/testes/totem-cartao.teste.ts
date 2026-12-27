/**
 * O cartão presencial no totem (Totem T5-2a; decisão 0066, H80 a H87 e H240 a H249; migração 0161), contra o PostgreSQL de
 * verdade e com os papéis de verdade: o totem como `erp_totem` (permissoesDoTotem), a gestão como `erp_app` (o aviso) e o
 * worker como `erp_worker` (a conferência e a devolução). A maquininha é o SIMULADOR (imita o Mercado Pago Point: uma cobrança
 * esperando por terminal, o cancelamento que não vale com o cliente pagando, o "conferir" do action_required).
 * Cobre (skill teste-idempotencia-estoque): uma baixa e um ticket com o aviso repetido ao mesmo tempo (e com o worker junto),
 * o aviso que só acorda (decide a consulta), pago depois de vencido (devolve o valor inteiro), cancelado no totem e na
 * maquininha, o "conferir", totem sem maquininha, maquininha de outro totem, falha do provedor (sem resposta), o ROLLBACK do
 * "Pagar", a concorrência com o Pix do mesmo pedido (só uma forma ganha), o valor diferente (B1), o papel do totem com o
 * mínimo e a ligação da maquininha pela gestão (autor e hora). Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  cadastrarTotem,
  CANCELAMENTO_NAO_VALEU,
  cancelarCartaoNoTotem,
  CARTAO_DO_TOTEM_INDISPONIVEL,
  CARTAO_JA_APROVADO,
  cartaoNoTotem,
  conferirCartoesDoTotem,
  conferirEstoque,
  desligarMaquininhaDoTotem,
  estoqueDoItem,
  hashToken,
  ligarMaquininhaAoTotem,
  MAQUININHA_OCUPADA,
  pagarComCartaoNoTotem,
  pagarNoTotem,
  parearTotem,
  processarDevolucoesOnline,
  ProvedorCartaoPresencialSimulado,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  pagarNoTotemPelo,
  ultimaCobrancaDoTotem,
  situacaoDoCartaoNoTotem,
  situacaoNoTotem,
  cancelarNoTotem,
  CARTAO_EM_ANDAMENTO_NO_TOTEM,
  CHAVE_COM_OUTRO_TOTAL,
  PIX_ABERTO_NO_TOTEM,
  TerminalOcupado,
  TOTEM_COM_PAGAMENTO_ABERTO,
  conferirPagamentosOnline,
  ProvedorCartaoSimulado,
  tratarAvisoCartaoPresencial,
  tratarAvisoPix,
  maquininhasDosTotens,
  MAQUININHA_INVALIDA,
  MAQUININHA_COM_PAGAMENTO,
  MAQUININHA_EM_OUTRO_TOTEM,
  TOTEM_COM_PAGAMENTO_NA_MAQUININHA,
  revogarTotem,
  ErroDeRegra,
  type Ator,
  type CartaoNoPagarDoTotem,
  type ProvedorCartaoPresencial,
  type TotemNoServidor,
} from "../src/index";
import { reservadoAtivo } from "../src/estoque-reserva-saldo";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDeTeste, bancoDoTotem, prepararDados, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let app: Banco;
let outroApp: Banco;
let worker: Banco;
let totemDb: Banco;
let gerente: Ator;
let atendente: Ator;
let cat: number;
let chapa: number;
/** A maquininha simulada de cada lado: o dono (os controles do teste), o totem, a gestão (o aviso) e o worker. */
let maquininha: ProvedorCartaoPresencialSimulado;
let cartaoDoTotem: ProvedorCartaoPresencialSimulado;
let cartaoDaGestao: ProvedorCartaoPresencialSimulado;
let cartaoDoWorker: ProvedorCartaoPresencialSimulado;
let pixDoTotem: ProvedorPixSimulado;
let pixDoBanco: ProvedorPixSimulado;
let totem: TotemNoServidor;
let terminal: string;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
const negado = /permission denied|permissão negada/;
let ips = 0;
const ip = () => `10.78.${(ips >> 8) & 255}.${ips++ & 255}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
/** O worker "agora": tudo já está na vez (sem esperar os 10 s entre consultas nem os 30 s do "mandando"). */
const AGORA = { conferencia: { presoSegundos: -1, intervaloSegundos: -1, porVolta: 10_000 } };
/** O worker "depois do prazo": a cobrança que espera passou do prazo (com a margem). */
const VENCIDO = { conferencia: { ...AGORA.conferencia, margemSegundos: -3600 } };

function bancoDoPapel(papel: "erp_app" | "erp_worker"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel} -c plan_cache_mode=force_generic_plan`);
  return criarBanco(u.href, 5);
}

async function novoTotem(): Promise<TotemNoServidor> {
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gerente, { nome: nome("Totem") });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: ip() });
  return { ...r.totem, tokenResumo: hashToken(r.token) };
}
/** Um terminal no formato do Mercado Pago Point (H291): o tipo, dois sublinhados e o número de série. */
const novoTerminal = () => `PAX_A910__SN${sufixo.toUpperCase()}${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  totemDb = await bancoDoTotem(db);
  app = bancoDoPapel("erp_app");
  outroApp = bancoDoPapel("erp_app");
  worker = bancoDoPapel("erp_worker");
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Cartão ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa Cartão ${sufixo}`, area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  maquininha = new ProvedorCartaoPresencialSimulado(db);
  cartaoDoTotem = new ProvedorCartaoPresencialSimulado(totemDb);
  cartaoDaGestao = new ProvedorCartaoPresencialSimulado(app);
  cartaoDoWorker = new ProvedorCartaoPresencialSimulado(worker);
  pixDoTotem = new ProvedorPixSimulado(totemDb);
  pixDoBanco = new ProvedorPixSimulado(db);
});
// Um totem e uma maquininha por teste (os limites por aparelho e a vaga do terminal de um teste não atrapalham o outro).
beforeEach(async () => {
  totem = await novoTotem();
  terminal = novoTerminal();
  await ligarMaquininhaAoTotem(app, gerente, maquininha.nome, { totemId: totem.id, terminal });
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await processarDevolucoesOnline(db, { pix: null, cartao: null, cartaoPresencial: maquininha }, { porVolta: 10_000 });
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await totemDb.destroy();
  await app.destroy();
  await outroApp.destroy();
  await worker.destroy();
  await db.destroy();
});

/** Ingrediente com `emUso` g e um prato de R$ 25,00 na loja que gasta 1 g. */
async function base(emUso: string) {
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  if (emUso !== "0") await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: emUso, local: "em_uso", valorCentavos: 1000 }] });
  const prato = await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, precoDeliveryCentavos: 3000, tipoProducaoId: chapa, tempoPreparoMin: 10 });
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  const item = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${carne}`.execute(db)).rows[0]!.id;
  return { carne, prato: prato.id, item };
}
async function saldos(b: { carne: number; item: number }) {
  const f = Number((await estoqueDoItem(db, gerente, { ingredienteId: b.carne })).total);
  const r = Number(await reservadoAtivo(db, b.item, "cozinha")) / 10_000;
  return { F: f, R: r, L: f - r };
}
const corpo = (prato: number, quantidade: number, extra: Record<string, unknown> = {}) => ({
  chave: `totem-${randomUUID()}`,
  modo: "aqui",
  itens: [{ produtoId: prato, quantidade }],
  nome: "Ana",
  totalVistoCentavos: 2500 * quantidade,
  ...extra,
});
const pagarCartao = (c: Record<string, unknown>, provedor: ProvedorCartaoPresencial | null = cartaoDoTotem, t: TotemNoServidor = totem) => pagarComCartaoNoTotem(totemDb, t, c, provedor);
async function daCobranca(cobrancaId: number) {
  return (
    await sql<{ pedido: number; estado: string; motivo: string | null; txid: string; forma: string; expira_em: Date }>`
      SELECT o.pedido_id AS pedido, lp.estado, lp.motivo, lp.txid, lp.forma, lp.expira_em, lp.criado_em FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${cobrancaId}`.execute(db)
  ).rows[0]!;
}
async function efeitos(pedidoId: number) {
  return (
    await sql<Record<string, number>>`SELECT
      (SELECT count(*)::int FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada' AND movimento_id IS NOT NULL) AS baixas,
      (SELECT count(*)::int FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}) AS movimentos,
      (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
      (SELECT count(*)::int FROM pedido_pagamento WHERE pedido_id = ${pedidoId}) AS pagos,
      (SELECT count(*)::int FROM pedido_conta_evento WHERE pedido_id = ${pedidoId} AND tipo = 'quitada') AS quitadas,
      (SELECT count(*)::int FROM outbox_evento WHERE tipo = 'loja_online.pago' AND dados ->> 'pedidoId' = ${String(pedidoId)}) AS eventos,
      (SELECT count(*)::int FROM pedido_fim WHERE pedido_id = ${pedidoId} AND situacao = 'cancelado') AS cancelado`.execute(db)
  ).rows[0]!;
}
const UMA_BAIXA = { baixas: 1, movimentos: 1, tickets: 1, pagos: 1, quitadas: 1, eventos: 1, cancelado: 0 };
const alertas = async (tipo: string, cobrancaId: number) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = ${tipo} AND dados->>'lojaPagamentoId' = ${String(cobrancaId)}`.execute(db)).rows[0]!.n;
/** A gestão recebe o aviso (a rota pública /api/cartao-presencial/aviso/[provedor], no papel erp_app). */
const avisar = (aviso: Parameters<typeof tratarAvisoCartaoPresencial>[2], banco: Banco = app) => tratarAvisoCartaoPresencial(banco, cartaoDaGestao, aviso);
/** Uma maquininha com defeito: as mesmas respostas do simulador, menos as trocadas. */
const comDefeito = (base: ProvedorCartaoPresencialSimulado, defeitos: Partial<ProvedorCartaoPresencial>): ProvedorCartaoPresencial => ({
  nome: base.nome,
  simulacao: true,
  iniciarCobranca: (e) => base.iniciarCobranca(e),
  consultarCobranca: (r) => base.consultarCobranca(r),
  cancelarCobranca: (r) => base.cancelarCobranca(r),
  conferirAviso: (a) => base.conferirAviso(a),
  devolver: (e) => base.devolver(e),
  consultarDevolucao: (c) => base.consultarDevolucao(c),
  ...defeitos,
});
const foraDoAr = () => Promise.reject(new Error("a maquininha está fora do ar"));

describe("o fluxo inteiro (H85, H86; RC-01)", () => {
  it("Pagar com cartão reserva e manda à maquininha; só o aviso autenticado (consultado) libera: uma baixa, um ticket, o Pago no crédito", async () => {
    const b = await base("10");
    expect(await cartaoNoTotem(totemDb, totem, cartaoDoTotem)).toEqual({ disponivel: true });
    const cob = await pagarCartao(corpo(b.prato, 3));
    expect(cob).toMatchObject({ forma: "cartao_presencial", valorCentavos: 7500, situacao: { estado: "na_maquininha", valorCentavos: 7500 } });
    const x = await daCobranca(cob.cobrancaId);
    // H245: o prazo é o do banco, 3 minutos; a reserva dura 8 (3 mais a folga).
    const minutos = (new Date(x.expira_em).getTime() - Date.now()) / 60_000;
    expect(minutos).toBeGreaterThan(2.5);
    expect(minutos).toBeLessThanOrEqual(3);
    expect(x).toMatchObject({ estado: "aguardando", forma: "cartao_presencial" });
    expect(await saldos(b)).toEqual({ F: 10, R: 3, L: 7 });
    // A ordem foi mandada à maquininha deste totem, com a nossa referência e o valor.
    expect(await maquininha.consultarCobranca(x.txid)).toMatchObject({ situacao: "aguardando" });
    expect((await sql<{ terminal: string; valor: number }>`SELECT terminal, valor FROM cartao_presencial_simulador_linha(${x.txid})`.execute(db)).rows[0]).toEqual({ terminal, valor: 7500 });
    // A tela só lê: perguntar não libera nada.
    for (let i = 0; i < 3; i++) expect((await situacaoDoCartaoNoTotem(totemDb, totem, cob.cobrancaId)).estado).toBe("na_maquininha");
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, pagos: 0 });
    const { aviso } = await maquininha.aprovar(x.txid);
    expect((await avisar(aviso)).resultados).toEqual([{ referencia: x.txid, resultado: "pago" }]);
    expect(await efeitos(x.pedido)).toEqual(UMA_BAIXA);
    expect(await saldos(b)).toEqual({ F: 7, R: 0, L: 7 });
    // H246: o cartão presencial entra como crédito, sem caixa e sem pessoa.
    expect((await sql<{ forma: string; sessao_id: number | null; por: number | null }>`SELECT forma, sessao_id, por FROM pedido_pagamento WHERE pedido_id = ${x.pedido}`.execute(db)).rows).toEqual([
      { forma: "credito", sessao_id: null, por: null },
    ]);
    expect(await situacaoDoCartaoNoTotem(totemDb, totem, cob.cobrancaId)).toMatchObject({ estado: "pago", pedidoId: x.pedido, senha: expect.any(String) });
  });

  it("a última cobrança do totem (T5-2c, H298): a do cartão na maquininha volta com a forma e o bloqueio; a do Pix, sem bloqueio", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    expect(cob).toMatchObject({ situacao: { estado: "na_maquininha" } });
    expect(await ultimaCobrancaDoTotem(totemDb, totem)).toEqual({ cobrancaId: cob.cobrancaId, modo: "aqui", venceEm: expect.any(String), forma: "cartao", bloqueio: CARTAO_EM_ANDAMENTO_NO_TOTEM });
    // Num totem sem maquininha, o Pix aberto volta (a regra de sempre), sem bloqueio.
    const outro = await novoTotem();
    const pix = await pagarNoTotem(totemDb, outro, corpo(b.prato, 1), pixDoTotem);
    expect(await ultimaCobrancaDoTotem(totemDb, outro)).toMatchObject({ cobrancaId: pix.cobrancaId, modo: "aqui", forma: "pix", bloqueio: null });
    // O cartão aprovado: volta (a senha por mostrar), sem bloqueio. Cancelado: não volta.
    const { aviso } = await maquininha.aprovar((await daCobranca(cob.cobrancaId)).txid);
    await avisar(aviso);
    expect(await ultimaCobrancaDoTotem(totemDb, totem)).toMatchObject({ cobrancaId: cob.cobrancaId, forma: "cartao", bloqueio: null });
    const outra = await pagarCartao(corpo(b.prato, 1));
    await cancelarCartaoNoTotem(totemDb, totem, outra.cobrancaId, cartaoDoTotem);
    expect(await ultimaCobrancaDoTotem(totemDb, totem)).toEqual({ cobrancaId: null, modo: null, venceEm: null, forma: null, bloqueio: null });
    await cancelarNoTotem(totemDb, outro, pix.cobrancaId, pixDoTotem);
  });

  it("(a) o Pix pago seguido do cartão aberto: a última é o cartão, com o bloqueio (o Pix antigo não volta)", async () => {
    const b = await base("10");
    const pix = await pagarNoTotem(totemDb, totem, corpo(b.prato, 1), pixDoTotem);
    const txid = (await daCobranca(pix.cobrancaId)).txid;
    await tratarAvisoPix(app, pixDoBanco, (await pixDoBanco.pagar(txid)).aviso);
    expect(await ultimaCobrancaDoTotem(totemDb, totem)).toMatchObject({ cobrancaId: pix.cobrancaId, forma: "pix" });
    const cob = await pagarCartao(corpo(b.prato, 1));
    expect(await ultimaCobrancaDoTotem(totemDb, totem)).toMatchObject({ cobrancaId: cob.cobrancaId, forma: "cartao", bloqueio: CARTAO_EM_ANDAMENTO_NO_TOTEM });
    await cancelarCartaoNoTotem(totemDb, totem, cob.cobrancaId, cartaoDoTotem);
  });

  it("(b) com o cartão na maquininha, o Pagar do Pix é recusado, sem gravar nada; acabado o cartão, o Pix sai", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    const antes = await saldos(b);
    const pedidos = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE totem_id = ${totem.id}`.execute(db)).rows[0]!.n;
    const n0 = await pedidos();
    // Outro carrinho (outra chave) e o mesmo carrinho com outra chave: os dois recusados, com a frase do bloqueio.
    for (const c of [corpo(b.prato, 1), corpo(b.prato, 2)]) expect(await erroDe(pagarNoTotem(totemDb, totem, c, pixDoTotem))).toMatchObject({ codigo: "conflito", message: CARTAO_EM_ANDAMENTO_NO_TOTEM });
    expect(await pedidos()).toBe(n0);
    expect(await saldos(b)).toEqual(antes);
    // O Pagar do cartão com o mesmo bloqueio vale (a regra da maquininha cancela a anterior antes, H83): não é recusado pelo bloqueio.
    await cancelarCartaoNoTotem(totemDb, totem, cob.cobrancaId, cartaoDoTotem);
    const pix = await pagarNoTotem(totemDb, totem, corpo(b.prato, 1), pixDoTotem);
    expect(pix.cobrancaId).toBeGreaterThan(cob.cobrancaId);
    await cancelarNoTotem(totemDb, totem, pix.cobrancaId, pixDoTotem);
  });

  it("(c) reinício com o cartão na maquininha: a última diz cartão, e só as rotas do cartão respondem por ela (L2: cada forma na sua)", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    const u = await ultimaCobrancaDoTotem(totemDb, totem);
    expect(u).toMatchObject({ cobrancaId: cob.cobrancaId, forma: "cartao" });
    expect(await situacaoDoCartaoNoTotem(totemDb, totem, u.cobrancaId)).toMatchObject({ estado: "na_maquininha", valorCentavos: 2500 });
    // As rotas do Pix não respondem pela cobrança do cartão: nem a situação (com o QR) nem o cancelar (que não pergunta à maquininha).
    expect(await erroDe(situacaoNoTotem(totemDb, totem, cob.cobrancaId))).toMatchObject({ codigo: "nao_encontrado" });
    expect(await erroDe(cancelarNoTotem(totemDb, totem, cob.cobrancaId, pixDoTotem))).toMatchObject({ codigo: "nao_encontrado" });
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("aguardando");
    expect(await maquininha.consultarCobranca((await daCobranca(cob.cobrancaId)).txid)).toMatchObject({ situacao: "aguardando" });
    // E as do cartão não respondem pela do Pix.
    const outro = await novoTotem();
    const pix = await pagarNoTotem(totemDb, outro, corpo(b.prato, 1), pixDoTotem);
    expect(await erroDe(situacaoDoCartaoNoTotem(totemDb, outro, pix.cobrancaId))).toMatchObject({ codigo: "nao_encontrado" });
    expect(await erroDe(cancelarCartaoNoTotem(totemDb, outro, pix.cobrancaId, cartaoDoTotem))).toMatchObject({ codigo: "nao_encontrado" });
    // O cancelar do cartão pergunta à maquininha e cancela de verdade.
    expect(await cancelarCartaoNoTotem(totemDb, totem, cob.cobrancaId, cartaoDoTotem)).toMatchObject({ estado: "cancelado" });
    await cancelarNoTotem(totemDb, outro, pix.cobrancaId, pixDoTotem);
  });

  it("B3 (revisão do PR 660): a mesma chave com o preço trocado (R$ 25 → R$ 24) não devolve a cobrança de antes, no Pix e no cartão", async () => {
    for (const forma of ["pix", "cartao"] as const) {
      const b = await base("10");
      const c = corpo(b.prato, 1);
      const pagar = (x: Record<string, unknown>) => (forma === "pix" ? pagarNoTotem(totemDb, totem, x, pixDoTotem) : pagarCartao(x));
      const antiga = await pagar(c);
      expect(antiga.valorCentavos).toBe(2500);
      await salvarProduto(db, gerente, { id: b.prato, precoCentavos: 2400, precoDeliveryCentavos: 2900 });
      // A tela viu R$ 24,00 e tocou de novo com a MESMA chave: recusado, nada novo gravado, a de antes continua como estava.
      expect(await erroDe(pagar({ ...c, totalVistoCentavos: 2400 }))).toMatchObject({ codigo: "conflito", message: CHAVE_COM_OUTRO_TOTAL });
      expect((await daCobranca(antiga.cobrancaId)).estado).toBe("aguardando");
      // A de antes cancelada pela rota da forma dela; o total novo com outra chave.
      if (forma === "pix") await cancelarNoTotem(totemDb, totem, antiga.cobrancaId, pixDoTotem);
      else await cancelarCartaoNoTotem(totemDb, totem, antiga.cobrancaId, cartaoDoTotem);
      const nova = await pagar({ ...c, chave: `totem-${randomUUID()}`, totalVistoCentavos: 2400 });
      expect(nova.valorCentavos).toBe(2400);
      expect(nova.cobrancaId).not.toBe(antiga.cobrancaId);
      if (forma === "pix") await cancelarNoTotem(totemDb, totem, nova.cobrancaId, pixDoTotem);
      else await cancelarCartaoNoTotem(totemDb, totem, nova.cobrancaId, cartaoDoTotem);
    }
  });

  it("L4 (revisão do PR 660): com um Pix aberto no totem, o cartão é recusado sem gravar nada; e o contrário (H298)", async () => {
    const b = await base("10");
    const pix = await pagarNoTotem(totemDb, totem, corpo(b.prato, 1), pixDoTotem);
    expect(await erroDe(pagarCartao(corpo(b.prato, 2)))).toMatchObject({ codigo: "conflito", message: PIX_ABERTO_NO_TOTEM });
    const n = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE totem_id = ${totem.id}`.execute(db)).rows[0]!.n;
    expect(await n()).toBe(1);
    await cancelarNoTotem(totemDb, totem, pix.cobrancaId, pixDoTotem);
    const cob = await pagarCartao(corpo(b.prato, 2));
    expect(await erroDe(pagarNoTotem(totemDb, totem, corpo(b.prato, 1), pixDoTotem))).toMatchObject({ codigo: "conflito", message: CARTAO_EM_ANDAMENTO_NO_TOTEM });
    expect(await n()).toBe(2);
    await cancelarCartaoNoTotem(totemDb, totem, cob.cobrancaId, cartaoDoTotem);
  });

  it("toque duplo (em sequência e ao mesmo tempo): a mesma cobrança, que continua na maquininha (o Pagar repetido não cancela a própria)", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 1);
    const primeiro = await pagarCartao(c);
    const outros = await Promise.all([pagarCartao(c), pagarCartao(c), pagarCartao(c)]);
    for (const x of outros) expect(x).toMatchObject({ cobrancaId: primeiro.cobrancaId, situacao: { estado: "na_maquininha" } });
    expect((await daCobranca(primeiro.cobrancaId)).estado).toBe("aguardando");
    expect(await saldos(b)).toEqual({ F: 10, R: 1, L: 9 });
    const d = corpo(b.prato, 1);
    const juntos = await Promise.all([pagarCartao(d), pagarCartao(d)]);
    expect(juntos[1]!.cobrancaId).toBe(juntos[0]!.cobrancaId);
    expect(await saldos(b)).toEqual({ F: 10, R: 1, L: 9 });
    await cancelarCartaoNoTotem(totemDb, totem, juntos[0]!.cobrancaId, cartaoDoTotem);
  });

  it("o aviso só acorda (H240): um corpo que diz 'aprovado' de uma cobrança que espera não paga nada; decide a consulta", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    // A adquirente assinou um aviso que diz "aprovado", mas a maquininha (a consulta) ainda espera o cliente.
    const falso = maquininha.assinarAviso([{ referencia: x.txid, em: new Date(), situacao: "aprovado", pagamento: { idPagamento: "CPRPAGFALSO00000000000000000000", txid: x.txid, valorCentavos: 2500, pagoEm: new Date() } }]);
    expect((await avisar(falso)).resultados).toEqual([{ referencia: x.txid, resultado: "aguardando" }]);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, pagos: 0 });
    // Aviso com assinatura errada: recusado e registrado, nada muda.
    expect(await avisar({ corpo: falso.corpo, cabecalhos: {} })).toEqual({ autentico: false, resultados: [] });
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("aguardando");
  });
});

describe("uma baixa e um ticket, sempre (RC-01; skill teste-idempotencia-estoque)", () => {
  it("o aviso repetido 6 vezes ao mesmo tempo (duas gestões) e o worker junto: um pago, uma baixa, um ticket", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 2));
    const x = await daCobranca(cob.cobrancaId);
    const { aviso } = await maquininha.aprovar(x.txid);
    const juntos = await Promise.all([
      ...Array.from({ length: 6 }, (_, i) => avisar(aviso, i % 2 ? outroApp : app)),
      conferirCartoesDoTotem(worker, cartaoDoWorker, AGORA),
    ]);
    for (let i = 0; i < 3; i++) await avisar(aviso);
    const resultados = juntos.flatMap((r) => ("resultados" in r ? r.resultados.map((y) => y.resultado) : []));
    expect(resultados.filter((r) => r === "pago").length).toBeLessThanOrEqual(1);
    expect(await efeitos(x.pedido)).toEqual(UMA_BAIXA);
    expect(await saldos(b)).toEqual({ F: 8, R: 0, L: 8 });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pix_aviso WHERE loja_pagamento_id = ${cob.cobrancaId} AND resultado = 'pago'`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("aviso perdido: o worker (erp_worker) consulta a maquininha, acha o aprovado e libera pelo mesmo caminho", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    await maquininha.aprovar(x.txid); // o aviso se perdeu
    await conferirCartoesDoTotem(worker, cartaoDoWorker, AGORA);
    expect(await efeitos(x.pedido)).toEqual(UMA_BAIXA);
    expect((await situacaoDoCartaoNoTotem(totemDb, totem, cob.cobrancaId)).estado).toBe("pago");
  });

  it("aviso fora de ordem: 'cancelado' chega depois do 'aprovado' (e o 'aprovado' de novo): nada muda e a gerência confere uma vez", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    const { aviso } = await maquininha.aprovar(x.txid);
    await avisar(aviso);
    // O aviso velho de outro fim decide pela consulta: aprovado, igual ao gravado (repetido).
    const velho = maquininha.assinarAviso([{ referencia: x.txid, em: new Date(Date.now() - 60_000), situacao: "cancelado" }]);
    expect((await avisar(velho)).resultados).toEqual([{ referencia: x.txid, resultado: "repetido" }]);
    expect(await efeitos(x.pedido)).toEqual(UMA_BAIXA);
  });
});

describe("pago depois de vencido, cancelado e o cancelamento que não vale (H83, H243; o mesmo do Pix pago depois de vencer)", () => {
  it("o cliente começou a pagar e o prazo passou: o cancelamento não vale, o pedido não é feito; o aprovado depois devolve o valor inteiro", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 2));
    const x = await daCobranca(cob.cobrancaId);
    await maquininha.chegarAoTerminal(x.txid);
    // O worker depois do prazo: pede o cancelamento, a consulta diz que ainda espera (o cliente está pagando): fica incerta.
    await conferirCartoesDoTotem(worker, cartaoDoWorker, VENCIDO);
    expect(await daCobranca(cob.cobrancaId)).toMatchObject({ estado: "incerto" });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, cancelado: 1 });
    expect(await alertas("totem.maquininha_sem_resposta", cob.cobrancaId)).toBe(1);
    expect(await situacaoDoCartaoNoTotem(totemDb, totem, cob.cobrancaId)).toEqual({ estado: "sem_confirmacao" });
    // O pagamento em andamento termina aprovado: não vai para a cozinha; o valor inteiro volta sozinho.
    const { aviso } = await maquininha.aprovar(x.txid);
    expect((await avisar(aviso)).resultados).toEqual([{ referencia: x.txid, resultado: "a_devolver" }]);
    expect((await avisar(aviso)).resultados).toEqual([{ referencia: x.txid, resultado: "repetido" }]);
    expect(await daCobranca(cob.cobrancaId)).toMatchObject({ estado: "estorno_pendente" });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, movimentos: 0, tickets: 0, pagos: 0, cancelado: 1 });
    // A devolução pelo caminho que já existe (o worker, com a maquininha): o valor inteiro, uma vez.
    await processarDevolucoesOnline(worker, { pix: null, cartao: null, cartaoPresencial: cartaoDoWorker }, { porVolta: 10_000 });
    expect(await daCobranca(cob.cobrancaId)).toMatchObject({ estado: "estornado" });
    const dev = (await sql<{ valor: number; n: number }>`SELECT max(valor_centavos)::int AS valor, count(*)::int AS n FROM simulador_devolucao WHERE provedor = ${maquininha.nome} AND id_pagamento =
      (SELECT id_pagamento FROM loja_pagamento WHERE id = ${cob.cobrancaId})`.execute(db)).rows[0]!;
    expect(dev).toEqual({ valor: 5000, n: 1 });
    expect(await situacaoDoCartaoNoTotem(totemDb, totem, cob.cobrancaId)).toEqual({ estado: "devolvido", pedidoId: x.pedido });
    expect(await alertas("totem.maquininha_sem_resposta", cob.cobrancaId)).toBe(1);
  });

  it("o prazo passou na maquininha: o worker encerra (nada cobrado, a reserva solta); a aprovação atrasada não passa", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    await maquininha.passarDoPrazo(x.txid);
    await conferirCartoesDoTotem(worker, cartaoDoWorker, AGORA);
    expect(await daCobranca(cob.cobrancaId)).toMatchObject({ estado: "expirado", motivo: "expirado" });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    expect((await maquininha.aprovar(x.txid)).situacao).toEqual({ situacao: "expirado" });
    expect(await situacaoDoCartaoNoTotem(totemDb, totem, cob.cobrancaId)).toEqual({ estado: "vencido" });
  });

  it("cancelar no totem antes de pagar: cancela na maquininha, nada cobrado, a reserva solta; repetir não faz nada; o aviso do cancelado também não", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 2));
    const x = await daCobranca(cob.cobrancaId);
    expect(await cancelarCartaoNoTotem(totemDb, totem, cob.cobrancaId, cartaoDoTotem)).toEqual({ estado: "cancelado" });
    expect(await cancelarCartaoNoTotem(totemDb, totem, cob.cobrancaId, cartaoDoTotem)).toEqual({ estado: "cancelado" });
    expect(await daCobranca(cob.cobrancaId)).toMatchObject({ estado: "falhou", motivo: "cobranca_encerrada" });
    expect(await maquininha.consultarCobranca(x.txid)).toEqual({ situacao: "cancelado" });
    expect((await avisar(await maquininha.avisoDe(x.txid))).resultados).toEqual([{ referencia: x.txid, resultado: "igual" }]);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, cancelado: 1 });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  it("cancelado na própria maquininha (pelo cliente): o aviso encerra a cobrança; a tela mostra cancelado", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    await maquininha.cancelarCobranca(x.txid);
    expect((await avisar(await maquininha.avisoDe(x.txid))).resultados).toEqual([{ referencia: x.txid, resultado: "encerrado" }]);
    expect(await situacaoDoCartaoNoTotem(totemDb, totem, cob.cobrancaId)).toEqual({ estado: "cancelado" });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  it("cancelar com o cliente já pagando: não cancela (o totem avisa); o aprovado em seguida vai para a cozinha (uma baixa)", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    await maquininha.chegarAoTerminal(x.txid);
    expect((await erroDe(cancelarCartaoNoTotem(totemDb, totem, cob.cobrancaId, cartaoDoTotem))).message).toBe(CANCELAMENTO_NAO_VALEU);
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("aguardando");
    await avisar((await maquininha.aprovar(x.txid)).aviso);
    expect(await efeitos(x.pedido)).toEqual(UMA_BAIXA);
    expect((await erroDe(cancelarCartaoNoTotem(totemDb, totem, cob.cobrancaId, cartaoDoTotem))).message).toBe(CARTAO_JA_APROVADO);
  });

  it("recusado na maquininha: nada cobrado, a reserva solta; a tela oferece tentar de novo (referência nova)", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    await avisar((await maquininha.recusar(x.txid)).aviso);
    expect(await daCobranca(cob.cobrancaId)).toMatchObject({ estado: "falhou", motivo: "cartao_recusado" });
    expect(await situacaoDoCartaoNoTotem(totemDb, totem, cob.cobrancaId)).toEqual({ estado: "recusado" });
    // Tentar de novo: outra chave, outra referência, a maquininha livre.
    const de_novo = await pagarCartao(corpo(b.prato, 1));
    expect((await daCobranca(de_novo.cobrancaId)).txid).not.toBe(x.txid);
    expect(de_novo.situacao.estado).toBe("na_maquininha");
    expect(await saldos(b)).toEqual({ F: 10, R: 1, L: 9 });
    await cancelarCartaoNoTotem(totemDb, totem, de_novo.cobrancaId, cartaoDoTotem);
  });
});

describe("conferir na maquininha (action_required, H242): nunca libera", () => {
  it("o resultado ficou na tela da maquininha: nada vai para a cozinha, a gerência é avisada uma vez; a confirmação autenticada depois libera", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    const { aviso } = await maquininha.deixarParaConferir(x.txid);
    expect((await avisar(aviso)).resultados).toEqual([{ referencia: x.txid, resultado: "conferir" }]);
    await avisar(aviso);
    await conferirCartoesDoTotem(worker, cartaoDoWorker, AGORA);
    expect(await alertas("totem.cartao_conferir", cob.cobrancaId)).toBe(1);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, pagos: 0 });
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("aguardando");
    // A equipe confere: a adquirente confirma (autenticado, pela consulta).
    await avisar((await maquininha.aprovar(x.txid)).aviso);
    expect(await efeitos(x.pedido)).toEqual(UMA_BAIXA);
  });

  it("a conferir e o prazo passou: o pedido não é feito (incerto); o aprovado depois devolve", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    await maquininha.deixarParaConferir(x.txid);
    await conferirCartoesDoTotem(worker, cartaoDoWorker, VENCIDO);
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("incerto");
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    await avisar((await maquininha.aprovar(x.txid)).aviso);
    expect(await daCobranca(cob.cobrancaId)).toMatchObject({ estado: "estorno_pendente" });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, pagos: 0 });
  });
});

describe("a maquininha do totem (totem_terminal, migração 0161)", () => {
  it("totem sem maquininha: o cartão não aparece e o Pagar é recusado sem gravar nada; o banco recusa cobrança sem maquininha", async () => {
    const b = await base("10");
    const semMaquininha = await novoTotem();
    expect(await cartaoNoTotem(totemDb, semMaquininha, cartaoDoTotem)).toEqual({ disponivel: false });
    expect(await cartaoNoTotem(totemDb, totem, null)).toEqual({ disponivel: false });
    const c = corpo(b.prato, 1);
    expect((await erroDe(pagarCartao(c, cartaoDoTotem, semMaquininha))).message).toBe(CARTAO_DO_TOTEM_INDISPONIVEL);
    expect((await erroDe(pagarCartao(corpo(b.prato, 1), null))).message).toBe(CARTAO_DO_TOTEM_INDISPONIVEL);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${c.chave})`.execute(db)).rows[0]!.n).toBe(0);
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  it("maquininha de outro totem: ligar a mesma é recusado; a ordem com o terminal do outro é recusada pelo banco (ROLLBACK do Pagar inteiro)", async () => {
    const b = await base("10");
    const outro = await novoTotem();
    expect((await erroDe(ligarMaquininhaAoTotem(app, gerente, maquininha.nome, { totemId: outro.id, terminal }))).message).toMatch(/outro totem/);
    const terminalDoOutro = novoTerminal();
    await ligarMaquininhaAoTotem(app, gerente, maquininha.nome, { totemId: outro.id, terminal: terminalDoOutro });
    const idDoOutro = (await sql<{ id: number }>`SELECT id FROM totem_terminal WHERE terminal = ${terminalDoOutro}`.execute(db)).rows[0]!.id;
    // Um servidor do totem adulterado aponta a ordem para a maquininha do outro totem; outro nem grava a ordem: o banco recusa
    // (o gatilho da ordem; o gatilho do fim da transação), e o "Pagar" inteiro volta: nenhum pedido, reserva ou cobrança.
    for (const ordem of [idDoOutro, null]) {
      const c = corpo(b.prato, 1);
      const adulterado: CartaoNoPagarDoTotem<null> = {
        nome: maquininha.nome,
        reservaMinutos: 8,
        comPagamentoAberto: "aberto",
        gravar: async (trx, x) => {
          const id = (
            await sql<{ id: number }>`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, txid)
              VALUES (${x.lojaPedidoId}, 'cartao_presencial', ${maquininha.nome}, ${x.valorCentavos}, ${`TCADULTERADO${++n}`}) RETURNING id`.execute(trx)
          ).rows[0]!.id;
          if (ordem) await sql`INSERT INTO totem_cartao_cobranca (loja_pagamento_id, terminal_id) VALUES (${id}, ${ordem})`.execute(trx);
          return id;
        },
        repetido: async () => null,
        depois: async () => null,
      };
      await expect(pagarNoTotemPelo(totemDb, totem, c, null, adulterado)).rejects.toThrow(ordem ? /não está ligada a este totem/ : /precisa da maquininha/);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${c.chave})`.execute(db)).rows[0]!.n).toBe(0);
      expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    }
    // E o cartão presencial não existe fora do pedido do totem, nem o totem grava o txid de um Pix.
    await expect(
      pagarNoTotemPelo(totemDb, totem, corpo(b.prato, 1), null, {
        nome: maquininha.nome,
        reservaMinutos: 8,
        comPagamentoAberto: "aberto",
        gravar: async (t, x) =>
          (await sql<{ id: number }>`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, txid) VALUES (${x.lojaPedidoId}, 'pix', 'simulador', ${x.valorCentavos}, 'PIXDOTOTEM1') RETURNING id`.execute(t)).rows[0]!.id,
        repetido: async () => null,
        depois: async () => null,
      }),
    ).rejects.toThrow(/não grava o identificador nem o prazo do Pix/);
  });

  it("ROLLBACK na confirmação: o erro depois da baixa desfaz tudo (nada baixado, nenhum ticket, a cobrança esperando); o aviso de novo dá uma baixa", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 2));
    const x = await daCobranca(cob.cobrancaId);
    const { aviso } = await maquininha.aprovar(x.txid);
    // Uma falha no último passo da confirmação (o evento do pago na outbox), só para este pedido.
    await sql.raw(`CREATE FUNCTION pg_temp.quebra_${sufixo}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.tipo = 'loja_online.pago' AND NEW.dados->>'pedidoId' = '${x.pedido}' THEN RAISE EXCEPTION 'queda no meio da confirmação'; END IF; RETURN NEW; END $$`).execute(db);
    await sql.raw(`CREATE TRIGGER quebra_${sufixo} BEFORE INSERT ON outbox_evento FOR EACH ROW EXECUTE FUNCTION pg_temp.quebra_${sufixo}()`).execute(db);
    try {
      await expect(avisar(aviso)).rejects.toThrow(/queda no meio/);
    } finally {
      await sql.raw(`DROP TRIGGER quebra_${sufixo} ON outbox_evento`).execute(db);
    }
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, movimentos: 0, tickets: 0, pagos: 0, quitadas: 0, eventos: 0 });
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("aguardando");
    expect(await saldos(b)).toEqual({ F: 10, R: 2, L: 8 });
    expect((await avisar(aviso)).resultados).toEqual([{ referencia: x.txid, resultado: "pago" }]);
    expect(await efeitos(x.pedido)).toEqual(UMA_BAIXA);
    expect(await saldos(b)).toEqual({ F: 8, R: 0, L: 8 });
  });

  it("uma cobrança esperando por maquininha (H83, H243): o Pagar seguinte cancela a anterior; com o cliente pagando, recusa sem gravar", async () => {
    const b = await base("10");
    const primeiro = await pagarCartao(corpo(b.prato, 1));
    const segundo = await pagarCartao(corpo(b.prato, 1));
    expect(await daCobranca(primeiro.cobrancaId)).toMatchObject({ estado: "falhou", motivo: "cobranca_encerrada" });
    expect(segundo.situacao.estado).toBe("na_maquininha");
    await maquininha.chegarAoTerminal((await daCobranca(segundo.cobrancaId)).txid);
    const c = corpo(b.prato, 1);
    expect((await erroDe(pagarCartao(c))).message).toBe(MAQUININHA_OCUPADA);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${c.chave})`.execute(db)).rows[0]!.n).toBe(0);
    expect(await saldos(b)).toEqual({ F: 10, R: 1, L: 9 });
    await avisar((await maquininha.recusar((await daCobranca(segundo.cobrancaId)).txid)).aviso);
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  it("ligar e desligar pela gestão: só quem gerencia os totens, com autor e hora; desligar com pagamento esperando é recusado", async () => {
    const b = await base("10");
    await expect(ligarMaquininhaAoTotem(app, atendente, maquininha.nome, { totemId: totem.id, terminal: novoTerminal() })).rejects.toThrow();
    const cob = await pagarCartao(corpo(b.prato, 1));
    const recusa = await erroDe(desligarMaquininhaDoTotem(app, gerente, { totemId: totem.id }));
    expect(recusa).toBeInstanceOf(ErroDeRegra);
    expect([(recusa as ErroDeRegra).codigo, recusa.message]).toEqual(["conflito", MAQUININHA_COM_PAGAMENTO]);
    await cancelarCartaoNoTotem(totemDb, totem, cob.cobrancaId, cartaoDoTotem);
    expect(await desligarMaquininhaDoTotem(app, gerente, { totemId: totem.id })).toEqual({ desligada: true });
    const l = (await sql<{ ligado_por: number; desligado_por: number; desligado_em: Date | null }>`SELECT ligado_por, desligado_por, desligado_em FROM totem_terminal WHERE terminal = ${terminal}`.execute(db)).rows[0]!;
    expect(l).toMatchObject({ ligado_por: gerente.usuarioId, desligado_por: gerente.usuarioId, desligado_em: expect.any(Date) });
    expect(await cartaoNoTotem(totemDb, totem, cartaoDoTotem)).toEqual({ disponivel: false });
    // Nada se apaga e a ligação não muda (RC-17).
    await expect(sql`DELETE FROM totem_terminal WHERE terminal = ${terminal}`.execute(db)).rejects.toThrow();
    await expect(sql`UPDATE totem_terminal SET terminal = 'OUTRO' WHERE terminal = ${terminal}`.execute(db)).rejects.toThrow();
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'totens.gerenciar' AND alvo_id = ${String(totem.id)} AND detalhes->>'operacao' IN ('ligar_maquininha', 'desligar_maquininha')`.execute(db)).rows[0]!.n).toBe(2);
  });
});

describe("falha do provedor (a maquininha não responde, H248)", () => {
  it("sem resposta ao mandar: a cobrança fica 'enviando'; o worker pergunta, o provedor não conhece: incerta, com o aviso na gestão; o prazo da dúvida acaba: falha", async () => {
    const b = await base("10");
    const mudo = comDefeito(cartaoDoTotem, { iniciarCobranca: foraDoAr });
    const cob = await pagarCartao(corpo(b.prato, 1), mudo);
    expect(cob.situacao.estado).toBe("enviando");
    expect(await saldos(b)).toEqual({ F: 10, R: 1, L: 9 });
    await conferirCartoesDoTotem(worker, cartaoDoWorker, AGORA);
    expect(await daCobranca(cob.cobrancaId)).toMatchObject({ estado: "incerto", motivo: "sem_confirmacao" });
    expect(await alertas("totem.maquininha_sem_resposta", cob.cobrancaId)).toBe(1);
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    await conferirCartoesDoTotem(worker, cartaoDoWorker, AGORA);
    expect(await alertas("totem.maquininha_sem_resposta", cob.cobrancaId)).toBe(1);
    await conferirCartoesDoTotem(worker, cartaoDoWorker, { conferencia: { ...AGORA.conferencia, duvidaMinutos: -1 } });
    expect(await daCobranca(cob.cobrancaId)).toMatchObject({ estado: "falhou", motivo: "sem_confirmacao" });
    expect(await alertas("totem.cartao_sem_confirmacao", cob.cobrancaId)).toBe(1);
    expect(await situacaoDoCartaoNoTotem(totemDb, totem, cob.cobrancaId)).toEqual({ estado: "sem_confirmacao" });
  });

  it("a resposta se perdeu (a maquininha recebeu): o worker acha a cobrança esperando e o aprovado libera (uma baixa)", async () => {
    const b = await base("10");
    const perdida = comDefeito(cartaoDoTotem, { iniciarCobranca: async (e) => (await cartaoDoTotem.iniciarCobranca(e), foraDoAr()) });
    const cob = await pagarCartao(corpo(b.prato, 1), perdida);
    await conferirCartoesDoTotem(worker, cartaoDoWorker, AGORA);
    const x = await daCobranca(cob.cobrancaId);
    expect(x.estado).toBe("aguardando");
    await avisar((await maquininha.aprovar(x.txid)).aviso);
    expect(await efeitos(x.pedido)).toEqual(UMA_BAIXA);
  });

  it("a consulta falha no aviso: nada muda (o worker consulta depois); valor diferente do cobrado (B1): nada vai para a cozinha, devolve", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    const { aviso } = await maquininha.aprovar(x.txid);
    const semConsulta = comDefeito(cartaoDaGestao, { consultarCobranca: foraDoAr });
    expect((await tratarAvisoCartaoPresencial(app, semConsulta, aviso)).resultados).toEqual([{ referencia: x.txid, resultado: "sem_resposta" }]);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, pagos: 0 });
    const outroValor = comDefeito(cartaoDoWorker, {
      consultarCobranca: async (r) => {
        const s = await cartaoDoWorker.consultarCobranca(r);
        return s?.situacao === "aprovado" ? { ...s, pagamento: { ...s.pagamento, valorCentavos: s.pagamento.valorCentavos - 1 } } : s;
      },
    });
    await conferirCartoesDoTotem(worker, outroValor, AGORA);
    expect(await daCobranca(cob.cobrancaId)).toMatchObject({ estado: "estorno_pendente", motivo: "valor_diferente" });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, pagos: 0, cancelado: 1 });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  it("terminal ocupado no provedor (o 409): nada cobrado, o pedido não é feito, a tela pede para esperar", async () => {
    const b = await base("10");
    const ocupado = comDefeito(cartaoDoTotem, { iniciarCobranca: () => Promise.reject(new TerminalOcupado()) });
    const c = corpo(b.prato, 1);
    expect((await erroDe(pagarCartao(c, ocupado))).message).toBe(MAQUININHA_OCUPADA);
    const lp = (await sql<{ estado: string; motivo: string }>`SELECT lp.estado, lp.motivo FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.chave = loja_chave_resumo(${c.chave})`.execute(db)).rows[0];
    expect(lp).toEqual({ estado: "falhou", motivo: "falhou" });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });
});

describe("concorrência com o Pix do mesmo pedido: só uma forma ganha", () => {
  it("o mesmo carrinho (a mesma chave) no Pix e no cartão ao mesmo tempo, 5 vezes: um pedido, uma cobrança, uma forma; pago, uma baixa", async () => {
    for (let volta = 0; volta < 5; volta++) {
      const b = await base("10");
      const c = corpo(b.prato, 1);
      const r = await Promise.allSettled([pagarNoTotem(totemDb, totem, c, pixDoTotem), pagarCartao(c), pagarNoTotem(totemDb, totem, c, pixDoTotem), pagarCartao(c)]);
      const cobrancas = (await sql<{ id: number; forma: string; pedido: number }>`SELECT lp.id, lp.forma, o.pedido_id AS pedido FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
        WHERE o.chave = loja_chave_resumo(${c.chave})`.execute(db)).rows;
      expect(cobrancas).toHaveLength(1);
      const ganhou = cobrancas[0]!;
      // Quem pediu a outra forma recebe "já foi feito" (nunca uma segunda cobrança); quem pediu a mesma, a mesma cobrança.
      for (const x of r) if (x.status === "fulfilled") expect(x.value.cobrancaId).toBe(ganhou.id);
      // Quem perdeu ouve só "já foi feito" (revisão do PR 633, L1), nunca "o Pix não foi gerado".
      for (const x of r) if (x.status === "rejected") expect((x.reason as Error).message).toBe("Este pedido já foi feito. Recomece o pedido.");
      expect(r.filter((x) => x.status === "fulfilled").length).toBeGreaterThanOrEqual(2);
      expect(await saldos(b)).toEqual({ F: 10, R: 1, L: 9 });
      if (ganhou.forma === "cartao_presencial") await avisar((await maquininha.aprovar((await daCobranca(ganhou.id)).txid)).aviso);
      else await tratarAvisoPix(app, pixDoBanco, (await pixDoBanco.pagar((await daCobranca(ganhou.id)).txid)).aviso);
      expect(await efeitos(ganhou.pedido)).toEqual(UMA_BAIXA);
    }
  });
});

describe("o papel do totem (erp_totem): só o mínimo", () => {
  it("não confirma o cartão, não aprova no simulador, não lê as maquininhas nem as tabelas do simulador, não grava o txid do Pix", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    await expect(sql`UPDATE loja_pagamento SET estado = 'pago' WHERE id = ${cob.cobrancaId}`.execute(totemDb)).rejects.toThrow();
    await expect(sql`SELECT * FROM cartao_presencial_simulador_terminar(${x.txid}, 'aprovado', 'CPRPAGAAAAAAAAAAAAAAAAAAAAAAAAAA')`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO cartao_presencial_simulador_marca (referencia, marca) VALUES (${x.txid}, 'a_conferir')`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`SELECT 1 FROM totem_terminal LIMIT 1`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`SELECT 1 FROM totem_cartao_cobranca LIMIT 1`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`SELECT 1 FROM cartao_presencial_simulador_cobranca LIMIT 1`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`UPDATE totem_terminal SET desligado_por = 1`.execute(totemDb)).rejects.toThrow(negado);
    // O totem só lê o próprio terminal (pelo token): com outro token, nada.
    expect((await sql`SELECT * FROM totem_cartao_terminal(${"0".repeat(64)})`.execute(totemDb)).rows).toEqual([]);
    // A gestão e o worker não leem o terminal pelo token.
    await expect(sql`SELECT * FROM totem_cartao_terminal(${totem.tokenResumo})`.execute(app)).rejects.toThrow(negado);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, pagos: 0 });
    await cancelarCartaoNoTotem(totemDb, totem, cob.cobrancaId, cartaoDoTotem);
  });

  it("o prazo do cartão é o do banco (3 min): o totem não estica; o cartão presencial não existe fora do pedido do totem", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    await expect(sql`UPDATE loja_pagamento SET expira_em = now() + interval '1 hour' WHERE id = ${cob.cobrancaId}`.execute(totemDb)).rejects.toThrow();
    const x = await daCobranca(cob.cobrancaId);
    expect((new Date(x.expira_em).getTime() - Date.now()) / 60_000).toBeLessThanOrEqual(3);
    await cancelarCartaoNoTotem(totemDb, totem, cob.cobrancaId, cartaoDoTotem);
  });
});

describe("revisão do PR 633", () => {
  it("B1: o Pagar sem resposta ('enviando') e o cliente cancela; o provedor não conhece a cobrança: INCERTA (nunca 'nada cobrado'), a gerência é avisada", async () => {
    const b = await base("10");
    const perdida = comDefeito(cartaoDoTotem, { iniciarCobranca: async (e) => (await cartaoDoTotem.iniciarCobranca(e), foraDoAr()) });
    const mudo = comDefeito(cartaoDoTotem, { iniciarCobranca: foraDoAr });
    for (const provedor of [mudo, perdida]) {
      const cob = await pagarCartao(corpo(b.prato, 1), provedor);
      expect(cob.situacao.estado).toBe("enviando");
      // O totem cancela com um provedor que diz "não conheço" (a resposta da criação se perdeu no adaptador).
      const naoConhece = comDefeito(cartaoDoTotem, { cancelarCobranca: async () => null, consultarCobranca: async () => null });
      expect(await cancelarCartaoNoTotem(totemDb, totem, cob.cobrancaId, naoConhece)).toEqual({ estado: "sem_confirmacao" });
      expect(await daCobranca(cob.cobrancaId)).toMatchObject({ estado: "incerto", motivo: "sem_confirmacao" });
      expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
      // O worker continua consultando e avisa a gerência (uma vez).
      await conferirCartoesDoTotem(worker, cartaoDoWorker, AGORA);
      await conferirCartoesDoTotem(worker, cartaoDoWorker, AGORA);
      const x = await daCobranca(cob.cobrancaId);
      if (provedor === perdida) {
        // A ordem estava mesmo na maquininha: o worker pede o cancelamento e decide pela consulta (cancelado: nada cobrado).
        expect(x).toMatchObject({ estado: "falhou", motivo: "cobranca_encerrada" });
      } else {
        expect(x).toMatchObject({ estado: "incerto" });
        expect(await alertas("totem.maquininha_sem_resposta", cob.cobrancaId)).toBe(1);
      }
    }
  });

  it("L5: cancelado (e vencido) que o provedor depois diz aprovado, pela consulta: uma devolução, nenhuma baixa", async () => {
    for (const fim of ["cancelado", "expirado"] as const) {
      const b = await base("10");
      const cob = await pagarCartao(corpo(b.prato, 1));
      const x = await daCobranca(cob.cobrancaId);
      if (fim === "cancelado") await cancelarCartaoNoTotem(totemDb, totem, cob.cobrancaId, cartaoDoTotem);
      else {
        await maquininha.passarDoPrazo(x.txid);
        await conferirCartoesDoTotem(worker, cartaoDoWorker, AGORA);
      }
      expect((await daCobranca(cob.cobrancaId)).estado).toBe(fim === "cancelado" ? "falhou" : "expirado");
      // A adquirente (pela consulta) diz que foi aprovado: o dinheiro entrou depois do fim.
      const aprovadoDepois = comDefeito(cartaoDaGestao, {
        consultarCobranca: async (r) => ({ situacao: "aprovado", pagamento: { idPagamento: `CPRPAG${fim.toUpperCase()}${cob.cobrancaId}`, txid: r, valorCentavos: 2500, pagoEm: new Date() } }),
      });
      const acorda = maquininha.assinarAviso([{ referencia: x.txid, em: new Date(), situacao: fim }]);
      expect((await tratarAvisoCartaoPresencial(app, aprovadoDepois, acorda)).resultados).toEqual([{ referencia: x.txid, resultado: "a_devolver" }]);
      expect((await tratarAvisoCartaoPresencial(app, aprovadoDepois, acorda)).resultados).toEqual([{ referencia: x.txid, resultado: "repetido" }]);
      expect(await daCobranca(cob.cobrancaId)).toMatchObject({ estado: "estorno_pendente" });
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_estorno WHERE loja_pagamento_id = ${cob.cobrancaId}`.execute(db)).rows[0]!.n).toBe(1);
      expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, movimentos: 0, tickets: 0, pagos: 0, cancelado: 1 });
      expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    }
  });

  it("L2: o cartão online e o presencial com o MESMO nome de provedor: a conferência online não mexe no presencial e a devolução vai pela forma", async () => {
    const b = await base("10");
    const cartaoOnline = new ProvedorCartaoSimulado(db);
    const mesmoNome = (base: ProvedorCartaoPresencialSimulado) => ({ ...comDefeito(base, {}), nome: cartaoOnline.nome });
    const totemB = await novoTotem();
    await ligarMaquininhaAoTotem(app, gerente, cartaoOnline.nome, { totemId: totemB.id, terminal: novoTerminal() });
    const cob = await pagarCartao(corpo(b.prato, 1), mesmoNome(cartaoDoTotem), totemB);
    const x = await daCobranca(cob.cobrancaId);
    await maquininha.chegarAoTerminal(x.txid);
    await conferirCartoesDoTotem(worker, mesmoNome(cartaoDoWorker), VENCIDO);
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("incerto");
    // A conferência do cartão ONLINE (o mesmo nome) não toca no cartão do totem, nem depois do prazo da dúvida.
    await conferirPagamentosOnline(worker, null, { cartao: cartaoOnline, prazoDaDuvidaMinutos: -1, gerandoNoMaximoSegundos: -1, conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, margemDeExpiracaoSegundos: -3600, porVolta: 10_000 } });
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("incerto");
    // Aprovado depois: a devolução pela porta do cartão PRESENCIAL (pela forma), mesmo com o online ligado com o mesmo nome.
    const { aviso } = await maquininha.aprovar(x.txid);
    expect((await tratarAvisoCartaoPresencial(app, mesmoNome(cartaoDaGestao), aviso)).resultados).toEqual([{ referencia: x.txid, resultado: "a_devolver" }]);
    await processarDevolucoesOnline(worker, { pix: null, cartao: cartaoOnline, cartaoPresencial: mesmoNome(cartaoDoWorker) }, { porVolta: 10_000 });
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("estornado");
    const id = (await sql<{ id: string }>`SELECT id_pagamento AS id FROM loja_pagamento WHERE id = ${cob.cobrancaId}`.execute(db)).rows[0]!.id;
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM simulador_devolucao WHERE id_pagamento = ${id} AND provedor = ${maquininha.nome}`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("L3: a devolução do aviso só acorda: decide a consulta (um aviso de devolução que o provedor não confirma não muda nada)", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    await maquininha.chegarAoTerminal(x.txid);
    await conferirCartoesDoTotem(worker, cartaoDoWorker, VENCIDO);
    await avisar((await maquininha.aprovar(x.txid)).aviso);
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("estorno_pendente");
    const e = (await sql<{ id: number; id_pagamento: string }>`SELECT id, id_pagamento FROM loja_estorno WHERE loja_pagamento_id = ${cob.cobrancaId}`.execute(db)).rows[0]!;
    // Um aviso assinado diz "devolvida", mas o provedor não conhece essa devolução: nada muda.
    const falsa = { chave: `DEV${e.id}R1`, idPagamento: e.id_pagamento, idDevolucao: "SIMDEVFALSA0000000000000000000000", valorCentavos: 2500, situacao: "devolvida" as const, devolvidaEm: new Date() };
    expect((await avisar(maquininha.assinarAviso([], Math.floor(Date.now() / 1000), [falsa]))).devolucoes).toEqual([]);
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("estorno_pendente");
    await processarDevolucoesOnline(worker, { pix: null, cartao: null, cartaoPresencial: cartaoDoWorker }, { porVolta: 10_000 });
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("estornado");
  });

  it("L8: o limite de pedidos esperando o pagamento no totem, no cartão, não fala em Pix", async () => {
    const b = await base("10");
    const outro = await novoTotem();
    await ligarMaquininhaAoTotem(app, gerente, maquininha.nome, { totemId: outro.id, terminal: novoTerminal() });
    await pagarNoTotem(totemDb, outro, corpo(b.prato, 1), pixDoTotem);
    await pagarNoTotem(totemDb, outro, corpo(b.prato, 1), pixDoTotem);
    const m = (await erroDe(pagarCartao(corpo(b.prato, 1), cartaoDoTotem, outro))).message;
    expect(m).toBe(TOTEM_COM_PAGAMENTO_ABERTO);
    expect(m).not.toMatch(/Pix/);
  });

  it("2ª revisão, L1 e L3: o papel do totem leva a própria cobrança do cartão a 'incerto' só com 'sem_confirmacao', e a reserva sai junto", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 2));
    expect(await saldos(b)).toEqual({ F: 10, R: 2, L: 8 });
    // Outro motivo (o "recusado" é do provedor): recusado pelo banco.
    await expect(
      sql`UPDATE loja_pagamento SET estado = 'incerto', motivo = 'cartao_recusado', encerrado_em = clock_timestamp() WHERE id = ${cob.cobrancaId}`.execute(totemDb),
    ).rejects.toThrow(/O totem não confirma pagamento/);
    expect(await saldos(b)).toEqual({ F: 10, R: 2, L: 8 });
    await sql`UPDATE loja_pagamento SET estado = 'incerto', motivo = 'sem_confirmacao', encerrado_em = clock_timestamp() WHERE id = ${cob.cobrancaId}`.execute(totemDb);
    expect(await daCobranca(cob.cobrancaId)).toMatchObject({ estado: "incerto", motivo: "sem_confirmacao" });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    // A maquininha é liberada pelo worker (o pedido ainda não estava encerrado: o worker resolve pela consulta).
    await conferirCartoesDoTotem(worker, cartaoDoWorker, AGORA);
  });
});

describe("a maquininha de cada totem pela gestão (Totem T5-2b, H291 a H295)", () => {
  it("o número do Mercado Pago Point (TIPO__SERIAL): minúsculas e espaços aceitos; outro formato recusado, nada gravado", async () => {
    const outro = await novoTotem();
    for (const errado of ["POINT-123", "NEWLAND_N950_N950NCB1", "__N950NCB1", "NEWLAND_N950__", "NEWLAND N950__N950", "NEWLAND_N950__N950-NCB", `A__${"B".repeat(70)}`, ""])
      expect((await erroDe(ligarMaquininhaAoTotem(app, gerente, maquininha.nome, { totemId: outro.id, terminal: errado }))).message, errado).toBe(MAQUININHA_INVALIDA);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM totem_terminal WHERE totem_id = ${outro.id}`.execute(db)).rows[0]!.n).toBe(0);
    const r = await ligarMaquininhaAoTotem(app, gerente, maquininha.nome, { totemId: outro.id, terminal: `  newland_n950__n950ncb${sufixo}  ` });
    expect(r.terminal).toBe(`NEWLAND_N950__N950NCB${sufixo.toUpperCase()}`);
    // Sem o cartão ligado no servidor (sem provedor), ligar é recusado.
    expect((await erroDe(ligarMaquininhaAoTotem(app, gerente, null, { totemId: outro.id, terminal: novoTerminal() }))).message).toBe(CARTAO_DO_TOTEM_INDISPONIVEL);
  });

  it("a lista da gestão: a maquininha de cada totem pareado, com o histórico (quem ligou, quem desligou e quando); só quem gerencia os totens", async () => {
    const outro = await novoTotem();
    const primeira = novoTerminal();
    const segunda = novoTerminal();
    await ligarMaquininhaAoTotem(app, gerente, maquininha.nome, { totemId: outro.id, terminal: primeira });
    // Trocar desliga a anterior (a mesma transação), com o autor.
    await ligarMaquininhaAoTotem(app, gerente, maquininha.nome, { totemId: outro.id, terminal: segunda });
    const lista = await maquininhasDosTotens(app, gerente, maquininha.nome);
    expect(lista.cartaoLigado).toBe(true);
    const deste = lista.totens.find((t) => t.totemId === outro.id)!;
    expect(deste.agora).toMatchObject({ terminal: segunda, desligadaEm: null, ligadaPor: expect.any(String) });
    expect(deste.historico.map((l) => [l.terminal, l.desligadaEm === null])).toEqual([
      [segunda, true],
      [primeira, false],
    ]);
    expect(deste.historico[1]).toMatchObject({ desligadaPor: expect.any(String), desligadaEm: expect.any(String) });
    // O totem do beforeEach também aparece, com a maquininha dele.
    expect(lista.totens.find((t) => t.totemId === totem.id)?.agora?.terminal).toBe(terminal);
    await desligarMaquininhaDoTotem(app, gerente, { totemId: outro.id });
    const depois = (await maquininhasDosTotens(app, gerente, null)).totens.find((t) => t.totemId === outro.id)!;
    expect(depois.agora).toBeNull();
    expect(depois.historico).toHaveLength(2);
    expect((await maquininhasDosTotens(app, gerente, null)).cartaoLigado).toBe(false);
    // Desligar de novo não faz nada; quem não gerencia os totens (H35) é recusado em tudo.
    expect(await desligarMaquininhaDoTotem(app, gerente, { totemId: outro.id })).toEqual({ desligada: false });
    await expect(maquininhasDosTotens(app, atendente, maquininha.nome)).rejects.toThrow();
    await expect(desligarMaquininhaDoTotem(app, atendente, { totemId: totem.id })).rejects.toThrow();
    // Nada se apaga (RC-17).
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM totem_terminal WHERE totem_id = ${outro.id}`.execute(db)).rows[0]!.n).toBe(2);
  });
});

describe("revisão do PR 656 (Totem T5-2b)", () => {
  /**
   * Um totem pareado de outra unidade, com uma maquininha ligada: pareado pelo caminho de verdade nesta unidade e então levado a
   * uma unidade nova, direto no banco (só no banco de teste).
   */
  async function totemDeOutraUnidade(): Promise<{ id: number; terminal: string }> {
    const t = await novoTotem();
    const terminal = novoTerminal();
    await ligarMaquininhaAoTotem(app, gerente, maquininha.nome, { totemId: t.id, terminal });
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Outra loja")} FROM unidade ORDER BY id LIMIT 1 RETURNING id`.execute(trx)).rows[0]!.id;
      await sql`UPDATE totem SET unidade_id = ${u} WHERE id = ${t.id}`.execute(trx);
    });
    return { id: t.id, terminal };
  }

  it("B1 (H296): revogar o totem desliga a maquininha na mesma transação, com autor e auditoria; ela liga num totem novo", async () => {
    const velho = await novoTotem();
    const t = novoTerminal();
    await ligarMaquininhaAoTotem(app, gerente, maquininha.nome, { totemId: velho.id, terminal: t });
    await revogarTotem(app, gerente, velho.id);
    expect((await sql<{ desligado_por: number | null }>`SELECT desligado_por FROM totem_terminal WHERE totem_id = ${velho.id}`.execute(db)).rows).toEqual([{ desligado_por: gerente.usuarioId }]);
    expect(
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'totens.gerenciar' AND alvo_id = ${String(velho.id)} AND detalhes->>'operacao' = 'desligar_maquininha'
        AND detalhes->>'motivo' = 'totem_revogado'`.execute(db)).rows[0]!.n,
    ).toBe(1);
    const novo = await novoTotem();
    expect((await ligarMaquininhaAoTotem(app, gerente, maquininha.nome, { totemId: novo.id, terminal: t })).terminal).toBe(t);
  });

  it("B1 (H296): revogar com um pagamento aberto na maquininha é recusado (nada muda); depois do fim do pagamento, revoga", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    const recusa = await erroDe(revogarTotem(app, gerente, totem.id));
    expect([(recusa as ErroDeRegra).codigo, recusa.message]).toEqual(["conflito", TOTEM_COM_PAGAMENTO_NA_MAQUININHA]);
    expect((await sql<{ revogado_em: Date | null }>`SELECT revogado_em FROM totem WHERE id = ${totem.id}`.execute(db)).rows[0]!.revogado_em).toBeNull();
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM totem_terminal WHERE totem_id = ${totem.id} AND desligado_em IS NULL`.execute(db)).rows[0]!.n).toBe(1);
    await cancelarCartaoNoTotem(totemDb, totem, cob.cobrancaId, cartaoDoTotem);
    await revogarTotem(app, gerente, totem.id);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM totem_terminal WHERE totem_id = ${totem.id} AND desligado_em IS NULL`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("M1: duas pessoas ligam a MESMA maquininha a dois totens ao mesmo tempo (duas conexões), 5 vezes: uma liga, a outra ouve 'outro totem' (nunca 500)", async () => {
    for (let i = 0; i < 5; i++) {
      const [a, b] = [await novoTotem(), await novoTotem()];
      const t = novoTerminal();
      const r = await Promise.allSettled([
        ligarMaquininhaAoTotem(app, gerente, maquininha.nome, { totemId: a.id, terminal: t }),
        ligarMaquininhaAoTotem(outroApp, gerente, maquininha.nome, { totemId: b.id, terminal: t }),
      ]);
      expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      const falhou = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
      expect(falhou.reason).toBeInstanceOf(ErroDeRegra);
      expect([(falhou.reason as ErroDeRegra).codigo, (falhou.reason as Error).message]).toEqual(["conflito", MAQUININHA_EM_OUTRO_TOTEM]);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM totem_terminal WHERE terminal = ${t} AND desligado_em IS NULL`.execute(db)).rows[0]!.n).toBe(1);
    }
  });

  it("M2 (H294): trocar a maquininha com um pagamento aberto nela é recusado (o código do erro, não a frase do banco); nada muda", async () => {
    const b = await base("10");
    const cob = await pagarCartao(corpo(b.prato, 1));
    const recusa = await erroDe(ligarMaquininhaAoTotem(app, gerente, maquininha.nome, { totemId: totem.id, terminal: novoTerminal() }));
    expect(recusa).toBeInstanceOf(ErroDeRegra);
    expect([(recusa as ErroDeRegra).codigo, recusa.message]).toEqual(["conflito", MAQUININHA_COM_PAGAMENTO]);
    const agora = (await maquininhasDosTotens(app, gerente, maquininha.nome)).totens.find((x) => x.totemId === totem.id)!;
    expect(agora.agora?.terminal).toBe(terminal);
    expect(agora.historico).toHaveLength(1);
    await cancelarCartaoNoTotem(totemDb, totem, cob.cobrancaId, cartaoDoTotem);
  });

  it("M3: o totem de outra unidade não liga, não aparece na lista e não desliga", async () => {
    const outra = await totemDeOutraUnidade();
    expect((await erroDe(ligarMaquininhaAoTotem(app, gerente, maquininha.nome, { totemId: outra.id, terminal: novoTerminal() }))).message).toMatch(/Totem não encontrado/);
    expect((await maquininhasDosTotens(app, gerente, maquininha.nome)).totens.some((x) => x.totemId === outra.id)).toBe(false);
    expect(await desligarMaquininhaDoTotem(app, gerente, { totemId: outra.id })).toEqual({ desligada: false });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM totem_terminal WHERE totem_id = ${outra.id} AND desligado_em IS NULL`.execute(db)).rows[0]!.n).toBe(1);
  });
});
