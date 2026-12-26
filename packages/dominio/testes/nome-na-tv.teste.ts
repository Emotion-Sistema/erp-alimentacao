/**
 * Nome na TV só por escolha (plano "senha para todo pedido", PR 3; decisão D7 do responsável, 26/12/2026; migração 0156), contra
 * PostgreSQL real, com os papéis de verdade (o totem pelo `erp_totem`, a loja online pelo `erp_loja`, a gestão pelo `erp_app`
 * e o aviso do Pix pela gestão), só dados fictícios:
 *  - padrão: sem o sim, a TV mostra só a senha (o nome fica para a equipe), no totem, no app e no balcão;
 *  - com o sim: só o primeiro nome, nunca o sobrenome (nem com espaços estranhos, tabulação ou nome comprido);
 *  - o sim é gravado só quando o pedido nasce: o totem e a loja adulterados (UPDATE direto, "Pagar" repetido com o sim) não
 *    ligam nem desligam o nome de outro pedido, nem do próprio depois de criado; a gestão também não;
 *  - o sim sem nome não vale (a gestão recusa; o totem grava "não"); na entrega do app não há TV ("não").
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  cadastrarTotem,
  enviarRodada,
  lancarItem,
  hashToken,
  pagarNoTotem,
  pagarPedidoOnline,
  parearTotem,
  ProvedorPixSimulado,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarProduto,
  salvarTipoDeProducao,
  senhaDoPedido,
  senhasDoDiaNoPainel,
  tratarAvisoPix,
  type Ator,
  type TotemNoServidor,
} from "../src/index";
import { primeiroNome } from "../src/loja-acompanhar-comum";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, bancoDoTotem, prepararDados, telefoneDeTeste, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let lojaDb: Banco;
let totemDb: Banco;
let gestaoDb: Banco;
let gerente: Ator;
let atendente: Ator;
let cafe: number;
let bairro: number;
let pix: ProvedorPixSimulado;
let pixDaLoja: ProvedorPixSimulado;
let pixDoTotem: ProvedorPixSimulado;
let totem: TotemNoServidor;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
let ips = 0;
const ip = () => `10.91.${(ips >> 8) & 255}.${ips++ & 255}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
/** Todos os pedidos deste arquivo (encerrados no fim: as telas e a TV leem os abertos da loja). */
const criados: number[] = [];

type Cobrado = { pedidoId: number; txid: string };

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  lojaDb = await bancoDaLoja(db);
  totemDb = await bancoDoTotem(db);
  gestaoDb = await bancoDoPapel(db, "erp_app");
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  const cat = (await salvarCategoria(db, gerente, { nome: nome("Categoria TV0156") })).id;
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: nome("Chapa TV0156"), area: "cozinha" })).id;
  cafe = (await salvarProduto(db, gerente, { nome: nome("Café TV0156"), categoriaId: cat, precoCentavos: 800, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  const nomeDoBairro = nome("Bairro TV0156");
  bairro = (await salvarBairroDaLojaOnline(db, gerente, { nome: nomeDoBairro, taxaCentavos: 500, minutosEntrega: 15 })).bairros.find((x) => x.nome === nomeDoBairro)!.id;
  pix = new ProvedorPixSimulado(db);
  pixDaLoja = new ProvedorPixSimulado(lojaDb);
  pixDoTotem = new ProvedorPixSimulado(totemDb);
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gerente, { nome: nome("Totem TV0156") });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: ip() });
  totem = { ...r.totem, tokenResumo: hashToken(r.token) };
}, 120_000);
afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  if (criados.length)
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT p.id, 'cancelado', ${gerente.usuarioId} FROM pedido p WHERE p.id = ANY(${criados}::int[])
      ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await gestaoDb.destroy();
  await totemDb.destroy();
  await lojaDb.destroy();
  await db.destroy();
});

/**
 * O "Pagar" de verdade do totem, pelo papel do totem (o corpo como a tela manda; `extra` é o que um totem adulterado mandaria).
 * Pago logo pelo aviso (o totem segura no máximo 2 Pix esperando), salvo `pago: false`.
 */
async function pedidoDoTotem(extra: Record<string, unknown>, chave = `tv-t-${randomUUID()}`, { pago = true } = {}): Promise<Cobrado> {
  await zerarJanelaDoTotem(db);
  const cob = await pagarNoTotem(totemDb, totem, { chave, modo: "levar", itens: [{ produtoId: cafe, quantidade: 1 }], totalVistoCentavos: 800, ...extra }, pixDoTotem);
  const x = (
    await sql<{ pedido: number; txid: string }>`SELECT o.pedido_id AS pedido, lp.txid FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${cob.cobrancaId}`.execute(db)
  ).rows[0]!;
  criados.push(x.pedido);
  const c = { pedidoId: x.pedido, txid: x.txid };
  if (pago) await pagar(c);
  return c;
}

/** O "Pagar" de verdade da loja online (convidado), pelo papel da loja. */
async function pedidoDoApp(quem: string, extra: Record<string, unknown>, receber: "retirada" | "entrega" = "retirada", chave = `tv-a-${randomUUID()}`, tel = telefoneDeTeste()): Promise<Cobrado> {
  const entrega = receber === "entrega" ? { bairroId: bairro, endereco: { rua: "Rua da TV", numero: "12" } } : {};
  await pagarPedidoOnline(
    lojaDb,
    { chave, receber, ...entrega, itens: [{ produtoId: cafe, quantidade: 1 }], cliente: { nome: quem, telefone: tel }, forma: "pix", totalVistoCentavos: receber === "entrega" ? 1300 : 800, ...extra },
    { contaId: null, ip: ip() },
    pixDaLoja,
  );
  const x = (
    await sql<{ pedido: number; txid: string }>`SELECT o.pedido_id AS pedido, lp.txid FROM loja_pedido o JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id
      JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE k.telefone = ${tel} ORDER BY o.id DESC LIMIT 1`.execute(db)
  ).rows[0]!;
  criados.push(x.pedido);
  return { pedidoId: x.pedido, txid: x.txid };
}

/** Pago pelo aviso do banco simulado (o caminho de verdade): a senha do dia nasce. */
async function pagar(c: Cobrado) {
  const r = await tratarAvisoPix(gestaoDb, pix, (await pix.pagar(c.txid)).aviso);
  expect(r.resultados).toEqual(["pago"]);
  expect(await senhaDoPedido(db, c.pedidoId)).not.toBeNull();
}

const naTv = async (pedidoId: number) => (await sql<{ v: boolean }>`SELECT nome_na_tv AS v FROM pedido WHERE id = ${pedidoId}`.execute(db)).rows[0]!.v;
/** O que a TV recebe destes pedidos: o pedido e o nome (só a fonte da TV; a senha e o resto já são testados em senha-do-app). */
const naTela = async (pedidos: number[]) =>
  (await senhasDoDiaNoPainel(gestaoDb, totem.unidadeId)).filter((x) => pedidos.includes(x.pedidoId)).map((x) => ({ pedidoId: x.pedidoId, primeiroNome: x.primeiroNome }));

describe("padrão: só a senha na TV", () => {
  it("totem e app com nome e sem o sim: a TV recebe a senha sem nome; o nome continua no pedido para a equipe", async () => {
    const t = await pedidoDoTotem({ nome: "Ana Souza" });
    const a = await pedidoDoApp("Bruno Lima", {});
    await pagar(a);
    expect([await naTv(t.pedidoId), await naTv(a.pedidoId)]).toEqual([false, false]);
    expect(await naTela([t.pedidoId, a.pedidoId])).toEqual([
      { pedidoId: t.pedidoId, primeiroNome: null },
      { pedidoId: a.pedidoId, primeiroNome: null },
    ]);
    const nomes = (await sql<{ nome: string }>`SELECT nome FROM pedido WHERE id IN (${t.pedidoId}, ${a.pedidoId}) ORDER BY id`.execute(db)).rows.map((x) => x.nome);
    expect(nomes).toEqual(["Ana Souza", "Bruno Lima"]);
    // "nomeNaTv: false" explícito é o mesmo "não".
    const f = await pedidoDoTotem({ nome: "Carla Dias", nomeNaTv: false });
    expect(await naTv(f.pedidoId)).toBe(false);
  }, 120_000);

  it("balcão pela gestão (papel erp_app): sem o sim, 'não'; com o sim e o nome, 'sim'; o sim sem nome é recusado", async () => {
    const sem = (await abrirPedido(gestaoDb, atendente, { tipo: "balcao", nome: "Duda Reis" })).pedidoId;
    const com = (await abrirPedido(gestaoDb, atendente, { tipo: "retirada", nome: "Elisa Prado", nomeNaTv: true })).pedidoId;
    criados.push(sem, com);
    expect([await naTv(sem), await naTv(com)]).toEqual([false, true]);
    await expect(abrirPedido(gestaoDb, atendente, { tipo: "balcao", nomeNaTv: true })).rejects.toThrow(/Nome na TV: diga o nome/);
    await expect(abrirPedido(gestaoDb, atendente, { tipo: "balcao", nome: "Fábio", nomeNaTv: "sim" })).rejects.toThrow(/formato inválido/);
  });
});

describe("com o sim: só o primeiro nome", () => {
  it("totem e app: a TV recebe só o primeiro nome, nunca o sobrenome (espaços, tabulação, nome comprido)", async () => {
    const comprido = "Maximilianoooooooooooooooooo";
    const doTotem = [
      { c: await pedidoDoTotem({ nome: "Gabriela Maria Souza", nomeNaTv: true }), esperado: "Gabriela", sobrenomes: ["Maria", "Souza"] },
      { c: await pedidoDoTotem({ nome: "  Heitor    Lima  ", nomeNaTv: true }), esperado: "Heitor", sobrenomes: ["Lima"] },
    ];
    const doApp = [
      { c: await pedidoDoApp("Iara\tCampos Neto", { nomeNaTv: true }), esperado: "Iara", sobrenomes: ["Campos", "Neto"] },
      { c: await pedidoDoApp("Joaquim\u00a0Barbosa", { nomeNaTv: true }), esperado: "Joaquim", sobrenomes: ["Barbosa"] },
      { c: await pedidoDoApp(`${comprido} Teixeira`, { nomeNaTv: true }), esperado: comprido.slice(0, 20), sobrenomes: ["Teixeira"] },
    ];
    for (const x of doApp) await pagar(x.c);
    const casos = [...doTotem, ...doApp];
    const tela = await senhasDoDiaNoPainel(gestaoDb, totem.unidadeId);
    for (const x of casos) {
      const s = tela.find((y) => y.pedidoId === x.c.pedidoId)!;
      expect(await naTv(x.c.pedidoId)).toBe(true);
      expect(s.primeiroNome).toBe(x.esperado);
      expect(s.primeiroNome).not.toMatch(/\s/);
      // Nada do sobrenome em lugar nenhum do que a TV recebe.
      for (const sobrenome of x.sobrenomes) expect(JSON.stringify(s)).not.toContain(sobrenome);
    }
  }, 120_000);

  it("balcão (0155, senha no 1º envio): sem o sim, a TV não mostra o nome anotado; com o sim, só o primeiro nome", async () => {
    const sem = (await abrirPedido(gestaoDb, atendente, { tipo: "balcao", nome: "Olga Ramos Teles" })).pedidoId;
    const com = (await abrirPedido(gestaoDb, atendente, { tipo: "retirada", nome: "Paulo Dias Moura", nomeNaTv: true })).pedidoId;
    criados.push(sem, com);
    for (const pedidoId of [sem, com]) {
      const { rodadaId } = await lancarItem(gestaoDb, atendente, { pedidoId, produtoId: cafe, quantidade: 1 });
      await enviarRodada(gestaoDb, atendente, { pedidoId, rodadaId });
      expect(await senhaDoPedido(db, pedidoId)).not.toBeNull();
    }
    expect([await naTv(sem), await naTv(com)]).toEqual([false, true]);
    const tela = (await senhasDoDiaNoPainel(gestaoDb, totem.unidadeId)).filter((x) => [sem, com].includes(x.pedidoId));
    expect(tela.map((x) => ({ pedidoId: x.pedidoId, primeiroNome: x.primeiroNome, origem: x.origem }))).toEqual([
      { pedidoId: sem, primeiroNome: null, origem: "balcao" },
      { pedidoId: com, primeiroNome: "Paulo", origem: "balcao" },
    ]);
    // Nada do nome sem o sim, nem do sobrenome com ele, no que a TV recebe.
    for (const pedaco of ["Olga", "Ramos", "Teles", "Dias", "Moura"]) expect(JSON.stringify(tela)).not.toContain(pedaco);
  });

  it("o corte em 20 conta letra ou símbolo inteiro: um emoji nunca sai partido ao meio (revisão do PR 625, L3)", () => {
    const meioEmoji = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    // "a" e 12 emojis: 13 símbolos (25 unidades de texto); cabe inteiro.
    const doze = `a${"😀".repeat(12)}`;
    expect(primeiroNome(`${doze} Souza`)).toBe(doze);
    // 30 emojis: ficam 20, todos inteiros.
    const corte = primeiroNome("🍔".repeat(30))!;
    expect(Array.from(corte)).toEqual(Array(20).fill("🍔"));
    expect(corte).not.toMatch(meioEmoji);
    // Nome sem espaço (Maria.Silva) aparece inteiro, até 20 caracteres (adendo da 0066).
    expect(primeiroNome("Maria.Silva")).toBe("Maria.Silva");
  });

  it("o sim sem nome (totem) e o sim na entrega (app, sem TV): gravados como 'não'", async () => {
    const t = await pedidoDoTotem({ nomeNaTv: true });
    const e = await pedidoDoApp("Laura Melo", { nomeNaTv: true }, "entrega");
    expect([await naTv(t.pedidoId), await naTv(e.pedidoId)]).toEqual([false, false]);
  }, 120_000);
});

describe("só ao nascer: ninguém liga o nome de outro pedido (nem do próprio, depois)", () => {
  it("o totem adulterado: UPDATE direto recusado (sem a permissão da coluna), no pedido dele e no de outro", async () => {
    const meu = await pedidoDoTotem({ nome: "Marcos Alves" });
    const outro = await pedidoDoApp("Nina Costa", {});
    const balcao = (await abrirPedido(gestaoDb, atendente, { tipo: "balcao", nome: "Otávio Pires" })).pedidoId;
    criados.push(balcao);
    for (const id of [meu.pedidoId, outro.pedidoId, balcao]) {
      await expect(sql`UPDATE pedido SET nome_na_tv = true WHERE id = ${id}`.execute(totemDb)).rejects.toThrow(/permission denied|permissão negada/);
      expect(await naTv(id)).toBe(false);
    }
    // Nem inserir um pedido "com o sim e sem nome" passa (a regra do banco vale para o totem também).
    await expect(
      sql`INSERT INTO pedido (unidade_id, tipo, canal, nome_na_tv, aberto_por) VALUES (${totem.unidadeId}, 'retirada', 'loja', true, (SELECT a.id FROM totem_autor_tecnico() a))`.execute(totemDb),
    ).rejects.toThrow(/pedido_nome_na_tv_com_nome/);
  }, 120_000);

  it("o totem adulterado: o 'Pagar' repetido com a mesma chave e o sim devolve a mesma cobrança e não liga o nome", async () => {
    const chave = `tv-t-${randomUUID()}`;
    const a = await pedidoDoTotem({ nome: "Paula Nunes" }, chave, { pago: false });
    await zerarJanelaDoTotem(db);
    const r = await pagarNoTotem(totemDb, totem, { chave, modo: "levar", itens: [{ produtoId: cafe, quantidade: 1 }], totalVistoCentavos: 800, nome: "Paula Nunes", nomeNaTv: true }, pixDoTotem);
    const mesmo = (await sql<{ pedido: number }>`SELECT o.pedido_id AS pedido FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${r.cobrancaId}`.execute(db)).rows[0]!.pedido;
    expect(mesmo).toBe(a.pedidoId);
    expect(await naTv(a.pedidoId)).toBe(false);
    // Pago depois: na TV, continua só a senha.
    await pagar(a);
    expect(await naTela([a.pedidoId])).toEqual([{ pedidoId: a.pedidoId, primeiroNome: null }]);
  }, 120_000);

  it("a loja adulterada: UPDATE direto recusado pelo banco (no pedido dela e no do totem); o 'Pagar' repetido com o sim é recusado", async () => {
    const chave = `tv-a-${randomUUID()}`;
    const tel = telefoneDeTeste();
    const meu = await pedidoDoApp("Rafael Moura", {}, "retirada", chave, tel);
    const doTotem = await pedidoDoTotem({ nome: "Sara Lopes" });
    const comSim = await pedidoDoApp("Tiago Ramos", { nomeNaTv: true });
    for (const [id, valor] of [[meu.pedidoId, true], [doTotem.pedidoId, true], [comSim.pedidoId, false]] as const) {
      await expect(sql`UPDATE pedido SET nome_na_tv = ${valor} WHERE id = ${id}`.execute(lojaDb)).rejects.toThrow(/só quando o pedido nasce/);
      expect(await naTv(id)).toBe(!valor);
    }
    await expect(pedidoDoApp("Rafael Moura", { nomeNaTv: true }, "retirada", chave, tel)).rejects.toThrow(/já virou um pedido com outros dados/);
    expect(await naTv(meu.pedidoId)).toBe(false);
  }, 120_000);

  it("a gestão (erp_app) e o dono do banco também não mudam depois; nem junto com a anonimização", async () => {
    const id = (await abrirPedido(gestaoDb, atendente, { tipo: "retirada", nome: "Úrsula Vieira", nomeNaTv: true })).pedidoId;
    criados.push(id);
    for (const banco of [gestaoDb, db]) {
      await expect(sql`UPDATE pedido SET nome_na_tv = false WHERE id = ${id}`.execute(banco)).rejects.toThrow(/só quando o pedido nasce/);
      await expect(sql`UPDATE pedido SET nome = 'Cliente', nome_na_tv = false WHERE id = ${id}`.execute(banco)).rejects.toThrow(/só quando o pedido nasce/);
    }
    expect(await naTv(id)).toBe(true);
  });
});
