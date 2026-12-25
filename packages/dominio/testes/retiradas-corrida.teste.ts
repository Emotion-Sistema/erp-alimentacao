/**
 * O Entregue do atendente e o cancelamento ao mesmo tempo (o mesmo M1 da revisão do PR 399, que foi corrigido no Entregue
 * do motoboy; pendência da decisão 0073). Contra PostgreSQL real, só com dados fictícios. A loja (o "Pagar") roda no papel
 * restrito dela (`erp_loja`), com o Pix de SIMULAÇÃO.
 *
 * Cobre: o Entregue trava o pedido antes de gravar e fecha na MESMA transação (Pago e Entregue); o cancelamento do pedido
 * online recusa o pedido que o atendente já entregou ("fale com o financeiro"); a corrida Entregue x cancelamento em várias
 * rodadas (um só vence, o banco conta a mesma história, sem impasse 40P01); a corrida Entregue x estorno do caixa; o Entregue
 * repetido não grava nem fecha de novo; a conta não quitada fica "entregue, falta o Pago" e fecha no Pago; o "Levei ao caixa"
 * do pedido de entrega continua sem impedir o cancelamento antes do Saí; nada disso baixa estoque nem cria ticket (RC-01).
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  abrirRetiradas,
  ATENDENTE_JA_ENTREGOU,
  cadastrarEstacao,
  cancelarItemEnviado,
  cancelarPedidoOnlinePago,
  CODIGO_DE_TESTE,
  conferirEstoque,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  desistirDoPedido,
  entrar,
  entregarRetirada,
  enviarRodada,
  ErroDeRegra,
  estornarPagamento,
  lancarItem,
  marcarRodadaEntregue,
  pagarPedidoOnline,
  pegarRetirada,
  ProvedorPixSimulado,
  receberPagamento,
  registrarEntrada,
  revisarPedidoOnline,
  revogarEstacao,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  simularPagamentoOnline,
  situacaoDoCaixa,
  tocarItens,
  verPedidoOnlineParaCancelar,
  type Ator,
} from "../src/index";
import { entrarNaEstacao } from "../src/estacao";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let unidadeId: number;
let burger: number;
let bairroId: number;
let pix: ProvedorPixSimulado;
let cozinha: { id: number; token: string };
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const ch = () => `entatend-${s}-${++n}`;
const sup = { login: `entatend.sup.${s}`, senha: SENHA_DE_TESTE };
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const DURANTE = { ERP_AMBIENTE: "desenvolvimento" } as const;
const ENDERECO = { rua: "Rua do Balcão Fictícia", numero: "12", complemento: "Casa 1", referencia: "Portão verde", cep: "36099123" };
/** Rodadas de cada corrida (o desenho antigo perde em quase todas: o cancelamento leva bem mais que o Entregue). */
const RODADAS = 12;

/** Pessoa nova da unidade, já dentro: sessão aberta agora = no turno. */
async function pessoa(cargo: string): Promise<Ator> {
  const adm = await atorDoCargo(db, "administrador");
  const login = `entatend.${cargo.replace("_", ".")}.${++n}.${s}`;
  await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Pessoa ${login}`, login, senha: SENHA_DE_TESTE, cargo, unidadeId });
  return (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
}

async function elevadores(): Promise<number[]> {
  return (
    await sql<{ id: number }>`
      SELECT e.id FROM estacao e JOIN LATERAL (SELECT tela FROM estacao_tela x WHERE x.estacao_id = e.id ORDER BY x.id DESC LIMIT 1) t ON true
      WHERE e.unidade_id = ${unidadeId} AND e.revogada_em IS NULL AND t.tela = 'elevador'`.execute(db)
  ).rows.map((r) => r.id);
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  unidadeId = gerente.unidadeId!;
  atendente = await pessoa("atendente");
  caixa = await pessoa("caixa");
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup ${s}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  const t = (await criarTerminal(db, gerente, { nome: `Entregue atendente ${s}` })).id;
  await abrirCaixa(db, caixa, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
  const cat = (await salvarCategoria(db, gerente, { nome: `Entregue atendente ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa entatend ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  burger = (await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: burger, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  const v = await salvarBairroDaLojaOnline(db, gerente, { nome: `Bairro entatend ${s}`, taxaCentavos: 500, minutosEntrega: 20 });
  bairroId = v.bairros.find((b) => b.nome === `Bairro entatend ${s}`)!.id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true });
  pix = new ProvedorPixSimulado(loja);
  for (const id of await elevadores()) await revogarEstacao(db, gerente, id);
  const coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
  cozinha = await cadastrarEstacao(db, gerente, { nome: nome("Tablet entatend") });
  await entrarNaEstacao(db, cozinha.token, { usuarioId: coz, codigo: CODIGO_DE_TESTE });
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await revogarEstacao(db, gerente, cozinha.id);
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-entatend-' || s.id, s.operador_id FROM caixa_sessao s WHERE s.fechada_em IS NULL AND s.operador_id = ${caixa.usuarioId}`.execute(db);
  await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = ${caixa.usuarioId}`.execute(db);
  await loja.destroy();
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

/** Nenhuma recusa pode ser o impasse (40P01, ou a rede de segurança "Atualize a tela"). */
function semImpasse(r: PromiseSettledResult<unknown>, onde: string) {
  if (r.status === "fulfilled") return;
  const e = r.reason as ErroDeRegra & { code?: string };
  expect(e.code, onde).not.toBe("40P01");
  expect(e, onde).toBeInstanceOf(ErroDeRegra);
  expect(e.message, onde).not.toMatch(/Atualize a tela/);
}

/** O "Pagar" pela loja (erp_loja) e a confirmação do banco (simulada): o pedido online pago vai para a cozinha. */
async function pedidoOnlinePago(receber: "retirada" | "entrega" = "retirada") {
  const corpo = {
    chave: `entatend-${randomUUID()}`,
    receber,
    ...(receber === "entrega" ? { bairroId, endereco: ENDERECO } : {}),
    itens: [{ produtoId: burger, quantidade: 1 }],
    cliente: { nome: "Bia Balcão Fictícia", telefone: telefoneDeTeste() },
  };
  const rev = await revisarPedidoOnline(loja, corpo, { contaId: null, pagamentoNoAmbiente: true, simulacao: true });
  expect(rev.impedimentos).toEqual([]);
  const r = await pagarPedidoOnline(loja, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: null }, pix);
  await simularPagamentoOnline(loja, r.acompanhar, pix, null, DURANTE);
  return (await sql<{ pedido_id: number }>`SELECT pedido_id FROM loja_pedido WHERE chave = ${corpo.chave}`.execute(db)).rows[0]!.pedido_id;
}

/** Pedido de balcão da loja (o atendente lança e envia). */
async function pedidoDeBalcao() {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Fictício" });
  const { rodadaId, itemId } = await lancarItem(db, atendente, { pedidoId, produtoId: burger, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return { pedidoId, rodadaId, itemId };
}

/** A cozinha termina; o aviso sai e o atendente toca Peguei. Devolve o aviso. */
async function pegueiNoBalcao(pedidoId: number): Promise<number> {
  const itens = (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
      JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId} ORDER BY i.id`.execute(db)
  ).rows.map((x) => x.id);
  await tocarItens(db, cozinha.token, { ticketItemIds: itens, para: "pronto" });
  await abrirRetiradas(db, { pedidoIds: [pedidoId] });
  const id = (await sql<{ id: number }>`SELECT id FROM retirada WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;
  await pegarRetirada(db, atendente, { retiradaId: id });
  return id;
}

const cancelar = (pedidoId: number, chave = `corrida-${randomUUID()}`) =>
  cancelarPedidoOnlinePago(db, gerente, { pedidoId, motivo: "Cliente desistiu (teste da corrida)", materialServe: false, chave }, { pix, cartao: null });
const fim = async (pedidoId: number) => (await sql<{ situacao: string }>`SELECT situacao FROM pedido_fim WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]?.situacao ?? null;
const fechamentos = async (pedidoId: number) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'pedido' AND alvo_id = ${String(pedidoId)} AND detalhes->>'operacao' = 'pedido_fechado'`.execute(db)).rows[0]!.n;
const efeitos = async (pedidoId: number) =>
  (
    await sql<{ tickets: number; baixas: number }>`
      SELECT (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
        (SELECT count(*)::int FROM pedido_rodada r WHERE r.pedido_id = ${pedidoId} AND r.movimento_id IS NOT NULL) AS baixas`.execute(db)
  ).rows[0]!;
/** O que o banco conta do pedido online: o fim, o Entregue do atendente, o cancelamento e a cobrança. */
const historia = async (pedidoId: number, retiradaId: number) =>
  (
    await sql<{ fim: string | null; entregue: boolean; cancelamento: boolean; cobranca: string }>`
      SELECT (SELECT situacao FROM pedido_fim WHERE pedido_id = ${pedidoId}) AS fim,
        EXISTS (SELECT 1 FROM retirada_evento WHERE retirada_id = ${retiradaId} AND tipo = 'entregue') AS entregue,
        EXISTS (SELECT 1 FROM loja_pedido_cancelamento c JOIN loja_pedido o ON o.id = c.loja_pedido_id WHERE o.pedido_id = ${pedidoId}) AS cancelamento,
        (SELECT lp.estado FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.pedido_id = ${pedidoId}) AS cobranca`.execute(db)
  ).rows[0]!;

describe("Entregue do atendente e cancelamento ao mesmo tempo (o M1 da revisão do PR 399, agora no balcão)", () => {
  it(`corrida Entregue x cancelamento do pedido online pago (${RODADAS} rodadas): um só vence; nunca entregue E cancelado; sem impasse`, { timeout: 180_000 }, async () => {
    const vencedores = new Set<string>();
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const pedidoId = await pedidoOnlinePago();
      const retiradaId = await pegueiNoBalcao(pedidoId);
      const antes = await efeitos(pedidoId);
      const [entregou, cancelou] = await Promise.allSettled([entregarRetirada(db, atendente, { retiradaId }), cancelar(pedidoId)]);
      const onde = `rodada ${rodada}`;
      semImpasse(entregou, onde);
      semImpasse(cancelou, onde);
      // Exatamente um vence, e o banco conta a mesma história.
      expect([entregou.status, cancelou.status].filter((x) => x === "fulfilled"), onde).toHaveLength(1);
      const h = await historia(pedidoId, retiradaId);
      if (entregou.status === "fulfilled") {
        vencedores.add("entregue");
        // Pago (online) e Entregue: fechou no mesmo toque, e o dinheiro continua com a loja.
        expect(h, onde).toEqual({ fim: "fechado", entregue: true, cancelamento: false, cobranca: "pago" });
        expect(((cancelou as PromiseRejectedResult).reason as ErroDeRegra).codigo, onde).toBe("conflito");
        expect(((cancelou as PromiseRejectedResult).reason as ErroDeRegra).message, onde).toBe(ATENDENTE_JA_ENTREGOU);
        expect(await fechamentos(pedidoId), onde).toBe(1);
      } else {
        vencedores.add("cancelado");
        expect(h.fim, onde).toBe("cancelado");
        expect(h.entregue, onde).toBe(false);
        expect(h.cancelamento, onde).toBe(true);
        expect(h.cobranca, onde).not.toBe("pago");
        expect(((entregou as PromiseRejectedResult).reason as ErroDeRegra).codigo, onde).toBe("conflito");
        expect(await fechamentos(pedidoId), onde).toBe(0);
      }
      // RC-01: nenhuma baixa nem ticket a mais.
      expect(await efeitos(pedidoId), onde).toEqual(antes);
    }
    expect(vencedores.size).toBeGreaterThanOrEqual(1);
  });

  it("pedido online entregue no balcão: o cancelamento é recusado (a tela já mostra o porquê); repetir o Entregue não grava nem fecha de novo", async () => {
    const pedidoId = await pedidoOnlinePago();
    const retiradaId = await pegueiNoBalcao(pedidoId);
    // Dois toques ao mesmo tempo (dois aparelhos, toque duplo) e mais um depois de fechado: um Entregue, um fechamento.
    await Promise.all([entregarRetirada(db, atendente, { retiradaId }), entregarRetirada(db, atendente, { retiradaId })]);
    expect(await entregarRetirada(db, atendente, { retiradaId })).toEqual({ retiradaId });
    expect((await sql`SELECT 1 FROM retirada_evento WHERE retirada_id = ${retiradaId} AND tipo = 'entregue'`.execute(db)).rows).toHaveLength(1);
    expect(await fim(pedidoId)).toBe("fechado");
    expect(await fechamentos(pedidoId)).toBe(1);
    // Fechado e entregue: o porquê é o Entregue ("fale com o financeiro"), não só "encerrado".
    expect(await verPedidoOnlineParaCancelar(db, gerente, { pedidoId })).toMatchObject({ podeCancelar: false, porqueNao: ATENDENTE_JA_ENTREGOU });
    const e = await erroDe(cancelar(pedidoId));
    expect(e.codigo).toBe("conflito");
    expect(e.message).toMatch(/já foi entregue.*fale com o financeiro/);
    expect((await historia(pedidoId, retiradaId)).cobranca).toBe("pago");
  });

  it("pedido online entregue e ainda aberto (estado que só um dado antigo produz): o cancelamento é recusado; o Entregue repetido fecha", async () => {
    const pedidoId = await pedidoOnlinePago();
    const retiradaId = await pegueiNoBalcao(pedidoId);
    // O desenho antigo deixava este estado (o Entregue gravado e o fechamento perdido entre as duas transações).
    await sql`INSERT INTO retirada_evento (retirada_id, tipo, por) VALUES (${retiradaId}, 'entregue', ${atendente.usuarioId})`.execute(db);
    expect(await fim(pedidoId)).toBeNull();
    expect(await verPedidoOnlineParaCancelar(db, gerente, { pedidoId })).toMatchObject({ podeCancelar: false, porqueNao: ATENDENTE_JA_ENTREGOU });
    expect((await erroDe(cancelar(pedidoId))).message).toBe(ATENDENTE_JA_ENTREGOU);
    expect(await fim(pedidoId)).toBeNull();
    await entregarRetirada(db, atendente, { retiradaId });
    expect(await fim(pedidoId)).toBe("fechado");
    expect(await fechamentos(pedidoId)).toBe(1);
  });

  it("a rodada marcada Entregue na comanda também conta: o cancelamento do pedido online é recusado", async () => {
    const pedidoId = await pedidoOnlinePago();
    const rodadaId = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada'`.execute(db)).rows[0]!.id;
    await marcarRodadaEntregue(db, atendente, { pedidoId, rodadaId });
    expect(await fim(pedidoId)).toBe("fechado");
    expect((await erroDe(cancelar(pedidoId))).message).toBe(ATENDENTE_JA_ENTREGOU);
  });

  it("pedido de entrega: o \"Levei ao caixa\" do atendente não é entrega ao cliente; antes do Saí, a gerência ainda cancela", async () => {
    const pedidoId = await pedidoOnlinePago("entrega");
    const retiradaId = await pegueiNoBalcao(pedidoId);
    await entregarRetirada(db, atendente, { retiradaId });
    expect(await fim(pedidoId)).toBeNull();
    expect(await verPedidoOnlineParaCancelar(db, gerente, { pedidoId })).toMatchObject({ podeCancelar: true, porqueNao: null });
    await cancelar(pedidoId);
    expect(await fim(pedidoId)).toBe("cancelado");
  });

  it("cancelado antes: o Entregue é recusado e nada é gravado", async () => {
    const pedidoId = await pedidoOnlinePago();
    const retiradaId = await pegueiNoBalcao(pedidoId);
    await cancelar(pedidoId);
    expect((await erroDe(entregarRetirada(db, atendente, { retiradaId }))).message).toMatch(/fechado/);
    expect((await historia(pedidoId, retiradaId)).entregue).toBe(false);
  });
});

describe("pedido de balcão da loja: só o caixa marca Pago; fecha com as duas coisas", () => {
  it("conta não quitada: o Entregue fica 'entregue, falta o Pago'; o Pago do caixa fecha; depois, estorno, cancelar item e desistir são recusados", async () => {
    const p = await pedidoDeBalcao();
    const retiradaId = await pegueiNoBalcao(p.pedidoId);
    await entregarRetirada(db, atendente, { retiradaId });
    expect(await fim(p.pedidoId)).toBeNull();
    // O Entregue repetido sem a conta quitada: nada muda.
    await entregarRetirada(db, atendente, { retiradaId });
    expect(await fim(p.pedidoId)).toBeNull();
    const c = await receberPagamento(db, caixa, { pedidoId: p.pedidoId, forma: "pix", valorCentavos: 2500, chave: ch() });
    expect(await fim(p.pedidoId)).toBe("fechado");
    expect(await fechamentos(p.pedidoId)).toBe(1);
    expect((await erroDe(estornarPagamento(db, caixa, { pagamentoId: c.pagamentos[0]!.id, motivo: "Teste depois de fechado", autorizacao: sup }))).message).toMatch(/já foi fechado/);
    expect(
      (await erroDe(cancelarItemEnviado(db, atendente, { pedidoId: p.pedidoId, pedidoItemId: p.itemId, materialServe: false, motivoTipo: "outro", motivo: "Teste depois de fechado", chave: ch() })))
        .message,
    ).toMatch(/já foi fechado/);
    expect((await erroDe(desistirDoPedido(db, atendente, { pedidoId: p.pedidoId }))).message).toMatch(/já foi fechado/);
    // E o Entregue de novo, depois de fechado: o mesmo resultado, sem fechar outra vez.
    await entregarRetirada(db, atendente, { retiradaId });
    expect(await fechamentos(p.pedidoId)).toBe(1);
  });

  it(`corrida Entregue x estorno do caixa na conta paga (${RODADAS} rodadas): sem impasse; ou fecha e o estorno é recusado, ou estorna e fica aberto`, { timeout: 180_000 }, async () => {
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const onde = `rodada ${rodada}`;
      const p = await pedidoDeBalcao();
      const retiradaId = await pegueiNoBalcao(p.pedidoId);
      const c = await receberPagamento(db, caixa, { pedidoId: p.pedidoId, forma: "pix", valorCentavos: 2500, chave: ch() });
      const [entregou, estornou] = await Promise.allSettled([
        entregarRetirada(db, atendente, { retiradaId }),
        estornarPagamento(db, caixa, { pagamentoId: c.pagamentos[0]!.id, motivo: "Pix lançado errado", autorizacao: sup }),
      ]);
      semImpasse(entregou, onde);
      semImpasse(estornou, onde);
      // O Entregue sempre vale (a comida foi entregue); o estorno vale só se veio antes do fechamento.
      expect(entregou.status, onde).toBe("fulfilled");
      const estorno = (await sql`SELECT 1 FROM pedido_pagamento_estorno WHERE pagamento_id = ${c.pagamentos[0]!.id}`.execute(db)).rows.length > 0;
      if (estornou.status === "fulfilled") {
        expect(estorno, onde).toBe(true);
        expect(await fim(p.pedidoId), onde).toBeNull();
      } else {
        expect(((estornou as PromiseRejectedResult).reason as ErroDeRegra).message, onde).toMatch(/já foi fechado/);
        expect(estorno, onde).toBe(false);
        expect(await fim(p.pedidoId), onde).toBe("fechado");
      }
      // Fechado nunca fica com o Pago estornado; aberto nunca fica com a conta quitada e tudo entregue.
      if ((await fim(p.pedidoId)) === null) {
        await receberPagamento(db, caixa, { pedidoId: p.pedidoId, forma: "pix", valorCentavos: 2500, chave: ch() });
        expect(await fim(p.pedidoId), onde).toBe("fechado");
      }
      expect(await fechamentos(p.pedidoId), onde).toBe(1);
    }
  });

  it("Entregue da rodada na comanda: o pedido travado antes; repetir, mesmo depois de fechado, não fecha de novo", async () => {
    const p = await pedidoDeBalcao();
    await receberPagamento(db, caixa, { pedidoId: p.pedidoId, forma: "pix", valorCentavos: 2500, chave: ch() });
    await Promise.all([marcarRodadaEntregue(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId }), marcarRodadaEntregue(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId })]);
    expect(await fim(p.pedidoId)).toBe("fechado");
    expect(await marcarRodadaEntregue(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId })).toEqual({ rodadaId: p.rodadaId });
    expect(await fechamentos(p.pedidoId)).toBe(1);
    expect((await sql`SELECT 1 FROM pedido_rodada_entregue WHERE rodada_id = ${p.rodadaId}`.execute(db)).rows).toHaveLength(1);
  });
});
