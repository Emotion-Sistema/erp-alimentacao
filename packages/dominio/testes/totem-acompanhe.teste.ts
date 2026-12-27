/**
 * O QR do "Acompanhe" na tela final do totem (decisão 0076, adendo do totem, H1 a H7; migração 0170), contra PostgreSQL real com os
 * papéis de verdade (o totem como `erp_totem`, a loja como `erp_loja`, o aviso do Pix pela gestão como `erp_app`). Só dados
 * fictícios e a chave de mentira dos testes (nunca uma chave de verdade). Cobre:
 *  - o link da cobrança PAGA do próprio totem abre a página da loja com a senha do pedido, só com os campos da lista fechada;
 *  - é o MESMO link da gestão (`linkDoAcompanhe`) e o mesmo em dez pedidos ao mesmo tempo (um sal só no banco);
 *  - outro totem, a cobrança ainda esperando o Pix, número inventado, sem a chave, com outra chave, totem revogado e o link vencido
 *    (2 h depois do fim): nenhum link;
 *  - a chave sozinha não abre nada: sem o sal, o segredo não sai, e o papel do totem não lê `pedido_acompanhe`;
 *  - o banco recusa sal ou resumo tortos; só o totem executa a função.
 */
import { createHash, createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  acompanhePublico,
  CAMPOS_DO_ACOMPANHE,
  cadastrarTotem,
  chaveDoAcompanhe,
  hashToken,
  linkDoAcompanhe,
  linkDoAcompanheNoTotem,
  pagarNoTotem,
  parearTotem,
  ProvedorPixSimulado,
  registrarEntrada,
  revogarTotem,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  segredoDoAcompanhe,
  senhaDoPedido,
  tratarAvisoPix,
  type Ator,
  type TotemNoServidor,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, bancoDoTotem, prepararDados, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let lojaDb: Banco;
let totemDb: Banco;
let gestaoDb: Banco;
let gerente: Ator;
let cat: number;
let chapa: number;
let pix: ProvedorPixSimulado;
let pixDoTotem: ProvedorPixSimulado;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
let ips = 0;
const ip = () => `10.91.${(ips >> 8) & 255}.${ips++ & 255}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const negado = /permission denied|permissão negada/;
/** A chave do uso nos testes (a de mentira do código: nunca uma de verdade). */
const chave = () => chaveDoAcompanhe({ NODE_ENV: "test" })!;
/** Outra chave de mentira (a do cofre "trocada"), tirada de um texto fixo do teste. */
const outraChave = () => createHmac("sha256", createHash("sha256").update("outra-chave-de-teste-do-acompanhe").digest()).update("erp:acompanhe-link", "utf8").digest();

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  lojaDb = await bancoDaLoja(db);
  totemDb = await bancoDoTotem(db);
  gestaoDb = await bancoDoPapel(db, "erp_app");
  gerente = await atorDoCargo(db, "gerente_geral");
  cat = (await salvarCategoria(db, gerente, { nome: nome("Categoria Acomp") })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: nome("Chapa Acomp"), area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  pix = new ProvedorPixSimulado(db);
  pixDoTotem = new ProvedorPixSimulado(totemDb);
}, 120_000);
afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  for (const b of [gestaoDb, totemDb, lojaDb]) await b?.destroy();
  await db?.destroy();
});

async function novoTotem(): Promise<TotemNoServidor> {
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gerente, { nome: nome("Totem Acomp") });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: ip() });
  return { ...r.totem, tokenResumo: hashToken(r.token) };
}
async function prato(): Promise<number> {
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne Acomp"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "100", local: "em_uso", valorCentavos: 1000 }] });
  const id = (await salvarProduto(db, gerente, { nome: nome("Burger Acomp"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  return id;
}
/** Um pedido do totem pelo "Pagar" de verdade; `pagar`: o Pix confirmado pela gestão (a senha nasce). */
async function pedidoDoTotem(t: TotemNoServidor, { pagar = true } = {}) {
  const cob = await pagarNoTotem(totemDb, t, { chave: `acomp-${randomUUID()}`, modo: "levar", itens: [{ produtoId: await prato(), quantidade: 1 }], nome: "Ana Souza", totalVistoCentavos: 2500 }, pixDoTotem);
  const x = (await sql<{ pedido: number; txid: string }>`SELECT o.pedido_id AS pedido, lp.txid FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${cob.cobrancaId}`.execute(db)).rows[0]!;
  if (pagar) {
    const { aviso } = await pix.pagar(x.txid);
    expect((await tratarAvisoPix(gestaoDb, pix, aviso)).resultados).toEqual(["pago"]);
  }
  return { cobrancaId: cob.cobrancaId, pedidoId: x.pedido };
}

describe("o link do Acompanhe pelo totem (decisão 0076, adendo do totem)", () => {
  it("cobrança paga do próprio totem: o link abre a página da loja com a senha, só com os campos da lista fechada", async () => {
    const t = await novoTotem();
    const p = await pedidoDoTotem(t);
    const segredo = await linkDoAcompanheNoTotem(totemDb, t, p.cobrancaId, chave());
    expect(segredo).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const pagina = await acompanhePublico(lojaDb, segredo);
    expect(pagina).not.toBeNull();
    expect(pagina!.senha).toBe((await senhaDoPedido(db, p.pedidoId))!.texto);
    expect(Object.keys(pagina!).sort()).toEqual([...CAMPOS_DO_ACOMPANHE].sort());
    // Nada do pedido no link: nem nome, nem itens, nem valores.
    expect(JSON.stringify(pagina)).not.toMatch(/Ana|Burger|2500|25,00/);
    // No banco, só o sal e o resumo (nunca o segredo).
    const linha = (await sql<{ sal: Buffer; resumo: Buffer }>`SELECT sal, resumo FROM pedido_acompanhe WHERE pedido_id = ${p.pedidoId}`.execute(db)).rows[0]!;
    expect(linha.sal).toHaveLength(16);
    expect(linha.resumo).toHaveLength(32);
    expect(linha.resumo.toString("base64url")).not.toBe(segredo);
  });

  it("o mesmo link da gestão, e o mesmo em dez pedidos ao mesmo tempo (um sal só)", async () => {
    const t = await novoTotem();
    const p = await pedidoDoTotem(t);
    const r = await Promise.all(Array.from({ length: 10 }, () => linkDoAcompanheNoTotem(totemDb, t, p.cobrancaId, chave())));
    expect(new Set(r).size).toBe(1);
    expect(r[0]).not.toBeNull();
    expect(await linkDoAcompanhe(db, p.pedidoId, chave())).toBe(r[0]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_acompanhe WHERE pedido_id = ${p.pedidoId}`.execute(db)).rows[0]!.n).toBe(1);
    // A gestão deu primeiro, o totem pergunta depois: o mesmo.
    const q = await pedidoDoTotem(t);
    const daGestao = await linkDoAcompanhe(db, q.pedidoId, chave());
    expect(daGestao).not.toBeNull();
    expect(await linkDoAcompanheNoTotem(totemDb, t, q.cobrancaId, chave())).toBe(daGestao);
  });

  it("outro totem, esperando o Pix, número inventado, sem a chave, com outra chave, totem revogado e link vencido: nenhum link", async () => {
    const t = await novoTotem();
    const outro = await novoTotem();
    const p = await pedidoDoTotem(t);
    expect(await linkDoAcompanheNoTotem(totemDb, outro, p.cobrancaId, chave())).toBeNull();
    // O servidor do totem que diz "o totem t" com o token do outro: o banco segue o token.
    expect(await linkDoAcompanheNoTotem(totemDb, { ...t, tokenResumo: outro.tokenResumo }, p.cobrancaId, chave())).toBeNull();
    const esperando = await pedidoDoTotem(t, { pagar: false });
    expect(await linkDoAcompanheNoTotem(totemDb, t, esperando.cobrancaId, chave())).toBeNull();
    for (const x of [0, -1, 2_147_483_648, "1", null, 1.5]) expect(await linkDoAcompanheNoTotem(totemDb, t, x, chave())).toBeNull();
    expect(await linkDoAcompanheNoTotem(totemDb, t, p.cobrancaId, null)).toBeNull();
    // Nada foi gravado para esses pedidos (nem pelo outro totem, nem sem a chave).
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_acompanhe WHERE pedido_id IN (${p.pedidoId}, ${esperando.pedidoId})`.execute(db)).rows[0]!.n).toBe(0);
    // O link nasce com a chave certa; com a chave do cofre trocada, o refeito não abre e o totem não devolve.
    const certo = await linkDoAcompanheNoTotem(totemDb, t, p.cobrancaId, chave());
    expect(certo).not.toBeNull();
    expect(await linkDoAcompanheNoTotem(totemDb, t, p.cobrancaId, outraChave())).toBeNull();
    // Totem revogado: o token não acha mais o totem.
    const r = await novoTotem();
    const pr = await pedidoDoTotem(r);
    await revogarTotem(db, gerente, r.id);
    expect(await linkDoAcompanheNoTotem(totemDb, r, pr.cobrancaId, chave())).toBeNull();
    // Vencido: o pedido acabou há mais de 2 h (D8).
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${p.pedidoId}, 'fechado', ${gerente.usuarioId})
        ON CONFLICT (pedido_id) DO UPDATE SET situacao = 'fechado'`.execute(trx);
      await sql`UPDATE pedido_fim SET em = now() - interval '3 hours' WHERE pedido_id = ${p.pedidoId}`.execute(trx);
    });
    expect(await linkDoAcompanheNoTotem(totemDb, t, p.cobrancaId, chave())).toBeNull();
    expect(await acompanhePublico(lojaDb, certo)).toBeNull();
  });

  it("com a senha do dia, mas a cobrança que não está paga (estornada depois): nenhum link pelo totem", async () => {
    const t = await novoTotem();
    const p = await pedidoDoTotem(t);
    expect(await senhaDoPedido(db, p.pedidoId)).not.toBeNull();
    // A cobrança vira estornada depois de paga (o pedido continua com a senha do dia): só a condição "paga" da 0170 segura.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE loja_pagamento SET estado = 'estornado', encerrado_em = coalesce(encerrado_em, now()), motivo = coalesce(motivo, 'Teste do Acompanhe')
        WHERE id = ${p.cobrancaId}`.execute(trx);
    });
    expect(await linkDoAcompanheNoTotem(totemDb, t, p.cobrancaId, chave())).toBeNull();
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_acompanhe WHERE pedido_id = ${p.pedidoId}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("a chave sozinha não abre nada: sem o sal o segredo não sai, e o papel do totem não lê o sal", async () => {
    const t = await novoTotem();
    const p = await pedidoDoTotem(t);
    const certo = (await linkDoAcompanheNoTotem(totemDb, t, p.cobrancaId, chave()))!;
    // Quem tem a chave e o número do pedido, mas não o sal: um sal inventado dá outro segredo, que não abre.
    const chutado = segredoDoAcompanhe(chave(), p.pedidoId, Buffer.alloc(16));
    expect(chutado).not.toBe(certo);
    expect(await acompanhePublico(lojaDb, chutado)).toBeNull();
    await expect(sql`SELECT sal FROM pedido_acompanhe LIMIT 1`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`SELECT numero FROM pedido_senha LIMIT 1`.execute(totemDb)).rejects.toThrow(negado);
  });

  it("o banco recusa sal ou resumo tortos; só o totem executa a função", async () => {
    const t = await novoTotem();
    const p = await pedidoDoTotem(t);
    await expect(sql`SELECT * FROM totem_acompanhe_link(${t.tokenResumo}, ${p.cobrancaId}, ${Buffer.alloc(15)}, ${Buffer.alloc(32)})`.execute(totemDb)).rejects.toThrow(/16 bytes/);
    await expect(sql`SELECT * FROM totem_acompanhe_link(${t.tokenResumo}, ${p.cobrancaId}, ${Buffer.alloc(16)}, ${null})`.execute(totemDb)).rejects.toThrow(/16 bytes/);
    const pode = async (papel: string) =>
      (await sql<{ ok: boolean }>`SELECT has_function_privilege(${papel}, 'totem_acompanhe_link(text, integer, bytea, bytea)', 'EXECUTE') AS ok`.execute(db)).rows[0]!.ok;
    expect(await pode("erp_totem")).toBe(true);
    for (const papel of ["erp_app", "erp_worker", "erp_loja"]) expect(await pode(papel), papel).toBe(false);
    await expect(sql`SELECT * FROM totem_acompanhe_link('x', 1, null, null)`.execute(lojaDb)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM totem_acompanhe_link('x', 1, null, null)`.execute(gestaoDb)).rejects.toThrow(negado);
  });
});
