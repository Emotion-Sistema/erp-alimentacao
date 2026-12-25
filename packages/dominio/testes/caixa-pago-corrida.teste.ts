/**
 * O Pago do caixa trava o pedido e fecha NA MESMA transação (pendência do PR 426). Contra PostgreSQL real, só com dados
 * fictícios.
 *
 * Antes, o Pago gravava o pagamento numa transação e fechava o pedido em outra: entre as duas, quem pegasse o pedido via
 * "pago, entregue e aberto" (o estorno entrava ali e reabria a conta que o caixa acabara de dar como paga). Agora o Pago, a
 * conta quitada e o fechamento são uma coisa só, na ordem única de travas (pedido, saída, entrega, prestação/conta).
 *
 * Cobre: o Pago e o "Marcar Pago" da conta zerada esperam a trava do pedido antes de gravar e, ao terminar, já deixam o
 * pedido fechado (o primeiro que pega o pedido depois nunca o vê pago e aberto); o pagamento que não quita não fecha; as
 * corridas Pago x estorno do caixa, Pago x Entregue e Pago x cancelar item x desistir (sem impasse 40P01, um fechamento só,
 * nunca pago e aberto); nada disso baixa estoque nem cria ticket a mais (RC-01).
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
  situacaoDoCaixa,
  type Ator,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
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
/** Rodadas de cada corrida. */
const RODADAS = 12;
const PRECO = 2500;
/**
 * Atraso que varre a janela da corrida (0 a 200 ms, de rodada em rodada): sem ele, o lado mais rápido vence sempre (o
 * estorno confere a senha do supervisor antes de travar; o Pago confere o caixa aberto) e só um desfecho é exercitado.
 */
const varrer = <T>(rodada: number, f: () => Promise<T>) => new Promise((r) => setTimeout(r, (rodada % 6) * 40)).then(f);

/** Pessoa nova da unidade, já dentro: sessão aberta agora = no turno. */
async function pessoa(cargo: string): Promise<Ator> {
  const adm = await atorDoCargo(db, "administrador");
  const login = `pagotx.${cargo.replace("_", ".")}.${++n}.${s}`;
  await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Pessoa ${login}`, login, senha: SENHA_DE_TESTE, cargo, unidadeId });
  return (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  unidadeId = gerente.unidadeId!;
  atendente = await pessoa("atendente");
  caixa = await pessoa("caixa");
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup ${s}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  const t = (await criarTerminal(db, gerente, { nome: `Pago na transação ${s}` })).id;
  await abrirCaixa(db, caixa, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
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
    SELECT s.id, 0, '{}', 0, '{}', 'fim-pagotx-' || s.id, s.operador_id FROM caixa_sessao s WHERE s.fechada_em IS NULL AND s.operador_id = ${caixa.usuarioId}`.execute(db);
  await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = ${caixa.usuarioId}`.execute(db);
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

const pagar = (pedidoId: number, valorCentavos = PRECO, chave = ch()) => receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos, chave });
const fim = async (pedidoId: number) => (await sql<{ situacao: string }>`SELECT situacao FROM pedido_fim WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]?.situacao ?? null;
const fechamentos = async (pedidoId: number) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'pedido' AND alvo_id = ${String(pedidoId)} AND detalhes->>'operacao' = 'pedido_fechado'`.execute(db)).rows[0]!.n;
const pagamentos = async (pedidoId: number) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n;
const eventos = async (pedidoId: number) => (await sql<{ tipo: string }>`SELECT tipo FROM pedido_conta_evento WHERE pedido_id = ${pedidoId} ORDER BY id`.execute(db)).rows.map((r) => r.tipo);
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

/**
 * De forma determinística (como o `comPedidoTravado` do PR 426): uma transação segura o pedido (FOR UPDATE); a ação dispara
 * sem esperar a resposta; 200 ms depois, outra conexão confere se ela gravou algo; então uma "espiã" pede a trava do pedido
 * (fica na fila DEPOIS da ação) e, quando a recebe, lê a conta e o fim; a trava é solta. O desenho certo espera a trava
 * antes de gravar e entrega o pedido já fechado; o antigo (Pago numa transação, fechamento em outra) soltava a trava entre
 * as duas, e a espiã, que já esperava na fila, via "pago e aberto".
 */
async function comPedidoTravado<T>(pedidoId: number, acao: () => Promise<T>, gravou: () => Promise<boolean>) {
  let soltar!: () => void;
  const solto = new Promise<void>((r) => (soltar = r));
  let avisar!: () => void;
  const travado = new Promise<void>((r) => (avisar = r));
  const segurando = db.transaction().execute(async (trx) => {
    await sql`SELECT id FROM pedido WHERE id = ${pedidoId} FOR UPDATE`.execute(trx);
    avisar();
    await solto;
  });
  await travado;
  const feito = acao().then(
    (v) => ({ ok: true as const, v }),
    (e: unknown) => ({ ok: false as const, e }),
  );
  await new Promise((r) => setTimeout(r, 200));
  const durante = await gravou();
  const espia = db.transaction().execute(async (trx) => {
    await sql`SELECT id FROM pedido WHERE id = ${pedidoId} FOR UPDATE`.execute(trx);
    return (
      await sql<{ quitada: boolean; fim: string | null }>`
        SELECT coalesce((SELECT tipo FROM pedido_conta_evento WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1), '') = 'quitada' AS quitada,
          (SELECT situacao FROM pedido_fim WHERE pedido_id = ${pedidoId}) AS fim`.execute(trx)
    ).rows[0]!;
  });
  // A espiã entra na fila da trava atrás da ação (que pediu 200 ms antes).
  await new Promise((r) => setTimeout(r, 100));
  soltar();
  await segurando;
  return { durante, depois: await feito, logoDepois: await espia };
}

describe("o Pago do caixa trava o pedido e fecha na mesma transação (determinístico)", () => {
  it("Pago com o pedido travado: nada é gravado até soltar; quem pega o pedido logo depois já o vê fechado (nunca pago e aberto)", async () => {
    const p = await pedidoDeBalcao(true);
    const r = await comPedidoTravado(p.pedidoId, () => pagar(p.pedidoId), async () => (await pagamentos(p.pedidoId)) > 0);
    expect(r.durante).toBe(false);
    expect(r.depois.ok).toBe(true);
    expect(r.logoDepois).toEqual({ quitada: true, fim: "fechado" });
    expect(await fim(p.pedidoId)).toBe("fechado");
    expect(await fechamentos(p.pedidoId)).toBe(1);
    // O Pago, a conta quitada e o fechamento: a mesma transação.
    expect(await quemFechou(p.pedidoId, p.rodadaId)).toEqual({ no_pago: true, no_entregue: false });
  });

  it("\"Marcar Pago\" da conta zerada com o pedido travado: nada é gravado até soltar; logo depois, já fechado", async () => {
    const p = await pedidoDeBalcao(true);
    // Tudo cancelado depois de enviado: a conta zera e o caixa marca Pago sem receber.
    await cancelarItemEnviado(db, atendente, { pedidoId: p.pedidoId, pedidoItemId: p.itemId, materialServe: false, motivoTipo: "outro", motivo: "Cliente desistiu (teste)", chave: ch() });
    expect((await calcularConta(db, p.pedidoId)).saldoCentavos).toBe(0);
    const r = await comPedidoTravado(p.pedidoId, () => quitarSemValor(db, caixa, { pedidoId: p.pedidoId }), async () => (await eventos(p.pedidoId)).length > 0);
    expect(r.durante).toBe(false);
    expect(r.depois.ok).toBe(true);
    expect(r.logoDepois).toEqual({ quitada: true, fim: "fechado" });
    expect(await fechamentos(p.pedidoId)).toBe(1);
    expect((await quemFechou(p.pedidoId, p.rodadaId))!.no_pago).toBe(true);
    // Repetir depois de fechado: recusado, sem gravar nem fechar de novo.
    await expect(quitarSemValor(db, caixa, { pedidoId: p.pedidoId })).rejects.toThrow(/já foi fechado/);
    expect(await eventos(p.pedidoId)).toEqual(["quitada"]);
    expect(await fechamentos(p.pedidoId)).toBe(1);
  });

  it("pagamento que não quita (parte da conta): grava e não fecha; o que completa fecha na mesma transação", async () => {
    const p = await pedidoDeBalcao(true);
    const r = await comPedidoTravado(p.pedidoId, () => pagar(p.pedidoId, 1000), async () => (await pagamentos(p.pedidoId)) > 0);
    expect(r.durante).toBe(false);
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
});

describe("corridas do Pago do caixa (sem impasse, um fechamento só, nunca pago e aberto)", () => {
  it(`Pago x estorno do caixa (${RODADAS} rodadas): ou o Pago quita e fecha e o estorno é recusado, ou o estorno vem antes e nada fecha`, { timeout: 180_000 }, async () => {
    const vencedores = new Set<string>();
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const onde = `rodada ${rodada}`;
      const p = await pedidoDeBalcao(true);
      // Uma parte já paga; a corrida: o resto (quita) contra o estorno dessa parte.
      const parte = await pagar(p.pedidoId, 1000);
      const antes = await efeitos(p.pedidoId);
      const [pagou, estornou] = await Promise.allSettled([
        varrer(rodada, () => pagar(p.pedidoId, PRECO - 1000)),
        estornarPagamento(db, caixa, { pagamentoId: parte.pagamentos[0]!.id, motivo: "Pix lançado errado", autorizacao: sup }),
      ]);
      semImpasse(pagou, onde);
      semImpasse(estornou, onde);
      expect(pagou.status, onde).toBe("fulfilled");
      if (estornou.status === "fulfilled") {
        vencedores.add("estorno");
        // O estorno veio antes: o resto não zera a conta (falta o que foi estornado); nada quitado, nada fechado.
        expect(await eventos(p.pedidoId), onde).toEqual([]);
        expect(await fim(p.pedidoId), onde).toBeNull();
        await pagar(p.pedidoId, 1000);
      } else {
        vencedores.add("pago");
        expect(motivoDe(estornou), onde).toMatch(/já foi fechado/);
        // Nunca a conta dada como paga e reaberta pelo estorno antes de fechar.
        expect(await eventos(p.pedidoId), onde).toEqual(["quitada"]);
      }
      expect(await fim(p.pedidoId), onde).toBe("fechado");
      expect(await fechamentos(p.pedidoId), onde).toBe(1);
      expect((await quemFechou(p.pedidoId, p.rodadaId))!.no_pago, onde).toBe(true);
      await nuncaPagoEAberto(p.pedidoId, onde);
      expect(await efeitos(p.pedidoId), onde).toEqual(antes);
    }
    expect(vencedores.size).toBeGreaterThanOrEqual(1);
  });

  it(`Pago x Entregue (${RODADAS} rodadas): os dois valem; o último a gravar fecha, na própria transação, uma vez só`, { timeout: 180_000 }, async () => {
    const quem = new Set<string>();
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const onde = `rodada ${rodada}`;
      const p = await pedidoDeBalcao(false);
      const antes = await efeitos(p.pedidoId);
      const [pagou, entregou] = await Promise.allSettled([pagar(p.pedidoId), marcarRodadaEntregue(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId })]);
      semImpasse(pagou, onde);
      semImpasse(entregou, onde);
      expect([pagou.status, entregou.status], onde).toEqual(["fulfilled", "fulfilled"]);
      expect(await fim(p.pedidoId), onde).toBe("fechado");
      expect(await fechamentos(p.pedidoId), onde).toBe(1);
      // Fechou quem gravou por último, na MESMA transação do que gravou (Pago ou Entregue), nunca numa terceira.
      const f = (await quemFechou(p.pedidoId, p.rodadaId))!;
      expect(f.no_pago !== f.no_entregue, onde).toBe(true);
      quem.add(f.no_pago ? "pago" : "entregue");
      expect(await efeitos(p.pedidoId), onde).toEqual(antes);
    }
    expect(quem.size).toBeGreaterThanOrEqual(1);
  });

  it(`Pago x cancelar item x desistir (${RODADAS} rodadas): o Pago ou o cancelamento, nunca os dois; desistir sempre recusado`, { timeout: 180_000 }, async () => {
    const vencedores = new Set<string>();
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const onde = `rodada ${rodada}`;
      const p = await pedidoDeBalcao(true);
      const antes = await efeitos(p.pedidoId);
      const [pagou, cancelou, desistiu] = await Promise.allSettled([
        pagar(p.pedidoId),
        varrer(rodada, () =>
          cancelarItemEnviado(db, atendente, { pedidoId: p.pedidoId, pedidoItemId: p.itemId, materialServe: false, motivoTipo: "outro", motivo: "Cliente desistiu (corrida)", chave: ch() }),
        ),
        desistirDoPedido(db, atendente, { pedidoId: p.pedidoId }),
      ]);
      semImpasse(pagou, onde);
      semImpasse(cancelou, onde);
      semImpasse(desistiu, onde);
      expect([pagou.status, cancelou.status].filter((x) => x === "fulfilled"), onde).toHaveLength(1);
      // Há item na cozinha (ou o pedido já fechou): desistir nunca vale.
      expect(desistiu.status, onde).toBe("rejected");
      expect(motivoDe(desistiu), onde).toMatch(/já tem itens na cozinha|já foi fechado/);
      if (pagou.status === "fulfilled") {
        vencedores.add("pago");
        expect(motivoDe(cancelou), onde).toMatch(/já foi fechado/);
        expect(await fim(p.pedidoId), onde).toBe("fechado");
        expect(await efeitos(p.pedidoId), onde).toEqual(antes);
      } else {
        vencedores.add("cancelado");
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
    expect(vencedores.size).toBeGreaterThanOrEqual(1);
  });
});
