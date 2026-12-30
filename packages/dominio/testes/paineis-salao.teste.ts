/**
 * Painéis, PR 7 (E33, decisão 0081 seção 9): salão, contra PostgreSQL real. Cada ocupação é um pedido de mesa, do "abrir"
 * ao "fechado" do caixa: o tempo médio, o giro por horário e as mesas mais usadas. Cada número é a soma (ou a média) da
 * lista que ele abre, no mesmo instante; a mesa fechada depois do instante ainda estava ocupada; o pedido de mesa cancelado
 * não conta. Quem vê: os pedidos (o financeiro não). Os pedidos e os fins são gravados direto (com os gatilhos desligados
 * só na carga do teste), nas horas escolhidas, numa loja só deste arquivo. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { origemDoNumero, paineisDoSalao, type Ator, type ListaDeOrigem, type PaineisDoSalao, type PedidoDaOrigem } from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let socio: Ator;
let gerente: Ator;
let supervisor: Ator;
let financeiro: Ator;
let caixa: Ator;
let u: number;
const sufixo = randomUUID().slice(0, 6);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  socio = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  supervisor = await atorDoCargo(db, "supervisor");
  financeiro = await atorDoCargo(db, "financeiro");
  caixa = await atorDoCargo(db, "caixa");
  u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${`Loja salão ${sufixo}`} FROM unidade WHERE id = ${socio.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
  // A mesa m9 (o Mesão) com o número 12 nesta loja: o nome vem do número escolhido.
  await sql`INSERT INTO mesa_numero (unidade_id, codigo, numero, atualizado_por) VALUES (${u}, 'm9', 12, ${socio.usuarioId})`.execute(db);
});
afterAll(async () => {
  await db.destroy();
});

const na = (a: Ator): Ator => ({ ...a, unidadeId: u });
/** Uma mesa ocupada (pedido de mesa) aberta e, se houver, fechada ou cancelada nas horas dadas. */
const ocupar = (mesa: string, aberta: string, fim?: { em: string; situacao?: "fechado" | "cancelado" }) =>
  db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, mesa, canal, aberto_por, aberto_em) VALUES (${u}, 'mesa', ${mesa}, 'loja', ${socio.usuarioId}, ${aberta}::timestamptz) RETURNING id`.execute(trx)).rows[0]!.id;
    if (fim) await sql`INSERT INTO pedido_fim (pedido_id, situacao, por, em) VALUES (${p}, ${fim.situacao ?? "fechado"}, ${socio.usuarioId}, ${fim.em}::timestamptz)`.execute(trx);
    return p;
  });

// Sábado, 21/11/2026, 15h em São Paulo (18h UTC). Sábado passado: 14/11.
const T = new Date("2026-11-21T18:00:00Z");
const agora = { agora: T };

async function origemInteira(a: Ator, pedido: PedidoDaOrigem, quando: Date) {
  const primeira = await origemDoNumero(db, a, pedido, { agora: quando });
  const linhas: ListaDeOrigem["linhas"] = [...primeira.linhas];
  for (let k = 2; k <= primeira.paginas; k++) linhas.push(...(await origemDoNumero(db, a, { ...pedido, pagina: k }, { agora: quando })).linhas);
  return { primeira, linhas };
}
const media = (soma: number, n: number) => (n > 0 ? Math.round(soma / n) : 0);

/** Cada número do salão é a soma (ou a média) da lista que ele abre, no instante do painel (a leitura pode ser depois). */
async function conferirSalao(a: Ator, p: PaineisDoSalao, leituraEm: Date = new Date(p.agora)) {
  const f = { ...p.filtro, instante: p.agora };
  for (const serie of ["atual", "anterior"] as const) {
    const o = await origemInteira(a, { ...f, alvo: "ocupacoes", serie }, leituraEm);
    expect([o.primeira.soma.eventos, media(o.primeira.soma.segundos!, o.primeira.soma.eventos!)], `total ${serie}`).toEqual([p.ocupacoes![serie], p.mediaS![serie]]);
    expect(o.linhas.reduce((t, l) => t + (l.tipo === "ocupacao" ? l.segundos : 0), 0)).toBe(o.primeira.soma.segundos);
  }
  for (const h of p.porHora!) expect((await origemInteira(a, { ...f, alvo: "ocupacoes", hora: h.hora }, leituraEm)).primeira.soma.eventos, `hora ${h.hora}`).toBe(h.ocupacoes);
  for (const m of p.porMesa!) {
    const o = await origemInteira(a, { ...f, alvo: "ocupacoes", mesa: m.mesa }, leituraEm);
    expect([o.primeira.soma.eventos, o.primeira.soma.segundos], m.nome).toEqual([m.ocupacoes, m.segundos]);
  }
}

describe("tempo médio por mesa, giro por horário e mesas mais usadas: o número abre a lista", () => {
  let depoisDoInstante: number;
  beforeAll(async () => {
    // Hoje: m1 das 11h às 12h (3600 s) e das 13h às 13h30 (1800 s); o Mesão das 12h10 às 13h40 (5400 s).
    await ocupar("m1", "2026-11-21T14:00:00Z", { em: "2026-11-21T15:00:00Z" });
    await ocupar("m1", "2026-11-21T16:00:00Z", { em: "2026-11-21T16:30:00Z" });
    await ocupar("m9", "2026-11-21T15:10:00Z", { em: "2026-11-21T16:40:00Z" });
    // Cancelada: não conta. Ainda aberta às 15h: fora do tempo médio, "em andamento".
    await ocupar("m2", "2026-11-21T14:30:00Z", { em: "2026-11-21T14:40:00Z", situacao: "cancelado" });
    await ocupar("m3", "2026-11-21T17:00:00Z");
    // Fechada às 15h20 (depois do instante): no instante ainda estava ocupada.
    depoisDoInstante = await ocupar("m4", "2026-11-21T17:30:00Z", { em: "2026-11-21T18:20:00Z" });
    // L1 do fuso: aberta às 22h30 de sexta (01:30 UTC de sábado) é de sexta, fora do Hoje.
    await ocupar("m5", "2026-11-21T01:30:00Z", { em: "2026-11-21T02:00:00Z" });
    // Sábado passado: m1 das 11h às 11h45 (2700 s).
    await ocupar("m1", "2026-11-14T14:00:00Z", { em: "2026-11-14T14:45:00Z" });
  });

  it("os números de hoje", async () => {
    const p = await paineisDoSalao(db, na(socio), {}, agora);
    expect([p.mesas, p.ocupacoes, p.mediaS, p.emAndamento]).toEqual([11, { atual: 3, anterior: 1 }, { atual: media(3600 + 1800 + 5400, 3), anterior: 2700 }, 2]);
    // As horas de abertura, no fuso da loja: 11h, 12h e 13h; o giro é ocupações ÷ 11 mesas ÷ 1 dia.
    expect(p.porHora).toEqual([
      { hora: 11, ocupacoes: 1, giro: "0,09" },
      { hora: 12, ocupacoes: 1, giro: "0,09" },
      { hora: 13, ocupacoes: 1, giro: "0,09" },
    ]);
    expect(p.porMesa).toEqual([
      { mesa: "m1", nome: "Mesa 1", ocupacoes: 2, segundos: 5400, mediaS: 2700 },
      { mesa: "m9", nome: "Mesa 12 (Mesão)", ocupacoes: 1, segundos: 5400, mediaS: 5400 },
    ]);
    await conferirSalao(na(socio), p);
  });

  it("no instante do painel: a mesa fechada depois dele ainda estava ocupada", async () => {
    const p = await paineisDoSalao(db, na(socio), {}, agora);
    await conferirSalao(na(socio), p, new Date("2026-11-21T18:30:00Z"));
    const o = await origemInteira(na(socio), { periodo: "hoje", alvo: "ocupacoes", instante: p.agora }, new Date("2026-11-21T18:30:00Z"));
    expect(o.linhas.some((l) => l.tipo === "ocupacao" && l.pedidoId === depoisDoInstante)).toBe(false);
    const depois = await paineisDoSalao(db, na(socio), {}, { agora: new Date("2026-11-21T18:30:00Z") });
    expect([depois.ocupacoes!.atual, depois.emAndamento]).toEqual([4, 1]);
    await conferirSalao(na(socio), depois);
  });

  it("7 dias: o dia é o da loja (a mesa das 22h30 de sexta conta na sexta, às 22h); o giro divide pelos 7 dias", async () => {
    const p = await paineisDoSalao(db, na(socio), { periodo: "7dias" }, agora);
    expect(p.porHora!.find((h) => h.hora === 22)).toEqual({ hora: 22, ocupacoes: 1, giro: "0,01" });
    expect(p.porHora!.some((h) => h.hora === 1)).toBe(false);
    await conferirSalao(na(socio), p);
  });

  it("quem vê: o gerente e o supervisor (o salão); o financeiro sem os pedidos não tem números; o caixa não", async () => {
    await conferirSalao(na(gerente), await paineisDoSalao(db, na(gerente), {}, agora));
    const s = await paineisDoSalao(db, na(supervisor), {}, agora);
    expect(s.ocupacoes!.atual).toBe(3);
    const f = await paineisDoSalao(db, na(financeiro), {}, agora);
    expect([f.ocupacoes, f.mediaS, f.porHora, f.porMesa]).toEqual([null, null, null, null]);
    expect((await erroDe(origemDoNumero(db, na(financeiro), { alvo: "ocupacoes" }, agora))).codigo).toBe("sem_permissao");
    expect((await erroDe(paineisDoSalao(db, na(caixa), {}, agora))).codigo).toBe("sem_permissao");
  });

  it("pedido inválido: canal no salão; mesa fora do salão; mesa com código inválido", async () => {
    expect((await erroDe(paineisDoSalao(db, na(socio), { canal: "mesa" }, agora))).codigo).toBe("dados_invalidos");
    expect((await erroDe(origemDoNumero(db, na(socio), { alvo: "ocupacoes", canal: "mesa" }, agora))).message).toBe("O salão tem só o filtro de período.");
    expect((await erroDe(origemDoNumero(db, na(socio), { alvo: "vendas", mesa: "m1" }, agora))).message).toBe("Mesa só no salão.");
    expect((await erroDe(origemDoNumero(db, na(socio), { alvo: "ocupacoes", mesa: "M1;" }, agora))).codigo).toBe("dados_invalidos");
  });
});
