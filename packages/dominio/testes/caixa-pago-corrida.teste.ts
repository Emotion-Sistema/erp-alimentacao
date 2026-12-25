/**
 * O Pago do caixa trava o pedido e fecha NA MESMA transação (pendência do PR 426). Contra PostgreSQL real, só com dados
 * fictícios.
 *
 * Antes, o Pago gravava o pagamento numa transação e fechava o pedido em outra: entre as duas, quem pegasse o pedido via
 * "pago, entregue e aberto" (o estorno entrava ali e reabria a conta que o caixa acabara de dar como paga). Agora o Pago, a
 * conta quitada e o fechamento são uma coisa só, na ordem única de travas (pedido, saída, entrega, prestação/conta).
 *
 * Cobre: o Pago e o "Marcar Pago" da conta zerada esperam a trava do pedido ANTES de escrever qualquer coisa (conferido no
 * próprio PostgreSQL: o processo do Pago está parado na trava do pedido e ainda não tem trava de escrita em tabela nenhuma)
 * e, ao terminar, já deixam o pedido fechado (o primeiro que pega o pedido depois nunca o vê pago e aberto); o pagamento que
 * não quita não fecha; o toque junto sobre um dado antigo (pago, entregue e aberto) fecha uma vez só; o caixa fechado no meio
 * do Pago ou do estorno vira recusa clara (não erro 500); as corridas Pago x estorno do caixa, Pago x Entregue e Pago x
 * cancelar item x desistir, com cada desfecho forçado em rodadas próprias e o resto livre (sem impasse 40P01, um fechamento
 * só, nunca pago e aberto); nada disso baixa estoque nem cria ticket a mais (RC-01).
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  calcularConta,
  cancelarItemEnviado,
  conferirEstoque,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  desistirDoPedido,
  entrar,
  enviarRodada,
  ErroDeRegra,
  estornarPagamento,
  fecharCaixa,
  gravarPagamentoNaConta,
  lancarItem,
  marcarRodadaEntregue,
  quitarSemValor,
  receberPagamento,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  sessaoAbertaDe,
  situacaoDoCaixa,
  type Ator,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
/** Conexões só para olhar o PostgreSQL (a fila das travas), fora do grupo que as ações usam. */
let olho: Banco;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let unidadeId: number;
let burger: number;
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const ch = () => `pagotx-${s}-${++n}`;
const sup = { login: `pagotx.sup.${s}`, senha: SENHA_DE_TESTE };
/** Rodadas de cada corrida: um terço força um desfecho, um terço o outro, um terço é livre. */
const RODADAS = 12;
const PRECO = 2500;
/** Quem abriu caixa no teste (o fim fecha todos). */
const caixas: number[] = [];
/**
 * Atraso que varre a janela da corrida livre (0 a 200 ms, de rodada em rodada): sem ele, o lado mais rápido vence sempre (o
 * estorno confere a senha do supervisor antes de travar; o Pago confere o caixa aberto).
 */
const varrer = <T>(rodada: number, f: () => Promise<T>) => new Promise((r) => setTimeout(r, (rodada % 6) * 40)).then(f);

/** Pessoa nova da unidade, já dentro: sessão aberta agora = no turno. */
async function pessoa(cargo: string): Promise<Ator> {
  const adm = await atorDoCargo(db, "administrador");
  const login = `pagotx.${cargo.replace("_", ".")}.${++n}.${s}`;
  await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Pessoa ${login}`, login, senha: SENHA_DE_TESTE, cargo, unidadeId });
  return (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
}

/** Um caixa novo, com o caixa (sessão) aberto num terminal só dele. */
async function caixaAberto(): Promise<Ator> {
  const c = await pessoa("caixa");
  const t = (await criarTerminal(db, gerente, { nome: nome("Terminal pago") })).id;
  await abrirCaixa(db, c, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, c)).checklist, chave: ch() });
  caixas.push(c.usuarioId);
  return c;
}

beforeAll(async () => {
  db = bancoDeTeste();
  olho = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  unidadeId = gerente.unidadeId!;
  atendente = await pessoa("atendente");
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup ${s}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  caixa = await caixaAberto();
  const cat = (await salvarCategoria(db, gerente, { nome: `Pago na transação ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa pago ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  burger = (await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: PRECO, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: burger, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await abrirSempre(db);
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-pagotx-' || s.id, s.operador_id FROM caixa_sessao s WHERE s.fechada_em IS NULL AND s.operador_id = ANY(${caixas}::int[])`.execute(db);
  await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = ANY(${caixas}::int[])`.execute(db);
  await olho.destroy();
  await db.destroy();
});

/** Nenhuma recusa pode ser o impasse (40P01, ou a rede de segurança "Atualize a tela"). */
function semImpasse(r: PromiseSettledResult<unknown>, onde: string) {
  if (r.status === "fulfilled") return;
  const e = r.reason as ErroDeRegra & { code?: string };
  expect(e.code, onde).not.toBe("40P01");
  expect(e, onde).toBeInstanceOf(ErroDeRegra);
  expect(e.message, onde).not.toMatch(/Atualize a tela/);
}
const motivoDe = (r: PromiseSettledResult<unknown>) => ((r as PromiseRejectedResult).reason as ErroDeRegra).message;

/** Pedido de balcão da loja (o atendente lança e envia um burger). `entregue`: a rodada já marcada Entregue. */
async function pedidoDeBalcao(entregue: boolean) {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Fictício" });
  const { rodadaId, itemId } = await lancarItem(db, atendente, { pedidoId, produtoId: burger, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  if (entregue) await marcarRodadaEntregue(db, atendente, { pedidoId, rodadaId });
  return { pedidoId, rodadaId, itemId };
}

const pagar = (pedidoId: number, valorCentavos = PRECO, chave = ch(), quem = caixa) => receberPagamento(db, quem, { pedidoId, forma: "pix", valorCentavos, chave });
const fim = async (pedidoId: number) => (await sql<{ situacao: string }>`SELECT situacao FROM pedido_fim WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]?.situacao ?? null;
const fechamentos = async (pedidoId: number) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'pedido' AND alvo_id = ${String(pedidoId)} AND detalhes->>'operacao' = 'pedido_fechado'`.execute(db)).rows[0]!.n;
const pagamentos = async (pedidoId: number) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n;
const eventos = async (pedidoId: number) => (await sql<{ tipo: string }>`SELECT tipo FROM pedido_conta_evento WHERE pedido_id = ${pedidoId} ORDER BY id`.execute(db)).rows.map((r) => r.tipo);
const estornos = async (pagamentoId: number) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_pagamento_estorno WHERE pagamento_id = ${pagamentoId}`.execute(db)).rows[0]!.n;
const efeitos = async (pedidoId: number) =>
  (
    await sql<{ tickets: number; baixas: number }>`
      SELECT (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
        (SELECT count(*)::int FROM pedido_rodada r WHERE r.pedido_id = ${pedidoId} AND r.movimento_id IS NOT NULL) AS baixas`.execute(db)
  ).rows[0]!;
/**
 * Quem gravou o fechamento: a transação (xmin) do pedido_fim é a mesma do último "quitada" (fechou no Pago) ou a do
 * Entregue da rodada (fechou no Entregue). Nada aqui usa ponto de retorno: a transação é uma só.
 */
const quemFechou = async (pedidoId: number, rodadaId: number) =>
  (
    await sql<{ no_pago: boolean; no_entregue: boolean }>`
      SELECT f.xmin::text = (SELECT e.xmin::text FROM pedido_conta_evento e WHERE e.pedido_id = f.pedido_id AND e.tipo = 'quitada' ORDER BY e.id DESC LIMIT 1) AS no_pago,
        f.xmin::text = (SELECT x.xmin::text FROM pedido_rodada_entregue x WHERE x.rodada_id = ${rodadaId}) AS no_entregue
      FROM pedido_fim f WHERE f.pedido_id = ${pedidoId}`.execute(db)
  ).rows[0] ?? null;
/** Nunca "pago, entregue e aberto": com a conta quitada e tudo entregue, o pedido está fechado. */
async function nuncaPagoEAberto(pedidoId: number, onde: string) {
  const c = await calcularConta(db, pedidoId);
  if (c.quitada && c.entregue) expect(c.fechado, `${onde}: pago, entregue e aberto`).toBe(true);
}

// ---------------------------------------------------------------- a fila das travas, vista pelo PostgreSQL

type NaFila = { pid: number; consulta: string; bloqueadores: number[]; escreveu: string[] };

/**
 * Quem, neste banco, está parado esperando a trava de outro (os mais antigos primeiro): o que roda agora, quem o bloqueia e
 * em que tabelas a transação dele já escreveu. Toda escrita (INSERT, UPDATE, DELETE) pega a trava RowExclusiveLock da
 * tabela e a guarda até o fim da transação; o SELECT ... FOR UPDATE pega só RowShareLock. Então `escreveu` vazio prova que
 * a transação ainda não gravou nada (o que uma leitura de outra conexão nunca prova: o que não foi confirmado não aparece).
 */
async function naFila(): Promise<NaFila[]> {
  return (
    await sql<NaFila>`
      SELECT a.pid, a.query AS consulta, pg_blocking_pids(a.pid) AS bloqueadores,
        coalesce((SELECT array_agg(c.relname::text ORDER BY c.relname) FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
          WHERE l.pid = a.pid AND l.locktype = 'relation' AND l.mode = 'RowExclusiveLock' AND l.granted), '{}') AS escreveu
      FROM pg_stat_activity a
      WHERE a.datname = current_database() AND a.pid <> pg_backend_pid() AND a.wait_event_type = 'Lock' AND cardinality(pg_blocking_pids(a.pid)) > 0
      ORDER BY a.xact_start, a.pid`.execute(olho)
  ).rows;
}

/** Espera até haver `quantos` parados na fila (até 10 s). */
async function esperarFila(quantos: number): Promise<NaFila[]> {
  const ate = Date.now() + 10_000;
  for (;;) {
    const f = await naFila();
    if (f.length >= quantos) return f;
    if (Date.now() > ate) throw new Error(`a fila das travas não chegou a ${quantos} (tem ${f.length})`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Uma transação segura o pedido (FOR UPDATE) até `soltar`. `depois`: o que ela faz, ainda com o pedido, antes de confirmar. */
async function segurarPedido(pedidoId: number, depois?: (trx: Banco) => Promise<void>) {
  let soltar!: () => void;
  const solto = new Promise<void>((r) => (soltar = r));
  let avisar!: (pid: number) => void;
  const travado = new Promise<number>((r) => (avisar = r));
  const segurando = db.transaction().execute(async (trx) => {
    await sql`SELECT id FROM pedido WHERE id = ${pedidoId} FOR UPDATE`.execute(trx);
    avisar((await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(trx)).rows[0]!.pid);
    await solto;
    if (depois) await depois(trx);
  });
  const pid = await travado;
  return { pid, soltar: async () => (soltar(), await segurando) };
}

/** Dispara sem esperar a resposta (o resultado fica guardado, para conferir depois). */
const disparar = <T>(f: () => Promise<T>) => f().then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }));

/** A ação está parada na trava do pedido (bloqueada por quem segura), sem ter escrito nada na transação dela. */
function esperaAntesDeEscrever(f: NaFila, quemSegura: number) {
  expect(f.bloqueadores).toContain(quemSegura);
  expect(f.consulta).toMatch(/FROM pedido WHERE id = \$1 FOR UPDATE/);
  expect(f.escreveu).toEqual([]);
}

/**
 * De forma determinística (como o `comPedidoTravado` do PR 426, mas olhando o PostgreSQL): uma transação segura o pedido;
 * a ação dispara; espera-se o processo dela aparecer parado na fila da trava e confere-se o que ele já escreveu (nada);
 * então uma "espiã" pede a trava do pedido (fica na fila atrás da ação) e, quando a recebe, lê a conta e o fim; a trava é
 * solta. O desenho certo espera a trava antes de gravar e entrega o pedido já fechado; o antigo (Pago numa transação,
 * fechamento em outra) soltava a trava entre as duas, e a espiã, que já esperava na fila, via "pago e aberto".
 */
async function comPedidoTravado<T>(pedidoId: number, acao: () => Promise<T>) {
  const t = await segurarPedido(pedidoId);
  let durante: NaFila | undefined;
  let espia: Promise<{ quitada: boolean; fim: string | null }> | undefined;
  const feito = disparar(acao);
  // A trava é solta sempre (mesmo se algo falhar aqui): as conferências vêm depois, fora daqui.
  try {
    [durante] = await esperarFila(1);
    espia = db.transaction().execute(async (trx) => {
      await sql`SELECT id FROM pedido WHERE id = ${pedidoId} FOR UPDATE`.execute(trx);
      return (
        await sql<{ quitada: boolean; fim: string | null }>`
          SELECT coalesce((SELECT tipo FROM pedido_conta_evento WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1), '') = 'quitada' AS quitada,
            (SELECT situacao FROM pedido_fim WHERE pedido_id = ${pedidoId}) AS fim`.execute(trx)
      ).rows[0]!;
    });
    await esperarFila(2);
  } finally {
    await t.soltar();
  }
  return { quemSegura: t.pid, durante: durante!, depois: await feito, logoDepois: await espia! };
}

/**
 * Ordem forçada: segura o pedido, dispara as ações uma a uma, cada uma só depois de a anterior estar parada na fila da trava
 * (a fila da trava de uma linha é por ordem de chegada), e solta. Assim, quem chega primeiro grava primeiro.
 */
async function emFila(pedidoId: number, acoes: Array<() => Promise<unknown>>): Promise<PromiseSettledResult<unknown>[]> {
  const t = await segurarPedido(pedidoId);
  const feitos: Promise<unknown>[] = [];
  let fila: NaFila[] = [];
  // A trava é solta sempre (mesmo se algo falhar aqui): a conferência vem depois.
  try {
    for (const [i, a] of acoes.entries()) {
      feitos.push(a());
      fila = await esperarFila(i + 1);
    }
  } finally {
    await t.soltar();
  }
  const r = await Promise.allSettled(feitos);
  // Todas pararam na trava do pedido antes de gravar qualquer coisa.
  for (const f of fila) expect(f.escreveu).toEqual([]);
  return r;
}

describe("o Pago do caixa trava o pedido e fecha na mesma transação (determinístico)", () => {
  it("Pago com o pedido travado: espera a trava antes de escrever; quem pega o pedido logo depois já o vê fechado (nunca pago e aberto)", async () => {
    const p = await pedidoDeBalcao(true);
    const r = await comPedidoTravado(p.pedidoId, () => pagar(p.pedidoId));
    esperaAntesDeEscrever(r.durante, r.quemSegura);
    expect(r.depois.ok).toBe(true);
    expect(r.logoDepois).toEqual({ quitada: true, fim: "fechado" });
    expect(await fim(p.pedidoId)).toBe("fechado");
    expect(await fechamentos(p.pedidoId)).toBe(1);
    // O Pago, a conta quitada e o fechamento: a mesma transação.
    expect(await quemFechou(p.pedidoId, p.rodadaId)).toEqual({ no_pago: true, no_entregue: false });
  });

  it("\"Marcar Pago\" da conta zerada com o pedido travado: espera a trava antes de escrever; logo depois, já fechado", async () => {
    const p = await pedidoDeBalcao(true);
    // Tudo cancelado depois de enviado: a conta zera e o caixa marca Pago sem receber.
    await cancelarItemEnviado(db, atendente, { pedidoId: p.pedidoId, pedidoItemId: p.itemId, materialServe: false, motivoTipo: "outro", motivo: "Cliente desistiu (teste)", chave: ch() });
    expect((await calcularConta(db, p.pedidoId)).saldoCentavos).toBe(0);
    const r = await comPedidoTravado(p.pedidoId, () => quitarSemValor(db, caixa, { pedidoId: p.pedidoId }));
    esperaAntesDeEscrever(r.durante, r.quemSegura);
    expect(r.depois.ok).toBe(true);
    expect(r.logoDepois).toEqual({ quitada: true, fim: "fechado" });
    expect(await fechamentos(p.pedidoId)).toBe(1);
    expect((await quemFechou(p.pedidoId, p.rodadaId))!.no_pago).toBe(true);
    // Repetir depois de fechado: recusado, sem gravar nem fechar de novo.
    await expect(quitarSemValor(db, caixa, { pedidoId: p.pedidoId })).rejects.toThrow(/já foi fechado/);
    expect(await eventos(p.pedidoId)).toEqual(["quitada"]);
    expect(await fechamentos(p.pedidoId)).toBe(1);
  });

  it("pagamento que não quita (parte da conta): espera a trava antes de escrever, grava e não fecha; o que completa fecha na mesma transação", async () => {
    const p = await pedidoDeBalcao(true);
    const r = await comPedidoTravado(p.pedidoId, () => pagar(p.pedidoId, 1000));
    esperaAntesDeEscrever(r.durante, r.quemSegura);
    expect(r.depois.ok).toBe(true);
    expect(r.logoDepois).toEqual({ quitada: false, fim: null });
    await pagar(p.pedidoId, PRECO - 1000);
    expect(await fim(p.pedidoId)).toBe("fechado");
    expect((await quemFechou(p.pedidoId, p.rodadaId))!.no_pago).toBe(true);
  });

  it("o mesmo toque duas vezes ao mesmo tempo e depois: um pagamento, um fechamento", async () => {
    const p = await pedidoDeBalcao(true);
    const chave = ch();
    const [a, b] = await Promise.allSettled([pagar(p.pedidoId, PRECO, chave), pagar(p.pedidoId, PRECO, chave)]);
    semImpasse(a, "primeiro");
    semImpasse(b, "segundo");
    expect([a.status, b.status]).toEqual(["fulfilled", "fulfilled"]);
    await pagar(p.pedidoId, PRECO, chave);
    expect(await pagamentos(p.pedidoId)).toBe(1);
    expect(await fim(p.pedidoId)).toBe("fechado");
    expect(await fechamentos(p.pedidoId)).toBe(1);
  });

  it("toque junto sobre um dado antigo (pago, entregue e aberto): dois toques com a mesma chave fecham o pedido, uma vez só", async () => {
    const p = await pedidoDeBalcao(true);
    const chave = ch();
    const sessaoId = (await sessaoAbertaDe(db, caixa.usuarioId))!.id;
    // Quem segura o pedido grava o pagamento com a chave como o desenho antigo deixava: quitada, entregue e SEM fechar.
    const t = await segurarPedido(p.pedidoId, async (trx) => {
      const g = await gravarPagamentoNaConta(trx, {
        pedidoId: p.pedidoId,
        canal: "loja",
        sessaoId,
        forma: "pix",
        valorCentavos: PRECO,
        recebidoCentavos: null,
        bandeira: null,
        comprovante: null,
        funcionarioId: null,
        pagador: null,
        chave,
        autor: { pessoa: caixa.usuarioId, ip: null },
      });
      expect(g.quitou).toBe(true);
    });
    // Os dois toques não acham a chave antes da trava (ainda não gravada) e param na fila do pedido.
    const a = disparar(() => pagar(p.pedidoId, PRECO, chave));
    let b: ReturnType<typeof disparar> | undefined;
    try {
      await esperarFila(1);
      b = disparar(() => pagar(p.pedidoId, PRECO, chave));
      await esperarFila(2);
    } finally {
      await t.soltar();
    }
    // Depois da trava, cada toque acha a chave gravada (o "toque junto"): o primeiro fecha o dado antigo, o segundo não fecha de novo.
    expect((await a).ok).toBe(true);
    expect((await b!).ok).toBe(true);
    expect(await pagamentos(p.pedidoId)).toBe(1);
    expect(await eventos(p.pedidoId)).toEqual(["quitada"]);
    expect(await fim(p.pedidoId)).toBe("fechado");
    expect(await fechamentos(p.pedidoId)).toBe(1);
    await nuncaPagoEAberto(p.pedidoId, "toque junto");
  });
});

describe("o caixa fechado no meio do Pago ou do estorno: recusa clara, nada gravado (não erro do banco)", () => {
  it("Pago: o caixa confere aberto, espera o pedido, o operador fecha o caixa nesse meio; o Pago é recusado como conflito", async () => {
    const c = await caixaAberto();
    const p = await pedidoDeBalcao(true);
    const t = await segurarPedido(p.pedidoId);
    const pago = disparar(() => pagar(p.pedidoId, PRECO, ch(), c));
    try {
      await esperarFila(1);
      // O fechamento do caixa não trava o pedido: termina enquanto o Pago espera.
      await fecharCaixa(db, c, { contado: { "5000": 2 }, deixado: { "5000": 2 }, chave: ch() });
    } finally {
      await t.soltar();
    }
    const r = await pago;
    expect(r.ok).toBe(false);
    const e = (r as { e: unknown }).e as ErroDeRegra;
    expect(e).toBeInstanceOf(ErroDeRegra);
    expect(e.codigo).toBe("conflito");
    expect(e.message).toMatch(/caixa foi fechado agora/);
    expect(await pagamentos(p.pedidoId)).toBe(0);
    expect(await eventos(p.pedidoId)).toEqual([]);
    expect(await fim(p.pedidoId)).toBeNull();
  });

  it("estorno: o caixa confere aberto, espera o pedido, o operador fecha o caixa nesse meio; o estorno é recusado como conflito", async () => {
    const c = await caixaAberto();
    const p = await pedidoDeBalcao(true);
    const parte = await pagar(p.pedidoId, 1000, ch(), c);
    const pagamentoId = parte.pagamentos[0]!.id;
    const t = await segurarPedido(p.pedidoId);
    const estorno = disparar(() => estornarPagamento(db, c, { pagamentoId, motivo: "Pix lançado errado", autorizacao: sup }));
    try {
      await esperarFila(1);
      await fecharCaixa(db, c, { contado: { "5000": 2 }, deixado: { "5000": 2 }, pendencia: "Conta pela metade (teste)", chave: ch() });
    } finally {
      await t.soltar();
    }
    const r = await estorno;
    expect(r.ok).toBe(false);
    const e = (r as { e: unknown }).e as ErroDeRegra;
    expect(e).toBeInstanceOf(ErroDeRegra);
    expect(e.codigo).toBe("conflito");
    expect(e.message).toMatch(/caixa foi fechado agora/);
    expect(await estornos(pagamentoId)).toBe(0);
    expect(await fim(p.pedidoId)).toBeNull();
    // O resto da conta, por outro caixa aberto: fecha.
    await pagar(p.pedidoId, PRECO - 1000);
    expect(await fim(p.pedidoId)).toBe("fechado");
  });
});

/** A rodada: 0 força o Pago primeiro, 1 força o outro lado primeiro, 2 é livre (com o atraso que varre a janela). */
const modo = (rodada: number) => (["pago_primeiro", "outro_primeiro", "livre"] as const)[rodada % 3]!;

describe("corridas do Pago do caixa (sem impasse, um fechamento só, nunca pago e aberto)", () => {
  it(`Pago x estorno do caixa (${RODADAS} rodadas): ou o Pago quita e fecha e o estorno é recusado, ou o estorno vem antes e nada fecha`, { timeout: 180_000 }, async () => {
    const vencedores = new Set<string>();
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const onde = `rodada ${rodada} (${modo(rodada)})`;
      const p = await pedidoDeBalcao(true);
      // Uma parte já paga; a corrida: o resto (quita) contra o estorno dessa parte.
      const parte = await pagar(p.pedidoId, 1000);
      const antes = await efeitos(p.pedidoId);
      const resto = () => pagar(p.pedidoId, PRECO - 1000);
      const estorno = () => estornarPagamento(db, caixa, { pagamentoId: parte.pagamentos[0]!.id, motivo: "Pix lançado errado", autorizacao: sup });
      const m = modo(rodada);
      const [pagou, estornou] =
        m === "pago_primeiro"
          ? await emFila(p.pedidoId, [resto, estorno])
          : m === "outro_primeiro"
            ? (await emFila(p.pedidoId, [estorno, resto])).reverse()
            : await Promise.allSettled([varrer(rodada, resto), estorno()]);
      semImpasse(pagou!, onde);
      semImpasse(estornou!, onde);
      expect(pagou!.status, onde).toBe("fulfilled");
      if (estornou!.status === "fulfilled") {
        vencedores.add("estorno");
        if (m === "pago_primeiro") throw new Error(`${onde}: o estorno venceu com o Pago na frente da fila`);
        // O estorno veio antes: o resto não zera a conta (falta o que foi estornado); nada quitado, nada fechado.
        expect(await eventos(p.pedidoId), onde).toEqual([]);
        expect(await fim(p.pedidoId), onde).toBeNull();
        await pagar(p.pedidoId, 1000);
      } else {
        vencedores.add("pago");
        if (m === "outro_primeiro") throw new Error(`${onde}: o Pago venceu com o estorno na frente da fila`);
        expect(motivoDe(estornou!), onde).toMatch(/já foi fechado/);
        // Nunca a conta dada como paga e reaberta pelo estorno antes de fechar.
        expect(await eventos(p.pedidoId), onde).toEqual(["quitada"]);
      }
      expect(await fim(p.pedidoId), onde).toBe("fechado");
      expect(await fechamentos(p.pedidoId), onde).toBe(1);
      expect((await quemFechou(p.pedidoId, p.rodadaId))!.no_pago, onde).toBe(true);
      await nuncaPagoEAberto(p.pedidoId, onde);
      expect(await efeitos(p.pedidoId), onde).toEqual(antes);
    }
    expect([...vencedores].sort()).toEqual(["estorno", "pago"]);
  });

  it(`Pago x Entregue (${RODADAS} rodadas): os dois valem; o último a gravar fecha, na própria transação, uma vez só`, { timeout: 180_000 }, async () => {
    const quem = new Set<string>();
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const m = modo(rodada);
      const onde = `rodada ${rodada} (${m})`;
      const p = await pedidoDeBalcao(false);
      const antes = await efeitos(p.pedidoId);
      const pago = () => pagar(p.pedidoId);
      const entregue = () => marcarRodadaEntregue(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId });
      const [pagou, entregou] =
        m === "pago_primeiro"
          ? await emFila(p.pedidoId, [pago, entregue])
          : m === "outro_primeiro"
            ? (await emFila(p.pedidoId, [entregue, pago])).reverse()
            : await Promise.allSettled([pago(), varrer(rodada, entregue)]);
      semImpasse(pagou!, onde);
      semImpasse(entregou!, onde);
      expect([pagou!.status, entregou!.status], onde).toEqual(["fulfilled", "fulfilled"]);
      expect(await fim(p.pedidoId), onde).toBe("fechado");
      expect(await fechamentos(p.pedidoId), onde).toBe(1);
      // Fechou quem gravou por último, na MESMA transação do que gravou (Pago ou Entregue), nunca numa terceira.
      const f = (await quemFechou(p.pedidoId, p.rodadaId))!;
      expect(f.no_pago !== f.no_entregue, onde).toBe(true);
      if (m === "pago_primeiro") expect(f.no_entregue, onde).toBe(true);
      if (m === "outro_primeiro") expect(f.no_pago, onde).toBe(true);
      quem.add(f.no_pago ? "pago" : "entregue");
      expect(await efeitos(p.pedidoId), onde).toEqual(antes);
    }
    expect([...quem].sort()).toEqual(["entregue", "pago"]);
  });

  it(`Pago x cancelar item x desistir (${RODADAS} rodadas): o Pago ou o cancelamento, nunca os dois; desistir sempre recusado`, { timeout: 180_000 }, async () => {
    const vencedores = new Set<string>();
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const m = modo(rodada);
      const onde = `rodada ${rodada} (${m})`;
      const p = await pedidoDeBalcao(true);
      const antes = await efeitos(p.pedidoId);
      const pago = () => pagar(p.pedidoId);
      const cancelar = () =>
        cancelarItemEnviado(db, atendente, { pedidoId: p.pedidoId, pedidoItemId: p.itemId, materialServe: false, motivoTipo: "outro", motivo: "Cliente desistiu (corrida)", chave: ch() });
      const desistir = () => desistirDoPedido(db, atendente, { pedidoId: p.pedidoId });
      const r =
        m === "livre"
          ? await Promise.allSettled([pago(), varrer(rodada, cancelar), desistir()])
          : await emFila(p.pedidoId, m === "pago_primeiro" ? [pago, cancelar, desistir] : [cancelar, pago, desistir]);
      const pagou = r[m === "outro_primeiro" ? 1 : 0]!;
      const cancelou = r[m === "outro_primeiro" ? 0 : 1]!;
      const desistiu = r[2]!;
      semImpasse(pagou, onde);
      semImpasse(cancelou, onde);
      semImpasse(desistiu, onde);
      expect([pagou.status, cancelou.status].filter((x) => x === "fulfilled"), onde).toHaveLength(1);
      // Há item na cozinha (ou o pedido já fechou): desistir nunca vale.
      expect(desistiu.status, onde).toBe("rejected");
      expect(motivoDe(desistiu), onde).toMatch(/já tem itens na cozinha|já foi fechado/);
      if (pagou.status === "fulfilled") {
        vencedores.add("pago");
        if (m === "outro_primeiro") throw new Error(`${onde}: o Pago venceu com o cancelamento na frente da fila`);
        expect(motivoDe(cancelou), onde).toMatch(/já foi fechado/);
        expect(await fim(p.pedidoId), onde).toBe("fechado");
        expect(await efeitos(p.pedidoId), onde).toEqual(antes);
      } else {
        vencedores.add("cancelado");
        if (m === "pago_primeiro") throw new Error(`${onde}: o cancelamento venceu com o Pago na frente da fila`);
        expect(motivoDe(pagou), onde).toMatch(/cancelado|maior do que falta/);
        expect(await pagamentos(p.pedidoId), onde).toBe(0);
        expect(await fim(p.pedidoId), onde).toBeNull();
        // Tudo cancelado (virou perda): o caixa marca Pago da conta zerada, que fecha na mesma transação.
        await quitarSemValor(db, caixa, { pedidoId: p.pedidoId });
        expect(await fim(p.pedidoId), onde).toBe("fechado");
      }
      expect(await fechamentos(p.pedidoId), onde).toBe(1);
      expect((await quemFechou(p.pedidoId, p.rodadaId))!.no_pago, onde).toBe(true);
      await nuncaPagoEAberto(p.pedidoId, onde);
    }
    expect([...vencedores].sort()).toEqual(["cancelado", "pago"]);
  });
});
