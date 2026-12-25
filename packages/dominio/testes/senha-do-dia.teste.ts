/**
 * Senha do dia por unidade (decisão 0066, item 9; migração 0123; PR T2b), contra PostgreSQL real, só dados fictícios:
 *  - 50 pedidos online pagos ao mesmo tempo (o aviso autêntico do banco simulado, em 10 conexões): 50 senhas distintas;
 *  - balcão enviado e Pix confirmado juntos, na mesma unidade: nenhuma senha repetida, nenhum número pulado;
 *  - transação desfeita (ROLLBACK e o ponto de retorno do envio online) não gasta senha (não pula número);
 *  - meia-noite no fuso da loja (America/Sao_Paulo) recomeça a contagem;
 *  - duas unidades não dividem senhas;
 *  - aviso repetido, envio repetido (reenvio) e a segunda rodada do pedido não mudam nem geram outra senha;
 *  - a senha aparece no ticket da cozinha (tela da produção) e no histórico (busca e linha do tempo);
 *  - o banco recusa gravar ou mudar a senha à mão (só o gatilho grava; o contador só avança de um em um).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  buscarPedidos,
  enviarRodada,
  lancarItem,
  linhaDoTempo,
  pagarPedidoOnline,
  painelDaProducao,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  senhaDoPedido,
  tratarAvisoPix,
  type Ator,
} from "../src/index";
import { textoDaSenha } from "../src/pedidos-comum";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let bancos: Banco[] = [];
let gerente: Ator;
let atendente: Ator;
let cat: number;
let chapa: number;
let prato: number;
let semFicha: number;
let pix: ProvedorPixSimulado;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const telefone = () => `329${String(10_000_000 + Math.floor(Math.random() * 89_999_999)).slice(0, 8)}`;
/** Pedidos deste arquivo que ficaram abertos (encerrados no fim: as telas leem os abertos da loja). */
const criados: number[] = [];

beforeAll(async () => {
  db = bancoDeTeste();
  bancos = Array.from({ length: 10 }, () => bancoDeTeste());
  await prepararDados(db);
  await abrirSempre(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: nome("Senha") })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: nome("Chapa senha"), area: "cozinha" })).id;
  prato = await pratoComFicha();
  // O do balcão: sem ficha (a loja física vende sem ficha; nada de estoque a travar).
  semFicha = (await salvarProduto(db, gerente, { nome: nome("Café senha"), categoriaId: cat, precoCentavos: 800, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  pix = new ProvedorPixSimulado(db);
});
afterAll(async () => {
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  if (criados.length)
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT p.id, 'cancelado', ${gerente.usuarioId} FROM pedido p WHERE p.id = ANY(${criados}::int[])
      ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  for (const b of bancos) await b.destroy();
  await db.destroy();
});

/**
 * Um prato com ficha (o delivery é rígido: só vende com ficha e saldo) e um ingrediente só dele, com estoque de sobra. Nos
 * testes de corrida, cada pedido tem o seu: a trava do saldo de um ingrediente comum enfileiraria os pagamentos antes da
 * senha e esconderia a disputa pela senha.
 */
async function pratoComFicha(): Promise<number> {
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne senha"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "em_uso", valorCentavos: 1000 }] });
  const id = (await salvarProduto(db, gerente, { nome: nome("Burger senha"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  return id;
}

/** Um pedido online por Pix, com a cobrança aguardando: o aviso assinado do banco simulado, pronto para tratar. */
async function pedidoOnline(produto = prato): Promise<{ pedidoId: number; aviso: Awaited<ReturnType<ProvedorPixSimulado["pagar"]>>["aviso"] }> {
  const chave = `senha-${randomUUID()}`;
  await pagarPedidoOnline(
    db,
    { chave, receber: "retirada", itens: [{ produtoId: produto, quantidade: 1 }], cliente: { nome: "Cliente Senha Teste", telefone: telefone() }, forma: "pix", totalVistoCentavos: 2500 },
    { contaId: null },
    pix,
  );
  const x = (
    await sql<{ pedido: number; txid: string }>`SELECT o.pedido_id AS pedido, lp.txid FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = ${chave}`.execute(db)
  ).rows[0]!;
  criados.push(x.pedido);
  const { aviso } = await pix.pagar(x.txid);
  return { pedidoId: x.pedido, aviso };
}

/** Um pedido de balcão com um item lançado (a rodada aberta). */
async function balcao(): Promise<{ pedidoId: number; rodadaId: number }> {
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Balcão" })).pedidoId;
  criados.push(pedidoId);
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: semFicha, quantidade: 1 });
  return { pedidoId, rodadaId };
}

const senhas = async (pedidos: number[]) =>
  (await sql<{ pedido_id: number; unidade_id: number; dia: string; numero: number }>`
    SELECT pedido_id, unidade_id, to_char(dia, 'YYYY-MM-DD') AS dia, numero FROM pedido_senha WHERE pedido_id = ANY(${pedidos}::int[]) ORDER BY numero`.execute(db)).rows;
const contador = async (unidadeId: number, dia: string) =>
  (await sql<{ ultima: number }>`SELECT ultima FROM pedido_senha_dia WHERE unidade_id = ${unidadeId} AND dia = ${dia}::date`.execute(db)).rows[0]?.ultima ?? 0;

/** Os números de um dia de uma unidade: sem repetição e sem buraco, de 1 até a última (o contador). */
async function semBuraco(unidadeId: number, dia: string) {
  const r = (await sql<{ numero: number }>`SELECT numero FROM pedido_senha WHERE unidade_id = ${unidadeId} AND dia = ${dia}::date ORDER BY numero`.execute(db)).rows.map((x) => x.numero);
  expect(r).toEqual(Array.from({ length: r.length }, (_, i) => i + 1));
  expect(await contador(unidadeId, dia)).toBe(r.length);
}

// ---------------------------------------------------------------- envios "à mão" (instante escolhido)

async function loja(): Promise<number> {
  return (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja senha")} FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
}
/**
 * Só no teste: um pedido de balcão enviado à produção num instante escolhido, gravado como o envio grava (a rodada aberta
 * com o item e o preço aplicado; depois enviada). O gatilho da senha é o mesmo do envio de verdade.
 */
async function enviadoEm(u: number, em: string, banco: Banco = db): Promise<number> {
  const autor = gerente.usuarioId;
  const p = (
    await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por, aberto_em) VALUES (${u}, 'balcao', 'Cliente Teste', 'loja', ${autor}, ${em}::timestamptz) RETURNING id`.execute(banco)
  ).rows[0]!.id;
  criados.push(p);
  const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em) VALUES (${p}, 1, ${autor}, ${em}::timestamptz) RETURNING id`.execute(banco)).rows[0]!.id;
  await sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por, lancado_em, unitario_centavos, total_centavos, preco)
    VALUES (${r}, ${prato}, 1, ${autor}, ${em}::timestamptz, 1000, 1000, '{}'::jsonb)`.execute(banco);
  await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${autor}, enviada_em = ${em}::timestamptz WHERE id = ${r}`.execute(banco);
  return p;
}

describe("única e à prova de corrida", () => {
  it("50 pedidos online pagos ao mesmo tempo (10 conexões): 50 senhas distintas, sem repetição nem buraco", async () => {
    const pedidos = [];
    for (let i = 0; i < 50; i++) pedidos.push(await pedidoOnline(await pratoComFicha()));
    const r = await Promise.allSettled(pedidos.map((x, i) => tratarAvisoPix(bancos[i % bancos.length]!, pix, x.aviso)));
    expect(r.filter((x) => x.status === "rejected").map((x) => String((x as PromiseRejectedResult).reason))).toEqual([]);
    expect(r.flatMap((x) => (x as PromiseFulfilledResult<{ resultados: string[] }>).value.resultados)).toEqual(Array(50).fill("pago"));
    const s = await senhas(pedidos.map((x) => x.pedidoId));
    expect(s).toHaveLength(50);
    expect(new Set(s.map((x) => x.numero)).size).toBe(50);
    // A mesma unidade e o mesmo dia: a contagem da unidade continua sem buraco (os pedidos dos outros testes também contam).
    expect(new Set(s.map((x) => `${x.unidade_id}|${x.dia}`)).size).toBe(1);
    await semBuraco(s[0]!.unidade_id, s[0]!.dia);
  }, 120_000);

  it("balcão enviado e Pix confirmado juntos na mesma unidade: nenhuma senha repetida", async () => {
    const online = [];
    for (let i = 0; i < 15; i++) online.push(await pedidoOnline(await pratoComFicha()));
    const noBalcao = [];
    for (let i = 0; i < 15; i++) noBalcao.push(await balcao());
    const r = await Promise.allSettled([
      ...online.map((x, i) => tratarAvisoPix(bancos[i % bancos.length]!, pix, x.aviso)),
      ...noBalcao.map((x, i) => enviarRodada(bancos[(i + 5) % bancos.length]!, atendente, x)),
    ]);
    expect(r.filter((x) => x.status === "rejected").map((x) => String((x as PromiseRejectedResult).reason))).toEqual([]);
    const s = await senhas([...online.map((x) => x.pedidoId), ...noBalcao.map((x) => x.pedidoId)]);
    expect(s).toHaveLength(30);
    expect(new Set(s.map((x) => x.numero)).size).toBe(30);
    await semBuraco(s[0]!.unidade_id, s[0]!.dia);
  }, 120_000);

  it("transação desfeita não gasta senha: ROLLBACK e o ponto de retorno do envio online (não pula número)", async () => {
    const u = await loja();
    const em = "2026-12-20T15:00:00Z";
    await enviadoEm(u, em);
    // Desfeita inteira.
    await db
      .transaction()
      .execute(async (trx) => {
        await enviadoEm(u, em, trx);
        throw new Error("desfaz");
      })
      .catch((e: unknown) => expect(String(e)).toContain("desfaz"));
    // Desfeita só até o ponto de retorno (como o envio online que faltou insumo), e a transação confirmada.
    const desfeito = await db.transaction().execute(async (trx) => {
      await sql`SAVEPOINT envio`.execute(trx);
      const p = await enviadoEm(u, em, trx);
      await sql`ROLLBACK TO SAVEPOINT envio`.execute(trx);
      return p;
    });
    expect((await sql`SELECT 1 FROM pedido WHERE id = ${desfeito}`.execute(db)).rows).toHaveLength(0);
    const depois = await enviadoEm(u, em);
    expect((await senhas([depois]))[0]!.numero).toBe(2);
    await semBuraco(u, "2026-12-20");
  });
});

describe("recomeça a cada dia, por unidade", () => {
  it("meia-noite no fuso da loja (America/Sao_Paulo) recomeça a contagem", async () => {
    const u = await loja();
    // 23h58 e 23h59 de sexta, 18/12, em São Paulo = 02h58 e 02h59 UTC de 19/12; 00h00 e 00h01 de sábado = 03h00 e 03h01 UTC.
    const a = await enviadoEm(u, "2026-12-19T02:58:00Z");
    const b = await enviadoEm(u, "2026-12-19T02:59:59.999Z");
    const c = await enviadoEm(u, "2026-12-19T03:00:00Z");
    const d = await enviadoEm(u, "2026-12-19T03:01:00Z");
    const s = new Map((await senhas([a, b, c, d])).map((x) => [x.pedido_id, x]));
    expect([a, b, c, d].map((p) => `${s.get(p)!.dia} ${s.get(p)!.numero}`)).toEqual(["2026-12-18 1", "2026-12-18 2", "2026-12-19 1", "2026-12-19 2"]);
    expect(await contador(u, "2026-12-18")).toBe(2);
    expect(await contador(u, "2026-12-19")).toBe(2);
  });

  it("duas unidades no mesmo dia não dividem senhas: cada uma conta a sua", async () => {
    const u1 = await loja();
    const u2 = await loja();
    const em = "2026-12-21T16:00:00Z";
    const ordem = [u1, u2, u1, u1, u2];
    const pedidos = [];
    for (const u of ordem) pedidos.push(await enviadoEm(u, em));
    const s = new Map((await senhas(pedidos)).map((x) => [x.pedido_id, x]));
    expect(pedidos.map((p) => `${s.get(p)!.unidade_id === u1 ? "u1" : "u2"} ${s.get(p)!.numero}`)).toEqual(["u1 1", "u2 1", "u1 2", "u1 3", "u2 2"]);
  });

  it("as duas unidades ao mesmo tempo (20 envios em paralelo): cada uma de 1 a 10", async () => {
    const u1 = await loja();
    const u2 = await loja();
    const em = "2026-12-22T16:00:00Z";
    const r = await Promise.all(Array.from({ length: 20 }, (_, i) => enviadoEm(i % 2 ? u2 : u1, em, bancos[i % bancos.length]!)));
    expect((await senhas(r)).length).toBe(20);
    await semBuraco(u1, "2026-12-22");
    await semBuraco(u2, "2026-12-22");
    expect(await contador(u1, "2026-12-22")).toBe(10);
  });
});

describe("uma vez por pedido", () => {
  it("aviso repetido do provedor (simultâneo e depois) não muda a senha nem gera outra", async () => {
    const x = await pedidoOnline();
    await tratarAvisoPix(db, pix, x.aviso);
    const antes = await senhaDoPedido(db, x.pedidoId);
    expect(antes).not.toBeNull();
    const ultima = await contador((await senhas([x.pedidoId]))[0]!.unidade_id, antes!.dia);
    await Promise.all(Array.from({ length: 5 }, (_, i) => tratarAvisoPix(bancos[i]!, pix, x.aviso)));
    await tratarAvisoPix(db, pix, x.aviso);
    expect(await senhaDoPedido(db, x.pedidoId)).toEqual(antes);
    expect(await senhas([x.pedidoId])).toHaveLength(1);
    // Nenhum número gasto pelo aviso repetido.
    expect(await contador((await senhas([x.pedidoId]))[0]!.unidade_id, antes!.dia)).toBe(ultima);
  });

  it("reenvio da mesma rodada (toque duplo, aparelho que reenvia) e a segunda rodada do pedido não mudam a senha", async () => {
    const b = await balcao();
    await enviarRodada(db, atendente, b);
    const antes = await senhaDoPedido(db, b.pedidoId);
    expect(antes?.texto).toMatch(/^\d{3,}$/);
    const r = await Promise.all([enviarRodada(bancos[0]!, atendente, b), enviarRodada(bancos[1]!, atendente, b), enviarRodada(db, atendente, b)]);
    expect(r.every((x) => x.repetido)).toBe(true);
    // A segunda rodada (mais um item para o mesmo pedido): outra baixa e outro ticket, a MESMA senha.
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId: b.pedidoId, produtoId: semFicha, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId: b.pedidoId, rodadaId });
    expect(await senhaDoPedido(db, b.pedidoId)).toEqual(antes);
    expect(await senhas([b.pedidoId])).toHaveLength(1);
  });

  it("antes do envio não há senha (rodada aberta)", async () => {
    const b = await balcao();
    expect(await senhaDoPedido(db, b.pedidoId)).toBeNull();
  });
});

describe("onde a senha aparece", () => {
  it("no ticket da cozinha (tela da produção) e no histórico (busca e linha do tempo), a mesma", async () => {
    const b = await balcao();
    await enviarRodada(db, atendente, b);
    const s = (await senhaDoPedido(db, b.pedidoId))!;
    const fila = await painelDaProducao(db, gerente);
    const cartoes = fila.cartoes.filter((c) => c.pedidoId === b.pedidoId);
    expect(cartoes.length).toBeGreaterThan(0);
    expect(cartoes.every((c) => c.senha === s.texto)).toBe(true);
    const busca = await buscarPedidos(db, gerente, { numero: b.pedidoId });
    expect(busca.pedidos[0]).toMatchObject({ id: b.pedidoId, senha: s.texto, canal: "balcao" });
    const linha = await linhaDoTempo(db, gerente, b.pedidoId);
    expect(linha.senha).toBe(s.texto);
    expect(linha.eventos.filter((e) => e.texto === `Senha do dia: ${s.texto}`)).toHaveLength(1);
  });

  it("o texto: três algarismos; de 1000 em diante, o número inteiro", () => {
    expect([1, 47, 999, 1000, 12345].map(textoDaSenha)).toEqual(["001", "047", "999", "1000", "12345"]);
  });
});

describe("só o banco grava", () => {
  it("gravar, mudar ou apagar a senha à mão é recusado; o contador só avança de um em um", async () => {
    const u = await loja();
    const p = await enviadoEm(u, "2026-12-23T16:00:00Z");
    const recusa = async (q: Promise<unknown>) => expect(q).rejects.toThrow();
    await recusa(sql`UPDATE pedido_senha SET numero = 99 WHERE pedido_id = ${p}`.execute(db));
    await recusa(sql`DELETE FROM pedido_senha WHERE pedido_id = ${p}`.execute(db));
    await recusa(sql`UPDATE pedido_senha_dia SET ultima = ultima + 2 WHERE unidade_id = ${u}`.execute(db));
    await recusa(sql`UPDATE pedido_senha_dia SET ultima = ultima - 1 WHERE unidade_id = ${u}`.execute(db));
    await recusa(sql`DELETE FROM pedido_senha_dia WHERE unidade_id = ${u}`.execute(db));
    // Uma senha repetida à mão (outro pedido, a rodada ainda aberta) bate na unicidade (unidade, dia, número).
    const q = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por) VALUES (${u}, 'balcao', 'Cliente Teste', 'loja', ${gerente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    criados.push(q);
    const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${q}, 1, ${gerente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    await expect(sql`INSERT INTO pedido_senha (pedido_id, unidade_id, dia, numero, rodada_id) VALUES (${q}, ${u}, '2026-12-23', 1, ${r})`.execute(db)).rejects.toThrow(/pedido_senha_unica/);
  });
});
