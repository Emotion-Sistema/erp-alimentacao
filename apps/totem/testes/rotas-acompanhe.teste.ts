/**
 * A rota do QR do "Acompanhe" do totem (decisão 0076, adendo do totem; `servidor/rotas-acompanhe.ts`), contra o PostgreSQL de
 * verdade e no papel de verdade do totem (`erp_totem`). Cobre: sem cookie, token inventado, totem revogado e de outra unidade
 * (recusado); a cobrança paga do próprio totem dá a imagem do QR do link da LOJA (`<loja>/acompanhe/<segredo>`, o mesmo link da
 * gestão) e nada mais; esperando o Pix, de outro totem, número torto ou sem o endereço da loja: `qrImagem` nulo; o limite por
 * aparelho (o 11º no minuto: 429; outro totem segue) e, sem cookie, o mesmo limite por IP das outras rotas. Só dados fictícios e a
 * chave de mentira dos testes.
 */
import { randomUUID } from "node:crypto";
import QRCode from "qrcode";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  cadastrarTotem,
  hashToken,
  linkDoAcompanhe,
  pagarNoTotem,
  parearTotem,
  ProvedorPixSimulado,
  registrarEntrada,
  revogarTotem,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  tratarAvisoPix,
  type Ator,
  type TotemNoServidor,
} from "@erp/dominio";
import { abrirSempre, atorDoCargo, bancoDeTeste, bancoDoPapel, bancoDoTotem, prepararDados, zerarJanelaDoTotem } from "../../../packages/dominio/testes/apoio";
import * as api from "../servidor/rotas";
import { acompanheDoPagamento, LIMITES_DO_ACOMPANHE, usarBancoDoAcompanhe } from "../servidor/rotas-acompanhe";

let db: Banco;
let totemDb: Banco;
let gestaoDb: Banco;
let gerente: Ator;
let cat: number;
let chapa: number;
let pix: ProvedorPixSimulado;
let pixDoTotem: ProvedorPixSimulado;
const BASE = "http://totem.local";
const LOJA = "https://loja.exemplo.test";
const sufixo = randomUUID().slice(0, 6);
let ips = 0;
let n = 0;
const ambiente = { ...process.env };

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  totemDb = await bancoDoTotem(db);
  gestaoDb = await bancoDoPapel(db, "erp_app");
  api.usarBanco(() => totemDb);
  usarBancoDoAcompanhe(() => totemDb);
  gerente = await atorDoCargo(db, "gerente_geral");
  cat = (await salvarCategoria(db, gerente, { nome: `Rota acomp ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa rota acomp ${sufixo}`, area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, gerente, {
    aceitaEntrega: true,
    aceitaRetirada: true,
    pedidoMinimoCentavos: 0,
    freteGratisAcimaCentavos: null,
    limitePorFaixa: null,
    faixaMinutos: 30,
    prazoExtraMin: 0,
    pagamentoOnline: false,
    porcentoDoLivre: 100,
    porcentoGeralDoLivre: 100,
  });
  pix = new ProvedorPixSimulado(db);
  pixDoTotem = new ProvedorPixSimulado(totemDb);
  process.env.CONFIAR_PROXY = "1";
  process.env.ENDERECO_DA_LOJA = LOJA;
}, 120_000);
afterEach(() => {
  delete process.env.ERP_TOTEM_UNIDADE;
  process.env.ENDERECO_DA_LOJA = LOJA;
  usarBancoDoAcompanhe(() => totemDb);
});
afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  process.env = ambiente;
  await gestaoDb.destroy();
  await totemDb.destroy();
  await db.destroy();
});

function req(id: string | number, o: { token?: string | null; ip?: string; host?: string } = {}): Request {
  const h: Record<string, string> = { host: o.host ?? "totem.local", "x-forwarded-for": o.ip ?? `10.92.0.${(ips++ % 250) + 1}` };
  if (o.token) h.cookie = `__Host-erp_totem=${o.token}`;
  return new Request(`${BASE}/api/totem/pagamento/${id}/acompanhe`, { headers: h });
}
const dados = async (r: Response) => (await r.json()) as Record<string, unknown>;

type Totem = TotemNoServidor & { token: string };
async function novoTotem(): Promise<Totem> {
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gerente, { nome: `Totem rota acomp ${sufixo} ${++n}` });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: `10.92.1.${(ips++ % 250) + 1}` });
  return { ...r.totem, token: r.token, tokenResumo: hashToken(r.token) };
}
async function pedidoPago(t: Totem, { pagar = true } = {}) {
  const carne = (await salvarIngrediente(db, gerente, { nome: `Carne rota acomp ${sufixo} ${++n}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "100", local: "em_uso", valorCentavos: 1000 }] });
  const prato = (await salvarProduto(db, gerente, { nome: `Prato rota acomp ${sufixo} ${n}`, categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  const cob = await pagarNoTotem(totemDb, t, { chave: `rota-acomp-${randomUUID()}`, modo: "levar", itens: [{ produtoId: prato, quantidade: 1 }], nome: "Bruno Lima", totalVistoCentavos: 2500 }, pixDoTotem);
  const x = (await sql<{ pedido: number; txid: string }>`SELECT o.pedido_id AS pedido, lp.txid FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${cob.cobrancaId}`.execute(db)).rows[0]!;
  if (pagar) await tratarAvisoPix(gestaoDb, pix, (await pix.pagar(x.txid)).aviso);
  return { cobrancaId: cob.cobrancaId, pedidoId: x.pedido };
}

describe("GET /api/totem/pagamento/[id]/acompanhe", () => {
  it("sem cookie, token inventado, de outra unidade e revogado: recusado", async () => {
    expect((await acompanheDoPagamento(req(1), "1")).status).toBe(401);
    expect((await acompanheDoPagamento(req(1, { token: "x".repeat(43) }), "1")).status).toBe(401);
    const t = await novoTotem();
    process.env.ERP_TOTEM_UNIDADE = String(gerente.unidadeId! + 999_999);
    expect((await acompanheDoPagamento(req(1, { token: t.token }), "1")).status).toBe(403);
    delete process.env.ERP_TOTEM_UNIDADE;
    await revogarTotem(db, gerente, t.id);
    expect((await acompanheDoPagamento(req(1, { token: t.token }), "1")).status).toBe(401);
  });

  it("pago: só a imagem do QR do link da loja (o mesmo link da gestão); nada de nome, itens, valores ou o pedido", async () => {
    const t = await novoTotem();
    const p = await pedidoPago(t);
    const r = await acompanheDoPagamento(req(p.cobrancaId, { token: t.token }), String(p.cobrancaId));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const corpo = await dados(r);
    expect(Object.keys(corpo)).toEqual(["qrImagem"]);
    const segredo = await linkDoAcompanhe(db, p.pedidoId);
    expect(segredo).not.toBeNull();
    expect(corpo.qrImagem).toBe(await QRCode.toDataURL(`${LOJA}/acompanhe/${segredo}`, { margin: 1, width: 480, errorCorrectionLevel: "M" }));
    expect(JSON.stringify(corpo)).not.toMatch(/Bruno|Prato|2500/);
    // De novo (a tela que reiniciou): a mesma imagem.
    expect((await dados(await acompanheDoPagamento(req(p.cobrancaId, { token: t.token }), String(p.cobrancaId)))).qrImagem).toBe(corpo.qrImagem);
  });

  it("esperando o Pix, de outro totem, número torto ou sem o endereço da loja: qrImagem nulo", async () => {
    const t = await novoTotem();
    const outro = await novoTotem();
    const esperando = await pedidoPago(t, { pagar: false });
    const pago = await pedidoPago(t);
    const nulo = async (token: string, id: string) => {
      const r = await acompanheDoPagamento(req(id, { token }), id);
      expect(r.status, id).toBe(200);
      expect(await dados(r), id).toEqual({ qrImagem: null });
    };
    await nulo(t.token, String(esperando.cobrancaId));
    await nulo(outro.token, String(pago.cobrancaId));
    for (const id of ["0", "-1", "abc", "99999999999"]) await nulo(t.token, id);
    // Sem ENDERECO_DA_LOJA e fora de totem.<domínio>: não há para onde o QR levar (o pedido segue igual).
    delete process.env.ENDERECO_DA_LOJA;
    const semLoja = await acompanheDoPagamento(req(pago.cobrancaId, { token: t.token, host: "10.0.0.5:3003" }), String(pago.cobrancaId));
    expect(await dados(semLoja)).toEqual({ qrImagem: null });
  });

  it("limite por aparelho (o 11º no minuto: 429; outro totem segue) e, sem cookie, o mesmo limite por IP das outras rotas", async () => {
    const t = await novoTotem();
    const outro = await novoTotem();
    for (let i = 0; i < LIMITES_DO_ACOMPANHE.acompanhe.porChave; i++) expect((await acompanheDoPagamento(req(1, { token: t.token }), "1")).status).toBe(200);
    expect((await acompanheDoPagamento(req(1, { token: t.token }), "1")).status).toBe(429);
    expect((await acompanheDoPagamento(req(1, { token: outro.token }), "1")).status).toBe(200);
    // Sem cookie: o cardápio e o QR somam no mesmo limite por IP (limitarSemTotem de rotas.ts).
    api.usarBanco(() => totemDb);
    const ip = "10.92.9.9";
    const metade = Math.floor(api.LIMITES.semTotem.porChave / 2);
    for (let i = 0; i < metade; i++) expect((await api.cardapio(new Request(`${BASE}/api/totem/cardapio`, { headers: { host: "totem.local", "x-forwarded-for": ip } }))).status).toBe(401);
    for (let i = metade; i < api.LIMITES.semTotem.porChave; i++) expect((await acompanheDoPagamento(req(1, { ip }), "1")).status).toBe(401);
    expect((await acompanheDoPagamento(req(1, { ip }), "1")).status).toBe(429);
    api.usarBanco(() => totemDb);
  });
});
