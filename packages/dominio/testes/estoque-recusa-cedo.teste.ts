/**
 * Recusa cedo do estoque (plano G3, PR 1; decisão 0027, "recusa cedo do estoque"; RC-01). Contra PostgreSQL real, em
 * conexões separadas: uma segura a trava da linha do item (`estoque_item ... FOR UPDATE`, como um envio em andamento) e
 * outra envia, reserva ou confirma o Pix. Sem saldo, o envio da comanda e a reserva recusam SEM esperar a trava, com o
 * mesmo texto e a mesma auditoria "sem_saldo". Com saldo, liberação do supervisor ou na confirmação do pagamento online,
 * esperam a trava como antes. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  bloquear,
  conferirEstoque,
  consumirNaTransacao,
  cpfFicticio,
  criarUsuario,
  definirMargemOnline,
  desbloquear,
  enviarRodada,
  enviarRodadaNaTrx,
  ErroDeRegra,
  estoqueDoItem,
  lancarItem,
  pagarPedidoOnline,
  ProvedorPixSimulado,
  quantoHaParaVenda,
  registrarEntrada,
  reservarRodada,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SEM_ESTOQUE_PARA_O_CARRINHO,
  SENHA_DE_TESTE,
  transferir,
  tratarAvisoPix,
  type Ator,
} from "../src/index";
import { pausaDeTesteNaLeituraCedo, reservadoAtivo } from "../src/estoque-reserva-saldo";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
/** A conexão que segura a trava do item. */
let travaDb: Banco;
/** Uma terceira conexão (o segundo envio da corrida, o desbloqueio do gerente). */
let terceiroDb: Banco;
let gerente: Ator;
let atendente: Ator;
let cat: number;
let chapa: number;
let pix: ProvedorPixSimulado;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
/**
 * Recusa cedo: termina antes disto. A trava fica segura até o `finally` do teste: sem a conferência cedo, a espera não
 * acaba e o teste falha. Folgado (a recusa leva uns 200 ms) para a máquina carregada do CI não dar falso vermelho.
 */
const RAPIDO_MS = 5000;
/** Até quanto esperar uma conexão aparecer parada na fila da trava do item. */
const ATE_A_TRAVA_MS = 10_000;
/** Pedidos deste arquivo: encerrados no fim (não poluem os outros arquivos, que usam o mesmo banco). */
const criados: number[] = [];

beforeAll(async () => {
  db = bancoDeTeste();
  travaDb = bancoDeTeste();
  terceiroDb = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Recusa cedo ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa RC ${sufixo}`, area: "cozinha" })).id;
  pix = new ProvedorPixSimulado(db);
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criados}::int[]), 'cancelado', ${gerente.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  // Os outros arquivos contam com o pagamento online desligado.
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await travaDb.destroy();
  await terceiroDb.destroy();
  await db.destroy();
});

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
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

async function delivery(prato: number, quantidade: number) {
  const pedidoId = (
    await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${atendente.unidadeId!}, 'retirada', 'delivery', ${atendente.usuarioId}) RETURNING id`.execute(db)
  ).rows[0]!.id;
  criados.push(pedidoId);
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: prato, quantidade });
  return { pedidoId, rodadaId };
}

/**
 * Outra conexão trava a linha do item (como um envio em andamento) e segura até `soltar()`. Devolve depois que a trava
 * foi pega.
 */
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

/**
 * Espera até `quantas` conexões estarem PARADAS na fila da trava do item (`travarItens`, `wait_event_type = 'Lock'` no
 * pg_stat_activity): prova que o envio (ou a confirmação) chegou à trava, e não só que ainda não terminou.
 */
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

/** A promessa ainda não terminou depois de `ms` (usada depois de `naFilaDaTrava`, que prova a espera). */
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
  if (corrida === "demorou") throw new Error(`demorou mais de ${ms} ms: esperou a trava em vez de recusar cedo`);
  return { ...corrida, ms: performance.now() - t0 };
}

/** O que a rodada (ou o arquivo inteiro) gravou: movimentos de estoque, tickets e eventos da outbox. */
async function contagens(pedidoId: number) {
  return (
    await sql<{ movimentos: number; tickets: number; outbox: number; movimentosTodos: number; ticketsTodos: number; outboxTodos: number }>`SELECT
      (SELECT count(*)::int FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}) AS movimentos,
      (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
      (SELECT count(*)::int FROM outbox_evento WHERE dados ->> 'pedidoId' = ${String(pedidoId)}) AS outbox,
      (SELECT count(*)::int FROM estoque_movimento) AS "movimentosTodos",
      (SELECT count(*)::int FROM producao_ticket) AS "ticketsTodos",
      (SELECT count(*)::int FROM outbox_evento) AS "outboxTodos"`.execute(db)
  ).rows[0]!;
}

async function recusasNaAuditoria(rodadaId: number) {
  return (
    await sql<{ motivo: string; operacao: string | null; mensagem: string }>`
      SELECT detalhes ->> 'motivo' AS motivo, detalhes ->> 'operacao' AS operacao, detalhes ->> 'mensagem' AS mensagem FROM auditoria
      WHERE acao = 'pedidos.lancar' AND resultado = 'recusado' AND alvo_tipo = 'pedido_rodada' AND alvo_id = ${String(rodadaId)} ORDER BY id`.execute(db)
  ).rows;
}

const total = async (ingredienteId: number) => (await estoqueDoItem(db, gerente, { ingredienteId })).total;
const ator = () => atendente as Ator & { unidadeId: number };

/** O texto da parte TRAVADA (sem a conferência cedo), numa transação desfeita no fim: para comparar com o da recusa cedo. */
async function textoDaParteTravada(pedidoId: number, rodadaId: number): Promise<string> {
  const desfazer = new Error("desfazer");
  let texto = "";
  await db
    .transaction()
    .execute(async (trx) => {
      texto = (await erroDe(enviarRodadaNaTrx(trx, ator(), { pedidoId, rodadaId }, null))).message;
      throw desfazer;
    })
    .catch((e: unknown) => {
      if (e !== desfazer) throw e;
    });
  return texto;
}

describe("a conta única de quanto há para venda", () => {
  it("quantoHaParaVenda: livre menos o reservado e a margem, nunca negativo", () => {
    expect(quantoHaParaVenda(100n, 0n, 0n)).toBe(100n);
    expect(quantoHaParaVenda(120n, 20n, 0n)).toBe(100n);
    expect(quantoHaParaVenda(1000n, 0n, 300n)).toBe(700n);
    expect(quantoHaParaVenda(100n, 60n, 40n)).toBe(0n);
    expect(quantoHaParaVenda(100n, 80n, 40n)).toBe(0n);
    expect(quantoHaParaVenda(0n, 0n, 0n)).toBe(0n);
  });

  it("a recusa cedo e a travada dão o MESMO texto (zero, parcial, reservado por outro, margem, sem mostrar saldo, item em duas linhas)", async () => {
    // Pão em duas linhas (lanche e adicional), a carne com parte reservada por outro pedido, e a margem do delivery.
    const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
    const pao = (await salvarIngrediente(db, gerente, { nome: nome("Pão"), unidadeBase: "un", area: "cozinha" })).id;
    const queijo = (await salvarIngrediente(db, gerente, { nome: nome("Queijo"), unidadeBase: "g", area: "cozinha" })).id;
    await registrarEntrada(db, gerente, {
      itens: [
        { ingredienteId: carne, quantidade: "500", local: "em_uso", valorCentavos: 1000 },
        { ingredienteId: pao, quantidade: "1", local: "em_uso", valorCentavos: 100 },
        { ingredienteId: pao, quantidade: "1", local: "guardado", valorCentavos: 100 },
      ],
    });
    await definirMargemOnline(db, gerente, { ingredienteId: carne, quantidade: "100" });
    // Outro pedido reserva 200 g de carne.
    const reservador = await salvarProduto(db, gerente, { nome: nome("Reserva"), categoriaId: cat, precoCentavos: 1000, tipoProducaoId: chapa, tempoPreparoMin: 5 });
    await salvarFicha(db, gerente, { tipo: "produto", produtoId: reservador.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "200" }] } });
    const r0 = await comanda(reservador.id, 1);
    await reservarRodada(db, atendente, { pedidoId: r0.pedidoId, rodadaId: r0.rodadaId });
    const itemDe = async (ingredienteId: number) => (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${ingredienteId}`.execute(db)).rows[0]!.id;
    const carneItem = await itemDe(carne);
    expect(await reservadoAtivo(db, carneItem, "cozinha")).toBe(200n * 10_000n);
    const linhas = (q: string) => [
      { ingredienteId: carne, quantidade: q },
      { ingredienteId: pao, quantidade: "1.5" },
      { ingredienteId: pao, quantidade: "1" },
      { ingredienteId: queijo, quantidade: "30" },
    ];
    const casos = [
      { q: "400", reservas: { exceto: null }, mostrarSaldo: true },
      { q: "250", reservas: { exceto: null, margemOnline: true }, mostrarSaldo: true },
      { q: "350", reservas: undefined, mostrarSaldo: true },
      { q: "600", reservas: undefined, mostrarSaldo: false },
      { q: "301", reservas: { exceto: null }, mostrarSaldo: false },
    ];
    for (const c of casos) {
      const tentar = async (recusarSemTravar: boolean) => {
        const desfazer = new Error("desfazer");
        let e: ErroDeRegra | null = null;
        await db
          .transaction()
          .execute(async (trx) => {
            e = await erroDe(
              consumirNaTransacao(trx, { autorId: gerente.usuarioId, chave: `rc-${randomUUID()}`, itens: linhas(c.q), reservas: c.reservas, mostrarSaldo: c.mostrarSaldo, recusarSemTravar }),
            );
            throw desfazer;
          })
          .catch((x: unknown) => {
            if (x !== desfazer) throw x;
          });
        return e! as ErroDeRegra;
      };
      const travada = await tentar(false);
      const cedo = await tentar(true);
      expect(travada.message, JSON.stringify(c)).toMatch(/^Sem saldo: /);
      expect([cedo.codigo, cedo.message], JSON.stringify(c)).toEqual([travada.codigo, travada.message]);
    }
  });
});

describe("envio da comanda", () => {
  it("1. saldo 0 e a linha do item travada por outra conexão: recusa sem esperar a trava, com o mesmo texto e a mesma auditoria; nada gravado", async () => {
    const b = await base("0");
    const { pedidoId, rodadaId } = await comanda(b.prato, 2);
    const textoTravado = await textoDaParteTravada(pedidoId, rodadaId);
    expect(textoTravado).toMatch(/^Não dá para enviar: sem saldo: ".*" \(precisa 300 g em .*\)\. O supervisor ou o gerente pode liberar com a senha\.$/);
    const antes = await contagens(pedidoId);
    const trava = await travarNaOutraConexao(b.item);
    const envio = enviarRodada(db, atendente, { pedidoId, rodadaId });
    try {
      const r = await terminaRapido(envio);
      expect(r.erro?.codigo).toBe("conflito"); // 409 na API (apps/gestao/src/servidor/http.ts)
      expect(r.erro?.message).toBe(textoTravado);
      expect(r.ms).toBeLessThan(RAPIDO_MS);
    } finally {
      await trava.soltar();
      await envio.catch(() => undefined);
    }
    expect(await recusasNaAuditoria(rodadaId)).toEqual([{ motivo: "sem_saldo", operacao: null, mensagem: textoTravado }]);
    expect(await contagens(pedidoId)).toEqual(antes);
    expect((await sql<{ estado: string }>`SELECT estado FROM pedido_rodada WHERE id = ${rodadaId}`.execute(db)).rows[0]!.estado).not.toBe("enviada");
  });

  it("2. saldo suficiente e a linha travada: o envio espera, passa quando a outra conexão solta, e sai uma baixa só", async () => {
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
    expect(r.tickets).toHaveLength(1);
    expect(await total(b.carne)).toBe("0");
    expect((await contagens(pedidoId)).movimentos).toBe(1);
    // Reenviar não baixa de novo.
    expect((await enviarRodada(db, atendente, { pedidoId, rodadaId })).repetido).toBe(true);
    expect((await contagens(pedidoId)).movimentos).toBe(1);
  });

  it("3. venda liberada pelo supervisor com saldo 0: NÃO recusa cedo (espera a trava) e passa com a liberação", async () => {
    const login = `rc.sup.${sufixo}.${++n}`;
    const sup = await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup RC ${n}`, login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
    const b = await base("0");
    const { pedidoId, rodadaId } = await comanda(b.prato, 2);
    const trava = await travarNaOutraConexao(b.item);
    const envio = enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: { login, senha: SENHA_DE_TESTE } });
    try {
      await naFilaDaTrava(1);
      expect(await aindaEsperando(envio)).toBe(true);
    } finally {
      await trava.soltar();
    }
    const r = await envio;
    expect(r.liberacao?.usuarioId).toBe(sup.id);
    expect(await total(b.carne)).toBe("0");
    expect((await contagens(pedidoId)).movimentos).toBe(1);
    expect(await recusasNaAuditoria(rodadaId)).toEqual([]);
  });

  it("4. delivery sem reserva: a margem online conta na conferência cedo (recusa sem esperar a trava)", async () => {
    const b = await base("1000", "100");
    await definirMargemOnline(db, gerente, { ingredienteId: b.carne, quantidade: "300" });
    // Quer 800 g; há 1000 g, mas 300 g são a margem do delivery: sobram 700 g. Sem a margem na conferência cedo, ela
    // veria 1000 g, deixaria passar e o envio esperaria a trava (o atendente não vê o saldo: o texto diz só o que precisa).
    const { pedidoId, rodadaId } = await delivery(b.prato, 8);
    const textoTravado = await textoDaParteTravada(pedidoId, rodadaId);
    expect(textoTravado).toMatch(/^Não dá para enviar: sem saldo: ".*" \(precisa 800 g em .*\)\.$/);
    const antes = await contagens(pedidoId);
    const trava = await travarNaOutraConexao(b.item);
    const envio = enviarRodada(db, atendente, { pedidoId, rodadaId });
    try {
      const r = await terminaRapido(envio);
      expect([r.erro?.codigo, r.erro?.message]).toEqual(["conflito", textoTravado]);
    } finally {
      await trava.soltar();
      await envio.catch(() => undefined);
    }
    expect(await recusasNaAuditoria(rodadaId)).toEqual([{ motivo: "sem_saldo", operacao: null, mensagem: textoTravado }]);
    expect(await contagens(pedidoId)).toEqual(antes);
    // 7 cabem (a margem fica): espera a trava e passa.
    const ok = await delivery(b.prato, 7);
    expect((await enviarRodada(db, atendente, ok)).repetido).toBe(false);
    expect(await total(b.carne)).toBe("300");
  });

  it("6. corrida: as duas conferências cedo veem saldo, o primeiro leva, e a conferência travada do segundo recusa; nada negativo", async () => {
    const b = await base("150");
    const a = await comanda(b.prato, 1);
    const c = await comanda(b.prato, 1);
    const trava = await travarNaOutraConexao(b.item);
    const primeiro = enviarRodada(db, atendente, a);
    let segundo: ReturnType<typeof enviarRodada> | undefined;
    try {
      await naFilaDaTrava(1);
      segundo = enviarRodada(terceiroDb, atendente, c);
      // Os dois passaram da conferência cedo (havia 150 g) e estão parados na fila da trava.
      await naFilaDaTrava(2);
      expect(await aindaEsperando(segundo)).toBe(true);
      expect(await aindaEsperando(primeiro, 1)).toBe(true);
    } finally {
      await trava.soltar();
    }
    const r = await Promise.allSettled([primeiro, segundo]);
    expect(r.map((x) => x.status)).toEqual(["fulfilled", "rejected"]);
    const recusa = (r[1] as PromiseRejectedResult).reason as ErroDeRegra;
    expect(recusa).toBeInstanceOf(ErroDeRegra);
    expect(recusa.message).toMatch(/^Não dá para enviar: sem saldo: ".*" \(precisa 150 g em .*\)/);
    expect(await recusasNaAuditoria(c.rodadaId)).toEqual([{ motivo: "sem_saldo", operacao: null, mensagem: recusa.message }]);
    expect(await total(b.carne)).toBe("0");
    expect((await contagens(a.pedidoId)).movimentos).toBe(1);
    expect((await contagens(c.pedidoId)).movimentos).toBe(0);
    const negativos = await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_saldo WHERE item_id = ${b.item} AND quantidade < 0`.execute(db);
    expect(negativos.rows[0]!.n).toBe(0);
  });
});

describe("reserva", () => {
  it("5a. reservarRodada com saldo 0 e a linha travada: recusa sem esperar a trava, mesma auditoria, nada reservado", async () => {
    const b = await base("0");
    const { pedidoId, rodadaId } = await comanda(b.prato, 2);
    const trava = await travarNaOutraConexao(b.item);
    const reserva = reservarRodada(db, atendente, { pedidoId, rodadaId });
    let mensagem: string | undefined;
    try {
      const r = await terminaRapido(reserva);
      expect(r.erro?.codigo).toBe("conflito");
      mensagem = r.erro!.message;
      expect(mensagem).toMatch(/^Não dá para reservar: sem saldo de ".*" \(precisa 300 g\)\.$/);
    } finally {
      await trava.soltar();
      await reserva.catch(() => undefined);
    }
    expect(await recusasNaAuditoria(rodadaId)).toEqual([{ motivo: "sem_saldo", operacao: "reservar", mensagem }]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_reserva WHERE rodada_id = ${rodadaId}`.execute(db)).rows[0]!.n).toBe(0);
    // Sem a trava, a mesma recusa (a conferência travada dá o mesmo texto).
    expect((await erroDe(reservarRodada(db, atendente, { pedidoId, rodadaId }))).message).toBe(mensagem);
  });

  it("5b. Pagar online sem saldo e a linha travada: SEM_ESTOQUE_PARA_O_CARRINHO sem esperar a trava, sem pedido gravado", async () => {
    await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
    // 1 porção de 2: o cardápio ainda mostra o prato (há 150 g), mas não dá para o carrinho inteiro.
    const b = await base("150");
    const chave = `rc-${randomUUID()}`;
    const corpo = { chave, receber: "retirada", itens: [{ produtoId: b.prato, quantidade: 2 }], cliente: { nome: "Cliente RC Teste", telefone: `3291${String(Date.now()).slice(-7)}` }, forma: "pix", totalVistoCentavos: 5000 };
    const pedidosAntes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido`.execute(db)).rows[0]!.n;
    const trava = await travarNaOutraConexao(b.item);
    const pagar = pagarPedidoOnline(db, corpo, { contaId: null }, pix);
    try {
      const r = await terminaRapido(pagar);
      expect([r.erro?.codigo, r.erro?.message]).toEqual(["conflito", SEM_ESTOQUE_PARA_O_CARRINHO]);
    } finally {
      await trava.soltar();
      await pagar.catch(() => undefined);
    }
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!.n).toBe(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido`.execute(db)).rows[0]!.n).toBe(pedidosAntes);
    expect(await reservadoAtivo(db, b.item, "cozinha")).toBe(0n);
    // Sem a trava, a mesma resposta.
    expect((await erroDe(pagarPedidoOnline(db, { ...corpo, chave: `rc-${randomUUID()}` }, { contaId: null }, pix))).message).toBe(SEM_ESTOQUE_PARA_O_CARRINHO);
  });
});

/** Um pedido da loja online pago por Pix, ainda esperando a confirmação (a reserva segura o estoque). Prato de 1 g. */
async function pagoEsperando(emUso: string, quantidade: number) {
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  const b = await base(emUso, "1");
  const chave = `rc-${randomUUID()}`;
  await pagarPedidoOnline(
    db,
    { chave, receber: "retirada", itens: [{ produtoId: b.prato, quantidade }], cliente: { nome: "Cliente RC Teste", telefone: `3292${String(Date.now()).slice(-7)}` }, forma: "pix", totalVistoCentavos: 2500 * quantidade },
    { contaId: null },
    pix,
  );
  const x = (
    await sql<{ pedido: number; txid: string }>`SELECT o.pedido_id AS pedido, lp.txid FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
  criados.push(x.pedido);
  return { ...b, ...x };
}

describe("confirmação do Pix: a conferência cedo nunca roda (uma recusa ali devolve o dinheiro)", () => {
  it("7a. livre 0 fora a própria reserva: a confirmação passa (uma baixa)", async () => {
    const b = await pagoEsperando("2", 2);
    // F = 2, R = 2 (a reserva do próprio pedido): para os outros, L = 0.
    expect(await reservadoAtivo(db, b.item, "cozinha")).toBe(2n * 10_000n);
    const { aviso } = await pix.pagar(b.txid);
    expect((await tratarAvisoPix(db, pix, aviso)).resultados).toEqual(["pago"]);
    expect(await total(b.carne)).toBe("0");
    expect((await contagens(b.pedido)).movimentos).toBe(1);
  });

  it("7b. livre 0 agora (bloqueado), o gerente desbloqueia enquanto a linha está travada: a confirmação espera e passa", async () => {
    const b = await pagoEsperando("2", 2);
    // O lote é bloqueado depois do Pagar (a reserva continua): agora, nem a própria reserva tem livre.
    await bloquear(db, gerente, { ingredienteId: b.carne, quantidade: "2", area: "cozinha", local: "em_uso", motivo: "suspeita" });
    const { aviso } = await pix.pagar(b.txid);
    // Uma conexão segura a trava; o desbloqueio do gerente entra na fila; depois, o aviso do Pix.
    const trava = await travarNaOutraConexao(b.item);
    const desbloqueio = desbloquear(terceiroDb, gerente, { ingredienteId: b.carne, quantidade: "2", area: "cozinha", local: "em_uso" });
    let confirmacao: Promise<{ resultados: string[] }> | undefined;
    try {
      await naFilaDaTrava(1);
      confirmacao = tratarAvisoPix(db, pix, aviso);
      // Sem a conferência cedo, a confirmação chega à fila da trava (com ela, recusaria já: livre 0 lido sem trava).
      await naFilaDaTrava(2);
      expect(await aindaEsperando(confirmacao)).toBe(true);
    } finally {
      await trava.soltar();
    }
    await desbloqueio;
    expect((await confirmacao!).resultados).toEqual(["pago"]);
    expect(await total(b.carne)).toBe("0");
    expect((await contagens(b.pedido)).movimentos).toBe(1);
    const lp = (await sql<{ estado: string }>`SELECT lp.estado FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.pedido_id = ${b.pedido}`.execute(db)).rows[0]!;
    expect(lp.estado).toBe("pago");
  });
  it("7c. a reserva venceu, o pagamento foi no prazo, e o gerente desbloqueia enquanto a linha está travada: a confirmação espera e passa", async () => {
    const b = await pagoEsperando("2", 2);
    // A reserva vence (o aviso do banco chegou depois da folga); o pagamento foi feito dentro da validade do Pix.
    await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por)
      SELECT r.id, 'expirada', NULL FROM estoque_reserva r JOIN pedido_rodada d ON d.id = r.rodada_id WHERE d.pedido_id = ${b.pedido}`.execute(db);
    expect(await reservadoAtivo(db, b.item, "cozinha")).toBe(0n);
    // Sem a reserva, a confirmação é um envio comum do delivery (o que mais se parece com a comanda): o lote bloqueado
    // deixa o livre em 0 até o desbloqueio, que está na fila da trava.
    await bloquear(db, gerente, { ingredienteId: b.carne, quantidade: "2", area: "cozinha", local: "em_uso", motivo: "suspeita" });
    const { aviso } = await pix.pagar(b.txid);
    const trava = await travarNaOutraConexao(b.item);
    const desbloqueio = desbloquear(terceiroDb, gerente, { ingredienteId: b.carne, quantidade: "2", area: "cozinha", local: "em_uso" });
    let confirmacao: Promise<{ resultados: string[] }> | undefined;
    try {
      await naFilaDaTrava(1);
      confirmacao = tratarAvisoPix(db, pix, aviso);
      // A confirmação não liga a recusa cedo (nem sem reserva): chega à fila da trava em vez de ler o livre 0 sem trava.
      await naFilaDaTrava(2);
      expect(await aindaEsperando(confirmacao)).toBe(true);
    } finally {
      await trava.soltar();
    }
    await desbloqueio;
    expect((await confirmacao!).resultados).toEqual(["pago"]);
    expect(await total(b.carne)).toBe("0");
    expect((await contagens(b.pedido)).movimentos).toBe(1);
    const lp = (await sql<{ estado: string }>`SELECT lp.estado FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.pedido_id = ${b.pedido}`.execute(db)).rows[0]!;
    expect(lp.estado).toBe("pago");
  });
});

describe("a conferência cedo lê tudo no mesmo instante (revisão do PR 490, MÉDIO 1)", () => {
  /**
   * A janela: 5 s de pausa dentro da leitura única. A gravação começa no meio de uma das metades (1 s ou 3,25 s depois do
   * começo) e tem mais de 1,5 s de folga para terminar antes do fim da metade, mesmo com a máquina carregada. As metades
   * importam só para a sabotagem (leituras separadas com a pausa dividida entre elas): na 1ª metade cai a gravação que
   * mexe no reservado e no físico (o Pix), na 2ª a que mexe só entre o em uso e o guardado (a transferência).
   */
  const PAUSA_MS = 5000;
  const NA_1A_METADE_MS = 1000;
  const NA_2A_METADE_MS = 3250;
  /** A pausa de teste (só NODE_ENV=test) fica no MEIO da leitura única do item; a gravação de outra conexão termina durante ela. */
  async function comPausaNaLeituraCedo<T>(itemId: number, ms: number, envio: () => Promise<T>, gravacaoNoMeio: () => Promise<unknown>, depoisDeMs: number) {
    let comecou!: () => void;
    const comecouP = new Promise<void>((ok) => (comecou = ok));
    let tComecou = 0;
    let tTerminou = 0;
    Object.assign(pausaDeTesteNaLeituraCedo, {
      itemId,
      ms,
      aoComecar: () => {
        tComecou = performance.now();
        comecou();
      },
      aoTerminar: () => (tTerminou = performance.now()),
    });
    try {
      const p = envio();
      // Se o envio falhar antes da leitura cedo, a espera não pode travar o teste.
      await Promise.race([comecouP, p.then(() => undefined, () => undefined)]);
      expect(tComecou, "o envio não chegou à leitura cedo").toBeGreaterThan(0);
      await new Promise((ok) => setTimeout(ok, depoisDeMs));
      await gravacaoNoMeio();
      const tGravou = performance.now();
      const r = await p;
      // A gravação terminou DURANTE a leitura cedo (a pausa abriu a janela).
      expect(tGravou).toBeLessThan(tTerminou);
      expect(tTerminou - tComecou).toBeGreaterThanOrEqual(ms - 50);
      return r;
    } finally {
      for (const k of Object.keys(pausaDeTesteNaLeituraCedo)) delete (pausaDeTesteNaLeituraCedo as Record<string, unknown>)[k];
    }
  }

  it("8a. um Pix confirmado no meio da conferência cedo (R = 4 e F = 10 antes; R = 0 e F = 6 depois): a venda de 6 passa", async () => {
    // F = 10; um pedido da loja online reserva 4 e espera o Pix: L = 6. A comanda quer 6.
    const b = await pagoEsperando("10", 4);
    expect(await reservadoAtivo(db, b.item, "cozinha")).toBe(4n * 10_000n);
    const { aviso } = await pix.pagar(b.txid);
    const c = await comanda(b.prato, 6);
    // Leituras separadas juntariam R = 4 (antes) com F = 6 (depois) e recusariam com 2 de livre.
    const r = await comPausaNaLeituraCedo(
      b.item,
      PAUSA_MS,
      () => enviarRodada(db, atendente, c),
      async () => expect((await tratarAvisoPix(terceiroDb, pix, aviso)).resultados).toEqual(["pago"]),
      NA_1A_METADE_MS,
    );
    expect(r.repetido).toBe(false);
    expect(await recusasNaAuditoria(c.rodadaId)).toEqual([]);
    expect(await total(b.carne)).toBe("0");
    expect((await contagens(b.pedido)).movimentos).toBe(1);
    expect((await contagens(c.pedidoId)).movimentos).toBe(1);
  });

  it("8b. uma transferência do guardado para o em uso no meio da conferência cedo (2 + 8 antes; 10 + 0 depois): a venda de 10 passa", async () => {
    const b = await base("2", "1");
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: b.carne, quantidade: "8", local: "guardado", valorCentavos: 1000 }] });
    const c = await comanda(b.prato, 10);
    // Leituras separadas juntariam o em uso de antes (2) com o guardado de depois (0) e recusariam com 2 de livre.
    const r = await comPausaNaLeituraCedo(
      b.item,
      PAUSA_MS,
      () => enviarRodada(db, atendente, c),
      () => transferir(terceiroDb, gerente, { ingredienteId: b.carne, quantidade: "8", de: { area: "cozinha", local: "guardado" }, para: { area: "cozinha", local: "em_uso" } }),
      NA_2A_METADE_MS,
    );
    expect(r.repetido).toBe(false);
    expect(await recusasNaAuditoria(c.rodadaId)).toEqual([]);
    expect(await total(b.carne)).toBe("0");
    expect((await contagens(c.pedidoId)).movimentos).toBe(1);
  });

  it("8c. reserva (Pagar online): um Pix confirmado no meio da conferência cedo; o Pagar de 6 reserva", async () => {
    // F = 10; o pedido online A reserva 4 e espera o Pix (L = 6, e o teto geral também deixa 6). O pedido B pede 6.
    const a = await pagoEsperando("10", 4);
    const { aviso } = await pix.pagar(a.txid);
    const chave = `rc-${randomUUID()}`;
    const corpo = { chave, receber: "retirada", itens: [{ produtoId: a.prato, quantidade: 6 }], cliente: { nome: "Cliente RC Teste", telefone: `3293${String(Date.now()).slice(-7)}` }, forma: "pix", totalVistoCentavos: 15000 };
    // Leituras separadas juntariam R = 4 e o reservado online = 4 (antes) com F = 6 (depois) e recusariam o carrinho.
    await comPausaNaLeituraCedo(
      a.item,
      PAUSA_MS,
      () => pagarPedidoOnline(db, corpo, { contaId: null }, pix),
      async () => expect((await tratarAvisoPix(terceiroDb, pix, aviso)).resultados).toEqual(["pago"]),
      NA_1A_METADE_MS,
    );
    const b = (await sql<{ pedido: number }>`SELECT pedido_id AS pedido FROM loja_pedido WHERE chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!;
    criados.push(b.pedido);
    // A reservou e converteu 4 (F = 6); B reservou os 6 que sobraram.
    expect(await total(a.carne)).toBe("6");
    expect(await reservadoAtivo(db, a.item, "cozinha")).toBe(6n * 10_000n);
    expect((await contagens(a.pedido)).movimentos).toBe(1);
  });
});
