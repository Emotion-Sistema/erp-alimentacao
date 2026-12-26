/**
 * Totem T3b parte 2c: "repetir o último pedido" (decisão 0066; migração 0160; hipóteses H230 a H236). Contra o PostgreSQL de
 * verdade e com os papéis de verdade: o totem como `erp_totem`, o celular como `erp_loja`, a confirmação do Pix pela gestão
 * (`erp_app`). Cobre: só com a conta conectada e confirmada NESTE totem, só o pedido feito com a conta (a comanda da mesa com o
 * Clube não conta, H230) (outra conta, conta desligada, sem "Sou eu" e totem
 * errado: recusado ou só o da própria conta), sem pedido pago anterior, o último PAGO (o que espera o Pix não conta), sem
 * observação, sem valor e sem dado da conta na resposta, o item que saiu de venda (fora do cardápio e acabado), o preço que é
 * o de hoje no "Revisar", e quem pode chamar a função do banco. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  cadastrarTotem,
  confirmarContaNoTotem,
  conectarContaAoTotem,
  conferirEstoque,
  contaDaSessao,
  cancelarNoTotem,
  desconectarContaDoTotem,
  desconectarDoTotemPeloCelular,
  enviadorSimulado,
  entrarComCodigo,
  ErroDeRegra,
  hashToken,
  pagarNoTotem,
  parearTotem,
  pedirCodigoDeEntrada,
  processarDevolucoesOnline,
  ProvedorPixSimulado,
  qrDaContaNoTotem,
  registrarEntrada,
  REPETIR_SEM_CONTA,
  revisarNoTotem,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  tratarAvisoPix,
  ultimoPedidoNoTotem,
  VERSAO_DO_ACEITE,
  type Ator,
  type TotemNoServidor,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoTotem, pedidoPagoDeTeste, prepararDados, telefoneDeTeste, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let app: Banco;
let loja: Banco;
let totemDb: Banco;
let socio: Ator;
let pix: ProvedorPixSimulado;
let pixDoTotem: ProvedorPixSimulado;
let cat: number;
let chapa: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
let ips = 0;
const ip = () => `10.79.${(ips >> 8) & 255}.${ips++ & 255}`;
const REGRAS_DA_LOJA = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  totemDb = await bancoDoTotem(db);
  loja = await bancoDaLoja(db);
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", "-c role=erp_app -c plan_cache_mode=force_generic_plan");
  app = criarBanco(u.href, 5);
  socio = await atorDoCargo(db, "gerente_geral");
  cat = (await salvarCategoria(db, socio, { nome: `Totem repetir ${s}` })).id;
  chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa repetir ${s}`, area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  pix = new ProvedorPixSimulado(db);
  pixDoTotem = new ProvedorPixSimulado(totemDb);
});

const zerarCodigos = () => sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%' OR chave LIKE 'totem_conta:%'`.execute(db);
beforeEach(async () => {
  await zerarJanelaDoTotem(db);
  await zerarCodigos();
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await processarDevolucoesOnline(db, { pix, cartao: null }, { porVolta: 10_000 });
  for (const b of [app, loja, totemDb]) await b?.destroy();
  await db?.destroy();
});

type Totem = TotemNoServidor & { token: string; ref: string };
async function novoTotem(): Promise<Totem> {
  await zerarCodigos();
  const c = await cadastrarTotem(db, socio, { nome: nome("Totem") });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: ip() });
  const ref = (await sql<{ ref: string }>`SELECT ref FROM totem WHERE id = ${r.totem.id}`.execute(db)).rows[0]!.ref;
  return { ...r.totem, token: r.token, tokenResumo: hashToken(r.token), ref };
}
/** Uma conta da loja logada num celular (dados fictícios, sem o Clube: o repetir não depende dele). */
async function novaConta(nomeDaConta = `Joana Pereira ${s}`) {
  const email = `repetir.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: nomeDaConta, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
}
type Conta = Awaited<ReturnType<typeof novaConta>>;
async function conectar(t: Totem, c: Conta, { confirmar = true } = {}) {
  const qr = await qrDaContaNoTotem(totemDb, t.token);
  await conectarContaAoTotem(loja, c.segredo, { codigo: qr.codigo, totemRef: t.ref }, { ip: ip() });
  if (confirmar) await confirmarContaNoTotem(totemDb, t.token);
}
/** Um prato de R$ 25,90 na loja que gasta 1 g de um ingrediente com `emUso` g. */
async function prato(emUso = "100") {
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: emUso, local: "em_uso", valorCentavos: 1000 }] });
  const p = await salvarProduto(db, socio, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2590, precoDeliveryCentavos: 3000, tipoProducaoId: chapa, tempoPreparoMin: 10 });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: p.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  return p.id;
}
/** Paga no totem (com a conta conectada) e confirma o Pix pela gestão. `pagar: false`: o pedido fica esperando o Pix. */
async function pedidoPago(t: Totem, itens: { produtoId: number; quantidade: number; observacao?: string }[], { pagar = true, total = 0 } = {}) {
  const totalVistoCentavos = total || itens.reduce((x, i) => x + 2590 * i.quantidade, 0);
  const cob = await pagarNoTotem(totemDb, t, { chave: `totem-${randomUUID()}`, modo: "aqui", itens, nome: "Joana", totalVistoCentavos, comConta: true }, pixDoTotem);
  if (!pagar) return cob;
  const txid = (await sql<{ txid: string }>`SELECT txid FROM loja_pagamento WHERE id = ${cob.cobrancaId}`.execute(db)).rows[0]!.txid;
  const { aviso } = await pix.pagar(txid);
  await tratarAvisoPix(app, pix, aviso);
  return cob;
}
async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

describe("repetir o último pedido: só a conta conectada e confirmada neste totem", () => {
  it("sem pedido pago: lista vazia; o pedido que espera o Pix não conta", async () => {
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    expect(await ultimoPedidoNoTotem(totemDb, t)).toEqual({ itens: [] });
    const p = await prato();
    const q = await prato();
    const cob = await pedidoPago(t, [{ produtoId: p, quantidade: 1 }], { pagar: false });
    expect(await ultimoPedidoNoTotem(totemDb, t)).toEqual({ itens: [] });
    await cancelarNoTotem(totemDb, t, cob.cobrancaId, pixDoTotem);
    // Um pago e, depois, outro esperando o Pix: vale o pago.
    await pedidoPago(t, [{ produtoId: q, quantidade: 2 }]);
    const espera = await pedidoPago(t, [{ produtoId: p, quantidade: 1 }], { pagar: false });
    expect((await ultimoPedidoNoTotem(totemDb, t)).itens).toMatchObject([{ situacao: "entra", produtoId: q, quantidade: 2 }]);
    await cancelarNoTotem(totemDb, t, espera.cobrancaId, pixDoTotem);
  });

  it("o último pedido pago: produto, nome e quantidade, sem observação, sem valor e sem nada da conta", async () => {
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const a = await prato();
    const b = await prato();
    await pedidoPago(t, [{ produtoId: a, quantidade: 1 }]);
    await pedidoPago(t, [
      { produtoId: a, quantidade: 2, observacao: "Sem cebola, apto 302" },
      { produtoId: b, quantidade: 1 },
    ]);
    const r = await ultimoPedidoNoTotem(totemDb, t);
    expect(r.itens).toHaveLength(2);
    expect(r.itens[0]).toMatchObject({ situacao: "entra", produtoId: a, quantidade: 2 });
    expect(r.itens[1]).toMatchObject({ situacao: "entra", produtoId: b, quantidade: 1 });
    const texto = JSON.stringify(r);
    // Nada de valor, observação, conta, pedido, data, nome da pessoa ou telefone.
    expect(texto).not.toMatch(/centavos|preco|valor|observacao|apto|cebola|conta|pedidoId|Joana|Pereira|em"|20\d\d-/i);
    for (const i of r.itens) expect(Object.keys(i).sort()).toEqual(["detalhe", "nome", "produtoId", "quantidade", "situacao"]);
    // O próprio banco (o papel do totem chamando a função direto) só devolve produto, nome, quantidade e escolha.
    const doBanco = (await sql<{ r: Record<string, unknown>[] }>`SELECT totem_conta_ultimo_pedido(${t.tokenResumo}) AS r`.execute(totemDb)).rows[0]!.r;
    expect(doBanco.map((x) => Object.keys(x).sort())).toEqual([
      ["escolha", "nome", "produtoId", "quantidade"],
      ["escolha", "nome", "produtoId", "quantidade"],
    ]);
  });

  it("outra conta, conta desligada, sem \"Sou eu\" e totem errado: recusado (ou só o da própria conta)", async () => {
    const t1 = await novoTotem();
    const t2 = await novoTotem();
    const ana = await novaConta("Ana Fictícia");
    const bia = await novaConta("Bia Fictícia");
    const p = await prato();
    await conectar(t1, ana);
    await pedidoPago(t1, [{ produtoId: p, quantidade: 3 }]);
    // Outra conta, em outro totem: não vê o pedido da Ana.
    await conectar(t2, bia);
    expect(await ultimoPedidoNoTotem(totemDb, t2)).toEqual({ itens: [] });
    expect((await ultimoPedidoNoTotem(totemDb, t1)).itens).toMatchObject([{ produtoId: p, quantidade: 3 }]);
    // Totem errado: o token de um totem sem conta.
    const t3 = await novoTotem();
    expect((await erroDe(ultimoPedidoNoTotem(totemDb, t3))).message).toBe(REPETIR_SEM_CONTA);
    // O servidor do totem que diz o totem 1 com o token do 3: o banco segue o token (nada da Ana).
    expect((await erroDe(ultimoPedidoNoTotem(totemDb, { ...t1, tokenResumo: t3.tokenResumo }))).message).toBe(REPETIR_SEM_CONTA);
    // Conta desligada (Sair no totem): recusado.
    await desconectarContaDoTotem(totemDb, t1.token, { motivo: "sair" });
    expect((await erroDe(ultimoPedidoNoTotem(totemDb, t1))).codigo).toBe("conflito");
    // Conectou, mas ainda sem o "Sou eu": recusado (quem fotografou o QR na fila não vê o pedido de ninguém).
    await conectar(t1, ana, { confirmar: false });
    expect((await erroDe(ultimoPedidoNoTotem(totemDb, t1))).message).toBe(REPETIR_SEM_CONTA);
    await confirmarContaNoTotem(totemDb, t1.token);
    expect((await ultimoPedidoNoTotem(totemDb, t1)).itens).toHaveLength(1);
    // A conta que vai para outro totem sai deste.
    await desconectarContaDoTotem(totemDb, t2.token, { motivo: "sair" });
    await conectar(t2, ana);
    expect((await erroDe(ultimoPedidoNoTotem(totemDb, t1))).message).toBe(REPETIR_SEM_CONTA);
    expect((await ultimoPedidoNoTotem(totemDb, t2)).itens).toMatchObject([{ produtoId: p, quantidade: 3 }]);
    // "Desconectar do totem" pelo celular: recusado.
    await desconectarDoTotemPeloCelular(loja, ana.segredo);
    expect((await erroDe(ultimoPedidoNoTotem(totemDb, t2))).message).toBe(REPETIR_SEM_CONTA);
  });
});

describe("repetir o último pedido: só o que a pessoa pediu com a conta (H230)", () => {
  it("uma comanda de mesa com a conta do Clube, mais recente, fechada e paga, não conta: repete o do totem", async () => {
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const doTotem = await prato();
    const daMesa = await prato();
    await pedidoPago(t, [{ produtoId: doTotem, quantidade: 1 }]);
    // A comanda da mesa (pela gestão, com a conta do Clube), paga DEPOIS do pedido do totem, com um item enviado à cozinha.
    const comanda = await pedidoPagoDeTeste(db, c.contaId);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      const u = (await sql<{ usuario: number }>`SELECT aberto_por AS usuario FROM pedido WHERE id = ${comanda}`.execute(trx)).rows[0]!.usuario;
      const r = (
        await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, estado, criada_por, enviada_por, enviada_em)
          VALUES (${comanda}, 1, 'enviada', ${u}, ${u}, clock_timestamp()) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      await sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por) VALUES (${r}, ${daMesa}, 4, ${u})`.execute(trx);
      await sql`UPDATE pedido_pagamento SET em = clock_timestamp() + interval '1 minute' WHERE pedido_id = ${comanda}`.execute(trx);
    });
    expect((await ultimoPedidoNoTotem(totemDb, t)).itens).toMatchObject([{ situacao: "entra", produtoId: doTotem, quantidade: 1 }]);
  });
});

describe("repetir o último pedido: o servidor confere o que está à venda agora e o preço é o de hoje", () => {
  it("o que saiu do cardápio ou acabou não entra, com o motivo; o resto entra", async () => {
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const fica = await prato();
    const sai = await prato();
    // 1 g só: o pedido pago gasta tudo e o prato acaba.
    const acaba = await prato("1");
    await pedidoPago(t, [
      { produtoId: fica, quantidade: 1 },
      { produtoId: sai, quantidade: 1 },
      { produtoId: acaba, quantidade: 1 },
    ]);
    await sql`UPDATE produto SET ativo = false WHERE id = ${sai}`.execute(db);
    const r = await ultimoPedidoNoTotem(totemDb, t);
    expect(r.itens.map((i) => i.situacao)).toEqual(["entra", "nao_entra", "nao_entra"]);
    expect(r.itens[1]).toMatchObject({ situacao: "nao_entra", quantidade: 1, aviso: "Este produto não está mais no cardápio." });
    expect(r.itens[1]!.nome).toMatch(/^Burger /);
    expect(r.itens[2]).toMatchObject({ situacao: "nao_entra", aviso: "Acabou por hoje." });
    // Não vende no totem: também não entra.
    await sql`UPDATE produto SET vende_no_totem = false WHERE id = ${fica}`.execute(db);
    expect((await ultimoPedidoNoTotem(totemDb, t)).itens[0]).toMatchObject({ situacao: "nao_entra" });
  });

  it("o preço é o de hoje: a resposta não tem valor e o \"Revisar\" dos itens repetidos cobra o preço novo", async () => {
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const p = await prato();
    await pedidoPago(t, [{ produtoId: p, quantidade: 2 }]);
    await sql`UPDATE produto SET preco_centavos = 3100 WHERE id = ${p}`.execute(db);
    const r = await ultimoPedidoNoTotem(totemDb, t);
    const itens = r.itens.flatMap((i) => (i.situacao === "entra" ? [{ produtoId: i.produtoId, quantidade: i.quantidade }] : []));
    const rev = await revisarNoTotem(totemDb, t, { modo: "aqui", itens }, { pix: pixDoTotem });
    expect(rev.totalCentavos).toBe(6200);
    expect(rev.podePagar).toBe(true);
  });
});

describe("repetir o último pedido: quem chama a função do banco", () => {
  it("só o papel do totem executa; a gestão e a loja não", async () => {
    const pode = async (papel: string) => (await sql<{ ok: boolean }>`SELECT has_function_privilege(${papel}, 'totem_conta_ultimo_pedido(text)', 'EXECUTE') AS ok`.execute(db)).rows[0]!.ok;
    expect(await pode("erp_totem")).toBe(true);
    for (const papel of ["erp_app", "erp_worker", "erp_loja"]) expect(await pode(papel), papel).toBe(false);
    await expect(sql`SELECT totem_conta_ultimo_pedido('x')`.execute(app)).rejects.toThrow(/permission denied|permissão negada/);
    await expect(sql`SELECT totem_conta_ultimo_pedido('x')`.execute(loja)).rejects.toThrow(/permission denied|permissão negada/);
  });
});
