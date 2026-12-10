/**
 * Pagamento online da loja por Pix (E27 parte 1, decisão 0057; RC-08 critérios 1 a 5; RC-01). Contra PostgreSQL real,
 * só dados fictícios, com o provedor de SIMULAÇÃO (o banco simulado assina o aviso como um banco de verdade).
 * Cobre: o fluxo inteiro (reserva no "Pagar", uma baixa e um ticket na confirmação, o Pago sem caixa e o "quitada"), dois
 * "Pagar" ao mesmo tempo, o aviso repetido e simultâneo, a confirmação depois de expirar e depois de um pagamento a
 * devolver, o estoque disputado entre o caixa e a loja, a reserva que expira, a loja que pausa no meio, o valor
 * adulterado e diferente, o provedor que falha e o simulador recusado em produção.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  calcularConta,
  conferirEstoque,
  conferirPagamentosOnline,
  encerrarSemPagamento,
  enviarRodada,
  ErroDeRegra,
  estoqueDoItem,
  lancarItem,
  pagarPedidoOnline,
  pausarVenda,
  provedorPixDoAmbiente,
  ProvedorPixSimulado,
  registrarEntrada,
  rodarFiscal,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SEM_ESTOQUE_PARA_O_CARRINHO,
  simularPagamentoOnline,
  tratarAvisoPix,
  verPedidoOnline,
  type Ator,
  type ProvedorPix,
} from "../src/index";
import { reservadoAtivo } from "../src/estoque-reserva-saldo";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
/** Outra conexão para as rajadas em paralelo. */
let outroDb: Banco;
let gerente: Ator;
let atendente: Ator;
let cat: number;
let chapa: number;
let pix: ProvedorPixSimulado;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const CLIENTE = { nome: "Cliente Pix Teste", telefone: "(32) 99999-0001" };

beforeAll(async () => {
  db = bancoDeTeste();
  outroDb = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Online Pix ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa Pix ${sufixo}`, area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true });
  pix = new ProvedorPixSimulado(db);
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  // Os outros arquivos contam com o pagamento online desligado e a loja sem pausa.
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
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
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  if (emUso !== "0") await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: emUso, local: "em_uso", valorCentavos: 1000 }] });
  const prato = await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 });
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  const item = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${carne}`.execute(db)).rows[0]!.id;
  return { carne, prato: prato.id, item };
}
async function saldos(b: { carne: number; item: number }) {
  const f = Number((await estoqueDoItem(db, gerente, { ingredienteId: b.carne })).total);
  const r = Number(await reservadoAtivo(db, b.item, "cozinha")) / 10_000;
  return { F: f, R: r, L: f - r };
}
const corpo = (prato: number, quantidade: number, extra: Record<string, unknown> = {}) => ({
  chave: `pix-${randomUUID()}`,
  receber: "retirada",
  itens: [{ produtoId: prato, quantidade }],
  cliente: CLIENTE,
  forma: "pix",
  totalVistoCentavos: 2500 * quantidade,
  ...extra,
});
const pagar = (c: Record<string, unknown>, provedor: ProvedorPix | null = pix, banco: Banco = db) => pagarPedidoOnline(banco, c, { contaId: null }, provedor);
async function doCarrinho(chave: string) {
  return (
    await sql<{ pagamento: number; pedido: number; estado: string; txid: string | null; motivo: string | null }>`
      SELECT lp.id AS pagamento, o.pedido_id AS pedido, lp.estado, lp.txid, lp.motivo FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
      WHERE o.chave = ${chave}`.execute(db)
  ).rows[0]!;
}
/** O que o pedido gravou: rodadas enviadas (a baixa), tickets, Pagos, "quitada" e o evento do pago. */
async function efeitos(pedidoId: number) {
  return (
    await sql<Record<string, number>>`SELECT
      (SELECT count(*)::int FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada' AND movimento_id IS NOT NULL) AS baixas,
      (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
      (SELECT count(*)::int FROM pedido_pagamento WHERE pedido_id = ${pedidoId}) AS pagos,
      (SELECT count(*)::int FROM pedido_conta_evento WHERE pedido_id = ${pedidoId} AND tipo = 'quitada') AS quitadas,
      (SELECT count(*)::int FROM outbox_evento WHERE tipo = 'loja_online.pago' AND dados ->> 'pedidoId' = ${String(pedidoId)}) AS eventos,
      (SELECT count(*)::int FROM pedido_fim WHERE pedido_id = ${pedidoId} AND situacao = 'cancelado') AS cancelado`.execute(db)
  ).rows[0]!;
}
/** O banco simulado paga e manda o aviso assinado (o caminho de verdade). */
async function bancoPaga(txid: string, opcoes: { valorCentavos?: number } = {}) {
  const { aviso, pagamento } = await pix.pagar(txid, opcoes);
  return { aviso, pagamento, tratar: (banco: Banco = db) => tratarAvisoPix(banco, pix, aviso) };
}

describe("o fluxo inteiro por Pix (RC-08 critério 1; RC-01)", () => {
  it("Pagar reserva e gera o Pix; só o aviso autêntico libera: uma baixa, um ticket, o Pago sem caixa e o quitada", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 3);
    const r = await pagar(c);
    expect(r.acompanhar).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(r.pedido).toMatchObject({ situacao: "aguardando_pagamento", totalCentavos: 7500, simulacao: true, pix: { copiaECola: expect.any(String) } });
    // A reserva segura 3 g: o livre para venda dos outros cai, o físico não.
    expect(await saldos(b)).toEqual({ F: 10, R: 3, L: 7 });
    const x = await doCarrinho(c.chave);
    expect(x.estado).toBe("aguardando");
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, pagos: 0, quitadas: 0 });
    // A tela do cliente só lê: ver o pedido (quantas vezes for) não libera nada.
    for (let i = 0; i < 3; i++) expect((await verPedidoOnline(db, r.acompanhar))?.situacao).toBe("aguardando_pagamento");
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0 });
    // O banco confirma (aviso assinado): a reserva vira consumo.
    const { tratar } = await bancoPaga(x.txid!);
    expect((await tratar()).resultados).toEqual(["pago"]);
    expect(await saldos(b)).toEqual({ F: 7, R: 0, L: 7 });
    expect(await efeitos(x.pedido)).toEqual({ baixas: 1, tickets: 1, pagos: 1, quitadas: 1, eventos: 1, cancelado: 0 });
    // O Pago online: sem caixa e sem pessoa, ligado à cobrança online; o "quitada" com o total pago.
    const pg = (await sql<{ sessao_id: number | null; por: number | null; valor_centavos: number; forma: string }>`
      SELECT sessao_id, por, valor_centavos, forma FROM pedido_pagamento WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!;
    expect(pg).toEqual({ sessao_id: null, por: null, valor_centavos: 7500, forma: "pix" });
    expect((await sql<{ total: number }>`SELECT total_centavos AS total FROM pedido_conta_evento WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!.total).toBe(7500);
    expect((await verPedidoOnline(db, r.acompanhar))?.situacao).toBe("pago");
    // O pedido é do canal delivery, com o autor técnico (que nunca entra no sistema).
    const ped = (await sql<{ canal: string; login: string; ativo: boolean; senha: boolean }>`
      SELECT p.canal, u.login, u.ativo, u.senha_hash IS NOT NULL AS senha FROM pedido p JOIN usuario u ON u.id = p.aberto_por WHERE p.id = ${x.pedido}`.execute(db)).rows[0]!;
    expect(ped).toEqual({ canal: "delivery", login: "sistema.loja_online", ativo: false, senha: false });
  });

  it("o aviso repetido 5 vezes, em sequência e ao mesmo tempo: um pedido, uma baixa, um ticket (RC-08 critério 2)", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 2);
    await pagar(c);
    const x = await doCarrinho(c.chave);
    const { aviso } = await pix.pagar(x.txid!);
    const juntos = await Promise.all(Array.from({ length: 5 }, (_, i) => tratarAvisoPix(i % 2 ? outroDb : db, pix, aviso)));
    for (let i = 0; i < 5; i++) await tratarAvisoPix(db, pix, aviso);
    const resultados = [...juntos.flatMap((r) => r.resultados)];
    expect(resultados.filter((r) => r === "pago")).toHaveLength(1);
    expect(resultados.filter((r) => r === "repetido")).toHaveLength(4);
    expect(await efeitos(x.pedido)).toEqual({ baixas: 1, tickets: 1, pagos: 1, quitadas: 1, eventos: 1, cancelado: 0 });
    expect(await saldos(b)).toEqual({ F: 8, R: 0, L: 8 });
  });
});

describe("entrega com taxa e a nota fiscal (decisão 0048, ponto do delivery online)", () => {
  it("o quitada, a conta e a nota batem com o valor pago (taxa de entrega incluída); a nota é pedida uma vez", async () => {
    const b = await base("10");
    const bairro = (await salvarBairroDaLojaOnline(db, gerente, { nome: `Bairro Pix ${sufixo}`, taxaCentavos: 500, minutosEntrega: 15 })).bairros.find((x) => x.nome === `Bairro Pix ${sufixo}`)!.id;
    const unidadeId = gerente.unidadeId!;
    await sql`INSERT INTO fiscal_config (unidade_id, emissao_ligada, ambiente, regime, numeracao, por) VALUES (${unidadeId}, true, 'homologacao', 'a_definir', 'provedor', ${gerente.usuarioId})`.execute(db);
    try {
      const c = corpo(b.prato, 2, { receber: "entrega", bairroId: bairro, endereco: { rua: "Rua das Flores", numero: "10" }, totalVistoCentavos: 5500 });
      const r = await pagar(c);
      expect(r.pedido).toMatchObject({ receber: "entrega", subtotalCentavos: 5000, taxaEntregaCentavos: 500, totalCentavos: 5500 });
      const x = await doCarrinho(c.chave);
      const { tratar } = await bancoPaga(x.txid!);
      await tratar();
      await tratar();
      const conta = await calcularConta(db, x.pedido);
      expect(conta).toMatchObject({ itensCentavos: 5000, entregaCentavos: 500, totalCentavos: 5500, pagoCentavos: 5500, saldoCentavos: 0, quitada: true });
      const pedidos = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM outbox_evento WHERE tipo = 'fiscal.emissao_pedida' AND dados ->> 'pedidoId' = ${String(x.pedido)}`.execute(db)).rows[0]!.n;
      expect(pedidos).toBe(1);
      await rodarFiscal(db, null);
      const nota = (await sql<{ total: number; entrega: number }>`
        SELECT total_centavos AS total, (venda ->> 'entregaCentavos')::int AS entrega FROM fiscal_documento WHERE pedido_id = ${x.pedido}`.execute(db)).rows;
      expect(nota).toEqual([{ total: 5500, entrega: 500 }]);
      // O contato do pedido (o único dado pessoal), com o endereço da entrega.
      const contato = (await sql<{ telefone: string; endereco: { rua: string } }>`
        SELECT k.telefone, k.endereco FROM loja_pedido_contato k JOIN loja_pedido o ON o.id = k.loja_pedido_id WHERE o.pedido_id = ${x.pedido}`.execute(db)).rows[0]!;
      expect(contato).toMatchObject({ telefone: "32999990001", endereco: { rua: "Rua das Flores", numero: "10", bairroId: bairro } });
    } finally {
      await sql`INSERT INTO fiscal_config (unidade_id, emissao_ligada, ambiente, regime, numeracao, por) VALUES (${unidadeId}, false, 'homologacao', 'a_definir', 'provedor', ${gerente.usuarioId})`.execute(db);
    }
  });
});

describe("idempotência e disputa no Pagar (RC-08 critérios 2 e 3)", () => {
  it("dois Pagar do mesmo carrinho ao mesmo tempo (e o recarregar): um pedido, uma reserva, uma cobrança", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 2);
    const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pix_simulador_cobranca`.execute(db)).rows[0]!.n;
    const r = await Promise.allSettled([pagar(c, pix, db), pagar(c, pix, outroDb), pagar(c, pix, db)]);
    const ok = r.filter((x): x is PromiseFulfilledResult<Awaited<ReturnType<typeof pagar>>> => x.status === "fulfilled");
    expect(ok.length).toBe(3);
    expect(new Set(ok.map((x) => x.value.acompanhar)).size).toBe(1);
    // Recarregar a página e tocar de novo: o mesmo pedido.
    const de2 = await pagar(c);
    expect(de2.acompanhar).toBe(ok[0]!.value.acompanhar);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = ${c.chave}`.execute(db)).rows[0]!.n).toBe(1);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pix_simulador_cobranca`.execute(db)).rows[0]!.n - antes).toBe(1);
    expect(await saldos(b)).toEqual({ F: 10, R: 2, L: 8 });
  });

  it("dois clientes disputando a última porção: só um reserva; o outro é avisado antes de pagar, sem número", async () => {
    const b = await base("3");
    const r = await Promise.allSettled([pagar(corpo(b.prato, 2), pix, db), pagar(corpo(b.prato, 2), pix, outroDb)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const recusa = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect((recusa.reason as ErroDeRegra).message).toBe(SEM_ESTOQUE_PARA_O_CARRINHO);
    expect(await saldos(b)).toEqual({ F: 3, R: 2, L: 1 });
  });

  it("estoque disputado entre o caixa e a loja: a reserva da loja segura a porção; o caixa não leva o reservado", async () => {
    const b = await base("3");
    const c = corpo(b.prato, 3);
    await pagar(c);
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: b.prato, quantidade: 1 });
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId }))).message).toMatch(/Não dá para enviar/);
    const x = await doCarrinho(c.chave);
    expect((await (await bancoPaga(x.txid!)).tratar()).resultados).toEqual(["pago"]);
    expect(await saldos(b)).toEqual({ F: 0, R: 0, L: 0 });
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
  });

  it("valor adulterado: o total visto diferente é recusado sem gravar; preço vindo da tela nem entra", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 2, { totalVistoCentavos: 100 });
    expect((await erroDe(pagar(c))).message).toBe("O total mudou para R$ 50,00. Confira o pedido e toque em Pagar de novo.");
    expect((await erroDe(pagar({ ...corpo(b.prato, 1), precoCentavos: 1 }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(pagar({ ...corpo(b.prato, 1), itens: [{ produtoId: b.prato, quantidade: 1, unitarioCentavos: 1 }] }))).codigo).toBe("dados_invalidos");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = ${c.chave}`.execute(db)).rows[0]!.n).toBe(0);
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });
});

describe("pagou e não dá para fazer: nada vai para a cozinha e o dinheiro fica para devolver (RC-08 critério 4)", () => {
  it("a loja pausou entre o pagamento e a confirmação: a devolver, a reserva solta, o pedido cancelado, alerta", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 2);
    const r = await pagar(c);
    const x = await doCarrinho(c.chave);
    await pausarVenda(db, gerente, { canal: "delivery", minutos: 30, motivo: "Chuva forte" });
    try {
      expect((await (await bancoPaga(x.txid!)).tratar()).resultados).toEqual(["loja_fechada"]);
    } finally {
      await abrirSempre(db);
    }
    expect(await efeitos(x.pedido)).toEqual({ baixas: 0, tickets: 0, pagos: 0, quitadas: 0, eventos: 0, cancelado: 1 });
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "estorno_pendente", motivo: "loja_fechada" });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    expect((await verPedidoOnline(db, r.acompanhar))?.situacao).toBe("a_devolver");
    const alerta = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'caixa.pix' AND dados ->> 'pedidoId' = ${String(x.pedido)}`.execute(db)).rows;
    expect(alerta).toHaveLength(1);
    expect(alerta[0]!.texto).toMatch(/fechou ou pausou/);
    // A confirmação depois de um pagamento a devolver: repetida não faz nada; um segundo pagamento só alerta.
    expect((await (await bancoPaga(x.txid!)).tratar()).resultados).toEqual(["repetido"]);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, pagos: 0 });
  });

  it("valor diferente: a devolver, sem baixa", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 1);
    await pagar(c);
    const x = await doCarrinho(c.chave);
    expect((await (await bancoPaga(x.txid!, { valorCentavos: 100 })).tratar()).resultados).toEqual(["valor_diferente"]);
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "estorno_pendente", motivo: "valor_diferente" });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, pagos: 0, cancelado: 1 });
  });

  it("a reserva venceu e o caixa levou o insumo: a confirmação não baixa (faltou insumo) e fica a devolver", async () => {
    const b = await base("2");
    const c = corpo(b.prato, 2);
    await pagar(c);
    const x = await doCarrinho(c.chave);
    // A reserva vence (o banco demorou mais que a folga): o caixa vende o que estava reservado.
    await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por)
      SELECT r.id, 'solta', ${gerente.usuarioId}::int FROM estoque_reserva r JOIN pedido_rodada d ON d.id = r.rodada_id WHERE d.pedido_id = ${x.pedido}`.execute(db);
    const { pedidoId, rodadaId } = await (async () => {
      const p = await abrirPedido(db, atendente, { tipo: "balcao" });
      return { pedidoId: p.pedidoId, rodadaId: (await lancarItem(db, atendente, { pedidoId: p.pedidoId, produtoId: b.prato, quantidade: 1 })).rodadaId };
    })();
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    expect((await (await bancoPaga(x.txid!)).tratar()).resultados).toEqual(["sem_estoque"]);
    expect(await efeitos(x.pedido)).toEqual({ baixas: 0, tickets: 0, pagos: 0, quitadas: 0, eventos: 0, cancelado: 1 });
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "estorno_pendente", motivo: "sem_estoque" });
    expect(await saldos(b)).toEqual({ F: 1, R: 0, L: 1 });
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'cancelado', ${gerente.usuarioId}) ON CONFLICT DO NOTHING`.execute(db);
  });
});

describe("expirou ou o provedor falhou: nada cobrado, a reserva solta e o carrinho preservado (RC-08 critério 4)", () => {
  it("a conferência do worker encerra o vencido; o pagamento que chega depois fica a devolver", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 2);
    const r = await pagar(c);
    const x = await doCarrinho(c.chave);
    await sql`UPDATE loja_pagamento SET expira_em = now() - interval '5 minutes', criado_em = now() - interval '20 minutes' WHERE id = ${x.pagamento}`.execute(db);
    const conf = await conferirPagamentosOnline(db, pix);
    expect(conf.expirados).toBeGreaterThanOrEqual(1);
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "expirado" });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    expect((await verPedidoOnline(db, r.acompanhar))?.situacao).toBe("expirado");
    // Confirmação depois de expirar: não vai para a cozinha.
    expect((await (await bancoPaga(x.txid!)).tratar()).resultados).toEqual(["cobranca_expirada"]);
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "estorno_pendente", motivo: "pago_depois_de_vencer" });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, pagos: 0, cancelado: 1 });
    // O carrinho continua: com uma chave nova, paga de novo.
    expect((await pagar(corpo(b.prato, 2))).pedido.situacao).toBe("aguardando_pagamento");
  });

  it("a conferência acha o pagamento cujo aviso se perdeu e libera pelo mesmo caminho", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 1);
    await pagar(c);
    const x = await doCarrinho(c.chave);
    await pix.pagar(x.txid!); // o aviso se perdeu
    await sql`UPDATE loja_pagamento SET criado_em = now() - interval '1 minute' WHERE id = ${x.pagamento}`.execute(db);
    expect((await conferirPagamentosOnline(db, pix)).pagos).toBeGreaterThanOrEqual(1);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: 1 });
  });

  it("o provedor falhou ao gerar: nada cobrado, a reserva solta, o pedido cancelado; o encerrar repetido não faz nada", async () => {
    const b = await base("10");
    const quebrado: ProvedorPix = { nome: pix.nome, simulacao: true, criarCobranca: () => Promise.reject(new Error("fora do ar")), consultarCobranca: () => Promise.resolve(null), conferirAviso: (a) => pix.conferirAviso(a) };
    const c = corpo(b.prato, 2);
    expect((await erroDe(pagar(c, quebrado))).message).toMatch(/Não deu para gerar o Pix/);
    const x = await doCarrinho(c.chave);
    expect(x).toMatchObject({ estado: "falhou", txid: null });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, cancelado: 1 });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    expect(await encerrarSemPagamento(db, x.pagamento, "expirado")).toBe(false);
    // O provedor não responde a tempo: o mesmo desfecho (nada cobrado).
    const c2 = corpo(b.prato, 1);
    const travado: ProvedorPix = { ...quebrado, criarCobranca: () => new Promise(() => undefined) };
    await erroDe(pagarPedidoOnline(db, c2, { contaId: null, esperaDoProvedorMs: 50 }, travado));
    expect((await doCarrinho(c2.chave)).estado).toBe("falhou");
    // "Gerando" para sempre (o servidor caiu entre a transação e o provedor): a conferência do worker encerra como falhou.
    const c3 = corpo(b.prato, 1);
    await pagar(c3);
    const z = await doCarrinho(c3.chave);
    await sql`UPDATE loja_pagamento SET estado = 'criando', criado_em = now() - interval '3 minutes' WHERE id = ${z.pagamento}`.execute(db);
    expect((await conferirPagamentosOnline(db, pix)).falhas).toBeGreaterThanOrEqual(1);
    expect((await doCarrinho(c3.chave)).estado).toBe("falhou");
    expect(await efeitos(z.pedido)).toMatchObject({ baixas: 0, cancelado: 1 });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });
});

describe("o simulador nunca em produção", () => {
  it("sem o simulador, não há 'Simular pagamento'; em produção o simulador não liga", async () => {
    const b = await base("10");
    const r = await pagar(corpo(b.prato, 1));
    expect((await erroDe(simularPagamentoOnline(db, r.acompanhar, null))).codigo).toBe("nao_encontrado");
    expect(() => new ProvedorPixSimulado(db, { env: { ERP_AMBIENTE: "producao" } })).toThrow(/nunca liga em produção/);
    expect(provedorPixDoAmbiente(db, { ERP_AMBIENTE: "producao", ERP_PIX_PROVEDOR: "simulador" }).provedor).toBeNull();
    // Com o simulador (homologação): o banco simulado paga e o aviso assinado passa pelo caminho de verdade.
    const pago = await simularPagamentoOnline(db, r.acompanhar, pix);
    expect(pago.situacao).toBe("pago");
    expect(await verPedidoOnline(db, "x".repeat(43))).toBeNull();
  });
});
