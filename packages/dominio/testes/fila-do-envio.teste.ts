/**
 * A fila própria do envio (plano G3, PR 2; decisão 0027, "fila própria do envio"; RC-01). Contra PostgreSQL real, com os
 * papéis reais (a gestão no erp_app, a loja no erp_loja) e em várias conexões: a fila do envio é um pool pequeno, à parte,
 * que espera no máximo X ms por uma conexão livre. Cobre:
 * - os dois erros do pg-pool de verdade (todas ocupadas; conexão nova que não abre a tempo) e só eles viram a recusa;
 * - fila cheia: o envio e o "Pagar" recusam ANTES da transação, com "Muitos pedidos ao mesmo tempo", sem nada gravado; o
 *   mesmo toque depois passa, com uma baixa só;
 * - na disputa pelo mesmo item, os envios parados na trava ocupam só a fila do envio: a fila geral continua respondendo;
 * - concorrência com 12 envios e duas fichas com os mesmos itens em ordem trocada: nada negativo, nenhum 40P01, baixa exata,
 *   a fila nunca passa do tamanho dela;
 * - depois da transação do "Pagar" (provedor, cobrança em "aguardando"), tudo segue na fila geral.
 * Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { createServer, type Server, type Socket } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  abrirPedido,
  conferirEstoque,
  cpfFicticio,
  criarUsuario,
  enviarRodada,
  ErroDeRegra,
  estoqueDoItem,
  FILA_DO_ENVIO_CHEIA,
  lancarItem,
  MOTIVO_FILA_DO_ENVIO,
  pagarPedidoOnline,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  semConexaoATempo,
  SENHA_DE_TESTE,
  transacaoNaFilaDoEnvio,
  verPedido,
  type Ator,
  type ProvedorPix,
} from "../src/index";
import { reservadoAtivo } from "../src/estoque-reserva-saldo";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, prepararDados } from "./apoio";

let db: Banco;
/** A gestão no papel dela (erp_app): a fila geral das conferências de antes do envio. */
let appDb: Banco;
/** A loja no papel dela (erp_loja): a fila geral do "Pagar". */
let lojaDb: Banco;
/** A conexão que segura a trava do item (como um envio em andamento). */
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
/** Folga para a máquina carregada do CI: o que é "rápido" aqui termina bem antes disto. */
const RAPIDO_MS = 5000;
const ATE_A_TRAVA_MS = 10_000;
const criados: number[] = [];
/** As filas criadas pelos testes (fechadas no fim). */
const filas: Banco[] = [];

beforeAll(async () => {
  db = bancoDeTeste();
  travaDb = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  appDb = await bancoDoPapel(db, "erp_app");
  lojaDb = await bancoDaLoja(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Fila do envio ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa FE ${sufixo}`, area: "cozinha" })).id;
  pix = new ProvedorPixSimulado(lojaDb);
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criados}::int[]), 'cancelado', ${gerente.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  for (const f of filas) await f.destroy();
  await lojaDb.destroy();
  await appDb.destroy();
  await travaDb.destroy();
  await db.destroy();
});

/** Uma fila no papel dado (com as permissões da implantação, já aplicadas no beforeAll), com nome próprio no PostgreSQL. */
function filaDoPapel(papel: "erp_app" | "erp_loja", conexoes: number, esperaMs: number, app = `erp_fila_teste_${++n}`): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel} -c plan_cache_mode=force_generic_plan`);
  u.searchParams.set("application_name", app);
  const f = criarBanco(u.href, conexoes, { esperaPorConexaoMs: esperaMs });
  filas.push(f);
  return f;
}

/** Ocupa `quantas` conexões da fila (como envios parados) até `soltar()`. */
async function ocupar(fila: Banco, quantas = 1): Promise<() => Promise<void>> {
  let soltar!: () => void;
  const solto = new Promise<void>((ok) => (soltar = ok));
  const prontos: Promise<void>[] = [];
  const fins: Promise<void>[] = [];
  for (let i = 0; i < quantas; i++) {
    let pronto!: () => void;
    prontos.push(new Promise<void>((ok) => (pronto = ok)));
    fins.push(
      fila.connection().execute(async (c) => {
        await sql`SELECT 1`.execute(c);
        pronto();
        await solto;
      }),
    );
  }
  await Promise.all(prontos);
  return async () => {
    soltar();
    await Promise.all(fins);
  };
}

async function erroDe(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

async function erroDeRegra(p: Promise<unknown>): Promise<ErroDeRegra> {
  const e = await erroDe(p);
  if (e instanceof ErroDeRegra) return e;
  throw e;
}

/** Termina em até `ms` (ou falha dizendo que esperou). */
async function terminaEm<T>(p: Promise<T>, ms = RAPIDO_MS): Promise<{ valor: T; ms: number }> {
  const t0 = performance.now();
  const r = await Promise.race([p.then((valor) => ({ valor })), new Promise<"demorou">((ok) => setTimeout(() => ok("demorou"), ms))]);
  if (r === "demorou") throw new Error(`demorou mais de ${ms} ms`);
  return { valor: r.valor, ms: performance.now() - t0 };
}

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

/** Outra conexão trava a linha do item e segura até `soltar()`. */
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

/** Espera até `quantas` conexões estarem paradas na fila da trava do item (`travarItens`). */
async function naFilaDaTrava(quantas: number): Promise<void> {
  const ate = Date.now() + ATE_A_TRAVA_MS;
  for (;;) {
    const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FROM estoque_item e %FOR UPDATE OF e%'`.execute(db);
    if (r.rows[0]!.n >= quantas) return;
    if (Date.now() > ate) throw new Error(`${r.rows[0]!.n} de ${quantas} conexões chegaram à fila da trava do item`);
    await new Promise((ok) => setTimeout(ok, 20));
  }
}

/** Espera um INSERT na auditoria PARADO na trava da tabela (`wait_event_type = 'Lock'`): a gravação da auditoria começou. */
async function auditoriaParadaNaTabela(): Promise<void> {
  const ate = Date.now() + ATE_A_TRAVA_MS;
  for (;;) {
    const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%insert into "auditoria"%'`.execute(db);
    if (r.rows[0]!.n >= 1) return;
    if (Date.now() > ate) throw new Error("a auditoria da recusa não chegou ao banco (esperava a conexão em outra fila?)");
    await new Promise((ok) => setTimeout(ok, 20));
  }
}

/** A promessa ainda não terminou depois de `ms` (usada quando um sinal do banco já prova o que ela espera). */
async function aindaEsperando(p: Promise<unknown>, ms = 50): Promise<boolean> {
  const marca = Symbol("esperando");
  const r = await Promise.race([p.then(() => "ok", () => "erro"), new Promise((ok) => setTimeout(() => ok(marca), ms))]);
  return r === marca;
}

/** O que a rodada gravou: movimentos de estoque, consumo detalhado, tickets, outbox e o estado da rodada. */
async function gravado(pedidoId: number, rodadaId: number) {
  return (
    await sql<{ movimentos: number; consumo: number; tickets: number; outbox: number; estado: string; recusas: number }>`SELECT
      (SELECT count(*)::int FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}) AS movimentos,
      (SELECT count(*)::int FROM pedido_item_consumo c JOIN pedido_item i ON i.id = c.pedido_item_id WHERE i.rodada_id = ${rodadaId}) AS consumo,
      (SELECT count(*)::int FROM producao_ticket WHERE rodada_id = ${rodadaId}) AS tickets,
      (SELECT count(*)::int FROM outbox_evento WHERE dados ->> 'pedidoId' = ${String(pedidoId)}) AS outbox,
      (SELECT estado FROM pedido_rodada WHERE id = ${rodadaId}) AS estado,
      (SELECT count(*)::int FROM auditoria WHERE acao = 'pedidos.lancar' AND resultado = 'recusado' AND alvo_tipo = 'pedido_rodada' AND alvo_id = ${String(rodadaId)}) AS recusas`.execute(db)
  ).rows[0]!;
}

const total = async (ingredienteId: number) => (await estoqueDoItem(db, gerente, { ingredienteId })).total;

/** Um servidor que aceita a conexão e nunca responde: a conexão nova com o "banco" não abre a tempo. */
async function servidorMudo(): Promise<{ porta: number; fechar: () => Promise<void> }> {
  const abertas = new Set<Socket>();
  const s: Server = createServer((c) => {
    abertas.add(c);
    c.on("close", () => abertas.delete(c));
  });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const porta = (s.address() as { port: number }).port;
  return {
    porta,
    fechar: async () => {
      for (const c of abertas) c.destroy();
      await new Promise<void>((ok) => s.close(() => ok()));
    },
  };
}

describe("o pg-pool de verdade: só a falta de conexão a tempo vira a recusa", () => {
  it("todas as conexões ocupadas: o pg-pool desiste depois da espera, e semConexaoATempo reconhece", async () => {
    const fila = filaDoPapel("erp_app", 1, 300);
    const soltar = await ocupar(fila);
    try {
      const t0 = performance.now();
      const e = await erroDe(sql`SELECT 1`.execute(fila));
      const ms = performance.now() - t0;
      expect(semConexaoATempo(e), String(e)).toBe(true);
      expect(ms).toBeGreaterThanOrEqual(250);
      expect(ms).toBeLessThan(RAPIDO_MS);
    } finally {
      await soltar();
    }
    // Solta: a mesma fila volta a atender.
    expect((await sql<{ x: number }>`SELECT 1 AS x`.execute(fila)).rows[0]!.x).toBe(1);
  });

  it("a conexão nova não abre a tempo (servidor que não responde): o pg-pool desiste, e semConexaoATempo reconhece", async () => {
    const mudo = await servidorMudo();
    const fila = criarBanco(`postgres://ninguem:nada@127.0.0.1:${mudo.porta}/nenhum_teste`, 1, { esperaPorConexaoMs: 300 });
    try {
      const e = await erroDe(terminaEm(sql`SELECT 1`.execute(fila)));
      expect(semConexaoATempo(e), String(e)).toBe(true);
    } finally {
      await fila.destroy().catch(() => undefined);
      await mudo.fechar();
    }
  });

  it("outros erros não: regra, erro qualquer, conexão recusada (porta fechada)", async () => {
    expect(semConexaoATempo(new ErroDeRegra("conflito", "timeout exceeded when trying to connect"))).toBe(false);
    expect(semConexaoATempo(new Error("timeout exceeded"))).toBe(false);
    expect(semConexaoATempo("timeout exceeded when trying to connect")).toBe(false);
    const mudo = await servidorMudo();
    const porta = mudo.porta;
    await mudo.fechar();
    const fila = criarBanco(`postgres://ninguem:nada@127.0.0.1:${porta}/nenhum_teste`, 1, { esperaPorConexaoMs: 2000 });
    try {
      const e = await erroDe(sql`SELECT 1`.execute(fila));
      expect(semConexaoATempo(e), String(e)).toBe(false);
      // E pela transação do envio: sai como veio (não vira "Muitos pedidos").
      const t = await erroDe(transacaoNaFilaDoEnvio(fila, "enviar", async () => 1));
      expect(t).not.toBeInstanceOf(ErroDeRegra);
    } finally {
      await fila.destroy().catch(() => undefined);
    }
  });

  it("transacaoNaFilaDoEnvio: o mesmo erro DEPOIS de a transação começar sai como veio, e a transação é desfeita", async () => {
    const fila = filaDoPapel("erp_app", 1, 300);
    const marca = `fe-${randomUUID()}`;
    const e = await erroDe(
      transacaoNaFilaDoEnvio(fila, "enviar", async (trx) => {
        await sql`INSERT INTO limite_tentativa (chave, janela, contagem) VALUES (${marca}, now(), 1)`.execute(trx);
        throw new Error("timeout exceeded when trying to connect");
      }),
    );
    expect(e).not.toBeInstanceOf(ErroDeRegra);
    expect((e as Error).message).toBe("timeout exceeded when trying to connect");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM limite_tentativa WHERE chave = ${marca}`.execute(db)).rows[0]!.n).toBe(0);
  });
});

describe("envio da comanda pela fila do envio (gestão, erp_app)", () => {
  it("1. fila cheia: recusa depois da espera, ANTES da transação: nada gravado, nada auditado; o mesmo toque depois envia, com uma baixa só", async () => {
    const b = await base("300");
    const { pedidoId, rodadaId } = await comanda(b.prato, 2);
    const antes = await gravado(pedidoId, rodadaId);
    const fila = filaDoPapel("erp_app", 1, 800);
    const soltar = await ocupar(fila);
    let erro: ErroDeRegra;
    let ms: number;
    try {
      const r = await terminaEm(erroDeRegra(enviarRodada(appDb, atendente, { pedidoId, rodadaId }, { filaDoEnvio: fila })));
      erro = r.valor;
      ms = r.ms;
      // Nada gravado enquanto a fila estava cheia.
      expect(await gravado(pedidoId, rodadaId)).toEqual(antes);
    } finally {
      await soltar();
    }
    expect([erro.codigo, erro.message, erro.dados]).toEqual(["conflito", FILA_DO_ENVIO_CHEIA.enviar, { motivo: MOTIVO_FILA_DO_ENVIO }]);
    expect(ms).toBeGreaterThanOrEqual(700);
    expect(antes).toMatchObject({ movimentos: 0, consumo: 0, tickets: 0, outbox: 0, recusas: 0 });
    expect(antes.estado).not.toBe("enviada");
    expect(await total(b.carne)).toBe("300");
    // O mesmo toque, com a fila livre: envia e baixa uma vez.
    const r = await enviarRodada(appDb, atendente, { pedidoId, rodadaId }, { filaDoEnvio: fila });
    expect(r.repetido).toBe(false);
    expect(r.tickets).toHaveLength(1);
    expect(await total(b.carne)).toBe("0");
    const depois = await gravado(pedidoId, rodadaId);
    expect(depois).toMatchObject({ movimentos: 1, tickets: 1, estado: "enviada", recusas: 0 });
    // O toque repetido (a tela tentou de novo): o mesmo envio, sem baixa nova.
    expect((await enviarRodada(appDb, atendente, { pedidoId, rodadaId }, { filaDoEnvio: fila })).repetido).toBe(true);
    expect(await gravado(pedidoId, rodadaId)).toEqual(depois);
  });

  it("2. disputa pelo mesmo item: os envios parados na trava ocupam só a fila do envio; a fila geral responde; um 3º envio recusa sem gravar e passa depois", async () => {
    const quente = await base("300");
    const outro = await base("150");
    const a = await comanda(quente.prato, 1);
    const c = await comanda(quente.prato, 1);
    const terceiro = await comanda(outro.prato, 1);
    // A fila geral pequena (2 conexões, espera sem limite, como a geral de verdade) e a do envio (2 conexões, 1,5 s).
    const geral = filaDoPapel("erp_app", 2, 0);
    const fila = filaDoPapel("erp_app", 2, 1500);
    const trava = await travarNaOutraConexao(quente.item);
    const e1 = enviarRodada(geral, atendente, a, { filaDoEnvio: fila });
    const e2 = enviarRodada(geral, atendente, c, { filaDoEnvio: fila });
    let recusa: ErroDeRegra;
    try {
      await naFilaDaTrava(2);
      // As 2 da fila do envio esperam a trava; a fila geral segue livre: a comanda abre na hora (com uma fila só, esperaria).
      const tela = await terminaEm(verPedido(geral, atendente, terceiro.pedidoId), 3000);
      expect(tela.valor.id).toBe(terceiro.pedidoId);
      // Um envio de OUTRO item: espera a fila do envio no máximo 1,5 s e recusa, sem gravar nada.
      recusa = (await terminaEm(erroDeRegra(enviarRodada(geral, atendente, terceiro, { filaDoEnvio: fila })))).valor;
      expect(await gravado(terceiro.pedidoId, terceiro.rodadaId)).toMatchObject({ movimentos: 0, consumo: 0, tickets: 0, outbox: 0, recusas: 0 });
    } finally {
      await trava.soltar();
    }
    expect(recusa.message).toBe(FILA_DO_ENVIO_CHEIA.enviar);
    const [r1, r2] = await Promise.all([e1, e2]);
    expect([r1.repetido, r2.repetido]).toEqual([false, false]);
    expect(await total(quente.carne)).toBe("0");
    expect((await gravado(a.pedidoId, a.rodadaId)).movimentos).toBe(1);
    expect((await gravado(c.pedidoId, c.rodadaId)).movimentos).toBe(1);
    // O 3º toca de novo e passa.
    expect((await enviarRodada(geral, atendente, terceiro, { filaDoEnvio: fila })).repetido).toBe(false);
    expect(await total(outro.carne)).toBe("0");
  });

  it("3. concorrência: 12 envios, duas fichas com os mesmos itens em ordem trocada, fila de 3: nada negativo, nenhum 40P01, baixa exata, nunca mais de 3 conexões", async () => {
    // CAUSA NÃO ENCONTRADA (CI do PR 678, job 161923718179, 28/12/2026): um envio da PRIMEIRA leva (a espera começou menos
    // de 0,5 s depois do início do caso) esperou a trava do estoque os 3,0 s da espera máxima padrão (PR 3) e recusou com
    // "Toque em Enviar de novo". O caso inteiro levou 3,77 s, houve 1 recusa só por isso e nenhum deadlock. O revisor tentou
    // reproduzir com a espera de 3 s em 230 rodadas (CPU cheia, VACUUM junto) e não conseguiu; aqui também não.
    // Este caso mede a concorrência (nada negativo, nenhum deadlock, baixa exata), não a espera máxima (que tem testes
    // próprios): a espera do estoque fica no teto (10 s), como no caso 4. Para não esconder a parada, o caso mede a maior
    // espera por trava (pg_stat_activity) e, passando de 2 s, escreve na saída quem segurava a trava (pg_blocking_pids); se
    // alguma recusa não for por saldo, a falha traz esse retrato.
    vi.stubEnv("ERP_ESPERA_ESTOQUE_MS", "10000");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const pao = (await salvarIngrediente(db, gerente, { nome: nome("Pão"), unidadeBase: "g", area: "cozinha" })).id;
    const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
    await registrarEntrada(db, gerente, {
      itens: [
        { ingredienteId: pao, quantidade: "800", local: "em_uso", valorCentavos: 800 },
        { ingredienteId: carne, quantidade: "800", local: "em_uso", valorCentavos: 800 },
      ],
    });
    const x = await salvarProduto(db, gerente, { nome: nome("X"), categoriaId: cat, precoCentavos: 2000, tipoProducaoId: chapa, tempoPreparoMin: 5 });
    const y = await salvarProduto(db, gerente, { nome: nome("Y"), categoriaId: cat, precoCentavos: 2000, tipoProducaoId: chapa, tempoPreparoMin: 5 });
    await salvarFicha(db, gerente, { tipo: "produto", produtoId: x.id, receita: { rende: "1", itens: [{ ingredienteId: pao, quantidade: "100" }, { ingredienteId: carne, quantidade: "100" }] } });
    await salvarFicha(db, gerente, { tipo: "produto", produtoId: y.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "100" }, { ingredienteId: pao, quantidade: "100" }] } });
    const pedidos: { pedidoId: number; rodadaId: number }[] = [];
    for (let i = 0; i < 12; i++) pedidos.push(await comanda(i % 2 ? y.id : x.id, 1));
    const app = `erp_fila_conc_${sufixo}`;
    const fila = filaDoPapel("erp_app", 3, 15_000, app);
    const deadlocks = async () => {
      await sql`SELECT pg_stat_clear_snapshot()`.execute(db);
      return Number((await sql<{ n: string }>`SELECT deadlocks::text AS n FROM pg_stat_database WHERE datname = current_database()`.execute(db)).rows[0]!.n);
    };
    const deadlocksAntes = await deadlocks();
    let maximo = 0;
    let rodando = true;
    /** A maior espera por trava vista entre os envios deste caso e, acima de 2 s, quem segurava a trava naquela hora. */
    let maiorEsperaMs = 0;
    let quemSegurava: unknown = null;
    const amostras = (async () => {
      while (rodando) {
        const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND application_name = ${app}`.execute(db);
        maximo = Math.max(maximo, r.rows[0]!.n);
        const espera = (
          await sql<{ pid: number; ms: number; espera: string; consulta: string; segurando: unknown }>`
            SELECT a.pid, (extract(epoch FROM clock_timestamp() - a.query_start) * 1000)::int AS ms,
              a.wait_event_type || ':' || a.wait_event AS espera, left(a.query, 160) AS consulta,
              (SELECT json_agg(json_build_object('pid', b.pid, 'app', b.application_name, 'usuario', b.usename, 'estado', b.state,
                  'espera', b.wait_event_type || ':' || b.wait_event, 'backend', b.backend_type,
                  'transacao_ms', (extract(epoch FROM clock_timestamp() - b.xact_start) * 1000)::int, 'consulta', left(b.query, 160)))
                 FROM pg_stat_activity b WHERE b.pid = ANY (pg_blocking_pids(a.pid))) AS segurando
            FROM pg_stat_activity a
            WHERE a.datname = current_database() AND a.application_name = ${app} AND a.wait_event_type = 'Lock'
            ORDER BY ms DESC LIMIT 1`.execute(db)
        ).rows[0];
        if (espera && espera.ms > maiorEsperaMs) {
          maiorEsperaMs = espera.ms;
          if (espera.ms >= 2000) quemSegurava = espera;
        }
        await new Promise((ok) => setTimeout(ok, 10));
      }
    })();
    const r = await Promise.allSettled(pedidos.map((p) => enviarRodada(appDb, atendente, p, { filaDoEnvio: fila })));
    rodando = false;
    await amostras;
    if (quemSegurava) console.error(JSON.stringify({ nivel: "aviso", mensagem: "fila do envio, caso 3: espera longa pela trava do estoque", maiorEsperaMs, quemSegurava }));
    const retrato = JSON.stringify({ maiorEsperaMs, quemSegurava });
    const enviados = r.flatMap((x, i) => (x.status === "fulfilled" ? [pedidos[i]!] : []));
    const recusas = r.flatMap((x) => (x.status === "rejected" ? [x.reason as unknown] : []));
    // 800 g de cada: 8 lanches. Os outros 4 recusam por saldo (nunca por deadlock, nunca por erro do banco).
    expect(enviados, retrato).toHaveLength(8);
    for (const e of recusas) {
      expect(e, String(e)).toBeInstanceOf(ErroDeRegra);
      expect((e as ErroDeRegra).message, retrato).toMatch(/^Não dá para enviar: sem saldo/);
    }
    expect(await total(pao)).toBe("0");
    expect(await total(carne)).toBe("0");
    const negativos = await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_saldo s JOIN estoque_item e ON e.id = s.item_id
      WHERE e.ingrediente_id IN (${pao}, ${carne}) AND s.quantidade < 0`.execute(db);
    expect(negativos.rows[0]!.n).toBe(0);
    const porRodada = await Promise.all(pedidos.map((p) => gravado(p.pedidoId, p.rodadaId)));
    const movimentosDoEnviado = porRodada.find((g) => g.estado === "enviada")!.movimentos;
    expect(movimentosDoEnviado).toBeGreaterThan(0);
    for (const [i, g] of porRodada.entries()) {
      const foi = enviados.includes(pedidos[i]!);
      expect(g, String(i)).toMatchObject(foi ? { estado: "enviada", movimentos: movimentosDoEnviado, tickets: 1 } : { movimentos: 0, tickets: 0, outbox: 0 });
    }
    expect(maximo).toBeGreaterThan(0);
    expect(maximo).toBeLessThanOrEqual(3);
    // O contador de deadlocks do PostgreSQL é gravado com até 1 s de atraso.
    await new Promise((ok) => setTimeout(ok, 1500));
    expect(await deadlocks()).toBe(deadlocksAntes);
    // Tocar de novo nos enviados não baixa outra vez.
    for (const p of enviados) expect((await enviarRodada(appDb, atendente, p, { filaDoEnvio: fila })).repetido).toBe(true);
    expect(await total(pao)).toBe("0");
  });

  it("4. espera curta com a trava presa: quem não pega conexão recusa sem gravar; tocando de novo, a conta fecha (5 de 8, uma baixa cada)", async () => {
    // Este caso segura a trava do estoque por mais de 3 s (a espera máxima padrão do PR 3): mede só a fila do envio, então a
    // espera do estoque fica no teto (10 s), e os 2 com conexão continuam parados na trava até ela soltar.
    vi.stubEnv("ERP_ESPERA_ESTOQUE_MS", "10000");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const b = await base("750");
    const pedidos: { pedidoId: number; rodadaId: number }[] = [];
    for (let i = 0; i < 8; i++) pedidos.push(await comanda(b.prato, 1));
    const fila = filaDoPapel("erp_app", 2, 400);
    const trava = await travarNaOutraConexao(b.item);
    const envios = pedidos.map((p) => enviarRodada(appDb, atendente, p, { filaDoEnvio: fila }).then(() => "enviado" as const, (e: unknown) => e));
    let primeira: unknown[];
    try {
      await naFilaDaTrava(2);
      // Os 6 sem conexão recusam enquanto a trava ainda está presa.
      const recusados = (await terminaEm(Promise.all(envios.map((e) => Promise.race([e, new Promise((ok) => setTimeout(() => ok("parado"), 3000))]))))).valor;
      expect(recusados.filter((x) => x === "parado")).toHaveLength(2);
      for (const x of recusados.filter((x) => x !== "parado")) expect((x as ErroDeRegra).message).toBe(FILA_DO_ENVIO_CHEIA.enviar);
      for (const [i, x] of recusados.entries()) if (x !== "parado") expect(await gravado(pedidos[i]!.pedidoId, pedidos[i]!.rodadaId)).toMatchObject({ movimentos: 0, tickets: 0, outbox: 0, recusas: 0 });
      primeira = recusados;
    } finally {
      await trava.soltar();
    }
    expect(await Promise.all(envios.filter((_, i) => primeira[i] === "parado"))).toEqual(["enviado", "enviado"]);
    // Os 6 tocam de novo (a tela tenta de novo) até sair: 3 passam (há 750 g = 5 lanches) e 3 recusam por saldo.
    const finais: string[] = [];
    for (const [i, p] of pedidos.entries()) {
      if (primeira[i] === "parado") continue;
      for (;;) {
        const e = await erroDe(enviarRodada(appDb, atendente, p, { filaDoEnvio: fila })).catch(() => "enviado" as const);
        if (e === "enviado") {
          finais.push("enviado");
          break;
        }
        if (e instanceof ErroDeRegra && e.message === FILA_DO_ENVIO_CHEIA.enviar) continue;
        expect((e as ErroDeRegra).message).toMatch(/^Não dá para enviar: sem saldo/);
        finais.push("sem saldo");
        break;
      }
    }
    expect(finais.filter((x) => x === "enviado")).toHaveLength(3);
    expect(await total(b.carne)).toBe("0");
    for (const p of pedidos) {
      const g = await gravado(p.pedidoId, p.rodadaId);
      expect(g.movimentos).toBe(g.estado === "enviada" ? 1 : 0);
    }
  });
});

describe("o que fica na fila geral, mesmo com a fila do envio cheia (revisão do PR 559, B2)", () => {
  it("7. as conferências de antes do envio (quem lança, a liberação do supervisor) rodam na fila geral", async () => {
    const login = `fe.sup.${sufixo}.${++n}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup FE ${n}`, login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
    const b = await base("0");
    const { pedidoId, rodadaId } = await comanda(b.prato, 1);
    const fila = filaDoPapel("erp_app", 1, 800);
    const soltar = await ocupar(fila);
    try {
      // Senha errada de quem libera: a conferência responde (na fila geral), sem esperar a fila do envio, que está cheia.
      // Se ela rodasse na fila do envio, sairia o erro cru do pg-pool depois da espera.
      const errada = await terminaEm(erroDe(enviarRodada(appDb, atendente, { pedidoId, rodadaId, liberacao: { login, senha: "senha-errada-123" } }, { filaDoEnvio: fila })));
      expect(errada.valor, String(errada.valor)).toBeInstanceOf(ErroDeRegra);
      expect([(errada.valor as ErroDeRegra).codigo, (errada.valor as ErroDeRegra).message]).toEqual(["sem_permissao", "Login ou senha de quem libera incorretos."]);
      // Senha certa: as conferências passam (na fila geral) e só a transação espera a fila do envio: a recusa de fila cheia.
      const certa = await terminaEm(erroDe(enviarRodada(appDb, atendente, { pedidoId, rodadaId, liberacao: { login, senha: SENHA_DE_TESTE } }, { filaDoEnvio: fila })));
      expect(certa.valor, String(certa.valor)).toBeInstanceOf(ErroDeRegra);
      expect((certa.valor as ErroDeRegra).message).toBe(FILA_DO_ENVIO_CHEIA.enviar);
      expect(await gravado(pedidoId, rodadaId)).toMatchObject({ movimentos: 0, tickets: 0, outbox: 0, recusas: 0 });
    } finally {
      await soltar();
    }
  });

  it("8. a auditoria da recusa por falta de saldo vai pela fila geral: com a fila do envio cheia no instante dela, não se perde", async () => {
    const b = await base("150");
    const primeiro = await comanda(b.prato, 1);
    const segundo = await comanda(b.prato, 1);
    const fila = filaDoPapel("erp_app", 1, 3000);
    const quartoDb = bancoDeTeste();
    const quintoDb = bancoDeTeste();
    const trava = await travarNaOutraConexao(b.item);
    let soltarFila: (() => Promise<void>) | null = null;
    try {
      // O 1º envio (fora da fila do envio) chega antes à trava; o 2º, pela fila do envio, segura a única conexão dela.
      const c = enviarRodada(quartoDb, atendente, primeiro);
      await naFilaDaTrava(1);
      const a = enviarRodada(appDb, atendente, segundo, { filaDoEnvio: fila }).then(
        (r) => r,
        (e: unknown) => e,
      );
      await naFilaDaTrava(2);
      // Alguém já espera na fila do envio: quando o 2º soltar a conexão (a transação volta com o "sem saldo"), ela vai para
      // esse alguém, e a fila do envio fica cheia enquanto a auditoria da recusa é gravada.
      const ocupando = ocupar(fila).then((soltar) => (soltarFila = soltar));
      await new Promise((ok) => setTimeout(ok, 300));
      // Sinal de ordem pelo banco, sem relógio: outra conexão segura a tabela da auditoria; o INSERT da recusa fica parado
      // nela (visível no pg_stat_activity), e nesse instante a fila do envio já tem de estar tomada e o envio sem resposta.
      // Se a auditoria fosse pela fila do envio, o INSERT nem chegaria ao banco (esperaria a conexão) e isto falharia.
      let soltarTabela!: () => void;
      const tabelaSolta = new Promise<void>((ok) => (soltarTabela = ok));
      let tabelaPresa!: () => void;
      const presa = new Promise<void>((ok) => (tabelaPresa = ok));
      const portao = quintoDb.transaction().execute(async (trx) => {
        await sql`LOCK TABLE auditoria IN SHARE MODE`.execute(trx);
        tabelaPresa();
        await tabelaSolta;
      });
      await presa;
      try {
        await trava.soltar();
        expect((await c).repetido).toBe(false);
        await auditoriaParadaNaTabela();
        await ocupando;
        expect(soltarFila).not.toBeNull();
        expect(await aindaEsperando(a)).toBe(true);
      } finally {
        soltarTabela();
        await portao;
      }
      const recusa = await a;
      expect(recusa, String(recusa)).toBeInstanceOf(ErroDeRegra);
      expect((recusa as ErroDeRegra).message).toMatch(/^Não dá para enviar: sem saldo/);
      const auditoria = (
        await sql<{ motivo: string; mensagem: string }>`SELECT detalhes ->> 'motivo' AS motivo, detalhes ->> 'mensagem' AS mensagem FROM auditoria
          WHERE acao = 'pedidos.lancar' AND resultado = 'recusado' AND alvo_tipo = 'pedido_rodada' AND alvo_id = ${String(segundo.rodadaId)}`.execute(db)
      ).rows;
      expect(auditoria).toEqual([{ motivo: "sem_saldo", mensagem: (recusa as ErroDeRegra).message }]);
      expect(await total(b.carne)).toBe("0");
      expect((await gravado(segundo.pedidoId, segundo.rodadaId)).movimentos).toBe(0);
    } finally {
      if (soltarFila) await (soltarFila as () => Promise<void>)();
      await trava.soltar().catch(() => undefined);
      await quartoDb.destroy();
      await quintoDb.destroy();
    }
  });
});

describe("o \"Pagar\" da loja online pela fila do envio (erp_loja)", () => {
  const corpoDoPagar = (prato: number, quantidade: number) => ({
    chave: `fe-${randomUUID()}`,
    receber: "retirada",
    itens: [{ produtoId: prato, quantidade }],
    cliente: { nome: "Cliente FE Teste", telefone: `3293${String(Date.now()).slice(-7)}` },
    forma: "pix",
    totalVistoCentavos: 2500 * quantidade,
  });
  const doCarrinho = async (chave: string) =>
    (
      await sql<{ pedido: number; estado: string; copia: string | null }>`SELECT o.pedido_id AS pedido, lp.estado, lp.copia_e_cola AS copia
        FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
    ).rows;
  const pedidosNoBanco = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido`.execute(db)).rows[0]!.n;

  it("5. fila cheia: \"Toque em Pagar de novo\", sem pedido, reserva nem cobrança; a mesma chave depois faz UM pedido, com a reserva", async () => {
    await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
    const b = await base("300");
    const corpo = corpoDoPagar(b.prato, 2);
    const fila = filaDoPapel("erp_loja", 1, 800);
    const antes = await pedidosNoBanco();
    const soltar = await ocupar(fila);
    let erro: ErroDeRegra;
    try {
      erro = (await terminaEm(erroDeRegra(pagarPedidoOnline(lojaDb, corpo, { contaId: null, filaDoEnvio: fila }, pix)))).valor;
    } finally {
      await soltar();
    }
    expect([erro.codigo, erro.message]).toEqual(["conflito", FILA_DO_ENVIO_CHEIA.pagar]);
    expect(await doCarrinho(corpo.chave)).toEqual([]);
    expect(await pedidosNoBanco()).toBe(antes);
    expect(await reservadoAtivo(db, b.item, "cozinha")).toBe(0n);
    // O mesmo "Pagar" (a mesma chave e o mesmo corpo), com a fila livre: o pedido, a reserva e o Pix.
    const r = await pagarPedidoOnline(lojaDb, corpo, { contaId: null, filaDoEnvio: fila }, pix);
    expect(r.pedido.situacao).toBe("aguardando_pagamento");
    const feito = await doCarrinho(corpo.chave);
    expect(feito).toHaveLength(1);
    criados.push(feito[0]!.pedido);
    expect(feito[0]!.estado).toBe("aguardando");
    expect(await reservadoAtivo(db, b.item, "cozinha")).toBe(300n * 10_000n);
    // Repetido: o mesmo pedido, nada novo.
    await pagarPedidoOnline(lojaDb, corpo, { contaId: null, filaDoEnvio: fila }, pix);
    expect(await doCarrinho(corpo.chave)).toEqual(feito);
    expect(await pedidosNoBanco()).toBe(antes + 1);
    expect(await reservadoAtivo(db, b.item, "cozinha")).toBe(300n * 10_000n);
    expect(await total(b.carne)).toBe("300");
  });

  it("6. depois da transação (o provedor gera o Pix, a cobrança vai a \"aguardando\"), tudo segue na fila geral: a fila do envio ocupada não deixa nada pela metade", async () => {
    await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
    const b = await base("150");
    const corpo = corpoDoPagar(b.prato, 1);
    const fila = filaDoPapel("erp_loja", 1, 500);
    let soltar: (() => Promise<void>) | null = null;
    // O provedor, enquanto gera o Pix (já fora da transação), ocupa a única conexão da fila do envio.
    const ocupaAFila = new Proxy(pix as ProvedorPix, {
      get(alvo, k) {
        if (k === "criarCobranca")
          return async (x: Parameters<ProvedorPix["criarCobranca"]>[0]) => {
            soltar = await ocupar(fila);
            return alvo.criarCobranca(x);
          };
        const v: unknown = Reflect.get(alvo, k, alvo);
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(alvo) : v;
      },
    });
    try {
      const r = await terminaEm(pagarPedidoOnline(lojaDb, corpo, { contaId: null, filaDoEnvio: fila }, ocupaAFila));
      expect(r.valor.pedido.situacao).toBe("aguardando_pagamento");
      expect(soltar).not.toBeNull();
    } finally {
      if (soltar) await (soltar as () => Promise<void>)();
    }
    const feito = await doCarrinho(corpo.chave);
    expect(feito).toHaveLength(1);
    criados.push(feito[0]!.pedido);
    expect(feito[0]!.estado).toBe("aguardando");
    expect(feito[0]!.copia).toBeTruthy();
    expect(await reservadoAtivo(db, b.item, "cozinha")).toBe(150n * 10_000n);
  });
});
