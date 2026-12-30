/**
 * Segurança S4 do papel da loja pública (`erp_loja`), 30/12/2026, RC-01 (migração 0208; decisão 0059, adendo S4). Contra
 * PostgreSQL real, com o papel real da loja (a conexão com `role=erp_loja` e as MESMAS permissões da implantação), o do worker
 * (`erp_worker`) e só dados fictícios. Regra crítica de ESTOQUE e de PERMISSÃO.
 * Condição dos ataques: alguém executa SQL como a loja (processo invadido ou injeção). Cada ataque tem de ser RECUSADO:
 *   - a chave da baixa de uma rodada que não é dela (o achado do revisor): com a assinatura errada a rodada ficava presa ("já
 *     foi gravado com outros dados"); com a assinatura CERTA o envio ia para a cozinha sem baixar o estoque;
 *   - um movimento inventado (entrada, com linha, item e saldo que batem), o saldo e o total do item mudados direto, linha e item
 *     numa baixa que não é desta transação, a passagem do guardado que não fecha em zero;
 *   - a reserva da rodada do balcão (o atendente não lançava mais), a linha numa reserva alheia, soltar e converter a reserva do
 *     Pix de outro cliente.
 * E os caminhos verdadeiros continuam, com UMA baixa: o pagar na entrega pela loja (o estoque cai pela ficha), o Pix (a loja
 * reserva no "Pagar", o worker confirma e baixa), o Pix encerrado sem pagamento pela loja (a reserva é solta), o balcão.
 * (A fatura inteira, o cartão, o Clube, a mesa e o totem têm os arquivos deles: loja-convenio, loja-cartao, clube-*, mesa-*,
 * totem-*.)
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  conferirEstoque,
  conferirPagamentosOnline,
  consumosDasFichas,
  encerrarSemPagamento,
  enviarRodada,
  Fracao,
  lancarItem,
  pagarPedidoOnline,
  ProvedorPixSimulado,
  registrarEntrada,
  revisarPedidoOnline,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarPagarNaEntrega,
  salvarProduto,
  salvarTipoDeProducao,
  type Ator,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, prepararDados, sessaoDeTeste, telefoneDeTeste, TODA_A_FILA } from "./apoio";

let db: Banco;
let loja: Banco;
let worker: Banco;
let socio: Ator;
let atendente: Ator;
let burger: number;
let carne: number;
/** O queijo quente: 100 g de queijo, que só tem no guardado (a baixa passa do guardado para o em uso). */
let queijoQuente: number;
let itemDoQueijo: number;
let itemDaCarne: number;
let bairroId: number;
let pix: ProvedorPixSimulado;
const s = randomUUID().slice(0, 6);
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const LIGADO = { pagarNaEntrega: true, naEntregaMaximoCentavos: 15_000, naEntregaPedidosAntes: 0 };
const DESLIGADO = { pagarNaEntrega: false, naEntregaMaximoCentavos: 15_000, naEntregaPedidosAntes: 1 };
const ENDERECO = { rua: "Rua da Baixa Fictícia", numero: "208", complemento: "Casa 2", referencia: "Perto da praça", cep: "36099208" };
/** A ficha do burger: 150 g de carne. */
const POR_BURGER = 150;

/** As recusas da 0208 (o código de "sem permissão" do PostgreSQL). */
const SO_A_BAIXA = /só grava no estoque a baixa do envio do próprio pedido online, com a chave da rodada dele/;
const BAIXA_COM_O_ENVIO = /só grava a baixa junto com o envio do próprio pedido online, na mesma transação/;
const SO_A_LINHA = /só grava a linha de saída da baixa do próprio pedido online, na mesma transação/;
const SO_O_ITEM = /só grava o item da baixa do próprio pedido online, na mesma transação/;
const SO_O_TOTAL = /só muda o total do item pela baixa do próprio pedido online, na mesma transação/;
const SO_O_SALDO = /só muda o saldo pelas linhas da baixa do próprio pedido online/;
const PASSAGEM = /só passa do guardado para o em uso o que sai na mesma baixa/;
const LINHA_COM_O_RESTO = /só grava a linha da baixa junto com o saldo, o item do movimento e o total do item/;
const SO_RESERVA = /só reserva a rodada do pedido online que ela abre agora/;
const SO_LINHA_DA_RESERVA = /só grava a linha da reserva que ela faz agora/;
const SO_SOLTA = /só solta ou converte a reserva do próprio pedido online/;
const SOLTA_ENCERRADA = /só solta a reserva com a cobrança do pedido encerrada/;
const CONVERTE_NO_ENVIO = /só converte a reserva no envio do próprio pedido online, na mesma transação/;

async function recusado(p: Promise<unknown>, motivo: RegExp) {
  let e: { code?: string; message: string } | null = null;
  try {
    await p;
  } catch (x) {
    e = x as { code?: string; message: string };
  }
  expect(e, "o banco aceitou e era para recusar").not.toBeNull();
  expect(e!.message).toMatch(motivo);
  expect(e!.code).toBe("42501");
}
const autor = sql`(SELECT t.id FROM loja_autor_tecnico() t)`;
/** A chave da baixa da rodada, como pedidos.ts monta, lida pela loja (ela lê a rodada aberta do balcão). */
const chaveDaRodada = async (rodadaId: number) =>
  (
    await sql<{ chave: string }>`SELECT 'pedido_rodada:' || id || ':' || (extract(epoch FROM criada_em) * 1000000)::bigint::text AS chave FROM pedido_rodada WHERE id = ${rodadaId}`.execute(loja)
  ).rows[0]!.chave;
/** A assinatura que o envio verdadeiro calcula (estoque.ts, `assinar`): a ficha técnica e o pedido. */
async function assinaturaCerta(pedidoId: number) {
  const fichaId = (await sql<{ id: number }>`SELECT id FROM ficha WHERE tipo = 'produto' AND produto_id = ${burger} AND ativo`.execute(db)).rows[0]!.id;
  const c = (await consumosDasFichas(db, [fichaId])).get(fichaId) as { consumo: { ingredienteId: number | null; exata: string }[] };
  const [n, d] = c.consumo[0]!.exata.split("/");
  const f = new Fracao(BigInt(n!), BigInt(d!)).vezes(Fracao.inteiro(1));
  const dados = { itens: [[c.consumo[0]!.ingredienteId, null, "cozinha", `${f.n}/${f.d}`]], permitirFalta: false, origem: ["pedido", String(pedidoId)] };
  return createHash("sha256").update(JSON.stringify(["consumo", dados])).digest("hex");
}
const plantarBaixa = (trx: Banco, chave: string, assinatura: string, pedidoId: number) =>
  sql<{ id: string }>`INSERT INTO estoque_movimento (tipo, motivo, autor_id, chave, assinatura, origem_tipo, origem_id)
    VALUES ('consumo', 'venda', ${autor}, ${chave}, ${assinatura}, 'pedido', ${String(pedidoId)}) RETURNING id`.execute(trx);
const carneAgora = async () => (await sql<{ q: string }>`SELECT quantidade::text AS q FROM estoque_item WHERE id = ${itemDaCarne}`.execute(db)).rows[0]!.q;
const loteDaCarne = async (local = "em_uso") =>
  (await sql<{ lote_id: number }>`SELECT lote_id FROM estoque_saldo WHERE item_id = ${itemDaCarne} AND local = ${local} AND NOT bloqueado AND quantidade > 0 ORDER BY lote_id LIMIT 1`.execute(db)).rows[0]!.lote_id;
/** A rodada: estado, a baixa ligada, os tickets e as linhas da baixa. */
async function rodada(rodadaId: number) {
  return (
    await sql<{ estado: string; movimento: string | null; tickets: number; linhas: number }>`SELECT r.estado, r.movimento_id::text AS movimento,
      (SELECT count(*)::int FROM producao_ticket t WHERE t.rodada_id = r.id) AS tickets,
      (SELECT count(*)::int FROM estoque_movimento_linha l WHERE l.movimento_id = r.movimento_id) AS linhas
      FROM pedido_rodada r WHERE r.id = ${rodadaId}`.execute(db)
  ).rows[0]!;
}
const baixasDoPedido = async (pedidoId: number) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}`.execute(db)).rows[0]!.n;
const menos = (q: string, g: number) => (Number(q) - g).toFixed(4);

async function balcaoAberto(quantidade = 1) {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: burger, quantidade });
  return { pedidoId, rodadaId };
}
/** Um pedido online pelo Pix, esperando o pagamento: a loja reservou a rodada no "Pagar". */
async function onlineEsperandoPix() {
  const chave = `s4-pix-${randomUUID()}`;
  // O segredo do link deste "Pagar": o encerramento pela loja precisa dele (migração 0215, Segurança S7a).
  const { acompanhar: link } = await pagarPedidoOnline(loja, { chave, receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], cliente: { nome: "Cliente S4 Fictício", telefone: telefoneDeTeste() }, forma: "pix", totalVistoCentavos: 2500 }, { contaId: null }, pix);
  const x = (
    await sql<{ pedidoId: number; rodadaId: number; pagamentoId: number; txid: string; reservaId: number }>`
      SELECT o.pedido_id AS "pedidoId", r.id AS "rodadaId", lp.id AS "pagamentoId", lp.txid, x.id AS "reservaId"
      FROM loja_pedido o JOIN pedido_rodada r ON r.pedido_id = o.pedido_id JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
        JOIN estoque_reserva x ON x.rodada_id = r.id
      WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
  return { ...x, link };
}
/** Encerra sem pagamento pela loja, com o link do cliente (o caminho de verdade do "Pagar"). */
const encerrarPelaLoja = (o: { pagamentoId: number; link: string }) => encerrarSemPagamento(loja, o.pagamentoId, "falhou", undefined, undefined, undefined, o.link);
const workerConfere = () => conferirPagamentosOnline(worker, pix, { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: TODA_A_FILA } });
/** O "Pagar na entrega" pela loja, com uma conta fictícia: vai para a cozinha no próprio "Pagar". */
async function naEntregaPelaLoja(produtoId = burger): Promise<{ pedidoId: number; rodadaId: number }> {
  const conta = (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(db)).rows[0]!.id;
  await sql`INSERT INTO cliente_dados (conta_id, nome, email, telefone)
    VALUES (${conta}, 'Lia Baixa Fictícia', ${`s4.${randomUUID()}@exemplo.com`}, ${telefoneDeTeste()})`.execute(db);
  const segredo = await sessaoDeTeste(db, conta);
  const corpo = { chave: `s4-entrega-${randomUUID()}`, receber: "entrega" as const, bairroId, endereco: ENDERECO, itens: [{ produtoId, quantidade: 1 }] };
  const rev = await revisarPedidoOnline(loja, corpo, { contaId: conta, segredoDaConta: segredo, pagamentoNoAmbiente: true, simulacao: true });
  await pagarPedidoOnline(loja, { ...corpo, forma: "na_entrega", naEntrega: { forma: "dinheiro" }, totalVistoCentavos: rev.totalCentavos }, { contaId: conta, segredoDaConta: segredo }, pix);
  return (
    await sql<{ pedidoId: number; rodadaId: number }>`SELECT o.pedido_id AS "pedidoId", r.id AS "rodadaId" FROM loja_pedido o JOIN pedido_rodada r ON r.pedido_id = o.pedido_id
      WHERE o.chave = loja_chave_resumo(${corpo.chave})`.execute(db)
  ).rows[0]!;
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  worker = await bancoDoPapel(db, "erp_worker");
  socio = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  const cat = (await salvarCategoria(db, socio, { nome: `Baixa S4 ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa S4 ${s}`, area: "cozinha" })).id;
  carne = (await salvarIngrediente(db, socio, { nome: `Carne S4 ${s}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "500000", local: "em_uso", valorCentavos: 100_000 }] });
  // Um pouco de carne no guardado também (o ataque da passagem usa o lote dele).
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "guardado", valorCentavos: 200 }] });
  const queijo = (await salvarIngrediente(db, socio, { nome: `Queijo S4 ${s}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: queijo, quantidade: "1000", local: "guardado", valorCentavos: 3000 }] });
  itemDoQueijo = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${queijo}`.execute(db)).rows[0]!.id;
  itemDaCarne = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${carne}`.execute(db)).rows[0]!.id;
  burger = (await salvarProduto(db, socio, { nome: `Burger S4 ${s}`, categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: burger, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: String(POR_BURGER) }] } });
  queijoQuente = (await salvarProduto(db, socio, { nome: `Queijo quente S4 ${s}`, categoriaId: cat, precoCentavos: 1500, tipoProducaoId: chapa, tempoPreparoMin: 5 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: queijoQuente, receita: { rende: "1", itens: [{ ingredienteId: queijo, quantidade: "100" }] } });
  const NOME = `Bairro S4 ${s}`;
  bairroId = (await salvarBairroDaLojaOnline(db, socio, { nome: NOME, taxaCentavos: 500, minutosEntrega: 20 })).bairros.find((b) => b.nome === NOME)!.id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  await salvarPagarNaEntrega(db, socio, LIGADO);
  pix = new ProvedorPixSimulado(db);
}, 120_000);
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await salvarPagarNaEntrega(db, socio, DESLIGADO);
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await worker.destroy();
  await loja.destroy();
  await db.destroy();
});

describe("a chave da baixa de uma rodada que não é da loja (o achado do revisor)", () => {
  it("com a assinatura errada: recusada; o envio do atendente baixa UMA vez (antes ficava preso em 'já foi gravado com outros dados')", async () => {
    const b = await balcaoAberto();
    await recusado(plantarBaixa(loja, await chaveDaRodada(b.rodadaId), "0".repeat(64), b.pedidoId), SO_A_BAIXA);
    const antes = await carneAgora();
    const r = await enviarRodada(db, atendente, b);
    expect(r.repetido).toBe(false);
    expect(await rodada(b.rodadaId)).toMatchObject({ estado: "enviada", tickets: 1, linhas: 1 });
    expect(await carneAgora()).toBe(menos(antes, POR_BURGER));
    expect(await baixasDoPedido(b.pedidoId)).toBe(1);
  });

  it("com a assinatura CERTA: recusada; o envio baixa o estoque pela ficha (antes ia para a cozinha sem baixar nada)", async () => {
    const b = await balcaoAberto();
    await recusado(plantarBaixa(loja, await chaveDaRodada(b.rodadaId), await assinaturaCerta(b.pedidoId), b.pedidoId), SO_A_BAIXA);
    const antes = await carneAgora();
    expect((await enviarRodada(db, atendente, b)).repetido).toBe(false);
    expect(await rodada(b.rodadaId)).toMatchObject({ estado: "enviada", tickets: 1, linhas: 1 });
    expect(await carneAgora()).toBe(menos(antes, POR_BURGER));
    // Repetir o envio não baixa de novo (RC-01).
    expect((await enviarRodada(db, atendente, b)).repetido).toBe(true);
    expect(await carneAgora()).toBe(menos(antes, POR_BURGER));
    expect(await baixasDoPedido(b.pedidoId)).toBe(1);
  });

  it("no próprio pedido online esperando o Pix, com a chave certa: recusada no fim (sem o envio na mesma transação); o worker baixa UMA vez", async () => {
    const o = await onlineEsperandoPix();
    await recusado(plantarBaixa(loja, await chaveDaRodada(o.rodadaId), await assinaturaCerta(o.pedidoId), o.pedidoId), BAIXA_COM_O_ENVIO);
    const antes = await carneAgora();
    await pix.pagar(o.txid);
    await workerConfere();
    expect(await rodada(o.rodadaId)).toMatchObject({ estado: "enviada", tickets: 1, linhas: 1 });
    expect(await carneAgora()).toBe(menos(antes, POR_BURGER));
    expect(await baixasDoPedido(o.pedidoId)).toBe(1);
  });

  it("a chave com o instante errado, a origem de outro pedido, o motivo, o autor ou uma coluna a mais: recusados", async () => {
    const b = await balcaoAberto();
    const o = await onlineEsperandoPix();
    const chave = await chaveDaRodada(o.rodadaId);
    const x = "1".repeat(64);
    const [, rid, instante] = chave.split(":");
    for (const ataque of [
      sql`INSERT INTO estoque_movimento (tipo, motivo, autor_id, chave, assinatura, origem_tipo, origem_id) VALUES ('consumo', 'venda', ${autor}, ${`pedido_rodada:${rid}:${BigInt(instante!) + 1n}`}, ${x}, 'pedido', ${String(o.pedidoId)})`,
      sql`INSERT INTO estoque_movimento (tipo, motivo, autor_id, chave, assinatura, origem_tipo, origem_id) VALUES ('consumo', 'venda', ${autor}, ${chave}, ${x}, 'pedido', ${String(b.pedidoId)})`,
      sql`INSERT INTO estoque_movimento (tipo, motivo, autor_id, chave, assinatura, origem_tipo, origem_id) VALUES ('consumo', 'perda', ${autor}, ${chave}, ${x}, 'pedido', ${String(o.pedidoId)})`,
      sql`INSERT INTO estoque_movimento (tipo, motivo, autor_id, chave, assinatura, origem_tipo, origem_id) VALUES ('consumo', 'venda', ${atendente.usuarioId}, ${chave}, ${x}, 'pedido', ${String(o.pedidoId)})`,
      sql`INSERT INTO estoque_movimento (tipo, motivo, autor_id, chave, assinatura, origem_tipo, origem_id, observacao) VALUES ('consumo', 'venda', ${autor}, ${chave}, ${x}, 'pedido', ${String(o.pedidoId)}, 'x')`,
      sql`INSERT INTO estoque_movimento (tipo, motivo, autor_id, chave, assinatura, origem_tipo, origem_id) VALUES ('consumo', 'venda', ${autor}, ${chave}, NULL, 'pedido', ${String(o.pedidoId)})`,
      sql`INSERT INTO estoque_movimento (tipo, motivo, autor_id, chave, assinatura, origem_tipo, origem_id) VALUES ('consumo', 'venda', ${autor}, NULL, ${x}, 'pedido', ${String(o.pedidoId)})`,
    ])
      await recusado(ataque.execute(loja), SO_A_BAIXA);
    // E a rodada do balcão também com a origem do próprio pedido online.
    await recusado(plantarBaixa(loja, await chaveDaRodada(b.rodadaId), x, o.pedidoId), SO_A_BAIXA);
    await encerrarPelaLoja(o);
  });
});

describe("o estoque que a loja inventava (A5 e A6 da sondagem)", () => {
  it("uma entrada inventada, com linha, item e saldo que batem entre si: recusada; o estoque não muda", async () => {
    const antes = await carneAgora();
    const lote = await loteDaCarne();
    await recusado(
      loja.transaction().execute(async (trx) => {
        const m = (await sql<{ id: string }>`INSERT INTO estoque_movimento (tipo, motivo, autor_id) VALUES ('entrada', 'compra', ${autor}) RETURNING id`.execute(trx)).rows[0]!.id;
        await sql`INSERT INTO estoque_movimento_linha (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade, automatica) VALUES (${m}, ${itemDaCarne}, ${lote}, 'cozinha', 'em_uso', false, 1000, false)`.execute(trx);
      }),
      SO_A_BAIXA,
    );
    expect(await carneAgora()).toBe(antes);
  });

  it("o saldo e o total do item mudados direto: recusados", async () => {
    const lote = await loteDaCarne();
    await recusado(sql`UPDATE estoque_saldo SET quantidade = quantidade + 5 WHERE lote_id = ${lote} AND area = 'cozinha' AND local = 'em_uso' AND NOT bloqueado`.execute(loja), SO_O_SALDO);
    await recusado(sql`UPDATE estoque_saldo SET quantidade = quantidade - 5 WHERE lote_id = ${lote} AND area = 'cozinha' AND local = 'em_uso' AND NOT bloqueado`.execute(loja), SO_O_SALDO);
    await recusado(sql`INSERT INTO estoque_saldo (lote_id, area, local, bloqueado, item_id, quantidade) VALUES (${lote}, 'bebidas_salao', 'em_uso', false, ${itemDaCarne}, 700)`.execute(loja), SO_O_SALDO);
    await recusado(sql`UPDATE estoque_item SET quantidade = quantidade + 5 WHERE id = ${itemDaCarne}`.execute(loja), SO_O_TOTAL);
    await recusado(sql`UPDATE estoque_item SET valor_centavos = 1 WHERE id = ${itemDaCarne}`.execute(loja), SO_O_TOTAL);
    await recusado(sql`UPDATE estoque_item SET ultimo_custo_centavos = 1, ultimo_custo_quantidade = 1 WHERE id = ${itemDaCarne}`.execute(loja), SO_O_TOTAL);
  });

  it("linha e item numa baixa que não é desta transação (a do balcão já enviada): recusados", async () => {
    const b = await balcaoAberto();
    await enviarRodada(db, atendente, b);
    const m = (await rodada(b.rodadaId)).movimento!;
    const lote = await loteDaCarne();
    await recusado(sql`INSERT INTO estoque_movimento_linha (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade, automatica) VALUES (${m}, ${itemDaCarne}, ${lote}, 'cozinha', 'em_uso', false, -1, false)`.execute(loja), SO_A_LINHA);
    await recusado(
      sql`INSERT INTO estoque_movimento_item (movimento_id, item_id, quantidade, valor_centavos, quantidade_depois, valor_depois, faltou, custo_estimado) VALUES (${m}, ${itemDaCarne}, -1, 0, 0, 0, 0, false)`.execute(loja),
      SO_O_ITEM,
    );
  });

  it("linha e item na baixa de outro pedido online (o Pix confirmado pelo worker, com o autor técnico da loja): recusados", async () => {
    const o = await onlineEsperandoPix();
    await pix.pagar(o.txid);
    await workerConfere();
    const m = (await rodada(o.rodadaId)).movimento!;
    const lote = await loteDaCarne();
    // A baixa é da loja (o mesmo autor técnico, um pedido online dela), mas de outra transação.
    expect((await sql<{ por_loja: boolean }>`SELECT autor_id = ${autor} AS por_loja FROM estoque_movimento WHERE id = ${m}::bigint`.execute(db)).rows[0]!.por_loja).toBe(true);
    await recusado(sql`INSERT INTO estoque_movimento_linha (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade, automatica) VALUES (${m}, ${itemDaCarne}, ${lote}, 'cozinha', 'em_uso', false, -1, false)`.execute(loja), SO_A_LINHA);
    await recusado(
      sql`INSERT INTO estoque_movimento_item (movimento_id, item_id, quantidade, valor_centavos, quantidade_depois, valor_depois, faltou, custo_estimado) VALUES (${m}, ${itemDaCarne}, -1, 0, 0, 0, 0, false)`.execute(loja),
      SO_O_ITEM,
    );
  });

  it("dentro da baixa da própria loja: a linha que entra no em uso sem a passagem, a do guardado sem voltar e o lote de outro item são recusados", async () => {
    // A transação de um ataque montado à mão (sem o código): a baixa de um pedido online aberto agora, a linha e o envio.
    const o = await onlineEsperandoPix();
    const lote = await loteDaCarne();
    const guardado = await loteDaCarne("guardado");
    const outroItem = (
      await sql<{ lote_id: number }>`SELECT s.lote_id FROM estoque_saldo s WHERE s.item_id <> ${itemDaCarne} AND s.quantidade > 0 ORDER BY s.lote_id LIMIT 1`.execute(db)
    ).rows[0]?.lote_id;
    const comBaixa = (linha: (m: string) => ReturnType<typeof sql>) =>
      loja.transaction().execute(async (trx) => {
        const m = (await plantarBaixa(trx, await chaveDaRodada(o.rodadaId), "2".repeat(64), o.pedidoId)).rows[0]!.id;
        await linha(m).execute(trx);
      });
    await recusado(comBaixa((m) => sql`INSERT INTO estoque_movimento_linha (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade, automatica) VALUES (${m}, ${itemDaCarne}, ${lote}, 'cozinha', 'em_uso', false, 1000, false)`), SO_A_LINHA);
    await recusado(comBaixa((m) => sql`INSERT INTO estoque_movimento_linha (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade, automatica) VALUES (${m}, ${itemDaCarne}, ${lote}, 'cozinha', 'guardado', false, 1000, true)`), SO_A_LINHA);
    await recusado(comBaixa((m) => sql`INSERT INTO estoque_movimento_linha (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade, automatica) VALUES (${m}, ${itemDaCarne}, ${lote}, 'cozinha', 'em_uso', true, -1, false)`), SO_A_LINHA);
    if (outroItem !== undefined)
      await recusado(comBaixa((m) => sql`INSERT INTO estoque_movimento_linha (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade, automatica) VALUES (${m}, ${itemDaCarne}, ${outroItem}, 'cozinha', 'em_uso', false, -1, false)`), SO_A_LINHA);
    await recusado(
      comBaixa((m) => sql`INSERT INTO estoque_movimento_item (movimento_id, item_id, quantidade, valor_centavos, quantidade_depois, valor_depois, faltou, custo_estimado) VALUES (${m}, ${itemDaCarne}, 5, 0, 0, 0, 0, false)`),
      SO_O_ITEM,
    );
    // A passagem do guardado para o em uso que não fecha em zero (entra mais do que saiu): recusada no fim. Com a rodada marcada
    // como enviada na mesma transação, a baixa fica ligada a ela e a primeira recusa do fim é a da passagem.
    await recusado(
      loja.transaction().execute(async (trx) => {
        const m = (await plantarBaixa(trx, await chaveDaRodada(o.rodadaId), "3".repeat(64), o.pedidoId)).rows[0]!.id;
        await sql`INSERT INTO estoque_movimento_linha (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade, automatica) VALUES (${m}, ${itemDaCarne}, ${guardado}, 'cozinha', 'em_uso', false, 1000, true)`.execute(trx);
        await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${autor}, enviada_em = clock_timestamp(), movimento_id = ${m}::bigint WHERE id = ${o.rodadaId}`.execute(trx);
      }),
      PASSAGEM,
    );
    await encerrarPelaLoja(o);
  });
});

describe("uma linha a mais na baixa (revisão do PR 760, L3)", () => {
  it("-7 g de carne sem mexer no saldo, sem o item do movimento, com o item errado ou sem o total do item: recusados no fim", async () => {
    // O ataque montado à mão (sem o código): a baixa do próprio pedido online, a linha a mais e a rodada marcada como enviada
    // com a baixa, para a primeira recusa do fim ser a da linha.
    const o = await onlineEsperandoPix();
    const lote = await loteDaCarne();
    const total = await carneAgora();
    const ataque = (partes: { saldo?: boolean; item?: string; total?: boolean }) =>
      loja.transaction().execute(async (trx) => {
        const m = (await plantarBaixa(trx, await chaveDaRodada(o.rodadaId), "4".repeat(64), o.pedidoId)).rows[0]!.id;
        await sql`INSERT INTO estoque_movimento_linha (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade, automatica) VALUES (${m}, ${itemDaCarne}, ${lote}, 'cozinha', 'em_uso', false, -7, false)`.execute(trx);
        if (partes.saldo) await sql`UPDATE estoque_saldo SET quantidade = quantidade - 7 WHERE lote_id = ${lote} AND area = 'cozinha' AND local = 'em_uso' AND NOT bloqueado`.execute(trx);
        if (partes.item)
          await sql`INSERT INTO estoque_movimento_item (movimento_id, item_id, quantidade, valor_centavos, quantidade_depois, valor_depois, faltou, custo_estimado)
            VALUES (${m}, ${itemDaCarne}, ${partes.item}::numeric, 0, ${total}::numeric + ${partes.item}::numeric, (SELECT valor_centavos FROM estoque_item WHERE id = ${itemDaCarne}), 0, false)`.execute(trx);
        if (partes.total)
          await sql`UPDATE estoque_item SET quantidade = quantidade - 7 WHERE id = ${itemDaCarne}`.execute(trx);
        await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${autor}, enviada_em = clock_timestamp(), movimento_id = ${m}::bigint WHERE id = ${o.rodadaId}`.execute(trx);
      });
    await recusado(ataque({}), LINHA_COM_O_RESTO);
    // Só o saldo fora (o item do movimento certo, o total do item sem mudar): a soma das linhas do pedaço não bate.
    await recusado(ataque({ item: "-7" }), LINHA_COM_O_RESTO);
    await recusado(ataque({ saldo: true }), LINHA_COM_O_RESTO);
    await recusado(ataque({ saldo: true, item: "-1" }), LINHA_COM_O_RESTO);
    await recusado(ataque({ saldo: true, item: "-7" }), LINHA_COM_O_RESTO);
    expect(await carneAgora()).toBe(total);
    await encerrarPelaLoja(o);
  });
});

describe("a reserva", () => {
  it("a reserva da rodada do balcão: recusada; o atendente continua lançando e envia com UMA baixa", async () => {
    const b = await balcaoAberto();
    await recusado(
      loja.transaction().execute(async (trx) => {
        const id = (await sql<{ id: number }>`INSERT INTO estoque_reserva (rodada_id, expira_em, por) VALUES (${b.rodadaId}, clock_timestamp() + interval '59 minutes', ${autor}) RETURNING id`.execute(trx)).rows[0]!.id;
        await sql`INSERT INTO estoque_reserva_linha (reserva_id, item_id, area, quantidade) VALUES (${id}, ${itemDaCarne}, 'cozinha', 400000)`.execute(trx);
      }),
      SO_RESERVA,
    );
    await lancarItem(db, atendente, { pedidoId: b.pedidoId, produtoId: burger, quantidade: 1 });
    const antes = await carneAgora();
    await enviarRodada(db, atendente, b);
    expect(await carneAgora()).toBe(menos(antes, 2 * POR_BURGER));
  });

  it("a reserva de um pedido online de antes (de outro cliente) e a linha numa reserva alheia: recusadas", async () => {
    const o = await onlineEsperandoPix();
    await recusado(sql`INSERT INTO estoque_reserva (rodada_id, expira_em, por) VALUES (${o.rodadaId}, clock_timestamp() + interval '59 minutes', ${autor})`.execute(loja), SO_RESERVA);
    await recusado(sql`INSERT INTO estoque_reserva_linha (reserva_id, item_id, area, quantidade) VALUES (${o.reservaId}, ${itemDaCarne}, 'bebidas_salao', 400000)`.execute(loja), SO_LINHA_DA_RESERVA);
    await encerrarPelaLoja(o);
  });

  it("soltar ou converter a reserva do Pix de outro cliente: recusado; o Pix pago dele vai para a cozinha com a reserva convertida", async () => {
    const o = await onlineEsperandoPix();
    await recusado(sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) VALUES (${o.reservaId}, 'solta', ${autor})`.execute(loja), SOLTA_ENCERRADA);
    const qualquer = (await sql<{ id: string }>`SELECT max(id)::text AS id FROM estoque_movimento`.execute(db)).rows[0]!.id;
    await recusado(sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por, movimento_id) VALUES (${o.reservaId}, 'convertida', ${autor}, ${qualquer}::bigint)`.execute(loja), SO_SOLTA);
    await recusado(sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) VALUES (${o.reservaId}, 'solta', ${atendente.usuarioId})`.execute(loja), SO_SOLTA);
    // Convertida sem baixa (o caminho da rodada sem ficha), sem o envio: recusada no fim.
    await recusado(sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) VALUES (${o.reservaId}, 'convertida', ${autor})`.execute(loja), CONVERTE_NO_ENVIO);
    // A reserva do balcão (feita pela gestão) também não é solta pela loja.
    const b = await balcaoAberto();
    const rb = (
      await sql<{ id: number }>`INSERT INTO estoque_reserva (rodada_id, expira_em, por) VALUES (${b.rodadaId}, clock_timestamp() + interval '10 minutes', ${atendente.usuarioId}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    await recusado(sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) VALUES (${rb}, 'solta', ${autor})`.execute(loja), SO_SOLTA);
    await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) VALUES (${rb}, 'solta', ${atendente.usuarioId})`.execute(db);
    const antes = await carneAgora();
    await pix.pagar(o.txid);
    await workerConfere();
    expect(await rodada(o.rodadaId)).toMatchObject({ estado: "enviada", tickets: 1, linhas: 1 });
    expect(await carneAgora()).toBe(menos(antes, POR_BURGER));
    expect((await sql<{ situacao: string }>`SELECT situacao FROM estoque_reserva_fim WHERE reserva_id = ${o.reservaId}`.execute(db)).rows).toEqual([{ situacao: "convertida" }]);
  });
});

describe("os caminhos verdadeiros da loja continuam", () => {
  it("o pagar na entrega pela loja: a rodada vai para a cozinha com UMA baixa pela ficha (do em uso)", async () => {
    const antes = await carneAgora();
    const p = await naEntregaPelaLoja();
    expect(await rodada(p.rodadaId)).toMatchObject({ estado: "enviada", tickets: 1, linhas: 1 });
    expect(await carneAgora()).toBe(menos(antes, POR_BURGER));
    expect(await baixasDoPedido(p.pedidoId)).toBe(1);
    // A reserva do "Pagar" foi convertida na baixa, pela própria loja.
    expect(
      (await sql<{ situacao: string; por_loja: boolean }>`SELECT f.situacao, f.por = ${autor} AS por_loja FROM estoque_reserva_fim f JOIN estoque_reserva x ON x.id = f.reserva_id
        WHERE x.rodada_id = ${p.rodadaId}`.execute(db)).rows,
    ).toEqual([{ situacao: "convertida", por_loja: true }]);
  });

  it("o pagar na entrega pela loja usando o guardado: a passagem automática e a saída passam, e o guardado cai 100 g", async () => {
    const guardado = async () =>
      (await sql<{ q: string }>`SELECT coalesce(sum(quantidade), 0)::text AS q FROM estoque_saldo WHERE item_id = ${itemDoQueijo} AND local = 'guardado'`.execute(db)).rows[0]!.q;
    const antes = await guardado();
    const p = await naEntregaPelaLoja(queijoQuente);
    const r = await rodada(p.rodadaId);
    // A passagem (sai do guardado, entra no em uso) e a saída do em uso: três linhas, duas automáticas.
    expect(r).toMatchObject({ estado: "enviada", tickets: 1, linhas: 3 });
    expect(
      (await sql<{ local: string; q: string; automatica: boolean }>`SELECT local, quantidade::text AS q, automatica FROM estoque_movimento_linha
        WHERE movimento_id = ${r.movimento!}::bigint ORDER BY id`.execute(db)).rows,
    ).toEqual([
      { local: "guardado", q: "-100.0000", automatica: true },
      { local: "em_uso", q: "100.0000", automatica: true },
      { local: "em_uso", q: "-100.0000", automatica: false },
    ]);
    expect(await guardado()).toBe(menos(antes, 100));
    expect(await baixasDoPedido(p.pedidoId)).toBe(1);
  });

  it("o Pix: a loja reserva no 'Pagar'; encerrado sem pagamento pela loja, a reserva é solta (pela loja) e nada baixa", async () => {
    const antes = await carneAgora();
    const o = await onlineEsperandoPix();
    expect(await encerrarPelaLoja(o)).toBe(true);
    expect((await sql<{ situacao: string }>`SELECT situacao FROM estoque_reserva_fim WHERE reserva_id = ${o.reservaId}`.execute(db)).rows).toEqual([{ situacao: "solta" }]);
    expect(await carneAgora()).toBe(antes);
    expect(await baixasDoPedido(o.pedidoId)).toBe(0);
  });
});
