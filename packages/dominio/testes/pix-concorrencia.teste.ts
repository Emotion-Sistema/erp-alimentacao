/**
 * Pix integrado (E19; decisão 0043): concorrência e entradas estranhas, contra PostgreSQL real, em conexões separadas
 * (casos trazidos pela revisão). 20 avisos juntos; aviso junto do Pago manual do caixa; dois pagamentos no mesmo txid;
 * três "Gerar Pix" juntos; aviso junto do fechamento do caixa; dois workers e o aviso; valores e assinaturas estranhas;
 * estresse (avisos, fechamento, gerar outro e cancelar juntos); banco fora no fechamento com o aviso perdido.
 * Segredo do simulador: fictício, só aqui.
 */
import { randomUUID, createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ProvedorPixSimulado, SENHA_DE_TESTE, abrirCaixa, abrirPedido, calcularConta, conferirCobrancasPix, criarTerminal, cpfFicticio, criarUsuario,
  enviarRodada, fecharCaixa, gerarCobrancaPix, lancarItem, receberPagamento, salvarCategoria, salvarProduto, salvarTipoDeProducao,
  situacaoDoCaixa, tratarAvisoPix, tratarPagamentoPix, cancelarCobrancaPix, conferirPixAntesDeFechar, AVISO_SEM_RESPOSTA_DO_BANCO,
  type Ator, type ProvedorPix,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados, TODA_A_FILA } from "./apoio";

const SEG = "segredo-ficticio-revisor";
let db: Banco; let bancos: Banco[] = [];
let prov: ProvedorPixSimulado; let gerente: Ator; let atendente: Ator; let caixa: Ator; let cat = 0; let tipo = 0;
const suf = randomUUID().slice(0, 6); let n = 0; const ch = () => `rev-pix-${suf}-${++n}`;

async function caixaAberto(): Promise<Ator> {
  const login = `rev.cx.${suf}.${++n}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Rev ${suf} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  const a = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, gerente, { nome: `Rev ${suf} ${n}` })).id;
  await abrirCaixa(db, a, { terminalId: t, fundo: {}, checklist: (await situacaoDoCaixa(db, a)).checklist, chave: ch() });
  return a;
}
/** Pedidos deste arquivo (encerrados no fim, para não poluir os outros arquivos). */
const criados: number[] = [];
async function pedido(preco: number) {
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
  criados.push(pedidoId);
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
afterAll(async () => {
  // Não polui os outros arquivos (o banco de teste é o mesmo): os pedidos deste arquivo ainda abertos são encerrados
  // (o painel de contas e a tela da produção leem os abertos da loja, em lotes de 200 a 300). Regra de produção: igual.
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criados}::int[]), 'cancelado', ${gerente.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  for (const b of bancos) await b.destroy();
  await db.destroy();
});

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
    const o = { intervaloSegundos: 0, esperaInicialSegundos: 0, porVolta: TODA_A_FILA };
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

  it("estresse: 15 rodadas, 3 pedidos por caixa, avisos + fechamento + gerar outro + cancelar juntos: sem travamento nem pagamento a mais", async () => {
    for (let k = 0; k < 15; k++) {
      const cx = await caixaAberto();
      const pids = [await pedido(500 + k), await pedido(600 + k), await pedido(700 + k)];
      const cs = [] as { id: number }[];
      for (const pid of pids) cs.push(await gerarCobrancaPix(db, cx, { pedidoId: pid, chave: ch() }, prov));
      const pagos = await Promise.all(cs.slice(0, 2).map(async (c) => prov.pagar(await txid(c.id))));
      const r = await Promise.allSettled([
        tratarAvisoPix(bancos[0]!, prov, pagos[0]!.aviso),
        tratarAvisoPix(bancos[1]!, prov, pagos[1]!.aviso),
        fecharCaixa(bancos[2]!, cx, { contado: {}, deixado: {}, chave: ch() }),
        gerarCobrancaPix(bancos[3]!, cx, { pedidoId: pids[2]!, chave: ch() }, prov),
        cancelarCobrancaPix(bancos[4]!, cx, { id: cs[1]!.id }, prov),
        tratarAvisoPix(bancos[2]!, prov, pagos[0]!.aviso),
      ]);
      for (const [i, x] of r.entries())
        if (x.status === "rejected") expect(String((x as PromiseRejectedResult).reason), `rodada ${k} item ${i}`).not.toMatch(/deadlock|interno|violates/i);
      for (const [i, pid] of pids.entries()) {
        expect((await pagamentos(pid)).length, `pedido ${i}`).toBeLessThanOrEqual(1);
        expect((await calcularConta(db, pid)).saldoCentavos).toBeGreaterThanOrEqual(0);
      }
      const ag = (
        await sql<{ n: number }>`SELECT count(*)::int AS n FROM pix_cobranca c JOIN caixa_sessao s ON s.id = c.sessao_id
          WHERE s.operador_id = ${cx.usuarioId} AND c.estado = 'aguardando' AND s.fechada_em IS NOT NULL`.execute(db)
      ).rows[0]!.n;
      expect(ag, `rodada ${k}: Pix aguardando num caixa fechado`).toBe(0);
    }
  });

  it("banco fora no fechamento e aviso perdido: o worker acha o pagamento na cobrança cancelada e alerta, uma vez, sem Pago", async () => {
    const cx = await caixaAberto();
    const pid = await pedido(990);
    const c = await gerarCobrancaPix(db, cx, { pedidoId: pid, chave: ch() }, prov);
    await prov.pagar(await txid(c.id)); // pago no banco; o aviso se perde
    const fora: ProvedorPix = { nome: prov.nome, simulacao: true, criarCobranca: (e) => prov.criarCobranca(e), consultarCobranca: () => Promise.reject(new Error("fora")), conferirAviso: (a) => prov.conferirAviso(a), devolver: (e) => prov.devolver(e), consultarDevolucao: (c) => prov.consultarDevolucao(c) };
    expect(await conferirPixAntesDeFechar(db, cx, fora, { esperaDoProvedorMs: 100 })).toEqual({ pagos: 0, esperando: 1, semResposta: 1 });
    expect((await fecharCaixa(db, cx, { contado: {}, deixado: {}, chave: ch() })).pixCancelados).toBe(1);
    // O banco volta; o worker roda várias vezes.
    for (let i = 0; i < 3; i++) await conferirCobrancasPix(db, prov, { intervaloSegundos: 0, esperaInicialSegundos: 0, porVolta: TODA_A_FILA });
    const alertas = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'caixa.pix' AND (dados ->> 'cobrancaId')::int = ${c.id}`.execute(db)).rows;
    expect(alertas).toHaveLength(1);
    expect(alertas[0]!.texto).toContain("o caixa de quem gerou foi fechado antes de o banco confirmar");
    expect(await pagamentos(pid)).toHaveLength(0);
    // Depois de tratado, a encerrada sai da conferência.
    const r = await conferirCobrancasPix(db, prov, { intervaloSegundos: 0, esperaInicialSegundos: 0, porVolta: TODA_A_FILA });
    expect(r.alertas).toBe(0);
  });

  it("cancelar e gerar outro com o banco fora: avisam para perguntar ao cliente; o worker acha o pagamento depois", async () => {
    const fora: ProvedorPix = { nome: prov.nome, simulacao: true, criarCobranca: (e) => prov.criarCobranca(e), consultarCobranca: () => new Promise(() => undefined), conferirAviso: (a) => prov.conferirAviso(a), devolver: (e) => prov.devolver(e), consultarDevolucao: (c) => prov.consultarDevolucao(c) };
    const p1 = await pedido(1110);
    const c1 = await gerarCobrancaPix(db, caixa, { pedidoId: p1, chave: ch() }, prov);
    await prov.pagar(await txid(c1.id));
    const cancelada = await cancelarCobrancaPix(db, caixa, { id: c1.id }, fora, { esperaDoProvedorMs: 100 });
    expect(cancelada).toMatchObject({ estado: "cancelada", aviso: AVISO_SEM_RESPOSTA_DO_BANCO });
    const p2 = await pedido(1120);
    const a = await gerarCobrancaPix(db, caixa, { pedidoId: p2, chave: ch() }, prov);
    await prov.pagar(await txid(a.id));
    // O mesmo prazo vale para a consulta (que nunca responde: estoura e vira o aviso) e para a criação, que aqui é uma
    // gravação de verdade do simulador por outra conexão. Com 100 ms ela estourava com a suíte inteira rodando (semente
    // 8642, 17/12/2026: "o provedor Pix não respondeu a tempo" na criação). 2 s cabem a gravação e ainda provam a espera.
    const b = await gerarCobrancaPix(db, caixa, { pedidoId: p2, chave: ch() }, fora, { esperaDoProvedorMs: 2000 });
    expect(b).toMatchObject({ estado: "aguardando", aviso: AVISO_SEM_RESPOSTA_DO_BANCO });
    expect(b.id).not.toBe(a.id);
    await conferirCobrancasPix(db, prov, { intervaloSegundos: 0, esperaInicialSegundos: 0, porVolta: TODA_A_FILA });
    for (const id of [c1.id, a.id])
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'caixa.pix' AND (dados ->> 'cobrancaId')::int = ${id}`.execute(db)).rows[0]!.n, `cobrança ${id}`).toBe(1);
    expect(await pagamentos(p1)).toHaveLength(0);
    expect(await pagamentos(p2)).toHaveLength(0);
    // Com o banco respondendo, nenhum aviso.
    const p3 = await pedido(1130);
    const c3 = await gerarCobrancaPix(db, caixa, { pedidoId: p3, chave: ch() }, prov);
    expect((await cancelarCobrancaPix(db, caixa, { id: c3.id }, prov)).aviso).toBeUndefined();
  });

  it("fechamento com o banco fora consulta as cobranças juntas (não soma o tempo de cada uma)", async () => {
    const cx = await caixaAberto();
    for (let i = 0; i < 6; i++) await gerarCobrancaPix(db, cx, { pedidoId: await pedido(1200 + i), chave: ch() }, prov);
    const mudo: ProvedorPix = { nome: prov.nome, simulacao: true, criarCobranca: (e) => prov.criarCobranca(e), consultarCobranca: () => new Promise(() => undefined), conferirAviso: (a) => prov.conferirAviso(a), devolver: (e) => prov.devolver(e), consultarDevolucao: (c) => prov.consultarDevolucao(c) };
    const inicio = Date.now();
    expect(await conferirPixAntesDeFechar(db, cx, mudo, { esperaDoProvedorMs: 400 })).toEqual({ pagos: 0, esperando: 6, semResposta: 6 });
    // 6 cobranças, 5 de cada vez: duas esperas de 400 ms, não seis.
    expect(Date.now() - inicio).toBeLessThan(6 * 400);
  });
});
