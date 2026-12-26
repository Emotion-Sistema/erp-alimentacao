/**
 * Pix online pago com o aviso perdido e o provedor fora do ar no vencimento (faxina, defeito 8), e o Pix do totem cancelado e
 * pago (defeito 9; decisão 0066, H42). Contra PostgreSQL real, com o papel de cada processo (o worker confere e devolve, a
 * gestão recebe o aviso, o totem cancela), só dados fictícios e o provedor de SIMULAÇÃO.
 * A conferência continua perguntando pelas encerradas até 30 minutos depois da validade (a janela do Pix do caixa, decisão
 * 0043): achou pago, uma devolução só, o pedido não reabre e o estoque não muda.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  cadastrarTotem,
  cancelarNoTotem,
  CONFERENCIA_ONLINE,
  CONFERENCIA_PIX,
  conferirEstoque,
  conferirPagamentosOnline,
  estoqueDoItem,
  hashToken,
  pagarNoTotem,
  pagarPedidoOnline,
  parearTotem,
  processarDevolucoesOnline,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  tratarAvisoPix,
  verPedidoOnline,
  type Ator,
  type ProvedorPix,
  type TotemNoServidor,
} from "../src/index";
import { reservadoAtivo } from "../src/estoque-reserva-saldo";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, bancoDoTotem, prepararDados, TODA_A_FILA, telefoneDeTeste, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let loja: Banco;
let app: Banco;
let worker: Banco;
/** O segundo worker (outra conexão): duas voltas ao mesmo tempo. */
let outroWorker: Banco;
let totemDb: Banco;
let gerente: Ator;
let cat: number;
let chapa: number;
let banco: ProvedorPixSimulado;
let carne: number;
let item: number;
let prato: number;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };

/** O provedor de um teste só (outro nome): a fila dele não tem os pagamentos dos outros testes nem dos outros arquivos. */
let provedores = 0;
let fora = false;
const mudos = new Set<string>();
let consultados: string[] = [];
function novoProvedor(): ProvedorPix {
  return {
    nome: `encerradas_${sufixo}_${++provedores}`,
    simulacao: true,
    criarCobranca: (e) => banco.criarCobranca(e),
    consultarCobranca: (txid) => {
      consultados.push(txid);
      return fora || mudos.has(txid) ? Promise.reject(new Error("banco fora do ar (teste)")) : banco.consultarCobranca(txid);
    },
    conferirAviso: (a) => banco.conferirAviso(a),
    devolver: (e) => banco.devolver(e),
    consultarDevolucao: (c) => banco.consultarDevolucao(c),
  };
}
let prov: ProvedorPix;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  app = await bancoDoPapel(db, "erp_app");
  worker = await bancoDoPapel(db, "erp_worker");
  outroWorker = await bancoDoPapel(db, "erp_worker");
  totemDb = await bancoDoTotem(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  cat = (await salvarCategoria(db, gerente, { nome: `Encerradas ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa Encerradas ${sufixo}`, area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  banco = new ProvedorPixSimulado(db);
  carne = (await salvarIngrediente(db, gerente, { nome: `Carne Encerradas ${sufixo}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "100", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, gerente, { nome: `Burger Encerradas ${sufixo}`, categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  item = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${carne}`.execute(db)).rows[0]!.id;
});
beforeEach(() => {
  prov = novoProvedor();
  fora = false;
  mudos.clear();
  consultados = [];
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
  // Nenhum teste deste arquivo baixa estoque nem deixa reserva: o físico e o reservado são sempre os do começo.
  expect({ F: Number((await estoqueDoItem(db, gerente, { ingredienteId: carne })).total), R: Number(await reservadoAtivo(db, item, "cozinha")) }).toEqual({ F: 100, R: 0 });
});
afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  for (const b of [loja, app, worker, outroWorker, totemDb, db]) await b.destroy();
});

/** "Pagar" na loja online por Pix: a cobrança, o pedido e o link. */
async function pagarNaLoja() {
  const chave = `enc-${randomUUID()}`;
  const r = await pagarPedidoOnline(
    loja,
    { chave, receber: "retirada", itens: [{ produtoId: prato, quantidade: 1 }], cliente: { nome: "Cliente Teste", telefone: telefoneDeTeste() }, forma: "pix", totalVistoCentavos: 2500 },
    { contaId: null },
    prov,
  );
  const x = (await sql<{ id: number; pedido: number; txid: string }>`SELECT lp.id, o.pedido_id AS pedido, lp.txid FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
    WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!;
  return { ...x, link: r.acompanhar };
}
/** Passa o tempo desta cobrança, no sistema e no banco simulado (as horas dela vão para trás, com os gatilhos desligados). */
const passar = (id: number, minutos: number) =>
  db.transaction().execute(async (t) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(t);
    await sql`UPDATE loja_pagamento SET expira_em = expira_em - make_interval(mins => ${minutos}), criado_em = criado_em - make_interval(mins => ${minutos}),
      conferida_em = conferida_em - make_interval(mins => ${minutos}), encerrado_em = encerrado_em - make_interval(mins => ${minutos}) WHERE id = ${id}`.execute(t);
    await sql`UPDATE pix_simulador_pagamento SET pago_em = pago_em - make_interval(mins => ${minutos}) WHERE txid = (SELECT txid FROM loja_pagamento WHERE id = ${id})`.execute(t);
  });
/** Passa da validade e da margem (a validade é a gravada na cobrança, com um minuto a mais que a margem). */
const vencer = async (id: number) => {
  const falta = (await sql<{ m: number }>`SELECT ceil(extract(epoch FROM expira_em - clock_timestamp()) / 60)::int AS m FROM loja_pagamento WHERE id = ${id}`.execute(db)).rows[0]!.m;
  await passar(id, falta + CONFERENCIA_ONLINE.margemDeExpiracaoSegundos / 60 + 1);
};
/** Uma volta do worker com os limites de verdade: a conferência e as devoluções. */
const volta = async (w: Banco = worker) => {
  const r = await conferirPagamentosOnline(w, prov);
  await processarDevolucoesOnline(w, { pix: prov, cartao: null }, { porVolta: TODA_A_FILA });
  return r;
};
/** Tudo o que esta cobrança e o pedido dela gravaram. */
const situacao = async (id: number) =>
  (
    await sql<{ estado: string; motivo: string | null; devolucoes: number; devolvido: number; alertas: number; fim: string | null; baixas: number; tickets: number; pagos: number }>`
      SELECT lp.estado, lp.motivo, (SELECT count(*)::int FROM loja_estorno e WHERE e.loja_pagamento_id = lp.id) AS devolucoes,
        (SELECT coalesce(sum(e.valor_centavos), 0)::int FROM loja_estorno e WHERE e.loja_pagamento_id = lp.id AND e.estado = 'estornado') AS devolvido,
        (SELECT count(*)::int FROM aviso a WHERE a.tipo = 'loja_online.a_devolver' AND a.dados ->> 'lojaPagamentoId' = lp.id::text) AS alertas,
        f.situacao AS fim, (SELECT count(*)::int FROM pedido_rodada r WHERE r.pedido_id = o.pedido_id AND r.movimento_id IS NOT NULL) AS baixas,
        (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = o.pedido_id) AS tickets,
        (SELECT count(*)::int FROM pedido_pagamento p WHERE p.pedido_id = o.pedido_id) AS pagos
      FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id LEFT JOIN pedido_fim f ON f.pedido_id = o.pedido_id WHERE lp.id = ${id}`.execute(db)
  ).rows[0]!;
/** O pedido não foi feito e nada foi devolvido. */
const PARADO = { devolucoes: 0, devolvido: 0, alertas: 0, fim: "cancelado", baixas: 0, tickets: 0, pagos: 0 };
/** O pedido não foi feito e o dinheiro voltou inteiro, uma vez, com um alerta. */
const DEVOLVIDO = { ...PARADO, estado: "estornado", devolucoes: 1, devolvido: 2500, alertas: 1 };

describe("Pix online pago com o aviso perdido e o provedor fora do ar no vencimento (defeito 8)", () => {
  /** Pago no banco, o aviso não chega, e o provedor está fora na conferência do vencimento. */
  async function pagoQueVenceu(opcoes: { valorCentavos?: number } = {}) {
    const x = await pagarNaLoja();
    await banco.pagar(x.txid, opcoes);
    fora = true;
    await vencer(x.id);
    expect(await volta()).toMatchObject({ expirados: 1, pagos: 0 });
    expect(await situacao(x.id)).toEqual({ ...PARADO, estado: "expirado", motivo: "expirado" });
    return x;
  }

  /** O aviso do banco que chega agora, pela gestão (pagar de novo no banco simulado devolve o mesmo pagamento, assinado agora). */
  const avisoAtrasado = async (txid: string) => {
    const { aviso } = await banco.pagar(txid);
    return () => tratarAvisoPix(app, prov, aviso);
  };

  it("a janela é a do Pix do caixa (30 minutos depois da validade, cada uma no máximo a cada 60 s)", () => {
    expect([CONFERENCIA_ONLINE.encerradasMinutos, CONFERENCIA_ONLINE.encerradasIntervaloSegundos]).toEqual([CONFERENCIA_PIX.encerradasMinutos, CONFERENCIA_PIX.intervaloSegundos]);
  });

  it("o provedor volta: o dinheiro é achado e devolvido uma vez; o pedido não reabre nem baixa estoque", async () => {
    const x = await pagoQueVenceu();
    // Logo depois (menos de 60 s da última pergunta): ainda não pergunta de novo.
    fora = false;
    consultados = [];
    expect((await volta()).pagos).toBe(0);
    expect(consultados).toEqual([]);
    await passar(x.id, 2);
    expect(await volta()).toMatchObject({ pagos: 1, falhas: 0 });
    // Pago dentro do prazo, achado depois: o motivo certo.
    expect(await situacao(x.id)).toEqual({ ...DEVOLVIDO, motivo: "confirmado_apos_encerrar" });
    expect((await verPedidoOnline(db, x.link))?.situacao).not.toMatch(/pago|aguardando_pagamento/);
    // As voltas seguintes não perguntam mais nem devolvem de novo.
    consultados = [];
    for (let i = 0; i < 3; i++) {
      await passar(x.id, 2);
      await volta();
    }
    expect(consultados).toEqual([]);
    expect(await situacao(x.id)).toEqual({ ...DEVOLVIDO, motivo: "confirmado_apos_encerrar" });
  });

  it("o aviso atrasado chega junto com a volta: uma devolução só (nas duas ordens e ao mesmo tempo)", async () => {
    for (let i = 0; i < 6; i++) {
      const x = await pagoQueVenceu();
      fora = false;
      await passar(x.id, 2);
      const avisar = await avisoAtrasado(x.txid);
      if (i === 0) {
        expect((await avisar()).resultados).toEqual(["cobranca_expirada"]);
        await volta();
      } else if (i === 1) {
        await volta();
        expect((await avisar()).resultados).toEqual(["repetido"]);
      } else await Promise.all([avisar(), volta(), avisar()]);
      await volta();
      expect(await situacao(x.id), `vez ${i}`).toEqual({ ...DEVOLVIDO, motivo: "confirmado_apos_encerrar" });
    }
  });

  it("duas voltas ao mesmo tempo (dois workers): uma devolução só", async () => {
    for (let i = 0; i < 5; i++) {
      const x = await pagoQueVenceu();
      fora = false;
      await passar(x.id, 2);
      await Promise.all([volta(worker), volta(outroWorker)]);
      await volta();
      expect(await situacao(x.id), `vez ${i}`).toEqual({ ...DEVOLVIDO, motivo: "confirmado_apos_encerrar" });
    }
  });

  it("valor diferente: volta o que a pessoa pagou, inteiro", async () => {
    const x = await pagoQueVenceu({ valorCentavos: 1900 });
    fora = false;
    await passar(x.id, 2);
    await volta();
    expect(await situacao(x.id)).toEqual({ ...DEVOLVIDO, motivo: "confirmado_apos_encerrar", devolvido: 1900 });
  });

  it("o provedor fica mudo o tempo todo: pergunta até 30 minutos depois da validade e para, sem alerta (como o Pix do caixa)", async () => {
    const x = await pagoQueVenceu();
    consultados = [];
    let voltas = 0;
    // Está 1 a 2 minutos depois da validade e da margem de 1; de 5 em 5 minutos, até sair da janela.
    const dentro = async () => (await sql<{ v: boolean }>`SELECT expira_em + interval '30 minutes' >= clock_timestamp() AS v FROM loja_pagamento WHERE id = ${x.id}`.execute(db)).rows[0]!.v;
    for (await passar(x.id, 5); await dentro(); await passar(x.id, 5)) {
      expect((await volta()).semResposta).toBe(1);
      voltas++;
    }
    expect(voltas).toBeGreaterThanOrEqual(5);
    expect(consultados).toHaveLength(voltas);
    // Passou da janela: não pergunta mais, nem com o provedor de volta. O aviso do provedor, se chegar, ainda devolve.
    fora = false;
    await volta();
    expect(consultados).toHaveLength(voltas);
    expect(await situacao(x.id)).toEqual({ ...PARADO, estado: "expirado", motivo: "expirado" });
    expect((await (await avisoAtrasado(x.txid))()).resultados).toEqual(["cobranca_expirada"]);
    await volta();
    expect(await situacao(x.id)).toEqual({ ...DEVOLVIDO, motivo: "confirmado_apos_encerrar" });
  });

  it("vencido e não pago: continua expirado, sem devolução nem alerta", async () => {
    const x = await pagarNaLoja();
    await vencer(x.id);
    await volta();
    for (let i = 0; i < 3; i++) {
      await passar(x.id, 2);
      expect(await volta()).toEqual({ pagos: 0, expirados: 0, falhas: 0, semResposta: 0, incertos: 0 });
    }
    expect(await situacao(x.id)).toEqual({ ...PARADO, estado: "expirado", motivo: "expirado" });
  });

  it("a fila: as abertas primeiro; as encerradas têm vagas só delas e a que não responde vai para o fim", async () => {
    const vencidas = [await pagarNaLoja(), await pagarNaLoja(), await pagarNaLoja()];
    for (const v of vencidas) await vencer(v.id);
    await volta();
    for (const v of vencidas) await passar(v.id, 2);
    mudos.add(vencidas[0]!.txid);
    const abertas = [await pagarNaLoja(), await pagarNaLoja()];
    // Uma aberta e uma encerrada por volta, com mais abertas do que cabem na volta.
    const conferencia = { porVolta: 1, esperaInicialSegundos: -1, intervaloSegundos: -1, encerradasPorVolta: 1, encerradasIntervaloSegundos: -1 };
    const voltas: string[][] = [];
    for (let i = 0; i < 3; i++) {
      consultados = [];
      await conferirPagamentosOnline(worker, prov, { conferencia });
      voltas.push(consultados);
    }
    const daAberta = new Set(abertas.map((a) => a.txid));
    for (const v of voltas) expect([v.length, daAberta.has(v[0]!), daAberta.has(v[1]!)]).toEqual([2, true, false]);
    expect(new Set(voltas.map((v) => v[1]))).toEqual(new Set(vencidas.map((v) => v.txid)));
    // As duas abertas não ficam para os outros testes: vencem.
    for (const a of abertas) await vencer(a.id);
    await volta();
  });
});

describe("Pix do totem cancelado e pago com o aviso perdido (defeito 9; decisão 0066, H42)", () => {
  let totem: TotemNoServidor;
  beforeAll(async () => {
    await zerarJanelaDoTotem(db);
    await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
    const c = await cadastrarTotem(db, gerente, { nome: `Totem Encerradas ${sufixo}` });
    const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: "10.78.0.1" });
    totem = { ...r.totem, tokenResumo: hashToken(r.token) };
  });
  async function pagarNoAparelho() {
    const p = { ...prov, criarCobranca: (e: Parameters<ProvedorPix["criarCobranca"]>[0]) => new ProvedorPixSimulado(totemDb).criarCobranca(e) };
    const { cobrancaId } = await pagarNoTotem(totemDb, totem, { chave: `totem-${randomUUID()}`, modo: "aqui", itens: [{ produtoId: prato, quantidade: 1 }], totalVistoCentavos: 2500 }, p);
    return { id: cobrancaId, txid: (await sql<{ txid: string }>`SELECT txid FROM loja_pagamento WHERE id = ${cobrancaId}`.execute(db)).rows[0]!.txid };
  }

  it("já pago e o provedor mudo ao cancelar: o worker acha e devolve uma vez", async () => {
    const x = await pagarNoAparelho();
    await banco.pagar(x.txid);
    fora = true;
    expect(await cancelarNoTotem(totemDb, totem, x.id, prov)).toEqual({ estado: "cancelado" });
    expect(await situacao(x.id)).toEqual({ ...PARADO, estado: "falhou", motivo: "cobranca_encerrada" });
    fora = false;
    await passar(x.id, 2);
    await volta();
    expect(await situacao(x.id)).toMatchObject(DEVOLVIDO);
  });

  it("cancelado e o QR pago depois: o worker acha e devolve uma vez", async () => {
    const x = await pagarNoAparelho();
    expect(await cancelarNoTotem(totemDb, totem, x.id, prov)).toEqual({ estado: "cancelado" });
    await passar(x.id, 2);
    await volta(); // ainda não pago: nada
    expect(await situacao(x.id)).toEqual({ ...PARADO, estado: "falhou", motivo: "cobranca_encerrada" });
    await banco.pagar(x.txid);
    for (let i = 0; i < 3; i++) {
      await passar(x.id, 2);
      await volta();
    }
    expect(await situacao(x.id)).toMatchObject(DEVOLVIDO);
  });
});
