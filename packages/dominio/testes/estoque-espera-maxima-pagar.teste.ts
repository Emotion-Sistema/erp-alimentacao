/**
 * Espera máxima pela trava do estoque no "Pagar" da loja online (plano G3, PR 5; decisão 0027, "espera máxima do estoque").
 * Contra PostgreSQL real, no papel da loja (erp_loja), em conexões separadas: uma segura a trava da linha do item
 * (`estoque_item ... FOR UPDATE`, como um envio ou outro "Pagar" no meio da transação) e outra paga. Com a trava presa além
 * de ERP_ESPERA_ESTOQUE_MS, a reserva desiste e o "Pagar" recusa com "Muitos pedidos ao mesmo tempo com este item. Toque em
 * Pagar de novo." (conflito, motivo `estoque_ocupado`), sem pedido, reserva, cobrança, link nem troca de pontos; o toque de
 * novo com a mesma chave do carrinho faz UM pedido. A confirmação do Pix continua sem espera máxima
 * (estoque-espera-maxima.teste.ts, caso 6). O do totem está em totem-pedido.teste.ts. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  conferirEstoque,
  ErroDeRegra,
  ESTOQUE_OCUPADO_NO_PAGAR,
  MOTIVO_ESTOQUE_OCUPADO,
  pagarPedidoOnline,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SEM_ESTOQUE_PARA_O_CARRINHO,
  type Ator,
} from "../src/index";
import { reservadoAtivo } from "../src/estoque-reserva-saldo";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let lojaDb: Banco;
/** A conexão que segura a trava do item. */
let travaDb: Banco;
let gerente: Ator;
let cat: number;
let chapa: number;
let pix: ProvedorPixSimulado;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const ESPERA_MS = 300;
const RAPIDO_MS = 5000;
const ATE_A_TRAVA_MS = 10_000;
const NOME_DO_CLIENTE = `Cliente EMP ${sufixo}`;

beforeAll(async () => {
  db = bancoDeTeste();
  travaDb = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  lojaDb = await bancoDaLoja(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  cat = (await salvarCategoria(db, gerente, { nome: `Espera Pagar ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa EMP ${sufixo}`, area: "cozinha" })).id;
  pix = new ProvedorPixSimulado(lojaDb);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
});
beforeEach(() => {
  vi.stubEnv("ERP_ESPERA_ESTOQUE_MS", String(ESPERA_MS));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  const feitos = (await sql<{ id: number }>`SELECT o.pedido_id AS id FROM loja_pedido o JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id WHERE k.nome = ${NOME_DO_CLIENTE}`.execute(db)).rows;
  await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por)
    SELECT r.id, 'solta', ${gerente.usuarioId}::int FROM estoque_reserva r JOIN pedido_rodada d ON d.id = r.rodada_id
    WHERE d.pedido_id = ANY(${feitos.map((x) => x.id)}::int[]) AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id)`.execute(db);
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${feitos.map((x) => x.id)}::int[]), 'cancelado', ${gerente.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await travaDb.destroy();
  await lojaDb.destroy();
  await db.destroy();
});

const esperar = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Ingrediente com `emUso` g em uso e um prato que gasta `porPrato` g. */
async function base(emUso: string, porPrato = "150") {
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  if (emUso !== "0") await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: emUso, local: "em_uso", valorCentavos: 1000 }] });
  const prato = await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 });
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: porPrato }] } });
  await sql`INSERT INTO estoque_item (ingrediente_id) VALUES (${carne}) ON CONFLICT (ingrediente_id) DO NOTHING`.execute(db);
  const item = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${carne}`.execute(db)).rows[0]!.id;
  return { carne, prato: prato.id, item };
}

/** Um telefone por carrinho: o "Pagar" repetido da mesma chave manda o MESMO corpo (Portão 3, M5). */
const corpo = (prato: number, quantidade = 1, chave = `emp-${randomUUID()}`) => ({
  chave,
  receber: "retirada",
  itens: [{ produtoId: prato, quantidade }],
  cliente: { nome: NOME_DO_CLIENTE, telefone: `329${String(10_000_000 + Math.floor(Math.random() * 89_999_999)).slice(0, 8)}` },
  forma: "pix",
  totalVistoCentavos: 2500 * quantidade,
});

async function travarNaOutraConexao(itemId: number): Promise<{ soltar: () => Promise<void> }> {
  let liberar!: () => void;
  const solto = new Promise<void>((ok) => (liberar = ok));
  let pronto!: () => void;
  const travado = new Promise<void>((ok) => (pronto = ok));
  const fim = travaDb.transaction().execute(async (trx) => {
    await sql`SELECT id FROM estoque_item WHERE id = ${itemId} FOR UPDATE`.execute(trx);
    pronto();
    await solto;
  });
  await Promise.race([travado, fim]);
  return {
    soltar: async () => {
      liberar();
      await fim;
    },
  };
}

async function naFilaDaTrava(quantas: number): Promise<void> {
  const ate = Date.now() + ATE_A_TRAVA_MS;
  for (;;) {
    const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FROM estoque_item e %FOR UPDATE OF e%'`.execute(db);
    if (r.rows[0]!.n >= quantas) return;
    if (Date.now() > ate) throw new Error(`${r.rows[0]!.n} de ${quantas} conexões chegaram à fila da trava do item`);
    await esperar(20);
  }
}

async function aindaEsperando(p: Promise<unknown>, ms = 50): Promise<boolean> {
  const marca = Symbol("esperando");
  const r = await Promise.race([p.then(() => "ok", () => "erro"), new Promise((ok) => setTimeout(() => ok(marca), ms))]);
  return r === marca;
}

async function terminaRapido<T>(p: Promise<T>): Promise<{ erro: ErroDeRegra | null; valor: T | null; ms: number }> {
  const t0 = performance.now();
  const corrida = await Promise.race([
    p.then(
      (valor) => ({ erro: null, valor }),
      (e: unknown) => {
        if (e instanceof ErroDeRegra) return { erro: e, valor: null };
        throw e;
      },
    ),
    new Promise<"demorou">((ok) => setTimeout(() => ok("demorou"), RAPIDO_MS)),
  ]);
  if (corrida === "demorou") throw new Error(`demorou mais de ${RAPIDO_MS} ms: esperou a trava sem limite`);
  return { ...corrida, ms: performance.now() - t0 };
}

/** Tudo o que o "Pagar" grava na transação dele, no banco inteiro: nada disso pode mudar numa recusa. */
async function oQueOPagarGrava() {
  return (
    await sql<Record<string, number>>`SELECT
      (SELECT count(*)::int FROM pedido) AS pedidos,
      (SELECT count(*)::int FROM pedido_item) AS itens,
      (SELECT count(*)::int FROM loja_pedido) AS "lojaPedidos",
      (SELECT count(*)::int FROM loja_pedido_link) AS links,
      (SELECT count(*)::int FROM loja_pedido_contato) AS contatos,
      (SELECT count(*)::int FROM loja_pagamento) AS cobrancas,
      (SELECT count(*)::int FROM estoque_reserva) AS reservas,
      (SELECT count(*)::int FROM estoque_reserva_linha) AS "linhasDaReserva",
      (SELECT count(*)::int FROM pedido_desconto) AS descontos,
      (SELECT count(*)::int FROM pedido_pagamento) AS pagos,
      (SELECT count(*)::int FROM clube_resgate_item) AS "trocasDePontos"`.execute(db)
  ).rows[0]!;
}

const doCarrinho = async (chave: string) =>
  (
    await sql<{ pedido: number; cobrancas: number }>`SELECT o.pedido_id AS pedido, (SELECT count(*)::int FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id) AS cobrancas
      FROM loja_pedido o WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows;
const lockTimeout = async (b: Banco) => (await sql<{ v: string }>`SELECT current_setting('lock_timeout') AS v`.execute(b)).rows[0]!.v;

describe("o \"Pagar\" da loja online com a trava do estoque presa", () => {
  it("1. presa além da espera máxima: recusa \"Toque em Pagar de novo\" sem pedido, reserva, cobrança, link nem troca; a mesma chave depois faz UM pedido", async () => {
    const b = await base("300");
    const c = corpo(b.prato);
    const antes = await oQueOPagarGrava();
    const trava = await travarNaOutraConexao(b.item);
    const pagar = pagarPedidoOnline(lojaDb, c, { contaId: null }, pix);
    try {
      const r = await terminaRapido(pagar);
      expect([r.erro?.codigo, r.erro?.message, r.erro?.dados]).toEqual(["conflito", ESTOQUE_OCUPADO_NO_PAGAR, { motivo: MOTIVO_ESTOQUE_OCUPADO }]);
      expect(r.erro?.message).toBe("Muitos pedidos ao mesmo tempo com este item. Toque em Pagar de novo.");
      expect(r.ms).toBeGreaterThanOrEqual(ESPERA_MS - 20);
      expect(await oQueOPagarGrava()).toEqual(antes);
      expect(await doCarrinho(c.chave)).toEqual([]);
    } finally {
      await trava.soltar();
      await pagar.catch(() => undefined);
    }
    expect(await reservadoAtivo(db, b.item, "cozinha")).toBe(0n);
    // "Toque em Pagar de novo": a mesma chave faz o pedido, com a reserva e a cobrança.
    const ok = await pagarPedidoOnline(lojaDb, c, { contaId: null }, pix);
    expect(ok.pedido.situacao).toBe("aguardando_pagamento");
    const feito = await doCarrinho(c.chave);
    expect(feito).toEqual([{ pedido: expect.any(Number), cobrancas: 1 }]);
    expect(await reservadoAtivo(db, b.item, "cozinha")).toBe(150n * 10_000n);
    // E de novo: o mesmo pedido, nada novo.
    const depois = await oQueOPagarGrava();
    const de_novo = await pagarPedidoOnline(lojaDb, c, { contaId: null }, pix);
    expect(de_novo.pedido.situacao).toBe("aguardando_pagamento");
    expect(await doCarrinho(c.chave)).toEqual(feito);
    expect({ ...(await oQueOPagarGrava()), links: 0 }).toEqual({ ...depois, links: 0 });
    expect(await reservadoAtivo(db, b.item, "cozinha")).toBe(150n * 10_000n);
  });

  it("2. presa MENOS que a espera máxima: o \"Pagar\" espera e reserva", async () => {
    const b = await base("300");
    const c = corpo(b.prato);
    const trava = await travarNaOutraConexao(b.item);
    const pagar = pagarPedidoOnline(lojaDb, c, { contaId: null }, pix);
    try {
      await naFilaDaTrava(1);
      expect(await aindaEsperando(pagar)).toBe(true);
    } finally {
      await trava.soltar();
    }
    expect((await pagar).pedido.situacao).toBe("aguardando_pagamento");
    expect(await reservadoAtivo(db, b.item, "cozinha")).toBe(150n * 10_000n);
  });

  it("3. corrida pela última porção com a trava presa um instante: um reserva, o outro ouve \"sem estoque\"; nada passa do físico", async () => {
    const b = await base("150");
    const [c1, c2] = [corpo(b.prato), corpo(b.prato)];
    const trava = await travarNaOutraConexao(b.item);
    const pagamentos = [c1, c2].map((c) =>
      pagarPedidoOnline(lojaDb, c, { contaId: null }, pix).then(
        () => "reservou",
        (e: unknown) => (e instanceof ErroDeRegra ? e.message : String(e)),
      ),
    );
    try {
      // Os dois passam pela conferência cedo (veem 150 g) e esperam a trava.
      await naFilaDaTrava(2);
    } finally {
      await trava.soltar();
    }
    const r = await Promise.all(pagamentos);
    expect(r.sort()).toEqual(["reservou", SEM_ESTOQUE_PARA_O_CARRINHO].sort());
    expect(await reservadoAtivo(db, b.item, "cozinha")).toBe(150n * 10_000n);
  });

  it("4. o lock_timeout não fica na conexão do pool (depois de um \"Pagar\" recusado e de um que reservou)", async () => {
    const u = new URL(urlDoBancoDeTeste());
    u.searchParams.set("options", "-c role=erp_loja -c plan_cache_mode=force_generic_plan");
    const uma = criarBanco(u.href, 1);
    try {
      const b = await base("300");
      const c = corpo(b.prato);
      const trava = await travarNaOutraConexao(b.item);
      try {
        const r = await terminaRapido(pagarPedidoOnline(uma, c, { contaId: null }, new ProvedorPixSimulado(uma)));
        expect(r.erro?.message).toBe(ESTOQUE_OCUPADO_NO_PAGAR);
      } finally {
        await trava.soltar();
      }
      expect(await lockTimeout(uma)).toBe("0");
      expect((await pagarPedidoOnline(uma, c, { contaId: null }, new ProvedorPixSimulado(uma))).pedido.situacao).toBe("aguardando_pagamento");
      expect(await lockTimeout(uma)).toBe("0");
    } finally {
      await uma.destroy();
    }
  });
});
