/**
 * O motor do cartão no totem (T5-2a) com o adaptador da Mercado Pago Point (decisão 0066, H240 a H259), de ponta a ponta,
 * contra o PostgreSQL de verdade, com os papéis de verdade e o servidor da Mercado Pago FALSO, local:
 * - o totem (`erp_totem`) cria a ordem;
 * - a gestão (`erp_app`) recebe o aviso por `tratarAvisoCartaoPresencial`;
 * - o worker (`erp_worker`) confere.
 * Cobre (skill teste-idempotencia-estoque): só a ordem `processed` consultada libera, com uma baixa e um ticket, mesmo com o
 * aviso repetido ao mesmo tempo e o worker junto; o `action_required` nunca libera; o corpo mexido não muda nada; o
 * cancelamento pelo totem. Nada chama a API de verdade. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  cadastrarTotem,
  cancelarCartaoNoTotem,
  conferirCartoesDoTotem,
  conferirEstoque,
  hashToken,
  ligarMaquininhaAoTotem,
  maquininhaNormalizada,
  pagarComCartaoNoTotem,
  parearTotem,
  ProvedorCartaoPresencialMercadoPago,
  registrarEntrada,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  tratarAvisoCartaoPresencial,
  type Ator,
  type AvisoRecebido,
  type TotemNoServidor,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDeTeste, bancoDoTotem, prepararDados, zerarJanelaDoTotem } from "./apoio";
import { MercadoPagoPointFalso } from "./mercado-pago-point-falso";

let db: Banco;
let app: Banco;
let outroApp: Banco;
let worker: Banco;
let totemDb: Banco;
let gerente: Ator;
let cat: number;
let chapa: number;
const mp = new MercadoPagoPointFalso();
let mpDoTotem: ProvedorCartaoPresencialMercadoPago;
let mpDaGestao: ProvedorCartaoPresencialMercadoPago;
let mpDaOutraGestao: ProvedorCartaoPresencialMercadoPago;
let mpDoWorker: ProvedorCartaoPresencialMercadoPago;
let totem: TotemNoServidor;
let terminal: string;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
let ips = 0;
const ip = () => `10.79.${(ips >> 8) & 255}.${ips++ & 255}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const AGORA = { conferencia: { presoSegundos: -1, intervaloSegundos: -1, porVolta: 10_000 } };

function bancoDoPapel(papel: "erp_app" | "erp_worker"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel} -c plan_cache_mode=force_generic_plan`);
  return criarBanco(u.href, 5);
}
const provedorEm = (banco: Banco) => new ProvedorCartaoPresencialMercadoPago(banco, { token: mp.token, segredoDoAviso: mp.segredo, base: mp.base });

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  totemDb = await bancoDoTotem(db);
  app = bancoDoPapel("erp_app");
  outroApp = bancoDoPapel("erp_app");
  worker = bancoDoPapel("erp_worker");
  gerente = await atorDoCargo(db, "gerente_geral");
  cat = (await salvarCategoria(db, gerente, { nome: `Cartão MP ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa MP ${sufixo}`, area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  await mp.ligar();
  mpDoTotem = provedorEm(totemDb);
  mpDaGestao = provedorEm(app);
  mpDaOutraGestao = provedorEm(outroApp);
  mpDoWorker = provedorEm(worker);
});
beforeEach(async () => {
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gerente, { nome: nome("Totem MP") });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: ip() });
  totem = { ...r.totem, tokenResumo: hashToken(r.token) };
  // O número como a gestão o guarda (H291): pela MESMA normalização do sistema, nunca escrito à mão.
  terminal = maquininhaNormalizada(`NEWLAND_N950__E2E${sufixo}${++n}`);
  await ligarMaquininhaAoTotem(app, gerente, mpDaGestao.nome, { totemId: totem.id, terminal });
});
afterEach(async () => {
  mp.liberarTerminal(terminal);
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await mp.desligar();
  await totemDb.destroy();
  await app.destroy();
  await outroApp.destroy();
  await worker.destroy();
  await db.destroy();
});

/** Um prato de R$ 25,00 na loja que gasta 1 g de um ingrediente com 10 g em uso. */
async function prato(): Promise<number> {
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "10", local: "em_uso", valorCentavos: 1000 }] });
  const p = await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, precoDeliveryCentavos: 3000, tipoProducaoId: chapa, tempoPreparoMin: 10 });
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: p.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  return p.id;
}
const corpo = (produtoId: number, quantidade: number) => ({ chave: `totem-${randomUUID()}`, modo: "aqui", itens: [{ produtoId, quantidade }], nome: "Ana", totalVistoCentavos: 2500 * quantidade });
async function daCobranca(cobrancaId: number) {
  return (await sql<{ pedido: number; estado: string; txid: string }>`SELECT o.pedido_id AS pedido, lp.estado, lp.txid FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${cobrancaId}`.execute(db)).rows[0]!;
}
async function efeitos(pedidoId: number) {
  return (
    await sql<Record<string, number>>`SELECT
      (SELECT count(*)::int FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada' AND movimento_id IS NOT NULL) AS baixas,
      (SELECT count(*)::int FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}) AS movimentos,
      (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
      (SELECT count(*)::int FROM pedido_pagamento WHERE pedido_id = ${pedidoId}) AS pagos`.execute(db)
  ).rows[0]!;
}
const avisar = (aviso: AvisoRecebido, banco: Banco = app, provedor = mpDaGestao) => tratarAvisoCartaoPresencial(banco, provedor, aviso);

describe("o totem com a Mercado Pago Point (servidor falso)", () => {
  it("Pagar cria a ordem no terminal do totem; só a ordem processed (consultada) libera: uma baixa, um ticket, mesmo repetido e com o worker", async () => {
    const cob = await pagarComCartaoNoTotem(totemDb, totem, corpo(await prato(), 2), mpDoTotem);
    expect(cob).toMatchObject({ forma: "cartao_presencial", valorCentavos: 5_000 });
    const x = await daCobranca(cob.cobrancaId);
    const o = mp.ordemDa(x.txid);
    expect(o).toMatchObject({ terminal_id: terminal, amount: "50.00", status: "created" });
    expect(o.expiration_time).toMatch(/^PT\d+M(\d+S)?$|^PT\d+S$/);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, pagos: 0 });
    await mp.evento(o, "processed");
    const aviso = mp.ultimoAviso(o);
    const juntos = await Promise.all([
      ...Array.from({ length: 6 }, (_, i) => (i % 2 ? avisar(aviso, outroApp, mpDaOutraGestao) : avisar(aviso))),
      conferirCartoesDoTotem(worker, mpDoWorker, AGORA),
    ]);
    expect(juntos.slice(0, 6).every((r) => "autentico" in r && r.autentico)).toBe(true);
    for (let i = 0; i < 3; i++) await avisar(aviso);
    expect(await efeitos(x.pedido)).toEqual({ baixas: 1, movimentos: 1, tickets: 1, pagos: 1 });
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("pago");
  });

  it("o corpo mexido não paga nada: o aviso de uma ordem recusada com o corpo trocado para 'processed' continua sem pagamento", async () => {
    const cob = await pagarComCartaoNoTotem(totemDb, totem, corpo(await prato(), 1), mpDoTotem);
    const x = await daCobranca(cob.cobrancaId);
    const o = mp.ordemDa(x.txid);
    await mp.evento(o, "failed");
    const aviso = mp.ultimoAviso(o);
    const mexido = { ...aviso, corpo: aviso.corpo.replaceAll('"failed"', '"processed"') };
    expect((await avisar(mexido)).autentico).toBe(true);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, pagos: 0 });
    expect((await daCobranca(cob.cobrancaId)).estado).not.toBe("pago");
    // Assinatura errada: recusado, nada muda.
    expect(await avisar({ ...aviso, cabecalhos: {} })).toEqual({ autentico: false, resultados: [] });
  });

  it("action_required: nunca libera (nem pelo aviso, nem pelo worker)", async () => {
    const cob = await pagarComCartaoNoTotem(totemDb, totem, corpo(await prato(), 1), mpDoTotem);
    const x = await daCobranca(cob.cobrancaId);
    const o = mp.ordemDa(x.txid);
    await mp.evento(o, "action_required");
    await avisar(mp.ultimoAviso(o));
    await conferirCartoesDoTotem(worker, mpDoWorker, AGORA);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, pagos: 0 });
    expect((await daCobranca(cob.cobrancaId)).estado).not.toBe("pago");
  });

  it("H260: paga e estornada pelo painel antes de o sistema confirmar: 'conferir', nunca vai para a cozinha", async () => {
    const cob = await pagarComCartaoNoTotem(totemDb, totem, corpo(await prato(), 1), mpDoTotem);
    const x = await daCobranca(cob.cobrancaId);
    const o = mp.ordemDa(x.txid);
    await mp.evento(o, "processed");
    await mp.evento(o, "refunded");
    // Chegam os dois avisos (o do processed e o do refunded) e o worker confere: a consulta diz "conferir" e nada é liberado.
    for (const a of mp.avisos.get(o.id) ?? []) await avisar(a);
    await conferirCartoesDoTotem(worker, mpDoWorker, AGORA);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, pagos: 0 });
    expect((await daCobranca(cob.cobrancaId)).estado).not.toBe("pago");
  });

  it("cancelar no totem com a ordem ainda criada: a Mercado Pago cancela e nada é cobrado", async () => {
    const cob = await pagarComCartaoNoTotem(totemDb, totem, corpo(await prato(), 1), mpDoTotem);
    const x = await daCobranca(cob.cobrancaId);
    await cancelarCartaoNoTotem(totemDb, totem, cob.cobrancaId, mpDoTotem);
    expect(mp.ordemDa(x.txid).status).toBe("canceled");
    await avisar(mp.ultimoAviso(mp.ordemDa(x.txid)));
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, pagos: 0 });
  });
});
