/**
 * Pagamento online da loja por Pix (E27 parte 1, decisão 0057; RC-08 critérios 1 a 5; RC-01). Contra PostgreSQL real,
 * só dados fictícios, com o provedor de SIMULAÇÃO (o banco simulado assina o aviso como um banco de verdade).
 * Cobre: o fluxo inteiro (reserva no "Pagar", uma baixa e um ticket na confirmação, o Pago sem caixa e o "quitada"), dois
 * "Pagar" ao mesmo tempo, o aviso repetido e simultâneo, a confirmação depois de expirar e depois de um pagamento a
 * devolver, o estoque disputado entre o caixa e a loja, a reserva que expira, a loja que pausa no meio, o valor
 * adulterado e diferente, o provedor que falha e o simulador recusado em produção.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  abrirPedido,
  calcularConta,
  chaveDoIpDaLoja,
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
  esquecerRegistroDoPixDesligado,
  PROVEDORES_PIX_CONHECIDOS,
  ProvedorPixSimulado,
  registrarEntrada,
  resumoDoIpDaLoja,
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
  atorDaLojaOnline,
  atorDoTotemTecnico,
  cancelarItemEnviado,
  escolherComoReceber,
  pedidosNaFaixa,
  estornarPagamento,
  lancarItem as lancarItemNoPedido,
  nomeDoMotivoDaDevolucao,
  mudarItem,
  PEDIDO_DA_LOJA_ONLINE,
  receberPagamento,
  reservarRodada,
  soltarReserva,
  tirarItem,
  ProvedorCartaoSimulado,
  type Ator,
  type ProvedorCartao,
  type ProvedorPix,
  type SituacaoNoProvedor,
} from "../src/index";
import { reservadoAtivo } from "../src/estoque-reserva-saldo";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDeTeste, bancoDoPapel, comBancoSoDoTeste, conferenciaDoWorker, longeDaViradaDaFaixa, prepararDados, sessaoDeTeste, TODA_A_FILA, telefoneDeTeste } from "./apoio";

let db: Banco;
/** Outra conexão para as rajadas em paralelo. */
let outroDb: Banco;
let gerente: Ator;
let atendente: Ator;
let cat: number;
let chapa: number;
let pix: ProvedorPixSimulado;
/** O worker (papel erp_worker): quem confirma a conferência pedida pelo "Simular pagamento" (Portão 3, M2). */
let conferente: Banco;
const peloWorker = () => ({ conferencia: conferenciaDoWorker(conferente, { pix: new ProvedorPixSimulado(conferente) }) });
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
/** Um telefone por pedido (o teto de pedidos esperando o pagamento é por telefone; os testes não se atrapalham). */
const CLIENTE = () => ({ nome: "Cliente Pix Teste", telefone: telefoneDeTeste() });
/** A conferência do worker "no futuro" (sem mexer nos registros, que o gatilho não deixa voltar). */
/**
 * A conferência "uma hora no futuro". A volta trata no máximo 20 pagamentos (do mais antigo para o mais novo); no banco de
 * teste dividido, os Pix que outros arquivos deixaram abertos vinham antes e o deste teste podia ficar fora da volta
 * (falhou com a semente 70708 em 18/12/2026). Aqui a volta é grande: o teste confere o encerramento, não o tamanho da volta.
 */
const NO_FUTURO = { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, margemDeExpiracaoSegundos: -3600, porVolta: TODA_A_FILA } };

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
  conferente = await bancoDoPapel(db, "erp_worker");
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  // Os outros arquivos contam com o pagamento online desligado e a loja sem pausa.
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await outroDb.destroy();
  await conferente.destroy();
  await db.destroy();
});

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
  cliente: CLIENTE(),
  forma: "pix",
  totalVistoCentavos: 2500 * quantidade,
  ...extra,
});
/**
 * Cenários de disputa da última porção: sem o teto da parte do livre (B4) nem o teto geral (decisão 0059), que têm os
 * seus próprios testes. Com 50 (o padrão), o teto geral volta ao padrão (80).
 */
const tetoDoLivre = (porcentoDoLivre: number) =>
  salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre, porcentoGeralDoLivre: porcentoDoLivre === 100 ? 100 : 80 });
const pagar = (c: Record<string, unknown>, provedor: ProvedorPix | null = pix, banco: Banco = db) => pagarPedidoOnline(banco, c, { contaId: null }, provedor);
async function doCarrinho(chave: string) {
  return (
    await sql<{ pagamento: number; pedido: number; estado: string; txid: string | null; motivo: string | null }>`
      SELECT lp.id AS pagamento, o.pedido_id AS pedido, lp.estado, lp.txid, lp.motivo FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
      WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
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
      const c = corpo(b.prato, 2, { receber: "entrega", bairroId: bairro, endereco: { rua: "Rua das Flores", numero: "10" }, totalVistoCentavos: 5500, cliente: { nome: "Cliente Pix Teste", telefone: "(32) 99999-0001" } });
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
      const venda = (await sql<{ v: unknown }>`SELECT venda AS v FROM fiscal_documento WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!.v;
      expect(venda).toEqual({
        itens: [{ produtoId: b.prato, produto: conta.linhas[0]!.produto, quantidade: 2, unitarioCentavos: 2500, totalCentavos: 5000, descontoCentavos: 0 }],
        itensCentavos: 5000, descontoCentavos: 0, descontoTipo: null, descontoForaDosItensCentavos: 0, servicoCentavos: 0, entregaCentavos: 500, totalCentavos: 5500,
        pagamentos: [{ forma: "pix", valorCentavos: 5500 }],
      });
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
    // Recarregar a página e tocar de novo: cada resposta traz um link sorteado, e todos levam ao MESMO pedido.
    const de2 = await pagar(c);
    for (const s of [...ok.map((x) => x.value.acompanhar), de2.acompanhar]) expect((await verPedidoOnline(db, s))?.totalCentavos).toBe(5000);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${c.chave})`.execute(db)).rows[0]!.n).toBe(1);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pix_simulador_cobranca`.execute(db)).rows[0]!.n - antes).toBe(1);
    expect(await saldos(b)).toEqual({ F: 10, R: 2, L: 8 });
  });

  it("dois clientes disputando a última porção: só um reserva; o outro é avisado antes de pagar, sem número", async () => {
    await tetoDoLivre(100);
    const b = await base("3");
    const r = await Promise.allSettled([pagar(corpo(b.prato, 2), pix, db), pagar(corpo(b.prato, 2), pix, outroDb)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const recusa = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect((recusa.reason as ErroDeRegra).message).toBe(SEM_ESTOQUE_PARA_O_CARRINHO);
    expect(await saldos(b)).toEqual({ F: 3, R: 2, L: 1 });
    await tetoDoLivre(50);
  });

  it("estoque disputado entre o caixa e a loja: a reserva da loja segura a porção; o caixa não leva o reservado", async () => {
    await tetoDoLivre(100);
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
    await tetoDoLivre(50);
  });

  it("valor adulterado: o total visto diferente é recusado sem gravar; preço vindo da tela nem entra", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 2, { totalVistoCentavos: 100 });
    expect((await erroDe(pagar(c))).message).toBe("O total mudou para R$ 50,00. Confira o pedido e toque em Pagar de novo.");
    expect((await erroDe(pagar({ ...corpo(b.prato, 1), precoCentavos: 1 }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(pagar({ ...corpo(b.prato, 1), itens: [{ produtoId: b.prato, quantidade: 1, unitarioCentavos: 1 }] }))).codigo).toBe("dados_invalidos");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${c.chave})`.execute(db)).rows[0]!.n).toBe(0);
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
    const alerta = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'loja_online.a_devolver' AND dados ->> 'pedidoId' = ${String(x.pedido)}`.execute(db)).rows;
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
    await tetoDoLivre(100);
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
    await tetoDoLivre(50);
  });
});

describe("expirou ou o provedor falhou: nada cobrado, a reserva solta e o carrinho preservado (RC-08 critério 4)", () => {
  it("a conferência do worker encerra o vencido; o pagamento que chega depois fica a devolver", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 2);
    const r = await pagar(c);
    const x = await doCarrinho(c.chave);
    const conf = await conferirPagamentosOnline(db, pix, NO_FUTURO);
    expect(conf.expirados).toBeGreaterThanOrEqual(1);
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "expirado" });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    expect((await verPedidoOnline(db, r.acompanhar))?.situacao).toBe("expirado");
    // Confirmação depois de expirar: não vai para a cozinha.
    expect((await (await bancoPaga(x.txid!)).tratar()).resultados).toEqual(["cobranca_expirada"]);
    // Pago no prazo do banco, mas confirmado depois de o sistema encerrar: o motivo certo no alerta.
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "estorno_pendente", motivo: "confirmado_apos_encerrar" });
    expect((await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'loja_online.a_devolver' AND dados ->> 'pedidoId' = ${String(x.pedido)}`.execute(db)).rows[0]!.texto).toMatch(/pago dentro do prazo/);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, pagos: 0, cancelado: 1 });
    // O carrinho continua: com uma chave nova, paga de novo.
    expect((await pagar(corpo(b.prato, 2))).pedido.situacao).toBe("aguardando_pagamento");
  });

  it("a conferência: no máximo `porVolta` por volta, a conferida há mais tempo primeiro; a que ficou de fora vai na volta seguinte", async () => {
    const b = await base("10");
    const x: (Awaited<ReturnType<typeof doCarrinho>> & { chave: string })[] = [];
    for (let i = 0; i < 3; i++) {
      const c = corpo(b.prato, 1);
      await pagar(c);
      x.push({ ...(await doCarrinho(c.chave)), chave: c.chave });
    }
    // As três na frente da fila (conferidas "em 2000", antes de tudo que outros arquivos deixaram), na ordem 3ª, 1ª, 2ª;
    // todas pagas no banco, com o aviso perdido.
    for (const [i, k] of [2, 0, 1].entries())
      await sql`UPDATE loja_pagamento SET conferida_em = '2000-01-01T00:00:00Z'::timestamptz + make_interval(secs => ${i}) WHERE id = ${x[k]!.pagamento}`.execute(db);
    for (const y of x) await pix.pagar(y.txid!);
    // Só a fila dos que esperam o pagamento: a volta também consulta, com o limite dela (5), os Pix ENCERRADOS de todas as
    // lojas (pagos depois de encerrar viram devolução, e contam em "pagos"). Outro arquivo deixa um assim (o clube-presentes:
    // pago no banco simulado com o aviso perdido, encerrado no fim dele), e, conforme a ordem dos arquivos e os 60 s entre
    // as consultas de um encerrado, ele cabia nesta volta: 3 pagos em vez de 2 (suíte local de 26/12/2026). A fila dos
    // encerrados tem os testes dela (loja-pagamento-encerradas).
    const umaVolta = { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: 2, encerradasPorVolta: 0 } };
    expect((await conferirPagamentosOnline(db, pix, umaVolta)).pagos).toBe(2);
    expect([(await doCarrinho(x[2]!.chave)).estado, (await doCarrinho(x[0]!.chave)).estado, (await doCarrinho(x[1]!.chave)).estado]).toEqual(["pago", "pago", "aguardando"]);
    // A volta seguinte começa pela que ficou de fora (as pagas saíram da fila).
    expect((await conferirPagamentosOnline(db, pix, umaVolta)).pagos).toBeGreaterThanOrEqual(1);
    expect((await doCarrinho(x[1]!.chave)).estado).toBe("pago");
    for (const y of x) expect(await efeitos(y.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: 1 });
  });

  it("a conferência acha o pagamento cujo aviso se perdeu e libera pelo mesmo caminho", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 1);
    await pagar(c);
    const x = await doCarrinho(c.chave);
    await pix.pagar(x.txid!); // o aviso se perdeu
    expect((await conferirPagamentosOnline(db, pix, { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: TODA_A_FILA } })).pagos).toBeGreaterThanOrEqual(1);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: 1 });
  });

  it("o provedor falhou ao gerar: nada cobrado, a reserva solta, o pedido cancelado; o encerrar repetido não faz nada", async () => {
    const b = await base("10");
    const quebrado: ProvedorPix = { nome: pix.nome, simulacao: true, criarCobranca: () => Promise.reject(new Error("fora do ar")), consultarCobranca: () => Promise.resolve(null), conferirAviso: (a) => pix.conferirAviso(a), devolver: (e) => pix.devolver(e), consultarDevolucao: (c) => pix.consultarDevolucao(c) };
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
    // O provedor ainda não respondeu (o "Pagar" espera); a conferência vê o "gerando" velho e encerra.
    const c3 = corpo(b.prato, 1);
    const pendurado = pagarPedidoOnline(db, c3, { contaId: null, esperaDoProvedorMs: 3000 }, travado);
    let z = undefined as Awaited<ReturnType<typeof doCarrinho>> | undefined;
    for (let i = 0; i < 100 && !z; i++) {
      z = (await sql<{ pagamento: number; pedido: number; estado: string; txid: string | null; motivo: string | null }>`
        SELECT lp.id AS pagamento, o.pedido_id AS pedido, lp.estado, lp.txid, lp.motivo FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
        WHERE o.chave = loja_chave_resumo(${c3.chave})`.execute(db)).rows[0];
      if (!z) await new Promise((r) => setTimeout(r, 20));
    }
    expect(z?.estado).toBe("criando");
    expect((await conferirPagamentosOnline(db, pix, { gerandoNoMaximoSegundos: -1, conferencia: { porVolta: TODA_A_FILA } })).falhas).toBeGreaterThanOrEqual(1);
    expect((await erroDe(pendurado)).message).toMatch(/Não deu para gerar o Pix/);
    expect((await doCarrinho(c3.chave)).estado).toBe("falhou");
    expect(await efeitos(z!.pedido)).toMatchObject({ baixas: 0, cancelado: 1 });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });
});

describe("o autor técnico (o pedido online e o do totem): sem sessão, só o cargo de atendente e a unidade do pedido", () => {
  it.each([
    ["sistema.loja_online", atorDaLojaOnline],
    ["sistema.totem", atorDoTotemTecnico],
  ] as const)("%s: campo a campo", async (login, montar) => {
    const u = (await sql<{ id: number; nome: string }>`SELECT id, nome FROM usuario WHERE login = ${login}`.execute(db)).rows[0]!;
    expect(await montar(db, gerente.unidadeId!)).toStrictEqual({
      usuarioId: u.id,
      nome: u.nome,
      login,
      cargos: ["atendente"],
      cargoAtivo: "atendente",
      unidadeId: gerente.unidadeId,
      sessaoId: null,
      estacaoId: null,
      segundoFator: "nao_exige",
      segundoFatorConfigurado: false,
      codigoConfirmado: false,
      ip: null,
    });
  });
});

describe("o simulador nunca em produção", () => {
  it("sem o simulador, não há 'Simular pagamento'; em produção o simulador não liga", async () => {
    const b = await base("10");
    const r = await pagar(corpo(b.prato, 1));
    expect((await erroDe(simularPagamentoOnline(db, r.acompanhar, null))).codigo).toBe("nao_encontrado");
    expect(() => new ProvedorPixSimulado(db, { env: { ERP_AMBIENTE: "producao" } })).toThrow(/nunca liga em produção/);
    expect(provedorPixDoAmbiente(db, { ERP_AMBIENTE: "producao", ERP_PIX_PROVEDOR: "simulador" }).provedor).toBeNull();
    // Com o simulador (homologação): o banco simulado recebe e o worker confirma pela consulta (o caminho de verdade).
    const pago = await simularPagamentoOnline(db, r.acompanhar, pix, null, undefined, null, peloWorker());
    expect(pago.situacao).toBe("pago");
    expect(await verPedidoOnline(db, "x".repeat(43))).toBeNull();
  });
});

describe("revisão: a equipe não mexe no pedido online (B1) e a conta tem de bater com o pago (B2)", () => {
  it("atendente, caixa e supervisor: lançar, tirar, mudar, enviar, reservar, soltar, cancelar, receber e estornar são recusados", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 2);
    await pagar(c);
    const x = await doCarrinho(c.chave);
    const rodada = (await sql<{ id: number; item: number }>`
      SELECT r.id, i.id AS item FROM pedido_rodada r JOIN pedido_item i ON i.rodada_id = r.id WHERE r.pedido_id = ${x.pedido} LIMIT 1`.execute(db)).rows[0]!;
    for (const cargo of ["atendente", "caixa", "supervisor"]) {
      const quem = await atorDoCargo(db, cargo);
      const tentativas: [string, () => Promise<unknown>][] = [
        ["lançar", () => lancarItemNoPedido(db, quem, { pedidoId: x.pedido, produtoId: b.prato, quantidade: 1 })],
        ["tirar", () => tirarItem(db, quem, { pedidoId: x.pedido, itemId: rodada.item })],
        ["mudar", () => mudarItem(db, quem, { pedidoId: x.pedido, itemId: rodada.item, quantidade: 3 })],
        ["enviar", () => enviarRodada(db, quem, { pedidoId: x.pedido, rodadaId: rodada.id })],
        ["reservar", () => reservarRodada(db, quem, { pedidoId: x.pedido, rodadaId: rodada.id })],
        ["soltar", () => soltarReserva(db, quem, { pedidoId: x.pedido, rodadaId: rodada.id })],
        ["como receber", () => escolherComoReceber(db, quem, { pedidoId: x.pedido, rodadaId: rodada.id, modo: "partes" })],
      ];
      for (const [nomeDaAcao, f] of tentativas) {
        const e = await f().then(
          () => null,
          (erro: unknown) => erro,
        );
        // Recusado: pela regra do pedido online ou, antes dela, pela permissão do cargo. Nunca aceito.
        expect(e, `${cargo} ${nomeDaAcao}`).toBeInstanceOf(ErroDeRegra);
        if ((e as ErroDeRegra).codigo !== "sem_permissao") expect((e as ErroDeRegra).message, `${cargo} ${nomeDaAcao}`).toBe(PEDIDO_DA_LOJA_ONLINE);
      }
    }
    const caixa = await atorDoCargo(db, "caixa");
    expect(await erroDe(receberPagamento(db, caixa, { pedidoId: x.pedido, forma: "dinheiro", valorCentavos: 5000, recebidoCentavos: 5000, chave: `rec-${randomUUID()}` }))).toBeInstanceOf(ErroDeRegra);
    expect(await erroDe(cancelarItemEnviado(db, await atorDoCargo(db, "supervisor"), { pedidoId: x.pedido, itemId: rodada.item, quantidade: 1, motivo: "Teste", chave: `can-${randomUUID()}` }))).toBeInstanceOf(ErroDeRegra);
    // Nada foi para a cozinha nem mudou: a reserva segue ativa, o pedido continua aguardando o pagamento.
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, pagos: 0 });
    expect(await saldos(b)).toEqual({ F: 10, R: 2, L: 8 });
    // Pago pelo banco, o estorno pelo caixa é recusado (a devolução é pelo provedor; parte 2).
    await (await bancoPaga(x.txid!)).tratar();
    const pagamento = (await sql<{ id: number }>`SELECT id FROM pedido_pagamento WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!.id;
    const e = await erroDe(estornarPagamento(db, caixa, { pagamentoId: pagamento, motivo: "Teste de estorno", autorizacao: { login: "supervisor", senha: "x" } }));
    expect(e.message).toBe("Pagamento online: a devolução é pelo provedor de pagamento, não pelo caixa.");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_pagamento_estorno WHERE pagamento_id = ${pagamento}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("a conta mudou entre o Pagar e a confirmação: nada vai para a cozinha e o pagamento fica a devolver", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 2);
    await pagar(c);
    const x = await doCarrinho(c.chave);
    // Só o próprio fluxo (o autor técnico) consegue: solta a reserva e lança mais um item antes de o banco confirmar.
    const tecnico = await atorDaLojaOnline(db, gerente.unidadeId!);
    const rodada = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!.id;
    await soltarReserva(db, tecnico, { pedidoId: x.pedido, rodadaId: rodada });
    // Desde a decisão 0060 (revisão), o banco nem deixa: os itens do pedido online não mudam depois do "Pagar".
    await expect(lancarItemNoPedido(db, tecnico, { pedidoId: x.pedido, produtoId: b.prato, quantidade: 1 })).rejects.toThrow(/Os itens do pedido online não mudam/);
    // A defesa do código continua (se um dia o banco deixar passar): com a trava desligada só neste passo, a conta que
    // mudou não vai para a cozinha.
    await sql`ALTER TABLE pedido_item DISABLE TRIGGER pedido_item_do_pedido_online`.execute(db);
    try {
      const { itemId } = await lancarItemNoPedido(db, tecnico, { pedidoId: x.pedido, produtoId: b.prato, quantidade: 1 });
      // Com o preço já gravado, como o "Pagar" grava (o envio não mexe em item com preço).
      await sql`UPDATE pedido_item n SET unitario_centavos = v.unitario_centavos, total_centavos = v.unitario_centavos, preco = v.preco
        FROM pedido_item v WHERE n.id = ${itemId} AND v.rodada_id = n.rodada_id AND v.id <> n.id AND v.unitario_centavos IS NOT NULL`.execute(db);
    } finally {
      await sql`ALTER TABLE pedido_item ENABLE TRIGGER pedido_item_do_pedido_online`.execute(db);
    }
    expect((await (await bancoPaga(x.txid!)).tratar()).resultados).toEqual(["conta_mudou"]);
    expect(await doCarrinho(c.chave)).toMatchObject({ estado: "estorno_pendente", motivo: "conta_mudou" });
    expect(await efeitos(x.pedido)).toEqual({ baixas: 0, tickets: 0, pagos: 0, quitadas: 0, eventos: 0, cancelado: 1 });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });
});

describe("revisão: ninguém segura o estoque sem pagar (B4)", () => {
  const REGRAS_COM = (mudar: Record<string, unknown>) => salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, ...mudar });
  afterAll(() => REGRAS_COM({ abertosPorCliente: 2, unidadesPorPedido: 30, porcentoDoLivre: 50, limitePorFaixa: null }));

  it("pedidos esperando o pagamento: 2 por telefone, por IP e por conta; o terceiro é recusado sem gravar", async () => {
    const b = await base("50");
    const tel = { nome: "Cliente Teto", telefone: telefoneDeTeste() };
    await pagar(corpo(b.prato, 1, { cliente: tel }));
    await pagar(corpo(b.prato, 1, { cliente: tel }));
    const c3 = corpo(b.prato, 1, { cliente: tel });
    expect((await erroDe(pagar(c3))).message).toMatch(/já tem pedido esperando o pagamento/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${c3.chave})`.execute(db)).rows[0]!.n).toBe(0);
    // Por IP (telefones diferentes).
    const ip = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
    for (let i = 0; i < 2; i++) await pagarPedidoOnline(db, corpo(b.prato, 1), { contaId: null, ip }, pix);
    expect((await erroDe(pagarPedidoOnline(db, corpo(b.prato, 1), { contaId: null, ip }, pix))).message).toMatch(/já tem pedido esperando/);
    // Por conta.
    const conta = (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO cliente_dados (conta_id, nome, email, telefone) VALUES (${conta}, 'Conta Teto', ${`teto.${randomUUID()}@exemplo.com`}, ${telefoneDeTeste()})`.execute(db);
    const daConta = (x: Record<string, unknown>) => { const { cliente: _c, ...sem } = x; void _c; return sem; };
    const segredoDaConta = await sessaoDeTeste(db, conta);
    for (let i = 0; i < 2; i++) await pagarPedidoOnline(db, daConta(corpo(b.prato, 1)), { contaId: conta, segredoDaConta }, pix);
    expect((await erroDe(pagarPedidoOnline(db, daConta(corpo(b.prato, 1)), { contaId: conta, segredoDaConta }, pix))).message).toMatch(/já tem pedido esperando/);
    // Pagou um: libera a vaga.
    const um = (await sql<{ txid: string }>`SELECT lp.txid FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.conta_id = ${conta} ORDER BY lp.id LIMIT 1`.execute(db)).rows[0]!.txid;
    await (await bancoPaga(um)).tratar();
    expect((await pagarPedidoOnline(db, daConta(corpo(b.prato, 1)), { contaId: conta, segredoDaConta }, pix)).pedido.situacao).toBe("aguardando_pagamento");
  });

  it("unidades por pedido e a parte do estoque livre que um pedido pode reservar", async () => {
    const b = await base("10");
    // 50% do livre (10): 6 não, 5 sim.
    expect((await erroDe(pagar(corpo(b.prato, 6)))).message).toBe(SEM_ESTOQUE_PARA_O_CARRINHO);
    expect((await pagar(corpo(b.prato, 5))).pedido.situacao).toBe("aguardando_pagamento");
    expect(await saldos(b)).toEqual({ F: 10, R: 5, L: 5 });
    await REGRAS_COM({ unidadesPorPedido: 3 });
    expect((await erroDe(pagar(corpo(b.prato, 4)))).message).toMatch(/No máximo 3 unidades por pedido online/);
    await REGRAS_COM({ unidadesPorPedido: 30 });
  });

  it("o limite por faixa conta os pagos e os que esperam o pagamento: com 1 vaga, dois Pagar ao mesmo tempo, só 1 passa", async () => {
    // Num banco só deste teste. A faixa conta TODOS os pedidos do delivery da loja na faixa de agora; no banco de teste
    // compartilhado, os outros arquivos (em ordem sorteada) deixavam ali mais de 499 e o "limite = ocupados + 1" passava do
    // máximo de 500 (falhou assim no CI em 25/12/2026). Aqui a faixa começa vazia e o limite é 1, sempre.
    await comBancoSoDoTeste(db, "faixa", async (bd, url) => {
      const outro = criarBanco(url, 5);
      try {
        const ger = await atorDoCargo(bd, "gerente_geral");
        const provedor = new ProvedorPixSimulado(bd);
        const categoria = (await salvarCategoria(bd, ger, { nome: `Faixa ${sufixo}` })).id;
        const tipo = (await salvarTipoDeProducao(bd, ger, { nome: `Chapa faixa ${sufixo}`, area: "cozinha" })).id;
        const carne = (await salvarIngrediente(bd, ger, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
        await registrarEntrada(bd, ger, { itens: [{ ingredienteId: carne, quantidade: "50", local: "em_uso", valorCentavos: 1000 }] });
        const prato = (await salvarProduto(bd, ger, { nome: nome("Burger"), categoriaId: categoria, precoCentavos: 2500, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
        await salvarFicha(bd, ger, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
        const loja = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(bd)).rows[0]!.id;
        await salvarConfigDaLojaOnline(bd, ger, { ...REGRAS, pagamentoOnline: true, limitePorFaixa: 1 });
        const pagarAqui = (c: Record<string, unknown>, banco: Banco = bd) => pagarPedidoOnline(banco, c, { contaId: null }, provedor);
        const naFaixa = async () => (await pedidosNaFaixa(bd, loja, 30)).pedidos;
        // Perto da virada da faixa (a contagem recomeça), espera a faixa nova: daqui até o fim leva poucos segundos.
        await longeDaViradaDaFaixa(bd, loja, 30);
        // Um pedido do delivery de OUTRA unidade na mesma faixa não conta para a loja online.
        const outraUnidade = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${`Outra faixa ${sufixo}`} FROM unidade WHERE id = ${loja} RETURNING id`.execute(bd)).rows[0]!.id;
        await sql`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${outraUnidade}, 'retirada', 'delivery', 'Outra', ${ger.usuarioId})`.execute(bd);
        // A ocupação vem da PRÓPRIA regra (a mesma consulta do "Pagar"), nunca de uma cópia dela no teste.
        expect(await naFaixa()).toBe(0);
        // Duas conexões, cinco "Pagar" ao mesmo tempo disputando a única vaga sob a trava da faixa: só um passa.
        const cs = Array.from({ length: 5 }, () => corpo(prato, 1));
        const r = await Promise.allSettled(cs.map((c, i) => pagarAqui(c, i % 2 ? outro : bd)));
        expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
        for (const x of r.filter((y): y is PromiseRejectedResult => y.status === "rejected")) expect((x.reason as ErroDeRegra).message).toMatch(/A cozinha está cheia agora/);
        expect(await naFaixa()).toBe(1);
        // Quem só espera o pagamento ocupa a vaga; vencido, ela volta.
        const aceito = cs[r.findIndex((x) => x.status === "fulfilled")]!;
        expect((await erroDe(pagarAqui(corpo(prato, 1)))).message).toMatch(/A cozinha está cheia agora/);
        const pagamento = (await sql<{ id: number }>`SELECT lp.id FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.chave = loja_chave_resumo(${aceito.chave})`.execute(bd)).rows[0]!.id;
        expect(await encerrarSemPagamento(bd, pagamento, "expirado")).toBe(true);
        expect(await naFaixa()).toBe(0);
        const segundo = corpo(prato, 1);
        expect((await pagarAqui(segundo)).pedido.situacao).toBe("aguardando_pagamento");
        // O pago também ocupa: pago pelo banco (aviso assinado), a faixa continua cheia.
        const txid = (await sql<{ txid: string }>`SELECT lp.txid FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.chave = loja_chave_resumo(${segundo.chave})`.execute(bd)).rows[0]!.txid;
        const { aviso } = await provedor.pagar(txid);
        expect((await tratarAvisoPix(bd, provedor, aviso)).resultados).toEqual(["pago"]);
        expect(await naFaixa()).toBe(1);
        expect((await erroDe(pagarAqui(corpo(prato, 1)))).message).toMatch(/A cozinha está cheia agora/);
        expect(await conferirEstoque(bd)).toEqual([]);
      } finally {
        await outro.destroy();
      }
    });
    // O banco novo (uns 2 s) e, perto da virada da faixa, a espera da faixa nova (até 16 s).
  }, 60_000);
});

describe("revisão: concorrência e o gatilho da cobrança", () => {
  it("a confirmação ao mesmo tempo que a expiração: ou pago (uma baixa) ou a devolver, nunca os dois", async () => {
    for (let i = 0; i < 3; i++) {
      const b = await base("10");
      const c = corpo(b.prato, 2);
      await pagar(c);
      const x = await doCarrinho(c.chave);
      const { aviso } = await pix.pagar(x.txid!);
      await Promise.all([tratarAvisoPix(db, pix, aviso), encerrarSemPagamento(outroDb, x.pagamento, "expirado")]);
      const fim = await doCarrinho(c.chave);
      const e = await efeitos(x.pedido);
      if (fim.estado === "pago") expect(e).toMatchObject({ baixas: 1, tickets: 1, pagos: 1, cancelado: 0 });
      else {
        expect(fim.estado).toBe("estorno_pendente");
        expect(e).toMatchObject({ baixas: 0, tickets: 0, pagos: 0, cancelado: 1 });
      }
      expect((await saldos(b)).R).toBe(0);
    }
  });

  it("o aviso e a conferência do worker ao mesmo tempo: um pago, uma baixa", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 1);
    await pagar(c);
    const x = await doCarrinho(c.chave);
    const { aviso } = await pix.pagar(x.txid!);
    await Promise.all([tratarAvisoPix(db, pix, aviso), conferirPagamentosOnline(outroDb, pix, { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1 } })]);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: 1, quitadas: 1, eventos: 1 });
  });

  it("o estado da cobrança só anda para a frente; valor, pedido e provedor não mudam", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 1);
    await pagar(c);
    const x = await doCarrinho(c.chave);
    await expect(sql`UPDATE loja_pagamento SET valor_centavos = 1 WHERE id = ${x.pagamento}`.execute(db)).rejects.toThrow(/não muda/);
    await expect(sql`UPDATE loja_pagamento SET provedor = 'outro' WHERE id = ${x.pagamento}`.execute(db)).rejects.toThrow(/não muda/);
    await expect(sql`UPDATE loja_pagamento SET txid = 'OUTRO123' WHERE id = ${x.pagamento}`.execute(db)).rejects.toThrow(/não mudam/);
    await (await bancoPaga(x.txid!)).tratar();
    await expect(sql`UPDATE loja_pagamento SET estado = 'aguardando', encerrado_em = NULL, motivo = NULL WHERE id = ${x.pagamento}`.execute(db)).rejects.toThrow(/não volta/);
    await expect(sql`DELETE FROM loja_pagamento WHERE id = ${x.pagamento}`.execute(db)).rejects.toThrow();
  });

  it("o link: cada Pagar repetido sorteia um segredo novo (a chave do carrinho não revela o link); todos mostram o mesmo pedido", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 1);
    const a = await pagar(c);
    const d = await pagar(c);
    expect(a.acompanhar).not.toBe(d.acompanhar);
    expect((await verPedidoOnline(db, a.acompanhar))?.totalCentavos).toBe(2500);
    expect((await verPedidoOnline(db, d.acompanhar))?.totalCentavos).toBe(2500);
    // Nada no banco liga a chave do carrinho ao link em texto.
    const banco = JSON.stringify((await sql`SELECT * FROM loja_pedido_link l JOIN loja_pedido o ON o.id = l.loja_pedido_id WHERE o.chave = loja_chave_resumo(${c.chave})`.execute(db)).rows);
    expect(banco).not.toContain(a.acompanhar);
  });

  it("na homologação, simular pede o código de teste do cofre", async () => {
    const b = await base("10");
    const r = await pagar(corpo(b.prato, 1));
    const homolog = { ERP_AMBIENTE: "homologacao", ERP_PIX_SIMULADOR_CODIGO: "codigo-de-teste-123" };
    expect((await erroDe(simularPagamentoOnline(db, r.acompanhar, pix, null, homolog))).codigo).toBe("sem_permissao");
    expect((await erroDe(simularPagamentoOnline(db, r.acompanhar, pix, "errado", homolog))).codigo).toBe("sem_permissao");
    expect((await erroDe(simularPagamentoOnline(db, r.acompanhar, pix, "qualquer", { ERP_AMBIENTE: "homologacao" }))).codigo).toBe("sem_permissao");
    expect((await verPedidoOnline(db, r.acompanhar, { simulacao: true, env: homolog }))?.simulacaoPedeCodigo).toBe(true);
    expect((await simularPagamentoOnline(db, r.acompanhar, pix, "codigo-de-teste-123", homolog, null, peloWorker())).situacao).toBe("pago");
  });
});

describe("revisão das filas (PR 461): a conferência do worker não deixa ninguém para trás", () => {
  /** Um Pix só de cada teste (outro nome): a fila do "aguardando" dele só tem os pagamentos daquele teste. A consulta é trocada. */
  let filas = 0;
  function pixDaFila(consultar: (txid: string) => Promise<SituacaoNoProvedor | null>): ProvedorPix {
    return {
      nome: `fila_${sufixo}_${++filas}`,
      simulacao: true,
      criarCobranca: (e) => pix.criarCobranca(e),
      consultarCobranca: consultar,
      conferirAviso: (a) => pix.conferirAviso(a),
      devolver: (e) => pix.devolver(e),
      consultarDevolucao: (c) => pix.consultarDevolucao(c),
    };
  }
  const UMA_POR_VOLTA = { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: 1 } };

  it("o provedor não responde sobre um pagamento: ele vai para o fim da fila e o seguinte é conferido; vencido, encerra", async () => {
    const b = await base("10");
    let mudo = "";
    const consultados: string[] = [];
    const prov = pixDaFila(async (txid) => {
      consultados.push(txid);
      if (txid === mudo) throw new Error("o provedor não respondeu (teste)");
      return { situacao: "ativa" };
    });
    const ca = corpo(b.prato, 1);
    await pagar(ca, prov);
    mudo = (await doCarrinho(ca.chave)).txid!;
    const cb = corpo(b.prato, 1);
    await pagar(cb, prov);
    const txidB = (await doCarrinho(cb.chave)).txid!;
    // Uma por volta. Antes, o que ficou sem resposta não marcava a hora e era o primeiro de toda volta: o B nunca era conferido.
    for (let i = 0; i < 3; i++) await conferirPagamentosOnline(db, prov, UMA_POR_VOLTA);
    expect(consultados).toContain(txidB);
    expect(consultados.filter((t) => t === mudo).length).toBeLessThan(3);
    // Vencidos (o mudo também, mesmo sem resposta): encerrados, a reserva solta.
    const fim = await conferirPagamentosOnline(db, prov, { conferencia: { ...NO_FUTURO.conferencia } });
    expect(fim.expirados).toBe(2);
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  it("o erro de um pagamento (o provedor devolveu dados inválidos) não derruba a volta: os outros são conferidos", async () => {
    const b = await base("10");
    let ruim = "";
    const consultados: string[] = [];
    const prov = pixDaFila(async (txid) => {
      consultados.push(txid);
      // Valor 0: tratarPagamentoPix recusa ("dados inválidos") e lança erro.
      if (txid === ruim) return { situacao: "paga", pagamento: { idPagamento: `RUIM${sufixo}`, txid, valorCentavos: 0, pagoEm: new Date() } };
      return { situacao: "ativa" };
    });
    const ca = corpo(b.prato, 1);
    await pagar(ca, prov);
    ruim = (await doCarrinho(ca.chave)).txid!;
    const cb = corpo(b.prato, 1);
    await pagar(cb, prov);
    const txidB = (await doCarrinho(cb.chave)).txid!;
    const r = await conferirPagamentosOnline(db, prov, { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: 10 } });
    expect(r.falhas).toBe(1);
    expect(consultados).toEqual([ruim, txidB]);
    // Nada foi dado como pago; os dois seguem aguardando até vencer.
    expect(await doCarrinho(ca.chave)).toMatchObject({ estado: "aguardando" });
    expect((await efeitos((await doCarrinho(ca.chave)).pedido)).pagos).toBe(0);
    const fim = await conferirPagamentosOnline(db, prov, { conferencia: { ...NO_FUTURO.conferencia } });
    expect(fim.expirados).toBe(1);
    expect(fim.falhas).toBe(1);
    expect(await doCarrinho(cb.chave)).toMatchObject({ estado: "expirado" });
    // O ruim, vencido: como o provedor diz "paga" (com dados inválidos), nunca é encerrado às cegas; continua a erro no registro.
    expect(await doCarrinho(ca.chave)).toMatchObject({ estado: "aguardando" });
    await encerrarSemPagamento(db, (await doCarrinho(ca.chave)).pagamento, "expirado");
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  /** Espera a linha do pagamento existir e devolve o estado dela. */
  const criando = async (chave: string) => {
    for (let i = 0; i < 200; i++) {
      const x = (await sql<{ estado: string }>`SELECT lp.estado FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)).rows[0];
      if (x) return x.estado;
      await new Promise((r) => setTimeout(r, 20));
    }
    return null;
  };
  /** Um cartão preso em "gerando": a operadora não responde até o teste soltar (com erro). */
  async function cartaoPresoEmGerando(prato: number) {
    const simulado = new ProvedorCartaoSimulado(db);
    let soltar = (_e: Error) => undefined as void;
    const travado: ProvedorCartao = {
      nome: simulado.nome,
      simulacao: true,
      tokenValido: (t) => simulado.tokenValido(t),
      cobrarCartao: () => new Promise((_, nao) => (soltar = nao)),
      consultarCobranca: (t) => simulado.consultarCobranca(t),
      conferirAviso: (a) => simulado.conferirAviso(a),
      devolver: (e) => simulado.devolver(e),
      consultarDevolucao: (c) => simulado.consultarDevolucao(c),
    };
    const cc = { ...corpo(prato, 1, { forma: "cartao" }), cartaoToken: `SIMTOKA${randomBytes(12).toString("hex")}` };
    const pagando = pagarPedidoOnline(db, cc, { contaId: null, esperaDoProvedorMs: 30_000, conferencia: conferenciaDoWorker(conferente, { pix, cartao: travado }) }, pix, travado).catch((e: unknown) => e);
    expect(await criando(cc.chave)).toBe("criando");
    return { cc, soltar: (e: Error) => soltar(e), pagando };
  }

  it("revisão do PR 461 (BAIXO 1): cartão preso em 'gerando' sem o provedor dele ligado nunca vira 'falhou' sem a operadora dizer", async () => {
    const b = await base("10");
    const c = await cartaoPresoEmGerando(b.prato);
    try {
      // A volta inteira, sem o cartão ligado neste worker: o cartão fica como está (o filtro da busca e a checagem do código).
      await conferirPagamentosOnline(db, pix, { gerandoNoMaximoSegundos: -1, conferencia: { porVolta: TODA_A_FILA } });
      expect((await doCarrinho(c.cc.chave)).estado).toBe("criando");
    } finally {
      c.soltar(new Error("o processo morreu (teste)"));
      await c.pagando;
    }
    expect((await doCarrinho(c.cc.chave)).estado).toBe("incerto");
  });

  it("cartão preso em 'gerando' sem o provedor dele ligado não segura o Pix preso em 'gerando'", async () => {
    const b = await base("10");
    const c = await cartaoPresoEmGerando(b.prato);
    const cc = c.cc;
    let soltarPix = (_e: Error) => undefined as void;
    const pixTravado: ProvedorPix = { ...pixDaFila(async () => null), nome: pix.nome, criarCobranca: () => new Promise((_, nao) => (soltarPix = nao)) };
    const cp = corpo(b.prato, 1);
    const doPix = pagarPedidoOnline(db, cp, { contaId: null, esperaDoProvedorMs: 30_000 }, pixTravado).catch((e: unknown) => e);
    expect(await criando(cp.chave)).toBe("criando");
    try {
      // Sem o cartão ligado neste worker e uma por volta: antes, o cartão (o mais antigo) voltava primeiro em toda volta.
      for (let i = 0; i < 3; i++) await conferirPagamentosOnline(db, pix, { gerandoNoMaximoSegundos: -1, conferencia: { porVolta: 1 } });
      expect((await doCarrinho(cp.chave)).estado).toBe("falhou");
      expect((await doCarrinho(cc.chave)).estado).toBe("criando");
    } finally {
      soltarPix(new Error("fora do ar (teste)"));
      c.soltar(new Error("o processo morreu (teste)"));
      await Promise.all([c.pagando, doPix]);
    }
    // O cartão: sem resposta da operadora, fica incerto (nunca "nada cobrado" sem ela), e o Pix não foi cobrado.
    expect((await doCarrinho(cc.chave)).estado).toBe("incerto");
    expect(await efeitos((await doCarrinho(cp.chave)).pedido)).toMatchObject({ baixas: 0, pagos: 0, cancelado: 1 });
  });

  // ---- Pendências 3 e 4 do PR 461 (G2): a conferência conta os erros e desiste com alerta; os presos pela última conferência.

  /** O "paga" com dados inválidos (valor 0): tratarPagamentoPix recusa e lança erro. */
  const pagaInvalida = (txid: string): SituacaoNoProvedor => ({ situacao: "paga", pagamento: { idPagamento: `RUIM${randomBytes(6).toString("hex")}`, txid, valorCentavos: 0, pagoEm: new Date() } });
  /** Toda a fila, a cada volta; e cada volta conta (sem a janela de 20 s entre duas contagens, que tem o teste dela). */
  const TODA = { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: TODA_A_FILA, contagemMinimaSegundos: -1 } };
  const erros = async (pagamentoId: number) =>
    (await sql<{ seguidos: number; total: number; desistiu: boolean }>`SELECT seguidos, total, desistiu_em IS NOT NULL AS desistiu FROM loja_pagamento_erro WHERE loja_pagamento_id = ${pagamentoId}`.execute(db)).rows[0] ?? null;
  const alertas = async (pagamentoId: number, tipo = "loja_online.pagamento_sem_conferir") =>
    (await sql<{ texto: string; dados: Record<string, unknown> }>`SELECT texto, dados FROM aviso WHERE tipo = ${tipo} AND (dados ->> 'lojaPagamentoId')::int = ${pagamentoId}`.execute(db)).rows;
  /** A volta sem os erros no registro do worker (o teste confere o que importa: a contagem, o estado e o alerta). */
  async function calado<T>(fazer: () => Promise<T>): Promise<T> {
    const e = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      return await fazer();
    } finally {
      e.mockRestore();
    }
  }

  it("G2: 'paga' com dados inválidos conta a tentativa; no limite, desiste uma vez, sem cozinha nem baixa, e avisa a gerência", async () => {
    const b = await base("10");
    let ruim = "";
    const consultados: string[] = [];
    const prov = pixDaFila(async (txid) => {
      consultados.push(txid);
      return txid === ruim ? pagaInvalida(txid) : { situacao: "ativa" };
    });
    const ca = corpo(b.prato, 1);
    await pagar(ca, prov);
    const x = await doCarrinho(ca.chave);
    ruim = x.txid!;
    expect(await saldos(b)).toEqual({ F: 10, R: 1, L: 9 });
    const LIMITE = { ...TODA, errosAteDesistir: 3 };
    // Abaixo do limite: conta, continua aguardando (pode estar pago), sem alerta.
    for (let i = 1; i <= 2; i++) {
      const r = await calado(() => conferirPagamentosOnline(db, prov, LIMITE));
      expect(r).toMatchObject({ falhas: 1, desistidos: 0 });
      expect(await erros(x.pagamento)).toEqual({ seguidos: i, total: i, desistiu: false });
      expect(await doCarrinho(ca.chave)).toMatchObject({ estado: "aguardando" });
    }
    expect(await alertas(x.pagamento)).toEqual([]);
    // No limite: desiste. Encerrado sem pagamento confirmado ("Não conseguimos confirmar o pagamento"), a reserva solta, o
    // pedido cancelado, nada na cozinha, nenhum Pago; um alerta para a gerência.
    expect(await calado(() => conferirPagamentosOnline(db, prov, LIMITE))).toMatchObject({ falhas: 1, desistidos: 1 });
    expect(await erros(x.pagamento)).toEqual({ seguidos: 3, total: 3, desistiu: true });
    expect(await doCarrinho(ca.chave)).toMatchObject({ estado: "falhou", motivo: "sem_confirmacao" });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, pagos: 0, quitadas: 0, eventos: 0, cancelado: 1 });
    const [alerta, ...outros] = await alertas(x.pagamento);
    expect(outros).toEqual([]);
    expect(alerta!.texto).toMatch(/^Pagamento não conferido: confira no banco\. O banco disse 3 vezes seguidas que o Pix de R\$ 25,00 do pedido online \d+ foi pago, mas com dados que o sistema não aceita/);
    expect(alerta!.dados).toMatchObject({ lojaPagamentoId: x.pagamento, pedidoId: x.pedido, valorCentavos: 2500, seguidos: 3 });
    // Depois: não volta às abertas; nas encerradas (a janela de 30 min) continua perguntado, sem contar nem avisar de novo, e o
    // "Pix não conferido" do fim da janela não sai (a gerência já foi avisada).
    const antes = consultados.length;
    await calado(() => conferirPagamentosOnline(db, prov, { ...LIMITE, conferencia: { ...LIMITE.conferencia, encerradasIntervaloSegundos: -1 } }));
    expect(consultados.slice(antes)).toEqual([ruim]);
    // A janela acabou (ela conta da validade do Pix: aqui, "um dia no futuro"): sai da busca, sem o "Pix não conferido".
    await calado(() => conferirPagamentosOnline(db, prov, { ...LIMITE, conferencia: { ...LIMITE.conferencia, encerradasIntervaloSegundos: -1, encerradasMinutos: -24 * 60 } }));
    expect(consultados.slice(antes)).toEqual([ruim]);
    expect(await erros(x.pagamento)).toEqual({ seguidos: 3, total: 3, desistiu: true });
    expect(await alertas(x.pagamento)).toHaveLength(1);
    expect(await alertas(x.pagamento, "loja_online.pix_sem_confirmacao")).toEqual([]);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, pagos: 0, cancelado: 1 });
  });

  it("G2: a 'paga' válida depois de tentativas inválidas ainda confirma (uma baixa, um ticket, nenhum alerta)", async () => {
    const b = await base("10");
    let ruins = 2;
    const prov = pixDaFila(async (txid) => (ruins-- > 0 ? pagaInvalida(txid) : pix.consultarCobranca(txid)));
    const ca = corpo(b.prato, 1);
    await pagar(ca, prov);
    const x = await doCarrinho(ca.chave);
    const LIMITE = { ...TODA, errosAteDesistir: 3 };
    for (let i = 0; i < 2; i++) await calado(() => conferirPagamentosOnline(db, prov, LIMITE));
    expect(await erros(x.pagamento)).toEqual({ seguidos: 2, total: 2, desistiu: false });
    // O banco simulado recebe o pagamento (o aviso se perdeu): a consulta seguinte acha "paga" com dados certos.
    await pix.pagar(x.txid!);
    expect(await conferirPagamentosOnline(db, prov, LIMITE)).toMatchObject({ pagos: 1, falhas: 0, desistidos: 0 });
    expect(await doCarrinho(ca.chave)).toMatchObject({ estado: "pago" });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: 1, cancelado: 0 });
    expect(await saldos(b)).toEqual({ F: 9, R: 0, L: 9 });
    expect(await alertas(x.pagamento)).toEqual([]);
    // A resposta válida zerou os seguidos (o total fica, como histórico); sem desistência; a volta seguinte não mexe mais nele.
    expect(await erros(x.pagamento)).toEqual({ seguidos: 0, total: 2, desistiu: false });
    await conferirPagamentosOnline(db, prov, LIMITE);
    expect(await erros(x.pagamento)).toEqual({ seguidos: 0, total: 2, desistiu: false });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: 1 });
  });

  it("G2: duas conferências ao mesmo tempo no limite: as duas contam, só uma desiste, um alerta, uma reserva solta", async () => {
    const b = await base("10");
    let ruim = "";
    const prov = pixDaFila(async (txid) => (txid === ruim ? pagaInvalida(txid) : { situacao: "ativa" }));
    const ca = corpo(b.prato, 1);
    await pagar(ca, prov);
    const x = await doCarrinho(ca.chave);
    ruim = x.txid!;
    const LIMITE = { ...TODA, errosAteDesistir: 2 };
    await calado(() => conferirPagamentosOnline(db, prov, LIMITE));
    // A corrida certa: a linha do pagamento fica presa por outra transação (a trava da confirmação, que deixa contar) até as
    // DUAS conferências terem contado; só então as duas tentam desistir, uma depois da outra.
    const espia = bancoDeTeste();
    let voltas: Promise<Awaited<ReturnType<typeof conferirPagamentosOnline>>[]> | null = null;
    try {
      await calado(() =>
        outroDb.transaction().execute(async (trx) => {
          await sql`SELECT id FROM loja_pagamento WHERE id = ${x.pagamento} FOR NO KEY UPDATE`.execute(trx);
          voltas = Promise.all([conferirPagamentosOnline(db, prov, LIMITE), conferirPagamentosOnline(conferente, prov, LIMITE)]);
          for (let i = 0; i < 500 && (await sql<{ n: number }>`SELECT total AS n FROM loja_pagamento_erro WHERE loja_pagamento_id = ${x.pagamento}`.execute(espia)).rows[0]!.n < 3; i++)
            await new Promise((ok) => setTimeout(ok, 20));
        }),
      );
      const [r1, r2] = await calado(() => voltas!);
      expect(r1!.desistidos + r2!.desistidos).toBe(1);
    } finally {
      await espia.destroy();
    }
    expect(await erros(x.pagamento)).toEqual({ seguidos: 3, total: 3, desistiu: true });
    expect(await alertas(x.pagamento)).toHaveLength(1);
    expect(await doCarrinho(ca.chave)).toMatchObject({ estado: "falhou", motivo: "sem_confirmacao" });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, pagos: 0, cancelado: 1 });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_reserva_fim f JOIN estoque_reserva r ON r.id = f.reserva_id JOIN pedido_rodada d ON d.id = r.rodada_id WHERE d.pedido_id = ${x.pedido}`.execute(db)).rows[0]!.n).toBe(1);
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  /** Um cartão online "aguardando" (a operadora recebeu): a consulta responde pelo modo do teste (ativa, inválida ou a real). */
  async function cartaoAguardando(prato: number) {
    const simulado = new ProvedorCartaoSimulado(db);
    const modo = { agora: "ativa" as "ativa" | "ruim" | "real" };
    const cartao: ProvedorCartao = {
      nome: `cfila_${sufixo}_${++filas}`,
      simulacao: true,
      tokenValido: (t) => simulado.tokenValido(t),
      cobrarCartao: (e) => simulado.cobrarCartao(e),
      consultarCobranca: async (t) => (modo.agora === "ativa" ? { situacao: "ativa" } : modo.agora === "ruim" ? pagaInvalida(t) : simulado.consultarCobranca(t)),
      conferirAviso: (a) => simulado.conferirAviso(a),
      devolver: (e) => simulado.devolver(e),
      consultarDevolucao: (c) => simulado.consultarDevolucao(c),
    };
    const cc = { ...corpo(prato, 1, { forma: "cartao" }), cartaoToken: `SIMTOKA${randomBytes(12).toString("hex")}` };
    await pagarPedidoOnline(db, cc, { contaId: null, esperaDoProvedorMs: 2_000, conferencia: conferenciaDoWorker(conferente, { pix, cartao }) }, pix, cartao);
    const x = await doCarrinho(cc.chave);
    expect(x.estado).toBe("aguardando");
    return { cartao, modo, x, cc };
  }

  it("G2 (L1): o cartão no limite de erros vai para incerto (sem alerta), segue consultado e, cobrado com dados certos, vai para a devolução sozinho", async () => {
    const b = await base("10");
    const { cartao, modo, x, cc } = await cartaoAguardando(b.prato);
    modo.agora = "ruim";
    const LIMITE = { ...TODA, cartao, errosAteDesistir: 2 };
    expect(await calado(() => conferirPagamentosOnline(db, null, LIMITE))).toMatchObject({ desistidos: 0, incertos: 0 });
    expect(await doCarrinho(cc.chave)).toMatchObject({ estado: "aguardando" });
    expect(await calado(() => conferirPagamentosOnline(db, null, LIMITE))).toMatchObject({ desistidos: 0, incertos: 1 });
    // Incerto: o pedido não é feito (a reserva solta), o cliente lê "não conseguimos confirmar"; nenhum alerta ainda.
    expect(await doCarrinho(cc.chave)).toMatchObject({ estado: "incerto", motivo: "sem_confirmacao" });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, pagos: 0, cancelado: 1 });
    expect(await alertas(x.pagamento)).toEqual([]);
    // Continua consultado: mais respostas inválidas não mudam nada (o prazo da dúvida cuida dele)...
    await calado(() => conferirPagamentosOnline(db, null, LIMITE));
    expect(await doCarrinho(cc.chave)).toMatchObject({ estado: "incerto" });
    // ...e a operadora volta a responder "paga" com dados certos: vai para a devolução sozinho, com o texto do cartão.
    modo.agora = "real";
    expect(await conferirPagamentosOnline(db, null, LIMITE)).toMatchObject({ pagos: 1 });
    expect(await doCarrinho(cc.chave)).toMatchObject({ estado: "estorno_pendente" });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, pagos: 0, cancelado: 1 });
    const devolver = await alertas(x.pagamento, "loja_online.a_devolver");
    expect(devolver).toHaveLength(1);
    expect(devolver[0]!.texto).toMatch(/^Cartão de R\$ 25,00 recebido no pedido online \d+, mas a operadora só confirmou depois/);
    expect(await alertas(x.pagamento)).toEqual([]);
  });

  it("G2 (L1): o cartão incerto com respostas inválidas até o fim do prazo da dúvida: o caminho de sempre (falhou e o alerta do cartão)", async () => {
    const b = await base("10");
    const { cartao, modo, x, cc } = await cartaoAguardando(b.prato);
    modo.agora = "ruim";
    const LIMITE = { ...TODA, cartao, errosAteDesistir: 1 };
    await calado(() => conferirPagamentosOnline(db, null, LIMITE));
    expect(await doCarrinho(cc.chave)).toMatchObject({ estado: "incerto" });
    // Dentro do prazo: continua incerto.
    await calado(() => conferirPagamentosOnline(db, null, LIMITE));
    expect(await doCarrinho(cc.chave)).toMatchObject({ estado: "incerto" });
    // Acabou o prazo (aqui, "no futuro"): falhou, com o alerta "Cartão online sem confirmação", uma vez.
    await calado(() => conferirPagamentosOnline(db, null, { ...LIMITE, prazoDaDuvidaMinutos: -1 }));
    expect(await doCarrinho(cc.chave)).toMatchObject({ estado: "falhou", motivo: "sem_confirmacao" });
    expect(await alertas(x.pagamento, "loja_online.cartao_sem_confirmacao")).toHaveLength(1);
    await calado(() => conferirPagamentosOnline(db, null, { ...LIMITE, prazoDaDuvidaMinutos: -1 }));
    expect(await alertas(x.pagamento, "loja_online.cartao_sem_confirmacao")).toHaveLength(1);
    expect(await alertas(x.pagamento)).toEqual([]);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, pagos: 0, cancelado: 1 });
  });

  it("G2 (L2): o Pix desistido que o banco confirma depois vai para a devolução com o texto e o motivo do Pix (não do cartão)", async () => {
    const b = await base("10");
    let ruim = true;
    const prov = pixDaFila(async (txid) => (ruim ? pagaInvalida(txid) : pix.consultarCobranca(txid)));
    const ca = corpo(b.prato, 1);
    await pagar(ca, prov);
    const x = await doCarrinho(ca.chave);
    await calado(() => conferirPagamentosOnline(db, prov, { ...TODA, errosAteDesistir: 1 }));
    expect(await doCarrinho(ca.chave)).toMatchObject({ estado: "falhou", motivo: "sem_confirmacao" });
    // O banco recebe o pagamento e passa a responder com dados certos: a janela das encerradas acha e devolve.
    await pix.pagar(x.txid!);
    ruim = false;
    expect(await conferirPagamentosOnline(db, prov, { conferencia: { ...TODA.conferencia, encerradasIntervaloSegundos: -1 } })).toMatchObject({ pagos: 1 });
    expect(await doCarrinho(ca.chave)).toMatchObject({ estado: "estorno_pendente", motivo: "cobrado_apos_conferencia" });
    const devolver = await alertas(x.pagamento, "loja_online.a_devolver");
    expect(devolver).toHaveLength(1);
    expect(devolver[0]!.texto).toMatch(/^Pix de R\$ 25,00 do pedido online \d+ pago, mas a confirmação do banco só chegou depois que o sistema desistiu de conferir/);
    expect(devolver[0]!.texto).not.toMatch(/Cartão|cartão|operadora/);
    expect(nomeDoMotivoDaDevolucao("cobrado_apos_conferencia", "pix")).toBe("Pix confirmado depois de o sistema desistir de conferir");
    expect(nomeDoMotivoDaDevolucao("cobrado_apos_conferencia", "cartao")).toBe("Cartão cobrado depois do prazo de conferência");
    expect(nomeDoMotivoDaDevolucao("cobrado_apos_conferencia")).toBe("Cartão cobrado depois do prazo de conferência");
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, pagos: 0, cancelado: 1 });
  });

  it("G2 (L3, B2): só o 'paga' inválido SEGUIDO conta; a resposta válida zera; sem resposta não soma nem zera; o erro nosso (banco) não conta", async () => {
    const b = await base("10");
    const respostas: ("ruim" | "mudo" | "ativa")[] = ["ruim", "mudo", "ativa", "ruim", "ruim", "ativa", "mudo", "ruim", "ativa"];
    let vez = 0;
    const prov = pixDaFila(async (txid) => {
      const r = respostas[vez++] ?? "ativa";
      if (r === "mudo") throw new Error("o banco não respondeu (teste)");
      return r === "ruim" ? pagaInvalida(txid) : { situacao: "ativa" };
    });
    const ca = corpo(b.prato, 1);
    await pagar(ca, prov);
    const x = await doCarrinho(ca.chave);
    const LIMITE = { ...TODA, errosAteDesistir: 3 };
    const seguidos: number[] = [];
    for (let i = 0; i < respostas.length; i++) {
      expect(await calado(() => conferirPagamentosOnline(db, prov, LIMITE))).toMatchObject({ desistidos: 0 });
      seguidos.push((await erros(x.pagamento))!.seguidos);
    }
    // ruim 1, mudo (fica) 1, ativa 0, ruim 1, ruim 2, ativa 0, mudo (fica) 0, ruim 1, ativa 0.
    expect(seguidos).toEqual([1, 1, 0, 1, 2, 0, 0, 1, 0]);
    expect(await erros(x.pagamento)).toEqual({ seguidos: 0, total: 4, desistiu: false });
    expect(await doCarrinho(ca.chave)).toMatchObject({ estado: "aguardando" });
    expect(await alertas(x.pagamento)).toEqual([]);
    // O erro nosso: o banco pago com dados certos, mas a confirmação esbarra numa trava e desiste (lock_timeout). Não conta.
    const b2 = await base("10");
    const prov2 = pixDaFila(async (txid) => pix.consultarCobranca(txid));
    const c2 = corpo(b2.prato, 1);
    await pagar(c2, prov2);
    const y = await doCarrinho(c2.chave);
    await pix.pagar(y.txid!);
    const u = new URL(urlDoBancoDeTeste());
    u.searchParams.set("options", "-c lock_timeout=300");
    const curto = criarBanco(u.href, 2);
    try {
      let soltar!: () => void;
      const solta = new Promise<void>((ok) => (soltar = ok));
      let pronto!: () => void;
      const presa = new Promise<void>((ok) => (pronto = ok));
      const t = outroDb.transaction().execute(async (trx) => {
        await sql`SELECT id FROM loja_pagamento WHERE id = ${y.pagamento} FOR UPDATE`.execute(trx);
        pronto();
        await solta;
      });
      await presa;
      for (let i = 0; i < 4; i++) {
        const r = await calado(() => conferirPagamentosOnline(curto, prov2, { ...LIMITE, errosAteDesistir: 1 }));
        expect(r.falhas).toBeGreaterThanOrEqual(1);
      }
      soltar();
      await t;
      expect(await erros(y.pagamento)).toBeNull();
      expect(await doCarrinho(c2.chave)).toMatchObject({ estado: "aguardando" });
      expect(await conferirPagamentosOnline(curto, prov2, LIMITE)).toMatchObject({ pagos: 1 });
      expect(await efeitos(y.pedido)).toMatchObject({ baixas: 1, pagos: 1 });
    } finally {
      await curto.destroy();
    }
  });

  it("G2 (B2): o banco sem resposta 10 voltas dentro da validade não cancela nada: o aviso assinado depois confirma (1 baixa, 1 ticket)", async () => {
    const b = await base("10");
    const ca = corpo(b.prato, 1);
    await pagar(ca);
    const x = await doCarrinho(ca.chave);
    // A consulta ao banco fora do ar (a credencial vencida daria o mesmo): o mesmo provedor, sem resposta.
    const mudo: ProvedorPix = { ...pixDaFila(async () => { throw new Error("o banco não respondeu (teste)"); }), nome: pix.nome };
    for (let i = 0; i < 10; i++) expect(await conferirPagamentosOnline(db, mudo, { ...TODA })).toMatchObject({ desistidos: 0 });
    expect(await doCarrinho(ca.chave)).toMatchObject({ estado: "aguardando" });
    expect(await erros(x.pagamento)).toBeNull();
    expect(await alertas(x.pagamento)).toEqual([]);
    // O cliente paga e o aviso assinado chega, com os dados certos: vai para a cozinha.
    await (await bancoPaga(x.txid!)).tratar();
    expect(await doCarrinho(ca.chave)).toMatchObject({ estado: "pago" });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: 1, cancelado: 0 });
  });

  it("G2 (N4): dois workers consultando a mesma cobrança na mesma volta contam uma vez só", async () => {
    const b = await base("10");
    let ruim = "";
    const prov = pixDaFila(async (txid) => (txid === ruim ? pagaInvalida(txid) : { situacao: "ativa" }));
    const ca = corpo(b.prato, 1);
    await pagar(ca, prov);
    const x = await doCarrinho(ca.chave);
    ruim = x.txid!;
    // A janela de sempre (20 s entre duas contagens da mesma cobrança).
    const DE_SEMPRE = { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: TODA_A_FILA }, errosAteDesistir: 3 };
    await calado(() => Promise.all([conferirPagamentosOnline(db, prov, DE_SEMPRE), conferirPagamentosOnline(conferente, prov, DE_SEMPRE)]));
    expect(await erros(x.pagamento)).toEqual({ seguidos: 1, total: 1, desistiu: false });
    await calado(() => Promise.all([conferirPagamentosOnline(db, prov, DE_SEMPRE), conferirPagamentosOnline(conferente, prov, DE_SEMPRE)]));
    expect(await erros(x.pagamento)).toEqual({ seguidos: 1, total: 1, desistiu: false });
    // Passada a janela (aqui, sem ela), a consulta seguinte conta.
    await calado(() => conferirPagamentosOnline(conferente, prov, { ...DE_SEMPRE, conferencia: { ...DE_SEMPRE.conferencia, contagemMinimaSegundos: -1 } }));
    expect(await erros(x.pagamento)).toEqual({ seguidos: 2, total: 2, desistiu: false });
    expect(await doCarrinho(ca.chave)).toMatchObject({ estado: "aguardando" });
    await encerrarSemPagamento(db, x.pagamento, "expirado");
  });

  it("G2 (BAIXO 2): os presos em 'gerando' vão pela hora da última conferência, não pelo número", async () => {
    const b = await base("10");
    const simulado = new ProvedorCartaoSimulado(db);
    const consultados: string[] = [];
    const soltar: ((e: Error) => void)[] = [];
    const cartao: ProvedorCartao = {
      nome: `cfila_${sufixo}_${++filas}`,
      simulacao: true,
      tokenValido: (t) => simulado.tokenValido(t),
      cobrarCartao: () => new Promise((_, nao) => soltar.push(nao)),
      consultarCobranca: async (t) => {
        consultados.push(t);
        return null;
      },
      conferirAviso: (a) => simulado.conferirAviso(a),
      devolver: (e) => simulado.devolver(e),
      consultarDevolucao: (c) => simulado.consultarDevolucao(c),
    };
    const pagando: Promise<unknown>[] = [];
    const chaves: string[] = [];
    for (let i = 0; i < 2; i++) {
      const cc = { ...corpo(b.prato, 1, { forma: "cartao" }), cartaoToken: `SIMTOKA${randomBytes(12).toString("hex")}` };
      chaves.push(cc.chave);
      pagando.push(pagarPedidoOnline(db, cc, { contaId: null, esperaDoProvedorMs: 30_000, conferencia: conferenciaDoWorker(conferente, { pix, cartao }) }, pix, cartao).catch((e: unknown) => e));
      expect(await criando(cc.chave)).toBe("criando");
    }
    const [a, bb] = [await doCarrinho(chaves[0]!), await doCarrinho(chaves[1]!)];
    expect(a.pagamento).toBeLessThan(bb.pagamento);
    try {
      // O de número menor acabou de ser conferido (ex.: deu erro na volta anterior): vai para o fim da fila dos presos.
      await sql`UPDATE loja_pagamento SET conferida_em = clock_timestamp() WHERE id = ${a.pagamento}`.execute(db);
      await conferirPagamentosOnline(db, null, { cartao, gerandoNoMaximoSegundos: -1, conferencia: { porVolta: TODA_A_FILA } });
      expect(consultados).toEqual([bb.txid, a.txid]);
    } finally {
      for (const s of soltar) s(new Error("o processo morreu (teste)"));
      await Promise.all(pagando);
    }
    expect((await doCarrinho(chaves[0]!)).estado).toBe("incerto");
    expect((await doCarrinho(chaves[1]!)).estado).toBe("incerto");
  });
});

describe("G2 (acréscimo): o Pix de um provedor que não está mais ligado não prende a reserva nem o contato para sempre", () => {
  /** Um Pix de um provedor só deste teste (o nome de um provedor "antigo"), gerado pelo banco simulado. */
  let antigos = 0;
  const provedorAntigo = (): ProvedorPix => ({
    nome: `antigo_${sufixo}_${++antigos}`,
    simulacao: true,
    criarCobranca: (e) => pix.criarCobranca(e),
    consultarCobranca: async () => {
      throw new Error("este provedor não está mais ligado (teste)");
    },
    conferirAviso: (a) => pix.conferirAviso(a),
    devolver: (e) => pix.devolver(e),
    consultarDevolucao: (c) => pix.consultarDevolucao(c),
  });
  const avisos = async (pagamentoId: number) =>
    (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'loja_online.pix_sem_confirmacao' AND (dados ->> 'lojaPagamentoId')::int = ${pagamentoId}`.execute(db)).rows[0]!.n;
  const marca = async (pagamentoId: number) =>
    (await sql<{ estado: string; marcado: boolean }>`SELECT estado, sem_resposta_em IS NOT NULL AS marcado FROM loja_pagamento WHERE id = ${pagamentoId}`.execute(db)).rows[0]!;
  /** "Uma hora no futuro": vencido e com a janela das encerradas acabada. */
  const DEPOIS = { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, margemDeExpiracaoSegundos: -3600, porVolta: TODA_A_FILA, encerradasMinutos: -24 * 60 } };

  /** As opções da volta com o provedor antigo entre os que o sistema conhece (nos testes, cada um dá os seus). */
  const conhecendo = (antigo: ProvedorPix, base: Record<string, unknown> = DEPOIS) => ({ ...base, provedoresPixConhecidos: [pix.nome, antigo.nome] });

  it("vencido de um provedor conhecido e trocado: encerra, solta a reserva e avisa a gerência uma vez (marca o sem_resposta_em)", async () => {
    const b = await base("10");
    const antigo = provedorAntigo();
    const c = corpo(b.prato, 1);
    await pagar(c, antigo);
    const x = await doCarrinho(c.chave);
    expect(x.estado).toBe("aguardando");
    // Ainda dentro da validade: ninguém mexe (o cliente pode estar pagando; o aviso assinado ainda pode chegar).
    await conferirPagamentosOnline(db, pix, conhecendo(antigo, { conferencia: { ...DEPOIS.conferencia, margemDeExpiracaoSegundos: 60 } }));
    expect(await marca(x.pagamento)).toEqual({ estado: "aguardando", marcado: false });
    expect(await saldos(b)).toEqual({ F: 10, R: 1, L: 9 });
    // O worker com OUTRO provedor ligado: vencido, encerra e avisa (contado à parte, não nos "expirados" do provedor ligado).
    expect((await conferirPagamentosOnline(db, pix, conhecendo(antigo))).deOutroProvedor).toBeGreaterThanOrEqual(1);
    expect(await marca(x.pagamento)).toEqual({ estado: "expirado", marcado: true });
    expect(await avisos(x.pagamento)).toBe(1);
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, pagos: 0, cancelado: 1 });
    // De novo: nada muda, nenhum aviso a mais.
    await conferirPagamentosOnline(db, pix, conhecendo(antigo));
    expect(await avisos(x.pagamento)).toBe(1);
  });

  it("encerrado sem resposta de um provedor conhecido e trocado: o alerta sai uma vez; com o próprio provedor ligado, o caminho normal", async () => {
    const b = await base("10");
    const antigo = provedorAntigo();
    const c = corpo(b.prato, 1);
    await pagar(c, antigo);
    const x = await doCarrinho(c.chave);
    // Encerrado quando o provedor ainda estava ligado (ex.: venceu), sem a resposta de "não pago".
    await encerrarSemPagamento(db, x.pagamento, "expirado");
    expect(await marca(x.pagamento)).toEqual({ estado: "expirado", marcado: false });
    // O worker com o PRÓPRIO provedor dele ligado: é o caminho normal (consulta, janela), não o "de outro provedor".
    await calado2(() => conferirPagamentosOnline(db, antigo, conhecendo(antigo, { conferencia: { ...DEPOIS.conferencia, encerradasMinutos: 30, encerradasIntervaloSegundos: 86_400 } })));
    expect(await marca(x.pagamento)).toEqual({ estado: "expirado", marcado: false });
    // Com outro provedor conhecido ligado: avisa, uma vez.
    await conferirPagamentosOnline(db, pix, conhecendo(antigo));
    expect(await marca(x.pagamento)).toEqual({ estado: "expirado", marcado: true });
    expect(await avisos(x.pagamento)).toBe(1);
    await conferirPagamentosOnline(db, pix, conhecendo(antigo));
    expect(await avisos(x.pagamento)).toBe(1);
  });

  it("L4: sem o Pix ligado (sem configuração, ou um erro de digitação em ERP_PIX_PROVEDOR) nada é encerrado nem avisado; o registro diz", async () => {
    const b = await base("10");
    const antigo = provedorAntigo();
    const ca = corpo(b.prato, 1);
    await pagar(ca, antigo);
    const xa = await doCarrinho(ca.chave);
    const cb = corpo(b.prato, 1);
    await pagar(cb, antigo);
    const xb = await doCarrinho(cb.chave);
    await encerrarSemPagamento(db, xb.pagamento, "expirado");
    // Um erro de digitação no nome do provedor: o worker fica sem Pix (o nome não é de provedor nenhum).
    const digitado = provedorPixDoAmbiente(db, { NODE_ENV: "test", ERP_PIX_PROVEDOR: "simuladr" });
    expect(digitado).toMatchObject({ provedor: null, motivo: "provedor_desconhecido" });
    esquecerRegistroDoPixDesligado();
    const e = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await conferirPagamentosOnline(db, digitado.provedor, conhecendo(antigo))).toMatchObject({ deOutroProvedor: 0, expirados: 0 });
      const ditas = e.mock.calls.map((c) => String(c[0]));
      expect(ditas.some((m) => m.includes("Pix desligado neste worker") && m.includes("ERP_PIX_PROVEDOR"))).toBe(true);
      // Sem dado do cliente: nem telefone, nem nome, nem txid.
      for (const m of ditas) expect(m).not.toMatch(new RegExp(`${xa.txid}|${xb.txid}|Cliente Pix Teste`));
    } finally {
      e.mockRestore();
    }
    expect(await marca(xa.pagamento)).toEqual({ estado: "aguardando", marcado: false });
    expect(await marca(xb.pagamento)).toEqual({ estado: "expirado", marcado: false });
    expect(await avisos(xa.pagamento)).toBe(0);
    expect(await avisos(xb.pagamento)).toBe(0);
    // Um provedor ligado, mas o do Pix NÃO é um provedor que o sistema conhece: também nada.
    await conferirPagamentosOnline(db, pix, DEPOIS);
    expect(await marca(xa.pagamento)).toEqual({ estado: "aguardando", marcado: false });
    expect(await avisos(xb.pagamento)).toBe(0);
    await encerrarSemPagamento(db, xa.pagamento, "expirado");
  });

  it("N2: Pix desligado com Pix antigo sem conferência: o registro no máximo uma vez por hora e UM alerta à gerência, sem dado do cliente", async () => {
    const b = await base("10");
    const antigo = provedorAntigo();
    const c = corpo(b.prato, 1);
    await pagar(c, antigo);
    const x = await doCarrinho(c.chave);
    const unidade = (await sql<{ u: number }>`SELECT unidade_id AS u FROM pedido WHERE id = ${x.pedido}`.execute(db)).rows[0]!.u;
    const alertasDaLoja = async () =>
      (await sql<{ texto: string; dados: unknown }>`SELECT texto, dados FROM aviso WHERE unidade_id = ${unidade} AND tipo = 'loja_online.pix_desligado' ORDER BY id`.execute(db)).rows;
    esquecerRegistroDoPixDesligado();
    const e = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      for (let i = 0; i < 3; i++) await conferirPagamentosOnline(db, null, DEPOIS);
      const ditas = e.mock.calls.map((cc) => String(cc[0])).filter((m) => m.includes("Pix desligado neste worker"));
      expect(ditas).toHaveLength(1);
    } finally {
      e.mockRestore();
    }
    const depois1 = await alertasDaLoja();
    expect(depois1.length).toBeGreaterThanOrEqual(1);
    const ultimo = depois1.at(-1)!;
    expect(ultimo.texto).toMatch(/^Pix online sem conferência: o Pix integrado está desligado/);
    expect(ultimo.texto).not.toMatch(new RegExp(`${x.txid}|Cliente Pix Teste`));
    expect(ultimo.dados).toEqual({ pix: expect.any(Number) });
    // Enquanto o episódio dura, nenhum alerta a mais (nem com outro worker).
    await conferirPagamentosOnline(conferente, null, DEPOIS);
    await conferirPagamentosOnline(db, null, DEPOIS);
    expect(await alertasDaLoja()).toHaveLength(depois1.length);
    // Nada foi encerrado.
    expect(await marca(x.pagamento)).toEqual({ estado: "aguardando", marcado: false });
    await encerrarSemPagamento(db, x.pagamento, "expirado");
  });

  /** "Religar" o Pix: o provedor ligado resolve todo Pix antigo pendente (aqui, direto no banco de teste, como ele deixaria). */
  async function resolverOsPendentes() {
    const abertos = (await sql<{ id: number }>`SELECT id FROM loja_pagamento WHERE forma = 'pix' AND estado = 'aguardando' AND txid IS NOT NULL`.execute(db)).rows;
    for (const a of abertos) await encerrarSemPagamento(db, a.id, "expirado");
    await sql`UPDATE loja_pagamento SET sem_resposta_em = clock_timestamp() WHERE forma = 'pix' AND estado IN ('expirado', 'falhou') AND txid IS NOT NULL AND sem_resposta_em IS NULL`.execute(db);
  }

  it("R1 e R2: com o Pix desligado, o alerta se repete uma vez por dia enquanto durar; e um episódio novo (religou e desligou de novo) tem o seu", async () => {
    const b = await base("10");
    const antigo = provedorAntigo();
    await resolverOsPendentes();
    const c = corpo(b.prato, 1);
    await pagar(c, antigo);
    const x = await doCarrinho(c.chave);
    const unidade = (await sql<{ u: number }>`SELECT unidade_id AS u FROM pedido WHERE id = ${x.pedido}`.execute(db)).rows[0]!.u;
    const n = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE unidade_id = ${unidade} AND tipo = 'loja_online.pix_desligado'`.execute(db)).rows[0]!.n;
    const e = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      // 1º episódio: um alerta; a volta seguinte, no mesmo dia, nenhum.
      const antes = await n();
      await conferirPagamentosOnline(db, null, DEPOIS);
      expect(await n()).toBe(antes + 1);
      await conferirPagamentosOnline(db, null, DEPOIS);
      expect(await n()).toBe(antes + 1);
      // R1: o Pix que nunca se resolve não deixa o alerta mudo: passado o dia (aqui, "0 horas"), sai de novo, uma vez por volta do dia.
      await conferirPagamentosOnline(db, null, { ...DEPOIS, pixDesligadoRepeteHoras: 0 });
      expect(await n()).toBe(antes + 2);
      // R2: religou (tudo resolvido), desligou de novo e um Pix novo ficou pendente: o alerta do episódio novo sai na hora.
      await resolverOsPendentes();
      await conferirPagamentosOnline(db, null, DEPOIS);
      expect(await n()).toBe(antes + 2);
      const c2 = corpo(b.prato, 1);
      await pagar(c2, antigo);
      await conferirPagamentosOnline(db, null, DEPOIS);
      expect(await n()).toBe(antes + 3);
      await conferirPagamentosOnline(db, null, DEPOIS);
      expect(await n()).toBe(antes + 3);
      await encerrarSemPagamento(db, (await doCarrinho(c2.chave)).pagamento, "expirado");
    } finally {
      e.mockRestore();
    }
  });

  it("N1: todo provedor de Pix que o ambiente liga está em PROVEDORES_PIX_CONHECIDOS, com o mesmo nome; fora da lista, nenhum liga", () => {
    const ambientes = [{ NODE_ENV: "test" }, { ERP_AMBIENTE: "homologacao" }, { ERP_AMBIENTE: "desenvolvimento" }, { ERP_AMBIENTE: "treino" }, { ERP_AMBIENTE: "producao" }];
    const candidatos = [...PROVEDORES_PIX_CONHECIDOS, "itau", "mercado_pago", "banco_do_brasil", "simuladr", "SIMULADOR", " simulador ", "outro"];
    for (const env of ambientes)
      for (const nome of candidatos) {
        const r = provedorPixDoAmbiente(db, { ...env, ERP_PIX_PROVEDOR: nome });
        if (r.provedor) {
          expect(PROVEDORES_PIX_CONHECIDOS, `${nome} ligou e não está na lista`).toContain(r.provedor.nome);
          expect(r.provedor.nome).toBe(nome.trim());
        }
      }
    // E cada nome da lista liga em algum ambiente (a lista não tem nome morto).
    for (const nome of PROVEDORES_PIX_CONHECIDOS) expect(ambientes.some((env) => provedorPixDoAmbiente(db, { ...env, ERP_PIX_PROVEDOR: nome }).provedor?.nome === nome), nome).toBe(true);
  });
});
async function calado2<T>(fazer: () => Promise<T>): Promise<T> {
  const e = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    return await fazer();
  } finally {
    e.mockRestore();
  }
}

describe("o resumo do IP gravado no pedido tem sal (decisão 0053, B4)", () => {
  it("o Pagar grava o resumo com a chave da loja, nunca o sem sal; o mesmo IP, o mesmo resumo", async () => {
    const b = await base("10");
    const ip = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
    const c1 = corpo(b.prato, 1);
    const c2 = corpo(b.prato, 1);
    await pagarPedidoOnline(db, c1, { contaId: null, ip }, pix);
    await pagarPedidoOnline(db, c2, { contaId: null, ip }, pix);
    const doPedido = async (chave: string) => (await sql<{ ip: string | null }>`SELECT ip_resumo AS ip FROM loja_pedido WHERE chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!.ip;
    const r1 = await doPedido(c1.chave);
    expect(r1).toBe(resumoDoIpDaLoja(ip, chaveDoIpDaLoja()!));
    expect(r1).not.toBe(createHash("sha256").update(`ip:${ip}`, "utf8").digest("hex").slice(0, 32));
    expect(await doPedido(c2.chave)).toBe(r1);
    for (const c of [c1, c2]) await encerrarSemPagamento(db, (await doCarrinho(c.chave)).pagamento, "expirado");
  });
});
