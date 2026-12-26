/**
 * Entrega dos tickets às telas da produção (E11 parte 2; decisão 0031; RC-01 critério 5 e "entrega
 * confiável ao setor"). Contra PostgreSQL real. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  abrirPedido,
  ALERTAR_DEPOIS_S,
  cadastrarEstacao,
  CANAL_DAS_TELAS,
  FALHAS_NO_MAXIMO,
  OFERTAS_NO_MAXIMO,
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
  TIPO_DA_DESISTENCIA,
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
  // Os outros arquivos de teste deixam tickets sem entregar (às vezes mais de um lote de 200) e a
  // entrega vai do mais antigo ao mais novo: sem esvaziar antes, um único "entregarOutbox" deste
  // arquivo gastaria o lote com eles e não chegaria aos tickets do teste (falha vista no CI, 04/12/2026).
  while ((await entregarOutbox(db)).entregues > 0);
  // Pelo mesmo motivo, a fila de uma tela nova traz no máximo 200 tickets, os mais antigos primeiro: as
  // telas deste arquivo começam com os tickets dos outros arquivos já confirmados (falha vista com a
  // semente 1796425130367: mais de 200 tickets abertos e os do teste fora da fila).
  await sql`INSERT INTO producao_ticket_recebido (ticket_id, estacao_id)
    SELECT t.id, e.id FROM producao_ticket t CROSS JOIN (VALUES (${tela1.id}::int), (${tela2.id}::int)) AS e(id)
    ON CONFLICT DO NOTHING`.execute(db);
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
// A partir do movimento do envio: outros arquivos de teste gravam origem "pedido" com números soltos (ex.: "1").
const movimentosDoEnvio = (r: { pedidoId: number; movimentoId: string | null }) =>
  conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(r.pedidoId)} AND id >= ${r.movimentoId}::bigint`);
const ticketsDoPedido = (pedidoId: number) =>
  conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}`);
const mais = (d: Date, s: number) => new Date(new Date(d).getTime() + s * 1000);
const criadoEm = async (ticketId: number) => (await sql<{ em: Date }>`SELECT criado_em AS em FROM producao_ticket WHERE id = ${ticketId}`.execute(db)).rows[0]!.em;
async function outraUnidade(nomeBase: string) {
  const empresa = await db.selectFrom("empresa").select("id").executeTakeFirstOrThrow();
  return (await db.insertInto("unidade").values({ empresa_id: empresa.id, nome: `${nomeBase} ${sufixo}` }).returning("id").executeTakeFirstOrThrow()).id;
}
/** Tickets direto no banco (sem itens), numa unidade, para testar volume. */
async function ticketsNaUnidade(unidadeId: number, quantos: number, oferecidos: boolean): Promise<number[]> {
  const pedidos = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, aberto_por)
    SELECT ${unidadeId}, 'balcao', ${gerente.usuarioId} FROM generate_series(1, ${quantos}) RETURNING id`.execute(db)).rows.map((x) => x.id);
  const rodadas = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por)
    SELECT unnest(${pedidos}::int[]), 1, ${gerente.usuarioId} RETURNING id`.execute(db)).rows.map((x) => x.id);
  const tickets = (await sql<{ id: number }>`INSERT INTO producao_ticket (rodada_id, tipo_producao_id)
    SELECT unnest(${rodadas}::int[]), ${chapa} RETURNING id`.execute(db)).rows.map((x) => x.id);
  if (oferecidos) await sql`INSERT INTO producao_ticket_envio (ticket_id, tentativa) SELECT unnest(${tickets}::int[]), 1`.execute(db);
  return tickets.sort((a, b) => a - b);
}

describe("entrega à produção (RC-01 critério 5)", () => {
  it("queda depois de gravar e antes de entregar: o ticket já está na fila gravada e é entregue quando o worker volta", async () => {
    const r = await enviarPedido();
    // O worker ainda não passou (caiu): nada oferecido, mas a tela que abre já acha o ticket gravado.
    expect(await envios(r.ids[0]!)).toEqual([]);
    expect((await filaDaEstacao(db, tela1.token)).map((t) => t.id)).toEqual(expect.arrayContaining(r.ids));
    // O worker volta e entrega, com aviso em tempo real às telas.
    const ouvinte = new pg.Client({ connectionString: urlDoBancoDeTeste() });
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
      WHERE t.consumidor = 'producao' AND e.tipo = 'producao.ticket_criado' AND e.agregado_id = ANY(${r.ids.map(String)}::text[]) AND t.resultado = 'entregue'`);
    expect(tratados).toBe(2);
    // O evento da rodada não é deste consumidor: fica livre para os próximos (fiscal, painel...).
    expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM outbox_tratado t JOIN outbox_evento e ON e.id = t.evento_id
      WHERE e.tipo = 'pedido.rodada_enviada' AND e.agregado_id = ${String(r.rodadaId)}`)).toBe(0);
    expect(await movimentosDoEnvio(r)).toBe(1);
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
    expect(await movimentosDoEnvio(r)).toBe(1);
    expect(await ticketsDoPedido(r.pedidoId)).toBe(2);
  });

  it("sem confirmação 30 s depois de criado: alerta supervisor e gerente da unidade, uma vez por ticket", async () => {
    const a = await enviarPedido();
    const b = await enviarPedido();
    await entregarOutbox(db);
    const todos = [...a.ids, ...b.ids];
    const alertas = () =>
      sql<{ ticket_id: number; aviso_id: string }>`SELECT ticket_id, aviso_id::text FROM producao_ticket_alerta WHERE ticket_id = ANY(${todos}::int[]) ORDER BY ticket_id`.execute(db);
    // Antes do prazo (contado da criação do ticket), nada.
    await repetirEAlertar(db, { agora: mais(await criadoEm(todos[0]!), ALERTAR_DEPOIS_S - 5) });
    expect((await alertas()).rows).toEqual([]);
    // Um dos tickets foi confirmado a tempo: não entra no alerta.
    await confirmarTicketsRecebidos(db, tela2.token, { ticketIds: [a.ids[0]!] });
    const ultimo = await criadoEm(todos[todos.length - 1]!);
    await repetirEAlertar(db, { agora: mais(ultimo, ALERTAR_DEPOIS_S + 1) });
    const linhas = (await alertas()).rows;
    expect(linhas.map((l) => l.ticket_id)).toEqual(todos.filter((t) => t !== a.ids[0]).sort((x, y) => x - y));
    expect(new Set(linhas.map((l) => l.aviso_id)).size).toBe(1);
    const aviso = await db.selectFrom("aviso").selectAll().where("id", "=", linhas[0]!.aviso_id).executeTakeFirstOrThrow();
    expect(aviso).toMatchObject({ tipo: TIPO_DO_ALERTA, prioridade: "urgente", natureza: "operacional", unidade_id: gerente.unidadeId });
    expect([...aviso.para_cargos].sort()).toEqual(["gerente", "gerente_geral", "supervisor"]);
    expect(aviso.texto).toMatch(/não cheg(ou|aram) à tela da produção/);
    // De novo: não alerta outra vez os mesmos tickets.
    await repetirEAlertar(db, { agora: mais(ultimo, ALERTAR_DEPOIS_S + 120) });
    expect((await alertas()).rows).toEqual(linhas);
  });

  it("o alerta e a fila da tela dizem o nome da mesa como na comanda (o número escolhido pela casa), nunca o código guardado", async () => {
    const u = await outraUnidade("Filial M");
    // A casa trocou o número da mesa m7 para 21; a m9 (o Mesão) continua com o número de fábrica.
    await sql`INSERT INTO mesa_numero (unidade_id, codigo, numero, atualizado_por) VALUES (${u}, 'm7', 21, ${gerente.usuarioId})`.execute(db);
    const tickets: number[] = [];
    const pedidos: number[] = [];
    for (const [tipo, mesa] of [["mesa", "m7"], ["mesa", "m9"], ["balcao", null], ["retirada", null]] as const) {
      const pedido = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, mesa, aberto_por) VALUES (${u}, ${tipo}, ${mesa}, ${gerente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
      const rodada = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${pedido}, 1, ${gerente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
      pedidos.push(pedido);
      tickets.push((await sql<{ id: number }>`INSERT INTO producao_ticket (rodada_id, tipo_producao_id) VALUES (${rodada}, ${chapa}) RETURNING id`.execute(db)).rows[0]!.id);
    }
    await repetirEAlertar(db, { agora: mais(await criadoEm(tickets.at(-1)!), ALERTAR_DEPOIS_S + 1) });
    const aviso = await db.selectFrom("aviso").select("texto").where("unidade_id", "=", u).where("tipo", "=", TIPO_DO_ALERTA).executeTakeFirstOrThrow();
    const [mesa21, mesao, balcao, retirada] = pedidos;
    const t = `Chapa E ${sufixo}`;
    expect(aviso.texto).toBe(
      `4 pedidos não chegaram à tela da produção em ${ALERTAR_DEPOIS_S} segundos: Mesa 21 (pedido ${mesa21}), ${t}; Mesa 9 (Mesão) (pedido ${mesao}), ${t}; ` +
        `Balcão (pedido ${balcao}), ${t}; Retirada (pedido ${retirada}), ${t}. Confira se o tablet está ligado e conectado; o sistema continua tentando.`,
    );
    // A tela da mesma unidade: o mesmo nome.
    const tela = await cadastrarEstacao(db, gerente, { nome: `Tela M ${sufixo}` });
    await sql`UPDATE estacao SET unidade_id = ${u} WHERE id = ${tela.id}`.execute(db);
    expect((await filaDaEstacao(db, tela.token)).map((x) => x.rotulo)).toEqual(["Mesa 21", "Mesa 9 (Mesão)", "Balcão", "Retirada"]);
  });

  it("ticket que nunca foi oferecido (worker parado) também alerta; alertas novos da unidade em 5 min entram no mesmo aviso", async () => {
    const u = await outraUnidade("Filial A");
    const [t1] = await ticketsNaUnidade(u, 1, false);
    await repetirEAlertar(db, { agora: mais(await criadoEm(t1!), ALERTAR_DEPOIS_S + 1) });
    const [t2] = await ticketsNaUnidade(u, 1, false);
    await repetirEAlertar(db, { agora: mais(await criadoEm(t2!), ALERTAR_DEPOIS_S + 1) });
    const r = await sql<{ ticket_id: number; aviso_id: string }>`SELECT ticket_id, aviso_id::text FROM producao_ticket_alerta WHERE ticket_id IN (${t1}, ${t2})`.execute(db);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]!.aviso_id).toBe(r.rows[1]!.aviso_id);
    expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM aviso WHERE unidade_id = ${u} AND tipo = ${TIPO_DO_ALERTA}`)).toBe(1);
    // Alguém viu o aviso: o próximo atrasado ganha aviso novo.
    await sql`INSERT INTO aviso_destino (aviso_id, usuario_id, cargo, visto_em) VALUES (${r.rows[0]!.aviso_id}::bigint, ${gerente.usuarioId}, 'gerente_geral', now())`.execute(db);
    const [t3] = await ticketsNaUnidade(u, 1, false);
    await repetirEAlertar(db, { agora: mais(await criadoEm(t3!), ALERTAR_DEPOIS_S + 1) });
    expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM aviso WHERE unidade_id = ${u} AND tipo = ${TIPO_DO_ALERTA}`)).toBe(2);
    // Sem oferta não há repetição (quem oferece primeiro é a outbox).
    expect(await envios(t1!)).toEqual([]);
  });

  it("muitos pendentes noutra unidade não seguram o alerta e a repetição desta (lotes até acabar)", async () => {
    const u = await outraUnidade("Filial B");
    const muitos = await ticketsNaUnidade(u, 450, true);
    const r = await enviarPedido();
    await entregarOutbox(db);
    const agora = mais(await criadoEm(r.ids[r.ids.length - 1]!), ALERTAR_DEPOIS_S + 1);
    await repetirEAlertar(db, { agora });
    for (const id of r.ids) {
      expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM producao_ticket_alerta WHERE ticket_id = ${id}`)).toBe(1);
      expect((await envios(id)).length).toBeGreaterThanOrEqual(2);
    }
    expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM producao_ticket_alerta WHERE ticket_id = ANY(${muitos}::int[])`)).toBe(450);
    expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM producao_ticket_envio WHERE ticket_id = ANY(${muitos}::int[]) AND tentativa = 2`)).toBe(450);
    // O aviso de cada unidade fica na sua unidade.
    const a = await sql<{ unidade_id: number }>`SELECT DISTINCT v.unidade_id FROM producao_ticket_alerta x JOIN aviso v ON v.id = x.aviso_id WHERE x.ticket_id = ANY(${muitos}::int[])`.execute(db);
    expect(a.rows).toEqual([{ unidade_id: u }]);
  });

  it("repetição: intervalo dobra até 5 minutos e para em 8 ofertas; ticket fora da janela de 12 h não volta", async () => {
    const u = await outraUnidade("Filial C");
    const [t] = await ticketsNaUnidade(u, 1, true);
    let ultima = (await envios(t!))[0]!.em;
    const esperas: number[] = [];
    for (let i = 2; i <= OFERTAS_NO_MAXIMO; i++) {
      const espera = Math.min(10 * 2 ** (i - 2), 300);
      await repetirEAlertar(db, { agora: mais(ultima, espera - 1) });
      expect(await envios(t!), `oferta ${i} antes da hora`).toHaveLength(i - 1);
      // +1 ms: o banco guarda microssegundos e a data do JavaScript, milissegundos.
      await repetirEAlertar(db, { agora: mais(ultima, espera + 0.001) });
      const lista = await envios(t!);
      expect(lista, `oferta ${i}`).toHaveLength(i);
      esperas.push(Math.round((new Date(lista[i - 1]!.em).getTime() - new Date(ultima).getTime()) / 1000));
      ultima = lista[i - 1]!.em;
    }
    expect(esperas).toEqual([10, 20, 40, 80, 160, 300, 300]);
    await repetirEAlertar(db, { agora: mais(ultima, 3600) });
    expect(await envios(t!)).toHaveLength(OFERTAS_NO_MAXIMO);
    // Ainda na fila gravada da tela? Só da unidade dela: aqui, outra unidade, então confere direto a janela.
    const [velho] = await ticketsNaUnidade(u, 1, true);
    await repetirEAlertar(db, { agora: mais(await criadoEm(velho!), 13 * 3600) });
    expect(await envios(velho!)).toHaveLength(1);
    expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM producao_ticket_alerta WHERE ticket_id = ${velho}`)).toBe(0);
  });

  it("evento de fora da janela de 12 h não é entregue (o worker que volta dias depois não despeja tickets velhos)", async () => {
    const r = await enviarPedido();
    await entregarOutbox(db, { agora: mais(await criadoEm(r.ids[0]!), 13 * 3600) });
    for (const id of r.ids) expect(await envios(id)).toEqual([]);
    await entregarOutbox(db);
    for (const id of r.ids) expect(await envios(id)).toHaveLength(1);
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

  it("evento com problema não segura os outros, volta na próxima vez e, depois de 5 erros, desiste e avisa", async () => {
    const r = await enviarPedido();
    await entregarOutbox(db);
    // Evento que aponta para um ticket que não existe (não acontece no sistema; simula uma falha).
    const ruim = (await sql<{ id: string }>`
      INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados)
      VALUES ('producao.ticket_criado', 'producao_ticket', ${`999999${n}`}, ${JSON.stringify({ pedidoId: r.pedidoId })}::jsonb) RETURNING id::text`.execute(db)).rows[0]!.id;
    const outro = await enviarPedido();
    const res = await entregarOutbox(db);
    expect(res).toMatchObject({ falhas: 1, desistidos: 0 });
    for (const id of outro.ids) expect(await envios(id)).toHaveLength(1);
    const tratado = () => sql<{ resultado: string }>`SELECT resultado FROM outbox_tratado WHERE evento_id = ${ruim}::bigint`.execute(db);
    expect((await tratado()).rows).toEqual([]);
    // Logo em seguida ainda não tenta de novo (espera 2 s, depois 4, 8, 16).
    expect(await entregarOutbox(db)).toMatchObject({ falhas: 0 });
    const depois = (seg: number) => entregarOutbox(db, { agora: mais(new Date(), seg) });
    for (let i = 2; i < FALHAS_NO_MAXIMO; i++) expect(await depois(60 * i)).toMatchObject({ falhas: 1, desistidos: 0 });
    expect(await depois(60 * FALHAS_NO_MAXIMO)).toMatchObject({ falhas: 1, desistidos: 1 });
    expect((await tratado()).rows).toEqual([{ resultado: "falhou" }]);
    expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM outbox_falha WHERE evento_id = ${ruim}::bigint`)).toBe(FALHAS_NO_MAXIMO);
    const aviso = await db.selectFrom("aviso").selectAll().where("tipo", "=", TIPO_DA_DESISTENCIA).where((eb) => eb(sql`dados->>'eventoId'`, "=", ruim)).executeTakeFirstOrThrow();
    expect(aviso).toMatchObject({ prioridade: "urgente", unidade_id: gerente.unidadeId });
    expect(aviso.texto).toContain(`pedido ${r.pedidoId}`);
    // Desistiu: não tenta mais.
    expect(await depois(3600)).toMatchObject({ falhas: 0 });
  });
});

describe("a tela (token da estação)", () => {
  it("cada tela tem a sua fila: o que uma confirmou ainda aparece para a outra", async () => {
    const r = await enviarPedido();
    await confirmarTicketsRecebidos(db, tela1.token, { ticketIds: r.ids });
    const f1 = (await filaDaEstacao(db, tela1.token)).map((t) => t.id);
    expect(f1).not.toEqual(expect.arrayContaining([r.ids[0]]));
    // A fila vem do mais antigo, 200 por vez. Os outros arquivos de teste (no mesmo banco, ao mesmo
    // tempo) podem ter deixado mais de 200 tickets na unidade: a tela 2 confirma os mais antigos, como
    // faria ao voltar, até chegar ao deste pedido.
    let t: Awaited<ReturnType<typeof filaDaEstacao>>[number] | undefined;
    for (let volta = 0; volta < 20 && !t; volta++) {
      const f2 = await filaDaEstacao(db, tela2.token);
      t = f2.find((x) => x.id === r.ids[0]);
      const antigos = f2.filter((x) => x.id < r.ids[0]!).map((x) => x.id);
      if (!t && antigos.length) await confirmarTicketsRecebidos(db, tela2.token, { ticketIds: antigos.slice(0, 200) });
      else if (!t) break;
    }
    t = t!;
    expect(t).toMatchObject({ pedidoId: r.pedidoId, rotulo: "Balcão" });
    expect(t.itens.length).toBeGreaterThan(0);
  });

  it("recusa aparelho sem cadastro, revogado e lista inválida; ignora ticket de outra unidade", async () => {
    expect((await erroDe(filaDaEstacao(db, "token-que-nao-existe"))).codigo).toBe("nao_autenticado");
    expect((await erroDe(confirmarTicketsRecebidos(db, null, { ticketIds: [1] }))).codigo).toBe("nao_autenticado");
    for (const dados of [{}, { ticketIds: [] }, { ticketIds: ["1"] }, { ticketIds: [0] }, { ticketIds: Array.from({ length: 201 }, (_, i) => i + 1) }])
      expect((await erroDe(confirmarTicketsRecebidos(db, tela1.token, dados))).codigo).toBe("dados_invalidos");
    // Ticket de outra unidade: não confirma (responde como se não existisse).
    const [ticket] = await ticketsNaUnidade(await outraUnidade("Filial E"), 1, false);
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
      sql`TRUNCATE outbox_falha`,
      sql`DELETE FROM outbox_tratado WHERE evento_id = (SELECT id FROM outbox_evento WHERE agregado_id = ${String(r.ids[0])} AND tipo = 'producao.ticket_criado')`,
      sql`TRUNCATE producao_ticket_alerta`,
    ])
      await expect(q.execute(db)).rejects.toThrow();
  });
});
