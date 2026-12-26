/**
 * O preço dos itens na revisão e no "Pagar" da loja online e do totem (faxina, item 54). PostgreSQL real, com os papéis de
 * verdade do banco (erp_loja e erp_totem); só dados fictícios.
 * - A revisão lê os preços do carrinho em lote: cada linha tem de sair igual à conta item a item, também na mesa.
 * - O preço troca no meio do "Pagar": no Pix comum o banco só confere que os itens somam o total, e quem compara com o cardápio
 *   é o código, dentro da transação. O "Pagar" é parado num ponto exato por uma trava do banco: nada depende de relógio.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  cadastrarTotem,
  calcularPrecoDoItem,
  cancelarNoTotem,
  conferirEstoque,
  entrarNaMesa,
  ErroDeRegra,
  gerarQrDaMesa,
  hashToken,
  lancarPelaMesa,
  pagarNoTotem,
  pagarPedidoOnline,
  parearTotem,
  ProvedorPixSimulado,
  revisarNoTotem,
  revisarPedidoOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarGrupoDeAdicionais,
  salvarProduto,
  salvarTipoDeProducao,
  verMesaPublica,
  type Ator,
  type EscolhaDoItem,
  type Produto,
  type TotemNoServidor,
} from "../src/index";
import { detalheDoPreco } from "../src/pedidos-consulta";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoTotem, contadorDeConsultas, prepararDados, zerarJanelaDoTotem } from "./apoio";

const PRECO_MUDOU = "O preço mudou agora. Confira o pedido e toque em Pagar de novo.";
const TRAVA = 540_054;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
type Linha = { produtoId: number; quantidade: number; escolha?: EscolhaDoItem };

let db: Banco;
let loja: Banco;
let totemDb: Banco;
let gerente: Ator;
let atendente: Ator;
let totem: TotemNoServidor;
let pixDaLoja: ProvedorPixSimulado;
let pixDoTotem: ProvedorPixSimulado;
let cat: number;
let chapa: number;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  totemDb = await bancoDoTotem(db);
  pixDaLoja = new ProvedorPixSimulado(loja);
  pixDoTotem = new ProvedorPixSimulado(totemDb);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Preço no Pagar ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa do preço ${sufixo}`, area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  await zerarJanelaDoTotem(db);
  const c = await cadastrarTotem(db, gerente, { nome: `Totem do preço ${sufixo}` });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: "10.79.54.1" });
  totem = { ...r.totem, tokenResumo: hashToken(r.token) };
});
afterEach(async () => {
  await sql.raw("DROP TRIGGER IF EXISTS teste_parar_no_item ON pedido_item; DROP TRIGGER IF EXISTS teste_parar_no_pedido ON pedido; DROP FUNCTION IF EXISTS teste_parar()").execute(db);
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false, porcentoDoLivre: 50, porcentoGeralDoLivre: 80 });
  await loja.destroy();
  await totemDb.destroy();
  await db.destroy();
});

/** Produto com um preço em cada canal (o do delivery é R$ 5,00 maior). */
const produto = (centavos: number, extra: Record<string, unknown> = {}) =>
  salvarProduto(db, gerente, { nome: `Produto ${sufixo} ${++n}`, categoriaId: cat, precoCentavos: centavos, precoDeliveryCentavos: centavos + 500, tipoProducaoId: chapa, tempoPreparoMin: 5, ...extra });
const mudarPreco = (p: Produto, centavos: number) => salvarProduto(db, gerente, { id: p.id, precoCentavos: centavos, precoDeliveryCentavos: centavos + 500 });
const revisarOnline = (banco: Banco, itens: Linha[]) => revisarPedidoOnline(banco, { chave: `rev-${randomUUID()}`, receber: "retirada", itens }, { pagamentoNoAmbiente: true });
const revisarTotem = (banco: Banco, itens: Linha[]) => revisarNoTotem(banco, totem, { modo: "levar", itens }, { pix: pixDoTotem });

/** Os dois canais do "Pagar": o preço de cada produto e o pedido que ficou gravado (pela chave). */
const CANAIS = [
  {
    nome: "loja online",
    acrescimo: 500,
    pagar: (chave: string, itens: Linha[], total: number) =>
      pagarPedidoOnline(loja, { chave, receber: "retirada", itens, cliente: { nome: "Cliente de Teste", telefone: `329${10_000_000 + ++n}` }, forma: "pix", totalVistoCentavos: total }, { contaId: null }, pixDaLoja),
  },
  { nome: "totem", acrescimo: 0, pagar: (chave: string, itens: Linha[], total: number) => pagarNoTotem(totemDb, totem, { chave, modo: "levar", itens, totalVistoCentavos: total }, pixDoTotem) },
] as const;
const gravado = async (chave: string) =>
  (
    await sql<{ unitario: number; versao: number; total: number }>`
      SELECT i.unitario_centavos AS unitario, (i.preco ->> 'unitarioCentavos')::int AS versao, o.total_centavos AS total
      FROM loja_pedido o JOIN pedido_rodada y ON y.pedido_id = o.pedido_id JOIN pedido_item i ON i.rodada_id = y.id
      WHERE o.chave = loja_chave_resumo(${chave}) ORDER BY i.id`.execute(db)
  ).rows;

/** O "Pagar" que chegar neste ponto espera a trava do teste. No pedido: depois da revisão e antes do 1º item. */
async function pararEm(onde: "pedido" | "antes de gravar o item" | "ao gravar o preço", produtoId = 0) {
  const gatilho =
    onde === "pedido"
      ? "CREATE TRIGGER teste_parar_no_pedido BEFORE INSERT ON pedido FOR EACH ROW EXECUTE FUNCTION teste_parar()"
      : `CREATE TRIGGER teste_parar_no_item BEFORE ${onde === "antes de gravar o item" ? "INSERT" : "UPDATE OF unitario_centavos"} ON pedido_item FOR EACH ROW WHEN (NEW.produto_id = ${produtoId}) EXECUTE FUNCTION teste_parar()`;
  await sql.raw(`CREATE FUNCTION teste_parar() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(${TRAVA}); RETURN NEW; END $$; ${gatilho};`).execute(db);
}
/** Segura a trava, espera o "Pagar" parar nela, faz `noMeio` (já gravado no banco) e solta. Devolve a recusa, ou nulo se aceitou. */
async function comParada(pagar: () => Promise<unknown>, noMeio: () => Promise<unknown>): Promise<string | null> {
  let soltar!: () => void;
  let peguei!: () => void;
  const solta = new Promise<void>((ok) => (soltar = ok));
  const presa = new Promise<void>((ok) => (peguei = ok));
  const dona = db.transaction().execute(async (t) => {
    await sql`SELECT pg_advisory_xact_lock(${TRAVA}::bigint)`.execute(t);
    peguei();
    await solta;
  });
  await presa;
  const fim = pagar().then(
    () => null,
    (e: unknown) => {
      if (e instanceof ErroDeRegra) return e.message;
      throw e;
    },
  );
  try {
    await expect
      .poll(async () => (await sql`SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND objid = ${TRAVA} AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`.execute(db)).rows.length, { timeout: 10_000 })
      .toBe(1);
    await noMeio();
  } finally {
    soltar();
    await dona;
  }
  return fim;
}

describe("a revisão com muitos itens: cada linha igual à conta item a item", () => {
  /** Simples, tamanhos com adicionais, combo, o mesmo produto em duas linhas, a escolha errada e o que não existe, misturados. */
  async function carrinho() {
    const prato = await produto(2000);
    const extras = await salvarGrupoDeAdicionais(db, gerente, { nome: `Extras ${sufixo} ${++n}`, maximo: 3, itens: [{ nome: "Bacon", precoCentavos: 300, precoDeliveryCentavos: 450, maximoPorItem: 2 }, { nome: "Queijo", precoCentavos: 200 }] });
    const lanche = await produto(1500, { tamanhos: [{ nome: "P", acrescimoCentavos: 0 }, { nome: "G", acrescimoCentavos: 500, acrescimoDeliveryCentavos: 700 }], gruposAdicionais: [extras.id] });
    const [p, g] = lanche.tamanhos;
    const combo = await produto(3000, {
      tipoProducaoId: null,
      tempoPreparoMin: null,
      combo: { partes: [{ nome: "Principal", opcoes: [{ produtoId: prato.id, tamanhoId: null, acrescimoCentavos: 0 }, { produtoId: lanche.id, tamanhoId: g!.id, acrescimoCentavos: 100, acrescimoDeliveryCentavos: 250 }] }] },
    });
    const parte = combo.combo!.partes[0]!;
    const [bacon, queijo] = extras.itens;
    const itens: Linha[] = [
      { produtoId: lanche.id, quantidade: 1, escolha: { tamanhoId: g!.id, adicionais: [{ id: bacon!.id, quantidade: 2 }] } },
      { produtoId: 2_000_000_000, quantidade: 1 },
      { produtoId: prato.id, quantidade: 3 },
      { produtoId: lanche.id, quantidade: 2 },
      { produtoId: lanche.id, quantidade: 1, escolha: { tamanhoId: p!.id, adicionais: [{ id: queijo!.id, quantidade: 1 }, { id: bacon!.id, quantidade: 1 }] } },
      { produtoId: combo.id, quantidade: 1, escolha: { combo: [{ parteId: parte.id, opcaoId: parte.opcoes[1]!.id }] } },
      { produtoId: prato.id, quantidade: 1, escolha: { tamanhoId: g!.id } },
      { produtoId: combo.id, quantidade: 2, escolha: { combo: [{ parteId: parte.id, opcaoId: parte.opcoes[0]!.id }] } },
      { produtoId: prato.id, quantidade: 1 },
    ];
    return { itens, prato, lanche, combo };
  }
  /** A linha como a conta de um item só (`calcularPrecoDoItem`) manda. */
  async function esperada(i: Linha, indice: number, canal: "loja" | "delivery") {
    try {
      const preco = await calcularPrecoDoItem(db, i.produtoId, canal, i.escolha ?? {});
      return { indice, produtoId: i.produtoId, quantidade: i.quantidade, detalhe: detalheDoPreco(preco), unitarioCentavos: preco.unitarioCentavos, totalCentavos: preco.unitarioCentavos * i.quantidade, problema: null };
    } catch (e) {
      if (!(e instanceof ErroDeRegra)) throw e;
      const problema = i.produtoId === 2_000_000_000 ? "Este produto não está mais no cardápio." : e.message;
      return { indice, produtoId: i.produtoId, quantidade: i.quantidade, detalhe: [], unitarioCentavos: null, totalCentavos: 0, problema };
    }
  }

  it("na loja online e no totem, com o preço do canal de cada um", async () => {
    const { itens, prato, lanche } = await carrinho();
    for (const [canal, r] of [["delivery", await revisarOnline(loja, itens)], ["loja", await revisarTotem(totemDb, itens)]] as const) {
      const linhas = await Promise.all(itens.map((i, k) => esperada(i, k, canal)));
      expect(r.itens.map(({ nome: _nome, observacao: _observacao, ...i }) => i), canal).toEqual(linhas);
      expect(r.totalCentavos, canal).toBe(linhas.reduce((t, i) => t + i.totalCentavos, 0));
      // Os números na mão, para a comparação acima não esconder um erro igual nos dois lados.
      expect(r.itens.map((i) => i.unitarioCentavos), canal).toEqual(canal === "delivery" ? [3600, null, 2500, null, 2650, 3750, null, 3500, 2500] : [2600, null, 2000, null, 2000, 3100, null, 3000, 2000]);
      expect(r.itens.flatMap((i) => i.problema ?? []), canal).toEqual(["Este produto não está mais no cardápio.", `${lanche.nome}: escolha o tamanho.`, `${prato.nome}: este produto não tem tamanhos.`]);
    }
  });

  it("na mesa, os mesmos itens com o preço da loja; a resposta do lançamento não leva o preço detalhado", async () => {
    const { itens } = await carrinho();
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
      SELECT p.id, 'fechado', ${gerente.usuarioId} FROM pedido p WHERE p.mesa = 'm6' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db);
    const { codigo } = await gerarQrDaMesa(db, gerente, { mesa: "m6" });
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m6" });
    try {
      const { segredo } = await entrarNaMesa(loja, codigo, {});
      const validos: Awaited<ReturnType<typeof esperada>>[] = [];
      for (const [k, i] of itens.entries()) {
        const e = await esperada(i, k, "loja");
        const r = await lancarPelaMesa(loja, codigo, segredo, { ...i, chave: `mesa-${randomUUID()}` }).catch((x: unknown) => x);
        if (e.unitarioCentavos === null) {
          expect(r).toBeInstanceOf(ErroDeRegra);
          continue;
        }
        expect(r).toEqual({ itemId: expect.any(Number), rodadaId: expect.any(Number), repetido: false });
        validos.push(e);
      }
      const v = await verMesaPublica(loja, codigo, segredo);
      expect(v.naComanda.map((i) => [i.quantidade, i.detalhe, i.totalCentavos, i.problema])).toEqual(validos.map((e) => [e.quantidade, e.detalhe, e.totalCentavos, null]));
      expect(v.meuTotalCentavos).toBe(validos.reduce((t, e) => t + e.totalCentavos, 0));
    } finally {
      await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'fechado', ${gerente.usuarioId})`.execute(db);
    }
  });

  it("dez produtos fazem as mesmas consultas que um", async () => {
    const dez: Linha[] = [];
    for (let k = 0; k < 10; k++) dez.push({ produtoId: (await produto(1000 + k)).id, quantidade: 1 });
    for (const [canal, banco, revisar] of [["loja online", loja, revisarOnline], ["totem", totemDb, revisarTotem]] as const) {
      const c = contadorDeConsultas(banco);
      await revisar(c.banco, dez.slice(0, 1));
      const deUm = c.total();
      c.zerar();
      expect((await revisar(c.banco, dez)).itens.every((i) => i.problema === null)).toBe(true);
      expect(c.total(), canal).toBe(deUm);
    }
  });
});

describe.each(CANAIS)("o preço troca no meio do Pagar ($nome)", ({ acrescimo, pagar }) => {
  const itensDe = (...p: Produto[]) => p.map((x) => ({ produtoId: x.id, quantidade: 1 }));
  /** O totem tem limite de Pix em aberto: o que o teste deixou é cancelado. */
  async function soltarOTotem() {
    const abertas = (await sql<{ id: number }>`SELECT lp.id FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.totem_id = ${totem.id} AND lp.estado = 'aguardando'`.execute(db)).rows;
    for (const a of abertas) await cancelarNoTotem(totemDb, totem, a.id, pixDoTotem);
  }
  afterEach(soltarOTotem);

  it("depois da revisão e antes do item: recusa e nada fica gravado", async () => {
    const p = await produto(2000);
    const chave = `troca-${randomUUID()}`;
    await pararEm("pedido");
    expect(await comParada(() => pagar(chave, itensDe(p), 2000 + acrescimo), () => mudarPreco(p, 2500))).toBe(PRECO_MUDOU);
    expect(await gravado(chave)).toEqual([]);
  });

  it("dois preços trocam e o total fica igual: recusa do mesmo jeito", async () => {
    const [p, q] = [await produto(2000), await produto(3000)];
    const chave = `troca-${randomUUID()}`;
    await pararEm("pedido");
    const trocar = async () => {
      await mudarPreco(p, 2100);
      await mudarPreco(q, 2900);
    };
    expect(await comParada(() => pagar(chave, itensDe(p, q), 5000 + 2 * acrescimo), trocar)).toBe(PRECO_MUDOU);
    expect(await gravado(chave)).toEqual([]);
  });

  it("entre a leitura do preço e a gravação do item: recusa e nada fica gravado", async () => {
    const p = await produto(2000);
    const chave = `troca-${randomUUID()}`;
    await pararEm("antes de gravar o item", p.id);
    expect(await comParada(() => pagar(chave, itensDe(p), 2000 + acrescimo), () => mudarPreco(p, 2500))).toBe(PRECO_MUDOU);
    expect(await gravado(chave)).toEqual([]);
  });

  it("o segundo item troca enquanto o primeiro é gravado: recusa o pedido inteiro", async () => {
    const [p, q] = [await produto(2000), await produto(3000)];
    const chave = `troca-${randomUUID()}`;
    await pararEm("ao gravar o preço", p.id);
    expect(await comParada(() => pagar(chave, itensDe(p, q), 5000 + 2 * acrescimo), () => mudarPreco(q, 3100))).toBe(PRECO_MUDOU);
    expect(await gravado(chave)).toEqual([]);
  });

  it("sem troca nenhuma: grava o preço visto, com a versão no item", async () => {
    const [p, q] = [await produto(2000), await produto(3000)];
    const chave = `troca-${randomUUID()}`;
    await pagar(chave, itensDe(p, q), 5000 + 2 * acrescimo);
    const total = 5000 + 2 * acrescimo;
    expect(await gravado(chave)).toEqual([{ unitario: 2000 + acrescimo, versao: 2000 + acrescimo, total }, { unitario: 3000 + acrescimo, versao: 3000 + acrescimo, total }]);
  });
});

describe("o preço de um item já gravado", () => {
  // Só na loja online: no totem, o banco confere os itens com o cardápio no fim da transação.
  it("troca depois: o pedido segue com o preço que o cliente viu", async () => {
    const p = await produto(2000);
    const chave = `troca-${randomUUID()}`;
    await pararEm("ao gravar o preço", p.id);
    expect(await comParada(() => CANAIS[0].pagar(chave, [{ produtoId: p.id, quantidade: 1 }], 2500), () => mudarPreco(p, 2700))).toBeNull();
    expect(await gravado(chave)).toEqual([{ unitario: 2500, versao: 2500, total: 2500 }]);
  });
});
