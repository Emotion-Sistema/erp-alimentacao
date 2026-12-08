/**
 * Pix integrado (E19; decisão 0043): concorrência e entradas estranhas, contra PostgreSQL real, em conexões separadas
 * (casos trazidos pela revisão). 20 avisos juntos; aviso junto do Pago manual do caixa; dois pagamentos no mesmo txid;
 * três "Gerar Pix" juntos; aviso junto do fechamento do caixa; dois workers e o aviso; valores e assinaturas estranhas.
 * Segredo do simulador: fictício, só aqui.
 */
import { randomUUID, createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ProvedorPixSimulado, SENHA_DE_TESTE, abrirCaixa, abrirPedido, calcularConta, conferirCobrancasPix, criarTerminal, criarUsuario,
  enviarRodada, fecharCaixa, gerarCobrancaPix, lancarItem, receberPagamento, salvarCategoria, salvarProduto, salvarTipoDeProducao,
  situacaoDoCaixa, tratarAvisoPix, tratarPagamentoPix, type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

const SEG = "segredo-ficticio-revisor";
let db: Banco; let bancos: Banco[] = [];
let prov: ProvedorPixSimulado; let gerente: Ator; let atendente: Ator; let caixa: Ator; let cat = 0; let tipo = 0;
const suf = randomUUID().slice(0, 6); let n = 0; const ch = () => `rev-pix-${suf}-${++n}`;

async function caixaAberto(): Promise<Ator> {
  const login = `rev.cx.${suf}.${++n}`;
  await criarUsuario(db, gerente, { nome: `Rev ${suf} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  const a = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, gerente, { nome: `Rev ${suf} ${n}` })).id;
  await abrirCaixa(db, a, { terminalId: t, fundo: {}, checklist: (await situacaoDoCaixa(db, a)).checklist, chave: ch() });
  return a;
}
async function pedido(preco: number) {
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
  const p = await salvarProduto(db, gerente, { nome: `Rev ${suf} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return pedidoId;
}
const txid = async (id: number) => (await sql<{ txid: string }>`SELECT txid FROM pix_cobranca WHERE id = ${id}`.execute(db)).rows[0]!.txid;
const pagamentos = async (pid: number) => (await sql<{ valor_centavos: number; pix_cobranca_id: number | null }>`SELECT valor_centavos, pix_cobranca_id FROM pedido_pagamento WHERE pedido_id = ${pid}`.execute(db)).rows;

beforeAll(async () => {
  db = bancoDeTeste(); bancos = Array.from({ length: 5 }, () => bancoDeTeste());
  await prepararDados(db);
  prov = new ProvedorPixSimulado(db, { segredo: SEG, env: { NODE_ENV: "test" } });
  gerente = await atorDoCargo(db, "gerente_geral"); atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Rev ${suf}` })).id;
  tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Rev ${suf}`, area: "cozinha" })).id;
  caixa = await caixaAberto();
});
afterAll(async () => { for (const b of bancos) await b.destroy(); await db.destroy(); });

describe("Pix: concorrência e entradas estranhas", () => {
  it("20 avisos simultâneos em 5 conexões: 1 pago", async () => {
    const pid = await pedido(1234);
    const c = await gerarCobrancaPix(db, caixa, { pedidoId: pid, chave: ch() }, prov);
    const pago = await prov.pagar(await txid(c.id));
    const r = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => tratarAvisoPix(bancos[i % 5]!, prov, prov.assinarAviso([pago.pagamento]))));
    const rej = r.filter((x) => x.status === "rejected");
    expect(rej.map((x) => String((x as PromiseRejectedResult).reason))).toEqual([]);
    const res = r.flatMap((x) => (x as PromiseFulfilledResult<{ resultados: string[] }>).value.resultados);
    expect(res.filter((x) => x === "pago")).toHaveLength(1);
    expect(await pagamentos(pid)).toHaveLength(1);
  });

  it("aviso e Pago manual do caixa ao mesmo tempo (10 rodadas): nunca dois pagamentos que somem mais que a conta", async () => {
    for (let k = 0; k < 10; k++) {
      const pid = await pedido(1000 + k);
      const c = await gerarCobrancaPix(db, caixa, { pedidoId: pid, chave: ch() }, prov);
      const pago = await prov.pagar(await txid(c.id));
      const r = await Promise.allSettled([
        tratarAvisoPix(bancos[0]!, prov, pago.aviso),
        receberPagamento(bancos[1]!, caixa, { pedidoId: pid, forma: "dinheiro", valorCentavos: 1000 + k, recebidoCentavos: 1000 + k, chave: ch() }),
      ]);
      const pg = await pagamentos(pid);
      expect(pg).toHaveLength(1);
      expect((await calcularConta(db, pid)).pagoCentavos).toBe(1000 + k);
      if (r[0].status === "rejected") throw r[0].reason;
    }
  });

  it("dois pagamentos diferentes no mesmo txid ao mesmo tempo: 1 pago, 1 alerta", async () => {
    const pid = await pedido(777);
    const c = await gerarCobrancaPix(db, caixa, { pedidoId: pid, chave: ch() }, prov);
    const t = await txid(c.id);
    const mk = (s: string) => ({ idPagamento: `REV${s}${suf.replace(/[^A-Za-z0-9]/g, "0")}`, txid: t, valorCentavos: 777, pagoEm: new Date() });
    const r = await Promise.all([tratarPagamentoPix(bancos[0]!, "simulador", mk("A"), "aviso"), tratarPagamentoPix(bancos[1]!, "simulador", mk("B"), "aviso")]);
    expect(r.sort()).toEqual(["conta_ja_paga", "pago"]);
    expect(await pagamentos(pid)).toHaveLength(1);
  });

  it("gerar duas vezes ao mesmo tempo com chaves diferentes: só uma aguardando", async () => {
    const pid = await pedido(555);
    const r = await Promise.allSettled([0, 1, 2].map((i) => gerarCobrancaPix(bancos[i]!, caixa, { pedidoId: pid, chave: ch() }, prov)));
    expect(r.filter((x) => x.status === "rejected").map((x) => String((x as PromiseRejectedResult).reason))).toEqual([]);
    const ag = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pix_cobranca WHERE pedido_id = ${pid} AND estado = 'aguardando'`.execute(db)).rows[0]!.n;
    expect(ag).toBe(1);
  });

  it("aviso e fechamento do caixa ao mesmo tempo (5 rodadas): ou entra no caixa ainda aberto, ou alerta; o fechamento sempre fecha", async () => {
    for (let k = 0; k < 5; k++) {
      const outro = await caixaAberto();
      const pid = await pedido(4321 + k);
      const c = await gerarCobrancaPix(db, outro, { pedidoId: pid, chave: ch() }, prov);
      const pago = await prov.pagar(await txid(c.id));
      const r = await Promise.allSettled([tratarAvisoPix(bancos[0]!, prov, pago.aviso), fecharCaixa(bancos[1]!, outro, { contado: {}, deixado: {}, chave: ch() })]);
      if (r[0].status === "rejected") throw r[0].reason;
      if (r[1].status === "rejected") throw r[1].reason;
      const [res] = r[0].value.resultados;
      expect(["pago", "cobranca_cancelada", "caixa_fechado"]).toContain(res);
      expect((await pagamentos(pid)).length).toBe(res === "pago" ? 1 : 0);
    }
  });

  it("dois workers ao mesmo tempo + aviso: 1 pago, sem falha", async () => {
    const pid = await pedido(888);
    const c = await gerarCobrancaPix(db, caixa, { pedidoId: pid, chave: ch() }, prov);
    const pago = await prov.pagar(await txid(c.id));
    const o = { intervaloSegundos: 0, esperaInicialSegundos: 0, porVolta: 1000 };
    const r = await Promise.all([conferirCobrancasPix(bancos[0]!, prov, o), conferirCobrancasPix(bancos[1]!, prov, o), tratarAvisoPix(bancos[2]!, prov, pago.aviso)]);
    expect(r[0].falhas + r[1].falhas).toBe(0);
    expect(await pagamentos(pid)).toHaveLength(1);
  });

  it("aviso com valores estranhos e assinatura válida: recusado como corpo inválido", async () => {
    const m = Math.floor(Date.now() / 1000);
    const assinar = (corpo: string) => ({ corpo, cabecalhos: { "x-simulacao-momento": String(m), "x-simulacao-assinatura": createHmac("sha256", SEG).update(`${m}.${corpo}`).digest("hex") } });
    const base = { pagamento: "REVX1", txid: null, em: new Date().toISOString() };
    for (const centavos of ["1000", 10.5, -1, 0, 1e9, null, true, "1e3"]) {
      const r = await tratarAvisoPix(db, prov, assinar(JSON.stringify({ pagamentos: [{ ...base, centavos }] })));
      expect(r.autentico, String(centavos)).toBe(false);
    }
    // 1e3 em JSON (número) vira 1000 inteiro: aceito (é um número válido).
    const ok = await tratarAvisoPix(db, prov, assinar(`{"pagamentos":[{"pagamento":"REVX2${suf.replace(/[^A-Za-z0-9]/g, "0")}","txid":null,"centavos":1e3,"em":"${base.em}"}]}`));
    expect(ok.resultados).toEqual(["txid_desconhecido"]);
    // Assinatura em maiúsculas / com espaço / com 63 caracteres: recusada sem exceção.
    const a = assinar(JSON.stringify({ pagamentos: [{ ...base, centavos: 1 }] }));
    for (const s of [a.cabecalhos["x-simulacao-assinatura"].toUpperCase(), " " + a.cabecalhos["x-simulacao-assinatura"], a.cabecalhos["x-simulacao-assinatura"].slice(1)])
      expect((await tratarAvisoPix(db, prov, { corpo: a.corpo, cabecalhos: { ...a.cabecalhos, "x-simulacao-assinatura": s } })).autentico).toBe(false);
    // Momento no futuro distante, assinado: recusado.
    const fut = String(m + 10_000); const corpo = a.corpo;
    expect((await tratarAvisoPix(db, prov, { corpo, cabecalhos: { "x-simulacao-momento": fut, "x-simulacao-assinatura": createHmac("sha256", SEG).update(`${fut}.${corpo}`).digest("hex") } })).autentico).toBe(false);
  });
});
