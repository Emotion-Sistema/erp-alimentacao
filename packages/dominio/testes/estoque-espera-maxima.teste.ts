/**
 * Espera máxima pela trava do estoque no envio da comanda (plano G3, PR 3; decisão 0027, "espera máxima do estoque"; RC-01).
 * Contra PostgreSQL real, em conexões separadas: uma segura a trava da linha do item (`estoque_item ... FOR UPDATE`, como
 * outro envio no meio da transação) e outra envia. Com a trava presa além de ERP_ESPERA_ESTOQUE_MS, o envio recusa com
 * "Muitos pedidos ao mesmo tempo com este item. Toque em Enviar de novo." (conflito, motivo `estoque_ocupado`) sem gravar
 * nada; o toque de novo envia uma vez só. O `lock_timeout` vale só na trava dos itens: não passa para as outras travas da
 * mesma transação nem para a próxima transação da conexão. A confirmação do Pix e o "Pagar" da loja online esperam a
 * trava como sempre (o do totem está em totem-pedido.teste.ts). Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  abrirPedido,
  conferirEstoque,
  consumirNaTransacao,
  enviarRodada,
  enviarRodadaNaTrx,
  ErroDeRegra,
  ESPERA_DO_ESTOQUE_PADRAO_MS,
  esperaDoEstoqueEstourou,
  esperaDoEstoqueMs,
  ESTOQUE_OCUPADO,
  estoqueDoItem,
  lancarItem,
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
  traduzirEsperaDoEstoque,
  tratarAvisoPix,
  type Ator,
} from "../src/index";
import { reservadoAtivo } from "../src/estoque-reserva-saldo";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
/** A conexão que segura a trava do item (a "outra transação"). */
let travaDb: Banco;
let gerente: Ator;
let atendente: Ator;
let cat: number;
let chapa: number;
let pix: ProvedorPixSimulado;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
/** A espera máxima dos testes (ERP_ESPERA_ESTOQUE_MS): curta, para o arquivo não demorar. */
const ESPERA_MS = 300;
/** Quanto a trava fica presa nos testes de "espera como sempre": bem acima da espera máxima. */
const ALEM_DA_ESPERA_MS = 1200;
/** A recusa sai em ~300 ms; folgado para a máquina carregada do CI. Sem a espera máxima, a trava não solta e estoura isto. */
const RAPIDO_MS = 5000;
const ATE_A_TRAVA_MS = 10_000;
const criados: number[] = [];

beforeAll(async () => {
  db = bancoDeTeste();
  travaDb = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Espera máxima ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa EM ${sufixo}`, area: "cozinha" })).id;
  pix = new ProvedorPixSimulado(db);
});
beforeEach(() => {
  vi.stubEnv("ERP_ESPERA_ESTOQUE_MS", String(ESPERA_MS));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criados}::int[]), 'cancelado', ${gerente.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await travaDb.destroy();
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

async function comanda(prato: number, quantidade: number) {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  criados.push(pedidoId);
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: prato, quantidade });
  return { pedidoId, rodadaId };
}

/**
 * Outra transação trava a linha do item e segura até `soltar()`. Com `consumir`, é uma baixa de verdade (como outro envio
 * no meio da transação): trava pelo `consumirNaTransacao`, segura, e grava ao soltar.
 */
async function travarNaOutraConexao(itemId: number, consumir?: { ingredienteId: number; quantidade: string; chave: string }): Promise<{ soltar: () => Promise<void> }> {
  let liberar!: () => void;
  const solto = new Promise<void>((ok) => (liberar = ok));
  let pronto!: () => void;
  const travado = new Promise<void>((ok) => (pronto = ok));
  const fim = travaDb.transaction().execute(async (trx) => {
    if (consumir)
      await consumirNaTransacao(trx, { autorId: gerente.usuarioId, chave: consumir.chave, itens: [{ ingredienteId: consumir.ingredienteId, quantidade: consumir.quantidade }], motivo: "teste" });
    else await sql`SELECT id FROM estoque_item WHERE id = ${itemId} FOR UPDATE`.execute(trx);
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

/** Espera até `quantas` conexões estarem PARADAS na fila da trava do item (`travarItens`). */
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

/** Termina em até `ms`: devolve o erro de regra (ou o resultado) e quanto demorou; senão, falha dizendo que esperou. */
async function terminaRapido<T>(p: Promise<T>, ms = RAPIDO_MS): Promise<{ erro: ErroDeRegra | null; valor: T | null; ms: number }> {
  const t0 = performance.now();
  const corrida = await Promise.race([
    p.then(
      (valor) => ({ erro: null, valor }),
      (e: unknown) => {
        if (e instanceof ErroDeRegra) return { erro: e, valor: null };
        throw e;
      },
    ),
    new Promise<"demorou">((ok) => setTimeout(() => ok("demorou"), ms)),
  ]);
  if (corrida === "demorou") throw new Error(`demorou mais de ${ms} ms: esperou a trava sem limite`);
  return { ...corrida, ms: performance.now() - t0 };
}

/** O que o pedido (e o banco inteiro) gravou: movimentos de estoque, tickets, outbox e auditoria. */
async function contagens(pedidoId: number) {
  return (
    await sql<{ movimentos: number; tickets: number; outbox: number; movimentosTodos: number; ticketsTodos: number; outboxTodos: number; auditoriaDaRodada: number }>`SELECT
      (SELECT count(*)::int FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}) AS movimentos,
      (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
      (SELECT count(*)::int FROM outbox_evento WHERE dados ->> 'pedidoId' = ${String(pedidoId)}) AS outbox,
      (SELECT count(*)::int FROM estoque_movimento) AS "movimentosTodos",
      (SELECT count(*)::int FROM producao_ticket) AS "ticketsTodos",
      (SELECT count(*)::int FROM outbox_evento) AS "outboxTodos",
      (SELECT count(*)::int FROM auditoria WHERE alvo_tipo = 'pedido_rodada' AND alvo_id IN
        (SELECT id::text FROM pedido_rodada WHERE pedido_id = ${pedidoId})) AS "auditoriaDaRodada"`.execute(db)
  ).rows[0]!;
}

const total = async (ingredienteId: number) => (await estoqueDoItem(db, gerente, { ingredienteId })).total;
const ator = () => atendente as Ator & { unidadeId: number };
const estadoDa = async (rodadaId: number) => (await sql<{ estado: string }>`SELECT estado FROM pedido_rodada WHERE id = ${rodadaId}`.execute(db)).rows[0]!.estado;
const lockTimeout = async (b: Banco) => (await sql<{ v: string }>`SELECT current_setting('lock_timeout') AS v`.execute(b)).rows[0]!.v;

describe("ERP_ESPERA_ESTOQUE_MS (decidido: valor errado não sobe a gestão; instrumentation.ts confere ao ligar)", () => {
  it("sem a variável (ou vazia): 3000 ms; aceita inteiros de 100 a 10000", () => {
    expect(ESPERA_DO_ESTOQUE_PADRAO_MS).toBe(3000);
    expect(esperaDoEstoqueMs({})).toBe(3000);
    expect(esperaDoEstoqueMs({ ERP_ESPERA_ESTOQUE_MS: "" })).toBe(3000);
    expect(esperaDoEstoqueMs({ ERP_ESPERA_ESTOQUE_MS: "  " })).toBe(3000);
    expect(esperaDoEstoqueMs({ ERP_ESPERA_ESTOQUE_MS: "100" })).toBe(100);
    expect(esperaDoEstoqueMs({ ERP_ESPERA_ESTOQUE_MS: " 2500 " })).toBe(2500);
    expect(esperaDoEstoqueMs({ ERP_ESPERA_ESTOQUE_MS: "10000" })).toBe(10000);
  });

  it("recusa zero, negativo, decimal, texto, unidade e fora da faixa, dizendo o que pôr", () => {
    for (const v of ["0", "99", "10001", "-1", "1.5", "3s", "3000ms", "tres", "1e3", "0x10", "999999999"])
      expect(() => esperaDoEstoqueMs({ ERP_ESPERA_ESTOQUE_MS: v }), v).toThrow(/^ERP_ESPERA_ESTOQUE_MS inválida .*de 100 a 10000 \(milissegundos; sem ela, 3000\)\.$/);
  });

  it("com valor errado (se a gestão subisse assim), o envio para ANTES de abrir a transação: nada gravado", async () => {
    vi.stubEnv("ERP_ESPERA_ESTOQUE_MS", "3s");
    const b = await base("300");
    const { pedidoId, rodadaId } = await comanda(b.prato, 1);
    const antes = await contagens(pedidoId);
    await expect(enviarRodada(db, atendente, { pedidoId, rodadaId })).rejects.toThrow(/^ERP_ESPERA_ESTOQUE_MS inválida/);
    expect(await contagens(pedidoId)).toEqual(antes);
    expect(await estadoDa(rodadaId)).not.toBe("enviada");
    expect(await total(b.carne)).toBe("300");
  });

  it("só o 55P03 vira estoque_ocupado; outro erro (e um erro de regra com o mesmo código) sai como veio", () => {
    const e55 = Object.assign(new Error("canceling statement due to lock timeout"), { code: "55P03" });
    const traduzido = traduzirEsperaDoEstoque(e55, "teste") as ErroDeRegra;
    expect([traduzido.codigo, traduzido.message, traduzido.dados]).toEqual(["conflito", ESTOQUE_OCUPADO, { motivo: MOTIVO_ESTOQUE_OCUPADO }]);
    const outro = Object.assign(new Error("deadlock detected"), { code: "40P01" });
    expect(traduzirEsperaDoEstoque(outro, "teste")).toBe(outro);
    const regra = Object.assign(new ErroDeRegra("conflito", "x"), { code: "55P03" });
    expect(esperaDoEstoqueEstourou(regra)).toBe(false);
    expect(traduzirEsperaDoEstoque(regra, "teste")).toBe(regra);
  });
});

describe("envio da comanda com a trava do estoque presa", () => {
  it("1. presa além da espera máxima: recusa estoque_ocupado sem gravar nada; a outra transação conclui com uma baixa; o toque de novo envia uma vez só", async () => {
    const b = await base("300");
    const { pedidoId, rodadaId } = await comanda(b.prato, 1);
    const antes = await contagens(pedidoId);
    // A outra transação: uma baixa de 150 g de verdade, parada depois de travar o item.
    const chaveDaOutra = `em-outra-${randomUUID()}`;
    const trava = await travarNaOutraConexao(b.item, { ingredienteId: b.carne, quantidade: "150", chave: chaveDaOutra });
    const envio = enviarRodada(db, atendente, { pedidoId, rodadaId });
    try {
      const r = await terminaRapido(envio);
      expect(r.erro?.codigo).toBe("conflito"); // 409 na API
      expect(r.erro?.message).toBe(ESTOQUE_OCUPADO);
      expect(r.erro?.message).toBe("Muitos pedidos ao mesmo tempo com este item. Toque em Enviar de novo.");
      expect(r.erro?.dados).toEqual({ motivo: "estoque_ocupado" });
      // Esperou a trava (não recusou na hora) e desistiu perto da espera máxima.
      expect(r.ms).toBeGreaterThanOrEqual(ESPERA_MS - 20);
      // Nada gravado: nem baixa, nem ticket, nem outbox, nem auditoria (a recusa de saldo tem auditoria; esta não). A baixa
      // da outra transação ainda não foi gravada (COMMIT só ao soltar).
      expect(await contagens(pedidoId)).toEqual(antes);
    } finally {
      await trava.soltar();
      await envio.catch(() => undefined);
    }
    expect(await estadoDa(rodadaId)).not.toBe("enviada");
    // A outra transação concluiu: a baixa dela uma vez só.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_movimento WHERE chave = ${chaveDaOutra}`.execute(db)).rows[0]!.n).toBe(1);
    expect(await total(b.carne)).toBe("150");
    // "Toque em Enviar de novo": envia, com uma baixa e um ticket.
    const r2 = await enviarRodada(db, atendente, { pedidoId, rodadaId });
    expect(r2.repetido).toBe(false);
    expect(r2.tickets).toHaveLength(1);
    expect(await total(b.carne)).toBe("0");
    const enviado = await contagens(pedidoId);
    expect([enviado.movimentos, enviado.tickets]).toEqual([1, 1]);
    // E de novo: devolve o já enviado, sem baixa nem ticket novo.
    expect((await enviarRodada(db, atendente, { pedidoId, rodadaId })).repetido).toBe(true);
    expect(await contagens(pedidoId)).toEqual(enviado);
  });

  it("2. presa MENOS que a espera máxima: o envio espera, passa quando solta, uma baixa só", async () => {
    const b = await base("300");
    const { pedidoId, rodadaId } = await comanda(b.prato, 2);
    const trava = await travarNaOutraConexao(b.item);
    const envio = enviarRodada(db, atendente, { pedidoId, rodadaId });
    try {
      await naFilaDaTrava(1);
      expect(await aindaEsperando(envio)).toBe(true);
    } finally {
      await trava.soltar();
    }
    const r = await envio;
    expect(r.repetido).toBe(false);
    expect(await total(b.carne)).toBe("0");
    expect((await contagens(pedidoId)).movimentos).toBe(1);
  });

  it("3. depois da recusa, dois toques de novo ao mesmo tempo: um envia, o outro devolve o enviado; uma baixa e um ticket", async () => {
    const b = await base("300");
    const { pedidoId, rodadaId } = await comanda(b.prato, 2);
    const trava = await travarNaOutraConexao(b.item);
    try {
      const r = await terminaRapido(enviarRodada(db, atendente, { pedidoId, rodadaId }));
      expect(r.erro?.dados).toEqual({ motivo: MOTIVO_ESTOQUE_OCUPADO });
    } finally {
      await trava.soltar();
    }
    const [x, y] = await Promise.all([enviarRodada(db, atendente, { pedidoId, rodadaId }), enviarRodada(travaDb, atendente, { pedidoId, rodadaId })]);
    expect([x.repetido, y.repetido].sort()).toEqual([false, true]);
    const c = await contagens(pedidoId);
    expect([c.movimentos, c.tickets]).toEqual([1, 1]);
    expect(await total(b.carne)).toBe("0");
  });
});

describe("o lock_timeout não vaza para depois da trava dos itens", () => {
  it("4. na mesma transação: volta ao valor de antes (o padrão 0 e um valor já ligado), e a trava seguinte espera além da espera máxima", async () => {
    for (const antesDoEnvio of [null, "7s"]) {
      const b = await base("300");
      const outro = await base("10");
      const { pedidoId, rodadaId } = await comanda(b.prato, 1);
      const desfazer = new Error("desfazer");
      let depoisDaTrava = "";
      let esperouMs = 0;
      await db
        .transaction()
        .execute(async (trx) => {
          if (antesDoEnvio) await sql`SELECT set_config('lock_timeout', ${antesDoEnvio}, true)`.execute(trx);
          const r = await enviarRodadaNaTrx(trx, ator(), { pedidoId, rodadaId }, null, { esperaMaximaDoEstoqueMs: ESPERA_MS });
          expect(r.repetido).toBe(false);
          depoisDaTrava = await lockTimeout(trx);
          // Outra trava da MESMA transação (outro item, preso por outra conexão por bem mais que a espera máxima): espera e
          // passa. Se o lock_timeout tivesse ficado em 300 ms, aqui sairia 55P03.
          const trava = await travarNaOutraConexao(outro.item);
          const soltarDepois = esperar(ALEM_DA_ESPERA_MS).then(() => trava.soltar());
          const t0 = performance.now();
          await sql`SELECT id FROM estoque_item WHERE id = ${outro.item} FOR UPDATE`.execute(trx);
          esperouMs = performance.now() - t0;
          await soltarDepois;
          throw desfazer;
        })
        .catch((e: unknown) => {
          if (e !== desfazer) throw e;
        });
      expect(depoisDaTrava, String(antesDoEnvio)).toBe(antesDoEnvio ?? "0");
      expect(esperouMs).toBeGreaterThan(ESPERA_MS * 2);
      expect(await estadoDa(rodadaId)).not.toBe("enviada");
    }
  });

  it("5. na próxima transação da mesma conexão do pool: nem depois de um envio que passou, nem depois de uma recusa", async () => {
    const uma = criarBanco(urlDoBancoDeTeste(), 1);
    try {
      const pid = async () => (await sql<{ p: number }>`SELECT pg_backend_pid() AS p`.execute(uma)).rows[0]!.p;
      const conexao = await pid();
      const conferirConexao = async (rotulo: string) => {
        expect(await pid(), rotulo).toBe(conexao); // a mesma conexão do pool
        expect(await lockTimeout(uma), rotulo).toBe("0");
        // Uma transação nova nessa conexão espera uma trava presa por bem mais que a espera máxima.
        const outro = await base("10");
        const trava = await travarNaOutraConexao(outro.item);
        const soltarDepois = esperar(ALEM_DA_ESPERA_MS).then(() => trava.soltar());
        const t0 = performance.now();
        await uma.transaction().execute(async (trx) => {
          expect(await lockTimeout(trx), rotulo).toBe("0");
          await sql`SELECT id FROM estoque_item WHERE id = ${outro.item} FOR UPDATE`.execute(trx);
        });
        expect(performance.now() - t0, rotulo).toBeGreaterThan(ESPERA_MS * 2);
        await soltarDepois;
      };
      // a) Um envio que passou.
      const b = await base("300");
      const c1 = await comanda(b.prato, 1);
      expect((await enviarRodada(uma, atendente, c1)).repetido).toBe(false);
      await conferirConexao("depois do envio");
      // b) Um envio recusado por estoque ocupado (a transação voltou com o 55P03).
      const c2 = await comanda(b.prato, 1);
      const trava = await travarNaOutraConexao(b.item);
      try {
        const r = await terminaRapido(enviarRodada(uma, atendente, c2));
        expect(r.erro?.dados).toEqual({ motivo: MOTIVO_ESTOQUE_OCUPADO });
      } finally {
        await trava.soltar();
      }
      await conferirConexao("depois da recusa");
      expect((await enviarRodada(uma, atendente, c2)).repetido).toBe(false);
      expect(await total(b.carne)).toBe("0");
    } finally {
      await uma.destroy();
    }
  });
});

/** Um pedido da loja online pago por Pix, ainda esperando a confirmação (a reserva segura o estoque). Prato de 1 g. */
async function pagoEsperando(emUso: string, quantidade: number) {
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  const b = await base(emUso, "1");
  const chave = `em-${randomUUID()}`;
  await pagarPedidoOnline(
    db,
    { chave, receber: "retirada", itens: [{ produtoId: b.prato, quantidade }], cliente: { nome: "Cliente EM Teste", telefone: `3293${String(Date.now()).slice(-7)}` }, forma: "pix", totalVistoCentavos: 2500 * quantidade },
    { contaId: null },
    pix,
  );
  const x = (
    await sql<{ pedido: number; txid: string }>`SELECT o.pedido_id AS pedido, lp.txid FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
  criados.push(x.pedido);
  return { ...b, ...x };
}

describe("a confirmação do Pix e o Pagar da loja online NÃO têm espera máxima (com a variável curta, esperam a trava como sempre)", () => {
  it("6. confirmação do Pix com a trava presa bem além da espera máxima: espera e confirma (pago, uma baixa), sem estoque_ocupado", async () => {
    const b = await pagoEsperando("2", 2);
    const { aviso } = await pix.pagar(b.txid);
    const trava = await travarNaOutraConexao(b.item);
    let confirmacao: Promise<{ resultados: string[] }> | undefined;
    try {
      confirmacao = tratarAvisoPix(db, pix, aviso);
      await naFilaDaTrava(1);
      await esperar(ALEM_DA_ESPERA_MS);
      expect(await aindaEsperando(confirmacao)).toBe(true);
    } finally {
      await trava.soltar();
    }
    expect((await confirmacao!).resultados).toEqual(["pago"]);
    expect(await total(b.carne)).toBe("0");
    expect((await contagens(b.pedido)).movimentos).toBe(1);
    const lp = (await sql<{ estado: string }>`SELECT lp.estado FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.pedido_id = ${b.pedido}`.execute(db)).rows[0]!;
    expect(lp.estado).toBe("pago");
  });

  it("7. Pagar da loja online com a trava presa bem além da espera máxima: espera e reserva", async () => {
    await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
    const b = await base("300");
    const chave = `em-${randomUUID()}`;
    const corpo = { chave, receber: "retirada", itens: [{ produtoId: b.prato, quantidade: 1 }], cliente: { nome: "Cliente EM Teste", telefone: `3294${String(Date.now()).slice(-7)}` }, forma: "pix", totalVistoCentavos: 2500 };
    const trava = await travarNaOutraConexao(b.item);
    const pagar = pagarPedidoOnline(db, corpo, { contaId: null }, pix);
    try {
      await naFilaDaTrava(1);
      await esperar(ALEM_DA_ESPERA_MS);
      expect(await aindaEsperando(pagar)).toBe(true);
    } finally {
      await trava.soltar();
    }
    await pagar;
    const pedido = (await sql<{ pedido: number }>`SELECT pedido_id AS pedido FROM loja_pedido WHERE chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!.pedido;
    criados.push(pedido);
    expect(await reservadoAtivo(db, b.item, "cozinha")).toBe(150n * 10_000n);
  });
});
