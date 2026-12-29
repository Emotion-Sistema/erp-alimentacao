/**
 * Reserva de estoque (E11 parte 4; RC-01 "L = F - B - R" com os exemplos obrigatórios; decisão 0031).
 * Contra PostgreSQL real. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  abrirPedido,
  bloquear,
  conferirEstoque,
  cpfFicticio, criarUsuario,
  enviarRodada,
  ErroDeRegra,
  estoqueDoItem,
  lancarItem,
  registrarEntrada,
  reservarRodada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  soltarReserva,
  tirarItem,
  type Ator,
} from "../src/index";
import { reservadoAtivo } from "../src/estoque-reserva-saldo";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let cat: number;
let chapa: number;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Reserva ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa R ${sufixo}`, area: "cozinha" })).id;
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(() => db.destroy());

/** Ingrediente com `emUso`/`guardado` g e um prato que gasta 1 g (a quantidade do item = gramas). */
async function base(emUso: string, guardado = "0") {
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  if (emUso !== "0") await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: emUso, local: "em_uso", valorCentavos: 1000 }] });
  if (guardado !== "0") await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: guardado, local: "guardado", valorCentavos: 1000 }] });
  const prato = await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 });
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  const item = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${carne}`.execute(db)).rows[0]!.id;
  return { carne, prato: prato.id, item };
}
/** Pedido de balcão com um item de `gramas` pratos (1 g cada). */
async function pedido(prato: number, gramas: number) {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  const { rodadaId, itemId } = await lancarItem(db, atendente, { pedidoId, produtoId: prato, quantidade: gramas });
  return { pedidoId, rodadaId, itemId };
}
/** F, R e L da carne na cozinha (L = F - B - R). */
async function saldos(b: { carne: number; item: number }) {
  const f = Number((await estoqueDoItem(db, gerente, { ingredienteId: b.carne })).total);
  const r = Number(await reservadoAtivo(db, b.item, "cozinha")) / 10_000;
  const bl = Number(
    (await sql<{ q: string }>`SELECT coalesce(sum(quantidade), 0)::text AS q FROM estoque_saldo WHERE item_id = ${b.item} AND bloqueado`.execute(db)).rows[0]!.q,
  );
  return { F: f, B: bl, R: r, L: f - bl - r };
}

describe("reserva de estoque (RC-01, L = F - B - R)", () => {
  it("exemplos do RC-01: sem reserva e com reserva (reservar mais 10, liberar converte e o livre não cai de novo)", async () => {
    // Sem reserva.
    const a = await base("100");
    expect(await saldos(a)).toEqual({ F: 100, B: 0, R: 0, L: 100 });
    const pa = await pedido(a.prato, 10);
    await enviarRodada(db, atendente, { pedidoId: pa.pedidoId, rodadaId: pa.rodadaId });
    expect(await saldos(a)).toEqual({ F: 90, B: 0, R: 0, L: 90 });
    // Com reserva: outro pedido já reservou 20.
    const b = await base("120");
    const outro = await pedido(b.prato, 20);
    await reservarRodada(db, atendente, { pedidoId: outro.pedidoId, rodadaId: outro.rodadaId });
    expect(await saldos(b)).toEqual({ F: 120, B: 0, R: 20, L: 100 });
    const novo = await pedido(b.prato, 10);
    const r = await reservarRodada(db, atendente, { pedidoId: novo.pedidoId, rodadaId: novo.rodadaId });
    expect(r.repetido).toBe(false);
    expect(await saldos(b)).toEqual({ F: 120, B: 0, R: 30, L: 90 });
    // Liberar: consome 10 e baixa a reserva de 10.
    await enviarRodada(db, atendente, { pedidoId: novo.pedidoId, rodadaId: novo.rodadaId });
    expect(await saldos(b)).toEqual({ F: 110, B: 0, R: 20, L: 90 });
    const fim = await sql<{ situacao: string; movimento: boolean }>`
      SELECT situacao, movimento_id IS NOT NULL AS movimento FROM estoque_reserva_fim WHERE reserva_id = ${r.reservaId}`.execute(db);
    expect(fim.rows).toEqual([{ situacao: "convertida", movimento: true }]);
  });

  it("a venda de outro pedido não gasta o reservado; o bloqueado também não conta como livre", async () => {
    const b = await base("50");
    const res = await pedido(b.prato, 30);
    await reservarRodada(db, atendente, { pedidoId: res.pedidoId, rodadaId: res.rodadaId });
    await bloquear(db, gerente, { ingredienteId: b.carne, quantidade: "5", area: "cozinha", local: "em_uso", motivo: "quarentena" });
    expect(await saldos(b)).toEqual({ F: 50, B: 5, R: 30, L: 15 });
    // Pedir 16 com só 15 livres: recusa (o físico livre de 45 cobriria, mas 30 são de outro pedido).
    const p16 = await pedido(b.prato, 16);
    const e = await erroDe(enviarRodada(db, atendente, { pedidoId: p16.pedidoId, rodadaId: p16.rodadaId }));
    expect(e.codigo).toBe("conflito");
    expect(e.message).toMatch(/Não dá para enviar/);
    // Reservar 16 também recusa.
    const e2 = await erroDe(reservarRodada(db, atendente, { pedidoId: p16.pedidoId, rodadaId: p16.rodadaId }));
    expect(e2.message).toMatch(/Não dá para reservar/);
    // Quem não é da gestão não vê quanto há (contagem cega).
    expect(e2.message).not.toMatch(/há /);
    const aud = await sql<{ n: string }>`SELECT count(*)::text AS n FROM auditoria WHERE acao = 'pedidos.lancar' AND resultado = 'recusado'
      AND alvo_tipo = 'pedido_rodada' AND alvo_id = ${String(p16.rodadaId)} AND detalhes->>'operacao' = 'reservar'`.execute(db);
    expect(aud.rows[0]!.n).toBe("1");
    // Liberação sem saldo não come o reservado: recusa dizendo que é de pedido aguardando pagamento.
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup R ${sufixo}`, login: `res.sup.${sufixo}`, senha: SENHA_DE_TESTE, cargo: "supervisor" });
    const e3 = await erroDe(enviarRodada(db, atendente, { pedidoId: p16.pedidoId, rodadaId: p16.rodadaId, liberacao: { login: `res.sup.${sufixo}`, senha: SENHA_DE_TESTE } }));
    expect(e3.codigo).toBe("conflito");
    expect(e3.message).toMatch(/reservado para pedido aguardando pagamento/);
    expect(e3.message).not.toMatch(/pode liberar/);
    expect(await saldos(b)).toEqual({ F: 50, B: 5, R: 30, L: 15 });
    // Sem reserva no caminho, a liberação segue valendo (baixa o que há e registra a falta).
    const p40 = await pedido(b.prato, 40);
    await enviarRodada(db, atendente, { pedidoId: res.pedidoId, rodadaId: res.rodadaId });
    expect(await saldos(b)).toEqual({ F: 20, B: 5, R: 0, L: 15 });
    await enviarRodada(db, atendente, { pedidoId: p40.pedidoId, rodadaId: p40.rodadaId, liberacao: { login: `res.sup.${sufixo}`, senha: SENHA_DE_TESTE } });
    expect(await saldos(b)).toEqual({ F: 5, B: 5, R: 0, L: 0 });
  });

  it("o guardado entra no livre; a reserva convertida passa do guardado sozinha", async () => {
    const b = await base("6", "40");
    const p = await pedido(b.prato, 10);
    await reservarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId });
    expect(await saldos(b)).toEqual({ F: 46, B: 0, R: 10, L: 36 });
    await enviarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId });
    expect(await saldos(b)).toEqual({ F: 36, B: 0, R: 0, L: 36 });
  });

  it("reservar de novo devolve a mesma reserva; a rodada reservada não muda; soltar devolve o livre", async () => {
    const b = await base("100");
    const p = await pedido(b.prato, 10);
    const r1 = await reservarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId, minutos: 30 });
    const r2 = await reservarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId });
    expect(r2).toEqual({ ...r1, repetido: true });
    expect(r1.expiraEm.getTime() - Date.now()).toBeGreaterThan(29 * 60_000);
    expect(await saldos(b)).toMatchObject({ R: 10 });
    const e = await erroDe(lancarItem(db, atendente, { pedidoId: p.pedidoId, produtoId: b.prato, quantidade: 1 }));
    expect(e.message).toMatch(/reservada aguardando o pagamento/);
    const e2 = await erroDe(tirarItem(db, atendente, { pedidoId: p.pedidoId, itemId: p.itemId }));
    expect(e2.message).toMatch(/reservada aguardando o pagamento/);
    expect(await soltarReserva(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId })).toEqual({ reservaId: r1.reservaId });
    expect(await soltarReserva(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId })).toEqual({ reservaId: null });
    expect(await saldos(b)).toMatchObject({ R: 0, L: 100 });
    // Solta, a rodada volta a mudar; e enviar sem reserva funciona.
    await lancarItem(db, atendente, { pedidoId: p.pedidoId, produtoId: b.prato, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId });
    expect(await saldos(b)).toEqual({ F: 89, B: 0, R: 0, L: 89 });
    // Rodada enviada não reserva.
    const e3 = await erroDe(reservarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId }));
    expect(e3.message).toMatch(/já foi enviada/);
  });

  it("reserva vencida deixa de segurar, sozinha (sem worker)", async () => {
    const b = await base("20");
    const p = await pedido(b.prato, 15);
    // Reserva de outro pedido que vence em 1 segundo (gravada direto: o mínimo pela função é 1 minuto).
    const r = (
      await sql<{ id: number }>`INSERT INTO estoque_reserva (rodada_id, expira_em, por) VALUES (${p.rodadaId}, clock_timestamp() + interval '1 second', ${atendente.usuarioId}) RETURNING id`.execute(db)
    ).rows[0]!;
    await sql`INSERT INTO estoque_reserva_linha (reserva_id, item_id, area, quantidade) VALUES (${r.id}, ${b.item}, 'cozinha', 15)`.execute(db);
    const outro = await pedido(b.prato, 10);
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId: outro.pedidoId, rodadaId: outro.rodadaId }))).codigo).toBe("conflito");
    await new Promise((ok) => setTimeout(ok, 1100));
    await enviarRodada(db, atendente, { pedidoId: outro.pedidoId, rodadaId: outro.rodadaId });
    expect(await saldos(b)).toEqual({ F: 10, B: 0, R: 0, L: 10 });
    // A rodada da reserva vencida envia sem ela (e não há mais saldo para os 15).
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId }))).codigo).toBe("conflito");
  });

  it("reservas simultâneas disputando o último saldo: só uma fica", async () => {
    const b = await base("10");
    const ps = await Promise.all([1, 2, 3].map(() => pedido(b.prato, 6)));
    const r = await Promise.allSettled(ps.map((p) => reservarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    for (const x of r.filter((y) => y.status === "rejected")) expect(((x as PromiseRejectedResult).reason as ErroDeRegra).codigo).toBe("conflito");
    expect(await saldos(b)).toEqual({ F: 10, B: 0, R: 6, L: 4 });
    // Reserva e venda ao mesmo tempo: o total nunca passa do físico livre.
    const b2 = await base("10");
    const [pr, pv] = await Promise.all([pedido(b2.prato, 6), pedido(b2.prato, 6)]);
    const r2 = await Promise.allSettled([
      reservarRodada(db, atendente, { pedidoId: pr.pedidoId, rodadaId: pr.rodadaId }),
      enviarRodada(db, atendente, { pedidoId: pv.pedidoId, rodadaId: pv.rodadaId }),
    ]);
    expect(r2.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const s = await saldos(b2);
    expect(s.L).toBe(4);
  });

  it("permissão e dados: caixa não reserva; prazo acima de 60 minutos recusa (o banco também: até 1 hora); o banco guarda o histórico", async () => {
    const b = await base("100");
    const p = await pedido(b.prato, 5);
    const caixa = await atorDoCargo(db, "caixa");
    expect((await erroDe(reservarRodada(db, caixa, { pedidoId: p.pedidoId, rodadaId: p.rodadaId }))).codigo).toBe("sem_permissao");
    expect((await erroDe(reservarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId, minutos: 61 }))).codigo).toBe("dados_invalidos");
    const r = await reservarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId });
    await expect(sql`UPDATE estoque_reserva SET expira_em = expira_em + interval '1 hour' WHERE id = ${r.reservaId}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM estoque_reserva_linha WHERE reserva_id = ${r.reservaId}`.execute(db)).rejects.toThrow();
    await expect(
      sql`INSERT INTO estoque_reserva (rodada_id, expira_em, por) VALUES (${p.rodadaId}, clock_timestamp() + interval '61 minutes', ${atendente.usuarioId})`.execute(db),
    ).rejects.toThrow();
    await soltarReserva(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId });
    await expect(sql`DELETE FROM estoque_reserva_fim WHERE reserva_id = ${r.reservaId}`.execute(db)).rejects.toThrow();
    await enviarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId });
    await expect(
      sql`INSERT INTO estoque_reserva (rodada_id, expira_em, por) VALUES (${p.rodadaId}, clock_timestamp() + interval '5 minutes', ${atendente.usuarioId})`.execute(db),
    ).rejects.toThrow();
  });
});

describe("recusa da reserva e a auditoria (item 14 da lista de pequenos, 29/12/2026)", () => {
  it("com uma conexão só: a recusa por falta grava a auditoria depois da transação (não pede outra conexão no meio)", async () => {
    const b = await base("5");
    const p = await pedido(b.prato, 10);
    // Um banco com UMA conexão: se a auditoria fosse gravada por outra conexão com a transação aberta, ficaria esperando
    // a conexão que a própria transação segura (nunca termina).
    const um = criarBanco(urlDoBancoDeTeste(), 1);
    try {
      const corrida = await Promise.race([
        erroDe(reservarRodada(um, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId })),
        new Promise<"travou">((r) => setTimeout(() => r("travou"), 5000)),
      ]);
      expect(corrida).not.toBe("travou");
      const e = corrida as ErroDeRegra;
      expect(e.codigo).toBe("conflito");
      expect(e.message).toMatch(/^Não dá para reservar: sem saldo de /);
      const aud = await sql<{ d: Record<string, unknown> }>`SELECT detalhes AS d FROM auditoria WHERE acao = 'pedidos.lancar' AND resultado = 'recusado'
        AND alvo_tipo = 'pedido_rodada' AND alvo_id = ${String(p.rodadaId)}`.execute(db);
      expect(aud.rows.map((x) => x.d)).toEqual([{ motivo: "sem_saldo", operacao: "reservar", pedidoId: p.pedidoId, mensagem: e.message }]);
      // Nada reservado e nenhuma trava sobrando: a mesma conexão reserva depois da entrada.
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_reserva WHERE rodada_id = ${p.rodadaId}`.execute(db)).rows[0]!.n).toBe(0);
      await registrarEntrada(db, gerente, { itens: [{ ingredienteId: b.carne, quantidade: "5", local: "em_uso", valorCentavos: 1000 }] });
      expect((await reservarRodada(um, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId })).repetido).toBe(false);
      expect(await saldos(b)).toEqual({ F: 10, B: 0, R: 10, L: 0 });
    } finally {
      await um.destroy();
    }
  });
});
