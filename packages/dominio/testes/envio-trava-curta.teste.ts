/**
 * A trava do estoque mais curta no envio (plano G3, PR 4, opção e1; decisão 0027, "trava do estoque mais curta"; RC-01).
 * A trava da linha do item (`estoque_item ... FOR UPDATE`) só solta no COMMIT; o que vem depois dela na transação é tempo
 * com o item preso para os outros envios. Agora o detalhamento do consumo (`pedido_item_consumo`), os tickets e o evento
 * `producao.ticket_criado` da outbox são gravados ANTES da trava, na MESMA transação (a baixa continua uma vez só, junto
 * do pedido e da outbox). Contra PostgreSQL real, só dados fictícios:
 * - quantas instruções rodam com a trava presa: o mesmo número com 1 ou com 4 tickets (antes crescia 3 por ticket);
 * - o tempo com a trava presa (medido de fora, por outra conexão), só anotado;
 * - quem perde a corrida no trecho travado não deixa ticket, detalhamento nem outbox;
 * - reenvio, entrega repetida à estação e aviso do Pix repetido: nenhuma baixa nem ticket novo.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  cadastrarEstacao,
  conferirEstoque,
  confirmarTicketsRecebidos,
  consumirNaTransacao,
  enviarRodada,
  entregarOutbox,
  ErroDeRegra,
  estoqueDoItem,
  lancarItem,
  pagarPedidoOnline,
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
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
/** A outra conexão: segura a trava do item, ou sonda a trava para medir quanto tempo o envio a segura. */
let outraDb: Banco;
let gerente: Ator;
let atendente: Ator;
let cat: number;
let tipos: number[];
let pix: ProvedorPixSimulado;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const criados: number[] = [];
/** Quantas vezes o tempo com a trava é medido (mediana). */
const MEDIDAS = 15;

beforeAll(async () => {
  db = bancoDeTeste();
  outraDb = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Trava curta ${sufixo}` })).id;
  tipos = [];
  for (const [k, area] of (["cozinha", "cozinha", "cozinha", "cozinha"] as const).entries())
    tipos.push((await salvarTipoDeProducao(db, gerente, { nome: `Tipo TC ${k} ${sufixo}`, area })).id);
  pix = new ProvedorPixSimulado(db);
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criados}::int[]), 'cancelado', ${gerente.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await outraDb.destroy();
  await db.destroy();
});

const esperar = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Um insumo (com `emUso` g) e `quantosTipos` x `porTipo` pratos, um tipo de produção por grupo, todos gastando 1 g dele. */
async function cardapio(emUso: string, quantosTipos: number, porTipo: number) {
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  if (emUso !== "0") await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: emUso, local: "em_uso", valorCentavos: 1000 }] });
  const pratos: number[] = [];
  for (let t = 0; t < quantosTipos; t++)
    for (let k = 0; k < porTipo; k++) {
      const p = await salvarProduto(db, gerente, { nome: nome("Prato"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: tipos[t]!, tempoPreparoMin: 10 });
      await salvarFicha(db, gerente, { tipo: "produto", produtoId: p.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
      pratos.push(p.id);
    }
  await sql`INSERT INTO estoque_item (ingrediente_id) VALUES (${carne}) ON CONFLICT (ingrediente_id) DO NOTHING`.execute(db);
  const item = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${carne}`.execute(db)).rows[0]!.id;
  return { carne, pratos, item };
}

/** Uma comanda com cada prato da lista (1 unidade de cada). */
async function comanda(pratos: number[]) {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  criados.push(pedidoId);
  let rodadaId = 0;
  for (const produtoId of pratos) rodadaId = (await lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 })).rodadaId;
  return { pedidoId, rodadaId };
}

/** O que a rodada gravou: movimentos, detalhamento, tickets, itens dos tickets e outbox. */
async function gravado(pedidoId: number, rodadaId: number) {
  return (
    await sql<{ movimentos: number; consumo: number; tickets: number; itens: number; outbox: number; estado: string }>`SELECT
      (SELECT count(*)::int FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}) AS movimentos,
      (SELECT count(*)::int FROM pedido_item_consumo c JOIN pedido_item i ON i.id = c.pedido_item_id WHERE i.rodada_id = ${rodadaId}) AS consumo,
      (SELECT count(*)::int FROM producao_ticket WHERE rodada_id = ${rodadaId}) AS tickets,
      (SELECT count(*)::int FROM producao_ticket_item ti JOIN producao_ticket t ON t.id = ti.ticket_id WHERE t.rodada_id = ${rodadaId}) AS itens,
      (SELECT count(*)::int FROM outbox_evento WHERE dados ->> 'rodadaId' = ${String(rodadaId)}) AS outbox,
      (SELECT estado FROM pedido_rodada WHERE id = ${rodadaId}) AS estado`.execute(db)
  ).rows[0]!;
}

/**
 * Envia contando as instruções que passam pelo banco DEPOIS da trava dos itens do estoque (a consulta com `FOR UPDATE OF e`
 * da `travarItens`) até o fim do envio: o que roda com a linha do item presa (o COMMIT vem logo depois).
 */
async function instrucoesComATrava(pedidoId: number, rodadaId: number): Promise<number> {
  let depois: number | null = null;
  const contado = db.withPlugin({
    transformQuery: (a) => {
      if (depois !== null) depois++;
      else if (JSON.stringify(a.node).includes("FOR UPDATE OF e")) depois = 0;
      return a.node;
    },
    transformResult: async (a) => a.result,
  });
  const r = await enviarRodada(contado, atendente, { pedidoId, rodadaId });
  expect(r.repetido).toBe(false);
  expect(depois, "a trava dos itens não apareceu").not.toBeNull();
  return depois!;
}

/**
 * Quanto tempo o envio segura a trava do item, medido de FORA: outra conexão sonda a linha com NOWAIT; quando a vê presa
 * (55P03), espera por ela e anota quando consegue (o envio fez o COMMIT). Mede menos que o tempo real (a sonda vê a trava
 * um pouco depois de ela começar), mas do mesmo jeito antes e depois da mudança.
 */
async function tempoComATrava(itemId: number, enviar: () => Promise<unknown>): Promise<number | null> {
  let terminou = false;
  const envio = enviar().finally(() => (terminou = true));
  let t0: number | null = null;
  while (!terminou && t0 === null) {
    try {
      await outraDb.transaction().execute((trx) => sql`SELECT id FROM estoque_item WHERE id = ${itemId} FOR UPDATE NOWAIT`.execute(trx));
    } catch (e) {
      if ((e as { code?: string }).code === "55P03") t0 = performance.now();
      else throw e;
    }
  }
  let t1: number | null = null;
  if (t0 !== null) {
    await outraDb.transaction().execute((trx) => sql`SELECT id FROM estoque_item WHERE id = ${itemId} FOR UPDATE`.execute(trx));
    t1 = performance.now();
  }
  await envio;
  return t0 === null ? null : t1! - t0;
}

const mediana = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

describe("o que roda com a trava do estoque presa", () => {
  it("o número de instruções com a trava presa não cresce com os tickets nem com os itens (1 ticket de 1 item = 4 tickets de 3 itens)", async () => {
    const pequeno = await cardapio("1000", 1, 1);
    const grande = await cardapio("1000", 4, 3);
    const c1 = await comanda(pequeno.pratos);
    const c4 = await comanda(grande.pratos);
    const n1 = await instrucoesComATrava(c1.pedidoId, c1.rodadaId);
    const n4 = await instrucoesComATrava(c4.pedidoId, c4.rodadaId);
    console.log(JSON.stringify({ medida: "instrucoes_com_a_trava", umTicket: n1, quatroTickets: n4 }));
    expect(await gravado(c1.pedidoId, c1.rodadaId)).toMatchObject({ movimentos: 1, consumo: 1, tickets: 1, itens: 1, estado: "enviada" });
    expect(await gravado(c4.pedidoId, c4.rodadaId)).toMatchObject({ movimentos: 1, consumo: 12, tickets: 4, itens: 12, estado: "enviada" });
    // Antes (detalhamento, tickets e outbox depois da trava): 3 instruções a mais por ticket.
    expect(n4).toBe(n1);
  });

  it("o tempo com a trava presa (medido de fora, só anotado): 1 ticket de 1 item e 4 tickets de 3 itens", async () => {
    const medir = async (quantosTipos: number, porTipo: number) => {
      const g = await cardapio(String(MEDIDAS * quantosTipos * porTipo + 12), quantosTipos, porTipo);
      const tempos: number[] = [];
      for (let k = 0; k < MEDIDAS; k++) {
        const c = await comanda(g.pratos);
        const ms = await tempoComATrava(g.item, () => enviarRodada(db, atendente, c));
        if (ms !== null) tempos.push(ms);
        expect((await gravado(c.pedidoId, c.rodadaId)).movimentos).toBe(1);
      }
      expect(tempos.length).toBeGreaterThan(MEDIDAS / 2);
      return { vezes: tempos.length, mediana: Number(mediana(tempos).toFixed(2)), maior: Number(Math.max(...tempos).toFixed(2)) };
    };
    const um = await medir(1, 1);
    const quatro = await medir(4, 3);
    console.log(JSON.stringify({ medida: "ms_com_a_trava", umTicket: um, quatroTickets: quatro }));
  });
});

describe("RC-01 com a gravação antes da trava (a baixa continua uma vez só, na mesma transação)", () => {
  it("quem perde a corrida no trecho travado não deixa ticket, detalhamento nem outbox; o outro envia com uma baixa", async () => {
    // 1 g: dá para um só. A outra conexão leva o grama com a trava presa; o envio passa pela recusa cedo (ainda vê 1 g),
    // grava detalhamento e tickets, espera a trava e, com ela, vê 0 g: recusa e desfaz tudo.
    const c = await cardapio("1", 1, 1);
    const x = await comanda(c.pratos);
    let soltar!: () => void;
    const solto = new Promise<void>((ok) => (soltar = ok));
    let pronto!: () => void;
    const presa = new Promise<void>((ok) => (pronto = ok));
    const outra = outraDb.transaction().execute(async (trx) => {
      await consumirNaTransacao(trx, { autorId: gerente.usuarioId, chave: `tc-${randomUUID()}`, itens: [{ ingredienteId: c.carne, quantidade: "1" }], motivo: "teste" });
      pronto();
      await solto;
    });
    await presa;
    const envio = enviarRodada(db, atendente, x).then(
      () => null,
      (e: unknown) => e,
    );
    // O envio chega à fila da trava (já com detalhamento e tickets gravados na transação dele, ainda não confirmados).
    for (let k = 0; k < 500; k++) {
      const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'
        AND query LIKE '%FROM estoque_item e %FOR UPDATE OF e%'`.execute(db);
      if (r.rows[0]!.n > 0) break;
      await esperar(20);
    }
    soltar();
    await outra;
    const e = await envio;
    expect(e).toBeInstanceOf(ErroDeRegra);
    expect((e as ErroDeRegra).message).toMatch(/^Não dá para enviar: sem saldo/);
    expect(await gravado(x.pedidoId, x.rodadaId)).toMatchObject({ movimentos: 0, consumo: 0, tickets: 0, itens: 0, outbox: 0 });
    expect((await gravado(x.pedidoId, x.rodadaId)).estado).not.toBe("enviada");
    expect((await estoqueDoItem(db, gerente, { ingredienteId: c.carne })).total).toBe("0");
  });

  it("sem saldo, a recusa cedo vem ANTES da gravação: nenhuma instrução de detalhamento, ticket ou outbox chega ao banco", async () => {
    const c = await cardapio("0", 4, 1);
    const x = await comanda(c.pratos);
    const gravacoes: string[] = [];
    const contado = db.withPlugin({
      transformQuery: (a) => {
        const texto = JSON.stringify(a.node);
        for (const tabela of ["pedido_item_consumo", "producao_ticket", "outbox_evento"]) if (texto.includes(`INSERT INTO ${tabela}`)) gravacoes.push(tabela);
        return a.node;
      },
      transformResult: async (a) => a.result,
    });
    const e = await enviarRodada(contado, atendente, x).then(
      () => null,
      (erro: unknown) => erro,
    );
    expect((e as ErroDeRegra).message).toMatch(/^Não dá para enviar: sem saldo/);
    expect(gravacoes).toEqual([]);
    expect(await gravado(x.pedidoId, x.rodadaId)).toMatchObject({ movimentos: 0, consumo: 0, tickets: 0, itens: 0, outbox: 0 });
  });

  it("reenvio, entrega repetida à estação e confirmação repetida: os mesmos tickets, nenhuma baixa nova", async () => {
    const c = await cardapio("100", 2, 2);
    const x = await comanda(c.pratos);
    const tela = await cadastrarEstacao(db, gerente, { nome: `Tela TC ${sufixo}` });
    // A tela nova começa com os tickets dos outros arquivos já recebidos (a fila traz no máximo 200, os mais antigos primeiro).
    await sql`INSERT INTO producao_ticket_recebido (ticket_id, estacao_id) SELECT t.id, ${tela.id}::int FROM producao_ticket t ON CONFLICT DO NOTHING`.execute(db);
    const r = await enviarRodada(db, atendente, x);
    const ids = r.tickets.map((t) => t.ticketId).sort((a, b) => a - b);
    expect(ids).toHaveLength(2);
    const depoisDoEnvio = await gravado(x.pedidoId, x.rodadaId);
    expect(depoisDoEnvio).toMatchObject({ movimentos: 1, consumo: 4, tickets: 2, itens: 4, outbox: 3, estado: "enviada" });
    expect((await enviarRodada(db, atendente, x)).repetido).toBe(true);
    for (let k = 0; k < 2; k++) while ((await entregarOutbox(db)).entregues > 0);
    // O que esta tela ainda não confirmou.
    const naFila = async () =>
      (await sql<{ id: number }>`SELECT t.id FROM producao_ticket t WHERE t.id = ANY(${ids}::int[]) AND NOT EXISTS (SELECT 1 FROM producao_ticket_recebido r WHERE r.ticket_id = t.id AND r.estacao_id = ${tela.id}) ORDER BY t.id`.execute(db)).rows.map((t) => t.id);
    expect(await naFila()).toEqual(ids);
    expect(await naFila()).toEqual(ids);
    await confirmarTicketsRecebidos(db, tela.token, { ticketIds: ids });
    await confirmarTicketsRecebidos(db, tela.token, { ticketIds: ids });
    expect(await gravado(x.pedidoId, x.rodadaId)).toEqual(depoisDoEnvio);
    expect((await estoqueDoItem(db, gerente, { ingredienteId: c.carne })).total).toBe("96");
  });

  it("aviso do Pix repetido (em sequência e ao mesmo tempo): uma baixa e um ticket", async () => {
    await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
    const c = await cardapio("10", 1, 1);
    const chave = `tc-${randomUUID()}`;
    await pagarPedidoOnline(
      db,
      { chave, receber: "retirada", itens: [{ produtoId: c.pratos[0]!, quantidade: 2 }], cliente: { nome: "Cliente TC Teste", telefone: `3295${String(Date.now()).slice(-7)}` }, forma: "pix", totalVistoCentavos: 5000 },
      { contaId: null },
      pix,
    );
    const o = (
      await sql<{ pedido: number; txid: string; rodada: number }>`SELECT o.pedido_id AS pedido, lp.txid, (SELECT id FROM pedido_rodada WHERE pedido_id = o.pedido_id) AS rodada
        FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
    ).rows[0]!;
    criados.push(o.pedido);
    const { aviso } = await pix.pagar(o.txid);
    const juntos = await Promise.all([tratarAvisoPix(db, pix, aviso), tratarAvisoPix(outraDb, pix, aviso), tratarAvisoPix(db, pix, aviso)]);
    expect(juntos.flatMap((j) => j.resultados).filter((x) => x === "pago").length).toBeGreaterThanOrEqual(1);
    await tratarAvisoPix(db, pix, aviso);
    expect(await gravado(o.pedido, o.rodada)).toMatchObject({ movimentos: 1, consumo: 1, tickets: 1, itens: 1, estado: "enviada" });
    expect((await estoqueDoItem(db, gerente, { ingredienteId: c.carne })).total).toBe("8");
  });
});
