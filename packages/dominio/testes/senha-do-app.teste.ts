/**
 * Senha do dia no pedido do APP (decisão 0066, H130 a H137; migração 0147), contra PostgreSQL real, com os papéis de verdade
 * (a loja online pelo `erp_loja`, o totem pelo `erp_totem`, o aviso do Pix pela gestão no `erp_app` e a conferência pelo
 * `erp_worker`), só dados fictícios:
 *  - o pedido do app para RETIRAR ganha a senha na confirmação do pagamento pelo provedor, na MESMA sequência do totem;
 *  - totem e app ao mesmo tempo (aviso e worker, em 10 conexões): nenhuma senha repetida e nenhum número pulado;
 *  - com a senha de uma confirmação do totem presa, o app para retirar espera o COMMIT e pega o número seguinte; o delivery não
 *    espera;
 *  - uma vez por pedido: aviso repetido (junto e depois), a conferência do worker junto com o aviso, o reenvio da outbox e do
 *    ticket não geram outra senha nem gastam número;
 *  - o delivery (entregar) nunca ganha senha; pago que não foi à cozinha (a loja fechou) não gasta número;
 *  - onde aparece: o "Acompanhe" do celular (verPedidoOnline pelo papel da loja: só depois de pago e só na retirada) e as senhas
 *    do dia para a TV (com a origem "app"; o delivery fora); a loja só lê a senha do link, nunca a tabela.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  cancelarPedidoOnlinePago,
  conferirPagamentosOnline,
  entregarOutbox,
  enviarRodada,
  abrirPedido,
  lancarItem,
  cadastrarTotem,
  hashToken,
  pagarNoTotem,
  pagarPedidoOnline,
  parearTotem,
  pausarVenda,
  ProvedorPixSimulado,
  registrarEntrada,
  repetirEAlertar,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  senhaDoPedido,
  senhasDoDiaNoPainel,
  situacaoNoTotem,
  tratarAvisoPix,
  tratarPagamentoOnlineNaTrx,
  verPedidoOnline,
  type Ator,
  type TotemNoServidor,
} from "../src/index";
import { textoDaSenha } from "../src/pedidos-comum";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, bancoDoTotem, prepararDados, zerarJanelaDoTotem, telefoneDeTeste } from "./apoio";

let db: Banco;
let lojaDb: Banco;
let totemDb: Banco;
let workerDb: Banco;
/** Conexões da gestão (erp_app): o aviso do Pix chega pela rota da gestão. */
const gestao: Banco[] = [];
let gerente: Ator;
/** A gerência que cancela o pedido online pago (cargo gerente). */
let gerenteDaLoja: Ator;
let atendente: Ator;
let cat: number;
let chapa: number;
let bairro: number;
let semFicha: number;
let pix: ProvedorPixSimulado;
let pixDaLoja: ProvedorPixSimulado;
let pixDoTotem: ProvedorPixSimulado;
let pixDoWorker: ProvedorPixSimulado;
let totem: TotemNoServidor;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
let ips = 0;
const ip = () => `10.89.${(ips >> 8) & 255}.${ips++ & 255}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const esperar = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const TODAS = { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: 10_000 } };
/** Pedidos de balcão deste arquivo (encerrados no fim: as telas leem os abertos da loja). */
const criados: number[] = [];

type Aviso = Awaited<ReturnType<ProvedorPixSimulado["pagar"]>>["aviso"];
type Cobrado = { pedidoId: number; cobrancaId: number; txid: string; acompanhar?: string };

async function novoTotem(): Promise<TotemNoServidor> {
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gerente, { nome: nome("Totem App0147") });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: ip() });
  return { ...r.totem, tokenResumo: hashToken(r.token) };
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  lojaDb = await bancoDaLoja(db);
  totemDb = await bancoDoTotem(db);
  workerDb = await bancoDoPapel(db, "erp_worker");
  for (let i = 0; i < 5; i++) gestao.push(await bancoDoPapel(db, "erp_app"));
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  gerenteDaLoja = await atorDoCargo(db, "gerente");
  cat = (await salvarCategoria(db, gerente, { nome: nome("Categoria App0147") })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: nome("Chapa App0147"), area: "cozinha" })).id;
  semFicha = (await salvarProduto(db, gerente, { nome: nome("Café App0147"), categoriaId: cat, precoCentavos: 800, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  const nomeDoBairro = nome("Bairro App0147");
  bairro = (await salvarBairroDaLojaOnline(db, gerente, { nome: nomeDoBairro, taxaCentavos: 500, minutosEntrega: 15 })).bairros.find((x) => x.nome === nomeDoBairro)!.id;
  pix = new ProvedorPixSimulado(db);
  pixDaLoja = new ProvedorPixSimulado(lojaDb);
  pixDoTotem = new ProvedorPixSimulado(totemDb);
  pixDoWorker = new ProvedorPixSimulado(workerDb);
  totem = await novoTotem();
}, 120_000);
afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  if (criados.length)
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT p.id, 'cancelado', ${gerente.usuarioId} FROM pedido p WHERE p.id = ANY(${criados}::int[])
      ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  for (const g of gestao) await g.destroy();
  await workerDb.destroy();
  await totemDb.destroy();
  await lojaDb.destroy();
  await db.destroy();
});

/** Um prato com ficha e um ingrediente só dele (nas rajadas, a trava do saldo de um ingrediente comum enfileiraria tudo). */
async function pratoComFicha(): Promise<number> {
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne App0147"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "em_uso", valorCentavos: 1000 }] });
  const id = (await salvarProduto(db, gerente, { nome: nome("Burger App0147"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  return id;
}

/** Um pedido do totem com o Pix aguardando (o "Pagar" de verdade, pelo papel do totem). */
async function pedidoDoTotem(t: TotemNoServidor = totem, quem = "Ana Souza"): Promise<Cobrado> {
  const cob = await pagarNoTotem(totemDb, t, { chave: `sapp-t-${randomUUID()}`, modo: "aqui", itens: [{ produtoId: await pratoComFicha(), quantidade: 1 }], nome: quem, totalVistoCentavos: 2500 }, pixDoTotem);
  const x = (
    await sql<{ pedido: number; txid: string }>`SELECT o.pedido_id AS pedido, lp.txid FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${cob.cobrancaId}`.execute(db)
  ).rows[0]!;
  return { pedidoId: x.pedido, cobrancaId: cob.cobrancaId, txid: x.txid };
}

/** Um pedido do APP (a loja online, pelo papel dela) por Pix, com a cobrança aguardando: para retirar ou para entregar. */
async function pedidoDoApp(receber: "retirada" | "entrega" = "retirada", quem = "Bruno Lima"): Promise<Cobrado> {
  const tel = telefoneDeTeste();
  const entrega = receber === "entrega" ? { bairroId: bairro, endereco: { rua: "Rua do App", numero: "12" } } : {};
  const r = await pagarPedidoOnline(
    lojaDb,
    {
      chave: `sapp-a-${randomUUID()}`,
      receber,
      ...entrega,
      itens: [{ produtoId: await pratoComFicha(), quantidade: 1 }],
      cliente: { nome: quem, telefone: tel },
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
  return { pedidoId: x.pedido, cobrancaId: x.cobranca, txid: x.txid, acompanhar: r.acompanhar };
}

/** Um pedido de balcão com um item lançado (a rodada aberta). */
async function balcao(): Promise<{ pedidoId: number; rodadaId: number }> {
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Balcão" })).pedidoId;
  criados.push(pedidoId);
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: semFicha, quantidade: 1 });
  return { pedidoId, rodadaId };
}

/** O banco simulado paga e assina o aviso (o caminho de verdade da confirmação). */
const avisoDe = async (c: { txid: string }): Promise<Aviso> => (await pix.pagar(c.txid)).aviso;
/** O aviso pela gestão, no papel dela, como a rota POST /api/pix/aviso/[provedor]. */
const tratar = (aviso: Aviso, i = 0) => tratarAvisoPix(gestao[i % gestao.length]!, pix, aviso);

const senhas = async (pedidos: number[]) =>
  (
    await sql<{ pedido_id: number; unidade_id: number; dia: string; numero: number }>`
    SELECT pedido_id, unidade_id, to_char(dia, 'YYYY-MM-DD') AS dia, numero FROM pedido_senha WHERE pedido_id = ANY(${pedidos}::int[]) ORDER BY numero`.execute(db)
  ).rows;
/** O contador de hoje da unidade (no fuso dela). */
const contadorDeHoje = async (unidadeId: number) =>
  (
    await sql<{ ultima: number | null }>`SELECT (SELECT c.ultima FROM pedido_senha_dia c WHERE c.unidade_id = u.id AND c.dia = (now() AT TIME ZONE u.fuso_horario)::date) AS ultima
      FROM unidade u WHERE u.id = ${unidadeId}`.execute(db)
  ).rows[0]!.ultima ?? 0;
const erros = (r: PromiseSettledResult<unknown>[]) => r.filter((x) => x.status === "rejected").map((x) => String((x as PromiseRejectedResult).reason));
const resultados = (r: PromiseSettledResult<unknown>[]) => r.flatMap((x) => (x.status === "fulfilled" ? (x.value as { resultados: string[] }).resultados : ["erro"]));

describe("a mesma sequência do totem (H130, H131)", () => {
  it("totem e app para retirar, um depois do outro: números seguidos no mesmo contador do dia; o delivery fica de fora", async () => {
    const u = totem.unidadeId;
    const t1 = await pedidoDoTotem();
    const a1 = await pedidoDoApp();
    const d1 = await pedidoDoApp("entrega");
    const t2 = await pedidoDoTotem();
    const a2 = await pedidoDoApp();
    const antes = await contadorDeHoje(u);
    for (const x of [t1, a1, d1, t2, a2]) expect((await tratar(await avisoDe(x))).resultados).toEqual(["pago"]);
    const s = await senhas([t1, a1, d1, t2, a2].map((x) => x.pedidoId));
    // Na ordem da confirmação, de um em um, sem o delivery.
    expect(s.map((x) => x.pedido_id)).toEqual([t1, a1, t2, a2].map((x) => x.pedidoId));
    expect(s.map((x) => x.numero)).toEqual([antes + 1, antes + 2, antes + 3, antes + 4]);
    expect(new Set(s.map((x) => `${x.unidade_id}|${x.dia}`)).size).toBe(1);
    expect(await contadorDeHoje(u)).toBe(antes + 4);
    // O delivery foi para a cozinha (pago e com a baixa), só sem senha.
    const baixa = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada WHERE pedido_id = ${d1.pedidoId} AND estado = 'enviada' AND movimento_id IS NOT NULL`.execute(db)).rows[0]!.n;
    expect(baixa).toBe(1);
    expect(await senhaDoPedido(db, d1.pedidoId)).toBeNull();
  }, 120_000);
});

describe("concorrência entre o totem e o app (H131)", () => {
  /**
   * 15 do totem, 15 do app para retirar, 5 deliveries e 5 balcões confirmados juntos. `workerAntes`: o worker confere tudo ANTES de os
   * avisos chegarem (a corrida que, juntos, acontece de vez em quando): os avisos dos pagamentos que ele já tratou voltam "repetido".
   */
  async function confirmarJuntos({ workerAntes }: { workerAntes: boolean }) {
    const u = totem.unidadeId;
    const totens: Cobrado[] = [];
    for (let i = 0; i < 15; i++) totens.push(await pedidoDoTotem(await novoTotem()));
    const apps: Cobrado[] = [];
    for (let i = 0; i < 15; i++) apps.push(await pedidoDoApp());
    const deliveries: Cobrado[] = [];
    for (let i = 0; i < 5; i++) deliveries.push(await pedidoDoApp("entrega"));
    const noBalcao = [];
    for (let i = 0; i < 5; i++) noBalcao.push(await balcao());
    const antes = await contadorDeHoje(u);
    // Os avisos de quase todos; 5 do app ficam sem aviso (o aviso se perdeu) e o worker os confirma, junto com os outros.
    const comAviso = [...totens, ...apps.slice(0, 10), ...deliveries];
    const avisos = await Promise.all(comAviso.map(avisoDe));
    for (const x of apps.slice(10)) await pix.pagar(x.txid);
    if (workerAntes) await conferirPagamentosOnline(workerDb, pixDoWorker, TODAS);
    const r = await Promise.allSettled([
      ...avisos.map((a, i) => tratar(a, i)),
      conferirPagamentosOnline(workerDb, pixDoWorker, TODAS),
      ...noBalcao.map((x) => enviarRodada(db, atendente, x)),
    ]);
    expect(erros(r)).toEqual([]);
    // Cada aviso: "pago", ou "repetido" quando o worker tratou aquele pagamento antes (tratarPagamentoPix é idempotente pelo
    // identificador do pagamento: quem chega depois só registra a repetição). Nunca outra coisa.
    const dosAvisos = resultados(r.slice(0, avisos.length));
    expect(dosAvisos.filter((x) => x !== "pago" && x !== "repetido")).toEqual([]);
    if (workerAntes) expect(new Set(dosAvisos)).toEqual(new Set(["repetido"]));
    // Pago UMA vez por um dos dois caminhos: um efeito por pagamento (aviso ou conferência) e uma baixa por pedido.
    const online = [...totens, ...apps, ...deliveries];
    const efeitos = (
      await sql<{ txid: string; n: number }>`SELECT txid, count(*)::int AS n FROM pix_aviso WHERE txid = ANY(${online.map((x) => x.txid)}::text[]) AND resultado = 'pago' GROUP BY txid`.execute(db)
    ).rows;
    expect(efeitos).toHaveLength(online.length);
    expect(efeitos.every((x) => x.n === 1)).toBe(true);
    const baixas = (
      await sql<{ pedido_id: number; n: number }>`SELECT pedido_id, count(*)::int AS n FROM pedido_rodada
        WHERE pedido_id = ANY(${online.map((x) => x.pedidoId)}::int[]) AND estado = 'enviada' AND movimento_id IS NOT NULL GROUP BY pedido_id`.execute(db)
    ).rows;
    expect(baixas).toHaveLength(online.length);
    expect(baixas.every((x) => x.n === 1)).toBe(true);
    // O balcão ganha na mesma sequência desde a 0155 (H155): 15 + 15 + 5.
    const s = await senhas([...totens.map((x) => x.pedidoId), ...apps.map((x) => x.pedidoId), ...noBalcao.map((x) => x.pedidoId)]);
    expect(s).toHaveLength(35);
    expect(new Set(s.map((x) => x.numero)).size).toBe(35);
    // Sem buraco: exatamente os números seguintes ao de antes, e o contador andou 35.
    expect(s.map((x) => x.numero)).toEqual(Array.from({ length: 35 }, (_, i) => antes + 1 + i));
    expect(await contadorDeHoje(u)).toBe(antes + 35);
    expect(await senhas(deliveries.map((x) => x.pedidoId))).toEqual([]);
  }

  it("15 do totem, 15 do app para retirar, 5 deliveries e 5 balcões confirmados juntos (aviso e worker): 35 senhas, sem repetição nem buraco", async () => {
    await confirmarJuntos({ workerAntes: false });
  }, 300_000);

  it("a mesma corrida com o worker chegando antes de todos os avisos: os avisos voltam \"repetido\", e continua uma baixa e 35 senhas seguidas", async () => {
    await confirmarJuntos({ workerAntes: true });
  }, 300_000);

  it("com a senha de uma confirmação do totem presa: o app para retirar espera o COMMIT e pega o número seguinte; o delivery não espera", async () => {
    const a = await pedidoDoTotem(await novoTotem());
    const app = await pedidoDoApp();
    const delivery = await pedidoDoApp("entrega");
    const avisoDoApp = await avisoDe(app);
    const avisoDoDelivery = await avisoDe(delivery);
    const pagoA = (await pix.pagar(a.txid)).pagamento;
    const tempos = { deliveryMs: 0, appFim: 0, commit: 0 };
    let doApp: Promise<unknown> | null = null;
    await db.transaction().execute(async (trx) => {
      // A confirmação de verdade e os gatilhos adiados disparados agora: a trava do contador fica presa até o COMMIT.
      expect((await tratarPagamentoOnlineNaTrx(trx, a.cobrancaId, pagoA)).desfecho).toBe("pago");
      await sql`SET CONSTRAINTS ALL IMMEDIATE`.execute(trx);
      const t = Date.now();
      // O delivery não espera a trava: se esperasse (preso até o COMMIT desta transação), o teste falha em 5 s em vez de
      // ficar parado; a falha desfaz esta transação e solta o delivery.
      const doDelivery = tratar(avisoDoDelivery, 1);
      expect(await Promise.race([doDelivery.then((x) => x.resultados), esperar(5000).then(() => "esperou a trava")])).toEqual(["pago"]);
      tempos.deliveryMs = Date.now() - t;
      doApp = tratar(avisoDoApp, 2).then((x) => {
        tempos.appFim = Date.now();
        return x;
      });
      await esperar(800);
      expect(tempos.appFim).toBe(0);
      tempos.commit = Date.now();
    });
    expect(((await doApp!) as { resultados: string[] }).resultados).toEqual(["pago"]);
    expect(tempos.deliveryMs).toBeLessThan(2000);
    expect(tempos.appFim).toBeGreaterThanOrEqual(tempos.commit);
    const s = await senhas([a.pedidoId, app.pedidoId, delivery.pedidoId]);
    expect(s.map((x) => x.pedido_id)).toEqual([a.pedidoId, app.pedidoId]);
    expect(s[1]!.numero).toBe(s[0]!.numero + 1);
  }, 120_000);
});

describe("uma vez por pedido (H132)", () => {
  it("aviso repetido (5 juntos e depois), o worker junto, o reenvio da outbox e do ticket: a mesma senha, nenhum número gasto", async () => {
    const x = await pedidoDoApp();
    const aviso = await avisoDe(x);
    // O primeiro aviso, a conferência do worker e mais 4 avisos, todos ao mesmo tempo.
    const r = await Promise.allSettled([...Array.from({ length: 5 }, (_, i) => tratar(aviso, i)), conferirPagamentosOnline(workerDb, pixDoWorker, TODAS)]);
    expect(erros(r)).toEqual([]);
    expect(resultados(r.slice(0, 5)).filter((y) => y === "pago").length).toBeLessThanOrEqual(1);
    const antes = (await senhaDoPedido(db, x.pedidoId))!;
    expect(antes).not.toBeNull();
    const ultima = await contadorDeHoje(totem.unidadeId);
    // Depois: o aviso de novo, o worker de novo, a outbox e a repetição do ticket.
    expect((await tratar(aviso)).resultados).toEqual(["repetido"]);
    await conferirPagamentosOnline(workerDb, pixDoWorker, TODAS);
    await entregarOutbox(db);
    await repetirEAlertar(db, { agora: new Date(Date.now() + 10 * 60_000) });
    await entregarOutbox(db);
    expect(await senhaDoPedido(db, x.pedidoId)).toEqual(antes);
    expect(await senhas([x.pedidoId])).toHaveLength(1);
    expect(await contadorDeHoje(totem.unidadeId)).toBe(ultima);
    // Uma baixa, um ticket.
    const efeitos = (
      await sql<{ baixas: number; tickets: number }>`SELECT
        (SELECT count(*)::int FROM pedido_rodada WHERE pedido_id = ${x.pedidoId} AND estado = 'enviada' AND movimento_id IS NOT NULL) AS baixas,
        (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${x.pedidoId}) AS tickets`.execute(db)
    ).rows[0]!;
    expect(efeitos).toEqual({ baixas: 1, tickets: 1 });
  }, 120_000);

  it("só o worker confirma (o aviso se perdeu): o app para retirar ganha a senha do mesmo jeito, uma vez", async () => {
    const x = await pedidoDoApp();
    await pix.pagar(x.txid);
    const antes = await contadorDeHoje(totem.unidadeId);
    expect((await conferirPagamentosOnline(workerDb, pixDoWorker, TODAS)).pagos).toBeGreaterThanOrEqual(1);
    await conferirPagamentosOnline(workerDb, pixDoWorker, TODAS);
    const s = await senhas([x.pedidoId]);
    expect(s).toHaveLength(1);
    expect(s[0]!.numero).toBe(antes + 1);
    expect(await contadorDeHoje(totem.unidadeId)).toBe(antes + 1);
  }, 120_000);
});

describe("quem não ganha (H133)", () => {
  it("delivery pago não ganha senha; o app pago que não foi à cozinha (a loja fechou: devolução) não gasta número", async () => {
    const d = await pedidoDoApp("entrega");
    expect((await tratar(await avisoDe(d))).resultados).toEqual(["pago"]);
    expect(await senhas([d.pedidoId])).toEqual([]);
    const antes = await contadorDeHoje(totem.unidadeId);
    const fechada = await pedidoDoApp();
    const aviso = await avisoDe(fechada);
    // O pedido online segue o horário do delivery.
    await pausarVenda(db, gerente, { canal: "delivery", minutos: 30, motivo: "Fila grande" });
    try {
      expect((await tratar(aviso)).resultados).toEqual(["loja_fechada"]);
    } finally {
      await abrirSempre(db);
    }
    expect(await senhas([fechada.pedidoId])).toEqual([]);
    expect(await contadorDeHoje(totem.unidadeId)).toBe(antes);
    // O próximo (do totem) pega o número seguinte, sem buraco.
    const depois = await pedidoDoTotem();
    expect((await tratar(await avisoDe(depois))).resultados).toEqual(["pago"]);
    expect((await senhas([depois.pedidoId]))[0]!.numero).toBe(antes + 1);
  }, 120_000);
});

describe("sem a liberação para a cozinha, sem senha (H132)", () => {
  it("a cobrança gravada 'pago' à mão pela gestão, sem o pedido liberado: nada falha, nenhuma senha, nenhum número gasto", async () => {
    const x = await pedidoDoApp();
    const antes = await contadorDeHoje(totem.unidadeId);
    // A gestão consegue gravar o "pago" na cobrança (a loja, não: 0132); o pedido não foi para a cozinha.
    await sql`UPDATE loja_pagamento SET estado = 'pago', motivo = 'pago', id_pagamento = ${`FORJADO${x.cobrancaId}`}, valor_pago_centavos = valor_centavos,
      pago_em = clock_timestamp(), encerrado_em = clock_timestamp() WHERE id = ${x.cobrancaId}`.execute(gestao[0]!);
    expect((await sql<{ e: string }>`SELECT estado AS e FROM loja_pagamento WHERE id = ${x.cobrancaId}`.execute(db)).rows[0]!.e).toBe("pago");
    expect(await senhas([x.pedidoId])).toEqual([]);
    expect(await contadorDeHoje(totem.unidadeId)).toBe(antes);
    // O próximo de verdade pega o número seguinte.
    const depois = await pedidoDoApp();
    expect((await tratar(await avisoDe(depois))).resultados).toEqual(["pago"]);
    expect((await senhas([depois.pedidoId]))[0]!.numero).toBe(antes + 1);
  }, 120_000);
});

describe("revisão do PR 575 (L2): o totem pago sem o pedido na cozinha continua recusado", () => {
  it("a cobrança do totem gravada 'pago' à mão pela gestão, sem liberar: recusada (como desde a 0123); a do app passa sem senha", async () => {
    const t = await pedidoDoTotem(await novoTotem());
    const antes = await contadorDeHoje(totem.unidadeId);
    await expect(
      sql`UPDATE loja_pagamento SET estado = 'pago', motivo = 'pago', id_pagamento = ${`FORJADO${t.cobrancaId}`}, valor_pago_centavos = valor_centavos,
        pago_em = clock_timestamp(), encerrado_em = clock_timestamp() WHERE id = ${t.cobrancaId}`.execute(gestao[0]!),
    ).rejects.toThrow(/ainda não foi para a cozinha/);
    expect((await sql<{ e: string }>`SELECT estado AS e FROM loja_pagamento WHERE id = ${t.cobrancaId}`.execute(db)).rows[0]!.e).toBe("aguardando");
    expect(await senhas([t.pedidoId])).toEqual([]);
    expect(await contadorDeHoje(totem.unidadeId)).toBe(antes);
    // O pedido do totem pago de verdade depois disso: liberado, com a senha seguinte.
    expect((await tratar(await avisoDe(t))).resultados).toEqual(["pago"]);
    expect((await senhas([t.pedidoId]))[0]!.numero).toBe(antes + 1);
  }, 120_000);
});

describe("onde aparece (H134, H135)", () => {
  it("o Acompanhe do celular (papel da loja): sem senha antes de pagar; com a senha do banco depois; o delivery, nunca", async () => {
    const x = await pedidoDoApp("retirada", "Carla Dias");
    const d = await pedidoDoApp("entrega");
    const antes = await verPedidoOnline(lojaDb, x.acompanhar!);
    expect(antes).toMatchObject({ situacao: "aguardando_pagamento", senha: null, receber: "retirada" });
    expect((await tratar(await avisoDe(x))).resultados).toEqual(["pago"]);
    expect((await tratar(await avisoDe(d))).resultados).toEqual(["pago"]);
    const numero = (await senhaDoPedido(db, x.pedidoId))!;
    const depois = await verPedidoOnline(lojaDb, x.acompanhar!);
    expect(depois).toMatchObject({ situacao: "pago", senha: numero.texto, nome: "Carla" });
    expect(depois!.senha).toBe(textoDaSenha(numero.numero));
    expect(await verPedidoOnline(lojaDb, d.acompanhar!)).toMatchObject({ situacao: "pago", senha: null, receber: "entrega" });
  }, 120_000);

  it("revisão do PR 575 (L1): pago e depois cancelado pela gerência, o Acompanhe deixa de mostrar a senha (ela continua no banco)", async () => {
    const x = await pedidoDoApp("retirada", "Dora Lima");
    expect((await tratar(await avisoDe(x))).resultados).toEqual(["pago"]);
    const numero = (await senhaDoPedido(db, x.pedidoId))!;
    expect(await verPedidoOnline(lojaDb, x.acompanhar!)).toMatchObject({ situacao: "pago", senha: numero.texto });
    const r = await cancelarPedidoOnlinePago(db, gerenteDaLoja, { pedidoId: x.pedidoId, motivo: "Cliente desistiu pelo telefone", materialServe: true, chave: `canc-${randomUUID()}` }, { pix, cartao: null });
    expect(r).toBeDefined();
    const depois = await verPedidoOnline(lojaDb, x.acompanhar!);
    expect(depois!.situacao).not.toBe("pago");
    expect(depois!.senha).toBeNull();
    // A senha dada não volta nem some do histórico (RC-17).
    expect(await senhaDoPedido(db, x.pedidoId)).toEqual(numero);
  }, 120_000);

  it("a loja só lê a senha do link (a função estreita), nunca a tabela; a gestão, o worker e o totem não executam a função da loja", async () => {
    const x = await pedidoDoApp();
    expect((await tratar(await avisoDe(x))).resultados).toEqual(["pago"]);
    await expect(sql`SELECT count(*) FROM pedido_senha`.execute(lojaDb)).rejects.toThrow(/permission denied|permissão negada/);
    await expect(sql`SELECT count(*) FROM pedido_senha_dia`.execute(lojaDb)).rejects.toThrow(/permission denied|permissão negada/);
    // Um resumo qualquer (de link que não existe) não devolve nada.
    expect((await sql<{ n: number | null }>`SELECT loja_senha_do_pedido(${Buffer.alloc(32, 9)}) AS n`.execute(lojaDb)).rows[0]!.n).toBeNull();
    const papeis = (
      await sql<Record<string, boolean>>`SELECT
        has_function_privilege('erp_loja', 'loja_senha_do_pedido(bytea)', 'EXECUTE') AS loja,
        has_function_privilege('erp_app', 'loja_senha_do_pedido(bytea)', 'EXECUTE') AS app,
        has_function_privilege('erp_worker', 'loja_senha_do_pedido(bytea)', 'EXECUTE') AS worker,
        has_function_privilege('erp_totem', 'loja_senha_do_pedido(bytea)', 'EXECUTE') AS totem,
        has_function_privilege('erp_loja', 'pedido_senha_dar(integer, timestamptz)', 'EXECUTE') AS loja_da,
        has_table_privilege('erp_loja', 'pedido_senha', 'SELECT') AS loja_le_tabela,
        (SELECT prosecdef FROM pg_proc WHERE oid = 'loja_senha_do_pedido(bytea)'::regprocedure) AS definidora,
        (SELECT 'search_path=pg_catalog, public, pg_temp' = ANY(proconfig) FROM pg_proc WHERE oid = 'loja_senha_do_pedido(bytea)'::regprocedure) AS caminho_fixo`.execute(db)
    ).rows[0]!;
    expect(papeis).toEqual({ loja: true, app: false, worker: false, totem: false, loja_da: false, loja_le_tabela: false, definidora: true, caminho_fixo: true });
  }, 120_000);

  it("as senhas do dia para a TV: o totem com a origem 'totem', o app com a origem 'app' e Levar; o delivery fora; o pedido terminado sai", async () => {
    const t = await pedidoDoTotem(totem, "Davi Rocha");
    const a = await pedidoDoApp("retirada", "Elisa Prado");
    const d = await pedidoDoApp("entrega");
    for (const x of [t, a, d]) expect((await tratar(await avisoDe(x))).resultados).toEqual(["pago"]);
    const st = (await senhaDoPedido(db, t.pedidoId))!;
    const sa = (await senhaDoPedido(db, a.pedidoId))!;
    const nossos = async () => (await senhasDoDiaNoPainel(gestao[0]!, totem.unidadeId)).filter((x) => [t, a, d].some((y) => y.pedidoId === x.pedidoId));
    expect(await nossos()).toEqual([
      // Sem o sim da pessoa (D7, migração 0156), só a senha: o nome fica para a equipe (o sim é testado em nome-na-tv.teste.ts).
      { pedidoId: t.pedidoId, senha: st.texto, primeiroNome: null, modo: "aqui", origem: "totem" },
      { pedidoId: a.pedidoId, senha: sa.texto, primeiroNome: null, modo: "levar", origem: "app" },
    ]);
    // A tela final do totem mostra a do totem; o Acompanhe, a do app.
    expect(await situacaoNoTotem(totemDb, totem, t.cobrancaId)).toMatchObject({ estado: "pago", senha: st.texto });
    expect(await verPedidoOnline(lojaDb, a.acompanhar!)).toMatchObject({ senha: sa.texto });
    // O pedido do app que terminou (cancelado pela gerência, aqui direto) sai das senhas da TV; a senha dele não volta.
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${a.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
    expect((await nossos()).map((x) => x.pedidoId)).toEqual([t.pedidoId]);
    expect(await senhaDoPedido(db, a.pedidoId)).toEqual(sa);
  }, 120_000);
});
