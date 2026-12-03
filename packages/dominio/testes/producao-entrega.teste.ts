/**
 * Entrega dos tickets às telas da produção (E11 parte 2; decisão 0031; RC-01 critério 5 e "entrega
 * confiável ao setor"). Contra PostgreSQL real. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  ALERTAR_DEPOIS_S,
  cadastrarEstacao,
  CANAL_DAS_TELAS,
  confirmarTicketsRecebidos,
  entregarOutbox,
  enviarRodada,
  ErroDeRegra,
  filaDaEstacao,
  lancarItem,
  registrarEntrada,
  repetirEAlertar,
  revogarEstacao,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  TIPO_DO_ALERTA,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let cat: number;
let chapa: number;
let fritura: number;
let carne: number;
let tela1: { id: number; token: string };
let tela2: { id: number; token: string };
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Entrega ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa E ${sufixo}`, area: "cozinha" })).id;
  fritura = (await salvarTipoDeProducao(db, gerente, { nome: `Fritura E ${sufixo}`, area: "cozinha" })).id;
  carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  tela1 = await cadastrarEstacao(db, gerente, { nome: `Tela 1 ${sufixo}` });
  tela2 = await cadastrarEstacao(db, gerente, { nome: `Tela 2 ${sufixo}` });
});
afterAll(() => db.destroy());

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

/** Envia uma rodada com um hambúrguer (chapa) e uma porção (fritura): dois tickets. */
async function enviarPedido() {
  const burger = await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 });
  const porcao = await salvarProduto(db, gerente, { nome: nome("Porção"), categoriaId: cat, precoCentavos: 1500, tipoProducaoId: fritura, tempoPreparoMin: 10 });
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: burger.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  await lancarItem(db, atendente, { pedidoId, produtoId: burger.id, quantidade: 1 });
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: porcao.id, quantidade: 2 });
  const r = await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return { ...r, ids: r.tickets.map((t) => t.ticketId).sort((a, b) => a - b) };
}

const envios = async (ticketId: number) =>
  (await sql<{ tentativa: number; em: Date }>`SELECT tentativa, em FROM producao_ticket_envio WHERE ticket_id = ${ticketId} ORDER BY tentativa`.execute(db)).rows;
const conta = async (consulta: ReturnType<typeof sql<{ n: string }>>) => Number((await consulta.execute(db)).rows[0]!.n);
const movimentosDoPedido = (pedidoId: number) => conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}`);
const ticketsDoPedido = (pedidoId: number) =>
  conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}`);
const mais = (d: Date, s: number) => new Date(new Date(d).getTime() + s * 1000);

describe("entrega à produção (RC-01 critério 5)", () => {
  it("queda depois de gravar e antes de entregar: o ticket já está na fila gravada e é entregue quando o worker volta", async () => {
    const r = await enviarPedido();
    // O worker ainda não passou (caiu): nada oferecido, mas a tela que abre já acha o ticket gravado.
    expect(await envios(r.ids[0]!)).toEqual([]);
    expect((await filaDaEstacao(db, tela1.token)).map((t) => t.id)).toEqual(expect.arrayContaining(r.ids));
    // O worker volta e entrega, com aviso em tempo real às telas.
    const ouvinte = new pg.Client({ connectionString: process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste" });
    await ouvinte.connect();
    const avisos: { ticketId: number; tentativa: number }[] = [];
    ouvinte.on("notification", (m) => avisos.push(JSON.parse(m.payload ?? "{}")));
    await ouvinte.query(`LISTEN ${CANAL_DAS_TELAS}`);
    try {
      await entregarOutbox(db);
      for (const id of r.ids) expect((await envios(id)).map((e) => e.tentativa)).toEqual([1]);
      await new Promise((ok) => setTimeout(ok, 200));
      for (const id of r.ids) expect(avisos).toContainEqual(expect.objectContaining({ ticketId: id, tentativa: 1 }));
    } finally {
      await ouvinte.end();
    }
    // Rodar de novo não oferece outra vez (cada evento é tratado uma vez), nem baixa, nem cria ticket.
    await entregarOutbox(db);
    for (const id of r.ids) expect(await envios(id)).toHaveLength(1);
    const tratados = await conta(sql<{ n: string }>`
      SELECT count(*)::text AS n FROM outbox_tratado t JOIN outbox_evento e ON e.id = t.evento_id
      WHERE (e.tipo = 'producao.ticket_criado' AND e.agregado_id = ANY(${r.ids.map(String)}::text[]) AND t.resultado = 'entregue')
         OR (e.tipo = 'pedido.rodada_enviada' AND e.agregado_id = ${String(r.rodadaId)} AND t.resultado = 'sem_destino')`);
    expect(tratados).toBe(3);
    expect(await movimentosDoPedido(r.pedidoId)).toBe(1);
    expect(await ticketsDoPedido(r.pedidoId)).toBe(2);
  });

  it("queda depois da entrega e antes do retorno: repete com o mesmo identificador, sem nova baixa nem novo ticket", async () => {
    const r = await enviarPedido();
    await entregarOutbox(db);
    const [primeira] = await envios(r.ids[0]!);
    // A tela não confirmou: 10 s depois, oferece de novo o MESMO ticket.
    await repetirEAlertar(db, { agora: mais(primeira!.em, 9) });
    expect(await envios(r.ids[0]!)).toHaveLength(1);
    await repetirEAlertar(db, { agora: mais(primeira!.em, 11) });
    expect((await envios(r.ids[0]!)).map((e) => e.tentativa)).toEqual([1, 2]);
    // A próxima espera o dobro (20 s depois da 2ª).
    await repetirEAlertar(db, { agora: mais(primeira!.em, 25) });
    expect(await envios(r.ids[0]!)).toHaveLength(2);
    await repetirEAlertar(db, { agora: mais(primeira!.em, 32) });
    expect(await envios(r.ids[0]!)).toHaveLength(3);
    // A tela recebeu as repetições e confirma mais de uma vez: um registro só.
    expect((await confirmarTicketsRecebidos(db, tela1.token, { ticketIds: r.ids })).confirmados).toEqual(r.ids);
    await confirmarTicketsRecebidos(db, tela1.token, { ticketIds: [...r.ids, r.ids[0]!] });
    expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM producao_ticket_recebido WHERE ticket_id = ANY(${r.ids}::int[])`)).toBe(2);
    // Confirmado: não repete mais.
    await repetirEAlertar(db, { agora: mais(primeira!.em, 3600) });
    expect(await envios(r.ids[0]!)).toHaveLength(3);
    expect(await movimentosDoPedido(r.pedidoId)).toBe(1);
    expect(await ticketsDoPedido(r.pedidoId)).toBe(2);
  });

  it("sem confirmação em 30 s: alerta supervisor e gerente uma vez, com todos os atrasados num aviso só", async () => {
    const a = await enviarPedido();
    const b = await enviarPedido();
    await entregarOutbox(db);
    const todos = [...a.ids, ...b.ids];
    const ultimo = (await envios(todos[todos.length - 1]!))[0]!.em;
    const alertas = () =>
      sql<{ ticket_id: number; aviso_id: string }>`SELECT ticket_id, aviso_id::text FROM producao_ticket_alerta WHERE ticket_id = ANY(${todos}::int[]) ORDER BY ticket_id`.execute(db);
    // Antes do prazo, nada.
    const primeiro = (await envios(todos[0]!))[0]!.em;
    await repetirEAlertar(db, { agora: mais(primeiro, ALERTAR_DEPOIS_S - 5) });
    expect((await alertas()).rows).toEqual([]);
    // Um dos tickets foi confirmado a tempo: não entra no alerta.
    await confirmarTicketsRecebidos(db, tela2.token, { ticketIds: [a.ids[0]!] });
    await repetirEAlertar(db, { agora: mais(ultimo, ALERTAR_DEPOIS_S + 1) });
    const linhas = (await alertas()).rows;
    expect(linhas.map((l) => l.ticket_id)).toEqual(todos.filter((t) => t !== a.ids[0]).sort((x, y) => x - y));
    expect(new Set(linhas.map((l) => l.aviso_id)).size).toBe(1);
    const aviso = await db.selectFrom("aviso").selectAll().where("id", "=", linhas[0]!.aviso_id).executeTakeFirstOrThrow();
    expect(aviso).toMatchObject({ tipo: TIPO_DO_ALERTA, prioridade: "urgente", natureza: "operacional" });
    expect([...aviso.para_cargos].sort()).toEqual(["gerente_geral", "supervisor"]);
    expect(aviso.texto).toMatch(/pedidos não chegaram à tela da produção/);
    expect(aviso.texto).toContain(`pedido ${b.pedidoId}`);
    // De novo: não alerta outra vez os mesmos tickets.
    await repetirEAlertar(db, { agora: mais(ultimo, ALERTAR_DEPOIS_S + 120) });
    expect((await alertas()).rows).toEqual(linhas);
  });

  it("duas execuções do worker ao mesmo tempo: cada evento é tratado uma vez e cada repetição sai uma vez", async () => {
    const r = await enviarPedido();
    await Promise.all([entregarOutbox(db), entregarOutbox(db), entregarOutbox(db)]);
    for (const id of r.ids) expect((await envios(id)).map((e) => e.tentativa)).toEqual([1]);
    const em = (await envios(r.ids[0]!))[0]!.em;
    await Promise.all([repetirEAlertar(db, { agora: mais(em, 11) }), repetirEAlertar(db, { agora: mais(em, 11) })]);
    expect((await envios(r.ids[0]!)).map((e) => e.tentativa)).toEqual([1, 2]);
    expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM producao_ticket_alerta WHERE ticket_id = ANY(${r.ids}::int[])`)).toBe(0);
  });

  it("evento com problema não segura os outros e volta na próxima vez", async () => {
    // Evento que aponta para um ticket que não existe (não acontece no sistema; simula uma falha).
    const ruim = (await sql<{ id: string }>`
      INSERT INTO outbox_evento (tipo, agregado, agregado_id) VALUES ('producao.ticket_criado', 'producao_ticket', ${`999999${n}`}) RETURNING id::text`.execute(db)).rows[0]!.id;
    const r = await enviarPedido();
    const res = await entregarOutbox(db);
    expect(res.falhas).toBeGreaterThanOrEqual(1);
    for (const id of r.ids) expect(await envios(id)).toHaveLength(1);
    expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM outbox_tratado WHERE evento_id = ${ruim}::bigint`)).toBe(0);
  });
});

describe("a tela (token da estação)", () => {
  it("cada tela tem a sua fila: o que uma confirmou ainda aparece para a outra", async () => {
    const r = await enviarPedido();
    await confirmarTicketsRecebidos(db, tela1.token, { ticketIds: r.ids });
    const f1 = (await filaDaEstacao(db, tela1.token)).map((t) => t.id);
    const f2 = await filaDaEstacao(db, tela2.token);
    expect(f1).not.toEqual(expect.arrayContaining([r.ids[0]]));
    const t = f2.find((x) => x.id === r.ids[0])!;
    expect(t).toMatchObject({ pedidoId: r.pedidoId, rotulo: "Balcão" });
    expect(t.itens.length).toBeGreaterThan(0);
  });

  it("recusa aparelho sem cadastro, revogado e lista inválida; ignora ticket de outra unidade", async () => {
    expect((await erroDe(filaDaEstacao(db, "token-que-nao-existe"))).codigo).toBe("nao_autenticado");
    expect((await erroDe(confirmarTicketsRecebidos(db, null, { ticketIds: [1] }))).codigo).toBe("nao_autenticado");
    for (const dados of [{}, { ticketIds: [] }, { ticketIds: ["1"] }, { ticketIds: [0] }, { ticketIds: Array.from({ length: 201 }, (_, i) => i + 1) }])
      expect((await erroDe(confirmarTicketsRecebidos(db, tela1.token, dados))).codigo).toBe("dados_invalidos");
    // Ticket de outra unidade: não confirma (responde como se não existisse).
    const empresa = await db.selectFrom("empresa").select("id").executeTakeFirstOrThrow();
    const u = await db.insertInto("unidade").values({ empresa_id: empresa.id, nome: `Filial E ${sufixo}` }).returning("id").executeTakeFirstOrThrow();
    const outro = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, aberto_por) VALUES (${u.id}, 'balcao', ${gerente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    const rodada = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${outro}, 1, ${gerente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    const ticket = (await sql<{ id: number }>`INSERT INTO producao_ticket (rodada_id, tipo_producao_id) VALUES (${rodada}, ${chapa}) RETURNING id`.execute(db)).rows[0]!.id;
    expect((await confirmarTicketsRecebidos(db, tela1.token, { ticketIds: [ticket] })).confirmados).toEqual([]);
    expect((await filaDaEstacao(db, tela1.token)).map((t) => t.id)).not.toContain(ticket);
    // Estação revogada não confirma mais.
    const tela3 = await cadastrarEstacao(db, gerente, { nome: `Tela 3 ${sufixo}` });
    await revogarEstacao(db, gerente, tela3.id);
    expect((await erroDe(confirmarTicketsRecebidos(db, tela3.token, { ticketIds: [ticket] }))).codigo).toBe("nao_autenticado");
  });

  it("o registro da entrega não muda nem se apaga", async () => {
    const r = await enviarPedido();
    await entregarOutbox(db);
    await confirmarTicketsRecebidos(db, tela1.token, { ticketIds: r.ids });
    for (const q of [
      sql`UPDATE producao_ticket_envio SET tentativa = 9 WHERE ticket_id = ${r.ids[0]}`,
      sql`DELETE FROM producao_ticket_recebido WHERE ticket_id = ${r.ids[0]}`,
      sql`DELETE FROM outbox_tratado WHERE evento_id = (SELECT id FROM outbox_evento WHERE agregado_id = ${String(r.ids[0])} AND tipo = 'producao.ticket_criado')`,
      sql`TRUNCATE producao_ticket_alerta`,
    ])
      await expect(q.execute(db)).rejects.toThrow();
  });
});
