/**
 * Segurança S7b do papel da loja pública (`erp_loja`), 30/12/2026, RC-09 (migração 0216; decisão 0059, adendo S7b; o limite L4
 * da S4). Contra PostgreSQL real, com o papel real da loja (a conexão com `role=erp_loja` e as MESMAS permissões da implantação) e
 * só dados fictícios. Regra crítica de ESTOQUE.
 * A reposição (o estado de cada item e área e os eventos dele, com os avisos de repor) que a loja grava tem de ser EXATAMENTE a
 * que a baixa do próprio pedido online pede, na mesma transação:
 *   - o caminho verdadeiro passa: o "Pagar na entrega" que leva o item à emergência e começa a usar o guardado grava os três
 *     eventos, cada um com o aviso dele, e o estado da conta; o pedido seguinte, sem mudar de faixa, não grava evento;
 *   - a loja direto no banco é recusada: o estado "esgotado" inventado em outra área, o evento inventado, o estado mudado com
 *     números que batem entre si (o item que precisa de compra fica "saudável"), a baixa antiga da loja;
 *   - o evento que bate com a conta de agora (o estado desatualizado), mas fora da baixa da loja desta transação: recusado;
 *   - a loja invadida (uma conexão da loja que reescreve o que o código grava) é recusada: o estado sem os eventos, sem a
 *     avaliação, com outra situação ou com o "usando o guardado" calado; o evento sem o aviso, com o "de" trocado ou repetido;
 *     o estado acrescentado numa área que o código não avalia.
 * Cada recusa desfaz o pedido inteiro: o estoque, o estado e os eventos ficam como estavam.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  conferirEstoque,
  definirLinhas,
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
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, prepararDados, sessaoDeTeste, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let atacante: Banco;
let socio: Ator;
let categoria: number;
let chapa: number;
let bairroId: number;
let pix: ProvedorPixSimulado;
const s = randomUUID().slice(0, 6);
let n = 0;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const LIGADO = { pagarNaEntrega: true, naEntregaMaximoCentavos: 15_000, naEntregaPedidosAntes: 0 };
const DESLIGADO = { pagarNaEntrega: false, naEntregaMaximoCentavos: 15_000, naEntregaPedidosAntes: 1 };
const ENDERECO = { rua: "Rua da Reposição Fictícia", numero: "216", complemento: "Casa 7", referencia: "Perto da praça", cep: "36099216" };

/** As recusas da 0216 (o código de "sem permissão" do PostgreSQL). */
const SO_A_REPOSICAO = /só grava a reposição que a baixa do próprio pedido online pede/;
const SO_O_EVENTO = /só grava o evento da reposição que a baixa do próprio pedido online pede/;
const SEM_AVALIACAO = /só grava a baixa junto com a reposição dos itens que ela toca/;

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

/**
 * A loja invadida: uma conexão do papel da loja (o mesmo `erp_loja`, as mesmas permissões) cujas consultas (o texto e os valores)
 * o "atacante" reescreve. Assim o código de verdade do "Pagar" grava, com a mesma consistência de sempre, outra reposição.
 */
type Consulta = { texto: string; valores: unknown[] };
let reescrever: (c: Consulta) => Consulta = (c) => c;
const ROTULO = `s7b_atacante_${s}`;
const queryOriginal = pg.Client.prototype.query;

/** A gravação dos eventos (avaliarReposicao): os valores na ordem item, área, tipo, de, para, quantidade, em uso, movimento, aviso. */
const EVENTO = /^insert into "estoque_reposicao_evento" \(("item_id", "area", "tipo", "de", "para", "quantidade", "em_uso", "movimento_id", "aviso_id")\) values \((\$1, \$2, \$3, \$4, \$5, \$6, \$7, \$8, \$9)\)$/;
const ehEvento = (c: Consulta, tipo?: string) => EVENTO.test(c.texto) && (tipo === undefined || c.valores[2] === tipo);
/** O evento não é gravado (a consulta vira uma leitura com os mesmos valores). */
const semOEvento = (c: Consulta): Consulta => ({ ...c, texto: `SELECT ${c.valores.map((_, k) => `$${k + 1}::text`).join(", ")}` });
/** A gravação do estado (o INSERT ... ON CONFLICT em lote). */
const ehEstado = (c: Consulta) => c.texto.includes("INSERT INTO estoque_reposicao_estado");
/** Os valores do estado em lote: o movimento (o primeiro no texto), item, área, situação, usando o guardado, abastecer, total, em uso, guardado, dia. */
const noEstado = (c: Consulta, k: number, valor: unknown): Consulta => ({ ...c, valores: c.valores.map((v, i) => (i === k ? [valor] : v)) });

/** Um item da cozinha só do teste: 100 g no em uso e 1000 g no guardado, linhas saudável 1500, emergência 1000 e abastecer 50. */
async function lancheNovo(): Promise<{ produtoId: number; itemId: number }> {
  const k = ++n;
  const ing = (await salvarIngrediente(db, socio, { nome: `Bacon S7b ${s} ${k}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: ing, quantidade: "100", local: "em_uso", valorCentavos: 100 }] });
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: ing, quantidade: "1000", local: "guardado", valorCentavos: 1000 }] });
  await definirLinhas(db, socio, { ingredienteId: ing, saudavel: "1500", emergencia: "1000", abastecimento: "50" });
  const itemId = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${ing}`.execute(db)).rows[0]!.id;
  const produtoId = (await salvarProduto(db, socio, { nome: `Lanche S7b ${s} ${k}`, categoriaId: categoria, precoCentavos: 2000, tipoProducaoId: chapa, tempoPreparoMin: 5 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId, receita: { rende: "1", itens: [{ ingredienteId: ing, quantidade: "150" }] } });
  return { produtoId, itemId };
}

/** O "Pagar na entrega" pela loja (ou pela conexão do atacante), com uma conta fictícia: vai para a cozinha no próprio "Pagar". */
async function naEntregaPelaLoja(banco: Banco, produtoId: number) {
  const conta = (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(db)).rows[0]!.id;
  await sql`INSERT INTO cliente_dados (conta_id, nome, email, telefone)
    VALUES (${conta}, 'Lia Reposição Fictícia', ${`s7b.${randomUUID()}@exemplo.com`}, ${telefoneDeTeste()})`.execute(db);
  const segredo = await sessaoDeTeste(db, conta);
  const corpo = { chave: `s7b-entrega-${randomUUID()}`, receber: "entrega" as const, bairroId, endereco: ENDERECO, itens: [{ produtoId, quantidade: 1 }] };
  const rev = await revisarPedidoOnline(loja, corpo, { contaId: conta, segredoDaConta: segredo, pagamentoNoAmbiente: true, simulacao: true });
  await pagarPedidoOnline(banco, { ...corpo, forma: "na_entrega", naEntrega: { forma: "dinheiro" }, totalVistoCentavos: rev.totalCentavos }, { contaId: conta, segredoDaConta: segredo }, pix);
  return (
    await sql<{ pedidoId: number; movimentoId: string }>`SELECT o.pedido_id AS "pedidoId", r.movimento_id::text AS "movimentoId"
      FROM loja_pedido o JOIN pedido_rodada r ON r.pedido_id = o.pedido_id WHERE o.chave = loja_chave_resumo(${corpo.chave})`.execute(db)
  ).rows[0]!;
}

const estado = async (itemId: number) =>
  (
    await sql<{ situacao: string; usando: boolean; abastecer: boolean; q: string; em_uso: string; guardado: string; movimento: string | null }>`
      SELECT situacao, usando_guardado AS usando, abastecer, quantidade::text AS q, em_uso::text AS em_uso, guardado::text AS guardado,
        movimento_id::text AS movimento
      FROM estoque_reposicao_estado WHERE item_id = ${itemId} AND area = 'cozinha'`.execute(db)
  ).rows[0]!;
const eventos = async (itemId: number) =>
  (
    await sql<{ tipo: string; de: string; para: string; aviso: string | null; movimento: string | null }>`
      SELECT e.tipo, e.de, e.para, a.tipo AS aviso, e.movimento_id::text AS movimento FROM estoque_reposicao_evento e
      LEFT JOIN aviso a ON a.id = e.aviso_id WHERE e.item_id = ${itemId} ORDER BY e.id`.execute(db)
  ).rows;
/** O item novo antes do pedido: em reposição (1100 g, abaixo da saudável), sem usar o guardado. */
const ANTES = { situacao: "repor", usando: false, abastecer: false, q: "1100.0000", em_uso: "100.0000", guardado: "1000.0000" };
const DEPOIS = { situacao: "emergencia", usando: true, abastecer: true, q: "950.0000", em_uso: "0.0000", guardado: "950.0000" };

/** Depois de uma recusa: nada mudou (o estoque, o estado e os eventos do item). */
async function nadaMudou(itemId: number, eventosAntes: Awaited<ReturnType<typeof eventos>>) {
  expect(await estado(itemId)).toMatchObject(ANTES);
  expect(await eventos(itemId)).toEqual(eventosAntes);
  expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_movimento_linha WHERE item_id = ${itemId} AND quantidade < 0`.execute(db)).rows[0]!.n).toBe(0);
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  // A conexão do atacante: o mesmo papel da loja, com um rótulo que só ela tem.
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", "-c role=erp_loja");
  u.searchParams.set("application_name", ROTULO);
  atacante = criarBanco(u.href, 3);
  pg.Client.prototype.query = function (this: pg.Client & { connectionParameters?: { application_name?: string } }, ...args: unknown[]) {
    if (this.connectionParameters?.application_name === ROTULO && typeof args[0] === "string" && Array.isArray(args[1])) {
      const c = reescrever({ texto: args[0], valores: args[1] as unknown[] });
      args[0] = c.texto;
      args[1] = c.valores;
    }
    return (queryOriginal as (...a: unknown[]) => unknown).apply(this, args);
  } as typeof pg.Client.prototype.query;
  socio = await atorDoCargo(db, "gerente_geral");
  categoria = (await salvarCategoria(db, socio, { nome: `Reposição S7b ${s}` })).id;
  chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa S7b ${s}`, area: "cozinha" })).id;
  const NOME = `Bairro S7b ${s}`;
  bairroId = (await salvarBairroDaLojaOnline(db, socio, { nome: NOME, taxaCentavos: 500, minutosEntrega: 20 })).bairros.find((b) => b.nome === NOME)!.id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  await salvarPagarNaEntrega(db, socio, LIGADO);
  pix = new ProvedorPixSimulado(db);
}, 120_000);
afterEach(async () => {
  reescrever = (c) => c;
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  pg.Client.prototype.query = queryOriginal;
  await salvarPagarNaEntrega(db, socio, DESLIGADO);
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await atacante.destroy();
  await loja.destroy();
  await db.destroy();
});

describe("o caminho verdadeiro da loja continua", () => {
  it("o pagar na entrega que leva à emergência e começa a usar o guardado: três eventos, cada um com o aviso, e o estado da conta", async () => {
    const l = await lancheNovo();
    expect(await estado(l.itemId)).toMatchObject(ANTES);
    const antes = await eventos(l.itemId);
    const o = await naEntregaPelaLoja(loja, l.produtoId);
    expect(await estado(l.itemId)).toEqual({ ...DEPOIS, movimento: o.movimentoId });
    expect((await eventos(l.itemId)).slice(antes.length)).toEqual([
      { tipo: "situacao", de: "repor", para: "emergencia", aviso: "estoque.emergencia", movimento: o.movimentoId },
      { tipo: "usando_guardado", de: "nao", para: "sim", aviso: "estoque.usando_guardado", movimento: o.movimentoId },
      { tipo: "abastecer", de: "nao", para: "sim", aviso: "estoque.abastecer", movimento: o.movimentoId },
    ]);
    // O pedido seguinte não muda de faixa: nenhum evento novo; o estado acompanha o saldo.
    const depois = await eventos(l.itemId);
    const o2 = await naEntregaPelaLoja(loja, l.produtoId);
    expect(await estado(l.itemId)).toEqual({ ...DEPOIS, q: "800.0000", guardado: "800.0000", movimento: o2.movimentoId });
    expect(await eventos(l.itemId)).toEqual(depois);
  });

  it("sem reescrever nada, a conexão do atacante passa (o controle do teste)", async () => {
    const l = await lancheNovo();
    const o = await naEntregaPelaLoja(atacante, l.produtoId);
    expect(await estado(l.itemId)).toEqual({ ...DEPOIS, movimento: o.movimentoId });
  });
});

describe("a loja direto no banco (a sondagem do L4 da S4)", () => {
  it("o estado 'esgotado' inventado em outra área e o evento inventado: recusados", async () => {
    const l = await lancheNovo();
    const antes = await eventos(l.itemId);
    await recusado(
      sql`INSERT INTO estoque_reposicao_estado (item_id, area, situacao, usando_guardado, abastecer, quantidade, em_uso, guardado, dia, movimento_id)
        VALUES (${l.itemId}, 'bebidas_salao', 'esgotado', false, false, 0, 0, 0, hoje_na_loja(), NULL)`.execute(loja),
      SO_A_REPOSICAO,
    );
    await recusado(
      sql`INSERT INTO estoque_reposicao_evento (item_id, area, tipo, de, para, quantidade, em_uso, movimento_id, aviso_id)
        VALUES (${l.itemId}, 'cozinha', 'situacao', 'repor', 'saudavel', 1100, 100, NULL, NULL)`.execute(loja),
      SO_O_EVENTO,
    );
    await nadaMudou(l.itemId, antes);
  });

  it("o estado mudado com números que batem entre si (o item que precisa de compra fica 'saudável') e a baixa antiga da loja: recusados", async () => {
    const velho = await lancheNovo();
    const o = await naEntregaPelaLoja(loja, velho.produtoId);
    const l = await lancheNovo();
    const antes = await eventos(l.itemId);
    await recusado(sql`UPDATE estoque_reposicao_estado SET situacao = 'saudavel', quantidade = 5000, em_uso = 5000, guardado = 0 WHERE item_id = ${l.itemId} AND area = 'cozinha'`.execute(loja), SO_A_REPOSICAO);
    // Com a baixa de verdade de outro pedido da loja (de outra transação), nem a conta certa passa.
    await recusado(sql`UPDATE estoque_reposicao_estado SET movimento_id = ${o.movimentoId}::bigint WHERE item_id = ${l.itemId} AND area = 'cozinha'`.execute(loja), SO_A_REPOSICAO);
    await recusado(sql`UPDATE estoque_reposicao_estado SET movimento_id = ${o.movimentoId}::bigint WHERE item_id = ${velho.itemId} AND area = 'cozinha'`.execute(loja), SO_A_REPOSICAO);
    await recusado(
      sql`INSERT INTO estoque_reposicao_evento (item_id, area, tipo, de, para, quantidade, em_uso, movimento_id, aviso_id)
        VALUES (${velho.itemId}, 'cozinha', 'abastecer', 'sim', 'nao', 950, 0, ${o.movimentoId}::bigint, NULL)`.execute(loja),
      SO_O_EVENTO,
    );
    await nadaMudou(l.itemId, antes);
  });
});

describe("o evento que bate com a conta, mas fora da baixa da loja", () => {
  it("o estado desatualizado (como antes da volta do worker): o evento 'certo' sem a baixa da loja desta transação é recusado", async () => {
    const l = await lancheNovo();
    const antes = await eventos(l.itemId);
    // O estado gravado diz "abastecer" e a conta de agora diz que não (em uso 100 g, acima do nível 50): a avaliação seguinte
    // gravaria abastecer sim → não. A loja não grava esse evento fora da própria baixa (sujaria o histórico de outro item).
    await sql`UPDATE estoque_reposicao_estado SET abastecer = true WHERE item_id = ${l.itemId} AND area = 'cozinha'`.execute(db);
    try {
      await recusado(
        sql`INSERT INTO estoque_reposicao_evento (item_id, area, tipo, de, para, quantidade, em_uso, movimento_id, aviso_id)
          VALUES (${l.itemId}, 'cozinha', 'abastecer', 'sim', 'nao', 1100, 100, NULL, NULL)`.execute(loja),
        SO_O_EVENTO,
      );
    } finally {
      await sql`UPDATE estoque_reposicao_estado SET abastecer = false WHERE item_id = ${l.itemId} AND area = 'cozinha'`.execute(db);
    }
    await nadaMudou(l.itemId, antes);
  });
});

describe("a loja invadida no 'Pagar' (o código grava outra reposição): recusada, e o pedido inteiro é desfeito", () => {
  const casos: [string, (c: Consulta) => Consulta, RegExp][] = [
    ["o estado mudado sem os eventos", (c) => (ehEvento(c) ? semOEvento(c) : c), SO_A_REPOSICAO],
    ["sem o evento da situação (o resto certo)", (c) => (ehEvento(c, "situacao") ? semOEvento(c) : c), SO_A_REPOSICAO],
    ["sem a avaliação (nem estado nem eventos)", (c) => (ehEvento(c) ? semOEvento(c) : ehEstado(c) ? { ...c, texto: c.texto.replace(/ AS x\s+ON CONFLICT/, " AS x WHERE false ON CONFLICT") } : c), SEM_AVALIACAO],
    ["o estado com outra situação ('repor', sem o evento dela: o aviso de emergência some)", (c) => (ehEvento(c, "situacao") ? semOEvento(c) : ehEstado(c) ? noEstado(c, 3, "repor") : c), SO_A_REPOSICAO],
    ["o estado com o 'usando o guardado' e o 'abastecer' calados (sem os eventos deles)", (c) => (ehEvento(c, "usando_guardado") || ehEvento(c, "abastecer") ? semOEvento(c) : ehEstado(c) ? noEstado(noEstado(c, 4, false), 5, false) : c), SO_A_REPOSICAO],
    ["o estado com o total de antes", (c) => (ehEstado(c) ? noEstado(noEstado(c, 6, "1100"), 8, "1100") : c), SO_A_REPOSICAO],
    ["o evento da emergência sem o aviso", (c) => (ehEvento(c, "situacao") ? { ...c, valores: c.valores.map((v, k) => (k === 8 ? null : v)) } : c), SO_O_EVENTO],
    ["o evento com o 'de' trocado", (c) => (ehEvento(c, "situacao") ? { ...c, valores: c.valores.map((v, k) => (k === 3 ? "saudavel" : v)) } : c), SO_O_EVENTO],
    ["o evento com o total errado", (c) => (ehEvento(c, "abastecer") ? { ...c, valores: c.valores.map((v, k) => (k === 5 ? "5000" : v)) } : c), SO_O_EVENTO],
    ["o evento repetido", (c) => (ehEvento(c, "abastecer") ? { ...c, texto: `${c.texto}, ($1, $2, $3, $4, $5, $6, $7, $8, $9)` } : c), SO_O_EVENTO],
  ];
  for (const [nome, ataque, motivo] of casos)
    it(nome, async () => {
      const l = await lancheNovo();
      const antes = await eventos(l.itemId);
      reescrever = ataque;
      await recusado(naEntregaPelaLoja(atacante, l.produtoId), motivo);
      reescrever = (c) => c;
      await nadaMudou(l.itemId, antes);
    });
});

describe("a área que o código não avalia (sem linha, fora da área do item e sem estado)", () => {
  it("a loja invadida acrescenta o estado dela na mesma baixa: recusado, e o pedido inteiro é desfeito", async () => {
    // O bar (cafeteria) usa o açúcar da cafeteria (a área dele) e a farinha da cozinha com saldo na cafeteria: a baixa tira a
    // farinha da cafeteria, e o código não avalia a farinha lá (sem linha, a área dela é a cozinha, sem estado).
    const k = ++n;
    const bar = (await salvarTipoDeProducao(db, socio, { nome: `Bar S7b ${s} ${k}`, area: "cafeteria" })).id;
    const acucar = (await salvarIngrediente(db, socio, { nome: `Açúcar S7b ${s} ${k}`, unidadeBase: "g", area: "cafeteria" })).id;
    const farinha = (await salvarIngrediente(db, socio, { nome: `Farinha S7b ${s} ${k}`, unidadeBase: "g", area: "cozinha" })).id;
    await registrarEntrada(db, socio, { itens: [{ ingredienteId: acucar, quantidade: "1000", local: "em_uso", valorCentavos: 100 }] });
    await registrarEntrada(db, socio, { itens: [{ ingredienteId: farinha, quantidade: "1000", local: "em_uso", area: "cafeteria", valorCentavos: 100 }] });
    const itemDa = async (i: number) => (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${i}`.execute(db)).rows[0]!.id;
    const itemDaFarinha = await itemDa(farinha);
    const produtoId = (await salvarProduto(db, socio, { nome: `Drink S7b ${s} ${k}`, categoriaId: categoria, precoCentavos: 1000, tipoProducaoId: bar, tempoPreparoMin: 2 })).id;
    await salvarFicha(db, socio, { tipo: "produto", produtoId, receita: { rende: "1", itens: [{ ingredienteId: acucar, quantidade: "10" }, { ingredienteId: farinha, quantidade: "20" }] } });
    const estadoNaCafeteria = async () =>
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_reposicao_estado WHERE item_id = ${itemDaFarinha} AND area = 'cafeteria'`.execute(db)).rows[0]!.n;
    expect(await estadoNaCafeteria()).toBe(0);
    const dia = (await sql<{ d: string }>`SELECT to_char(hoje_na_loja(), 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
    // O lote do açúcar entra no estado (o código avalia); o atacante acrescenta a farinha na cafeteria, com a conta certa dela
    // (980 g no em uso, sem linha: saudável, sem usar o guardado, sem abastecer).
    reescrever = (c) => {
      if (!ehEstado(c)) return c;
      const mais: unknown[] = [itemDaFarinha, "cafeteria", "saudavel", false, false, "980", "980", "0", dia];
      return { ...c, valores: c.valores.map((v, i) => (i >= 1 && i <= 9 ? [...(v as unknown[]), mais[i - 1]] : v)) };
    };
    await recusado(naEntregaPelaLoja(atacante, produtoId), SO_A_REPOSICAO);
    reescrever = (c) => c;
    expect(await estadoNaCafeteria()).toBe(0);
    // Sem reescrever, a baixa passa e a farinha na cafeteria continua sem estado (o código não a avalia).
    await naEntregaPelaLoja(atacante, produtoId);
    expect(await estadoNaCafeteria()).toBe(0);
  });
});
