/**
 * Painéis, PR 3 (E33, decisão 0081): Tempos, contra PostgreSQL real. Prometido x realizado da cozinha (o prometido que a
 * estimativa gravou no envio da rodada) e da entrega (o prometido ao cliente refeito das partes, H18), e o tempo real de
 * preparo por produto, estação e turno. Cada número é a soma (ou a média) da lista que ele abre, no mesmo instante; o
 * "Pronto" desfeito não vale; o que acontece depois do instante não muda a lista. Quem vê: os pedidos (H19); o supervisor só
 * o salão (sem entregas); o financeiro não. Os toques da cozinha e as entregas são gravados direto (com os gatilhos
 * desligados só na carga do teste), nas horas escolhidas.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  origemDoNumero,
  paineisDeTempos,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarProduto,
  type Ator,
  type ListaDeOrigem,
  type PaineisDeTempos,
  type PedidoDaOrigem,
} from "../src/index";
import { previsaoParaOCliente } from "../src/loja-acompanhar-comum";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let socio: Ator;
let gerente: Ator;
let supervisor: Ator;
let financeiro: Ator;
let caixa: Ator;
let coz: number;
let motoboy: number;
let burger: number;
let fritas: number;
let tipo: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  socio = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  supervisor = await atorDoCargo(db, "supervisor");
  financeiro = await atorDoCargo(db, "financeiro");
  caixa = await atorDoCargo(db, "caixa");
  coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
  motoboy = (await atorDoCargo(db, "motoboy")).usuarioId;
  tipo = (await sql<{ id: number }>`SELECT id FROM tipo_producao ORDER BY id LIMIT 1`.execute(db)).rows[0]!.id;
  const cat = (await salvarCategoria(db, socio, { nome: nome("Tempos") })).id;
  burger = (await salvarProduto(db, socio, { nome: nome("Burger"), categoriaId: cat, tipoProducaoId: tipo, precoCentavos: 2500, tempoPreparoMin: 10 })).id;
  fritas = (await salvarProduto(db, socio, { nome: nome("Fritas"), categoriaId: cat, tipoProducaoId: tipo, precoCentavos: 1500, tempoPreparoMin: 6 })).id;
});
afterAll(async () => {
  await db.destroy();
});

const na = (a: Ator, u: number): Ator => ({ ...a, unidadeId: u });
/** Só na carga do teste: grava sem os gatilhos (as horas são escolhidas, fora da ordem real dos passos). */
const semGatilhos = <T>(fn: (trx: Banco) => Promise<T>) =>
  db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    return fn(trx);
  });

type Toque = { situacao: "preparo" | "pronto"; em: string; desfeitoEm?: string };
type ItemDoTeste = { produto: number; qtd?: number; toques?: Toque[] };

/** Uma loja só deste teste, com uma estação e um turno "Almoço" das 10h às 14h (São Paulo). */
async function lojaDoTeste() {
  const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja tempos")} FROM unidade WHERE id = ${socio.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
  const estacao = (await sql<{ id: number }>`INSERT INTO estacao (unidade_id, nome, token_hash, criada_por) VALUES (${u}, ${nome("Chapa")}, ${randomUUID()}, ${socio.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
  const almoco = (await sql<{ id: number }>`INSERT INTO turno (unidade_id, nome, inicio, fim) VALUES (${u}, ${nome("Almoço")}, '10:00', '14:00') RETURNING id`.execute(db)).rows[0]!.id;
  return { u, estacao, almoco };
}

/** Um pedido com uma rodada enviada, o prometido do envio e os toques da cozinha. Devolve o pedido. */
async function rodada(
  loja: { u: number; estacao: number },
  o: { tipo?: "mesa" | "balcao" | "delivery"; enviadaEm: string; previstoPara: string; itens: ItemDoTeste[]; prontoS?: number; semEstimativa?: boolean },
): Promise<number> {
  return semGatilhos(async (trx) => {
    const t = o.tipo ?? "balcao";
    const p = (
      await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, mesa, nome, canal, aberto_por, aberto_em)
        VALUES (${loja.u}, ${t === "delivery" ? "retirada" : t}, ${t === "mesa" ? "m1" : null}, ${t === "mesa" ? null : "Cliente Fictício"},
          ${t === "delivery" ? "delivery" : "loja"}, ${socio.usuarioId}, ${o.enviadaEm}::timestamptz) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    const r = (
      await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em, estado, enviada_por, enviada_em)
        VALUES (${p}, 1, ${socio.usuarioId}, ${o.enviadaEm}::timestamptz, 'enviada', ${socio.usuarioId}, ${o.enviadaEm}::timestamptz) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    // Os segundos da estimativa: os dados, ou o intervalo até o prometido (o prometido da cozinha é o horário já arredondado).
    const prontoS = o.prontoS ?? Math.round((Date.parse(o.previstoPara) - Date.parse(o.enviadaEm)) / 1000);
    if (!o.semEstimativa)
      await sql`INSERT INTO rodada_estimativa (rodada_id, motivo, pronto_s, previsto_para, faixa_de, faixa_ate, em)
        VALUES (${r}, 'envio', ${prontoS}, ${o.previstoPara}::timestamptz, 10, 15, ${o.enviadaEm}::timestamptz)`.execute(trx);
    const ticket = (await sql<{ id: number }>`INSERT INTO producao_ticket (rodada_id, tipo_producao_id, criado_em) VALUES (${r}, ${tipo}, ${o.enviadaEm}::timestamptz) RETURNING id`.execute(trx)).rows[0]!.id;
    for (const i of o.itens) {
      const q = i.qtd ?? 1;
      const item = (
        await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por, lancado_em, unitario_centavos, total_centavos, preco)
          VALUES (${r}, ${i.produto}, ${q}, ${socio.usuarioId}, ${o.enviadaEm}::timestamptz, 1000, ${1000 * q}, '{}'::jsonb) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      const ti = (
        await sql<{ id: number }>`INSERT INTO producao_ticket_item (ticket_id, pedido_item_id, produto_id, quantidade, descricao)
          VALUES (${ticket}, ${item}, ${i.produto}, ${q}, 'Item do teste') RETURNING id`.execute(trx)
      ).rows[0]!.id;
      for (const toque of i.toques ?? []) {
        const ev = (
          await sql<{ id: string }>`INSERT INTO producao_item_evento (ticket_item_id, situacao, prazo_s, por, estacao_id, em)
            VALUES (${ti}, ${toque.situacao}, ${toque.situacao === "preparo" ? 600 : null}, ${coz}, ${loja.estacao}, ${toque.em}::timestamptz) RETURNING id::text`.execute(trx)
        ).rows[0]!.id;
        if (toque.desfeitoEm)
          await sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, desfaz, por, estacao_id, em)
            VALUES (${ti}, 'desfeito', ${ev}::bigint, ${coz}, ${loja.estacao}, ${toque.desfeitoEm}::timestamptz)`.execute(trx);
      }
    }
    return p;
  });
}

/** O pedido de entrega da loja online (no bairro) e a entrega dele: saiu e entregue nas horas dadas. */
async function entregar(loja: { u: number }, pedido: number, bairro: number, saiuEm: string, entregueEm: string) {
  await semGatilhos(async (trx) => {
    await sql`INSERT INTO loja_pedido (pedido_id, chave, receber, bairro_id, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
      VALUES (${pedido}, ${`tempos-${sufixo}-${++n}`}, 'entrega', ${bairro}, 1000, 0, 0, 1000)`.execute(trx);
    const saida = (await sql<{ id: number }>`INSERT INTO entrega_saida (unidade_id, motoboy_id, criada_por, criada_em) VALUES (${loja.u}, ${motoboy}, ${caixa.usuarioId}, ${saiuEm}::timestamptz) RETURNING id`.execute(trx)).rows[0]!.id;
    const e = (await sql<{ id: number }>`INSERT INTO entrega (saida_id, pedido_id, ordem, tentativa) VALUES (${saida}, ${pedido}, 1, 1) RETURNING id`.execute(trx)).rows[0]!.id;
    await sql`INSERT INTO entrega_evento (entrega_id, tipo, por, em) VALUES (${e}, 'saiu', ${motoboy}, ${saiuEm}::timestamptz), (${e}, 'entregue', ${motoboy}, ${entregueEm}::timestamptz)`.execute(trx);
  });
}

// Sábado, 14/11/2026, 13h em São Paulo (16h UTC). Sábado passado: 07/11.
const T = new Date("2026-11-14T16:00:00Z");
const agora = { agora: T };

async function origemInteira(a: Ator, pedido: PedidoDaOrigem, quando: Date) {
  const primeira = await origemDoNumero(db, a, pedido, { agora: quando });
  const linhas: ListaDeOrigem["linhas"] = [...primeira.linhas];
  for (let p = 2; p <= primeira.paginas; p++) linhas.push(...(await origemDoNumero(db, a, { ...pedido, pagina: p }, { agora: quando })).linhas);
  return { primeira, linhas };
}
const media = (soma: number, n: number) => (n > 0 ? Math.round(soma / n) : 0);

/** Cada número de Tempos é a soma (ou a média) da lista que ele abre, com o instante do painel (a leitura pode ser depois). */
async function conferirTempos(a: Ator, p: PaineisDeTempos, leituraEm: Date = new Date(p.agora)) {
  const f = { ...p.filtro, instante: p.agora };
  const abrir = (x: Omit<PedidoDaOrigem, keyof typeof p.filtro>) => origemInteira(a, { ...f, ...x }, leituraEm);
  for (const [alvo, bloco] of [
    ["rodadas", p.cozinha],
    ["entregas", p.entregas],
  ] as const) {
    if (!bloco) continue;
    for (const serie of ["atual", "anterior"] as const) {
      const todas = await abrir({ alvo, serie });
      expect([todas.primeira.soma.eventos, todas.linhas.length], `${alvo} ${serie}`).toEqual([bloco.total[serie], bloco.total[serie]]);
      // B1 da revisão do PR 742: a lista de todas dá o mesmo atraso médio do painel, só das atrasadas (não ÷ todas).
      expect([todas.primeira.soma.atrasadas, media(todas.primeira.soma.segundos!, todas.primeira.soma.atrasadas!)], `${alvo} todas: atraso médio ${serie}`).toEqual([
        bloco.atrasadas[serie],
        bloco.atrasoMedioS[serie],
      ]);
      // L5: cada linha e o total somam o mesmo número (o atraso de cada linha vem do banco, em segundos inteiros).
      expect(todas.linhas.reduce((t, l) => t + ("atrasoS" in l ? (l.atrasoS ?? 0) : 0), 0), `${alvo} linhas x total ${serie}`).toBe(todas.primeira.soma.segundos);
      expect((await abrir({ alvo, serie, situacao: "no_prazo" })).primeira.soma.eventos, `${alvo} no prazo ${serie}`).toBe(bloco.noPrazo[serie]);
      const atrasadas = await abrir({ alvo, serie, situacao: "atrasadas" });
      expect(atrasadas.primeira.soma.eventos, `${alvo} atrasadas ${serie}`).toBe(bloco.atrasadas[serie]);
      expect(media(atrasadas.primeira.soma.segundos!, atrasadas.primeira.soma.eventos!), `${alvo} atraso médio ${serie}`).toBe(bloco.atrasoMedioS[serie]);
      expect(atrasadas.linhas.reduce((t, l) => t + ("atrasoS" in l ? (l.atrasoS ?? 0) : 0), 0)).toBe(atrasadas.primeira.soma.segundos);
    }
  }
  if (p.cozinha) expect((await abrir({ alvo: "rodadas", situacao: "pendentes" })).primeira.soma.eventos).toBe(p.cozinha.pendentes);
  if (p.preparo) {
    const total = await abrir({ alvo: "preparos" });
    expect([total.primeira.soma.eventos, media(total.primeira.soma.segundos!, total.primeira.soma.eventos!)]).toEqual([p.preparo.amostras, p.preparo.mediaS]);
    expect(total.linhas.reduce((t, l) => t + ("segundos" in l ? (l.segundos ?? 0) : 0), 0)).toBe(total.primeira.soma.segundos);
    for (const [campo, grupos] of [
      ["produtoId", p.preparo.porProduto],
      ["estacaoId", p.preparo.porEstacao],
      ["turnoId", p.preparo.porTurno],
    ] as const)
      for (const g of grupos) {
        if (g.chave === null) continue;
        const o = await abrir({ alvo: "preparos", [campo]: g.chave });
        expect([o.primeira.soma.eventos, media(o.primeira.soma.segundos!, o.primeira.soma.eventos!)], `${campo} ${g.nome}`).toEqual([g.amostras, g.mediaS]);
      }
  }
}

describe("prometido x realizado e tempo de preparo: o número abre a lista", () => {
  let loja: Awaited<ReturnType<typeof lojaDoTeste>>;
  let r3: number;
  beforeAll(async () => {
    loja = await lojaDoTeste();
    // R1 mesa: no prazo (pronto 14:12, prometido 14:15); preparo de 10 min.
    await rodada(loja, { tipo: "mesa", enviadaEm: "2026-11-14T14:00:00Z", previstoPara: "2026-11-14T14:15:00Z", itens: [{ produto: burger, toques: [{ situacao: "preparo", em: "2026-11-14T14:02:00Z" }, { situacao: "pronto", em: "2026-11-14T14:12:00Z" }] }] });
    // R2 balcão: atrasada 5 min (a rodada fica pronta com o último item); burger 15 min, fritas 7 min.
    await rodada(loja, {
      enviadaEm: "2026-11-14T14:30:00Z",
      previstoPara: "2026-11-14T14:40:00Z",
      itens: [
        { produto: burger, toques: [{ situacao: "preparo", em: "2026-11-14T14:30:00Z" }, { situacao: "pronto", em: "2026-11-14T14:45:00Z" }] },
        { produto: fritas, toques: [{ situacao: "preparo", em: "2026-11-14T14:31:00Z" }, { situacao: "pronto", em: "2026-11-14T14:38:00Z" }] },
      ],
    });
    // R3: ainda na produção às 13h.
    r3 = await rodada(loja, { enviadaEm: "2026-11-14T15:30:00Z", previstoPara: "2026-11-14T15:45:00Z", itens: [{ produto: burger, toques: [{ situacao: "preparo", em: "2026-11-14T15:40:00Z" }] }] });
    // R4: o primeiro "Pronto" (15:05) foi desfeito; vale o de 15:20: atrasada 20 min; preparo de 29 min (dentro de 3x o cadastro).
    await rodada(loja, {
      enviadaEm: "2026-11-14T14:50:00Z",
      previstoPara: "2026-11-14T15:00:00Z",
      itens: [{ produto: burger, toques: [{ situacao: "preparo", em: "2026-11-14T14:51:00Z" }, { situacao: "pronto", em: "2026-11-14T15:05:00Z", desfeitoEm: "2026-11-14T15:06:00Z" }, { situacao: "pronto", em: "2026-11-14T15:20:00Z" }] }],
    });
    // Um lote de 2 não mede o preparo de um (mas conta na rodada, que fica no prazo).
    await rodada(loja, { enviadaEm: "2026-11-14T13:30:00Z", previstoPara: "2026-11-14T13:50:00Z", itens: [{ produto: fritas, qtd: 2, toques: [{ situacao: "preparo", em: "2026-11-14T13:31:00Z" }, { situacao: "pronto", em: "2026-11-14T13:40:00Z" }] }] });
    // Sábado passado: R5 atrasada 10 min.
    await rodada(loja, { enviadaEm: "2026-11-07T14:00:00Z", previstoPara: "2026-11-07T14:10:00Z", itens: [{ produto: burger, toques: [{ situacao: "preparo", em: "2026-11-07T14:05:00Z" }, { situacao: "pronto", em: "2026-11-07T14:20:00Z" }] }] });
    // Entrega: prazo a mais da casa 10 min; bairro 20 min.
    await salvarConfigDaLojaOnline(db, na(socio, loja.u), { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 10 });
    const nomeDoBairro = nome("Bairro tempos");
    const bairro = (await salvarBairroDaLojaOnline(db, na(socio, loja.u), { nome: nomeDoBairro, taxaCentavos: 500, minutosEntrega: 20 })).bairros.find((b) => b.nome === nomeDoBairro)!.id;
    // P6: cozinha promete 13:15, pronto 13:20 (5 min na cozinha), sai 13:25 e entrega 13:55 (30 min de rua: 10 a mais que o bairro).
    // Prometido ao cliente: 13:15 + 10 + 20 = 13:45; atrasou 10 min.
    const p6 = await rodada(loja, { tipo: "delivery", enviadaEm: "2026-11-14T13:00:00Z", previstoPara: "2026-11-14T13:15:00Z", itens: [{ produto: burger, toques: [{ situacao: "preparo", em: "2026-11-14T13:05:00Z" }, { situacao: "pronto", em: "2026-11-14T13:20:00Z" }] }] });
    await entregar(loja, p6, bairro, "2026-11-14T13:25:00Z", "2026-11-14T13:55:00Z");
    // P7: prometido 12:20 + 30 = 12:50; entregue 12:40 (no prazo). Preparo às 9h03 (fora do turno do almoço).
    const p7 = await rodada(loja, { tipo: "delivery", enviadaEm: "2026-11-14T12:00:00Z", previstoPara: "2026-11-14T12:20:00Z", itens: [{ produto: burger, toques: [{ situacao: "preparo", em: "2026-11-14T12:03:00Z" }, { situacao: "pronto", em: "2026-11-14T12:15:00Z" }] }] });
    await entregar(loja, p7, bairro, "2026-11-14T12:20:00Z", "2026-11-14T12:40:00Z");
  });

  it("os números de hoje: cozinha, entregas e preparo", async () => {
    const p = await paineisDeTempos(db, na(socio, loja.u), {}, agora);
    // Cozinha: R1, R2, R3, R4, o lote, P6 e P7. No prazo: R1, o lote e P7; atrasadas: R2 (5), R4 (20) e P6 (5); R3 pendente.
    expect(p.cozinha).toEqual({
      total: { atual: 7, anterior: 1 },
      noPrazo: { atual: 3, anterior: 0 },
      atrasadas: { atual: 3, anterior: 1 },
      atrasoMedioS: { atual: media(300 + 1200 + 300, 3), anterior: 600 },
      pendentes: 1,
    });
    expect(p.entregas).toEqual({
      total: { atual: 2, anterior: 0 },
      noPrazo: { atual: 1, anterior: 0 },
      atrasadas: { atual: 1, anterior: 0 },
      atrasoMedioS: { atual: 600, anterior: 0 },
      cozinhaMedioS: 300,
      ruaMedioS: 600,
      semPrevisao: 0,
    });
    // Preparo (só itens de 1 unidade): burger 600, 900, 1740, 900, 720; fritas 420.
    expect([p.preparo!.amostras, p.preparo!.mediaS]).toEqual([6, media(600 + 900 + 1740 + 900 + 720 + 420, 6)]);
    expect(p.preparo!.porProduto.map((g) => [g.chave, g.amostras, g.mediaS, g.cadastroS])).toEqual([
      [burger, 5, media(600 + 900 + 1740 + 900 + 720, 5), 600],
      [fritas, 1, 420, 360],
    ]);
    expect(p.preparo!.porEstacao.map((g) => [g.chave, g.amostras])).toEqual([[loja.estacao, 6]]);
    // Turno do início: almoço (10h às 14h) para todos menos o P7 (9h03).
    expect(p.preparo!.porTurno.map((g) => [g.chave, g.amostras])).toEqual([
      [loja.almoco, 5],
      [null, 1],
    ]);
  });

  it("cada número de Tempos é a soma (ou a média) da lista que ele abre", async () => {
    await conferirTempos(na(socio, loja.u), await paineisDeTempos(db, na(socio, loja.u), {}, agora));
    await conferirTempos(na(gerente, loja.u), await paineisDeTempos(db, na(gerente, loja.u), { periodo: "7dias" }, agora));
  });

  it("a lista da entrega mostra a parte da cozinha e a da rua; a da rodada, o atraso", async () => {
    const p = await paineisDeTempos(db, na(socio, loja.u), {}, agora);
    const o = await origemDoNumero(db, na(socio, loja.u), { alvo: "entregas", situacao: "atrasadas", instante: p.agora }, agora);
    expect(o.linhas).toEqual([
      expect.objectContaining({ tipo: "entrega", prometidoPara: "2026-11-14T13:45:00.000Z", entregueEm: "2026-11-14T13:55:00.000Z", atrasoS: 600, cozinhaS: 300, ruaS: 600 }),
    ]);
    const pend = await origemDoNumero(db, na(socio, loja.u), { alvo: "rodadas", situacao: "pendentes", instante: p.agora }, agora);
    expect(pend.linhas).toEqual([expect.objectContaining({ tipo: "rodada", pedidoId: r3, prontaEm: null, atrasoS: null })]);
    expect(JSON.stringify([o, pend])).not.toContain("Cliente Fictício");
  });

  it("no instante do painel: pronto e rodada nova depois dele não mudam a lista", async () => {
    const p = await paineisDeTempos(db, na(socio, loja.u), {}, agora);
    await semGatilhos(async (trx) => {
      const ti = (await sql<{ id: number }>`SELECT ti.id::int AS id FROM producao_ticket_item ti JOIN producao_ticket t ON t.id = ti.ticket_id JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${r3}`.execute(trx)).rows[0]!.id;
      await sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, por, estacao_id, em) VALUES (${ti}, 'pronto', ${coz}, ${loja.estacao}, '2026-11-14T16:02:00Z')`.execute(trx);
    });
    await rodada(loja, { enviadaEm: "2026-11-14T16:01:00Z", previstoPara: "2026-11-14T16:10:00Z", itens: [{ produto: fritas }] });
    const depois = new Date("2026-11-14T16:05:00Z");
    await conferirTempos(na(socio, loja.u), p, depois);
    const p2 = await paineisDeTempos(db, na(socio, loja.u), {}, { agora: depois });
    // R3 ficou pronta (preparo de 22 min); a rodada nova ainda está na produção.
    expect([p2.cozinha!.total.atual, p2.cozinha!.pendentes, p2.preparo!.amostras]).toEqual([8, 1, 7]);
    await conferirTempos(na(socio, loja.u), p2);
  });

  it("filtro de canal: a mesa só tem a R1; com um canal do salão, não há entregas", async () => {
    const p = await paineisDeTempos(db, na(socio, loja.u), { canal: "mesa" }, agora);
    expect(p.cozinha!.total.atual).toBe(1);
    expect(p.entregas).toBeNull();
    await conferirTempos(na(socio, loja.u), p);
    const d = await paineisDeTempos(db, na(socio, loja.u), { canal: "delivery" }, agora);
    expect([d.cozinha!.total.atual, d.entregas!.total.atual]).toEqual([2, 2]);
    expect((await erroDe(origemDoNumero(db, na(socio, loja.u), { canal: "mesa", alvo: "entregas" }, agora))).codigo).toBe("dados_invalidos");
  });

  it("pedido inválido: atendente ou categoria nos tempos; situação e recorte fora do alvo", async () => {
    expect((await erroDe(paineisDeTempos(db, na(socio, loja.u), { atendenteId: 1 }, agora))).codigo).toBe("dados_invalidos");
    expect((await erroDe(origemDoNumero(db, na(socio, loja.u), { alvo: "rodadas", categoriaId: 1 }, agora))).message).toBe("Os tempos têm só o filtro de período e de canal.");
    expect((await erroDe(origemDoNumero(db, na(socio, loja.u), { alvo: "entregas", situacao: "pendentes" }, agora))).codigo).toBe("dados_invalidos");
    expect((await erroDe(origemDoNumero(db, na(socio, loja.u), { alvo: "rodadas", estacaoId: loja.estacao }, agora))).codigo).toBe("dados_invalidos");
    expect((await erroDe(origemDoNumero(db, na(socio, loja.u), { alvo: "vendas", situacao: "atrasadas" }, agora))).codigo).toBe("dados_invalidos");
  });

  it("quem vê: supervisor só o salão (sem entregas); financeiro e caixa, não", async () => {
    const s = await paineisDeTempos(db, na(supervisor, loja.u), {}, agora);
    expect(s.cozinha!.total.atual).toBe(5); // sem P6 e P7 (delivery)
    expect(s.entregas).toBeNull();
    await conferirTempos(na(supervisor, loja.u), s);
    expect((await erroDe(origemDoNumero(db, na(supervisor, loja.u), { alvo: "entregas" }, agora))).codigo).toBe("dados_invalidos");
    const f = await paineisDeTempos(db, na(financeiro, loja.u), {}, agora);
    expect([f.cozinha, f.entregas, f.preparo]).toEqual([null, null, null]);
    expect((await erroDe(origemDoNumero(db, na(financeiro, loja.u), { alvo: "rodadas" }, agora))).codigo).toBe("sem_permissao");
    expect((await erroDe(paineisDeTempos(db, na(caixa, loja.u), {}, agora))).codigo).toBe("sem_permissao");
  });
});

describe("o que as sabotagens da revisão do PR 742 mostraram", () => {
  // Sábado, 21/11/2026, 15h em São Paulo (18h UTC).
  const T2 = new Date("2026-11-21T18:00:00Z");
  let loja: Awaited<ReturnType<typeof lojaDoTeste>>;
  let bairro: number;
  let nomeDoBairro: string;
  const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30 };
  beforeAll(async () => {
    loja = await lojaDoTeste();
    await salvarConfigDaLojaOnline(db, na(socio, loja.u), { ...REGRAS, prazoExtraMin: 10 });
    nomeDoBairro = nome("Bairro revisão");
    bairro = (await salvarBairroDaLojaOnline(db, na(socio, loja.u), { nome: nomeDoBairro, taxaCentavos: 500, minutosEntrega: 20 })).bairros.find((b) => b.nome === nomeDoBairro)!.id;
  });
  const prometidoDa = async (pedido: number, quando = T2) => {
    const p = await paineisDeTempos(db, na(socio, loja.u), {}, { agora: quando });
    const o = await origemInteira(na(socio, loja.u), { periodo: "hoje", alvo: "entregas", instante: p.agora }, quando);
    return { p, linha: o.linhas.find((l) => "pedidoId" in l && l.pedidoId === pedido) as Extract<ListaDeOrigem["linhas"][number], { tipo: "entrega" }> | undefined };
  };

  it("B2: o prometido da entrega é o da página de acompanhamento (arredondado uma vez só); a entrega às 13:49 atrasou", async () => {
    // Envio às 13:02 (16:02 UTC), a cozinha estima 11 min (o prometido da cozinha, arredondado, é 13:17); +10 da casa e +20 do bairro.
    const pedido = await rodada(loja, {
      tipo: "delivery",
      enviadaEm: "2026-11-21T16:02:00Z",
      previstoPara: "2026-11-21T16:17:00Z",
      prontoS: 660,
      itens: [{ produto: burger, toques: [{ situacao: "preparo", em: "2026-11-21T16:03:00Z" }, { situacao: "pronto", em: "2026-11-21T16:13:00Z" }] }],
    });
    // O "Entregue" com microssegundos (L5): o atraso é 240,0004 s, que vira 241 na linha e no total (o JavaScript, em
    // milissegundos, veria 240).
    await entregar(loja, pedido, bairro, "2026-11-21T16:20:00Z", "2026-11-21T16:49:00.000400Z");
    const cliente = previsaoParaOCliente(Date.parse("2026-11-21T16:02:00Z"), 660 + 30 * 60);
    expect(cliente.previstoPara).toBe("2026-11-21T16:45:00.000Z");
    const { p, linha } = await prometidoDa(pedido);
    expect(linha).toMatchObject({ prometidoPara: cliente.previstoPara, entregueEm: "2026-11-21T16:49:00.000Z", atrasoS: 241, cozinhaS: 0 });
    expect(p.entregas!.atrasadas.atual).toBe(1);
    await conferirTempos(na(socio, loja.u), p);
  });

  it('H18: vale o prazo da casa e o tempo do bairro do "Pagar", não os de hoje', async () => {
    const pedido = await rodada(loja, {
      tipo: "delivery",
      enviadaEm: "2026-11-21T15:00:00Z",
      previstoPara: "2026-11-21T15:10:00Z",
      itens: [{ produto: burger, toques: [{ situacao: "preparo", em: "2026-11-21T15:01:00Z" }, { situacao: "pronto", em: "2026-11-21T15:09:00Z" }] }],
    });
    await entregar(loja, pedido, bairro, "2026-11-21T15:12:00Z", "2026-11-21T15:35:00Z");
    // Depois do "Pagar", a casa passa a pedir 40 min a mais e o bairro a levar 50 min (L1 da 2ª revisão do PR 742): o
    // prometido deste pedido continua com os 10 e os 20 de antes (15:40).
    await salvarConfigDaLojaOnline(db, na(socio, loja.u), { ...REGRAS, prazoExtraMin: 40 });
    await salvarBairroDaLojaOnline(db, na(socio, loja.u), { id: bairro, nome: nomeDoBairro, taxaCentavos: 500, minutosEntrega: 50 });
    try {
      const { linha } = await prometidoDa(pedido);
      expect(linha).toMatchObject({ prometidoPara: "2026-11-21T15:40:00.000Z", atrasoS: 0 });
    } finally {
      await salvarConfigDaLojaOnline(db, na(socio, loja.u), { ...REGRAS, prazoExtraMin: 10 });
      await salvarBairroDaLojaOnline(db, na(socio, loja.u), { id: bairro, nome: nomeDoBairro, taxaCentavos: 500, minutosEntrega: 20 });
    }
  });

  it("entrega sem a estimativa do envio gravada: fora da conta, e o painel diz quantas (L2 da 2ª revisão do PR 742)", async () => {
    const antes = (await paineisDeTempos(db, na(socio, loja.u), {}, { agora: T2 })).entregas!;
    const pedido = await rodada(loja, { tipo: "delivery", enviadaEm: "2026-11-21T14:00:00Z", previstoPara: "2026-11-21T14:15:00Z", semEstimativa: true, itens: [{ produto: burger }] });
    await entregar(loja, pedido, bairro, "2026-11-21T14:20:00Z", "2026-11-21T14:50:00Z");
    const p = await paineisDeTempos(db, na(socio, loja.u), {}, { agora: T2 });
    expect([p.entregas!.total.atual - antes.total.atual, p.entregas!.semPrevisao - antes.semPrevisao]).toEqual([0, 1]);
    const { linha } = await prometidoDa(pedido);
    expect(linha).toBeUndefined();
    await conferirTempos(na(socio, loja.u), p);
  });

  it('"Pronto" desfeito DEPOIS do instante: no instante ele ainda vale', async () => {
    const pedido = await rodada(loja, {
      enviadaEm: "2026-11-21T17:00:00Z",
      previstoPara: "2026-11-21T17:15:00Z",
      itens: [{ produto: fritas, toques: [{ situacao: "preparo", em: "2026-11-21T17:01:00Z" }, { situacao: "pronto", em: "2026-11-21T17:10:00Z", desfeitoEm: "2026-11-21T17:40:00Z" }] }],
    });
    const linhaEm = async (quando: Date) => {
      const p = await paineisDeTempos(db, na(socio, loja.u), {}, { agora: quando });
      const o = await origemInteira(na(socio, loja.u), { periodo: "hoje", alvo: "rodadas", instante: p.agora }, quando);
      return o.linhas.find((l) => "pedidoId" in l && l.pedidoId === pedido);
    };
    expect(await linhaEm(new Date("2026-11-21T17:30:00Z"))).toMatchObject({ prontaEm: "2026-11-21T17:10:00.000Z", atrasoS: 0 });
    expect(await linhaEm(new Date("2026-11-21T17:45:00Z"))).toMatchObject({ prontaEm: null, atrasoS: null });
  });

  it("H21: pedido cancelado não entra na cozinha; item cancelado por inteiro não segura a rodada", async () => {
    const cancelado = await rodada(loja, { enviadaEm: "2026-11-21T17:05:00Z", previstoPara: "2026-11-21T17:20:00Z", itens: [{ produto: burger }] });
    const comItemCancelado = await rodada(loja, {
      enviadaEm: "2026-11-21T17:06:00Z",
      previstoPara: "2026-11-21T17:20:00Z",
      itens: [{ produto: burger, toques: [{ situacao: "preparo", em: "2026-11-21T17:07:00Z" }, { situacao: "pronto", em: "2026-11-21T17:18:00Z" }] }, { produto: fritas, qtd: 2 }],
    });
    await semGatilhos(async (trx) => {
      await sql`INSERT INTO pedido_fim (pedido_id, situacao, por, em) VALUES (${cancelado}, 'cancelado', ${socio.usuarioId}, '2026-11-21T17:10:00Z')`.execute(trx);
      const fritasDoPedido = (
        await sql<{ id: number }>`SELECT it.id FROM pedido_item it JOIN pedido_rodada r ON r.id = it.rodada_id WHERE r.pedido_id = ${comItemCancelado} AND it.produto_id = ${fritas}`.execute(trx)
      ).rows[0]!.id;
      await sql`INSERT INTO pedido_item_cancelamento (pedido_item_id, quantidade, material_serve, motivo, motivo_tipo, chave, por, em)
        VALUES (${fritasDoPedido}, 2, false, 'Teste', 'outro', ${`tempos-cancel-${sufixo}`}, ${socio.usuarioId}, '2026-11-21T17:12:00Z')`.execute(trx);
    });
    const p = await paineisDeTempos(db, na(socio, loja.u), {}, { agora: T2 });
    const o = await origemInteira(na(socio, loja.u), { periodo: "hoje", alvo: "rodadas", instante: p.agora }, T2);
    const ids = o.linhas.map((l) => ("pedidoId" in l ? l.pedidoId : 0));
    expect(ids).not.toContain(cancelado);
    expect(o.linhas.find((l) => "pedidoId" in l && l.pedidoId === comItemCancelado)).toMatchObject({ prontaEm: "2026-11-21T17:18:00.000Z", atrasoS: 0 });
    await conferirTempos(na(socio, loja.u), p);
  });
});
