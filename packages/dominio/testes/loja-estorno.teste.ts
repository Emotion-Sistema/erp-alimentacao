/**
 * E27 parte 2 (decisão 0058; RC-08; RC-01): o cartão pela porta (simulador) e a devolução automática pelo provedor, para
 * o Pix e o cartão, e o cancelamento do pedido online pago pela gerência (fim da H10 da 0057). Contra PostgreSQL real, só
 * dados fictícios, com os provedores de SIMULAÇÃO e "provedores" de teste que falham, demoram ou perdem a resposta.
 * Concorrência com duas conexões: dois workers e o botão juntos, o aviso de devolução repetido e simultâneo, a confirmação
 * do pagamento ao mesmo tempo que o cancelamento.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  cadastrarEstacao,
  calcularConta,
  cancelarPedidoOnlinePago,
  chaveDaDevolucao,
  conferirEstoque,
  conferirPagamentosOnline,
  DEVOLUCOES_POR_VOLTA,
  ErroDeRegra,
  estoqueDoItem,
  listarDevolucoesOnline,
  NUMERO_DE_CARTAO_RECUSADO,
  pagarPedidoOnline,
  pausarVenda,
  processarDevolucoesOnline,
  processarUmaDevolucao,
  provedorCartaoDoAmbiente,
  ProvedorCartaoSimulado,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  tentarDeNovoDevolucao,
  tratarAvisoPix,
  verDevolucaoOnline,
  verPedidoOnline,
  verPedidoOnlineParaCancelar,
  type Ator,
  type DevolucaoDoProvedor,
  type ProvedorCartao,
  type ProvedorDePagamento,
  type ProvedoresOnline,
  CARTAO_NAO_CONFIRMADO,
  resolverDevolucaoAMao,
} from "../src/index";
import { reservadoAtivo } from "../src/estoque-reserva-saldo";
import { abrirSempre, atorDoCargo, bancoDeTeste, bancoDoPapel, conferenciaDoWorker, prepararDados, TODA_A_FILA } from "./apoio";

let db: Banco;
let outroDb: Banco;
/** O worker (papel erp_worker): quem consulta o provedor na conferência pedida pelo cartão (Portão 3, M2). */
let conferente: Banco;
/** A conferência pedida pelo cartão, feita pelo worker com o MESMO provedor de teste que a loja usou para cobrar. */
const confere = (cartaoP: ProvedorCartao | null) => conferenciaDoWorker(conferente, { pix, cartao: cartaoP });
let socio: Ator;
let gerente: Ator;
let cat: number;
let chapa: number;
let pix: ProvedorPixSimulado;
let cartao: ProvedorCartaoSimulado;
let provedores: ProvedoresOnline;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const telefone = () => `329${String(10_000_000 + Math.floor(Math.random() * 89_999_999)).slice(0, 8)}`;
/** O token falso do formulário fictício: A = aprovado, R = recusado (nenhum número de cartão existe). */
const token = (r: "A" | "R") => `SIMTOK${r}${randomBytes(12).toString("hex")}`;

beforeAll(async () => {
  db = bancoDeTeste();
  outroDb = bancoDeTeste();
  conferente = await bancoDoPapel(outroDb, "erp_worker");
  await prepararDados(db);
  await abrirSempre(db);
  socio = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  cat = (await salvarCategoria(db, socio, { nome: `Online Estorno ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa Estorno ${sufixo}`, area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100 });
  pix = new ProvedorPixSimulado(db);
  cartao = new ProvedorCartaoSimulado(db);
  provedores = { pix, cartao };
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await conferente.destroy();
  await outroDb.destroy();
  await db.destroy();
});

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

/** Ingrediente com `emUso` g e um prato de R$ 25,00 que gasta 1 g. */
async function base(emUso: string) {
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: emUso, local: "em_uso", valorCentavos: 1000 }] });
  const prato = await salvarProduto(db, socio, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prato.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  const item = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${carne}`.execute(db)).rows[0]!.id;
  return { carne, prato: prato.id, item };
}
async function saldos(b: { carne: number; item: number }) {
  const f = Number((await estoqueDoItem(db, socio, { ingredienteId: b.carne })).total);
  const r = Number(await reservadoAtivo(db, b.item, "cozinha")) / 10_000;
  return { F: f, R: r, L: f - r };
}
const corpo = (prato: number, quantidade: number, extra: Record<string, unknown> = {}) => ({
  chave: `est-${randomUUID()}`,
  receber: "retirada",
  itens: [{ produtoId: prato, quantidade }],
  cliente: { nome: "Cliente Estorno Teste", telefone: telefone() },
  forma: "pix",
  totalVistoCentavos: 2500 * quantidade,
  ...extra,
});
const comCartao = (prato: number, quantidade: number, r: "A" | "R" = "A") => ({ ...corpo(prato, quantidade, { forma: "cartao" }), cartaoToken: token(r) });
async function doCarrinho(chave: string) {
  return (
    await sql<{ pagamento: number; pedido: number; estado: string; txid: string | null; motivo: string | null; forma: string }>`
      SELECT lp.id AS pagamento, o.pedido_id AS pedido, lp.estado, lp.txid, lp.motivo, lp.forma FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
      WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
}
async function efeitos(pedidoId: number) {
  return (
    await sql<Record<string, number>>`SELECT
      (SELECT count(*)::int FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada' AND movimento_id IS NOT NULL) AS baixas,
      (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
      (SELECT count(*)::int FROM pedido_pagamento WHERE pedido_id = ${pedidoId}) AS pagos,
      (SELECT count(*)::int FROM pedido_pagamento_estorno e JOIN pedido_pagamento p ON p.id = e.pagamento_id WHERE p.pedido_id = ${pedidoId}) AS estornos_do_pago,
      (SELECT count(*)::int FROM pedido_fim WHERE pedido_id = ${pedidoId} AND situacao = 'cancelado') AS cancelado`.execute(db)
  ).rows[0]!;
}
async function estornoDe(pagamentoId: number) {
  return (
    await sql<{ id: number; estado: string; valor_centavos: number; tentativas: number; rodada: number; proxima_em: Date; erro: string | null; provedor: string; id_pagamento: string }>`
      SELECT id, estado, valor_centavos, tentativas, rodada, proxima_em, erro, provedor, id_pagamento FROM loja_estorno WHERE loja_pagamento_id = ${pagamentoId}`.execute(db)
  ).rows[0];
}
const passos = async (estornoId: number) =>
  (await sql<{ tipo: string; origem: string; login: string }>`SELECT v.tipo, v.origem, u.login FROM loja_estorno_evento v JOIN usuario u ON u.id = v.por WHERE v.estorno_id = ${estornoId} ORDER BY v.id`.execute(db)).rows;
const devolucoesNoProvedor = async (idPagamento: string) =>
  (await sql<{ chave: string; situacao: string; valor_centavos: number }>`SELECT chave, situacao, valor_centavos FROM simulador_devolucao WHERE id_pagamento = ${idPagamento} ORDER BY criada_em`.execute(db)).rows;
const movimentos = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_movimento`.execute(db)).rows[0]!.n;

/** Pix pago e não deu para fazer (a loja pausou no meio): o pagamento fica a devolver. */
async function pixADevolver(quantidade = 2) {
  const b = await base("10");
  const c = corpo(b.prato, quantidade);
  const r = await pagarPedidoOnline(db, c, { contaId: null }, pix);
  const x = await doCarrinho(c.chave);
  await pausarVenda(db, socio, { canal: "delivery", minutos: 30, motivo: "Teste de devolução" });
  try {
    const { aviso } = await pix.pagar(x.txid!);
    expect((await tratarAvisoPix(db, pix, aviso)).resultados).toEqual(["loja_fechada"]);
  } finally {
    await abrirSempre(db);
  }
  return { b, c, r, x, e: (await estornoDe(x.pagamento))! };
}
/** Um pedido online pago por Pix (o banco confirmou): foi para a cozinha. */
async function pixPago(quantidade = 3) {
  const b = await base("10");
  const c = corpo(b.prato, quantidade);
  const r = await pagarPedidoOnline(db, c, { contaId: null }, pix);
  const x = await doCarrinho(c.chave);
  const { aviso } = await pix.pagar(x.txid!);
  return { b, c, r, x, aviso };
}

/** Um provedor de cartão de teste: o simulado, para trocar uma parte. */
const cartaoCom = (): ProvedorCartao => ({
  nome: cartao.nome,
  simulacao: true,
  tokenValido: (t) => cartao.tokenValido(t),
  cobrarCartao: (e) => cartao.cobrarCartao(e),
  consultarCobranca: (t) => cartao.consultarCobranca(t),
  conferirAviso: (a) => cartao.conferirAviso(a),
  devolver: (e) => cartao.devolver(e),
  consultarDevolucao: (c) => cartao.consultarDevolucao(c),
});

/** Um provedor de teste: o Pix simulado com a devolução trocada. */
function pixCom(devolver: ProvedorDePagamento["devolver"], consultar: ProvedorDePagamento["consultarDevolucao"] = (c) => pix.consultarDevolucao(c)): ProvedoresOnline {
  return {
    pix: { nome: pix.nome, simulacao: true, consultarCobranca: (t) => pix.consultarCobranca(t), conferirAviso: (a) => pix.conferirAviso(a), devolver, consultarDevolucao: consultar },
    cartao,
  };
}

describe("cartão pela porta, com o simulador (E27 parte 2)", () => {
  it("aprovado: só a consulta ao provedor libera; uma baixa, um ticket, o Pago como crédito sem caixa; o token não fica gravado", async () => {
    const b = await base("10");
    const c = comCartao(b.prato, 2);
    const r = await pagarPedidoOnline(db, c, { contaId: null, conferencia: confere(cartao) }, pix, cartao);
    expect(r.pedido).toMatchObject({ situacao: "pago", forma: "cartao", totalCentavos: 5000, pix: null });
    const x = await doCarrinho(c.chave);
    expect(x).toMatchObject({ estado: "pago", forma: "cartao" });
    expect(x.txid).toMatch(/^CARTAO[A-Z0-9]{24}$/);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: 1 });
    expect(await saldos(b)).toEqual({ F: 8, R: 0, L: 8 });
    const pg = (await sql<{ forma: string; sessao_id: number | null; por: number | null; bandeira: string | null }>`
      SELECT forma, sessao_id, por, bandeira FROM pedido_pagamento WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!;
    expect(pg).toEqual({ forma: "credito", sessao_id: null, por: null, bandeira: null });
    // Nenhum lugar do pedido guarda o token (nem o número, que nunca existiu).
    const tudo = (await sql<{ j: string }>`SELECT (SELECT row_to_json(lp)::text FROM loja_pagamento lp WHERE lp.id = ${x.pagamento})
      || (SELECT row_to_json(o)::text FROM loja_pedido o WHERE o.chave = loja_chave_resumo(${c.chave})) AS j`.execute(db)).rows[0]!.j;
    expect(tudo).not.toContain(c.cartaoToken as string);
    // A confirmação repetida (aviso assinado da operadora) não faz nada.
    const pago = (await cartao.consultarCobranca(x.txid!))!;
    expect(pago.situacao).toBe("paga");
    if (pago.situacao === "paga") expect((await tratarAvisoPix(db, cartao, cartao.assinarAviso([pago.pagamento]))).resultados).toEqual(["repetido"]);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: 1 });
  });

  it("recusado pela operadora: nada cobrado, a reserva solta, o pedido cancelado e o cliente vê 'recusado'", async () => {
    const b = await base("10");
    const c = comCartao(b.prato, 2, "R");
    const r = await pagarPedidoOnline(db, c, { contaId: null, conferencia: confere(cartao) }, pix, cartao);
    expect(r.pedido).toMatchObject({ situacao: "recusado", forma: "cartao" });
    expect(r.pedido.texto).toMatch(/recusado e nada foi cobrado/);
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "falhou", motivo: "cartao_recusado" });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    expect(await efeitos((await doCarrinho(c.chave)).pedido)).toMatchObject({ baixas: 0, pagos: 0, cancelado: 1 });
  });

  it("um número de cartão no lugar do token é recusado sem gravar nada; token fora do formato e cartão desligado também", async () => {
    const b = await base("10");
    for (const numero of ["4111111111111111", "4111 1111 1111 1111", "5555-5555-5555-4444"]) {
      const c = corpo(b.prato, 1, { forma: "cartao", cartaoToken: numero });
      expect((await erroDe(pagarPedidoOnline(db, c, { contaId: null, conferencia: confere(cartao) }, pix, cartao))).message).toBe(NUMERO_DE_CARTAO_RECUSADO);
      expect((await sql`SELECT 1 FROM loja_pedido WHERE chave = loja_chave_resumo(${c.chave})`.execute(db)).rows).toHaveLength(0);
    }
    expect((await erroDe(pagarPedidoOnline(db, corpo(b.prato, 1, { forma: "cartao", cartaoToken: "TOKEN-QUALQUER-123" }), { contaId: null, conferencia: confere(cartao) }, pix, cartao))).codigo).toBe("dados_invalidos");
    // Cartão sem token, ou Pix com token: formato inválido.
    expect((await erroDe(pagarPedidoOnline(db, corpo(b.prato, 1, { forma: "cartao" }), { contaId: null, conferencia: confere(cartao) }, pix, cartao))).codigo).toBe("dados_invalidos");
    expect((await erroDe(pagarPedidoOnline(db, corpo(b.prato, 1, { cartaoToken: token("A") }), { contaId: null, conferencia: confere(cartao) }, pix, cartao))).codigo).toBe("dados_invalidos");
    expect((await erroDe(pagarPedidoOnline(db, comCartao(b.prato, 1), { contaId: null, conferencia: confere(null) }, pix, null))).message).toMatch(/cartão não está disponível/);
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  it("revisão (bloqueador 1): sem resposta e sem confirmação, o cartão fica INCERTO (nunca 'nada foi cobrado'); cobrado depois, o dinheiro volta", async () => {
    const b = await base("10");
    const erros: string[] = [];
    const original = console.error;
    console.error = (m: unknown) => void erros.push(String(m));
    let pendente: Parameters<ProvedorCartao["cobrarCartao"]>[0] | null = null;
    // A operadora recebeu, mas só processa depois do nosso tempo de espera; a consulta logo depois ainda não conhece a
    // referência. (A mensagem do erro traz um "token": ela nunca vai para o log.)
    const atrasada: ProvedorCartao = {
      ...cartaoCom(),
      cobrarCartao: async (e) => {
        pendente = e;
        throw new Error(`o provedor recusou o token ${e.token}`);
      },
    };
    const c = comCartao(b.prato, 2);
    try {
      expect((await erroDe(pagarPedidoOnline(db, c, { contaId: null, conferencia: confere(atrasada) }, pix, atrasada))).message).toBe(CARTAO_NAO_CONFIRMADO);
    } finally {
      console.error = original;
    }
    expect(erros.join("\n")).not.toContain(c.cartaoToken);
    expect(erros.join("\n")).toMatch(/erro_do_provedor/);
    const x = await doCarrinho(c.chave);
    expect(x).toMatchObject({ estado: "incerto", motivo: "sem_confirmacao" });
    // O pedido não é feito (a reserva é solta) e o cliente lê a frase certa (o mesmo carrinho leva ao mesmo pedido).
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    const tela = await pagarPedidoOnline(db, c, { contaId: null, conferencia: confere(cartao) }, pix, cartao);
    expect(tela.pedido).toMatchObject({ situacao: "sem_confirmacao" });
    expect(tela.pedido.texto).toMatch(/Se for cobrado, o valor volta automaticamente/);
    expect(tela.pedido.texto).not.toMatch(/nada foi cobrado/);
    // A operadora cobra depois (o aviso se perdeu): o worker continua consultando o incerto e acha o dinheiro: a devolver.
    await cartao.cobrarCartao(pendente!);
    const conf = await conferirPagamentosOnline(db, pix, { cartao, conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: TODA_A_FILA } });
    expect(conf.pagos).toBeGreaterThanOrEqual(1);
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "estorno_pendente", motivo: "confirmado_apos_encerrar" });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, pagos: 0, cancelado: 1 });
    const e = (await estornoDe(x.pagamento))!;
    expect(e).toMatchObject({ estado: "pendente", valor_centavos: 5000, provedor: "simulador_cartao" });
    expect(await processarUmaDevolucao(db, e.id, provedores, { forcar: true })).toBe("devolvido");
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  it("revisão (bloqueador 1): incerto que o provedor NEGA vira falha; sem resposta até o prazo, falha com alerta para conferir no painel", async () => {
    const b = await base("10");
    const semResposta: ProvedorCartao = { ...cartaoCom(), cobrarCartao: () => Promise.reject(new Error("o provedor Pix não respondeu a tempo")), consultarCobranca: () => Promise.reject(new Error("fora")) };
    // 1. Sem resposta e sem consulta: incerto. A operadora não conhece a referência (nunca recebeu): continua incerto até o
    //    prazo (o "desconhecida" não é prova de que não cobrou).
    const c = comCartao(b.prato, 1);
    expect((await erroDe(pagarPedidoOnline(db, c, { contaId: null, conferencia: confere(semResposta) }, pix, semResposta))).message).toBe(CARTAO_NAO_CONFIRMADO);
    const x = await doCarrinho(c.chave);
    expect(x.estado).toBe("incerto");
    await conferirPagamentosOnline(db, null, { cartao, conferencia: { intervaloSegundos: -1, porVolta: TODA_A_FILA } });
    expect((await doCarrinho(c.chave)).estado).toBe("incerto");
    // O prazo acaba: falha, com alerta para a gerência conferir no painel do provedor (uma vez).
    await conferirPagamentosOnline(db, null, { cartao, conferencia: { intervaloSegundos: -1, porVolta: TODA_A_FILA }, prazoDaDuvidaMinutos: -1 });
    await conferirPagamentosOnline(db, null, { cartao, conferencia: { intervaloSegundos: -1, porVolta: TODA_A_FILA }, prazoDaDuvidaMinutos: -1 });
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "falhou", motivo: "sem_confirmacao" });
    const alertas = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'loja_online.cartao_sem_confirmacao' AND (dados ->> 'lojaPagamentoId')::int = ${x.pagamento}`.execute(db)).rows;
    expect(alertas).toHaveLength(1);
    expect(alertas[0]!.texto).toMatch(/Confira no painel do provedor/);
    // 2. O provedor diz que recusou: falha sem alerta (o provedor confirmou que não cobrou).
    const c2 = comCartao(b.prato, 1, "R");
    const recusaDepois: ProvedorCartao = { ...semResposta, cobrarCartao: async (e) => (await cartao.cobrarCartao(e), Promise.reject(new Error("caiu"))) };
    expect((await erroDe(pagarPedidoOnline(db, c2, { contaId: null, conferencia: confere(recusaDepois) }, pix, recusaDepois))).message).toBe(CARTAO_NAO_CONFIRMADO);
    expect((await doCarrinho(c2.chave)).estado).toBe("incerto");
    await conferirPagamentosOnline(db, null, { cartao, conferencia: { intervaloSegundos: -1, porVolta: TODA_A_FILA } });
    // A recusa da operadora fica gravada como recusa: o cliente lê "cartão recusado, nada foi cobrado".
    expect(await doCarrinho(c2.chave)).toMatchObject({ estado: "falhou", motivo: "cartao_recusado" });
    expect((await pagarPedidoOnline(db, c2, { contaId: null, conferencia: confere(cartao) }, pix, cartao)).pedido).toMatchObject({ situacao: "recusado", texto: expect.stringMatching(/nada foi cobrado/) });
    // 3. O banco: incerto só no cartão; incerto não vira pago.
    await expect(sql`UPDATE loja_pagamento SET estado = 'pago' WHERE id = ${x.pagamento}`.execute(db)).rejects.toThrow();
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  it("revisão (bloqueador 1): cartão preso em 'gerando' (o servidor caiu) e vencido sem resposta da operadora: incerto, nunca falha direto", async () => {
    const b = await base("10");
    const c = comCartao(b.prato, 1);
    const travou: ProvedorCartao = { ...cartaoCom(), cobrarCartao: () => new Promise(() => undefined), consultarCobranca: () => new Promise(() => undefined) };
    expect((await erroDe(pagarPedidoOnline(db, c, { contaId: null, esperaDoProvedorMs: 50, conferencia: confere(travou) }, pix, travou))).message).toBe(CARTAO_NAO_CONFIRMADO);
    expect((await doCarrinho(c.chave)).estado).toBe("incerto");
    // Um "gerando" de verdade (o servidor caiu antes de chamar a operadora): o worker não sabe se cobrou: incerto.
    const c2 = comCartao(b.prato, 1);
    const caiu: ProvedorCartao = { ...cartaoCom(), cobrarCartao: () => Promise.reject(new Error("o processo morreu")), consultarCobranca: () => Promise.reject(new Error("fora")) };
    await erroDe(pagarPedidoOnline(db, c2, { contaId: null, conferencia: confere(caiu) }, pix, caiu));
    const y = await doCarrinho(c2.chave);
    expect(y.estado).toBe("incerto");
    // O vencido (aguardando, a operadora disse "processando") que a consulta não confirma: incerto, não "expirado".
    const c3 = comCartao(b.prato, 1);
    const processando: ProvedorCartao = {
      ...cartaoCom(),
      cobrarCartao: async (e) => ({ situacao: "processando" as const, expiraEm: new Date(Date.now() + e.validadeSegundos * 1000) }),
      consultarCobranca: async () => ({ situacao: "ativa" as const }),
    };
    await pagarPedidoOnline(db, c3, { contaId: null, conferencia: confere(processando) }, pix, processando);
    expect((await doCarrinho(c3.chave)).estado).toBe("aguardando");
    await conferirPagamentosOnline(db, null, { cartao: processando, conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, margemDeExpiracaoSegundos: -3600, porVolta: TODA_A_FILA } });
    expect(await doCarrinho(c3.chave)).toMatchObject({ estado: "incerto", motivo: "sem_confirmacao" });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  it("revisão (bloqueador 2): o aviso assinado chega ANTES da resposta do cobrar, e junto com ela (duas conexões, nas duas ordens): pago, uma baixa, um ticket", async () => {
    for (const ordem of ["aviso_antes", "juntos"] as const) {
      const b = await base("10");
      let avisoEmCurso: Promise<unknown> = Promise.resolve();
      const rapido: ProvedorCartao = {
        ...cartaoCom(),
        cobrarCartao: async (e) => {
          const r = await cartao.cobrarCartao(e);
          const s = (await cartao.consultarCobranca(e.referencia))!;
          if (s.situacao !== "paga") throw new Error("o simulador devia ter aprovado");
          // A operadora manda o aviso assinado antes (ou ao mesmo tempo) da resposta do cobrar, noutra conexão.
          avisoEmCurso = tratarAvisoPix(outroDb, cartao, cartao.assinarAviso([s.pagamento]));
          if (ordem === "aviso_antes") await avisoEmCurso;
          return r;
        },
      };
      const c = comCartao(b.prato, 2);
      const r = await pagarPedidoOnline(db, c, { contaId: null, conferencia: confere(rapido) }, pix, rapido);
      await avisoEmCurso;
      const x = await doCarrinho(c.chave);
      expect(x.estado, ordem).toBe("pago");
      expect(r.pedido.situacao === "pago" || r.pedido.situacao === "aguardando_pagamento", ordem).toBe(true);
      expect(await efeitos(x.pedido), ordem).toMatchObject({ baixas: 1, tickets: 1, pagos: 1, cancelado: 0 });
      expect(await saldos(b), ordem).toEqual({ F: 8, R: 0, L: 8 });
      expect(await estornoDe(x.pagamento), ordem).toBeUndefined();
    }
  });

  it("aviso assinado da operadora: libera uma vez; com outro segredo, recusado; na homologação, o cartão de teste pede o código", async () => {
    const b = await base("10");
    const semConsulta: ProvedorCartao = {
      nome: cartao.nome,
      simulacao: true,
      tokenValido: (t) => cartao.tokenValido(t),
      cobrarCartao: (e) => cartao.cobrarCartao(e),
      consultarCobranca: () => Promise.reject(new Error("fora do ar")),
      conferirAviso: (a) => cartao.conferirAviso(a),
      devolver: (e) => cartao.devolver(e),
      consultarDevolucao: (c) => cartao.consultarDevolucao(c),
    };
    const c = comCartao(b.prato, 1);
    expect((await pagarPedidoOnline(db, c, { contaId: null, conferencia: confere(semConsulta) }, pix, semConsulta)).pedido.situacao).toBe("aguardando_pagamento");
    const x = await doCarrinho(c.chave);
    const s = (await cartao.consultarCobranca(x.txid!))!;
    if (s.situacao !== "paga") throw new Error("o simulador devia ter aprovado");
    const deOutro = new ProvedorCartaoSimulado(db, { segredo: "outro-segredo-ficticio", env: { NODE_ENV: "test" } }).assinarAviso([s.pagamento]);
    expect((await tratarAvisoPix(db, cartao, deOutro)).autentico).toBe(false);
    // A assinatura do Pix simulado não vale no cartão (rótulos diferentes).
    expect((await tratarAvisoPix(db, cartao, pix.assinarAviso([s.pagamento]))).autentico).toBe(false);
    const aviso = cartao.assinarAviso([s.pagamento]);
    const juntos = await Promise.all([tratarAvisoPix(db, cartao, aviso), tratarAvisoPix(outroDb, cartao, aviso), tratarAvisoPix(db, cartao, aviso)]);
    expect(juntos.flatMap((j) => j.resultados).sort()).toEqual(["pago", "repetido", "repetido"]);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: 1 });
    // Homologação: sem o código de teste, nada é gravado.
    const env = { ERP_AMBIENTE: "homologacao", ERP_PIX_SIMULADOR_CODIGO: "codigo-de-teste-ficticio" };
    const c2 = comCartao(b.prato, 1);
    expect((await erroDe(pagarPedidoOnline(db, c2, { contaId: null, env, conferencia: confere(cartao) }, pix, cartao))).codigo).toBe("sem_permissao");
    expect((await erroDe(pagarPedidoOnline(db, { ...c2, codigoDeTeste: "errado" }, { contaId: null, env, conferencia: confere(cartao) }, pix, cartao))).codigo).toBe("sem_permissao");
    expect((await sql`SELECT 1 FROM loja_pedido WHERE chave = loja_chave_resumo(${c2.chave})`.execute(db)).rows).toHaveLength(0);
    expect((await pagarPedidoOnline(db, { ...c2, codigoDeTeste: "codigo-de-teste-ficticio" }, { contaId: null, env, conferencia: confere(cartao) }, pix, cartao)).pedido.situacao).toBe("pago");
  });

  it("o simulador de cartão nunca liga em produção; outro provedor (não existe ainda) deixa o cartão indisponível", () => {
    expect(provedorCartaoDoAmbiente(db, { NODE_ENV: "production", ERP_AMBIENTE: "producao", ERP_CARTAO_PROVEDOR: "simulador" })).toEqual({ provedor: null, motivo: "simulador_em_producao" });
    expect(provedorCartaoDoAmbiente(db, { NODE_ENV: "production", ERP_CARTAO_PROVEDOR: "simulador" }).provedor).toBeNull();
    expect(provedorCartaoDoAmbiente(db, { NODE_ENV: "production", ERP_AMBIENTE: "producao" })).toEqual({ provedor: null, motivo: "nao_configurado" });
    expect(provedorCartaoDoAmbiente(db, { ERP_AMBIENTE: "homologacao", ERP_CARTAO_PROVEDOR: "operadora_x" })).toEqual({ provedor: null, motivo: "provedor_desconhecido" });
    expect(provedorCartaoDoAmbiente(db, { ERP_AMBIENTE: "treino", ERP_CARTAO_PROVEDOR: "operadora_x" })).toEqual({ provedor: null, motivo: "treino_so_simulador" });
    expect(provedorCartaoDoAmbiente(db, { ERP_AMBIENTE: "treino" }).provedor?.simulacao).toBe(true);
    expect(() => new ProvedorCartaoSimulado(db, { env: { ERP_AMBIENTE: "producao" } })).toThrow(/nunca liga em produção/);
  });
});

describe("devolução automática pela porta (Pix e cartão)", () => {
  it("pagou e não deu para fazer: a devolução sai pela porta, com o valor pago; 'estornado' só com a confirmação; nada no estoque", async () => {
    const { b, c, r, x, e } = await pixADevolver(2);
    expect(e).toMatchObject({ estado: "pendente", valor_centavos: 5000, provedor: "simulador", tentativas: 0, rodada: 1 });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    // Antes da confirmação: continua "a devolver".
    expect((await verPedidoOnline(db, r.acompanhar))?.situacao).toBe("a_devolver");
    const antes = await movimentos();
    // A fila pega as mais antigas primeiro, 20 por volta; com devoluções pendentes de outros arquivos da suíte no mesmo banco, a
    // deste teste podia ficar para a próxima volta (CI dos PRs 414, 436 e 442). Uma volta com a fila toda (apoio.ts).
    const v = await processarDevolucoesOnline(db, provedores, { porVolta: TODA_A_FILA });
    expect(v.devolvidas).toBeGreaterThanOrEqual(1);
    expect(await estornoDe(x.pagamento)).toMatchObject({ estado: "estornado" });
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "estornado", motivo: "loja_fechada" });
    expect((await verPedidoOnline(db, r.acompanhar))?.situacao).toBe("devolvido");
    // Valor devolvido = valor pago, uma devolução só no provedor.
    expect(await devolucoesNoProvedor(e.id_pagamento)).toEqual([{ chave: chaveDaDevolucao(e.id, 1), situacao: "devolvida", valor_centavos: 5000 }]);
    // A devolução nunca mexe no estoque.
    expect(await movimentos()).toBe(antes);
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    // Tudo com autor e hora: o autor técnico da loja nos passos automáticos.
    expect(await passos(e.id)).toEqual([
      { tipo: "criado", origem: "sistema", login: "sistema.loja_online" },
      { tipo: "devolvido", origem: "worker", login: "sistema.loja_online" },
    ]);
    // O banco não deixa marcar "estornado" sem a confirmação, nem mudar o valor ou apagar.
    const { x: y, e: e2 } = await pixADevolver(1);
    await expect(sql`UPDATE loja_pagamento SET estado = 'estornado' WHERE id = ${y.pagamento}`.execute(db)).rejects.toThrow(/confirmada pelo provedor/);
    await expect(sql`UPDATE loja_estorno SET valor_centavos = 1 WHERE id = ${e2.id}`.execute(db)).rejects.toThrow(/não muda/);
    await expect(sql`DELETE FROM loja_estorno WHERE id = ${e2.id}`.execute(db)).rejects.toThrow();
    await expect(sql`INSERT INTO loja_estorno (loja_pagamento_id, provedor, forma, id_pagamento, valor_centavos) VALUES (${y.pagamento}, 'simulador', 'pix', 'OUTRO1', 1)`.execute(db)).rejects.toThrow();
    await processarDevolucoesOnline(db, provedores, { porVolta: TODA_A_FILA });
    await expect(sql`UPDATE loja_estorno SET estado = 'pendente' WHERE id = ${e2.id}`.execute(db)).rejects.toThrow(/já confirmada/);
  });

  it("disparada duas vezes ao mesmo tempo (dois workers em duas conexões e o Tentar de novo): uma devolução só no provedor", async () => {
    const { x, e } = await pixADevolver(2);
    const r = await Promise.allSettled([
      processarDevolucoesOnline(db, provedores),
      processarDevolucoesOnline(outroDb, provedores),
      processarUmaDevolucao(outroDb, e.id, provedores, { forcar: true }),
      tentarDeNovoDevolucao(db, socio, { id: e.id }, provedores),
    ]);
    // O "Tentar de novo" pode chegar depois da confirmação (recusa) ou antes; os outros nunca falham.
    expect(r.slice(0, 3).every((y) => y.status === "fulfilled")).toBe(true);
    expect(await estornoDe(x.pagamento)).toMatchObject({ estado: "estornado" });
    expect(await devolucoesNoProvedor(e.id_pagamento)).toHaveLength(1);
    expect((await passos(e.id)).filter((p) => p.tipo === "devolvido")).toHaveLength(1);
    // E a mesma chave no provedor de novo: a mesma devolução (a idempotência do provedor).
    const de2 = await pix.devolver({ idPagamento: e.id_pagamento, valorCentavos: 5000, chave: chaveDaDevolucao(e.id, 1) });
    expect(de2.situacao).toBe("devolvida");
    expect(await devolucoesNoProvedor(e.id_pagamento)).toHaveLength(1);
    // Outra chave passaria do pago: o provedor recusa (nunca devolve mais do que entrou).
    expect((await pix.devolver({ idPagamento: e.id_pagamento, valorCentavos: 1, chave: `DEV${e.id}R9` })).situacao).toBe("recusada");
  });

  it("fila (CI do PR 436): o provedor informa outra devolução: conta como falha e vai para o fim da fila; não deixa as outras para trás", async () => {
    // A: pedida ao provedor (em processamento) e, na consulta, o provedor responde com OUTRA devolução: não confirma (decisão
    // 0059) e conta como falha.
    const a = await pixADevolver(1);
    const b2 = await pixADevolver(1);
    const pedida = pixCom(async (d) => ({ ...(await pix.devolver(d)), situacao: "em_processamento", devolvidaEm: null }));
    expect(await processarUmaDevolucao(db, a.e.id, pedida, { forcar: true })).toBe("em_processamento");
    const chaveDeA = chaveDaDevolucao(a.e.id, 1);
    const outra = pixCom(
      (d) => pix.devolver(d),
      async (c) => {
        const r = await pix.consultarDevolucao(c);
        return r && c === chaveDeA ? { ...r, idDevolucao: "OUTRADEVOLUCAO1" } : r;
      },
    );
    // As duas primeiras da fila, antes de tudo que os outros arquivos deixaram: A e depois B. Lote de 1 (o mesmo que 20
    // devoluções assim num lote de 20).
    await sql`UPDATE loja_estorno SET proxima_em = '2000-01-01T00:00:00Z' WHERE id = ${a.e.id}`.execute(db);
    await sql`UPDATE loja_estorno SET proxima_em = '2000-01-01T00:00:01Z' WHERE id = ${b2.e.id}`.execute(db);
    // O worker encerrando: não começa nenhuma (nada muda na fila).
    expect(await processarDevolucoesOnline(db, outra, { porVolta: 1, parar: () => true })).toEqual({ devolvidas: 0, emProcessamento: 0, falhas: 0, paradas: 0, ocupadas: 0 });
    expect(await estornoDe(a.x.pagamento)).toMatchObject({ estado: "enviado", tentativas: 0 });
    expect(await processarDevolucoesOnline(db, outra, { porVolta: 1 })).toMatchObject({ devolvidas: 0 });
    const depois = (await estornoDe(a.x.pagamento))!;
    expect(depois).toMatchObject({ estado: "enviado", tentativas: 1, rodada: 1, erro: "outra_devolucao" });
    expect((await passos(a.e.id)).map((p) => p.tipo)).toEqual(["criado", "em_processamento", "desconhecida"]);
    // Foi para o fim da fila (a espera da 1ª falha), não ficou na frente com a hora antiga.
    expect(new Date(depois.proxima_em).getTime()).toBeGreaterThan(Date.now() + 30_000);
    // A volta seguinte pega B (antes da correção, pegava A de novo, e B nunca saía).
    expect(await processarDevolucoesOnline(db, outra, { porVolta: 1 })).toMatchObject({ devolvidas: 1 });
    expect(await estornoDe(b2.x.pagamento)).toMatchObject({ estado: "estornado" });
    // A: a consulta de verdade confirma a devolução pedida; uma só no provedor.
    expect(await processarUmaDevolucao(db, a.e.id, provedores, { forcar: true })).toBe("devolvido");
    expect(await devolucoesNoProvedor(a.e.id_pagamento)).toHaveLength(1);
  });

  it("fila cheia (CI do PR 436): com mais devoluções antigas que o lote, uma volta não chega à nova; as voltas seguintes chegam", async () => {
    // O que a suíte faz sem querer: os arquivos de antes deixam devoluções na fila, mais antigas que a do teste.
    const antigas = [];
    for (let i = 0; i < DEVOLUCOES_POR_VOLTA; i++) antigas.push(await pixADevolver(1));
    const nova = await pixADevolver(1);
    for (const [i, x] of antigas.entries())
      await sql`UPDATE loja_estorno SET proxima_em = '2000-01-01T00:00:00Z'::timestamptz + make_interval(secs => ${i}) WHERE id = ${x.e.id}`.execute(db);
    await sql`UPDATE loja_estorno SET proxima_em = '2000-01-02T00:00:00Z' WHERE id = ${nova.e.id}`.execute(db);
    // Uma volta (o lote do servidor): as antigas; a nova fica para a próxima. Era o que o teste do link de acompanhamento fazia.
    expect(await processarDevolucoesOnline(db, provedores)).toMatchObject({ devolvidas: DEVOLUCOES_POR_VOLTA });
    expect(await estornoDe(nova.x.pagamento)).toMatchObject({ estado: "pendente" });
    // A volta seguinte chega a ela (as processadas saíram da fila): nenhuma fica para trás.
    expect((await processarDevolucoesOnline(db, provedores)).devolvidas).toBeGreaterThanOrEqual(1);
    expect(await estornoDe(nova.x.pagamento)).toMatchObject({ estado: "estornado" });
    for (const x of antigas) expect(await estornoDe(x.x.pagamento)).toMatchObject({ estado: "estornado" });
  });

  it("o provedor informa outra devolução 5 vezes: espera crescente, para com o alerta, a mesma chave, nada novo no provedor; o aviso certo ainda confirma", async () => {
    const pedida = pixCom(async (d) => ({ ...(await pix.devolver(d)), situacao: "em_processamento", devolvidaEm: null }));
    /** Pedida ao provedor e, em toda consulta, o provedor responde com outra devolução. Conta os pedidos e as chaves. */
    const comOutra = () => {
      const chaves: string[] = [];
      let pedidos = 0;
      const prov = pixCom(
        async (d) => {
          pedidos++;
          chaves.push(d.chave);
          return { ...(await pix.devolver(d)), idDevolucao: "OUTRADEVOLUCAO9" };
        },
        async (c) => {
          chaves.push(c);
          const r = await pix.consultarDevolucao(c);
          return r ? { ...r, idDevolucao: "OUTRADEVOLUCAO9" } : r;
        },
      );
      return { prov, chaves, pedidos: () => pedidos };
    };
    const ate5 = async (e: { id: number }, pagamento: number, prov: ProvedoresOnline) => {
      const esperas: number[] = [];
      for (let i = 1; i <= 5; i++) {
        const antes = Date.now();
        const res = await processarUmaDevolucao(db, e.id, prov, { forcar: true });
        const agora = (await estornoDe(pagamento))!;
        if (i < 5) {
          expect(res).toBe("tentar_depois");
          expect(agora).toMatchObject({ estado: "enviado", tentativas: i, rodada: 1, erro: "outra_devolucao" });
          esperas.push(Math.round((new Date(agora.proxima_em).getTime() - antes) / 60_000));
        } else expect(res).toBe("falhou");
      }
      return esperas;
    };
    // 1. A: para na 5ª, com o alerta; a rodada, a chave e o identificador pedido não mudam; o provedor não recebeu pedido novo.
    const a = await pixADevolver(1);
    expect(await processarUmaDevolucao(db, a.e.id, pedida, { forcar: true })).toBe("em_processamento");
    const pedidaA = (await estornoDe(a.x.pagamento))!;
    const outraA = comOutra();
    expect(await ate5(a.e, a.x.pagamento, outraA.prov)).toEqual([1, 2, 4, 8]);
    expect(await estornoDe(a.x.pagamento)).toMatchObject({ estado: "falhou", tentativas: 5, rodada: 1, erro: "outra_devolucao" });
    expect((await sql<{ id: string }>`SELECT id_devolucao AS id FROM loja_estorno WHERE id = ${a.e.id}`.execute(db)).rows[0]!.id).toBe(
      (await sql<{ id: string }>`SELECT id_devolucao AS id FROM loja_estorno_evento WHERE estorno_id = ${a.e.id} AND tipo = 'em_processamento'`.execute(db)).rows[0]!.id,
    );
    expect(pedidaA.rodada).toBe(1);
    expect(new Set(outraA.chaves)).toEqual(new Set([chaveDaDevolucao(a.e.id, 1)]));
    expect(outraA.pedidos()).toBe(0);
    expect(await devolucoesNoProvedor(a.e.id_pagamento)).toEqual([{ chave: chaveDaDevolucao(a.e.id, 1), situacao: "devolvida", valor_centavos: 2500 }]);
    expect((await passos(a.e.id)).map((p) => p.tipo)).toEqual(["criado", "em_processamento", ...Array(5).fill("desconhecida"), "falhou"]);
    const alertas = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'loja_online.devolucao_falhou' AND (dados ->> 'estornoId')::int = ${a.e.id}`.execute(db)).rows;
    expect(alertas).toHaveLength(1);
    expect(alertas[0]!.texto).toMatch(/o provedor informou outra devolução; confira no painel antes de tentar de novo/);
    expect((await verDevolucaoOnline(db, gerente, { id: a.e.id })).podeTentarDeNovo).toBe(true);
    // Parada: o aviso ASSINADO com a devolução pedida (o identificador gravado) ainda confirma, uma vez.
    const idPedido = (await sql<{ id: string }>`SELECT id_devolucao AS id FROM loja_estorno WHERE id = ${a.e.id}`.execute(db)).rows[0]!.id;
    const feita: DevolucaoDoProvedor = { chave: chaveDaDevolucao(a.e.id, 1), idPagamento: a.e.id_pagamento, idDevolucao: idPedido, valorCentavos: 2500, situacao: "devolvida", devolvidaEm: new Date() };
    expect((await tratarAvisoPix(db, pix, pix.assinarAviso([], undefined, [feita]))).devolucoes).toEqual(["devolvido"]);
    expect(await estornoDe(a.x.pagamento)).toMatchObject({ estado: "estornado" });
    expect(await devolucoesNoProvedor(a.e.id_pagamento)).toHaveLength(1);
    // 2. B: parada do mesmo jeito; o "Tentar de novo" pede com a MESMA chave (nunca uma rodada nova) e nada novo sai no provedor.
    const b = await pixADevolver(1);
    expect(await processarUmaDevolucao(db, b.e.id, pedida, { forcar: true })).toBe("em_processamento");
    await ate5(b.e, b.x.pagamento, comOutra().prov);
    const outraB = comOutra();
    expect(await tentarDeNovoDevolucao(db, gerente, { id: b.e.id }, outraB.prov)).toMatchObject({ falhas: 1, erro: "outra_devolucao" });
    expect(new Set(outraB.chaves)).toEqual(new Set([chaveDaDevolucao(b.e.id, 1)]));
    expect(await estornoDe(b.x.pagamento)).toMatchObject({ rodada: 1, tentativas: 1 });
    expect(await devolucoesNoProvedor(b.e.id_pagamento)).toHaveLength(1);
    // O provedor de verdade responde com a devolução pedida: confirma.
    expect(await processarUmaDevolucao(db, b.e.id, provedores, { forcar: true })).toBe("devolvido");
    expect(await devolucoesNoProvedor(b.e.id_pagamento)).toHaveLength(1);
  });

  it("erro ao gravar a resposta do provedor: conta como falha, espera crescente, a mesma chave; na 5ª para com o alerta", async () => {
    const { x, e } = await pixADevolver(1);
    const lento = pixCom(async (d) => ({ chave: d.chave, idPagamento: d.idPagamento, idDevolucao: "PROCESSANDOERRO1", valorCentavos: d.valorCentavos, situacao: "em_processamento", devolvidaEm: null }));
    // O banco recusa gravar o "em processamento" desta devolução (um gatilho só do teste): a gravação da resposta falha.
    const gatilho = `teste_erro_ao_gravar_${sufixo}`;
    await sql`CREATE FUNCTION ${sql.raw(gatilho)}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.tipo = 'em_processamento' AND NEW.estorno_id = ${sql.raw(String(e.id))} THEN RAISE EXCEPTION 'falha de teste ao gravar'; END IF;
      RETURN NEW; END $$`.execute(db);
    await sql`CREATE TRIGGER ${sql.raw(gatilho)} BEFORE INSERT ON loja_estorno_evento FOR EACH ROW EXECUTE FUNCTION ${sql.raw(gatilho)}()`.execute(db);
    const erros: string[] = [];
    const original = console.error;
    console.error = (...a: unknown[]) => void erros.push(a.join(" "));
    try {
      // 1ª: pelo worker (o erro não para a volta; vira uma falha).
      await sql`UPDATE loja_estorno SET proxima_em = '2000-01-01T00:00:00Z' WHERE id = ${e.id}`.execute(db);
      const antes = Date.now();
      expect(await processarDevolucoesOnline(db, lento, { porVolta: 1 })).toMatchObject({ falhas: 1, devolvidas: 0 });
      const esperas = [Math.round((new Date((await estornoDe(x.pagamento))!.proxima_em).getTime() - antes) / 60_000)];
      expect(await estornoDe(x.pagamento)).toMatchObject({ estado: "pendente", tentativas: 1, rodada: 1, erro: "erro_ao_gravar" });
      // 2ª a 5ª: pelo botão de dentro (o mesmo caminho), cada uma recusada.
      for (let i = 2; i <= 5; i++) {
        const t = Date.now();
        await expect(processarUmaDevolucao(db, e.id, lento, { forcar: true })).rejects.toThrow(/falha de teste ao gravar/);
        const agora = (await estornoDe(x.pagamento))!;
        if (i < 5) {
          expect(agora).toMatchObject({ estado: "pendente", tentativas: i, rodada: 1, erro: "erro_ao_gravar" });
          esperas.push(Math.round((new Date(agora.proxima_em).getTime() - t) / 60_000));
        } else expect(agora).toMatchObject({ estado: "falhou", tentativas: 5, rodada: 1, erro: "erro_ao_gravar" });
      }
      expect(esperas).toEqual([1, 2, 4, 8]);
    } finally {
      console.error = original;
      await sql`DROP TRIGGER ${sql.raw(gatilho)} ON loja_estorno_evento`.execute(db);
      await sql`DROP FUNCTION ${sql.raw(gatilho)}()`.execute(db);
    }
    expect(erros.join("\n")).toMatch(/falha ao gravar a devolução online/);
    expect((await passos(e.id)).map((p) => p.tipo)).toEqual(["criado", ...Array(5).fill("sem_resposta"), "falhou"]);
    const alertas = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'loja_online.devolucao_falhou' AND (dados ->> 'estornoId')::int = ${e.id}`.execute(db)).rows;
    expect(alertas).toHaveLength(1);
    expect(alertas[0]!.texto).toMatch(/erros seguidos ao gravar a resposta do provedor/);
    // A chave não mudou: o "Tentar de novo" pede com a mesma e o provedor devolve uma vez.
    expect(await tentarDeNovoDevolucao(db, gerente, { id: e.id }, provedores)).toMatchObject({ situacao: "estornado" });
    expect(await devolucoesNoProvedor(e.id_pagamento)).toEqual([{ chave: chaveDaDevolucao(e.id, 1), situacao: "devolvida", valor_centavos: 2500 }]);
  });

  it("decisão 0058: dois workers (duas conexões) e o botão ao mesmo tempo, com o provedor lento: um só fala com o provedor", async () => {
    const { x, e } = await pixADevolver(1);
    let chamadas = 0;
    const devagar = pixCom(
      async (d) => {
        chamadas++;
        await new Promise((r) => setTimeout(r, 500));
        return pix.devolver(d);
      },
      async (c) => {
        chamadas++;
        return pix.consultarDevolucao(c);
      },
    );
    const r = await Promise.allSettled([
      processarUmaDevolucao(db, e.id, devagar),
      processarUmaDevolucao(outroDb, e.id, devagar),
      tentarDeNovoDevolucao(db, gerente, { id: e.id }, devagar),
    ]);
    expect(r.every((y) => y.status === "fulfilled")).toBe(true);
    expect(chamadas).toBe(1);
    expect(await estornoDe(x.pagamento)).toMatchObject({ estado: "estornado" });
    expect(await devolucoesNoProvedor(e.id_pagamento)).toHaveLength(1);
  });

  it("o tempo de ocupado venceu e outro worker pegou a devolução: a resposta atrasada do primeiro não solta a do outro", async () => {
    const { x, e } = await pixADevolver(1);
    const outro = "2099-01-01 00:00:00+00";
    const atrasado = pixCom(async (d) => {
      const r = await pix.devolver(d);
      // Enquanto o provedor respondia, o tempo venceu e outro worker pegou a devolução (gravou o ocupado dele).
      await sql`UPDATE loja_estorno SET ocupado_ate = ${outro}::timestamptz WHERE id = ${e.id}`.execute(db);
      return { ...r, situacao: "em_processamento", devolvidaEm: null };
    });
    expect(await processarUmaDevolucao(db, e.id, atrasado, { forcar: true })).toBe("em_processamento");
    expect(await estornoDe(x.pagamento)).toMatchObject({ estado: "enviado" });
    expect((await sql<{ meu: boolean }>`SELECT ocupado_ate = ${outro}::timestamptz AS meu FROM loja_estorno WHERE id = ${e.id}`.execute(db)).rows[0]!.meu).toBe(true);
    // O outro worker termina e solta; a consulta confirma.
    await sql`UPDATE loja_estorno SET ocupado_ate = NULL WHERE id = ${e.id}`.execute(db);
    expect(await processarUmaDevolucao(db, e.id, provedores, { forcar: true })).toBe("devolvido");
  });

  it("resposta perdida: a próxima tentativa usa a MESMA chave e o provedor não devolve duas vezes", async () => {
    const { x, e } = await pixADevolver(1);
    const perdeu = pixCom(async (d) => {
      await pix.devolver(d); // o provedor devolveu...
      throw new Error("conexão caiu"); // ...e a resposta se perdeu
    });
    expect(await processarUmaDevolucao(db, e.id, perdeu, { forcar: true })).toBe("tentar_depois");
    expect(await estornoDe(x.pagamento)).toMatchObject({ estado: "pendente", tentativas: 1, rodada: 1, erro: "sem_resposta" });
    expect(await processarUmaDevolucao(db, e.id, provedores, { forcar: true })).toBe("devolvido");
    expect(await devolucoesNoProvedor(e.id_pagamento)).toEqual([{ chave: chaveDaDevolucao(e.id, 1), situacao: "devolvida", valor_centavos: 2500 }]);
  });

  it("falhas: espera crescente, rodada nova só depois de recusa, alerta na 5ª falha; Tentar de novo (gerência) devolve; caixa e financeiro não", async () => {
    const { x, e } = await pixADevolver(1);
    let vez = 0;
    const ruim = pixCom(async (d) => {
      vez++;
      if (vez === 1) return { chave: d.chave, idPagamento: d.idPagamento, idDevolucao: "RECUSA1", valorCentavos: d.valorCentavos, situacao: "recusada", devolvidaEm: null };
      throw new Error("fora do ar");
    });
    const esperas: number[] = [];
    for (let i = 1; i <= 5; i++) {
      const antes = Date.now();
      const res = await processarUmaDevolucao(db, e.id, ruim, { forcar: true });
      const agora = (await estornoDe(x.pagamento))!;
      if (i < 5) {
        expect(res).toBe("tentar_depois");
        expect(agora).toMatchObject({ estado: "pendente", tentativas: i });
        esperas.push(Math.round((new Date(agora.proxima_em).getTime() - antes) / 60_000));
      } else expect(res).toBe("falhou");
    }
    expect(esperas).toEqual([1, 2, 4, 8]);
    const parado = (await estornoDe(x.pagamento))!;
    // A recusa (1ª) abriu a rodada 2; as falhas de rede repetiram a mesma chave.
    expect(parado).toMatchObject({ estado: "falhou", tentativas: 5, rodada: 2, erro: "sem_resposta" });
    expect((await passos(e.id)).map((p) => p.tipo)).toEqual(["criado", "recusado", "sem_resposta", "sem_resposta", "sem_resposta", "sem_resposta", "falhou"]);
    const alertas = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'loja_online.devolucao_falhou' AND (dados ->> 'estornoId')::int = ${e.id}`.execute(db)).rows;
    expect(alertas).toHaveLength(1);
    expect(alertas[0]!.texto).toMatch(/falhou 5 vezes/);
    // Parada: o worker não tenta mais sozinho.
    expect(await processarUmaDevolucao(db, e.id, provedores, { forcar: true })).toBe("ocupado");
    // O caixa nunca devolve pagamento online; o financeiro vê a lista, mas não tenta de novo.
    for (const cargo of ["caixa", "atendente", "supervisor", "financeiro"])
      expect((await erroDe(tentarDeNovoDevolucao(db, await atorDoCargo(db, cargo), { id: e.id }, provedores))).codigo, cargo).toBe("sem_permissao");
    const fin = await listarDevolucoesOnline(db, await atorDoCargo(db, "financeiro"));
    expect(fin.podeDevolver).toBe(false);
    expect(fin.devolucoes.find((d) => d.id === e.id)).toMatchObject({ situacao: "falhou", falhas: 5, valorCentavos: 2500, forma: "pix" });
    expect((await erroDe(listarDevolucoesOnline(db, await atorDoCargo(db, "caixa")))).codigo).toBe("sem_permissao");
    // O gerente (não sócio) tenta de novo: volta para a fila e o provedor confirma.
    const det = await tentarDeNovoDevolucao(db, gerente, { id: e.id }, provedores);
    expect(det).toMatchObject({ situacao: "estornado", falhas: 0 });
    expect(det.passos.map((p) => p.tipo).slice(-2)).toEqual(["tentar_de_novo", "devolvido"]);
    expect(det.passos.at(-2)!.origem).toBe("pessoa");
    expect(await devolucoesNoProvedor(e.id_pagamento)).toEqual([
      { chave: chaveDaDevolucao(e.id, 2), situacao: "devolvida", valor_centavos: 2500 },
    ]);
    expect((await erroDe(tentarDeNovoDevolucao(db, gerente, { id: e.id }, provedores))).message).toMatch(/já foi confirmada/);
    expect((await verDevolucaoOnline(db, gerente, { id: e.id })).podeTentarDeNovo).toBe(false);
  });

  it("em processamento: o aviso assinado confirma; repetido 5 vezes e ao mesmo tempo, um efeito só; valor diferente para e alerta", async () => {
    const { x, e } = await pixADevolver(2);
    const lento = pixCom(async (d) => ({ chave: d.chave, idPagamento: d.idPagamento, idDevolucao: "PROCESSANDO1", valorCentavos: d.valorCentavos, situacao: "em_processamento", devolvidaEm: null }));
    expect(await processarUmaDevolucao(db, e.id, lento, { forcar: true })).toBe("em_processamento");
    expect(await estornoDe(x.pagamento)).toMatchObject({ estado: "enviado", tentativas: 0 });
    const feita: DevolucaoDoProvedor = { chave: chaveDaDevolucao(e.id, 1), idPagamento: e.id_pagamento, idDevolucao: "PROCESSANDO1", valorCentavos: 5000, situacao: "devolvida", devolvidaEm: new Date() };
    // Sem assinatura válida: nada.
    const falso = new ProvedorPixSimulado(db, { segredo: "outro-segredo-ficticio", env: { NODE_ENV: "test" } }).assinarAviso([], undefined, [feita]);
    expect((await tratarAvisoPix(db, pix, falso)).autentico).toBe(false);
    expect(await estornoDe(x.pagamento)).toMatchObject({ estado: "enviado" });
    const aviso = pix.assinarAviso([], undefined, [feita]);
    const juntos = await Promise.all(Array.from({ length: 5 }, (_, i) => tratarAvisoPix(i % 2 ? outroDb : db, pix, aviso)));
    const res = juntos.flatMap((j) => j.devolucoes ?? []);
    expect(res.filter((y) => y === "devolvido")).toHaveLength(1);
    expect(res.filter((y) => y === "repetido")).toHaveLength(4);
    for (let i = 0; i < 3; i++) expect((await tratarAvisoPix(db, pix, aviso)).devolucoes).toEqual(["repetido"]);
    expect(await estornoDe(x.pagamento)).toMatchObject({ estado: "estornado" });
    expect((await passos(e.id)).filter((p) => p.tipo === "devolvido")).toEqual([{ tipo: "devolvido", origem: "aviso", login: "sistema.loja_online" }]);
    // O worker depois: nada a fazer.
    expect(await processarUmaDevolucao(db, e.id, provedores, { forcar: true })).toBe("ocupado");
    // Outro pagamento: o provedor diz que devolveu OUTRO valor: não marca devolvido, para e avisa.
    const o = await pixADevolver(1);
    const errado: DevolucaoDoProvedor = { chave: chaveDaDevolucao(o.e.id, 1), idPagamento: o.e.id_pagamento, idDevolucao: "OUTROVALOR1", valorCentavos: 100, situacao: "devolvida", devolvidaEm: new Date() };
    expect((await tratarAvisoPix(db, pix, pix.assinarAviso([], undefined, [errado]))).devolucoes).toEqual(["valor_diferente"]);
    expect(await estornoDe(o.x.pagamento)).toMatchObject({ estado: "falhou", erro: "valor_diferente" });
    expect((await sql`SELECT 1 FROM aviso WHERE tipo = 'loja_online.devolucao_falhou' AND (dados ->> 'estornoId')::int = ${o.e.id}`.execute(db)).rows).toHaveLength(1);
    expect(await doCarrinho(o.c.chave)).toMatchObject({ estado: "estorno_pendente" });
  });
});

describe("cancelar o pedido online pago (gerência; fim da H10)", () => {
  it("antes da produção: o material volta (movimento compensatório), o Pago é estornado sem caixa, a conta reabre e o dinheiro volta pela porta", async () => {
    const { b, c, r, x, aviso } = await pixPago(3);
    expect((await tratarAvisoPix(db, pix, aviso)).resultados).toEqual(["pago"]);
    expect(await saldos(b)).toEqual({ F: 7, R: 0, L: 7 });
    const ver = await verPedidoOnlineParaCancelar(db, gerente, { pedidoId: x.pedido });
    expect(ver).toMatchObject({ pedidoId: x.pedido, forma: "pix", valorCentavos: 7500, producao: "antes", podeCancelar: true, porqueNao: null });
    const chave = `cancelar-${randomUUID()}`;
    const feito = await cancelarPedidoOnlinePago(db, gerente, { pedidoId: x.pedido, motivo: "Cliente desistiu pelo telefone", materialServe: true, chave }, provedores);
    expect(feito).toMatchObject({ repetido: false, devolucao: { situacao: "estornado", valorCentavos: 7500, cancelamento: { motivo: "Cliente desistiu pelo telefone", producao: "antes", materialServe: true } } });
    // O estoque volta pela regra de sempre (decisão 0031): o que a venda baixou, num movimento de devolução.
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: 1, estornos_do_pago: 1, cancelado: 1 });
    const est = (await sql<{ sessao_id: number | null; por: number }>`SELECT e.sessao_id, e.por FROM pedido_pagamento_estorno e JOIN pedido_pagamento p ON p.id = e.pagamento_id WHERE p.pedido_id = ${x.pedido}`.execute(db)).rows[0]!;
    expect(est).toEqual({ sessao_id: null, por: gerente.usuarioId });
    expect((await calcularConta(db, x.pedido)).quitada).toBe(false);
    expect((await sql`SELECT 1 FROM outbox_evento WHERE tipo = 'pedido.item_cancelado' AND (dados ->> 'pedidoId')::int = ${x.pedido}`.execute(db)).rows).toHaveLength(1);
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "estornado", motivo: "cancelado_pela_equipe" });
    expect((await verPedidoOnline(db, r.acompanhar))?.situacao).toBe("devolvido");
    // Dois toques (a mesma chave): o mesmo cancelamento, nada novo.
    const de2 = await cancelarPedidoOnlinePago(db, gerente, { pedidoId: x.pedido, motivo: "Cliente desistiu pelo telefone", materialServe: true, chave }, provedores);
    expect(de2).toMatchObject({ repetido: true, estornoId: feito.estornoId });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    // Outra chave: já cancelado.
    expect((await erroDe(cancelarPedidoOnlinePago(db, gerente, { pedidoId: x.pedido, motivo: "De novo", materialServe: true, chave: `outra-${randomUUID()}` }, provedores))).message).toMatch(/já foi cancelado/);
    const audit = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'pagamento_online.devolver' AND alvo_tipo = 'pedido' AND alvo_id = ${String(x.pedido)} AND resultado = 'permitido'`.execute(db)).rows[0]!.n;
    expect(audit).toBe(1);
  });

  it("depois que a cozinha começou (cartão): o material que não serve vira perda e o dinheiro volta pelo provedor do cartão", async () => {
    const b = await base("10");
    const c = comCartao(b.prato, 2);
    await pagarPedidoOnline(db, c, { contaId: null, conferencia: confere(cartao) }, pix, cartao);
    const x = await doCarrinho(c.chave);
    expect(await saldos(b)).toEqual({ F: 8, R: 0, L: 8 });
    // A cozinha toca "Em preparo" num item.
    const tablet = await cadastrarEstacao(db, socio, { nome: nome("Tablet") });
    const cozinheira = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'cozinheira'`.execute(db)).rows[0]!.id;
    const ti = (await sql<{ id: string }>`SELECT ti.id::text AS id FROM producao_ticket_item ti JOIN producao_ticket t ON t.id = ti.ticket_id
      JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${x.pedido} LIMIT 1`.execute(db)).rows[0]!.id;
    const emPreparo = async () =>
      (await sql<{ id: string }>`INSERT INTO producao_item_evento (ticket_item_id, situacao, prazo_s, por, estacao_id) VALUES (${ti}::bigint, 'preparo', 600, ${cozinheira}, ${tablet.id}) RETURNING id::text`.execute(db)).rows[0]!.id;
    // Toque por engano, desfeito: a cozinha ainda não começou.
    const engano = await emPreparo();
    await sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, desfaz, por, estacao_id) VALUES (${ti}::bigint, 'desfeito', ${engano}::bigint, ${cozinheira}, ${tablet.id})`.execute(db);
    expect((await verPedidoOnlineParaCancelar(db, socio, { pedidoId: x.pedido })).producao).toBe("antes");
    await emPreparo();
    expect((await verPedidoOnlineParaCancelar(db, socio, { pedidoId: x.pedido })).producao).toBe("depois");
    const feito = await cancelarPedidoOnlinePago(db, socio, { pedidoId: x.pedido, motivo: "Queimou na chapa", materialServe: false, chave: `cancelar-${randomUUID()}` }, provedores);
    expect(feito.devolucao).toMatchObject({ situacao: "estornado", forma: "cartao", cancelamento: { producao: "depois", materialServe: false } });
    // Perda: o estoque fica como está.
    expect(await saldos(b)).toEqual({ F: 8, R: 0, L: 8 });
    const e = (await estornoDe(x.pagamento))!;
    expect(e.provedor).toBe("simulador_cartao");
    expect(await devolucoesNoProvedor(e.id_pagamento)).toEqual([{ chave: chaveDaDevolucao(e.id, 1), situacao: "devolvida", valor_centavos: 5000 }]);
  });

  it("quem pode: sócios, administrador e gerente; o caixa, o supervisor e o atendente não; o pedido que espera o pagamento não cancela", async () => {
    const { x, aviso } = await pixPago(1);
    for (const cargo of ["caixa", "supervisor", "atendente", "financeiro", "cozinheira"]) {
      const quem = await atorDoCargo(db, cargo);
      expect((await erroDe(cancelarPedidoOnlinePago(db, quem, { pedidoId: x.pedido, motivo: "Teste", materialServe: true, chave: `c-${randomUUID()}` }, provedores))).codigo, cargo).toBe("sem_permissao");
    }
    // Ainda esperando o pagamento: recusa (vence sozinho, nada cobrado).
    expect(await erroDe(cancelarPedidoOnlinePago(db, gerente, { pedidoId: x.pedido, motivo: "Teste", materialServe: true, chave: `c-${randomUUID()}` }, provedores))).toMatchObject({ codigo: "conflito", message: expect.stringMatching(/espera o pagamento/) });
    expect((await verPedidoOnlineParaCancelar(db, gerente, { pedidoId: x.pedido })).podeCancelar).toBe(false);
    // Pedido que não é da loja online: não encontrado.
    expect((await erroDe(verPedidoOnlineParaCancelar(db, gerente, { pedidoId: 2_000_000_000 }))).codigo).toBe("nao_encontrado");
    await tratarAvisoPix(db, pix, aviso);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido_cancelamento c JOIN loja_pedido o ON o.id = c.loja_pedido_id WHERE o.pedido_id = ${x.pedido}`.execute(db)).rows[0]!.n).toBe(0);
    // O banco: pago só vai para a devolução com o cancelamento gravado.
    await expect(sql`UPDATE loja_pagamento SET estado = 'estorno_pendente', motivo = 'cancelado_pela_equipe' WHERE id = ${x.pagamento}`.execute(db)).rejects.toThrow(/cancelamento da gerência/);
    // Estorno do Pago sem caixa: só o do pedido cancelado pela gerência.
    const pg = (await sql<{ id: number }>`SELECT id FROM pedido_pagamento WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!.id;
    await expect(sql`INSERT INTO pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por) VALUES (${pg}, NULL, 'Teste', ${gerente.usuarioId}, ${gerente.usuarioId})`.execute(db)).rejects.toThrow(/sem caixa/);
  });

  it("a confirmação do pagamento ao mesmo tempo que o cancelamento: ou pago e depois cancelado (com devolução), ou o cancelamento recusado; nunca dois", async () => {
    for (let i = 0; i < 4; i++) {
      const { b, x, aviso } = await pixPago(2);
      const chave = `cancelar-${randomUUID()}`;
      const cancelar = () => cancelarPedidoOnlinePago(i % 2 ? outroDb : db, gerente, { pedidoId: x.pedido, motivo: "Disputa de teste", materialServe: true, chave }, provedores);
      const confirmar = () => tratarAvisoPix(i % 2 ? db : outroDb, pix, aviso);
      // Metade das vezes o cancelamento começa primeiro.
      const [a, c] = i < 2 ? await Promise.allSettled([confirmar(), cancelar()]) : (await Promise.allSettled([cancelar(), confirmar()])).reverse();
      if (!a || !c) throw new Error("faltou um resultado");
      expect(a.status).toBe("fulfilled");
      const ef = await efeitos(x.pedido);
      expect(ef.baixas).toBe(1);
      expect(ef.pagos).toBe(1);
      if (c.status === "fulfilled") {
        // Cancelou depois do pago: a devolução existe, o estoque voltou.
        expect(await estornoDe(x.pagamento)).toMatchObject({ estado: "estornado", valor_centavos: 5000 });
        expect(ef).toMatchObject({ estornos_do_pago: 1, cancelado: 1 });
        expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
      } else {
        // O cancelamento chegou antes do pago: recusado, e o pedido seguiu pago para a cozinha.
        expect(((c as PromiseRejectedResult).reason as ErroDeRegra).message).toMatch(/espera o pagamento/);
        expect(await estornoDe(x.pagamento)).toBeUndefined();
        expect(ef).toMatchObject({ estornos_do_pago: 0, cancelado: 0 });
        expect(await saldos(b)).toEqual({ F: 8, R: 0, L: 8 });
      }
    }
  });
});

describe("revisão: encerrar à mão, a conferir, resposta de outra devolução", () => {
  it("valor diferente tem saída: 'Resolvido no painel do provedor' com motivo, autor e hora, sem mexer no dinheiro; caixa e financeiro não", async () => {
    const o = await pixADevolver(1);
    const errado: DevolucaoDoProvedor = { chave: chaveDaDevolucao(o.e.id, 1), idPagamento: o.e.id_pagamento, idDevolucao: "OUTROVALOR2", valorCentavos: 100, situacao: "devolvida", devolvidaEm: new Date() };
    expect((await tratarAvisoPix(db, pix, pix.assinarAviso([], undefined, [errado]))).devolucoes).toEqual(["valor_diferente"]);
    expect((await verDevolucaoOnline(db, gerente, { id: o.e.id })).podeResolverAMao).toBe(true);
    for (const cargo of ["caixa", "financeiro", "supervisor"])
      expect((await erroDe(resolverDevolucaoAMao(db, await atorDoCargo(db, cargo), { id: o.e.id, motivo: "Conferido no painel" }))).codigo, cargo).toBe("sem_permissao");
    expect((await erroDe(resolverDevolucaoAMao(db, gerente, { id: o.e.id, motivo: "x" }))).codigo).toBe("dados_invalidos");
    const antes = await devolucoesNoProvedor(o.e.id_pagamento);
    const d = await resolverDevolucaoAMao(db, gerente, { id: o.e.id, motivo: "Devolvido o resto pelo painel do provedor" });
    expect(d).toMatchObject({ situacao: "resolvido_a_mao", podeTentarDeNovo: false, podeResolverAMao: false });
    expect(d.passos.at(-1)).toMatchObject({ tipo: "resolvido_a_mao", origem: "pessoa", motivo: "Devolvido o resto pelo painel do provedor" });
    expect(await doCarrinho(o.c.chave)).toMatchObject({ estado: "estornado" });
    expect((await verPedidoOnline(db, o.r.acompanhar))?.situacao).toBe("devolvido");
    // Sem mexer no dinheiro: nenhuma devolução nova no provedor; o worker não pega; o aviso repetido não muda nada.
    expect(await devolucoesNoProvedor(o.e.id_pagamento)).toEqual(antes);
    expect(await processarUmaDevolucao(db, o.e.id, provedores, { forcar: true })).toBe("ocupado");
    expect((await tratarAvisoPix(db, pix, pix.assinarAviso([], undefined, [{ ...errado, valorCentavos: 2500 }]))).devolucoes).toEqual(["repetido"]);
    expect((await erroDe(resolverDevolucaoAMao(db, gerente, { id: o.e.id, motivo: "De novo" }))).message).toMatch(/já foi encerrada/);
    expect((await erroDe(tentarDeNovoDevolucao(db, gerente, { id: o.e.id }, provedores))).message).toMatch(/resolvida à mão/);
    // O banco: só com o passo da pessoa gravado; depois, nada muda.
    const p2 = await pixADevolver(1);
    await expect(sql`UPDATE loja_estorno SET estado = 'resolvido_a_mao', estornado_em = now() WHERE id = ${p2.e.id}`.execute(db)).rejects.toThrow(/motivo e o autor/);
    await expect(sql`UPDATE loja_estorno SET estado = 'pendente', estornado_em = NULL WHERE id = ${o.e.id}`.execute(db)).rejects.toThrow(/não muda/);
    // Na fila (o worker pode estar com ela): não se resolve à mão.
    expect((await erroDe(resolverDevolucaoAMao(db, gerente, { id: p2.e.id, motivo: "Tentativa" }))).message).toMatch(/com o provedor agora/);
  });

  it("'a conferir' (de antes da devolução automática): o worker não devolve sozinho; a gerência escolhe devolver pelo provedor ou 'já devolvido à mão'", async () => {
    const a = await pixADevolver(1);
    const b2 = await pixADevolver(1);
    // Como a migração deixa os que já estavam a devolver antes dela.
    await sql`UPDATE loja_estorno SET estado = 'a_conferir' WHERE id IN (${a.e.id}, ${b2.e.id})`.execute(db);
    // A fila toda numa volta: com o lote do servidor, a ausência não provaria nada se outras devoluções enchessem a volta.
    await processarDevolucoesOnline(db, provedores, { porVolta: TODA_A_FILA });
    expect(await processarUmaDevolucao(db, a.e.id, provedores, { forcar: true })).toBe("ocupado");
    expect(await devolucoesNoProvedor(a.e.id_pagamento)).toHaveLength(0);
    const ver = await verDevolucaoOnline(db, gerente, { id: a.e.id });
    expect(ver).toMatchObject({ situacao: "a_conferir", podeTentarDeNovo: true, podeResolverAMao: true });
    // "Devolver pelo provedor": entra na fila e devolve uma vez.
    expect(await tentarDeNovoDevolucao(db, gerente, { id: a.e.id }, provedores)).toMatchObject({ situacao: "estornado" });
    expect(await devolucoesNoProvedor(a.e.id_pagamento)).toHaveLength(1);
    // "Já devolvido à mão": encerra sem pedir nada ao provedor.
    expect(await resolverDevolucaoAMao(db, socio, { id: b2.e.id, motivo: "Devolvido pelo banco em 08/12, antes da parte 2" })).toMatchObject({ situacao: "resolvido_a_mao" });
    expect(await devolucoesNoProvedor(b2.e.id_pagamento)).toHaveLength(0);
    expect(await doCarrinho(b2.c.chave)).toMatchObject({ estado: "estornado" });
  });

  it("resposta do provedor que não é desta devolução (outra chave): sem efeito, mas fica no histórico", async () => {
    const { x, e } = await pixADevolver(1);
    const outra = pixCom(async (d) => ({ ...d, chave: "DEV999999R1", idDevolucao: "OUTRA1", situacao: "devolvida", devolvidaEm: new Date() }));
    // O worker rejeita a resposta que não confere com o pedido (chave diferente): conta como falha, sem marcar devolvido.
    expect(await processarUmaDevolucao(db, e.id, outra, { forcar: true })).toBe("tentar_depois");
    // O aviso assinado com uma chave de outra devolução, para este pagamento: sem efeito e registrado.
    const aviso = pix.assinarAviso([], undefined, [{ chave: "DEV999999R1", idPagamento: e.id_pagamento, idDevolucao: "OUTRA2", valorCentavos: 2500, situacao: "devolvida", devolvidaEm: new Date() }]);
    expect((await tratarAvisoPix(db, pix, aviso)).devolucoes).toEqual(["desconhecida"]);
    expect((await passos(e.id)).map((p) => p.tipo)).toContain("desconhecida");
    expect(await estornoDe(x.pagamento)).toMatchObject({ estado: "pendente" });
  });
});

describe("revisão: ataques do revisor e os ajustes finais", () => {
  it("revisão A1: cancelar duas vezes ao mesmo tempo com chaves diferentes (duas conexões): um cancelamento, um estorno do Pago, uma devolução, estoque volta uma vez", async () => {
    const { b, x, aviso } = await pixPago(3);
    expect((await tratarAvisoPix(db, pix, aviso)).resultados).toEqual(["pago"]);
    expect(await saldos(b)).toEqual({ F: 7, R: 0, L: 7 });
    const r = await Promise.allSettled([
      cancelarPedidoOnlinePago(db, gerente, { pedidoId: x.pedido, motivo: "Dup A", materialServe: true, chave: `c-${randomUUID()}` }, provedores),
      cancelarPedidoOnlinePago(outroDb, socio, { pedidoId: x.pedido, motivo: "Dup B", materialServe: true, chave: `c-${randomUUID()}` }, provedores),
    ]);
    const ok = r.filter((y) => y.status === "fulfilled");
    expect(ok).toHaveLength(1);
    const falha = r.find((y) => y.status === "rejected") as PromiseRejectedResult;
    expect((falha.reason as Error).message).toMatch(/já foi cancelado|não foi pago|devolvido|sendo devolvido/);
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, pagos: 1, estornos_do_pago: 1, cancelado: 1 });
    const e = (await estornoDe(x.pagamento))!;
    expect(await devolucoesNoProvedor(e.id_pagamento)).toHaveLength(1);
    const canc = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_item_cancelamento c JOIN pedido_item i ON i.id = c.pedido_item_id JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${x.pedido}`.execute(db)).rows[0]!.n;
    expect(canc).toBe(1);
  });

  it("revisão A2: mesma chave em duas conexões ao mesmo tempo: um efeito, o outro repetido", async () => {
    const { b, x, aviso } = await pixPago(2);
    await tratarAvisoPix(db, pix, aviso);
    const chave = `c-${randomUUID()}`;
    const r = await Promise.allSettled([
      cancelarPedidoOnlinePago(db, gerente, { pedidoId: x.pedido, motivo: "Mesma", materialServe: true, chave }, provedores),
      cancelarPedidoOnlinePago(outroDb, gerente, { pedidoId: x.pedido, motivo: "Mesma", materialServe: true, chave }, provedores),
    ]);
    expect(r.every((y) => y.status === "fulfilled")).toBe(true);
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    expect(await efeitos(x.pedido)).toMatchObject({ estornos_do_pago: 1, cancelado: 1 });
  });

  it("revisão A3: o 'ocupado' vence no meio (worker lento) e outro worker pega: a mesma chave, uma devolução", async () => {
    const { x, e } = await pixADevolver(1);
    let solta!: () => void;
    const segura = new Promise<void>((ok) => (solta = ok));
    const lento = pixCom(async (d) => {
      await segura;
      return pix.devolver(d);
    });
    const p1 = processarUmaDevolucao(db, e.id, lento, { forcar: true, esperaDoProvedorMs: 20_000 });
    await new Promise((ok) => setTimeout(ok, 300));
    await sql`UPDATE loja_estorno SET ocupado_ate = clock_timestamp() - interval '1 second' WHERE id = ${e.id}`.execute(outroDb);
    const r2 = await processarUmaDevolucao(outroDb, e.id, provedores, { forcar: true });
    solta();
    const r1 = await p1;
    expect([r1, r2].sort()).toEqual(["devolvido", "repetido"].sort());
    expect(await devolucoesNoProvedor(e.id_pagamento)).toHaveLength(1);
    expect((await passos(e.id)).filter((p) => p.tipo === "devolvido")).toHaveLength(1);
    expect(await estornoDe(x.pagamento)).toMatchObject({ estado: "estornado" });
  });

  it("ajuste 1: sem resposta ao cobrar, mas o aviso assinado paga no meio (outra conexão): o cliente vê o pedido pago, sem 'não conseguimos confirmar'", async () => {
    const b = await base("10");
    const avisoNoMeio: ProvedorCartao = {
      ...cartaoCom(),
      cobrarCartao: async (e) => {
        await cartao.cobrarCartao(e); // a operadora cobrou...
        throw new Error("o provedor Pix não respondeu a tempo"); // ...e a resposta se perdeu
      },
      // A consulta ainda não conhece a referência, mas o aviso assinado chega antes do encerramento como incerto.
      consultarCobranca: async (t) => {
        const s = (await cartao.consultarCobranca(t))!;
        if (s.situacao === "paga") await tratarAvisoPix(outroDb, cartao, cartao.assinarAviso([s.pagamento]));
        return null;
      },
    };
    const c = comCartao(b.prato, 2);
    const r = await pagarPedidoOnline(db, c, { contaId: null, conferencia: confere(avisoNoMeio) }, pix, avisoNoMeio);
    expect(r.pedido).toMatchObject({ situacao: "pago", forma: "cartao" });
    const x = await doCarrinho(c.chave);
    expect(x.estado).toBe("pago");
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: 1, cancelado: 0 });
    expect(await saldos(b)).toEqual({ F: 8, R: 0, L: 8 });
  });

  it("ajuste 3: cobrado DEPOIS do prazo de conferência (já encerrado como falha): devolução com motivo e alerta próprios", async () => {
    const b = await base("10");
    let pendente: Parameters<ProvedorCartao["cobrarCartao"]>[0] | null = null;
    const atrasada: ProvedorCartao = {
      ...cartaoCom(),
      cobrarCartao: async (e) => {
        pendente = e;
        throw new Error("o provedor Pix não respondeu a tempo");
      },
    };
    const c = comCartao(b.prato, 1);
    await erroDe(pagarPedidoOnline(db, c, { contaId: null, conferencia: confere(atrasada) }, pix, atrasada));
    const x = await doCarrinho(c.chave);
    // O prazo acaba sem resposta: falha sem confirmação (com o alerta para conferir no painel).
    await conferirPagamentosOnline(db, null, { cartao, conferencia: { intervaloSegundos: -1, porVolta: TODA_A_FILA }, prazoDaDuvidaMinutos: -1 });
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "falhou", motivo: "sem_confirmacao" });
    // A operadora cobra no minuto 61 e avisa: o dinheiro volta, com o motivo e o texto próprios.
    await cartao.cobrarCartao(pendente!);
    const s = (await cartao.consultarCobranca(x.txid!))!;
    if (s.situacao !== "paga") throw new Error("o simulador devia ter cobrado");
    expect((await tratarAvisoPix(db, cartao, cartao.assinarAviso([s.pagamento]))).resultados).toEqual(["cobranca_expirada"]);
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "estorno_pendente", motivo: "cobrado_apos_conferencia" });
    const alerta = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'loja_online.a_devolver' AND dados ->> 'pedidoId' = ${String(x.pedido)}`.execute(db)).rows;
    expect(alerta).toHaveLength(1);
    expect(alerta[0]!.texto).toMatch(/cobrado depois do prazo de conferência/);
    expect(alerta[0]!.texto).toMatch(/será devolvido/);
    const e = (await estornoDe(x.pagamento))!;
    expect(await processarUmaDevolucao(db, e.id, provedores, { forcar: true })).toBe("devolvido");
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });
});
