/**
 * Portão 3, revisão de segurança da área pública (parte A), achados M2 e M5 (migração 0132). Contra PostgreSQL real, com os
 * PAPÉIS de verdade: a loja pública (erp_loja), o worker (erp_worker) e a gestão (erp_app). Só dados fictícios.
 *
 * M2: a loja pública não confirma pagamento online. A sonda S3 (o papel da loja chamando tratarPagamentoOnlineNaTrx com um
 *     pagamento inventado) dava "pago" e um ticket na cozinha; agora o banco recusa. Quem confirma: a consulta do worker e o
 *     aviso assinado na gestão. A volta da tela (o cartão logo depois de cobrar e o "Simular pagamento") continua: a loja pede
 *     a conferência e o cliente vê "pago" quando o worker responde.
 * M5: a chave do carrinho não é a senha do pedido. No banco fica só o resumo dela; o "Pagar" repetido só vale com o MESMO
 *     corpo (sonda S2: só a chave, com outro corpo, devolvia link novo, o primeiro nome e o endereço); e há teto de links
 *     por janela.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  conferirEstoque,
  conferirPagamentoPedido,
  encerrarSemPagamento,
  enviarRodada,
  lancarItem,
  pedirConferencia,
  conferirPagamentosPedidos,
  ErroDeRegra,
  LINKS_DO_PAGAR_REPETIDO,
  PAGAR_REPETIDO_DIFERENTE,
  pagarPedidoOnline,
  ProvedorCartaoSimulado,
  ProvedorPixSimulado,
  registrarEntrada,
  resumoDaChaveDoCarrinho,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  simularPagamentoOnline,
  tratarAvisoPix,
  tratarPagamentoOnlineNaTrx,
  tratarPagamentoPix,
  verPedidoOnline,
  type Ator,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, bancoDoTotem, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let worker: Banco;
let app: Banco;
let gerente: Ator;
let prato: number;
let bairroId: number;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const token = () => `SIMTOKA${randomUUID().replace(/-/g, "").slice(0, 24)}`;
// Desde a 0198 a confirmação inventada para já no envio à cozinha (a outbox não aceita da loja o evento do pedido que espera o
// Pix): "só grava na fila interna".
const RECUSA_DA_LOJA = /A loja pública (não grava o pagamento do provedor|não confirma pagamento online|só cria a cobrança online em "criando"|só grava na fila interna)/;
const SEM_PERMISSAO = /permission denied|permissão negada/;

/**
 * Os provedores de simulação com um nome SÓ deste arquivo: o "worker" de teste que roda em paralelo aqui só pega as
 * conferências pedidas destas cobranças (os outros arquivos, no mesmo banco, têm as suas e o seu próprio provedor).
 */
const PIX_DESTE = "sim_p3pago";
const CARTAO_DESTE = "cartao_p3pago";
function comNome<T extends object>(p: T, nomeDoProvedor: string): T {
  return Object.assign(Object.create(Object.getPrototypeOf(p) as object) as T, p, { nome: nomeDoProvedor });
}
const pixDe = (banco: Banco) => comNome(new ProvedorPixSimulado(banco), PIX_DESTE);
const cartaoDe = (banco: Banco) => comNome(new ProvedorCartaoSimulado(banco), CARTAO_DESTE);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  worker = await bancoDoPapel(db, "erp_worker");
  app = await bancoDoPapel(db, "erp_app");
  gerente = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, gerente, { nome: `Pago só provedor ${sufixo}` })).id;
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa P3 ${sufixo}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  const nomeDoBairro = `Bairro P3 ${sufixo}`;
  bairroId = (await salvarBairroDaLojaOnline(db, gerente, { nome: nomeDoBairro, taxaCentavos: 500, minutosEntrega: 30 })).bairros.find((b) => b.nome === nomeDoBairro)!.id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100 });
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await Promise.all([loja.destroy(), worker.destroy(), app.destroy()]);
  await db.destroy();
});

async function erroDe(p: Promise<unknown>): Promise<Error & { codigo?: string; dados?: unknown }> {
  try {
    await p;
  } catch (e) {
    return e as Error & { codigo?: string; dados?: unknown };
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

const retirada = (extra: Record<string, unknown> = {}) => ({
  chave: `p3pago-${randomUUID()}`,
  receber: "retirada",
  itens: [{ produtoId: prato, quantidade: 1 }],
  cliente: { nome: "Cliente Pago Teste", telefone: telefoneDeTeste() },
  forma: "pix",
  totalVistoCentavos: 2500,
  ...extra,
});
async function doCarrinho(chave: string) {
  return (
    await sql<{ pagamento: number; pedido: number; loja: number; estado: string; txid: string | null; valor: number; pedida: boolean }>`
      SELECT lp.id AS pagamento, o.pedido_id AS pedido, o.id AS loja, lp.estado, lp.txid, lp.valor_centavos AS valor, lp.conferir_pedido_em IS NOT NULL AS pedida
      FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = ${resumoDaChaveDoCarrinho(chave)}`.execute(db)
  ).rows[0]!;
}
async function efeitos(pedidoId: number) {
  return (
    await sql<Record<string, number>>`SELECT
      (SELECT count(*)::int FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada' AND movimento_id IS NOT NULL) AS baixas,
      (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
      (SELECT count(*)::int FROM pedido_pagamento WHERE pedido_id = ${pedidoId}) AS pagos`.execute(db)
  ).rows[0]!;
}
const links = async (lojaPedidoId: number) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido_link WHERE loja_pedido_id = ${lojaPedidoId}`.execute(db)).rows[0]!.n;

/** O worker de teste: a volta das conferências pedidas a cada 100 ms, no papel erp_worker, só com os provedores deste arquivo. */
function workerRodando(): () => Promise<void> {
  let parar = false;
  const pix = pixDe(worker);
  const cartao = cartaoDe(worker);
  const voltas = (async () => {
    while (!parar) {
      await conferirPagamentosPedidos(worker, pix, { cartao, porVolta: 200 });
      await new Promise((ok) => setTimeout(ok, 100));
    }
  })();
  return async () => {
    parar = true;
    await voltas;
  };
}

describe("M2: a loja pública não confirma pagamento online (só o provedor, pelo worker ou pelo aviso na gestão)", () => {
  it("sonda S3: a loja chamando a confirmação com um pagamento inventado é recusada pelo banco; nada vai para a cozinha", async () => {
    const pixLoja = pixDe(loja);
    const c = retirada();
    await pagarPedidoOnline(loja, c, { contaId: null }, pixLoja);
    const x = await doCarrinho(c.chave);
    expect(x.estado).toBe("aguardando");
    const inventado = { idPagamento: `INVENTADO${randomUUID().replace(/-/g, "").slice(0, 20)}`, txid: x.txid, valorCentavos: x.valor, pagoEm: new Date() };
    // A sonda, igual à da revisão: a confirmação dentro de uma transação da loja.
    const e = await erroDe(loja.transaction().execute((trx) => tratarPagamentoOnlineNaTrx(trx, x.pagamento, inventado)));
    expect(e.message).toMatch(RECUSA_DA_LOJA);
    // Pelo caminho inteiro do aviso (o registro e a confirmação), a loja também não passa: nem lê nem grava o registro.
    expect((await erroDe(tratarPagamentoPix(loja, pixLoja.nome, inventado, "conferencia"))).message).toMatch(SEM_PERMISSAO);
    expect((await erroDe(tratarAvisoPix(loja, pixLoja, pixLoja.assinarAviso([inventado])))).message).toMatch(SEM_PERMISSAO);
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "aguardando" });
    expect(await efeitos(x.pedido)).toEqual({ baixas: 0, tickets: 0, pagos: 0 });
  });

  it("direto no banco, no papel da loja: nada de pago, a devolver, pagamento do provedor, hora da consulta nem registro de aviso", async () => {
    const c = retirada();
    const { acompanhar: link } = await pagarPedidoOnline(loja, c, { contaId: null }, pixDe(loja));
    const x = await doCarrinho(c.chave);
    const tentar = (q: ReturnType<typeof sql>) => erroDe(loja.transaction().execute((trx) => q.execute(trx)));
    expect((await tentar(sql`UPDATE loja_pagamento SET estado = 'pago', motivo = 'pago', id_pagamento = 'FORJADO1', valor_pago_centavos = valor_centavos,
      pago_em = now(), encerrado_em = now() WHERE id = ${x.pagamento}`)).message).toMatch(RECUSA_DA_LOJA);
    expect((await tentar(sql`UPDATE loja_pagamento SET estado = 'estorno_pendente', motivo = 'sem_estoque', id_pagamento = 'FORJADO2',
      valor_pago_centavos = valor_centavos, pago_em = now(), encerrado_em = now() WHERE id = ${x.pagamento}`)).message).toMatch(RECUSA_DA_LOJA);
    // Só o estado (sem o pagamento do provedor): a regra do estado recusa do mesmo jeito.
    expect((await tentar(sql`UPDATE loja_pagamento SET estado = 'pago', motivo = 'pago', encerrado_em = now() WHERE id = ${x.pagamento}`)).message).toMatch(
      /não confirma pagamento online/,
    );
    expect((await tentar(sql`UPDATE loja_pagamento SET conferida_em = now() WHERE id = ${x.pagamento}`)).message).toMatch(RECUSA_DA_LOJA);
    // Uma cobrança nova já paga: desde a Segurança S3 (migração 0203) a loja nem tem as colunas do estado, do pagamento do
    // provedor e das horas (insere a cobrança só pelas colunas do "Pagar"; o resto é do banco e do worker).
    expect((await tentar(sql`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, estado, txid, copia_e_cola, expira_em,
      id_pagamento, valor_pago_centavos, pago_em, encerrado_em, motivo) VALUES (${x.loja}, 'pix', 'simulador', 2500, 'pago', 'FORJADOTX', 'copia-forjada',
      now(), 'FORJADO3', 2500, now(), now(), 'pago')`)).message).toMatch(SEM_PERMISSAO);
    for (const coluna of ["estado", "id_pagamento", "valor_pago_centavos", "pago_em", "encerrado_em", "motivo", "copia_e_cola", "criado_em", "id"])
      expect(
        (await sql<{ p: boolean }>`SELECT has_column_privilege('erp_loja', 'loja_pagamento', ${coluna}, 'INSERT') AS p`.execute(db)).rows[0]!.p,
        coluna,
      ).toBe(false);
    // O registro dos avisos (um "já tratado" falso faria o aviso verdadeiro virar "repetido"): sem permissão nenhuma.
    expect((await tentar(sql`INSERT INTO pix_aviso (provedor, origem, autentico, id_pagamento, resultado) VALUES ('simulador', 'aviso', true, 'FORJADO4', 'pago')`)).message).toMatch(
      SEM_PERMISSAO,
    );
    expect((await tentar(sql`SELECT count(*) FROM pix_aviso`)).message).toMatch(SEM_PERMISSAO);
    // O que a loja continua podendo: pedir a conferência e as saídas sem dinheiro (aqui, desfeitas no fim). A saída, só com o link
    // do próprio cliente nesta transação (migração 0215, Segurança S7a).
    const desfeito = await erroDe(
      loja.transaction().execute(async (trx) => {
        await sql`UPDATE loja_pagamento SET conferir_pedido_em = clock_timestamp() WHERE id = ${x.pagamento}`.execute(trx);
        await sql`SELECT set_config('erp.loja_link', ${link}, true)`.execute(trx);
        await sql`UPDATE loja_pagamento SET estado = 'expirado', motivo = 'expirado', encerrado_em = now() WHERE id = ${x.pagamento}`.execute(trx);
        throw new Error("desfaz");
      }),
    );
    expect(desfeito.message).toBe("desfaz");
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "aguardando" });
    expect(await efeitos(x.pedido)).toEqual({ baixas: 0, tickets: 0, pagos: 0 });
  });

  it("o mesmo gatilho vale para o papel do totem (T2a), com as permissões de verdade dele: sem pago", async () => {
    const c = retirada();
    await pagarPedidoOnline(loja, c, { contaId: null }, pixDe(loja));
    const x = await doCarrinho(c.chave);
    // O papel do totem (erp_totem) com as permissões que a implantação dá (permissoesDoTotem): ele muda o estado, o motivo e
    // o encerramento da cobrança (as colunas dele), mas o "pago" é recusado pelo gatilho da 0132 antes de qualquer outro.
    const totemDb = await bancoDoTotem(db);
    try {
      const e = await erroDe(sql`UPDATE loja_pagamento SET estado = 'pago', motivo = 'pago', encerrado_em = now() WHERE id = ${x.pagamento}`.execute(totemDb));
      expect(e.message).toMatch(/não confirma pagamento online/);
      // O pagamento do provedor nem é coluna dele (a permissão por coluna recusa antes).
      expect((await erroDe(sql`UPDATE loja_pagamento SET id_pagamento = 'TOTEMFORJADO' WHERE id = ${x.pagamento}`.execute(totemDb))).message).toMatch(SEM_PERMISSAO);
    } finally {
      await totemDb.destroy();
    }
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "aguardando" });
  });

  it("o worker confirma pela consulta ao provedor, e a gestão pelo aviso assinado: uma baixa, um ticket; repetido não faz nada", async () => {
    // 1. Pela consulta do worker (o banco simulado recebeu; o aviso se perdeu).
    const c1 = retirada();
    await pagarPedidoOnline(loja, c1, { contaId: null }, pixDe(loja));
    const x1 = await doCarrinho(c1.chave);
    await pixDe(loja).pagarNoBanco(x1.txid!);
    // A loja não consegue fazer a conferência dela mesma (nem a hora da consulta ela grava).
    expect((await erroDe(conferirPagamentoPedido(loja, x1.pagamento, { pix: pixDe(loja) }))).message).toMatch(RECUSA_DA_LOJA);
    expect(await efeitos(x1.pedido)).toEqual({ baixas: 0, tickets: 0, pagos: 0 });
    expect(await conferirPagamentoPedido(worker, x1.pagamento, { pix: pixDe(worker) })).toBe("paga");
    expect(await doCarrinho(c1.chave)).toMatchObject({ estado: "pago" });
    expect(await efeitos(x1.pedido)).toEqual({ baixas: 1, tickets: 1, pagos: 1 });
    // Consultar de novo: já pago, nada novo.
    expect(await conferirPagamentoPedido(worker, x1.pagamento, { pix: pixDe(worker) })).toBeNull();
    expect(await efeitos(x1.pedido)).toEqual({ baixas: 1, tickets: 1, pagos: 1 });
    // 2. Pelo aviso assinado, na rota da gestão (papel erp_app).
    const c2 = retirada();
    await pagarPedidoOnline(loja, c2, { contaId: null }, pixDe(loja));
    const x2 = await doCarrinho(c2.chave);
    const pixApp = pixDe(app);
    const { aviso } = await pixApp.pagar(x2.txid!);
    expect((await tratarAvisoPix(app, pixApp, aviso)).resultados).toEqual(["pago"]);
    expect((await tratarAvisoPix(app, pixApp, aviso)).resultados).toEqual(["repetido"]);
    expect(await efeitos(x2.pedido)).toEqual({ baixas: 1, tickets: 1, pagos: 1 });
  });

  it("a volta da tela continua: 'Simular pagamento' e o cartão logo depois de cobrar mostram 'pago' quando o worker responde", async () => {
    const parar = workerRodando();
    try {
      // Pix pelo "Simular pagamento" (homologação): a loja paga no banco simulado, pede a conferência e espera o worker.
      const c = retirada();
      const r = await pagarPedidoOnline(loja, c, { contaId: null }, pixDe(loja));
      expect(r.pedido.situacao).toBe("aguardando_pagamento");
      const simulado = await simularPagamentoOnline(loja, r.acompanhar, pixDe(loja), null, {});
      expect(simulado.situacao).toBe("pago");
      const x = await doCarrinho(c.chave);
      expect(x).toMatchObject({ estado: "pago", pedida: false });
      expect(await efeitos(x.pedido)).toEqual({ baixas: 1, tickets: 1, pagos: 1 });
      // Cartão: cobra, pede a conferência e a resposta do "Pagar" já vem paga.
      const k = retirada({ forma: "cartao", cartaoToken: token() });
      const rk = await pagarPedidoOnline(loja, k, { contaId: null }, pixDe(loja), cartaoDe(loja));
      expect(rk.pedido).toMatchObject({ situacao: "pago", forma: "cartao" });
      expect(await efeitos((await doCarrinho(k.chave)).pedido)).toEqual({ baixas: 1, tickets: 1, pagos: 1 });
    } finally {
      await parar();
    }
  });

  it("sem o worker no ar: o cartão fica 'confirmando' (nada na cozinha); o worker volta e a tela vê 'pago'", async () => {
    const k = retirada({ forma: "cartao", cartaoToken: token() });
    const rk = await pagarPedidoOnline(loja, k, { contaId: null, esperaDoProvedorMs: 300 }, pixDe(loja), cartaoDe(loja));
    expect(rk.pedido).toMatchObject({ situacao: "aguardando_pagamento", forma: "cartao" });
    expect(rk.pedido.texto).toMatch(/confirmando o pagamento com a operadora/);
    const x = await doCarrinho(k.chave);
    expect(x).toMatchObject({ estado: "aguardando", pedida: true });
    expect(await efeitos(x.pedido)).toEqual({ baixas: 0, tickets: 0, pagos: 0 });
    const parar = workerRodando();
    try {
      let situacao = "";
      for (let i = 0; i < 100 && situacao !== "pago"; i++) {
        situacao = (await verPedidoOnline(loja, rk.acompanhar))!.situacao;
        if (situacao !== "pago") await new Promise((ok) => setTimeout(ok, 100));
      }
      expect(situacao).toBe("pago");
    } finally {
      await parar();
    }
    expect(await doCarrinho(k.chave)).toMatchObject({ estado: "pago", pedida: false });
    expect(await efeitos(x.pedido)).toEqual({ baixas: 1, tickets: 1, pagos: 1 });
  });
});

describe("as conferências pedidas: um provedor que o worker não tem não trava a fila (revisão do PR 468, MÉDIO)", () => {
  it("pedidos de um provedor desconhecido são limpos sem consulta e não tomam o lugar do Pix legítimo na volta", async () => {
    // 4 cobranças de um provedor que este worker não tem ("sim_outro"), pedidas ANTES da legítima; a volta só pega 3.
    const outros: number[] = [];
    for (let i = 0; i < 4; i++) {
      const c = retirada();
      await pagarPedidoOnline(loja, c, { contaId: null }, comNome(new ProvedorPixSimulado(loja), "sim_outro"));
      const x = await doCarrinho(c.chave);
      await pedirConferencia(loja, x.pagamento);
      outros.push(x.pagamento);
    }
    const c = retirada();
    await pagarPedidoOnline(loja, c, { contaId: null }, pixDe(loja));
    const x = await doCarrinho(c.chave);
    await pixDe(loja).pagarNoBanco(x.txid!);
    await pedirConferencia(loja, x.pagamento);
    const r = await conferirPagamentosPedidos(worker, pixDe(worker), { cartao: cartaoDe(worker), porVolta: 3 });
    // Na PRIMEIRA volta: o Pix legítimo confirmado; os desconhecidos limpos (a loja para de esperar), sem consulta.
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "pago", pedida: false });
    expect(await efeitos(x.pedido)).toEqual({ baixas: 1, tickets: 1, pagos: 1 });
    expect(r.provedoresSemLigar).toContain("sim_outro");
    expect(r.semProvedor).toBeGreaterThanOrEqual(4);
    const outrosAgora = (await sql<{ estado: string; pedida: boolean; conferida: boolean }>`
      SELECT estado, conferir_pedido_em IS NOT NULL AS pedida, conferida_em IS NOT NULL AS conferida FROM loja_pagamento WHERE id = ANY(${outros}::int[])`.execute(db)).rows;
    expect(outrosAgora).toEqual(outros.map(() => ({ estado: "aguardando", pedida: false, conferida: false })));
    // A conferência de UM pedido de provedor desconhecido (o caminho direto) também limpa o pedido, sem consultar.
    await pedirConferencia(loja, outros[0]!);
    expect(await conferirPagamentoPedido(worker, outros[0]!, { pix: pixDe(worker) })).toBeNull();
    expect((await sql<{ pedida: boolean }>`SELECT conferir_pedido_em IS NOT NULL AS pedida FROM loja_pagamento WHERE id = ${outros[0]!}`.execute(db)).rows[0]!.pedida).toBe(false);
    // Os de mentira saem (vencidos, pelo papel do worker): nenhum Pix fica aberto para os outros arquivos.
    for (const id of outros) expect(await encerrarSemPagamento(worker, id, "expirado")).toBe(true);
  });

  it("o erro numa conferência pedida (o provedor devolveu dados inválidos) não derruba a volta: a seguinte é confirmada nela (faxina, defeito 16)", async () => {
    const pedidas: { chave: string; id: number; pedido: number; txid: string }[] = [];
    for (let i = 0; i < 2; i++) {
      const c = retirada();
      await pagarPedidoOnline(loja, c, { contaId: null }, pixDe(loja));
      const x = await doCarrinho(c.chave);
      await pixDe(loja).pagarNoBanco(x.txid!);
      await pedirConferencia(loja, x.pagamento);
      pedidas.push({ chave: c.chave, id: x.pagamento, pedido: x.pedido, txid: x.txid! });
    }
    const [ruim, boa] = pedidas as [(typeof pedidas)[number], (typeof pedidas)[number]];
    // Valor 0: "paga" com dados que o sistema não aceita. Desde a revisão do PR 719 (L3) a consulta devolve "invalida" em vez de
    // lançar erro: conta como respondida (conferida) e como falha, sem efeito nenhum. A ruim foi pedida antes: vem primeiro.
    const pix = pixDe(worker);
    const comErro = Object.assign(comNome(pix, PIX_DESTE), {
      consultarCobranca: async (txid: string) =>
        txid === ruim.txid ? { situacao: "paga" as const, pagamento: { idPagamento: `RUIM${sufixo}`, txid, valorCentavos: 0, pagoEm: new Date() } } : pix.consultarCobranca(txid),
    });
    expect(await conferirPagamentosPedidos(worker, comErro, { cartao: cartaoDe(worker) })).toMatchObject({ conferidas: 2, pagas: 1, falhas: 1 });
    expect(await doCarrinho(boa.chave)).toMatchObject({ estado: "pago", pedida: false });
    expect(await efeitos(boa.pedido)).toEqual({ baixas: 1, tickets: 1, pagos: 1 });
    // A ruim: respondida (a loja para de esperar), sem nenhum efeito; a conferência seguinte, com a resposta certa, confirma.
    expect(await doCarrinho(ruim.chave)).toMatchObject({ estado: "aguardando", pedida: false });
    expect(await efeitos(ruim.pedido)).toEqual({ baixas: 0, tickets: 0, pagos: 0 });
    expect(await conferirPagamentoPedido(worker, ruim.id, { pix })).toBe("paga");
    expect(await efeitos(ruim.pedido)).toEqual({ baixas: 1, tickets: 1, pagos: 1 });
  });
});

describe("migração 0175: a loja pública não marca a conta paga ('quitada') sozinha", () => {
  /** As contas pagas e reabertas do pedido (a "conta paga" é o último evento ser 'quitada'). */
  const contas = async (pedidoId: number) =>
    (await sql<{ tipo: string }>`SELECT tipo FROM pedido_conta_evento WHERE pedido_id = ${pedidoId} ORDER BY id`.execute(db)).rows.map((r) => r.tipo);
  /** As baixas de estoque (movimentos de consumo) da rodada do pedido: a baixa é uma vez só (RC-01). */
  const movimentos = async (pedidoId: number) =>
    (await sql<{ n: number }>`SELECT count(DISTINCT m.id)::int AS n FROM estoque_movimento m JOIN pedido_rodada r ON r.movimento_id = m.id WHERE r.pedido_id = ${pedidoId}`.execute(db))
      .rows[0]!.n;
  const sistemaDaLoja = async () => (await sql<{ id: number }>`SELECT id FROM loja_autor_tecnico()`.execute(db)).rows[0]!.id;
  const QUITADA_SO_NA_FATURA = /só marca a conta paga do pedido online pago inteiro na fatura da empresa/;

  it("sonda: o papel da loja não grava 'quitada' nem 'reaberta' direto em pedido nenhum (balcão, online esperando o Pix, online pago)", async () => {
    const atendente = await atorDoCargo(db, "atendente");
    const { pedidoId: balcao } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId: balcao, produtoId: prato, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId: balcao, rodadaId });
    const esperando = retirada();
    await pagarPedidoOnline(loja, esperando, { contaId: null }, pixDe(loja));
    const e = await doCarrinho(esperando.chave);
    const pago = retirada();
    await pagarPedidoOnline(loja, pago, { contaId: null }, pixDe(loja));
    const p = await doCarrinho(pago.chave);
    await pixDe(loja).pagarNoBanco(p.txid!);
    expect(await conferirPagamentoPedido(worker, p.pagamento, { pix: pixDe(worker) })).toBe("paga");
    const sistema = await sistemaDaLoja();
    const atendenteId = atendente.usuarioId;
    // Direto na tabela: sem permissão nenhuma de inserir (nem em nome do sistema da loja, nem em nome de uma pessoa).
    for (const [pedido, tipo, por] of [
      [balcao, "quitada", sistema],
      [balcao, "quitada", atendenteId],
      [e.pedido, "quitada", sistema],
      [p.pedido, "reaberta", sistema],
      [p.pedido, "quitada", sistema],
    ] as const)
      expect((await erroDe(sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por) VALUES (${pedido}, ${tipo}, 2500, ${por})`.execute(loja))).message).toMatch(
        SEM_PERMISSAO,
      );
    // Pela função estreita: só o pedido online pago inteiro na fatura da empresa (resto zero); aqui, nenhum deles.
    for (const pedido of [balcao, e.pedido, p.pedido])
      expect((await erroDe(sql`SELECT loja_conta_quitada_na_fatura(${pedido})`.execute(loja))).message).toMatch(QUITADA_SO_NA_FATURA);
    expect((await erroDe(sql`SELECT loja_conta_quitada_na_fatura(-1)`.execute(loja))).message).toMatch(QUITADA_SO_NA_FATURA);
    // A gestão e o worker não precisam dela (eles gravam a conta paga pelo caminho do caixa e do provedor).
    for (const papel of [app, worker]) expect((await erroDe(sql`SELECT loja_conta_quitada_na_fatura(${balcao})`.execute(papel))).message).toMatch(SEM_PERMISSAO);
    // Nada mudou: o balcão e o online esperando continuam sem conta paga; o pago, com uma só (a do provedor).
    expect(await contas(balcao)).toEqual([]);
    expect(await contas(e.pedido)).toEqual([]);
    expect(await contas(p.pedido)).toEqual(["quitada"]);
    // A loja continua lendo a conta (a mesa e a página do pedido conferem se está paga).
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_conta_evento WHERE pedido_id = ${p.pedido}`.execute(loja)).rows[0]!.n).toBe(1);
    await encerrarSemPagamento(worker, e.pagamento, "expirado");
  });

  it("o caminho legítimo (provedor confirmado, simulado): o aviso repetido e a consulta de novo não pagam duas vezes nem baixam duas vezes", async () => {
    const c = retirada();
    await pagarPedidoOnline(loja, c, { contaId: null }, pixDe(loja));
    const x = await doCarrinho(c.chave);
    const pixApp = pixDe(app);
    const { aviso } = await pixApp.pagar(x.txid!);
    // Três avisos iguais em paralelo (o provedor reenviando) e mais um depois: um só "pago".
    const resultados = (await Promise.all([1, 2, 3].map(() => tratarAvisoPix(app, pixApp, aviso)))).flatMap((r) => r.resultados);
    expect(resultados.filter((r) => r === "pago")).toHaveLength(1);
    expect((await tratarAvisoPix(app, pixApp, aviso)).resultados).toEqual(["repetido"]);
    // A consulta do worker depois do aviso: já pago, nada novo.
    expect(await conferirPagamentoPedido(worker, x.pagamento, { pix: pixDe(worker) })).toBeNull();
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "pago" });
    expect(await efeitos(x.pedido)).toEqual({ baixas: 1, tickets: 1, pagos: 1 });
    expect(await movimentos(x.pedido)).toBe(1);
    expect(await contas(x.pedido)).toEqual(["quitada"]);
    // E a loja, depois do pago, não grava outra conta paga por cima (nem pela função).
    expect((await erroDe(sql`SELECT loja_conta_quitada_na_fatura(${x.pedido})`.execute(loja))).message).toMatch(QUITADA_SO_NA_FATURA);
    expect(await contas(x.pedido)).toEqual(["quitada"]);
  });
});

describe("M5: a chave do carrinho não é a senha do pedido", () => {
  it("no banco fica só o resumo da chave (o código e o banco calculam o mesmo); a linha de loja_pedido não guarda a chave em texto (o carrinho do Clube, clube_carrinho.chave, continua em texto)", async () => {
    const c = retirada();
    await pagarPedidoOnline(loja, c, { contaId: null }, pixDe(loja));
    const linha = (await sql<{ j: string; chave: string; sql: string }>`
      SELECT row_to_json(o)::text AS j, o.chave, loja_chave_resumo(${c.chave}) AS sql FROM loja_pedido o WHERE o.chave = ${resumoDaChaveDoCarrinho(c.chave)}`.execute(db)).rows[0]!;
    expect(linha.chave).toBe(linha.sql);
    expect(linha.chave).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(linha.j).not.toContain(c.chave);
    for (const k of ["abcdefghijklmnopqrst", "A".repeat(100), `x_${randomUUID()}-Y`])
      expect((await sql<{ r: string }>`SELECT loja_chave_resumo(${k}) AS r`.execute(db)).rows[0]!.r).toBe(resumoDaChaveDoCarrinho(k));
  });

  it("sonda S2: só a chave da vítima, com outro corpo: 409 sem link novo e sem nenhum dado; o mesmo corpo com outra conta, também", async () => {
    const vitima = {
      chave: `p3pago-vitima-${randomUUID()}`,
      receber: "entrega",
      bairroId,
      endereco: { rua: "Rua da Vitima", numero: "77", complemento: "Apto 3" },
      itens: [{ produtoId: prato, quantidade: 1 }],
      cliente: { nome: "Maria Vitima", telefone: telefoneDeTeste() },
      forma: "pix",
      totalVistoCentavos: 3000,
    };
    await pagarPedidoOnline(loja, vitima, { contaId: null }, pixDe(loja));
    const x = await doCarrinho(vitima.chave);
    const antes = await links(x.loja);
    const ataque = {
      chave: vitima.chave,
      receber: "retirada",
      itens: [{ produtoId: prato, quantidade: 5 }],
      cliente: { nome: "Atacante Teste", telefone: telefoneDeTeste() },
      forma: "pix",
      totalVistoCentavos: 1,
    };
    for (const corpo of [ataque, { ...vitima, totalVistoCentavos: 1 }, { ...vitima, cliente: { ...vitima.cliente, nome: "Maria Outra" } }]) {
      const e = await erroDe(pagarPedidoOnline(loja, corpo, { contaId: null }, pixDe(loja)));
      expect(e).toBeInstanceOf(ErroDeRegra);
      expect([e.codigo, e.message, e.dados]).toEqual(["conflito", PAGAR_REPETIDO_DIFERENTE, undefined]);
      expect(e.message).not.toMatch(/Maria|Vitima|77/);
    }
    // O mesmo corpo, mas com uma conta logada (o cookie de outra pessoa): também não.
    // (A conta entra no resumo do corpo antes de qualquer leitura da conta: basta o número.)
    expect((await erroDe(pagarPedidoOnline(loja, vitima, { contaId: 2_000_000_000 }, pixDe(loja)))).message).toBe(PAGAR_REPETIDO_DIFERENTE);
    expect(await links(x.loja)).toBe(antes);
    // A vítima, com o MESMO corpo (o toque duplo, recarregar): o mesmo pedido, com o endereço dela.
    const dela = await pagarPedidoOnline(loja, vitima, { contaId: null }, pixDe(loja));
    expect(dela.pedido).toMatchObject({ nome: "Maria", endereco: { rua: "Rua da Vitima", numero: "77", complemento: "Apto 3" } });
    expect(await links(x.loja)).toBe(antes + 1);
  });

  it("o mesmo corpo repetido: o mesmo pedido, até 5 links a cada 10 minutos (depois, 409 sem link); o token do cartão não conta", async () => {
    const c = retirada();
    const r = await pagarPedidoOnline(loja, c, { contaId: null }, pixDe(loja));
    const x = await doCarrinho(c.chave);
    expect(LINKS_DO_PAGAR_REPETIDO).toEqual({ porJanela: 5, janelaMinutos: 10 });
    const segredos = new Set([r.acompanhar]);
    for (let i = 1; i < LINKS_DO_PAGAR_REPETIDO.porJanela; i++) {
      // A mesma ordem de campos não importa (o resumo é do corpo em ordem).
      const repetido = await pagarPedidoOnline(loja, Object.fromEntries(Object.entries(c).reverse()), { contaId: null }, pixDe(loja));
      expect(repetido.pedido.situacao).toBe("aguardando_pagamento");
      segredos.add(repetido.acompanhar);
    }
    expect(segredos.size).toBe(LINKS_DO_PAGAR_REPETIDO.porJanela);
    expect(await links(x.loja)).toBe(LINKS_DO_PAGAR_REPETIDO.porJanela);
    const e = await erroDe(pagarPedidoOnline(loja, c, { contaId: null }, pixDe(loja)));
    expect([e.codigo, e.dados]).toEqual(["conflito", undefined]);
    expect(e.message).toMatch(/Este pedido já foi feito/);
    expect(await links(x.loja)).toBe(LINKS_DO_PAGAR_REPETIDO.porJanela);
    // Passada a janela, volta a dar link (até o teto de 20 do pedido). Só no banco de teste: a hora dos links recua.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE loja_pedido_link SET criado_em = criado_em - interval '11 minutes' WHERE loja_pedido_id = ${x.loja}`.execute(trx);
    });
    expect((await pagarPedidoOnline(loja, c, { contaId: null }, pixDe(loja))).pedido.situacao).toBe("aguardando_pagamento");
    // Cartão: o mesmo pedido tentado de novo com outro token (o formulário sorteia outro) continua o mesmo corpo.
    const k = retirada({ forma: "cartao", cartaoToken: token() });
    const parar = workerRodando();
    try {
      await pagarPedidoOnline(loja, k, { contaId: null }, pixDe(loja), cartaoDe(loja));
      expect((await pagarPedidoOnline(loja, { ...k, cartaoToken: token() }, { contaId: null }, pixDe(loja), cartaoDe(loja))).pedido.situacao).toBe("pago");
    } finally {
      await parar();
    }
    expect(await efeitos((await doCarrinho(k.chave)).pedido)).toEqual({ baixas: 1, tickets: 1, pagos: 1 });
  });

  it("pedido de antes da 0132 (sem o resumo do corpo): o 'Pagar' repetido recebe 409, mesmo com o mesmo corpo", async () => {
    const c = retirada();
    await pagarPedidoOnline(loja, c, { contaId: null }, pixDe(loja));
    const x = await doCarrinho(c.chave);
    // Só no banco de teste: o pedido volta a não ter o resumo do corpo, como os gravados antes da migração.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE loja_pedido SET corpo_resumo = NULL WHERE id = ${x.loja}`.execute(trx);
    });
    const antes = await links(x.loja);
    expect((await erroDe(pagarPedidoOnline(loja, c, { contaId: null }, pixDe(loja)))).message).toBe(PAGAR_REPETIDO_DIFERENTE);
    expect(await links(x.loja)).toBe(antes);
  });
});
