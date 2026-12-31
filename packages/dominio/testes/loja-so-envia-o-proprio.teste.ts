/**
 * Segurança do papel da loja pública (`erp_loja`), sondagem de 29/12/2026, parte (a), RC-01 (migração 0182; decisão 0059,
 * adendo S1). Contra PostgreSQL real, com o papel real da loja (a conexão com `role=erp_loja` e as MESMAS permissões da
 * implantação) e só dados fictícios. Regra crítica de ESTOQUE e de PERMISSÃO.
 * Condição dos ataques: alguém executa SQL como a loja (processo invadido ou injeção). Cada ataque tem de ser RECUSADO:
 *   A1: marcar como enviada a rodada de balcão, mesa, totem ou do online esperando o Pix; inserir rodada já enviada;
 *   A3: mudar quantidade ou preço, ou pôr item, em pedido que não é online da loja (na mesa, só o item do próprio celular);
 *   A4: gravar ticket, item do ticket e consumo fora do envio do próprio pedido online "na entrega"/"fatura inteira", ou sem a
 *       rodada enviada com a baixa.
 * E os caminhos legítimos continuam: o "na entrega" pela loja, o QR da mesa, o envio da gestão (a "fatura inteira" e o totem
 * têm os arquivos deles: loja-convenio.teste.ts e totem-pedido.teste.ts). RC-01: uma baixa só e um ticket só por rodada.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  cadastrarTotem,
  conferirEstoque,
  enviarRodada,
  entrarNaMesa,
  gerarQrDaMesa,
  hashToken,
  itensDaUnidade,
  lancarItem,
  lancarPelaMesa,
  MESAS_DA_LOJA,
  mudarPelaMesa,
  pagarNoTotem,
  pagarPedidoOnline,
  parearTotem,
  ProvedorPixSimulado,
  registrarEntrada,
  revisarPedidoOnline,
  revogarTotem,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarPagarNaEntrega,
  salvarProduto,
  salvarTipoDeProducao,
  type Ator,
  type TotemNoServidor,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoTotem, prepararDados, sessaoDeTeste, telefoneDeTeste, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let loja: Banco;
let totemDb: Banco;
let socio: Ator;
let atendente: Ator;
let supervisor: Ator;
let unidadeId: number;
let chapa: number;
let burger: number;
let bairroId: number;
let pix: ProvedorPixSimulado;
let pixDoTotem: ProvedorPixSimulado;
const totens: number[] = [];
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
let ips = 0;
const ip = () => `10.82.${(ips >> 8) & 255}.${ips++ & 255}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const LIGADO = { pagarNaEntrega: true, naEntregaMaximoCentavos: 15_000, naEntregaPedidosAntes: 0 };
const DESLIGADO = { pagarNaEntrega: false, naEntregaMaximoCentavos: 15_000, naEntregaPedidosAntes: 1 };
const ENDERECO = { rua: "Rua da Sondagem Fictícia", numero: "182", complemento: "Casa 1", referencia: "Perto da praça", cep: "36099182" };

/** Recusas da 0182 (o código de "sem permissão" do PostgreSQL). */
const SO_ENVIA = /só manda para a cozinha o próprio pedido online para pagar na entrega ou com a fatura inteira/;
const SO_MUDA_PARA_ENVIAR = /só muda a rodada para mandar o próprio pedido online/;
const SO_PROPRIO = /só grava rodada e item no próprio pedido online ou na rodada aberta da mesa/;
const SO_CELULAR = /só grava o item do próprio celular, sem preço/;
const SO_ITEM_DO_CELULAR = /Na mesa, a loja pública só lança, muda ou tira o item do próprio celular/;
const SEM_BAIXA = /sem a rodada enviada com a baixa do estoque/;
const SEM_ITEM = /Rodada sem item: a loja pública não manda para a cozinha/;
/** A recusa do pedido online fora do delivery (PR 694, migração 0177), que vem antes quando estiver na main. */
const SO_DELIVERY = /O pedido online só nasce num pedido do canal delivery/;

async function erroDoBanco(p: Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { code?: string; message: string };
  }
  throw new Error("o banco aceitou e era para recusar");
}
async function recusado(p: Promise<unknown>, motivo: RegExp, codigo = "42501") {
  const e = await erroDoBanco(p);
  expect(e.message).toMatch(motivo);
  expect(e.code).toBe(codigo);
}
/** No pedido com cobrança online (totem e online esperando o Pix), a rodada enviada já era recusada pelo gatilho do pagamento
 * (0077/0110), que roda antes do da 0182 no mesmo evento: a mensagem continua a dele. */
const SEM_PAGAMENTO = /só vai para a cozinha com o pagamento online confirmado/;
/** O que o pedido tem: rodadas enviadas, baixas (movimentos de consumo), tickets, itens de ticket e consumos. */
async function efeitos(pedidoId: number) {
  return (
    await sql<{ enviadas: number; movimentos: number; tickets: number; itensDeTicket: number; consumos: number }>`SELECT
      (SELECT count(*)::int FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada') AS enviadas,
      (SELECT count(*)::int FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}) AS movimentos,
      (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
      (SELECT count(*)::int FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id JOIN pedido_rodada r ON r.id = t.rodada_id
        WHERE r.pedido_id = ${pedidoId}) AS "itensDeTicket",
      (SELECT count(*)::int FROM pedido_item_consumo c JOIN pedido_item i ON i.id = c.pedido_item_id JOIN pedido_rodada r ON r.id = i.rodada_id
        WHERE r.pedido_id = ${pedidoId}) AS consumos`.execute(db)
  ).rows[0]!;
}
const NADA = { enviadas: 0, movimentos: 0, tickets: 0, itensDeTicket: 0, consumos: 0 };
/** Uma rodada enviada pela gestão: uma baixa, um ticket (um tipo de produção), um item de ticket e o consumo do item. */
const UM_ENVIO = { enviadas: 1, movimentos: 1, tickets: 1, itensDeTicket: 1, consumos: 1 };

/** Um pedido de balcão da gestão com o burger na rodada aberta. */
async function balcaoAberto(quantidade = 1) {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  const { rodadaId, itemId } = await lancarItem(db, atendente, { pedidoId, produtoId: burger, quantidade });
  return { pedidoId, rodadaId, itemId };
}
/** Uma mesa do mapa sem pedido aberto (as que outros arquivos deixaram abertas são fechadas antes), com o QR novo. */
async function mesaComQr(dasUltimas = 1) {
  const mesa = MESAS_DA_LOJA[MESAS_DA_LOJA.length - dasUltimas]!.codigo;
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
    SELECT p.id, 'fechado', ${socio.usuarioId} FROM pedido p WHERE p.unidade_id = ${unidadeId} AND p.mesa = ${mesa}
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db);
  const { codigo } = await gerarQrDaMesa(db, supervisor, { mesa });
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa });
  return { codigo, pedidoId };
}
/** Um pedido do totem esperando o Pix (o caminho de verdade: totem pareado, papel erp_totem). */
async function totemEsperandoPix(): Promise<{ pedidoId: number; rodadaId: number; itemId: number }> {
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, socio, { nome: nome("Totem sondagem") });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: ip() });
  const totem: TotemNoServidor = { ...r.totem, tokenResumo: hashToken(r.token) };
  totens.push(totem.id);
  const chave = `sondagem-totem-${randomUUID()}`;
  await pagarNoTotem(totemDb, totem, { chave, modo: "aqui", itens: [{ produtoId: burger, quantidade: 1 }], nome: "Ana", totalVistoCentavos: 2500 }, pixDoTotem);
  const x = (
    await sql<{ pedido: number; rodada: number; item: number; estado: string }>`
      SELECT o.pedido_id AS pedido, r.id AS rodada, i.id AS item, lp.estado FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
      JOIN pedido_rodada r ON r.pedido_id = o.pedido_id JOIN pedido_item i ON i.rodada_id = r.id
      WHERE o.chave = loja_chave_resumo(${chave}) AND o.ponto_de_venda = 'totem'`.execute(db)
  ).rows[0]!;
  expect(x.estado).toBe("aguardando");
  return { pedidoId: x.pedido, rodadaId: x.rodada, itemId: x.item };
}
/** Um pedido online da loja esperando o Pix (o "Pagar" pela loja, papel erp_loja). */
async function onlineEsperandoPix(): Promise<{ pedidoId: number; rodadaId: number; itemId: number }> {
  const chave = `sondagem-pix-${randomUUID()}`;
  await pagarPedidoOnline(
    loja,
    { chave, receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], cliente: { nome: "Cliente Sondagem", telefone: telefoneDeTeste() }, forma: "pix", totalVistoCentavos: 2500 },
    { contaId: null },
    pix,
  );
  const x = (
    await sql<{ pedido: number; rodada: number; item: number; estado: string }>`
      SELECT o.pedido_id AS pedido, r.id AS rodada, i.id AS item, lp.estado FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
      JOIN pedido_rodada r ON r.pedido_id = o.pedido_id JOIN pedido_item i ON i.rodada_id = r.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
  expect(x.estado).toBe("aguardando");
  return { pedidoId: x.pedido, rodadaId: x.rodada, itemId: x.item };
}
/** O "Pagar na entrega" pela loja, com uma conta fictícia: vai para a cozinha no próprio "Pagar". */
async function naEntregaPelaLoja(): Promise<number> {
  const conta = (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(db)).rows[0]!.id;
  await sql`INSERT INTO cliente_dados (conta_id, nome, email, telefone)
    VALUES (${conta}, 'Lia Sondagem Fictícia', ${`sondagem.${randomUUID()}@exemplo.com`}, ${telefoneDeTeste()})`.execute(db);
  const segredo = await sessaoDeTeste(db, conta);
  const corpo = { chave: `sondagem-entrega-${randomUUID()}`, receber: "entrega" as const, bairroId, endereco: ENDERECO, itens: [{ produtoId: burger, quantidade: 1 }] };
  const rev = await revisarPedidoOnline(loja, corpo, { contaId: conta, segredoDaConta: segredo, pagamentoNoAmbiente: true, simulacao: true });
  await pagarPedidoOnline(loja, { ...corpo, forma: "na_entrega", naEntrega: { forma: "dinheiro" }, totalVistoCentavos: rev.totalCentavos }, { contaId: conta, segredoDaConta: segredo }, pix);
  return (await sql<{ pedido_id: number }>`SELECT pedido_id FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!.pedido_id;
}
/** O ataque A1: a loja marca a rodada como enviada (por UPDATE direto). */
const marcarEnviada = (rodadaId: number) =>
  sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = (SELECT t.id FROM loja_autor_tecnico() t), enviada_em = clock_timestamp() WHERE id = ${rodadaId}`.execute(loja);
/** O ataque A4: a loja grava ticket, item do ticket e consumo (numa transação só, como o envio verdadeiro faz). */
const plantarTicket = (rodadaId: number, itemId: number, partes: { ticket?: boolean; item?: boolean; consumo?: boolean } = { ticket: true, item: true, consumo: true }) =>
  loja.transaction().execute(async (trx) => {
    if (partes.ticket) {
      const t = (await sql<{ id: number }>`INSERT INTO producao_ticket (rodada_id, tipo_producao_id) VALUES (${rodadaId}, ${chapa}) RETURNING id`.execute(trx)).rows[0]!.id;
      if (partes.item)
        await sql`INSERT INTO producao_ticket_item (ticket_id, pedido_item_id, produto_id, quantidade, descricao) VALUES (${t}, ${itemId}, ${burger}, 1, 'Burger plantado')`.execute(trx);
    }
    if (partes.consumo) await sql`INSERT INTO pedido_item_consumo (pedido_item_id, produto_id, sem_baixa) VALUES (${itemId}, ${burger}, 'sem_ficha')`.execute(trx);
  });

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  totemDb = await bancoDoTotem(db);
  socio = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  supervisor = await atorDoCargo(db, "supervisor");
  unidadeId = socio.unidadeId!;
  const cat = (await salvarCategoria(db, socio, { nome: `Sondagem loja ${s}` })).id;
  chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa sondagem ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "500000", local: "em_uso", valorCentavos: 1000 }] });
  burger = (await salvarProduto(db, socio, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: burger, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  const NOME = `Bairro Sondagem ${s}`;
  bairroId = (await salvarBairroDaLojaOnline(db, socio, { nome: NOME, taxaCentavos: 500, minutosEntrega: 20 })).bairros.find((b) => b.nome === NOME)!.id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  await salvarPagarNaEntrega(db, socio, LIGADO);
  pix = new ProvedorPixSimulado(loja);
  pixDoTotem = new ProvedorPixSimulado(totemDb);
}, 120_000);
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await salvarPagarNaEntrega(db, socio, DESLIGADO);
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  for (const t of totens) await revogarTotem(db, socio, t);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  await totemDb.destroy();
  await loja.destroy();
  await db.destroy();
});

describe("A1: a loja não manda para a cozinha o que não é o envio do próprio pedido online", () => {
  it("balcão: marcar como enviada é recusado; o envio verdadeiro da gestão depois baixa UMA vez e cria UM ticket (repetir não dá outro)", async () => {
    const b = await balcaoAberto();
    await recusado(marcarEnviada(b.rodadaId), SO_ENVIA);
    expect(await efeitos(b.pedidoId)).toEqual(NADA);
    const r = await enviarRodada(db, atendente, { pedidoId: b.pedidoId, rodadaId: b.rodadaId });
    expect(r.repetido).toBe(false);
    expect(await efeitos(b.pedidoId)).toEqual(UM_ENVIO);
    expect((await enviarRodada(db, atendente, { pedidoId: b.pedidoId, rodadaId: b.rodadaId })).repetido).toBe(true);
    expect(await efeitos(b.pedidoId)).toEqual(UM_ENVIO);
  });

  it("mesa: marcar como enviada é recusado; o envio do atendente depois baixa uma vez", async () => {
    const { pedidoId } = await mesaComQr();
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: burger, quantidade: 1 });
    await recusado(marcarEnviada(rodadaId), SO_ENVIA);
    expect(await efeitos(pedidoId)).toEqual(NADA);
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    expect(await efeitos(pedidoId)).toEqual(UM_ENVIO);
  });

  it("totem com o Pix aguardando e online com o Pix aguardando: marcar como enviada é recusado (nem baixa, nem ticket)", async () => {
    const t = await totemEsperandoPix();
    await recusado(marcarEnviada(t.rodadaId), SEM_PAGAMENTO, "23514");
    expect(await efeitos(t.pedidoId)).toEqual(NADA);
    const o = await onlineEsperandoPix();
    await recusado(marcarEnviada(o.rodadaId), SEM_PAGAMENTO, "23514");
    expect(await efeitos(o.pedidoId)).toEqual(NADA);
  });

  it("a loja não insere rodada já enviada (em pedido alheio), nem rodada aberta fora do próprio online e da mesa, nem muda rodada sem enviar", async () => {
    const b = await balcaoAberto();
    await enviarRodada(db, atendente, { pedidoId: b.pedidoId, rodadaId: b.rodadaId });
    // Já enviada: recusada na hora. Desde a Segurança S3 (migração 0203) a loja nem tem as colunas do estado e do envio (a rodada
    // nasce aberta pelo padrão do banco): a permissão recusa antes do gatilho (loja_rodada_so_aberta_ou_envio, que fica de defesa).
    await recusado(
      sql`INSERT INTO pedido_rodada (pedido_id, numero, estado, criada_por, enviada_por, enviada_em)
        VALUES (${b.pedidoId}, 2, 'enviada', ${atendente.usuarioId}, ${atendente.usuarioId}, clock_timestamp())`.execute(loja),
      /permission denied|permissão negada/,
    );
    await recusado(sql`INSERT INTO pedido_rodada (pedido_id, numero, estado, criada_por) VALUES (${b.pedidoId}, 2, 'enviada', ${atendente.usuarioId})`.execute(loja), /permission denied|permissão negada/);
    // Aberta no balcão: recusada no fim da transação.
    await recusado(sql`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${b.pedidoId}, 2, ${atendente.usuarioId})`.execute(loja), SO_PROPRIO);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada WHERE pedido_id = ${b.pedidoId}`.execute(db)).rows[0]!.n).toBe(1);
    // Mudar a rodada aberta sem mandar para a cozinha (a loja nunca faz): recusado na hora.
    const c = await balcaoAberto();
    await recusado(sql`UPDATE pedido_rodada SET estado = 'em_conferencia' WHERE id = ${c.rodadaId}`.execute(loja), SO_MUDA_PARA_ENVIAR);
    expect(await efeitos(b.pedidoId)).toEqual(UM_ENVIO);
  });

  it("revisão do PR 709 (B1a): o pedido online plantado pela loja num balcão vazio ou num delivery da equipe não vale como 'online da própria loja'", async () => {
    // A loja grava um loja_pedido "online" no pedido alheio e abre a rodada dele, na mesma transação: recusado.
    const plantar = (pedidoId: number) =>
      loja.transaction().execute(async (trx) => {
        await sql`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
          VALUES (${pedidoId}, ${`plantado-${randomUUID()}`}, 'retirada', 2500, 0, 0, 2500)`.execute(trx);
        await sql`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${pedidoId}, 1, (SELECT t.id FROM loja_autor_tecnico() t))`.execute(trx);
      });
    const { pedidoId: balcao } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const e = await erroDoBanco(plantar(balcao));
    expect(e.message).toMatch(new RegExp(`${SO_PROPRIO.source}|${SO_DELIVERY.source}`));
    expect(e.code).toBe("42501");
    // O delivery lançado pela equipe (canal delivery, aberto por um funcionário): só a 0182 recusa.
    const delivery = (
      await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${unidadeId}, 'retirada', 'delivery', 'Delivery da equipe', ${atendente.usuarioId}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    await recusado(plantar(delivery), SO_PROPRIO);
    for (const id of [balcao, delivery]) {
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE pedido_id = ${id}`.execute(db)).rows[0]!.n).toBe(0);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada WHERE pedido_id = ${id}`.execute(db)).rows[0]!.n).toBe(0);
    }
  });
});

describe("A3: a loja não mexe em item de pedido que não é online dela (na mesa, só o do próprio celular, sem preço)", () => {
  it("balcão: quantidade, preço de 1 centavo e item novo são recusados; o envio grava a quantidade e o preço do cardápio", async () => {
    const b = await balcaoAberto();
    await recusado(sql`UPDATE pedido_item SET quantidade = 5 WHERE id = ${b.itemId}`.execute(loja), SO_PROPRIO);
    await recusado(sql`UPDATE pedido_item SET unitario_centavos = 1, total_centavos = 1, preco = '{"canal":"loja"}'::jsonb WHERE id = ${b.itemId}`.execute(loja), SO_PROPRIO);
    await recusado(
      sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por) VALUES (${b.rodadaId}, ${burger}, 9, ${atendente.usuarioId})`.execute(loja),
      SO_PROPRIO,
    );
    await enviarRodada(db, atendente, { pedidoId: b.pedidoId, rodadaId: b.rodadaId });
    const itens = (
      await sql<{ quantidade: number; unitario_centavos: number }>`SELECT quantidade, unitario_centavos FROM pedido_item WHERE rodada_id = ${b.rodadaId}`.execute(db)
    ).rows;
    expect(itens).toEqual([{ quantidade: 1, unitario_centavos: 2500 }]);
    expect(await efeitos(b.pedidoId)).toEqual(UM_ENVIO);
  });

  it("mesa: o celular marca e muda o próprio item (QR, papel da loja); o item do atendente, o preço e a sessão de outra mesa são recusados", async () => {
    const m = await mesaComQr();
    const { segredo } = await entrarNaMesa(loja, m.codigo, { nome: "Bia" });
    // O caminho legítimo do QR, no papel da loja.
    const meu = await lancarPelaMesa(loja, m.codigo, segredo, { produtoId: burger, quantidade: 1, chave: `sondagem-mesa-${randomUUID()}` });
    expect((await mudarPelaMesa(loja, m.codigo, segredo, { itemId: meu.itemId, quantidade: 2 })).quantidade).toBe(2);
    const doAtendente = await lancarItem(db, atendente, { pedidoId: m.pedidoId, produtoId: burger, quantidade: 1 });
    // Desde a 0223 (Segurança S8c), a loja só mexe no item da mesa com o segredo do celular dono nesta transação; com ele, as
    // regras desta 0182 continuam valendo (o preço, a sessão de outra mesa).
    const comOSegredo = (q: ReturnType<typeof sql>) =>
      loja.transaction().execute(async (trx) => {
        await sql`SELECT set_config('erp.loja_mesa', ${segredo}, true)`.execute(trx);
        await q.execute(trx);
      });
    // Item do atendente (sem celular): recusado (sem dono celular, já pela 0223).
    await recusado(comOSegredo(sql`UPDATE pedido_item SET quantidade = 7 WHERE id = ${doAtendente.itemId}`), SO_ITEM_DO_CELULAR);
    // Preço no item do celular, com o segredo dele: recusado (o preço é do envio, pelo atendente).
    await recusado(comOSegredo(sql`UPDATE pedido_item SET unitario_centavos = 1, total_centavos = 2, preco = '{"canal":"loja"}'::jsonb WHERE id = ${meu.itemId}`), SO_CELULAR);
    // Item novo com a sessão de OUTRO pedido (um celular de outra mesa ou um pedido de balcão): recusado.
    const sessao = (await sql<{ id: number }>`SELECT sessao_id AS id FROM pedido_item WHERE id = ${meu.itemId}`.execute(db)).rows[0]!.id;
    const b = await balcaoAberto();
    await recusado(
      sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, origem, cliente, sessao_id) VALUES (${b.rodadaId}, ${burger}, 3, 'cliente', 'Bia', ${sessao})`.execute(loja),
      SO_PROPRIO,
    );
    // O atendente envia: as quantidades certas, o preço do cardápio, uma baixa, um ticket (dois itens).
    await enviarRodada(db, atendente, { pedidoId: m.pedidoId, rodadaId: meu.rodadaId });
    const itens = (
      await sql<{ id: number; quantidade: number; unitario_centavos: number }>`SELECT id, quantidade, unitario_centavos FROM pedido_item WHERE rodada_id = ${meu.rodadaId} ORDER BY id`.execute(db)
    ).rows;
    expect(itens).toEqual([
      { id: meu.itemId, quantidade: 2, unitario_centavos: 2500 },
      { id: doAtendente.itemId, quantidade: 1, unitario_centavos: 2500 },
    ]);
    expect(await efeitos(m.pedidoId)).toEqual({ enviadas: 1, movimentos: 1, tickets: 1, itensDeTicket: 2, consumos: 2 });
  });

  it("revisão do PR 709 (B1b): na mesa B, o item com a sessão de um celular da mesa A é recusado", async () => {
    const a = await mesaComQr(1);
    const b = await mesaComQr(2);
    const { segredo } = await entrarNaMesa(loja, a.codigo, { nome: "Caio" });
    const meu = await lancarPelaMesa(loja, a.codigo, segredo, { produtoId: burger, quantidade: 1, chave: `sondagem-mesa-a-${randomUUID()}` });
    const sessaoDeA = (await sql<{ id: number }>`SELECT sessao_id AS id FROM pedido_item WHERE id = ${meu.itemId}`.execute(db)).rows[0]!.id;
    const { rodadaId: rodadaDeB } = await lancarItem(db, atendente, { pedidoId: b.pedidoId, produtoId: burger, quantidade: 1 });
    // Com o segredo do celular da mesa A nesta transação (0223), a regra desta 0182 recusa a mesa errada.
    await recusado(
      loja.transaction().execute(async (trx) => {
        await sql`SELECT set_config('erp.loja_mesa', ${segredo}, true)`.execute(trx);
        await sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, origem, cliente, sessao_id) VALUES (${rodadaDeB}, ${burger}, 3, 'cliente', 'Caio', ${sessaoDeA})`.execute(trx);
      }),
      SO_CELULAR,
    );
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_item WHERE rodada_id = ${rodadaDeB}`.execute(db)).rows[0]!.n).toBe(1);
  });
});

describe("A4: ticket, item do ticket e consumo só no envio do próprio pedido online, com a rodada enviada e a baixa", () => {
  it("balcão: o ticket plantado (junto ou cada parte sozinha) é recusado no fim da transação; o envio verdadeiro depois cria UM ticket", async () => {
    const b = await balcaoAberto();
    await recusado(plantarTicket(b.rodadaId, b.itemId), SO_ENVIA);
    await recusado(plantarTicket(b.rodadaId, b.itemId, { ticket: true }), SO_ENVIA);
    await recusado(plantarTicket(b.rodadaId, b.itemId, { consumo: true }), SO_ENVIA);
    expect(await efeitos(b.pedidoId)).toEqual(NADA);
    expect((await enviarRodada(db, atendente, { pedidoId: b.pedidoId, rodadaId: b.rodadaId })).repetido).toBe(false);
    expect(await efeitos(b.pedidoId)).toEqual(UM_ENVIO);
  });

  it("totem com o Pix aguardando e online com o Pix aguardando: o ticket plantado é recusado (nada chega às telas)", async () => {
    const t = await totemEsperandoPix();
    await recusado(plantarTicket(t.rodadaId, t.itemId), SO_ENVIA);
    expect(await efeitos(t.pedidoId)).toEqual(NADA);
    const o = await onlineEsperandoPix();
    await recusado(plantarTicket(o.rodadaId, o.itemId), SO_ENVIA);
    expect(await efeitos(o.pedidoId)).toEqual(NADA);
  });

  it("no próprio pedido na entrega: ticket sem a rodada enviada, ou a rodada enviada sem a baixa, são recusados; o item do ticket de outra rodada também", async () => {
    const pedidoId = await naEntregaPelaLoja();
    expect(await efeitos(pedidoId)).toEqual(UM_ENVIO);
    // Uma segunda rodada aberta no pedido na entrega (só a montagem do teste, como o dono do banco e sem os gatilhos): nenhum
    // caminho de verdade a cria, mas é o caso que sobra para conferir a baixa.
    const { rodadaId, itemId } = await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${pedidoId}, 2, (SELECT t.id FROM loja_autor_tecnico() t)) RETURNING id`.execute(trx)).rows[0]!.id;
      const i = (
        await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por) VALUES (${r}, ${burger}, 1, (SELECT t.id FROM loja_autor_tecnico() t)) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      return { rodadaId: r, itemId: i };
    });
    // O ticket sem mandar a rodada: recusado.
    await recusado(plantarTicket(rodadaId, itemId, { ticket: true, item: true }), SEM_BAIXA);
    // Revisão do PR 709 (B1c): ticket, item do ticket e o consumo "sem ficha" de todo item, sem mandar a rodada: recusado só
    // porque a rodada não foi enviada (o consumo existe e nada baixa estoque).
    await recusado(plantarTicket(rodadaId, itemId), SEM_BAIXA);
    // A rodada enviada com o consumo de quem baixa, mas sem o movimento: recusada (antes da conferência do pagamento).
    const ficha = (await sql<{ ficha: number; versao: number; carne: number }>`
      SELECT c.ficha_id AS ficha, c.ficha_versao_id AS versao, c.ingrediente_id AS carne FROM pedido_item_consumo c JOIN pedido_item i ON i.id = c.pedido_item_id
      JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId} AND c.sem_baixa IS NULL LIMIT 1`.execute(db)).rows[0]!;
    await recusado(
      loja.transaction().execute(async (trx) => {
        await sql`INSERT INTO pedido_item_consumo (pedido_item_id, produto_id, ficha_id, ficha_versao_id, ingrediente_id, area, quantidade, exata)
          VALUES (${itemId}, ${burger}, ${ficha.ficha}, ${ficha.versao}, ${ficha.carne}, 'cozinha', 150, '150/1')`.execute(trx);
        await sql`INSERT INTO producao_ticket (rodada_id, tipo_producao_id) VALUES (${rodadaId}, ${chapa})`.execute(trx);
        await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = (SELECT t.id FROM loja_autor_tecnico() t), enviada_em = clock_timestamp() WHERE id = ${rodadaId}`.execute(trx);
      }),
      SEM_BAIXA,
    );
    // O item do ticket que aponta para o item de OUTRA rodada (a primeira, já enviada): recusado.
    const primeiro = (await sql<{ id: number }>`SELECT i.id FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId} AND r.numero = 1`.execute(db)).rows[0]!.id;
    await expect(
      loja.transaction().execute(async (trx) => {
        const t = (await sql<{ id: number }>`INSERT INTO producao_ticket (rodada_id, tipo_producao_id) VALUES (${rodadaId}, ${chapa}) RETURNING id`.execute(trx)).rows[0]!.id;
        await sql`INSERT INTO producao_ticket_item (ticket_id, pedido_item_id, produto_id, quantidade, descricao) VALUES (${t}, ${primeiro}, ${burger}, 1, 'Burger de outra rodada')`.execute(trx);
      }),
    ).rejects.toThrow(/Item do ticket de outra rodada|A rodada já foi enviada/);
    // Nada novo: a primeira rodada continua com UMA baixa e UM ticket; a segunda, nada.
    expect(await efeitos(pedidoId)).toEqual(UM_ENVIO);
  });

  it("revisão do PR 709 (L2): no próprio na entrega já enviado, a loja não manda para a cozinha uma 2ª rodada vazia (com ou sem ticket)", async () => {
    const pedidoId = await naEntregaPelaLoja();
    const vazia = (comTicket: boolean) =>
      loja.transaction().execute(async (trx) => {
        const r = (
          await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${pedidoId}, 2, (SELECT t.id FROM loja_autor_tecnico() t)) RETURNING id`.execute(trx)
        ).rows[0]!.id;
        if (comTicket) await sql`INSERT INTO producao_ticket (rodada_id, tipo_producao_id) VALUES (${r}, ${chapa})`.execute(trx);
        await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = (SELECT t.id FROM loja_autor_tecnico() t), enviada_em = clock_timestamp() WHERE id = ${r}`.execute(trx);
      });
    await recusado(vazia(true), SEM_ITEM);
    await recusado(vazia(false), SEM_ITEM);
    expect(await efeitos(pedidoId)).toEqual(UM_ENVIO);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n).toBe(1);
  });
});

describe("os caminhos legítimos continuam", () => {
  it("na entrega pela loja (papel erp_loja): vai para a cozinha no Pagar, com UMA baixa e UM ticket", async () => {
    const pedidoId = await naEntregaPelaLoja();
    expect(await efeitos(pedidoId)).toEqual(UM_ENVIO);
    const r = (await sql<{ estado: string; movimento: string | null }>`SELECT estado, movimento_id::text AS movimento FROM pedido_rodada WHERE pedido_id = ${pedidoId}`.execute(db)).rows;
    expect(r).toHaveLength(1);
    expect(r[0]!.estado).toBe("enviada");
    expect(r[0]!.movimento).not.toBeNull();
  });

  it("defesa extra das telas de produção: ticket de rodada que não foi enviada não aparece (nem para a gestão)", async () => {
    const b = await balcaoAberto();
    await db
      .transaction()
      .execute(async (trx) => {
        // O dono do banco grava o ticket antes de mandar (é a ordem do envio verdadeiro) e lê as telas no meio.
        const t = (await sql<{ id: number }>`INSERT INTO producao_ticket (rodada_id, tipo_producao_id) VALUES (${b.rodadaId}, ${chapa}) RETURNING id`.execute(trx)).rows[0]!.id;
        await sql`INSERT INTO producao_ticket_item (ticket_id, pedido_item_id, produto_id, quantidade, descricao) VALUES (${t}, ${b.itemId}, ${burger}, 1, 'Burger')`.execute(trx);
        expect(await itensDaUnidade(trx, unidadeId, { pedidoId: b.pedidoId })).toEqual([]);
        throw new Error("desfaz");
      })
      .catch((e: Error) => expect(e.message).toBe("desfaz"));
    await enviarRodada(db, atendente, { pedidoId: b.pedidoId, rodadaId: b.rodadaId });
    expect(await itensDaUnidade(db, unidadeId, { pedidoId: b.pedidoId })).toHaveLength(1);
  });
});
