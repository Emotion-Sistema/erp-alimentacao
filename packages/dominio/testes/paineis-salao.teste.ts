/**
 * Painéis, PR 7 (E33, decisão 0081 seção 9): salão, contra PostgreSQL real. Cada ocupação é um pedido de mesa, do "abrir"
 * até fechar (Pago e Entregue): as ocupações, o tempo médio, o giro por horário e as mesas mais usadas. Cada número é a soma
 * (ou a média) da lista que ele abre, no mesmo instante. As ocupações contam pela abertura (com as ainda abertas; sem as
 * canceladas); o tempo médio, só as fechadas; o período anterior vai até a mesma hora (B1 da revisão do PR 767). Quem vê: os pedidos (o financeiro não). Os pedidos e os fins são gravados direto (com os gatilhos desligados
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
let u2: number;
const sufixo = randomUUID().slice(0, 6);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  socio = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  supervisor = await atorDoCargo(db, "supervisor");
  financeiro = await atorDoCargo(db, "financeiro");
  caixa = await atorDoCargo(db, "caixa");
  const loja = async (nome: string) => (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome} FROM unidade WHERE id = ${socio.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
  u = await loja(`Loja salão ${sufixo}`);
  u2 = await loja(`Loja salão 2 ${sufixo}`);
  // A mesa m9 (o Mesão) com o número 12 nesta loja: o nome vem do número escolhido.
  await sql`INSERT INTO mesa_numero (unidade_id, codigo, numero, atualizado_por) VALUES (${u}, 'm9', 12, ${socio.usuarioId})`.execute(db);
});
afterAll(async () => {
  await db.destroy();
});

const na = (a: Ator, unidadeId = u): Ator => ({ ...a, unidadeId });
/** Uma mesa ocupada (pedido de mesa) aberta e, se houver, fechada ou cancelada nas horas dadas. */
const ocupar = (mesa: string, aberta: string, fim?: { em: string; situacao?: "fechado" | "cancelado" }, unidadeId = u) =>
  db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, mesa, canal, aberto_por, aberto_em) VALUES (${unidadeId}, 'mesa', ${mesa}, 'loja', ${socio.usuarioId}, ${aberta}::timestamptz) RETURNING id`.execute(trx)).rows[0]!.id;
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
    // As ocupações: a lista inteira (com as abertas); o tempo médio: a lista só das fechadas.
    const o = await origemInteira(a, { ...f, alvo: "ocupacoes", serie }, leituraEm);
    const fechadas = await origemInteira(a, { ...f, alvo: "ocupacoes", serie, fechadas: true }, leituraEm);
    expect([o.primeira.soma.eventos, media(fechadas.primeira.soma.segundos!, fechadas.primeira.soma.eventos!)], `total ${serie}`).toEqual([p.ocupacoes![serie], p.mediaS![serie]]);
    expect(fechadas.linhas.every((l) => l.tipo === "ocupacao" && l.fechadaEm !== null)).toBe(true);
    expect(o.linhas.reduce((t, l) => t + (l.tipo === "ocupacao" ? (l.segundos ?? 0) : 0), 0)).toBe(o.primeira.soma.segundos);
    expect(fechadas.primeira.soma.segundos).toBe(o.primeira.soma.segundos);
    expect([o.primeira.soma.fechadas, fechadas.primeira.soma.fechadas]).toEqual([fechadas.primeira.soma.eventos, fechadas.primeira.soma.eventos]);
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
    // 5 ocupações (as 3 fechadas e as 2 ainda abertas às 15h; a cancelada não); o tempo médio só das 3 fechadas.
    expect([p.mesas, p.ocupacoes, p.mediaS, p.emAndamento]).toEqual([11, { atual: 5, anterior: 1 }, { atual: media(3600 + 1800 + 5400, 3), anterior: 2700 }, 2]);
    expect(p.fechadas).toEqual({ atual: 3, anterior: 1 });
    // As horas de abertura, no fuso da loja: 11h, 12h, 13h e 14h (as duas abertas); o giro é ocupações ÷ 11 mesas ÷ 1 dia.
    expect(p.porHora).toEqual([
      { hora: 11, ocupacoes: 1, giro: "0,09" },
      { hora: 12, ocupacoes: 1, giro: "0,09" },
      { hora: 13, ocupacoes: 1, giro: "0,09" },
      { hora: 14, ocupacoes: 2, giro: "0,18" },
    ]);
    expect(p.porMesa).toEqual([
      { mesa: "m1", nome: "Mesa 1", ocupacoes: 2, fechadas: 2, segundos: 5400, mediaS: 2700 },
      { mesa: "m9", nome: "Mesa 12 (Mesão)", ocupacoes: 1, fechadas: 1, segundos: 5400, mediaS: 5400 },
      { mesa: "m3", nome: "Mesa 3", ocupacoes: 1, fechadas: 0, segundos: 0, mediaS: null },
      { mesa: "m4", nome: "Mesa 4", ocupacoes: 1, fechadas: 0, segundos: 0, mediaS: null },
    ]);
    await conferirSalao(na(socio), p);
  });

  it("no instante do painel: a mesa fechada depois dele ainda estava aberta", async () => {
    const p = await paineisDoSalao(db, na(socio), {}, agora);
    await conferirSalao(na(socio), p, new Date("2026-11-21T18:30:00Z"));
    const o = await origemInteira(na(socio), { periodo: "hoje", alvo: "ocupacoes", instante: p.agora }, new Date("2026-11-21T18:30:00Z"));
    expect(o.linhas.find((l) => l.tipo === "ocupacao" && l.pedidoId === depoisDoInstante)).toMatchObject({ fechadaEm: null, segundos: null });
    const depois = await paineisDoSalao(db, na(socio), {}, { agora: new Date("2026-11-21T18:30:00Z") });
    expect([depois.ocupacoes!.atual, depois.emAndamento, depois.mediaS!.atual]).toEqual([5, 1, media(3600 + 1800 + 5400 + 3000, 4)]);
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
    expect(s.ocupacoes!.atual).toBe(5);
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

describe("B1 da revisão do PR 767: a comparação com o período anterior é justa (até a mesma hora)", () => {
  /** O mesmo sábado, em outra loja: cada mesa nas mesmas horas, deslocadas pelos dias dados. */
  const sabado = async (unidadeId: number, dia: string) => {
    const h = (hora: string) => `${dia}T${hora}:00Z`;
    // Fechada antes das 15h (18h UTC).
    await ocupar("m1", h("14:00"), { em: h("15:00") }, unidadeId);
    // Aberta às 14h e fechada só às 16h: às 15h ainda estava aberta (conta nas ocupações, fora do tempo médio).
    await ocupar("m2", h("17:00"), { em: h("19:00") }, unidadeId);
    // Cancelada antes das 15h: não conta. Cancelada só às 16h: às 15h ainda estava aberta, conta.
    await ocupar("m3", h("14:30"), { em: h("14:40"), situacao: "cancelado" }, unidadeId);
    await ocupar("m4", h("17:10"), { em: h("19:00"), situacao: "cancelado" }, unidadeId);
    // Aberta depois das 15h: fora.
    await ocupar("m5", h("18:30"), { em: h("19:30") }, unidadeId);
  };
  let u3: number;
  beforeAll(async () => {
    u3 = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${`Loja salão 3 ${sufixo}`} FROM unidade WHERE id = ${socio.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    await sabado(u3, "2026-11-21");
    await sabado(u3, "2026-11-14");
  });

  it("dois sábados iguais, painel às 15h: hoje e o sábado passado têm os mesmos números", async () => {
    const p = await paineisDoSalao(db, na(socio, u3), {}, agora);
    expect([p.ocupacoes, p.mediaS, p.emAndamento]).toEqual([{ atual: 3, anterior: 3 }, { atual: 3600, anterior: 3600 }, 2]);
    await conferirSalao(na(socio, u3), p);
  });

  it("7 dias: o anterior também vai até a mesma hora (o sábado de 14/11 às 15h)", async () => {
    const p = await paineisDoSalao(db, na(socio, u3), { periodo: "7dias" }, agora);
    expect([p.ocupacoes, p.mediaS]).toEqual([{ atual: 3, anterior: 3 }, { atual: 3600, anterior: 3600 }]);
    await conferirSalao(na(socio, u3), p);
  });
});

describe("L4 da revisão do PR 767: duas lojas", () => {
  it("cada loja vê só as suas mesas, com os seus números de mesa", async () => {
    // A loja 2: o Mesão com o número 15 e uma ocupação dele, hoje às 11h, de 40 min.
    await sql`INSERT INTO mesa_numero (unidade_id, codigo, numero, atualizado_por) VALUES (${u2}, 'm9', 15, ${socio.usuarioId})`.execute(db);
    await ocupar("m9", "2026-11-21T14:00:00Z", { em: "2026-11-21T14:40:00Z" }, u2);
    const p2 = await paineisDoSalao(db, na(socio, u2), {}, agora);
    expect([p2.ocupacoes!.atual, p2.mediaS!.atual, p2.porMesa]).toEqual([1, 2400, [{ mesa: "m9", nome: "Mesa 15 (Mesão)", ocupacoes: 1, fechadas: 1, segundos: 2400, mediaS: 2400 }]]);
    await conferirSalao(na(socio, u2), p2);
    // A loja 1 continua com os seus números (a ocupação da loja 2 não entra).
    const p1 = await paineisDoSalao(db, na(socio), {}, agora);
    expect([p1.ocupacoes!.atual, p1.porMesa!.find((m) => m.mesa === "m9")]).toEqual([5, expect.objectContaining({ nome: "Mesa 12 (Mesão)", ocupacoes: 1, segundos: 5400 })]);
    await conferirSalao(na(socio), p1);
  });
});
