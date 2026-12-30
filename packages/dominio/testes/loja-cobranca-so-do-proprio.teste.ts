/**
 * Segurança S7a do papel da loja pública (`erp_loja`), 30/12/2026 (migração 0215; decisão 0059, adendo S7a; limite L3 da S4).
 * Contra PostgreSQL real, com os papéis reais da loja e do worker e só dados fictícios. Regra crítica de PAGAMENTO.
 * - O ataque reproduzido: a loja encerrava a cobrança do Pix de OUTRO cliente ainda esperando o pagamento (e, com ela
 *   encerrada, soltava a reserva e cancelava o pedido). Agora o estado, o motivo, o fim, o txid, o copia e cola e a validade só
 *   mudam com o segredo do link DAQUELE pedido nesta transação: sem link, com o link de outro pedido, com um segredo
 *   inventado ou com o link posto em outra transação, recusado.
 * - Os caminhos de verdade continuam: o Pix gerado no "Pagar" (aguardando), o Pix que o provedor não gerou (falhou, pela
 *   loja, com o link), o pedido da conferência (sem link) e o vencido pelo worker (outro papel).
 * - O cliente nunca fica sem o pedido e sem a devolução: a cobrança já encerrada (caso antigo ou corrida) que o banco disser
 *   paga vira devolução, pelo worker e pelo aviso assinado.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  conferirPagamentosOnline,
  encerrarSemPagamento,
  pagarPedidoOnline,
  PIX_NAO_GERADO,
  pedirConferencia,
  ProvedorCartaoSimulado,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  tratarAvisoPix,
  type Ator,
  type ProvedorPix,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, prepararDados, telefoneDeTeste, TODA_A_FILA } from "./apoio";

let db: Banco;
let loja: Banco;
let worker: Banco;
let socio: Ator;
let burger: number;
let pix: ProvedorPixSimulado;
const s = randomUUID().slice(0, 6);
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const SO_DO_PROPRIO = /só muda a cobrança do próprio cliente \(com o link do pedido dele, nesta transação\)/;
const FIM_SO_SEM_COBRANCA = /só encerra o pedido depois de encerrar a cobrança dele \(com o link do cliente\)/;
const LINK_SO_DO_PROPRIO = /só cria o link do próprio pedido \(o que ela grava agora, o da chave do carrinho ou o da conta logada\)/;

async function recusado(p: Promise<unknown>, motivo: RegExp) {
  let e: { code?: string; message: string } | null = null;
  try {
    await p;
  } catch (x) {
    e = x as { code?: string; message: string };
  }
  expect(e, "o banco aceitou e era para recusar").not.toBeNull();
  expect(e!.message).toMatch(motivo);
  expect(e!.code).toBe("42501");
}
type Pix = { pedidoId: number; pagamentoId: number; txid: string; reservaId: number; link: string; chave: string; lojaPedidoId: number };
async function pixPelaLoja(provedor: ProvedorPix = pix): Promise<Pix> {
  const chave = `s7a-${randomUUID()}`;
  const { acompanhar } = await pagarPedidoOnline(loja, { chave, receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], cliente: { nome: "Cliente S7 Fictício", telefone: telefoneDeTeste() }, forma: "pix", totalVistoCentavos: 2500 }, { contaId: null }, provedor);
  const x = (
    await sql<Omit<Pix, "link" | "chave">>`SELECT o.pedido_id AS "pedidoId", o.id AS "lojaPedidoId", lp.id AS "pagamentoId", lp.txid, x.id AS "reservaId"
      FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id JOIN pedido_rodada d ON d.pedido_id = o.pedido_id
        JOIN estoque_reserva x ON x.rodada_id = d.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
  return { ...x, link: acompanhar, chave };
}
/** O cartão esperando a operadora: um provedor de simulação com o nome só deste arquivo (o worker dos outros não confere). */
const cartaoDeste = () => Object.assign(Object.create(ProvedorCartaoSimulado.prototype) as ProvedorCartaoSimulado, new ProvedorCartaoSimulado(loja), { nome: "cartao_s7a_fim" });
async function cartaoEsperando(): Promise<Omit<Pix, "txid" | "reservaId">> {
  const chave = `s7a-k-${randomUUID()}`;
  const token = `SIMTOKA${randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const r = await pagarPedidoOnline(
    loja,
    { chave, receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], cliente: { nome: "Cliente S7 Fictício", telefone: telefoneDeTeste() }, forma: "cartao", cartaoToken: token, totalVistoCentavos: 2500 },
    { contaId: null, esperaDoProvedorMs: 300 },
    pix,
    cartaoDeste(),
  );
  expect(r.pedido).toMatchObject({ situacao: "aguardando_pagamento", forma: "cartao" });
  const x = (
    await sql<{ pedidoId: number; lojaPedidoId: number; pagamentoId: number }>`SELECT o.pedido_id AS "pedidoId", o.id AS "lojaPedidoId", lp.id AS "pagamentoId"
      FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
  return { ...x, link: r.acompanhar, chave };
}
const fins = async (...pedidos: number[]) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_fim WHERE pedido_id = ANY (${pedidos}::int[])`.execute(db)).rows[0]!.n;
const cobranca = async (id: number) =>
  (await sql<{ estado: string; motivo: string | null; txid: string | null }>`SELECT estado, motivo, txid FROM loja_pagamento WHERE id = ${id}`.execute(db)).rows[0]!;
const estornos = async (id: number) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_estorno WHERE loja_pagamento_id = ${id}`.execute(db)).rows[0]!.n;
/** Um UPDATE da loja na cobrança, com (ou sem) um link posto nesta transação. */
const comLink = (link: string | null, f: (trx: Banco) => Promise<unknown>) =>
  loja.transaction().execute(async (trx) => {
    if (link !== null) await sql`SELECT set_config('erp.loja_link', ${link}, true)`.execute(trx);
    await f(trx);
  });
const workerConfere = () =>
  conferirPagamentosOnline(worker, pix, { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: TODA_A_FILA, encerradasIntervaloSegundos: -1, encerradasPorVolta: TODA_A_FILA } });

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  worker = await bancoDoPapel(db, "erp_worker");
  socio = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, socio, { nome: `Cobrança S7 ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa S7 ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: `Carne S7 ${s}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 10_000 }] });
  burger = (await salvarProduto(db, socio, { nome: `Burger S7 ${s}`, categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: burger, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  pix = new ProvedorPixSimulado(db);
}, 120_000);
afterAll(async () => {
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await worker.destroy();
  await loja.destroy();
  await db.destroy();
});

describe("a cobrança de outro cliente (o ataque reproduzido)", () => {
  it("encerrar o Pix de outro cliente esperando o pagamento: recusado sem link, com o link de outro pedido, inventado ou de outra transação", async () => {
    const vitima = await pixPelaLoja();
    const outro = await pixPelaLoja();
    const encerrar = (trx: Banco) => sql`UPDATE loja_pagamento SET estado = 'falhou', motivo = 'falhou', encerrado_em = clock_timestamp() WHERE id = ${vitima.pagamentoId}`.execute(trx);
    await recusado(encerrar(loja), SO_DO_PROPRIO);
    await recusado(comLink(outro.link, encerrar), SO_DO_PROPRIO);
    await recusado(comLink(randomUUID(), encerrar), SO_DO_PROPRIO);
    await recusado(comLink("", encerrar), SO_DO_PROPRIO);
    // O link posto numa transação não vale na seguinte (SET LOCAL).
    await comLink(vitima.link, async () => undefined);
    await recusado(encerrar(loja), SO_DO_PROPRIO);
    // O vencido e o motivo também (o txid, o copia e cola e a validade gravados já não mudam pela 0083; só a loja com o link
    // os grava pela primeira vez).
    for (const mudar of [
      sql`UPDATE loja_pagamento SET estado = 'expirado', encerrado_em = clock_timestamp() WHERE id = ${outro.pagamentoId}`,
      sql`UPDATE loja_pagamento SET motivo = 'falhou' WHERE id = ${outro.pagamentoId}`,
      sql`UPDATE loja_pagamento SET encerrado_em = clock_timestamp() WHERE id = ${outro.pagamentoId}`,
    ])
      await recusado(mudar.execute(loja), SO_DO_PROPRIO);
    expect(await cobranca(vitima.pagamentoId)).toMatchObject({ estado: "aguardando" });
    // A cadeia do ataque também para: com a cobrança esperando, a reserva não é solta (S4).
    await recusado(sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) VALUES (${vitima.reservaId}, 'solta', (SELECT t.id FROM loja_autor_tecnico() t))`.execute(loja), /só solta a reserva com a cobrança do pedido encerrada/);
    // O cliente paga e o pedido vai para a cozinha, como sempre.
    await pix.pagar(vitima.txid);
    await workerConfere();
    expect(await cobranca(vitima.pagamentoId)).toMatchObject({ estado: "pago" });
    expect((await sql<{ estado: string }>`SELECT estado FROM pedido_rodada WHERE pedido_id = ${vitima.pedidoId}`.execute(db)).rows).toEqual([{ estado: "enviada" }]);
    await encerrarSemPagamento(loja, outro.pagamentoId, "falhou", undefined, undefined, undefined, outro.link);
  });

  it("o encerramento pela loja sem o link (o código de antes): recusado, nada muda", async () => {
    const o = await pixPelaLoja();
    await recusado(encerrarSemPagamento(loja, o.pagamentoId, "falhou"), SO_DO_PROPRIO);
    expect(await cobranca(o.pagamentoId)).toMatchObject({ estado: "aguardando" });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_reserva_fim WHERE reserva_id = ${o.reservaId}`.execute(db)).rows[0]!.n).toBe(0);
    expect(await encerrarSemPagamento(loja, o.pagamentoId, "falhou", undefined, undefined, undefined, o.link)).toBe(true);
  });
});

describe("o link de outro pedido (achado ao montar os testes)", () => {
  it("a loja não cria um link dela no pedido de outro cliente (e, sem ele, não muda a cobrança)", async () => {
    const vitima = await pixPelaLoja();
    const meu = randomUUID();
    const plantar = (trx: Banco) =>
      sql`INSERT INTO loja_pedido_link (resumo, loja_pedido_id) VALUES (sha256(convert_to(${`loja-acompanhar:${meu}`}, 'UTF8')), ${vitima.lojaPedidoId})`.execute(trx);
    await recusado(plantar(loja), LINK_SO_DO_PROPRIO);
    // Com uma chave de carrinho que não é a do pedido, ou uma sessão que não existe: recusado.
    await recusado(loja.transaction().execute(async (trx) => {
      await sql`SELECT set_config('erp.loja_chave', ${`s7a-${randomUUID()}`}, true)`.execute(trx);
      await plantar(trx);
    }), LINK_SO_DO_PROPRIO);
    await recusado(loja.transaction().execute(async (trx) => {
      await sql`SELECT set_config('erp.loja_sessao', ${"x".repeat(43)}, true)`.execute(trx);
      await plantar(trx);
    }), LINK_SO_DO_PROPRIO);
    await recusado(comLink(meu, (trx) => sql`UPDATE loja_pagamento SET estado = 'falhou', encerrado_em = clock_timestamp() WHERE id = ${vitima.pagamentoId}`.execute(trx)), SO_DO_PROPRIO);
    // Com a chave do carrinho de verdade (o "Pagar" repetido do próprio cliente): o link nasce.
    await loja.transaction().execute(async (trx) => {
      await sql`SELECT set_config('erp.loja_chave', ${vitima.chave}, true)`.execute(trx);
      await plantar(trx);
    });
    expect(await cobranca(vitima.pagamentoId)).toMatchObject({ estado: "aguardando" });
    await encerrarSemPagamento(loja, vitima.pagamentoId, "falhou", undefined, undefined, undefined, vitima.link);
  });
});

describe("o fim do pedido de outro cliente (revisão do PR 773, B1)", () => {
  const cancelar = (...pedidos: number[]) =>
    sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT x, 'cancelado', (SELECT t.id FROM loja_autor_tecnico() t) FROM unnest(${pedidos}::int[]) x`.execute(loja);

  it("o Pix esperando o pagamento: o fim 'cancelado' direto é recusado; o cliente paga e o pedido vai para a cozinha", async () => {
    const vitima = await pixPelaLoja();
    await recusado(cancelar(vitima.pedidoId), FIM_SO_SEM_COBRANCA);
    expect(await fins(vitima.pedidoId)).toBe(0);
    await pix.pagar(vitima.txid);
    await workerConfere();
    expect(await cobranca(vitima.pagamentoId)).toMatchObject({ estado: "pago" });
    expect((await sql<{ estado: string }>`SELECT estado FROM pedido_rodada WHERE pedido_id = ${vitima.pedidoId}`.execute(db)).rows).toEqual([{ estado: "enviada" }]);
  });

  it("o cartão esperando a operadora: recusado", async () => {
    const k = await cartaoEsperando();
    expect(await cobranca(k.pagamentoId)).toMatchObject({ estado: "aguardando" });
    await recusado(cancelar(k.pedidoId), FIM_SO_SEM_COBRANCA);
    expect(await fins(k.pedidoId)).toBe(0);
    await encerrarSemPagamento(loja, k.pagamentoId, "falhou", "cartao_recusado", undefined, undefined, k.link);
  });

  it("vários pedidos de uma vez (dois Pix e um cartão, num INSERT só): recusado, nenhum termina", async () => {
    const a = await pixPelaLoja();
    const b = await pixPelaLoja();
    const k = await cartaoEsperando();
    await recusado(cancelar(a.pedidoId, b.pedidoId, k.pedidoId), FIM_SO_SEM_COBRANCA);
    // Mesmo com um pedido que a loja poderia encerrar no meio (o de "a", com a cobrança encerrada de verdade): os outros seguram.
    expect(await encerrarSemPagamento(loja, a.pagamentoId, "falhou", undefined, undefined, undefined, a.link)).toBe(true);
    await recusado(cancelar(b.pedidoId, k.pedidoId), FIM_SO_SEM_COBRANCA);
    expect(await fins(b.pedidoId, k.pedidoId)).toBe(0);
    for (const o of [b, k]) expect(await cobranca(o.pagamentoId)).toMatchObject({ estado: "aguardando" });
    await encerrarSemPagamento(loja, b.pagamentoId, "falhou", undefined, undefined, undefined, b.link);
    await encerrarSemPagamento(loja, k.pagamentoId, "falhou", "cartao_recusado", undefined, undefined, k.link);
  });

  it("o encerramento de verdade (a cobrança muda antes, com o link) continua cancelando o pedido", async () => {
    const o = await pixPelaLoja();
    expect(await encerrarSemPagamento(loja, o.pagamentoId, "falhou", undefined, undefined, undefined, o.link)).toBe(true);
    expect((await sql<{ situacao: string }>`SELECT situacao FROM pedido_fim WHERE pedido_id = ${o.pedidoId}`.execute(db)).rows).toEqual([{ situacao: "cancelado" }]);
  });
});

describe("os caminhos de verdade continuam", () => {
  it("o Pix gerado no 'Pagar' (aguardando, com o txid) e o pedido da conferência (sem link)", async () => {
    const o = await pixPelaLoja();
    expect(await cobranca(o.pagamentoId)).toMatchObject({ estado: "aguardando", txid: expect.any(String) });
    await pedirConferencia(loja, o.pagamentoId);
    expect((await sql<{ pedido: boolean }>`SELECT conferir_pedido_em IS NOT NULL AS pedido FROM loja_pagamento WHERE id = ${o.pagamentoId}`.execute(db)).rows[0]!.pedido).toBe(true);
    await encerrarSemPagamento(loja, o.pagamentoId, "falhou", undefined, undefined, undefined, o.link);
  });

  it("o Pix que o provedor não gerou: a loja encerra (falhou) com o link, solta a reserva e cancela o pedido", async () => {
    const quebrado = { ...pix, nome: pix.nome, simulacao: true, criarCobranca: () => Promise.reject(new Error("fora do ar")) } as unknown as ProvedorPix;
    const chave = `s7a-quebrado-${randomUUID()}`;
    let erro: Error | null = null;
    await pagarPedidoOnline(loja, { chave, receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], cliente: { nome: "Cliente S7 Fictício", telefone: telefoneDeTeste() }, forma: "pix", totalVistoCentavos: 2500 }, { contaId: null }, quebrado).catch((e: Error) => {
      erro = e;
    });
    expect(erro!.message).toBe(PIX_NAO_GERADO);
    const x = (
      await sql<{ estado: string; fim: string | null; soltas: number }>`SELECT lp.estado, (SELECT situacao FROM pedido_fim f WHERE f.pedido_id = o.pedido_id) AS fim,
        (SELECT count(*)::int FROM estoque_reserva_fim rf JOIN estoque_reserva r ON r.id = rf.reserva_id JOIN pedido_rodada d ON d.id = r.rodada_id
          WHERE d.pedido_id = o.pedido_id AND rf.situacao = 'solta') AS soltas
        FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
    ).rows[0]!;
    expect(x).toEqual({ estado: "falhou", fim: "cancelado", soltas: 1 });
  });

  it("o vencido pelo worker (outro papel, sem link) continua", async () => {
    const o = await pixPelaLoja();
    expect(await encerrarSemPagamento(worker, o.pagamentoId, "expirado")).toBe(true);
    expect(await cobranca(o.pagamentoId)).toMatchObject({ estado: "expirado" });
  });
});

describe("o cliente nunca fica sem o pedido e sem a devolução", () => {
  it("a cobrança já encerrada (caso antigo ou corrida) que o banco diz paga: o worker cria a devolução", async () => {
    const o = await pixPelaLoja();
    // O encerramento de antes da 0215 (ou de uma corrida), gravado aqui pelo dono.
    await sql`UPDATE loja_pagamento SET estado = 'falhou', motivo = 'falhou', encerrado_em = clock_timestamp() WHERE id = ${o.pagamentoId}`.execute(db);
    await pix.pagar(o.txid);
    await workerConfere();
    expect(await cobranca(o.pagamentoId)).toMatchObject({ estado: "estorno_pendente" });
    expect(await estornos(o.pagamentoId)).toBe(1);
  });

  it("o mesmo pelo aviso assinado do banco: a devolução é criada", async () => {
    const o = await pixPelaLoja();
    await sql`UPDATE loja_pagamento SET estado = 'expirado', encerrado_em = clock_timestamp() WHERE id = ${o.pagamentoId}`.execute(db);
    const { aviso } = await pix.pagar(o.txid);
    await tratarAvisoPix(db, pix, aviso);
    expect(await cobranca(o.pagamentoId)).toMatchObject({ estado: "estorno_pendente" });
    expect(await estornos(o.pagamentoId)).toBe(1);
  });
});
