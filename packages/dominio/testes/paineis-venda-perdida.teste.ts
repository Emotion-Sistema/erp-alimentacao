/**
 * Painéis, PR 4 (E33, decisão 0081 seção 7): venda perdida, contra PostgreSQL real.
 * - A ronda do worker (`registrarSemVenda`, de verdade): abre o período quando o produto fica esgotado ou "acabou" (no
 *   horário de venda), fecha quando volta, fecha na última ronda antes de um buraco do worker, e duas rondas juntas não abrem
 *   o mesmo período duas vezes. O banco recusa começo fora da hora da ronda, dois períodos abertos e qualquer mudança.
 * - O painel: tempo sem venda, vezes, produtos e a estimativa (H4: a média das 4 semanas antes, no mesmo dia da semana e na
 *   mesma hora, vezes o tempo sem venda, pelo preço do cardápio); "sem base" fica fora da estimativa. Cada número é a soma
 *   da lista que ele abre, no mesmo instante. Quem vê: R$ só com o dinheiro; o supervisor só a loja.
 * Os períodos do painel são gravados com rondas nas horas escolhidas (o banco confere as mesmas regras); as vendas da base,
 * sem os gatilhos, nas horas escolhidas. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  marcarAcabou,
  marcarVoltou,
  origemDoNumero,
  paineisDeVendaPerdida,
  registrarEntrada,
  registrarSemVenda,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  type Ator,
  type ListaDeOrigem,
  type PaineisDeVendaPerdida,
  type PedidoDaOrigem,
} from "../src/index";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let socio: Ator;
let gerente: Ator;
let supervisor: Ator;
let financeiro: Ator;
let caixa: Ator;
let cozinheira: Ator;
let cat: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  socio = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  supervisor = await atorDoCargo(db, "supervisor");
  financeiro = await atorDoCargo(db, "financeiro");
  caixa = await atorDoCargo(db, "caixa");
  cozinheira = await atorDoCargo(db, "cozinheira");
  cat = (await salvarCategoria(db, socio, { nome: nome("Venda perdida") })).id;
});
afterAll(async () => {
  await db.destroy();
});

const na = (a: Ator, u: number): Ator => ({ ...a, unidadeId: u });
const semGatilhos = <T>(fn: (trx: Banco) => Promise<T>) =>
  db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    return fn(trx);
  });

type Periodo = { id: string; produto_id: number; canal: string; motivo: string; inicio: Date; fim: Date | null; fim_motivo: string | null };
const periodosDo = async (produtoId: number, unidadeId: number) =>
  (
    await sql<Periodo>`
      SELECT s.id::text, s.produto_id, s.canal, s.motivo, s.inicio, f.em AS fim, f.motivo AS fim_motivo
      FROM produto_sem_venda s LEFT JOIN produto_sem_venda_fim f ON f.sem_venda_id = s.id
      WHERE s.produto_id = ${produtoId} AND s.unidade_id = ${unidadeId} ORDER BY s.id`.execute(db)
  ).rows;

describe("a ronda do worker (registrarSemVenda, de verdade)", () => {
  let produto: number;
  let ingrediente: number;
  let u: number;
  beforeAll(async () => {
    u = socio.unidadeId!;
    ingrediente = (await salvarIngrediente(db, socio, { nome: nome("Queijo"), unidadeBase: "g", area: "cozinha" })).id;
    produto = (await salvarProduto(db, socio, { nome: nome("Pão de queijo"), categoriaId: cat, precoCentavos: 800 })).id;
    await salvarFicha(db, socio, { tipo: "produto", produtoId: produto, receita: { rende: "1", itens: [{ ingredienteId: ingrediente, quantidade: "50" }] } });
  });

  it("esgotado abre nos dois canais; com estoque fecha (voltou); \"acabou\" abre com o outro motivo; repetir não duplica", async () => {
    // Sem estoque: esgotado na loja e no delivery.
    await registrarSemVenda(db, { unidadeIds: [u] });
    let p = await periodosDo(produto, u);
    expect(p.map((x) => [x.canal, x.motivo, x.fim])).toEqual([
      ["loja", "esgotado", null],
      ["delivery", "esgotado", null],
    ]);
    // Outra ronda logo depois: nada de novo.
    await registrarSemVenda(db, { unidadeIds: [u] });
    expect(await periodosDo(produto, u)).toHaveLength(2);
    // Chegou o queijo: as duas voltam, na hora da ronda.
    await registrarEntrada(db, socio, { itens: [{ ingredienteId: ingrediente, quantidade: "5000", local: "em_uso", valorCentavos: 1000 }] });
    await registrarSemVenda(db, { unidadeIds: [u] });
    p = await periodosDo(produto, u);
    expect(p.map((x) => [x.canal, x.fim_motivo])).toEqual([
      ["loja", "voltou"],
      ["delivery", "voltou"],
    ]);
    expect(p[0]!.fim!.getTime()).toBeGreaterThan(p[0]!.inicio.getTime());
    // A produção toca "acabou": abre de novo, com o motivo "acabou"; "voltou" fecha.
    await marcarAcabou(db, cozinheira, { produtoId: produto });
    await registrarSemVenda(db, { unidadeIds: [u] });
    p = await periodosDo(produto, u);
    expect(p.slice(2).map((x) => [x.canal, x.motivo, x.fim])).toEqual([
      ["loja", "acabou", null],
      ["delivery", "acabou", null],
    ]);
    await marcarVoltou(db, cozinheira, { produtoId: produto });
    await registrarSemVenda(db, { unidadeIds: [u] });
    expect((await periodosDo(produto, u)).every((x) => x.fim_motivo === "voltou")).toBe(true);
  });

  it("troca de motivo fecha um e abre o outro; fora do horário de venda não é \"sem venda\"", async () => {
    const outro = (await salvarProduto(db, socio, { nome: nome("Empada"), categoriaId: cat, precoCentavos: 900 })).id;
    await salvarFicha(db, socio, { tipo: "produto", produtoId: outro, receita: { rende: "1", itens: [{ ingredienteId: ingrediente, quantidade: "999999" }] } });
    // Esgotado (a ficha pede mais do que tem); depois "acabou": o esgotado fecha e o "acabou" abre.
    await registrarSemVenda(db, { unidadeIds: [u] });
    await marcarAcabou(db, cozinheira, { produtoId: outro });
    try {
      await registrarSemVenda(db, { unidadeIds: [u] });
      const loja = (await periodosDo(outro, u)).filter((x) => x.canal === "loja");
      expect(loja.map((x) => [x.motivo, x.fim_motivo])).toEqual([
        ["esgotado", "voltou"],
        ["acabou", null],
      ]);
      // A loja fecha: fora do horário, o produto não está à venda de propósito; o período fecha e nada abre.
      await sql`UPDATE horario_unidade SET aberta = false, abre = NULL, ultimo_pedido = NULL, fecha = NULL WHERE unidade_id = ${u}`.execute(db);
      await registrarSemVenda(db, { unidadeIds: [u] });
      expect((await periodosDo(outro, u)).filter((x) => x.fim === null)).toEqual([]);
      await registrarSemVenda(db, { unidadeIds: [u] });
      expect((await periodosDo(outro, u)).filter((x) => x.fim === null)).toEqual([]);
    } finally {
      await abrirSempre(db);
      await marcarVoltou(db, cozinheira, { produtoId: outro });
      await registrarSemVenda(db, { unidadeIds: [u] });
    }
  });

  it("duas rondas ao mesmo tempo não abrem o mesmo período duas vezes", async () => {
    await marcarAcabou(db, cozinheira, { produtoId: produto });
    try {
      await Promise.all([registrarSemVenda(db, { unidadeIds: [u] }), registrarSemVenda(db, { unidadeIds: [u] }), registrarSemVenda(db, { unidadeIds: [u] })]);
      const abertos = (await periodosDo(produto, u)).filter((x) => x.fim === null);
      expect(abertos.map((x) => x.canal).sort()).toEqual(["delivery", "loja"]);
    } finally {
      await marcarVoltou(db, cozinheira, { produtoId: produto });
      await registrarSemVenda(db, { unidadeIds: [u] });
    }
  });

  it("buraco do worker (mais de 15 min sem ronda): o período aberto fecha na última ronda antes do buraco", async () => {
    // Uma loja só deste caso, com uma ronda de 20 minutos atrás que abriu um período (o worker parou depois dela).
    const loja = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja buraco")} FROM unidade WHERE id = ${u} RETURNING id`.execute(db)).rows[0]!.id;
    const velha = (await sql<{ id: string; em: Date }>`INSERT INTO produto_sem_venda_ronda (unidade_id, em) VALUES (${loja}, now() - interval '20 minutes') RETURNING id::text, em`.execute(db)).rows[0]!;
    await sql`INSERT INTO produto_sem_venda (unidade_id, produto_id, canal, motivo, ronda_id, inicio) SELECT ${loja}, ${produto}, 'loja', 'acabou', id, em FROM produto_sem_venda_ronda WHERE id = ${velha.id}::bigint`.execute(db);
    const r = await registrarSemVenda(db, { unidadeIds: [loja] });
    expect(r.semRonda).toBeGreaterThanOrEqual(1);
    const p = (await periodosDo(produto, loja)).find((x) => x.fim_motivo === "sem_ronda")!;
    expect((await sql<{ igual: boolean }>`SELECT f.em = r.em AS igual FROM produto_sem_venda_fim f JOIN produto_sem_venda_ronda r ON r.id = ${velha.id}::bigint WHERE f.sem_venda_id = ${p.id}::bigint`.execute(db)).rows[0]).toEqual({ igual: true });
  });

  it("o banco recusa: começo fora da hora da ronda, dois períodos abertos, mudar ou apagar", async () => {
    const ronda = (await sql<{ id: string }>`INSERT INTO produto_sem_venda_ronda (unidade_id) VALUES (${u}) RETURNING id::text`.execute(db)).rows[0]!;
    await expect(sql`INSERT INTO produto_sem_venda (unidade_id, produto_id, canal, motivo, ronda_id, inicio) VALUES (${u}, ${produto}, 'loja', 'esgotado', ${ronda.id}::bigint, now() - interval '1 hour')`.execute(db)).rejects.toThrow(/hora da ronda/);
    const novo = (await salvarProduto(db, socio, { nome: nome("Coxinha"), categoriaId: cat, precoCentavos: 700 })).id;
    const abrir = (motivo: string) =>
      sql`INSERT INTO produto_sem_venda (unidade_id, produto_id, canal, motivo, ronda_id, inicio) SELECT ${u}, ${novo}, 'loja', ${motivo}, id, em FROM produto_sem_venda_ronda WHERE id = ${ronda.id}::bigint`.execute(db);
    await abrir("esgotado");
    await expect(abrir("acabou")).rejects.toThrow(/já está sem venda/);
    await expect(sql`UPDATE produto_sem_venda SET motivo = 'acabou' WHERE produto_id = ${novo}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM produto_sem_venda_ronda WHERE id = ${ronda.id}::bigint`.execute(db)).rejects.toThrow();
    // O fim antes do começo, ou noutra loja, não.
    const outra = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja outra")} FROM unidade WHERE id = ${u} RETURNING id`.execute(db)).rows[0]!.id;
    const daOutra = (await sql<{ id: string; em: Date }>`INSERT INTO produto_sem_venda_ronda (unidade_id) VALUES (${outra}) RETURNING id::text, em`.execute(db)).rows[0]!;
    const s = (await sql<{ id: string }>`SELECT id::text FROM produto_sem_venda WHERE produto_id = ${novo}`.execute(db)).rows[0]!.id;
    await expect(sql`INSERT INTO produto_sem_venda_fim (sem_venda_id, motivo, ronda_id, em) SELECT ${s}::bigint, 'voltou', id, em FROM produto_sem_venda_ronda WHERE id = ${daOutra.id}::bigint`.execute(db)).rejects.toThrow(/mesma unidade/);
    // Fecha de verdade (a ronda seguinte), para não deixar a Coxinha "sem venda" para os outros casos.
    const fim = (await sql<{ id: string; em: Date }>`INSERT INTO produto_sem_venda_ronda (unidade_id) VALUES (${u}) RETURNING id::text, em`.execute(db)).rows[0]!;
    await sql`INSERT INTO produto_sem_venda_fim (sem_venda_id, motivo, ronda_id, em) SELECT ${s}::bigint, 'voltou', id, em FROM produto_sem_venda_ronda WHERE id = ${fim.id}::bigint`.execute(db);
  });
});

// ---------------------------------------------------------------- o painel

// Sábado, 21/11/2026, 15h em São Paulo (18h UTC). Sábado passado: 14/11.
const T = new Date("2026-11-21T18:00:00Z");
const agora = { agora: T };

async function origemInteira(a: Ator, pedido: PedidoDaOrigem, quando: Date) {
  const primeira = await origemDoNumero(db, a, pedido, { agora: quando });
  const linhas: ListaDeOrigem["linhas"] = [...primeira.linhas];
  for (let p = 2; p <= primeira.paginas; p++) linhas.push(...(await origemDoNumero(db, a, { ...pedido, pagina: p }, { agora: quando })).linhas);
  return { primeira, linhas };
}

/** Cada número da venda perdida é a soma da lista que ele abre, no instante do painel (a leitura pode ser depois). */
async function conferirVendaPerdida(a: Ator, p: PaineisDeVendaPerdida, leituraEm: Date = new Date(p.agora)) {
  const f = { ...p.filtro, instante: p.agora };
  for (const serie of ["atual", "anterior"] as const) {
    const o = await origemInteira(a, { ...f, alvo: "semVenda", serie }, leituraEm);
    expect([o.primeira.soma.segundos, o.primeira.soma.eventos, o.primeira.soma.decimos, o.primeira.soma.centavos], `total ${serie}`).toEqual([
      p.segundos[serie],
      p.vezes[serie],
      p.decimos ? p.decimos[serie] : null,
      p.centavos ? p.centavos[serie] : null,
    ]);
    expect(o.linhas.length).toBe(p.vezes[serie]);
    expect(o.linhas.reduce((t, l) => t + ("segundos" in l ? (l.segundos ?? 0) : 0), 0)).toBe(o.primeira.soma.segundos);
    if (p.decimos) expect(o.linhas.reduce((t, l) => t + (l.tipo === "sem_venda" ? (l.decimos ?? 0) : 0), 0)).toBe(o.primeira.soma.decimos);
    if (p.centavos) expect(o.linhas.reduce((t, l) => t + (l.tipo === "sem_venda" ? (l.centavos ?? 0) : 0), 0)).toBe(o.primeira.soma.centavos);
    expect(new Set(o.linhas.map((l) => (l.tipo === "sem_venda" ? l.produtoId : 0))).size).toBe(p.produtos[serie]);
  }
  for (const g of p.porProduto) {
    const o = await origemInteira(a, { ...f, alvo: "semVenda", produtoId: g.produtoId }, leituraEm);
    expect([o.primeira.soma.segundos, o.primeira.soma.eventos, o.primeira.soma.decimos, o.primeira.soma.centavos], g.nome).toEqual([g.segundos, g.vezes, g.decimos, g.centavos]);
  }
  for (const g of p.porDia) {
    const o = await origemInteira(a, { ...f, alvo: "semVenda", dia: g.dia }, leituraEm);
    expect([o.primeira.soma.segundos, o.primeira.soma.eventos], g.dia).toEqual([g.segundos, g.vezes]);
  }
}

describe("o painel da venda perdida: o número abre a lista", () => {
  let u: number;
  let x: number;
  let y: number;
  let p2: string;
  /** Uma ronda na hora dada; devolve o número dela. */
  const ronda = async (em: string) => (await sql<{ id: string }>`INSERT INTO produto_sem_venda_ronda (unidade_id, em) VALUES (${u}, ${em}::timestamptz) RETURNING id::text`.execute(db)).rows[0]!.id;
  /** Um período sem venda, do começo ao fim (sem fim: ainda aberto). */
  async function periodo(produto: number, canal: "loja" | "delivery", motivo: "esgotado" | "acabou", inicio: string, fim?: string): Promise<string> {
    const r = await ronda(inicio);
    const id = (await sql<{ id: string }>`INSERT INTO produto_sem_venda (unidade_id, produto_id, canal, motivo, ronda_id, inicio) VALUES (${u}, ${produto}, ${canal}, ${motivo}, ${r}::bigint, ${inicio}::timestamptz) RETURNING id::text`.execute(db)).rows[0]!.id;
    if (fim) await fechar(id, fim);
    return id;
  }
  const fechar = async (id: string, fim: string) => sql`INSERT INTO produto_sem_venda_fim (sem_venda_id, motivo, ronda_id, em) VALUES (${id}::bigint, 'voltou', ${await ronda(fim)}::bigint, ${fim}::timestamptz)`.execute(db);
  /** Uma venda (enviada) do produto, na hora dada. */
  const venda = (produto: number, qtd: number, em: string, tipo: "balcao" | "mesa" | "delivery" = "balcao") =>
    semGatilhos(async (trx) => {
      const p = (
        await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, mesa, nome, canal, aberto_por, aberto_em)
          VALUES (${u}, ${tipo === "delivery" ? "retirada" : tipo}, ${tipo === "mesa" ? "m1" : null}, ${tipo === "mesa" ? null : "Cliente Fictício"}, ${tipo === "delivery" ? "delivery" : "loja"}, ${socio.usuarioId}, ${em}::timestamptz) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      const r = (
        await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em, estado, enviada_por, enviada_em)
          VALUES (${p}, 1, ${socio.usuarioId}, ${em}::timestamptz, 'enviada', ${socio.usuarioId}, ${em}::timestamptz) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      await sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por, lancado_em, unitario_centavos, total_centavos, preco)
        VALUES (${r}, ${produto}, ${qtd}, ${socio.usuarioId}, ${em}::timestamptz, 2000, ${2000 * qtd}, '{}'::jsonb)`.execute(trx);
    });

  beforeAll(async () => {
    u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja venda perdida")} FROM unidade WHERE id = ${socio.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    // X: cadastrado há meses (tem base), R$ 20,00 na loja e R$ 25,00 no delivery. Y: cadastrado agora (sem base).
    x = (await salvarProduto(db, socio, { nome: nome("Burger X"), categoriaId: cat, precoCentavos: 2000, precoDeliveryCentavos: 2500 })).id;
    y = (await salvarProduto(db, socio, { nome: nome("Torta Y"), categoriaId: cat, precoCentavos: 1500 })).id;
    await semGatilhos((trx) => sql`UPDATE produto SET criado_em = '2026-01-01T12:00:00Z' WHERE id = ${x}`.execute(trx));
    // A base de X no balcão, aos sábados, às 13h (16h UTC): 14/11 4, 07/11 2, 31/10 2, 24/10 0 (2 por hora); às 14h: 14/11 1
    // (0,25 por hora). E às 13h de 17/10 nada (a base do sábado passado é 07/11, 31/10, 24/10, 17/10: 1 por hora).
    await venda(x, 4, "2026-11-14T16:20:00Z");
    await venda(x, 2, "2026-11-07T16:40:00Z");
    await venda(x, 2, "2026-10-31T16:05:00Z");
    await venda(x, 1, "2026-11-14T17:30:00Z");
    // No delivery, às 13h: 14/11 4 (1 por hora), pelo preço do delivery (R$ 25,00; L1 da revisão do PR 749).
    await venda(x, 4, "2026-11-14T16:30:00Z", "delivery");
    // Uma venda da base que foi cancelada não conta.
    await venda(x, 9, "2026-10-24T16:10:00Z");
    await semGatilhos(async (trx) => {
      const it = (await sql<{ id: number }>`SELECT it.id FROM pedido_item it JOIN pedido_rodada r ON r.id = it.rodada_id WHERE r.enviada_em = '2026-10-24T16:10:00Z' AND it.produto_id = ${x}`.execute(trx)).rows[0]!.id;
      await sql`INSERT INTO pedido_item_cancelamento (pedido_item_id, quantidade, material_serve, motivo, motivo_tipo, chave, por, em)
        VALUES (${it}, 9, false, 'Teste', 'outro', ${`vp-${sufixo}`}, ${socio.usuarioId}, '2026-10-24T16:30:00Z')`.execute(trx);
    });
    // P1: X sem venda na loja das 13:30 às 14:30: 30 min × 2 + 30 min × 0,25 = 1,125 unidade (11 décimos), R$ 22,50.
    await periodo(x, "loja", "esgotado", "2026-11-21T16:30:00Z", "2026-11-21T17:30:00Z");
    // P2: X sem venda no delivery desde as 13h, ainda aberto às 15h (2 h): 1 h × 1 por hora (às 13h) = 1 unidade, R$ 25,00.
    // Junto com o P1 (loja, 13:30 às 14:30), o X fica sem venda das 13h às 15h: 2 h, uma vez (B1 da revisão do PR 749).
    p2 = await periodo(x, "delivery", "esgotado", "2026-11-21T16:00:00Z");
    // P3: Y "acabou" na loja das 14:00 às 14:20: sem base (cadastrado há menos de 4 semanas).
    await periodo(y, "loja", "acabou", "2026-11-21T17:00:00Z", "2026-11-21T17:20:00Z");
    // P4 (sábado passado): X na loja das 13:00 às 13:10: 10 min × 1 por hora = 0,1667 (2 décimos), R$ 3,33.
    await periodo(x, "loja", "esgotado", "2026-11-14T16:00:00Z", "2026-11-14T16:10:00Z");
    // Um período depois do instante do painel não entra.
    await periodo(y, "loja", "esgotado", "2026-11-21T18:30:00Z", "2026-11-21T18:40:00Z");
    // O worker no ar: a última ronda antes do instante é de 5 minutos antes (com ela, o P2 aberto vai até o instante; B2).
    await ronda("2026-11-21T17:55:00Z");
    // L1 da revisão do PR 749: um período às 22h30 de sexta (01:30 UTC de sábado) é da sexta, no dia da loja.
    await periodo(y, "loja", "esgotado", "2026-11-21T01:30:00Z", "2026-11-21T01:50:00Z");
  });

  it("os números de hoje: tempo sem venda, vezes, produtos e a estimativa (com e sem base)", async () => {
    const p = await paineisDeVendaPerdida(db, na(socio, u), {}, agora);
    // O X das 13h às 15h (loja e delivery juntos): 2 h, uma vez; o Y, 20 min. A estimativa soma os canais: 11 + 10 décimos,
    // R$ 22,50 + R$ 25,00.
    expect([p.segundos, p.vezes, p.produtos, p.decimos, p.centavos, p.semBase]).toEqual([
      { atual: 7200 + 1200, anterior: 600 },
      { atual: 2, anterior: 1 },
      { atual: 2, anterior: 1 },
      { atual: 21, anterior: 2 },
      { atual: 4750, anterior: 333 },
      1,
    ]);
    expect(p.porProduto.map((g) => [g.produtoId, g.segundos, g.vezes, g.semBase, g.decimos, g.centavos])).toEqual([
      [x, 7200, 1, 0, 21, 4750],
      [y, 1200, 1, 1, 0, 0],
    ]);
    expect(p.porDia).toEqual([{ dia: "2026-11-21", produtos: 2, vezes: 2, segundos: 8400 }]);
    await conferirVendaPerdida(na(socio, u), p);
  });

  it("a lista mostra o período cortado no instante (o aberto vai até ele), o canal, o motivo e a estimativa", async () => {
    const p = await paineisDeVendaPerdida(db, na(socio, u), {}, agora);
    const o = await origemInteira(na(socio, u), { periodo: "hoje", alvo: "semVenda", instante: p.agora }, T);
    expect(o.linhas.map((l) => (l.tipo === "sem_venda" ? [l.produtoId, l.nomeDoCanal, l.motivo, l.inicio, l.fim, l.segundos, l.semBase, l.decimos, l.centavos] : null))).toEqual([
      [x, "Loja e Delivery", "Esgotado (estoque)", "2026-11-21T16:00:00.000Z", null, 7200, false, 21, 4750],
      [y, "Loja", "Acabou (produção)", "2026-11-21T17:00:00.000Z", "2026-11-21T17:20:00.000Z", 1200, true, null, null],
    ]);
    // Por canal (com o filtro), cada período é uma linha.
    const d = await origemInteira(na(socio, u), { periodo: "hoje", canal: "delivery", alvo: "semVenda", instante: p.agora }, T);
    expect(d.linhas.map((l) => (l.tipo === "sem_venda" ? [l.nomeDoCanal, l.segundos, l.decimos, l.centavos] : null))).toEqual([["Delivery", 7200, 10, 2500]]);
  });

  it("no instante do painel: o fim gravado depois dele não muda a lista", async () => {
    const p = await paineisDeVendaPerdida(db, na(socio, u), {}, agora);
    await fechar(p2, "2026-11-21T18:05:00Z");
    await conferirVendaPerdida(na(socio, u), p, new Date("2026-11-21T18:10:00Z"));
    // No instante do painel o P2 ainda estava aberto: a lista lida depois mostra "ainda sem venda", não o fim de 18:05.
    const o = await origemInteira(na(socio, u), { periodo: "hoje", alvo: "semVenda", canal: "delivery", instante: p.agora }, new Date("2026-11-21T18:10:00Z"));
    expect(o.linhas).toEqual([expect.objectContaining({ tipo: "sem_venda", fim: null, segundos: 7200 })]);
    const depois = await paineisDeVendaPerdida(db, na(socio, u), {}, { agora: new Date("2026-11-21T18:10:00Z") });
    expect(depois.segundos.atual).toBe(7500 + 1200);
    await conferirVendaPerdida(na(socio, u), depois);
  });

  it("filtro de canal: o delivery só tem o P2; a mesa tem os da loja, com a base só da mesa (zero)", async () => {
    const d = await paineisDeVendaPerdida(db, na(socio, u), { canal: "delivery" }, agora);
    expect([d.vezes.atual, d.decimos!.atual, d.centavos!.atual]).toEqual([1, 10, 2500]);
    await conferirVendaPerdida(na(socio, u), d);
    const m = await paineisDeVendaPerdida(db, na(socio, u), { canal: "mesa" }, agora);
    expect([m.vezes.atual, m.segundos.atual, m.decimos!.atual]).toEqual([2, 4800, 0]);
    await conferirVendaPerdida(na(socio, u), m);
    const b = await paineisDeVendaPerdida(db, na(socio, u), { canal: "balcao" }, agora);
    expect([b.vezes.atual, b.decimos!.atual, b.centavos!.atual]).toEqual([2, 11, 2250]);
  });

  it("quem vê: supervisor só a loja e sem R$; financeiro com R$; caixa não", async () => {
    const s = await paineisDeVendaPerdida(db, na(supervisor, u), {}, agora);
    expect([s.vezes.atual, s.decimos!.atual, s.centavos]).toEqual([2, 11, null]);
    expect(s.porProduto.every((g) => g.centavos === null)).toBe(true);
    await conferirVendaPerdida(na(supervisor, u), s);
    const o = await origemDoNumero(db, na(supervisor, u), { alvo: "semVenda", instante: s.agora }, agora);
    expect(o.linhas.every((l) => l.tipo === "sem_venda" && l.centavos === null && l.canais.join() === "loja")).toBe(true);
    expect((await erroDe(paineisDeVendaPerdida(db, na(supervisor, u), { canal: "delivery" }, agora))).codigo).toBe("sem_permissao");
    // O financeiro: o tempo e o R$, sem unidades (L2 da revisão do PR 749; H24).
    const f = await paineisDeVendaPerdida(db, na(financeiro, u), {}, agora);
    expect([f.vezes.atual, f.segundos.atual, f.centavos!.atual, f.decimos]).toEqual([2, 8400, 4750, null]);
    expect(f.porProduto.every((g) => g.decimos === null && g.centavos !== null)).toBe(true);
    const fo = await origemDoNumero(db, na(financeiro, u), { alvo: "semVenda", instante: f.agora }, agora);
    expect([fo.soma.decimos, fo.linhas.every((l) => l.tipo === "sem_venda" && l.decimos === null)]).toEqual([null, true]);
    await conferirVendaPerdida(na(financeiro, u), f);
    const g = await paineisDeVendaPerdida(db, na(gerente, u), {}, agora);
    expect(g.vezes.atual).toBe(2);
    expect((await erroDe(paineisDeVendaPerdida(db, na(caixa, u), {}, agora))).codigo).toBe("sem_permissao");
    expect((await erroDe(origemDoNumero(db, na(caixa, u), { alvo: "semVenda" }, agora))).codigo).toBe("sem_permissao");
  });

  it("o dia é o da loja: o período das 22h30 de sexta (01:30 UTC de sábado) fica na sexta (L1 da revisão do PR 749)", async () => {
    const p = await paineisDeVendaPerdida(db, na(socio, u), { periodo: "7dias" }, agora);
    expect(p.porDia.find((g) => g.dia === "2026-11-20")).toEqual({ dia: "2026-11-20", produtos: 1, vezes: 1, segundos: 1200 });
    expect(p.porDia.find((g) => g.dia === "2026-11-21")).toEqual({ dia: "2026-11-21", produtos: 2, vezes: 2, segundos: 8400 });
    await conferirVendaPerdida(na(socio, u), p);
  });

  it("pedido inválido: atendente ou categoria; dia fora da venda perdida", async () => {
    expect((await erroDe(paineisDeVendaPerdida(db, na(socio, u), { atendenteId: 1 }, agora))).codigo).toBe("dados_invalidos");
    expect((await erroDe(origemDoNumero(db, na(socio, u), { alvo: "semVenda", categoriaId: 1 }, agora))).message).toBe("A venda perdida tem só o filtro de período e de canal.");
    expect((await erroDe(origemDoNumero(db, na(socio, u), { alvo: "vendas", dia: "2026-11-21" }, agora))).message).toBe("Dia só na venda perdida.");
  });
});

describe("com o worker parado, o tempo não cresce (B2 da revisão do PR 749; H26)", () => {
  it("o aberto termina na última ronda; a lista do mesmo instante não muda depois que o worker volta", async () => {
    const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja parada")} FROM unidade WHERE id = ${socio.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    const z = (await salvarProduto(db, socio, { nome: nome("Pastel Z"), categoriaId: cat, precoCentavos: 900 })).id;
    // Sem venda no delivery desde as 13h (16h UTC), com rondas de 5 em 5 minutos até 13:30; depois o worker parou.
    const r0 = (await sql<{ id: string }>`INSERT INTO produto_sem_venda_ronda (unidade_id, em) VALUES (${u}, '2026-11-21T16:00:00Z') RETURNING id::text`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO produto_sem_venda (unidade_id, produto_id, canal, motivo, ronda_id, inicio) VALUES (${u}, ${z}, 'delivery', 'esgotado', ${r0}::bigint, '2026-11-21T16:00:00Z')`.execute(db);
    for (const m of [5, 10, 15, 20, 25, 30]) await sql`INSERT INTO produto_sem_venda_ronda (unidade_id, em) VALUES (${u}, ${`2026-11-21T16:${String(m).padStart(2, "0")}:00Z`}::timestamptz)`.execute(db);
    const quando = new Date("2026-11-21T17:00:00Z");
    const p = await paineisDeVendaPerdida(db, na(socio, u), {}, { agora: quando });
    expect([p.segundos.atual, p.vezes.atual]).toEqual([1800, 1]);
    const antes = await origemInteira(na(socio, u), { periodo: "hoje", alvo: "semVenda", instante: p.agora }, quando);
    expect(antes.linhas).toEqual([expect.objectContaining({ fim: "2026-11-21T16:30:00.000Z", segundos: 1800 })]);
    // O worker volta às 17:05 (a ronda fecha o período em 16:30, "sem_ronda"): a lista do instante das 17h é a mesma.
    const r1 = (await sql<{ id: string }>`INSERT INTO produto_sem_venda_ronda (unidade_id, em) VALUES (${u}, '2026-11-21T17:05:00Z') RETURNING id::text`.execute(db)).rows[0]!.id;
    void r1;
    const r30 = (await sql<{ id: string }>`SELECT id::text FROM produto_sem_venda_ronda WHERE unidade_id = ${u} AND em = '2026-11-21T16:30:00Z'`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO produto_sem_venda_fim (sem_venda_id, motivo, ronda_id, em) SELECT s.id, 'sem_ronda', ${r30}::bigint, '2026-11-21T16:30:00Z' FROM produto_sem_venda s WHERE s.unidade_id = ${u}`.execute(db);
    const depois = await origemInteira(na(socio, u), { periodo: "hoje", alvo: "semVenda", instante: p.agora }, new Date("2026-11-21T17:10:00Z"));
    expect(depois.linhas).toEqual(antes.linhas);
    expect(depois.primeira.soma).toEqual(antes.primeira.soma);
  });
});

describe("a união dos canais: períodos encostados e encaixados (L1 da 2ª revisão do PR 749)", () => {
  it("loja 10h-11h e delivery 11h-12h: 2 h, 1 vez; loja 10h-14h e delivery 11h-12h e 13h-15h: 5 h, 1 vez", async () => {
    const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja união")} FROM unidade WHERE id = ${socio.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    const ronda = async (em: string) => (await sql<{ id: string }>`INSERT INTO produto_sem_venda_ronda (unidade_id, em) VALUES (${u}, ${em}::timestamptz) RETURNING id::text`.execute(db)).rows[0]!.id;
    const periodo = async (produto: number, canal: "loja" | "delivery", inicio: string, fim: string) => {
      const r = await ronda(inicio);
      const id = (await sql<{ id: string }>`INSERT INTO produto_sem_venda (unidade_id, produto_id, canal, motivo, ronda_id, inicio) VALUES (${u}, ${produto}, ${canal}, 'esgotado', ${r}::bigint, ${inicio}::timestamptz) RETURNING id::text`.execute(db)).rows[0]!.id;
      await sql`INSERT INTO produto_sem_venda_fim (sem_venda_id, motivo, ronda_id, em) VALUES (${id}::bigint, 'voltou', ${await ronda(fim)}::bigint, ${fim}::timestamptz)`.execute(db);
    };
    const encostado = (await salvarProduto(db, socio, { nome: nome("Encostado"), categoriaId: cat, precoCentavos: 1000 })).id;
    const encaixado = (await salvarProduto(db, socio, { nome: nome("Encaixado"), categoriaId: cat, precoCentavos: 1000 })).id;
    // Horas de São Paulo (UTC-3) em 21/11/2026.
    await periodo(encostado, "loja", "2026-11-21T13:00:00Z", "2026-11-21T14:00:00Z");
    await periodo(encostado, "delivery", "2026-11-21T14:00:00Z", "2026-11-21T15:00:00Z");
    await periodo(encaixado, "loja", "2026-11-21T13:00:00Z", "2026-11-21T17:00:00Z");
    await periodo(encaixado, "delivery", "2026-11-21T14:00:00Z", "2026-11-21T15:00:00Z");
    await periodo(encaixado, "delivery", "2026-11-21T16:00:00Z", "2026-11-21T18:00:00Z");
    await ronda("2026-11-21T18:55:00Z");
    const quando = new Date("2026-11-21T19:00:00Z");
    const p = await paineisDeVendaPerdida(db, na(socio, u), {}, { agora: quando });
    expect(p.porProduto.map((g) => [g.produtoId, g.segundos, g.vezes]).sort((a, b) => a[0]! - b[0]!)).toEqual([
      [encostado, 7200, 1],
      [encaixado, 18000, 1],
    ]);
    const o = await origemInteira(na(socio, u), { periodo: "hoje", alvo: "semVenda", instante: p.agora }, quando);
    expect(o.linhas.map((l) => (l.tipo === "sem_venda" ? [l.produtoId, l.nomeDoCanal, l.segundos] : null)).sort((a, b) => (a![0] as number) - (b![0] as number))).toEqual([
      [encostado, "Loja e Delivery", 7200],
      [encaixado, "Loja e Delivery", 18000],
    ]);
    await conferirVendaPerdida(na(socio, u), p, quando);
  });
});
