/**
 * Senha do dia no pedido do BALCÃO (ideia 28, PR 1; decisão 0066, H154 a H160; migração 0155), contra PostgreSQL real, com os
 * papéis de verdade (o envio do balcão e o aviso do Pix pela gestão no `erp_app`, o totem pelo `erp_totem`, a loja online pelo
 * `erp_loja`), só dados fictícios:
 *  - quem ganha (D2): o balcão e a retirada lançados pela equipe, no PRIMEIRO envio à cozinha (D1), na mesma sequência do
 *    totem e do app; a mesa, o delivery e o iFood não; o pedido aberto antes da 0155 não ganha senha atrasada;
 *  - totem, app e balcão juntos (60 pedidos em 10 conexões): 60 senhas distintas, sem buraco;
 *  - uma vez por pedido (D3): envio repetido (junto e depois), a 2ª rodada e o envio por partes ficam com a mesma senha; a
 *    baixa e os tickets, uma vez por rodada (RC-01);
 *  - não pula número: falta de saldo, liberação recusada, ROLLBACK e cancelado antes do envio não gastam; a liberação aceita
 *    pega o número seguinte; o cancelado depois do envio fica com a dele;
 *  - a virada da meia-noite no fuso da loja, pelo caminho inteiro do envio;
 *  - a ordem das travas: com a senha do balcão presa, o totem e o app da mesma unidade esperam o COMMIT; a mesa e o delivery não;
 *    a trava do Clube pega depois do envio do balcão não entra em impasse com a confirmação que pega o Clube e depois a senha;
 *  - onde aparece: a cozinha, o histórico e as senhas do dia para a TV (origem "balcao", sem o nome).
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  abrirPedido,
  buscarPedidos,
  cadastrarTotem,
  desistirDoPedido,
  enviarRodada,
  enviarRodadaNaTrx,
  hashToken,
  lancarItem,
  MESAS_DA_LOJA,
  pagarNoTotem,
  pagarPedidoOnline,
  painelDaProducao,
  parearTotem,
  ProvedorPixSimulado,
  registrarEntrada,
  registrarRetiradaDoIfood,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  senhaDoPedido,
  senhasDoDiaNoPainel,
  SENHA_DE_TESTE,
  tratarAvisoPix,
  tratarPagamentoOnlineNaTrx,
  type Ator,
  type TotemNoServidor,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, bancoDoTotem, prepararDados, telefoneDeTeste, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let lojaDb: Banco;
let totemDb: Banco;
/** Conexões da gestão (erp_app): o envio do balcão e o aviso do Pix chegam pelas rotas da gestão. */
const gestao: Banco[] = [];
let gerente: Ator;
let atendente: Ator;
let cat: number;
let chapa: number;
let semFicha: number;
let bairro: number;
let pix: ProvedorPixSimulado;
let pixDaLoja: ProvedorPixSimulado;
let pixDoTotem: ProvedorPixSimulado;
let totem: TotemNoServidor;
/** A unidade da equipe (a do atendente, do totem e da loja online desta semente). */
let unidade: number;
let fusoOriginal: string | null = null;
const devolverOFuso = async () => {
  if (fusoOriginal !== null) await sql`UPDATE unidade SET fuso_horario = ${fusoOriginal} WHERE id = ${unidade}`.execute(db);
};
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
let ips = 0;
const ip = () => `10.90.${(ips >> 8) & 255}.${ips++ & 255}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const esperar = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** Pedidos da equipe do teste (encerrados no fim de cada um: as telas leem os abertos da loja; a mesa fica livre). */
const criados: number[] = [];

type Aviso = Awaited<ReturnType<ProvedorPixSimulado["pagar"]>>["aviso"];
type Cobrado = { pedidoId: number; cobrancaId: number; txid: string };
type DaEquipe = { pedidoId: number; rodadaId: number };

async function novoTotem(): Promise<TotemNoServidor> {
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gerente, { nome: nome("Totem Balcão0155") });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: ip() });
  return { ...r.totem, tokenResumo: hashToken(r.token) };
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  lojaDb = await bancoDaLoja(db);
  totemDb = await bancoDoTotem(db);
  // As permissões dos papéis (bancoDoPapel) e 10 conexões da gestão com 2 cada: o PostgreSQL das sessões é compartilhado e
  // tem 100 conexões no total (com 4 cada, outra suíte rodando junto já esgotou o limite: "too many clients").
  await (await bancoDoPapel(db, "erp_app")).destroy();
  const doApp = new URL(urlDoBancoDeTeste());
  doApp.searchParams.set("options", "-c role=erp_app -c plan_cache_mode=force_generic_plan");
  for (let i = 0; i < 10; i++) gestao.push(criarBanco(doApp.href, 2));
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  unidade = atendente.unidadeId!;
  cat = (await salvarCategoria(db, gerente, { nome: nome("Categoria Balcão0155") })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: nome("Chapa Balcão0155"), area: "cozinha" })).id;
  semFicha = (await salvarProduto(db, gerente, { nome: nome("Café Balcão0155"), categoriaId: cat, precoCentavos: 800, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  const nomeDoBairro = nome("Bairro Balcão0155");
  bairro = (await salvarBairroDaLojaOnline(db, gerente, { nome: nomeDoBairro, taxaCentavos: 500, minutosEntrega: 15 })).bairros.find((x) => x.nome === nomeDoBairro)!.id;
  pix = new ProvedorPixSimulado(db);
  pixDaLoja = new ProvedorPixSimulado(lojaDb);
  pixDoTotem = new ProvedorPixSimulado(totemDb);
  totem = await novoTotem();
  expect(totem.unidadeId).toBe(unidade);
  const f = (await sql<{ f: string }>`SELECT fuso_horario AS f FROM unidade WHERE id = ${unidade}`.execute(db)).rows[0]!.f;
  fusoOriginal = f.startsWith("TBB") ? "America/Sao_Paulo" : f;
}, 120_000);
/** Encerra os pedidos da equipe de cada teste (a mesa fica livre para o próximo). */
async function encerrarOsCriados() {
  if (criados.length)
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT p.id, 'cancelado', ${gerente.usuarioId} FROM pedido p WHERE p.id = ANY(${criados}::int[])
      ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  criados.length = 0;
}
afterEach(encerrarOsCriados);
afterAll(async () => {
  await devolverOFuso();
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await encerrarOsCriados();
  for (const g of gestao) await g.destroy();
  await totemDb.destroy();
  await lojaDb.destroy();
  await db.destroy();
});

/** Um ingrediente só deste prato, com `estoque` gramas em uso (0: sem saldo), e o prato com ficha de 1 g. */
async function pratoComFicha(estoque = 1000): Promise<{ produtoId: number; ingredienteId: number }> {
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne Balcão0155"), unidadeBase: "g", area: "cozinha" })).id;
  if (estoque > 0) await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: String(estoque), local: "em_uso", valorCentavos: 1000 }] });
  const id = (await salvarProduto(db, gerente, { nome: nome("Burger Balcão0155"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  return { produtoId: id, ingredienteId: carne };
}

/** Um pedido da equipe (balcão, retirada ou mesa) com um item lançado: a rodada aberta. */
async function daEquipe(tipo: "balcao" | "retirada" | "mesa" = "balcao", produtoId = semFicha): Promise<DaEquipe> {
  const abrir = tipo === "mesa" ? { tipo, mesa: await mesaLivre() } : { tipo, nome: "Cliente Balcão" };
  const pedidoId = (await abrirPedido(db, atendente, abrir)).pedidoId;
  criados.push(pedidoId);
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 });
  return { pedidoId, rodadaId };
}
/** Uma mesa do mapa da loja sem pedido aberto (uma por pedido aberto). */
async function mesaLivre(): Promise<string> {
  const abertas = new Set(
    (
      await sql<{ mesa: string }>`SELECT p.mesa FROM pedido p WHERE p.unidade_id = ${unidade} AND p.mesa IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db)
    ).rows.map((x) => x.mesa),
  );
  const livre = [...MESAS_DA_LOJA].reverse().find((m) => !abertas.has(m.codigo));
  expect(livre).toBeDefined();
  return livre!.codigo;
}
/** O envio de verdade (a rota da gestão, no papel dela). */
const enviar = (x: DaEquipe, i = 0, extra: Record<string, unknown> = {}) => enviarRodada(gestao[i % gestao.length]!, atendente, { ...x, ...extra });

/** Um pedido do totem com o Pix aguardando (o "Pagar" de verdade, pelo papel do totem). */
async function pedidoDoTotem(t: TotemNoServidor = totem): Promise<Cobrado> {
  const cob = await pagarNoTotem(
    totemDb,
    t,
    { chave: `s0155-t-${randomUUID()}`, modo: "aqui", itens: [{ produtoId: (await pratoComFicha()).produtoId, quantidade: 1 }], nome: "Ana Souza", totalVistoCentavos: 2500 },
    pixDoTotem,
  );
  const x = (
    await sql<{ pedido: number; txid: string }>`SELECT o.pedido_id AS pedido, lp.txid FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${cob.cobrancaId}`.execute(db)
  ).rows[0]!;
  return { pedidoId: x.pedido, cobrancaId: cob.cobrancaId, txid: x.txid };
}
/** Um pedido do APP (a loja online, pelo papel dela) por Pix, com a cobrança aguardando: para retirar ou para entregar. */
async function pedidoDoApp(receber: "retirada" | "entrega" = "retirada"): Promise<Cobrado> {
  const tel = telefoneDeTeste();
  const entrega = receber === "entrega" ? { bairroId: bairro, endereco: { rua: "Rua do App", numero: "12" } } : {};
  await pagarPedidoOnline(
    lojaDb,
    {
      chave: `s0155-a-${randomUUID()}`,
      receber,
      ...entrega,
      itens: [{ produtoId: (await pratoComFicha()).produtoId, quantidade: 1 }],
      cliente: { nome: "Bruno Lima", telefone: tel },
      forma: "pix",
      totalVistoCentavos: receber === "entrega" ? 3000 : 2500,
    },
    { contaId: null, ip: ip() },
    pixDaLoja,
  );
  const x = (
    await sql<{ pedido: number; cobranca: number; txid: string }>`SELECT o.pedido_id AS pedido, lp.id AS cobranca, lp.txid FROM loja_pedido o JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id
      JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE k.telefone = ${tel} ORDER BY o.id DESC LIMIT 1`.execute(db)
  ).rows[0]!;
  return { pedidoId: x.pedido, cobrancaId: x.cobranca, txid: x.txid };
}
const avisoDe = async (c: { txid: string }): Promise<Aviso> => (await pix.pagar(c.txid)).aviso;
const tratar = (aviso: Aviso, i = 0) => tratarAvisoPix(gestao[i % gestao.length]!, pix, aviso);

const senhas = async (pedidos: number[]) =>
  (
    await sql<{ pedido_id: number; unidade_id: number; dia: string; numero: number; rodada_id: number }>`
    SELECT pedido_id, unidade_id, to_char(dia, 'YYYY-MM-DD') AS dia, numero, rodada_id FROM pedido_senha WHERE pedido_id = ANY(${pedidos}::int[]) ORDER BY numero`.execute(db)
  ).rows;
/** O contador de hoje da unidade (no fuso dela). */
const contadorDeHoje = async () =>
  (
    await sql<{ ultima: number | null }>`SELECT (SELECT c.ultima FROM pedido_senha_dia c WHERE c.unidade_id = u.id AND c.dia = (now() AT TIME ZONE u.fuso_horario)::date) AS ultima
      FROM unidade u WHERE u.id = ${unidade}`.execute(db)
  ).rows[0]!.ultima ?? 0;
const contador = async (dia: string) =>
  (await sql<{ ultima: number }>`SELECT ultima FROM pedido_senha_dia WHERE unidade_id = ${unidade} AND dia = ${dia}::date`.execute(db)).rows[0]?.ultima ?? 0;
/** Os números de um dia da unidade: sem repetição e sem buraco, de 1 até a última (o contador). */
async function semBuraco(dia: string) {
  const r = (await sql<{ numero: number }>`SELECT numero FROM pedido_senha WHERE unidade_id = ${unidade} AND dia = ${dia}::date ORDER BY numero`.execute(db)).rows.map((x) => x.numero);
  expect(r).toEqual(Array.from({ length: r.length }, (_, i) => i + 1));
  expect(await contador(dia)).toBe(r.length);
}
const hojeNaLoja = async () => (await sql<{ d: string }>`SELECT to_char(now() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${unidade}`.execute(db)).rows[0]!.d;
const erros = (r: PromiseSettledResult<unknown>[]) => r.filter((x) => x.status === "rejected").map((x) => String((x as PromiseRejectedResult).reason));
const mensagem = async (p: Promise<unknown>) => {
  try {
    await p;
    return "sem erro";
  } catch (e) {
    return String(e);
  }
};

describe("quem ganha (D1, D2; H154, H155, H157)", () => {
  it("balcão e retirada da equipe: a senha nasce no 1º envio à cozinha, na sequência do dia; com o item lançado, ainda nada", async () => {
    const b = await daEquipe("balcao");
    const r = await daEquipe("retirada");
    const antes = await contadorDeHoje();
    expect(await senhaDoPedido(db, b.pedidoId)).toBeNull();
    expect((await enviar(b)).repetido).toBe(false);
    expect((await enviar(r, 1)).repetido).toBe(false);
    const s = await senhas([b.pedidoId, r.pedidoId]);
    expect(s.map((x) => [x.pedido_id, x.numero])).toEqual([
      [b.pedidoId, antes + 1],
      [r.pedidoId, antes + 2],
    ]);
    // A rodada que deu a senha é a do envio; o dia, o de hoje na loja.
    expect(s.map((x) => x.rodada_id)).toEqual([b.rodadaId, r.rodadaId]);
    expect(s.every((x) => x.dia === s[0]!.dia && x.unidade_id === unidade)).toBe(true);
    expect(await contadorDeHoje()).toBe(antes + 2);
  });

  it("a mesa, o delivery e o iFood não ganham: o contador não anda", async () => {
    const mesa = await daEquipe("mesa");
    const delivery = await pedidoDoApp("entrega");
    const aviso = await avisoDe(delivery);
    const antes = await contadorDeHoje();
    await enviar(mesa);
    expect((await tratar(aviso)).resultados).toEqual(["pago"]);
    // O iFood não vira pedido neste sistema: só o registro de quem retirou (0109).
    await registrarRetiradaDoIfood(db, gerente, { codigo: "IF-0155", entregador: "Motoboy Teste", chave: randomUUID() });
    expect(await senhas([mesa.pedidoId, delivery.pedidoId])).toEqual([]);
    expect(await contadorDeHoje()).toBe(antes);
    // Os dois foram para a cozinha (a mesa com o ticket, o delivery pago e com a baixa), só sem senha.
    const enviadas = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada WHERE pedido_id IN (${mesa.pedidoId}, ${delivery.pedidoId}) AND estado = 'enviada'`.execute(db)).rows[0]!.n;
    expect(enviadas).toBe(2);
  }, 60_000);

  it("o totem e o app continuam com os gatilhos de hoje: um número cada, na confirmação, entre os do balcão", async () => {
    const t = await pedidoDoTotem(await novoTotem());
    const a = await pedidoDoApp();
    const b1 = await daEquipe();
    const b2 = await daEquipe("retirada");
    const avisoT = await avisoDe(t);
    const avisoA = await avisoDe(a);
    const antes = await contadorDeHoje();
    await enviar(b1);
    expect((await tratar(avisoT)).resultados).toEqual(["pago"]);
    expect((await tratar(avisoA, 1)).resultados).toEqual(["pago"]);
    await enviar(b2);
    const s = await senhas([t, a, b1, b2].map((x) => x.pedidoId));
    expect(s.map((x) => x.pedido_id)).toEqual([b1.pedidoId, t.pedidoId, a.pedidoId, b2.pedidoId]);
    expect(s.map((x) => x.numero)).toEqual([antes + 1, antes + 2, antes + 3, antes + 4]);
    expect(await contadorDeHoje()).toBe(antes + 4);
  }, 60_000);

  it("B1: o totem e o app ganham pelo gatilho da COBRANÇA, não pelo da rodada: rodada enviada e cobrança não paga, o contador não anda", async () => {
    // Na confirmação, a rodada vira 'enviada' ANTES de a cobrança virar 'pago' (loja-pagamento.ts), e os adiados disparam na
    // ordem dos eventos: se o gatilho da rodada desse a senha ao totem, o contador viria antes do Clube (40P01 com o app da
    // mesma conta; o teste com a conta está em totem-conta-pontos.teste.ts). Aqui, o gatilho da rodada disparado sozinho.
    const t = await pedidoDoTotem(await novoTotem());
    const a = await pedidoDoApp();
    for (const x of [t, a]) {
      const antes = await contadorDeHoje();
      const dentro = await db
        .transaction()
        .execute(async (trx) => {
          await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${atendente.usuarioId}, enviada_em = clock_timestamp() WHERE pedido_id = ${x.pedidoId}`.execute(trx);
          await sql`SET CONSTRAINTS ultima_trava_senha_do_balcao IMMEDIATE`.execute(trx);
          const r = (
            await sql<{ senha: number | null; ultima: number | null; pago: boolean }>`SELECT (SELECT numero FROM pedido_senha WHERE pedido_id = ${x.pedidoId}) AS senha,
              (SELECT c.ultima FROM pedido_senha_dia c JOIN unidade u ON u.id = c.unidade_id WHERE c.unidade_id = ${unidade} AND c.dia = (now() AT TIME ZONE u.fuso_horario)::date) AS ultima,
              EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.id = ${x.cobrancaId} AND lp.estado = 'pago') AS pago`.execute(trx)
          ).rows[0]!;
          throw new Error(JSON.stringify(r));
        })
        .catch((e: unknown) => JSON.parse((e as Error).message) as { senha: number | null; ultima: number | null; pago: boolean });
      expect(dentro).toEqual({ senha: null, ultima: antes === 0 ? null : antes, pago: false });
    }
    // E a confirmação de verdade dá a senha uma vez, pelo gatilho da cobrança.
    const antes = await contadorDeHoje();
    for (const [i, x] of [t, a].entries()) expect((await tratar(await avisoDe(x), i)).resultados).toEqual(["pago"]);
    expect((await senhas([t.pedidoId, a.pedidoId])).map((x) => x.numero)).toEqual([antes + 1, antes + 2]);
  }, 60_000);

  it("o pedido do balcão aberto ANTES da migração e enviado depois não ganha senha atrasada (H157); o aberto depois, sim", async () => {
    const aplicada = (await sql<{ em: string }>`SELECT aplicada_em::text AS em FROM migracao_aplicada WHERE versao = '0155'`.execute(db)).rows[0]!.em;
    const velho = (
      await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por, aberto_em)
        VALUES (${unidade}, 'balcao', 'Cliente Teste', 'loja', ${atendente.usuarioId}, ${aplicada}::timestamptz - interval '1 second') RETURNING id`.execute(db)
    ).rows[0]!.id;
    criados.push(velho);
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId: velho, produtoId: semFicha, quantidade: 1 });
    const novo = await daEquipe();
    const antes = await contadorDeHoje();
    const r = await enviar({ pedidoId: velho, rodadaId });
    // Foi para a cozinha (o ticket), sem senha e sem gastar número.
    expect(r.tickets.length).toBeGreaterThan(0);
    expect(await senhas([velho])).toEqual([]);
    expect(await contadorDeHoje()).toBe(antes);
    await enviar(novo);
    expect((await senhas([novo.pedidoId]))[0]!.numero).toBe(antes + 1);
  });
});

describe("totem, app e balcão juntos", () => {
  it("20 do totem, 20 do app para retirar e 20 do balcão ao mesmo tempo (10 conexões), com 5 deliveries e 5 mesas: 60 senhas distintas, sem buraco", async () => {
    const totens: Cobrado[] = [];
    for (let i = 0; i < 20; i++) totens.push(await pedidoDoTotem(await novoTotem()));
    const apps: Cobrado[] = [];
    for (let i = 0; i < 20; i++) apps.push(await pedidoDoApp());
    const deliveries: Cobrado[] = [];
    for (let i = 0; i < 5; i++) deliveries.push(await pedidoDoApp("entrega"));
    const balcoes: DaEquipe[] = [];
    for (let i = 0; i < 20; i++) balcoes.push(await daEquipe(i % 2 ? "retirada" : "balcao"));
    const mesas: DaEquipe[] = [];
    for (let i = 0; i < 5; i++) mesas.push(await daEquipe("mesa"));
    const avisos = await Promise.all([...totens, ...apps, ...deliveries].map(avisoDe));
    const antes = await contadorDeHoje();
    const dia = await hojeNaLoja();
    const inicio = Date.now();
    const r = await Promise.allSettled([
      ...avisos.map((a, i) => tratar(a, i)),
      ...balcoes.map((x, i) => enviar(x, i + 5)),
      ...mesas.map((x, i) => enviar(x, i + 3)),
    ]);
    const ms = Date.now() - inicio;
    expect(erros(r)).toEqual([]);
    const s = await senhas([...totens, ...apps, ...balcoes].map((x) => x.pedidoId));
    expect(s).toHaveLength(60);
    expect(new Set(s.map((x) => x.numero)).size).toBe(60);
    // Sem buraco: exatamente os 60 números seguintes ao de antes, e o contador andou 60.
    expect(s.map((x) => x.numero)).toEqual(Array.from({ length: 60 }, (_, i) => antes + 1 + i));
    expect(await contadorDeHoje()).toBe(antes + 60);
    await semBuraco(dia);
    expect(await senhas([...deliveries, ...mesas].map((x) => x.pedidoId))).toEqual([]);
    console.info(`totem, app e balcão juntos (70 envios e confirmações, 10 conexões): ${ms} ms`);
    expect(ms).toBeLessThan(60_000);
  }, 300_000);
});

describe("uma vez por pedido (D3, H156; RC-01)", () => {
  it("envio repetido (5 juntos e depois) e a 2ª rodada: a mesma senha; a baixa e os tickets, uma vez por rodada", async () => {
    const prato = await pratoComFicha();
    const x = await daEquipe("balcao", prato.produtoId);
    const antes = await contadorDeHoje();
    const r = await Promise.all(Array.from({ length: 5 }, (_, i) => enviar(x, i)));
    expect(r.filter((y) => !y.repetido)).toHaveLength(1);
    expect((await enviar(x)).repetido).toBe(true);
    const s0 = await senhas([x.pedidoId]);
    expect(s0.map((y) => [y.numero, y.rodada_id])).toEqual([[antes + 1, x.rodadaId]]);
    expect(await contadorDeHoje()).toBe(antes + 1);
    // A 2ª rodada (mais um item, depois): vai à cozinha com a MESMA senha, sem gastar número.
    const segunda = await lancarItem(db, atendente, { pedidoId: x.pedidoId, produtoId: prato.produtoId, quantidade: 1 });
    expect(segunda.rodadaId).not.toBe(x.rodadaId);
    await Promise.all([enviar({ pedidoId: x.pedidoId, rodadaId: segunda.rodadaId }), enviar({ pedidoId: x.pedidoId, rodadaId: segunda.rodadaId }, 1)]);
    expect(await senhas([x.pedidoId])).toEqual(s0);
    expect(await contadorDeHoje()).toBe(antes + 1);
    // RC-01: uma baixa e um ticket por rodada (duas rodadas, 1 g cada), apesar dos reenvios.
    const baixas = (
      await sql<{ rodadas: number; movimentos: number; tickets: number }>`SELECT count(DISTINCT r.id)::int AS rodadas, count(DISTINCT r.movimento_id)::int AS movimentos,
        (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada y ON y.id = t.rodada_id WHERE y.pedido_id = ${x.pedidoId}) AS tickets
        FROM pedido_rodada r WHERE r.pedido_id = ${x.pedidoId} AND r.estado = 'enviada'`.execute(db)
    ).rows[0]!;
    expect(baixas).toEqual({ rodadas: 2, movimentos: 2, tickets: 2 });
    const doPedido = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(x.pedidoId)}`.execute(db)).rows[0]!.n;
    expect(doPedido).toBe(2);
    const saldo = (
      await sql<{ q: string }>`SELECT coalesce(sum(s.quantidade), 0)::text AS q FROM estoque_saldo s JOIN estoque_item e ON e.id = s.item_id WHERE e.ingrediente_id = ${prato.ingredienteId}`.execute(db)
    ).rows[0]!.q;
    expect(Number(saldo)).toBe(998);
  });

  it("envio por partes: a parte que vai primeiro dá a senha; a que fica para depois (a rodada seguinte) vai com ela", async () => {
    const x = await daEquipe();
    const outro = await lancarItem(db, atendente, { pedidoId: x.pedidoId, produtoId: semFicha, quantidade: 2 });
    expect(outro.rodadaId).toBe(x.rodadaId);
    const primeiro = (await sql<{ id: number }>`SELECT min(id)::int AS id FROM pedido_item WHERE rodada_id = ${x.rodadaId}`.execute(db)).rows[0]!.id;
    const antes = await contadorDeHoje();
    await enviar(x, 0, { itens: [primeiro] });
    const s0 = await senhas([x.pedidoId]);
    expect(s0.map((y) => [y.numero, y.rodada_id])).toEqual([[antes + 1, x.rodadaId]]);
    const seguinte = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${x.pedidoId} AND estado <> 'enviada'`.execute(db)).rows[0]!.id;
    await enviar({ pedidoId: x.pedidoId, rodadaId: seguinte }, 2);
    expect(await senhas([x.pedidoId])).toEqual(s0);
    expect(await contadorDeHoje()).toBe(antes + 1);
  });

  it("cancelado antes do envio não gasta número; o cancelado depois do envio fica com a senha e o próximo pega a seguinte", async () => {
    const desistiu = await daEquipe();
    const antes = await contadorDeHoje();
    await desistirDoPedido(db, atendente, { pedidoId: desistiu.pedidoId });
    expect(await mensagem(enviar(desistiu))).not.toBe("sem erro");
    expect(await senhas([desistiu.pedidoId])).toEqual([]);
    expect(await contadorDeHoje()).toBe(antes);
    const b2 = await daEquipe();
    await enviar(b2);
    const s2 = (await senhaDoPedido(db, b2.pedidoId))!;
    expect(s2.numero).toBe(antes + 1);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${b2.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
    const b3 = await daEquipe();
    await enviar(b3);
    expect((await senhaDoPedido(db, b3.pedidoId))!.numero).toBe(antes + 2);
    expect(await senhaDoPedido(db, b2.pedidoId)).toEqual(s2);
  });
});

describe("não pula número (H61)", () => {
  it("falta de saldo, liberação recusada e ROLLBACK não gastam; a liberação aceita (venda sem saldo) pega o número seguinte", async () => {
    const semSaldo = await pratoComFicha(0);
    const x = await daEquipe("balcao", semSaldo.produtoId);
    const rodando = await daEquipe();
    const antes = await contadorDeHoje();
    const dia = await hojeNaLoja();
    // 1. Sem saldo: recusado (sem a liberação).
    expect(await mensagem(enviar(x))).toMatch(/Não dá para enviar/);
    // 2. A liberação com a senha errada: recusada.
    expect(await mensagem(enviar(x, 1, { liberacao: { login: "supervisor", senha: "senha-errada-0155" } }))).toMatch(/incorretos/);
    // 3. Um envio inteiro (com a senha já dada dentro da transação: os adiados disparados agora) desfeito.
    const dentro = await db
      .transaction()
      .execute(async (trx) => {
        await enviarRodadaNaTrx(trx, { ...atendente, unidadeId: unidade }, rodando, null);
        await sql`SET CONSTRAINTS ALL IMMEDIATE`.execute(trx);
        const n = (await sql<{ n: number }>`SELECT numero AS n FROM pedido_senha WHERE pedido_id = ${rodando.pedidoId}`.execute(trx)).rows[0]?.n;
        throw new Error(`desfaz ${n}`);
      })
      .catch((e: unknown) => String(e));
    expect(dentro).toContain(`desfaz ${antes + 1}`);
    expect(await senhas([x.pedidoId, rodando.pedidoId])).toEqual([]);
    expect(await contadorDeHoje()).toBe(antes);
    // 4. A liberação aceita: vai à cozinha sem saldo, com o número seguinte; depois, o envio desfeito vai de verdade.
    await enviar(x, 2, { liberacao: { login: "supervisor", senha: SENHA_DE_TESTE } });
    await enviar(rodando, 3);
    expect((await senhas([x.pedidoId, rodando.pedidoId])).map((y) => [y.pedido_id, y.numero])).toEqual([
      [x.pedidoId, antes + 1],
      [rodando.pedidoId, antes + 2],
    ]);
    const liberada = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada_liberacao WHERE rodada_id = ${x.rodadaId}`.execute(db)).rows[0]!.n;
    expect(liberada).toBe(1);
    await semBuraco(dia);
  });
});

// ---------------------------------------------------------------- a meia-noite da loja, pelo caminho inteiro

/**
 * Só no teste: a unidade num fuso POSIX escolhido na hora (o PostgreSQL aceita "TBB+hh:mm:ss", oeste positivo), para o
 * relógio da loja marcar o instante que o teste quer, com o relógio de verdade do banco (como em senha-do-dia.teste.ts).
 */
async function fusoParaMarcar(segundosLocais: number): Promise<string> {
  const s = Number((await sql<{ s: number }>`SELECT extract(epoch FROM clock_timestamp())::float8 AS s`.execute(db)).rows[0]!.s) % 86400;
  const k = Math.round((((segundosLocais - s) % 86400) + 86400) % 86400) - 86400;
  const p = Math.abs(k);
  const dois = (x: number) => String(x).padStart(2, "0");
  return `TBB${k > 0 ? "-" : "+"}${dois(Math.floor(p / 3600))}:${dois(Math.floor((p % 3600) / 60))}:${dois(p % 60)}`;
}

describe("o dia da senha (H154)", () => {
  it("virada da meia-noite no fuso da loja: o enviado às 23h59 fica no dia; o lançado antes e enviado depois, no dia seguinte", async () => {
    // A loja marca 23h59min45s agora (a oeste: o dia de hoje da loja e o seguinte nunca passam do dia de hoje em UTC).
    const fuso = await fusoParaMarcar(86385);
    await sql`UPDATE unidade SET fuso_horario = ${fuso} WHERE id = ${unidade}`.execute(db);
    const seguinte = (await sql<{ d: string }>`SELECT to_char((clock_timestamp() AT TIME ZONE ${fuso})::date + 1, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
    const antesDoSeguinte = await contador(seguinte);
    let r: { a: { dia: string; hora: string }; bLancado: string; b: { dia: string; hora: string } };
    try {
      const inicio = Date.now();
      const a = await daEquipe();
      await enviar(a);
      const b = await daEquipe();
      const quando = async (pedidoId: number) =>
        (
          await sql<{ dia: string; hora: string }>`SELECT to_char(r.enviada_em AT TIME ZONE ${fuso}, 'YYYY-MM-DD') AS dia, to_char(r.enviada_em AT TIME ZONE ${fuso}, 'HH24:MI') AS hora
            FROM pedido_rodada r WHERE r.pedido_id = ${pedidoId} AND r.estado = 'enviada'`.execute(db)
        ).rows[0]!;
      const bLancado = (await sql<{ d: string }>`SELECT to_char(lancado_em AT TIME ZONE ${fuso}, 'YYYY-MM-DD HH24:MI') AS d FROM pedido_item WHERE rodada_id = ${b.rodadaId}`.execute(db)).rows[0]!.d;
      // Passa da meia-noite da loja (15 s depois do início, com folga).
      await esperar(Math.max(0, 16_500 - (Date.now() - inicio)));
      await enviar(b, 1);
      r = { a: await quando(a.pedidoId), bLancado, b: await quando(b.pedidoId) };
      const s = new Map((await senhas([a.pedidoId, b.pedidoId])).map((x) => [x.pedido_id, x]));
      expect(r.a.hora).toBe("23:59");
      expect(r.bLancado.endsWith("23:59")).toBe(true);
      expect(r.b.hora).toBe("00:00");
      expect(s.get(a.pedidoId)!.dia).toBe(r.a.dia);
      expect(s.get(b.pedidoId)!.dia).toBe(r.b.dia);
      expect(r.b.dia).toBe(seguinte);
      expect(r.b.dia > r.a.dia).toBe(true);
      // O contador do dia seguinte é outro (o mesmo dia de outro relógio pode já ter senhas de outros testes): o próximo dele.
      expect(s.get(b.pedidoId)!.numero).toBe(antesDoSeguinte + 1);
      await semBuraco(r.a.dia);
      await semBuraco(r.b.dia);
    } finally {
      await devolverOFuso();
    }
  }, 60_000);
});

// ---------------------------------------------------------------- a ordem das travas

describe("a ordem das travas (H158)", () => {
  it("com a senha de um envio do balcão presa: o totem e o app da mesma unidade esperam o COMMIT; a mesa e o delivery não", async () => {
    const b = await daEquipe();
    const mesa = await daEquipe("mesa");
    const t = await pedidoDoTotem(await novoTotem());
    const a = await pedidoDoApp();
    const d = await pedidoDoApp("entrega");
    const [avisoT, avisoA, avisoD] = await Promise.all([t, a, d].map(avisoDe));
    const tempos = { mesaMs: 0, deliveryMs: 0, totemFim: 0, appFim: 0, commit: 0 };
    let esperando: Promise<unknown>[] = [];
    await db.transaction().execute(async (trx) => {
      // O envio de verdade e os gatilhos adiados disparados agora, na ordem do COMMIT: a senha por último, presa até o fim.
      await enviarRodadaNaTrx(trx, { ...atendente, unidadeId: unidade }, b, null);
      await sql`SET CONSTRAINTS ALL IMMEDIATE`.execute(trx);
      let t0 = Date.now();
      await enviar(mesa, 1);
      tempos.mesaMs = Date.now() - t0;
      t0 = Date.now();
      expect((await tratar(avisoD!, 2)).resultados).toEqual(["pago"]);
      tempos.deliveryMs = Date.now() - t0;
      esperando = [
        tratar(avisoT!, 3).then((x) => ((tempos.totemFim = Date.now()), x)),
        tratar(avisoA!, 4).then((x) => ((tempos.appFim = Date.now()), x)),
      ];
      await esperar(800);
      expect([tempos.totemFim, tempos.appFim]).toEqual([0, 0]);
      tempos.commit = Date.now();
    });
    expect(((await Promise.all(esperando)) as { resultados: string[] }[]).map((x) => x.resultados)).toEqual([["pago"], ["pago"]]);
    console.info(`com a senha do balcão presa: mesa ${tempos.mesaMs} ms, delivery ${tempos.deliveryMs} ms; totem e app terminaram ${tempos.totemFim - tempos.commit} e ${tempos.appFim - tempos.commit} ms depois do COMMIT`);
    expect(tempos.mesaMs).toBeLessThan(2000);
    expect(tempos.deliveryMs).toBeLessThan(2000);
    expect(Math.min(tempos.totemFim, tempos.appFim)).toBeGreaterThanOrEqual(tempos.commit);
    const s = await senhas([b, t, a].map((x) => x.pedidoId));
    expect(s[0]!.pedido_id).toBe(b.pedidoId);
    expect(s.map((x) => x.numero)).toEqual([s[0]!.numero, s[0]!.numero + 1, s[0]!.numero + 2]);
    expect(await senhas([mesa.pedidoId, d.pedidoId])).toEqual([]);
  }, 120_000);

  it("a trava do Clube pega DEPOIS do envio do balcão (como a do Clube da mesa, 0112) contra a confirmação que pega o Clube e depois a senha: sem impasse (40P01)", async () => {
    const conta = 800_000 + Math.floor(Math.random() * 99_999);
    const trava = `clube_pontos:${conta}`;
    const b = await daEquipe();
    const t = await pedidoDoTotem(await novoTotem());
    const pago = (await pix.pagar(t.txid)).pagamento;
    let pegou = false;
    const r = await Promise.allSettled([
      // A confirmação: pega o Clube da conta (como loja_pagamento_ganha_pontos) e, no COMMIT, a senha.
      gestao[0]!.transaction().execute(async (trx) => {
        await sql`SELECT pg_advisory_xact_lock(hashtext(${trava}))`.execute(trx);
        pegou = true;
        expect((await tratarPagamentoOnlineNaTrx(trx, t.cobrancaId, pago)).desfecho).toBe("pago");
        await esperar(700);
      }),
      // O envio do balcão e, depois dele na mesma transação, a mesma trava do Clube.
      (async () => {
        while (!pegou) await esperar(10);
        await gestao[1]!.transaction().execute(async (trx) => {
          await enviarRodadaNaTrx(trx, { ...atendente, unidadeId: unidade }, b, null);
          await sql`SELECT pg_advisory_xact_lock(hashtext(${trava}))`.execute(trx);
        });
      })(),
    ]);
    expect(erros(r)).toEqual([]);
    const s = await senhas([t.pedidoId, b.pedidoId]);
    expect(s.map((x) => x.pedido_id)).toEqual([t.pedidoId, b.pedidoId]);
    expect(s[1]!.numero).toBe(s[0]!.numero + 1);
  }, 60_000);
});

describe("onde aparece", () => {
  it("cozinha, histórico e senhas do dia para a TV: o balcão com a origem 'balcao', sem o nome; a mesa fora; o terminado sai", async () => {
    const b = await daEquipe("balcao");
    const r = await daEquipe("retirada");
    const mesa = await daEquipe("mesa");
    for (const x of [b, r, mesa]) await enviar(x);
    const sb = (await senhaDoPedido(db, b.pedidoId))!;
    const sr = (await senhaDoPedido(db, r.pedidoId))!;
    const cartoes = (await painelDaProducao(db, gerente)).cartoes;
    expect(cartoes.filter((c) => c.pedidoId === b.pedidoId).every((c) => c.senha === sb.texto)).toBe(true);
    expect(cartoes.filter((c) => c.pedidoId === mesa.pedidoId).every((c) => c.senha === null)).toBe(true);
    expect((await buscarPedidos(db, gerente, { numero: b.pedidoId })).pedidos[0]).toMatchObject({ id: b.pedidoId, senha: sb.texto, canal: "balcao" });
    const nossos = async () => (await senhasDoDiaNoPainel(gestao[0]!, unidade)).filter((x) => [b, r, mesa].some((y) => y.pedidoId === x.pedidoId));
    expect(await nossos()).toEqual([
      { pedidoId: b.pedidoId, senha: sb.texto, primeiroNome: null, modo: "aqui", origem: "balcao" },
      { pedidoId: r.pedidoId, senha: sr.texto, primeiroNome: null, modo: "levar", origem: "balcao" },
    ]);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${b.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
    expect((await nossos()).map((x) => x.pedidoId)).toEqual([r.pedidoId]);
  });
});
