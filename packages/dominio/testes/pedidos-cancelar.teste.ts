/**
 * Cancelar item já enviado para a produção (E11 parte 3b; decisão 0031; RC-01 "cancelamento antes e
 * depois do preparo", histórico imutável e movimento compensatório). Contra PostgreSQL real. Só dados
 * fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  cancelarItemEnviado,
  bloquear,
  conferirEstoque,
  cpfFicticio, criarUsuario,
  desfazerMovimento,
  enviarRodada,
  ErroDeRegra,
  estoqueDoItem,
  lancarItem,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let cat: number;
let chapa: number;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const chave = () => `canc-${randomUUID()}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Cancelar ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa C ${sufixo}`, area: "cozinha" })).id;
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(() => db.destroy());

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

type Entrada = { quantidade: string; valorCentavos: number; local?: "em_uso" | "guardado" };

/** Prato que gasta 150 g de carne; `entradas` de carne (cada uma é um lote); pedido com `qtd` pratos. */
async function cenario(entradas: Entrada[], qtd = 2, enviar = true, gramas = "150", rende = "1") {
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  for (const e of entradas) await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: e.quantidade, local: e.local ?? "em_uso", valorCentavos: e.valorCentavos }] });
  const prato = await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 });
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato.id, receita: { rende, itens: [{ ingredienteId: carne, quantidade: gramas }] } });
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  const { rodadaId, itemId } = await lancarItem(db, atendente, { pedidoId, produtoId: prato.id, quantidade: qtd });
  const envio = enviar ? await enviarRodada(db, atendente, { pedidoId, rodadaId }) : null;
  return { carne, pedidoId, rodadaId, itemId, envio, prato: prato.id };
}
/** Valor do item da carne no estoque (centavos). */
const valor = async (ingredienteId: number) =>
  (await sql<{ v: string }>`SELECT e.valor_centavos::text AS v FROM estoque_item e WHERE e.ingrediente_id = ${ingredienteId}`.execute(db)).rows[0]!.v;
const total = async (ingredienteId: number) => (await estoqueDoItem(db, gerente, { ingredienteId })).total;
/** Saldo em uso de cada lote da carne, na ordem dos lotes. */
async function porLote(ingredienteId: number) {
  const r = await sql<{ q: string }>`
    SELECT coalesce(sum(s.quantidade) FILTER (WHERE s.local = 'em_uso'), 0)::numeric(16,0)::text AS q
    FROM estoque_lote l JOIN estoque_item i ON i.id = l.item_id LEFT JOIN estoque_saldo s ON s.lote_id = l.id
    WHERE i.ingrediente_id = ${ingredienteId} GROUP BY l.id ORDER BY l.id`.execute(db);
  return r.rows.map((x) => x.q);
}
async function itemDoMovimento(movimentoId: string, ingredienteId: number) {
  return (
    await sql<{ q: string; v: string }>`SELECT mi.quantidade::numeric(16,0)::text AS q, mi.valor_centavos::text AS v
      FROM estoque_movimento_item mi JOIN estoque_item e ON e.id = mi.item_id WHERE mi.movimento_id = ${movimentoId}::bigint AND e.ingrediente_id = ${ingredienteId}`.execute(db)
  ).rows[0];
}

describe("cancelar item enviado (decisão 0031, parte 3b)", () => {
  it("material serve: devolve ao lote de onde saiu (o último tirado primeiro), com o valor com que saiu; cancelar o resto devolve o resto", async () => {
    // Dois lotes: 200 g por 1000 centavos e 200 g por 2000 centavos. Dois pratos = 300 g.
    const { carne, pedidoId, itemId, envio } = await cenario([
      { quantidade: "200", valorCentavos: 1000 },
      { quantidade: "200", valorCentavos: 2000 },
    ]);
    expect(await total(carne)).toBe("100");
    const saiu = await itemDoMovimento(envio!.movimentoId!, carne);
    const antes = await porLote(carne);
    // Cancela 1 dos 2: 150 g voltam, primeiro para o lote de que a venda tirou por último.
    const c1 = await cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: itemId, quantidade: 1, materialServe: true, motivoTipo: "outro", motivo: "Cliente desistiu", chave: chave() });
    expect(c1).toMatchObject({ pedidoItemId: itemId, quantidade: 1, materialServe: true, repetido: false });
    expect(c1.movimentoId).not.toBeNull();
    expect(await total(carne)).toBe("250");
    const mov = (await sql<{ tipo: string; origem_tipo: string; origem_id: string; autor_id: number }>`
      SELECT tipo, origem_tipo, origem_id, autor_id FROM estoque_movimento WHERE id = ${c1.movimentoId}::bigint`.execute(db)).rows[0];
    expect(mov).toEqual({ tipo: "devolucao", origem_tipo: "pedido", origem_id: String(pedidoId), autor_id: atendente.usuarioId });
    const volta1 = await itemDoMovimento(c1.movimentoId!, carne);
    expect(volta1!.q).toBe("150");
    // Valor: metade do que a venda tirou (150 de 300 g).
    expect(BigInt(volta1!.v)).toBe(-BigInt(saiu!.v) / 2n);
    const depois1 = await porLote(carne);
    // A venda tirou 200 do 1º lote e 100 do 2º: volta 100 ao 2º e 50 ao 1º.
    expect(antes).toEqual(["0", "100"]);
    expect(depois1).toEqual(["50", "200"]);
    // Cancela o resto (sem quantidade = todas as que restam): volta tudo.
    const c2 = await cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: itemId, materialServe: true, motivoTipo: "outro", motivo: "Mesa saiu", chave: chave() });
    expect(c2.quantidade).toBe(1);
    expect(await total(carne)).toBe("400");
    expect(await porLote(carne)).toEqual(["200", "200"]);
    const volta2 = await itemDoMovimento(c2.movimentoId!, carne);
    expect(BigInt(volta1!.v) + BigInt(volta2!.v)).toBe(-BigInt(saiu!.v));
    // Não há mais o que cancelar.
    const e = await erroDe(cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: itemId, materialServe: true, motivoTipo: "outro", motivo: "De novo", chave: chave() }));
    expect(e.codigo).toBe("conflito");
    expect(e.message).toMatch(/já foi cancelado/);
    // Registro, evento para a produção, aviso ao supervisor e auditoria.
    const regs = await sql<{ quantidade: number; material_serve: boolean; por: number }>`
      SELECT quantidade, material_serve, por FROM pedido_item_cancelamento WHERE pedido_item_id = ${itemId} ORDER BY id`.execute(db);
    expect(regs.rows).toEqual([
      { quantidade: 1, material_serve: true, por: atendente.usuarioId },
      { quantidade: 1, material_serve: true, por: atendente.usuarioId },
    ]);
    const ev = await sql<{ n: string }>`SELECT count(*)::text AS n FROM outbox_evento WHERE tipo = 'pedido.item_cancelado' AND (dados->>'pedidoItemId')::int = ${itemId}`.execute(db);
    expect(ev.rows[0]!.n).toBe("2");
    const av = await sql<{ n: string }>`SELECT count(*)::text AS n FROM aviso WHERE tipo = 'pedido.item_cancelado' AND (dados->>'pedidoItemId')::int = ${itemId}`.execute(db);
    expect(av.rows[0]!.n).toBe("2");
    const aud = await sql<{ n: string }>`SELECT count(*)::text AS n FROM auditoria WHERE acao = 'pedidos.alterar' AND alvo_tipo = 'pedido_item' AND alvo_id = ${String(itemId)} AND resultado = 'permitido'`.execute(db);
    expect(aud.rows[0]!.n).toBe("2");
  });

  it("material não serve: o estoque fica como está (perda física); depois, a unidade que serve devolve só a parte dela", async () => {
    const { carne, pedidoId, itemId } = await cenario([{ quantidade: "400", valorCentavos: 4000 }]);
    const c = await cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: itemId, quantidade: 1, materialServe: false, motivoTipo: "outro", motivo: "Caiu no chão", chave: chave() });
    expect(c.movimentoId).toBeNull();
    expect(await total(carne)).toBe("100");
    // Depois da perda, o outro prato "serve": volta só a parte dele (150 g), nunca a que caiu.
    const c2 = await cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: itemId, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: chave() });
    expect(c2.movimentoId).not.toBeNull();
    expect(await total(carne)).toBe("250");
    expect(await valor(carne)).toBe("2500");
  });

  it("o que veio do guardado na venda volta para o em uso do mesmo lote", async () => {
    const { carne, pedidoId, itemId } = await cenario([{ quantidade: "400", valorCentavos: 4000, local: "guardado" }], 1);
    expect(await total(carne)).toBe("250");
    await cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: itemId, materialServe: true, motivoTipo: "outro", motivo: "Errou o pedido", chave: chave() });
    expect(await total(carne)).toBe("400");
    expect(await porLote(carne)).toEqual(["150"]);
  });

  it("venda liberada sem saldo: a falta se reparte; cada unidade que fica mantém a sua parte da baixa", async () => {
    const sup = await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup C ${sufixo}`, login: `canc.sup.${sufixo}`, senha: SENHA_DE_TESTE, cargo: "supervisor" });
    const { carne, pedidoId, rodadaId, itemId } = await cenario([{ quantidade: "100", valorCentavos: 1000 }], 2, false);
    await enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: { login: `canc.sup.${sufixo}`, senha: SENHA_DE_TESTE } });
    expect(sup.id).toBeGreaterThan(0);
    expect(await total(carne)).toBe("0");
    // Pediu 300 g e saíram 100 g: cada prato ficou com 50 g de baixa. Cancelar 1 devolve 50 g.
    await cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: itemId, quantidade: 1, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: chave() });
    expect(await total(carne)).toBe("50");
    expect(await valor(carne)).toBe("500");
    await cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: itemId, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: chave() });
    expect(await total(carne)).toBe("100");
    expect(await valor(carne)).toBe("1000");
  });

  it("dois itens com o mesmo ingrediente na rodada: cada um devolve a sua parte, e o total nunca passa do que saiu", async () => {
    const sup = await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup D ${sufixo}`, login: `canc.sup2.${sufixo}`, senha: SENHA_DE_TESTE, cargo: "supervisor" });
    const { carne, pedidoId, rodadaId, itemId, prato } = await cenario([{ quantidade: "200", valorCentavos: 1000 }], 1, false);
    const b = await lancarItem(db, atendente, { pedidoId, produtoId: prato, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: { login: `canc.sup2.${sufixo}`, senha: SENHA_DE_TESTE } });
    expect(sup.id).toBeGreaterThan(0);
    expect(await total(carne)).toBe("0");
    // 300 g pedidos, 200 g saíram: cada item tem 100 g de baixa.
    await cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: itemId, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: chave() });
    expect(await total(carne)).toBe("100");
    await cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: b.itemId, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: chave() });
    expect(await total(carne)).toBe("200");
    expect(await valor(carne)).toBe("1000");
  });

  it("arredondamento acumulado: cancelar unidade por unidade devolve exatamente a quantidade e o valor que saíram", async () => {
    // 3 pratos de 100 g por 1001 centavos (valor que não divide por 3).
    const a = await cenario([{ quantidade: "300", valorCentavos: 1001 }], 3, true, "100");
    for (let k = 0; k < 3; k++) await cancelarItemEnviado(db, atendente, { pedidoId: a.pedidoId, pedidoItemId: a.itemId, quantidade: 1, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: chave() });
    expect(await total(a.carne)).toBe("300");
    expect(await valor(a.carne)).toBe("1001");
    // 2 de 3 pratos (667 centavos saíram): cancelar 1 + 1 devolve 667, não 668.
    const b = await cenario([{ quantidade: "300", valorCentavos: 1001 }], 2, true, "100");
    for (let k = 0; k < 2; k++) await cancelarItemEnviado(db, atendente, { pedidoId: b.pedidoId, pedidoItemId: b.itemId, quantidade: 1, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: chave() });
    expect(await total(b.carne)).toBe("300");
    expect(await valor(b.carne)).toBe("1001");
    // Ficha que não fecha a conta (100 g rendem 3): três cancelamentos de 1 voltam 100 g exatos.
    const c = await cenario([{ quantidade: "300", valorCentavos: 900 }], 3, true, "100", "3");
    expect(await total(c.carne)).toBe("200");
    for (let k = 0; k < 3; k++) await cancelarItemEnviado(db, atendente, { pedidoId: c.pedidoId, pedidoItemId: c.itemId, quantidade: 1, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: chave() });
    expect(await total(c.carne)).toBe("300");
    expect(await valor(c.carne)).toBe("900");
  });

  it("lote bloqueado depois da venda recebe a devolução bloqueada (não volta à venda)", async () => {
    const { carne, pedidoId, itemId } = await cenario([{ quantidade: "400", valorCentavos: 4000 }], 1);
    await bloquear(db, gerente, { ingredienteId: carne, quantidade: "250", area: "cozinha", local: "em_uso", motivo: "quarentena" });
    await cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: itemId, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: chave() });
    const r = await sql<{ bloqueado: boolean; q: string }>`
      SELECT s.bloqueado, sum(s.quantidade)::numeric(16,0)::text AS q FROM estoque_saldo s JOIN estoque_item e ON e.id = s.item_id
      WHERE e.ingrediente_id = ${carne} AND s.quantidade > 0 GROUP BY s.bloqueado ORDER BY s.bloqueado`.execute(db);
    expect(r.rows).toEqual([{ bloqueado: true, q: "400" }]);
  });

  it("pedido fechado não aceita cancelamento; a devolução não se desfaz pelo estoque", async () => {
    const a = await cenario([{ quantidade: "400", valorCentavos: 4000 }], 2);
    const c = await cancelarItemEnviado(db, atendente, { pedidoId: a.pedidoId, pedidoItemId: a.itemId, quantidade: 1, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: chave() });
    const e = await erroDe(desfazerMovimento(db, gerente, { movimentoId: c.movimentoId!, observacao: "Lancei errado" }));
    expect(e.message).toMatch(/Devolução de pedido cancelado não se desfaz/);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${a.pedidoId}, 'fechado', ${gerente.usuarioId})`.execute(db);
    const e2 = await erroDe(cancelarItemEnviado(db, atendente, { pedidoId: a.pedidoId, pedidoItemId: a.itemId, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: chave() }));
    expect(e2.codigo).toBe("conflito");
    expect(e2.message).toMatch(/já foi fechado/);
    expect(await total(a.carne)).toBe("250");
  });

  it("a mesma chave devolve o gravado (sem nova devolução); chave de outro item é recusada", async () => {
    const a = await cenario([{ quantidade: "400", valorCentavos: 4000 }]);
    const b = await cenario([{ quantidade: "400", valorCentavos: 4000 }]);
    const k = chave();
    const c1 = await cancelarItemEnviado(db, atendente, { pedidoId: a.pedidoId, pedidoItemId: a.itemId, quantidade: 1, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: k });
    const [c2, c3] = await Promise.all([
      cancelarItemEnviado(db, atendente, { pedidoId: a.pedidoId, pedidoItemId: a.itemId, quantidade: 1, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: k }),
      cancelarItemEnviado(db, atendente, { pedidoId: a.pedidoId, pedidoItemId: a.itemId, quantidade: 1, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: k }),
    ]);
    for (const x of [c2, c3]) expect(x).toEqual({ ...c1, repetido: true });
    expect(await total(a.carne)).toBe("250");
    const e = await erroDe(cancelarItemEnviado(db, atendente, { pedidoId: b.pedidoId, pedidoItemId: b.itemId, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: k }));
    expect(e.codigo).toBe("conflito");
    expect(await total(b.carne)).toBe("100");
    // A mesma chave com outra quantidade ou outro "material serve" também é recusada.
    for (const outro of [{ quantidade: 2, materialServe: true }, { quantidade: 1, materialServe: false }]) {
      const e2 = await erroDe(cancelarItemEnviado(db, atendente, { pedidoId: a.pedidoId, pedidoItemId: a.itemId, ...outro, motivoTipo: "outro", motivo: "Desistiu", chave: k }));
      expect(e2.codigo).toBe("conflito");
    }
    // A mesma chave nova, ao mesmo tempo, em dois pedidos: uma vale, a outra é conflito (não erro do banco).
    const k2 = chave();
    for (const serve of [true, false]) {
      const c1 = await cenario([{ quantidade: "400", valorCentavos: 4000 }]);
      const c2 = await cenario([{ quantidade: "400", valorCentavos: 4000 }]);
      const kk = `${k2}-${serve}`;
      const r = await Promise.allSettled([
        cancelarItemEnviado(db, atendente, { pedidoId: c1.pedidoId, pedidoItemId: c1.itemId, materialServe: serve, motivoTipo: "outro", motivo: "Desistiu", chave: kk }),
        cancelarItemEnviado(db, atendente, { pedidoId: c2.pedidoId, pedidoItemId: c2.itemId, materialServe: serve, motivoTipo: "outro", motivo: "Desistiu", chave: kk }),
      ]);
      expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      const falhou = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
      expect(falhou.reason).toBeInstanceOf(ErroDeRegra);
      expect((falhou.reason as ErroDeRegra).codigo).toBe("conflito");
    }
  });

  it("cancelamentos simultâneos do mesmo item não passam da quantidade nem devolvem em dobro", async () => {
    const { carne, pedidoId, itemId } = await cenario([{ quantidade: "400", valorCentavos: 4000 }]);
    const r = await Promise.allSettled(
      [1, 2, 3].map(() => cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: itemId, quantidade: 1, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: chave() })),
    );
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(2);
    const recusa = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect((recusa.reason as ErroDeRegra).codigo).toBe("conflito");
    expect(await total(carne)).toBe("400");
  });

  it("recusas: rodada não enviada, quantidade maior que a restante, item de outro pedido, cargo sem permissão, dados inválidos", async () => {
    const naoEnviado = await cenario([{ quantidade: "400", valorCentavos: 4000 }], 2, false);
    const e1 = await erroDe(cancelarItemEnviado(db, atendente, { pedidoId: naoEnviado.pedidoId, pedidoItemId: naoEnviado.itemId, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: chave() }));
    expect(e1.codigo).toBe("conflito");
    expect(e1.message).toMatch(/ainda não foi para a produção/);
    const ok = await cenario([{ quantidade: "400", valorCentavos: 4000 }]);
    const e2 = await erroDe(cancelarItemEnviado(db, atendente, { pedidoId: ok.pedidoId, pedidoItemId: ok.itemId, quantidade: 3, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: chave() }));
    expect(e2.message).toMatch(/restam 2 unidades/);
    const e3 = await erroDe(cancelarItemEnviado(db, atendente, { pedidoId: naoEnviado.pedidoId, pedidoItemId: ok.itemId, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: chave() }));
    expect(e3.codigo).toBe("nao_encontrado");
    const caixa = await atorDoCargo(db, "caixa");
    const e4 = await erroDe(cancelarItemEnviado(db, caixa, { pedidoId: ok.pedidoId, pedidoItemId: ok.itemId, materialServe: true, motivoTipo: "outro", motivo: "Desistiu", chave: chave() }));
    expect(e4.codigo).toBe("sem_permissao");
    const e5 = await erroDe(cancelarItemEnviado(db, atendente, { pedidoId: ok.pedidoId, pedidoItemId: ok.itemId, motivoTipo: "outro", motivo: "x", chave: "curta", extra: 1 }));
    expect(e5.codigo).toBe("dados_invalidos");
    expect(await total(ok.carne)).toBe("100");
    expect(Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_item_cancelamento WHERE pedido_item_id = ${ok.itemId}`.execute(db)).rows[0]!.n)).toBe(0);
  });

  it("o banco guarda o histórico: não altera nem apaga cancelamento, não aceita passar da quantidade nem item não enviado", async () => {
    const a = await cenario([{ quantidade: "400", valorCentavos: 4000 }], 1);
    const c = await cancelarItemEnviado(db, atendente, { pedidoId: a.pedidoId, pedidoItemId: a.itemId, materialServe: false, motivoTipo: "outro", motivo: "Caiu", chave: chave() });
    await expect(sql`UPDATE pedido_item_cancelamento SET motivo = 'outro' WHERE id = ${c.cancelamentoId}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM pedido_item_cancelamento WHERE id = ${c.cancelamentoId}`.execute(db)).rejects.toThrow();
    await expect(
      sql`INSERT INTO pedido_item_cancelamento (pedido_item_id, quantidade, material_serve, motivo, chave, por)
        VALUES (${a.itemId}, 1, false, 'Passou', ${chave()}, ${atendente.usuarioId})`.execute(db),
    ).rejects.toThrow();
    const b = await cenario([{ quantidade: "400", valorCentavos: 4000 }], 1, false);
    await expect(
      sql`INSERT INTO pedido_item_cancelamento (pedido_item_id, quantidade, material_serve, motivo, chave, por)
        VALUES (${b.itemId}, 1, false, 'Rascunho', ${chave()}, ${atendente.usuarioId})`.execute(db),
    ).rejects.toThrow();
  });
});
