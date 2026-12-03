/**
 * Pedido e baixa única (E11 parte 1; decisão 0031; RC-01 critérios 1 a 4, 6 e 7). Contra PostgreSQL
 * real. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  conferirEstoque,
  enviarRodada,
  ErroDeRegra,
  estoqueDoItem,
  lancarItem,
  produzirPreparo,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarGrupoDeAdicionais,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  tirarItem,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let cozinheira: Ator;
let cat: number;
let chapa: number;
let fritura: number;
let cafe: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cozinheira = await atorDoCargo(db, "cozinheira");
  cat = (await salvarCategoria(db, gerente, { nome: `Pedidos ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa ${sufixo}`, area: "cozinha" })).id;
  fritura = (await salvarTipoDeProducao(db, gerente, { nome: `Fritura ${sufixo}`, area: "cozinha" })).id;
  cafe = (await salvarTipoDeProducao(db, gerente, { nome: `Café ${sufixo}`, area: "cafeteria" })).id;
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

const ingrediente = async (base: string, unidadeBase: "g" | "ml" | "un" = "g", area = "cozinha") => (await salvarIngrediente(db, gerente, { nome: nome(base), unidadeBase, area })).id;
const entrada = (ref: { ingredienteId?: number; preparoId?: number }, quantidade: string, local: "em_uso" | "guardado" = "em_uso", area?: string) =>
  registrarEntrada(db, gerente, { itens: [{ ...ref, quantidade, local, valorCentavos: 1000, ...(area ? { area } : {}) }] });
const produto = async (preco: number, tipo: number | null, extra: Record<string, unknown> = {}) =>
  salvarProduto(db, gerente, { nome: nome("Prato"), categoriaId: cat, precoCentavos: preco, ...(tipo ? { tipoProducaoId: tipo, tempoPreparoMin: 10 } : {}), ...extra });
const ficha = (alvo: Record<string, unknown>, itens: { ingredienteId?: number; preparoId?: number; quantidade: string | null }[], rende = "1") =>
  salvarFicha(db, gerente, { ...alvo, receita: { rende, itens } });
const total = async (ref: { ingredienteId?: number; preparoId?: number }, ator: Ator = gerente) => (await estoqueDoItem(db, ator, ref)).total;
const saldo = async (ingredienteId: number, area: string) => {
  const r = await sql<{ em_uso: string; guardado: string }>`
    SELECT coalesce(sum(s.quantidade) FILTER (WHERE s.local = 'em_uso'), 0)::numeric(16,4)::text AS em_uso,
           coalesce(sum(s.quantidade) FILTER (WHERE s.local = 'guardado'), 0)::numeric(16,4)::text AS guardado
    FROM estoque_saldo s JOIN estoque_item e ON e.id = s.item_id WHERE e.ingrediente_id = ${ingredienteId} AND s.area = ${area}`.execute(db);
  return [Number(r.rows[0]!.em_uso), Number(r.rows[0]!.guardado)];
};
const balcao = async (ator: Ator = atendente) => (await abrirPedido(db, ator, { tipo: "balcao" })).pedidoId;
const contar = async (tabela: "outbox_evento" | "producao_ticket" | "estoque_movimento", onde = sql`true`) =>
  Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM ${sql.table(tabela)} WHERE ${onde}`.execute(db)).rows[0]!.n);

describe("enviar para a produção (RC-01)", () => {
  it("critério 1: itens de três tipos geram três tickets, baixa pela versão da ficha, preço aplicado e outbox", async () => {
    const carne = await ingrediente("Carne");
    const batata = await ingrediente("Batata");
    const leite = await ingrediente("Leite", "ml", "cafeteria");
    await entrada({ ingredienteId: carne }, "1000");
    await entrada({ ingredienteId: batata }, "1000");
    await entrada({ ingredienteId: leite }, "1000");
    const burger = await produto(2500, chapa);
    const porcao = await produto(1800, fritura);
    const capuccino = await produto(900, cafe);
    const refri = await produto(600, null); // não passa pela produção
    const fb = await ficha({ tipo: "produto", produtoId: burger.id }, [{ ingredienteId: carne, quantidade: "150" }]);
    await ficha({ tipo: "produto", produtoId: porcao.id }, [{ ingredienteId: batata, quantidade: "300" }]);
    await ficha({ tipo: "produto", produtoId: capuccino.id }, [{ ingredienteId: leite, quantidade: "200" }]);
    const p = await balcao();
    await lancarItem(db, atendente, { pedidoId: p, produtoId: burger.id, quantidade: 2, observacao: "Sem cebola" });
    await lancarItem(db, atendente, { pedidoId: p, produtoId: porcao.id, quantidade: 1 });
    await lancarItem(db, atendente, { pedidoId: p, produtoId: capuccino.id, quantidade: 1, cliente: "Ana" });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId: p, produtoId: refri.id, quantidade: 3 });
    // Rascunho não baixa.
    expect(await total({ ingredienteId: carne })).toBe("1000");
    const r = await enviarRodada(db, atendente, { pedidoId: p, rodadaId });
    expect(r.repetido).toBe(false);
    expect(r.totalCentavos).toBe(2 * 2500 + 1800 + 900 + 3 * 600);
    expect(r.tickets.map((t) => t.tipoProducaoId).sort()).toEqual([chapa, fritura, cafe].sort());
    const tChapa = r.tickets.find((t) => t.tipoProducaoId === chapa)!;
    expect(tChapa.itens).toHaveLength(1);
    expect(tChapa.itens[0]).toMatchObject({ produtoId: burger.id, quantidade: 2 });
    expect(tChapa.itens[0]!.descricao).toContain("Obs.: Sem cebola");
    expect(r.tickets.find((t) => t.tipoProducaoId === cafe)!.itens[0]!.descricao).toContain("Cliente: Ana");
    expect([await total({ ingredienteId: carne }), await total({ ingredienteId: batata }), await total({ ingredienteId: leite })]).toEqual(["700", "700", "800"]);
    // O leite saiu da cafeteria (a área do tipo de produção do capuccino).
    expect(await saldo(leite, "cafeteria")).toEqual([800, 0]);
    expect(await contar("outbox_evento", sql`tipo = 'producao.ticket_criado' AND dados->>'rodadaId' = ${String(rodadaId)}`)).toBe(3);
    const c = await sql<{ ficha_versao_id: number; quantidade: string; area: string }>`
      SELECT c.ficha_versao_id, c.quantidade::text AS quantidade, c.area FROM pedido_item_consumo c JOIN pedido_item i ON i.id = c.pedido_item_id
      WHERE i.rodada_id = ${rodadaId} AND c.ingrediente_id = ${carne}`.execute(db);
    const versao = (await sql<{ v: number }>`SELECT versao_atual_id AS v FROM ficha WHERE id = ${fb.resumo.id}`.execute(db)).rows[0]!.v;
    expect(c.rows).toEqual([{ ficha_versao_id: versao, quantidade: "300.0000", area: "cozinha" }]);
    const precos = await sql<{ unitario_centavos: number }>`SELECT unitario_centavos FROM pedido_item WHERE rodada_id = ${rodadaId} ORDER BY id`.execute(db);
    expect(precos.rows.map((x) => x.unitario_centavos)).toEqual([2500, 1800, 900, 600]);
    const mov = await sql<{ origem_tipo: string; origem_id: string }>`SELECT origem_tipo, origem_id FROM estoque_movimento WHERE id = ${r.movimentoId}::bigint`.execute(db);
    expect(mov.rows[0]).toEqual({ origem_tipo: "pedido", origem_id: String(p) });
  });

  it("critério 2: em uso 6 e guardado 40, pedido de 10: traz 4 do guardado sozinho e consome", async () => {
    const arroz = await ingrediente("Arroz");
    await entrada({ ingredienteId: arroz }, "6", "em_uso");
    await entrada({ ingredienteId: arroz }, "40", "guardado");
    const prato = await produto(2000, chapa);
    await ficha({ tipo: "produto", produtoId: prato.id }, [{ ingredienteId: arroz, quantidade: "10" }]);
    const p = await balcao();
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId: p, produtoId: prato.id, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId: p, rodadaId });
    expect(await saldo(arroz, "cozinha")).toEqual([0, 36]);
    expect(await total({ ingredienteId: arroz })).toBe("36");
  });

  it("critério 3: a última porção disputada por envios simultâneos: um vai, o outro diz o que falta, nunca negativo", async () => {
    const peixe = await ingrediente("Peixe");
    await entrada({ ingredienteId: peixe }, "10");
    const prato = await produto(4000, chapa);
    await ficha({ tipo: "produto", produtoId: prato.id }, [{ ingredienteId: peixe, quantidade: "10" }]);
    const rodadas = [];
    for (let k = 0; k < 4; k++) {
      const p = await balcao();
      rodadas.push({ pedidoId: p, rodadaId: (await lancarItem(db, atendente, { pedidoId: p, produtoId: prato.id, quantidade: 1 })).rodadaId });
    }
    const r = await Promise.allSettled(rodadas.map((x) => enviarRodada(db, atendente, x)));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const recusas = r.filter((x): x is PromiseRejectedResult => x.status === "rejected").map((x) => x.reason as ErroDeRegra);
    expect(recusas).toHaveLength(3);
    for (const e of recusas) {
      expect(e).toBeInstanceOf(ErroDeRegra);
      expect(e.message).toMatch(/Não dá para enviar: sem saldo/);
      expect(e.message).toContain("precisa 10 g");
      // Quem lança (atendente) não é da gestão: a mensagem não diz quanto há (contagem cega).
      expect(e.message).not.toMatch(/ há /);
    }
    expect(await total({ ingredienteId: peixe })).toBe("0");
    // Os recusados: nada gravado (rodada continua aberta, sem ticket e sem outbox).
    const abertas = await sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_rodada WHERE id = ANY(${rodadas.map((x) => x.rodadaId)}::int[]) AND estado = 'aberta'`.execute(db);
    expect(abertas.rows[0]!.n).toBe("3");
    expect(await contar("producao_ticket", sql`rodada_id = ANY(${rodadas.map((x) => x.rodadaId)}::int[])`)).toBe(1);
  });

  it("critério 4: o mesmo envio repetido (toques e aparelhos ao mesmo tempo) gera uma baixa e um ticket", async () => {
    const ovo = await ingrediente("Ovo", "un");
    await entrada({ ingredienteId: ovo }, "30");
    const omelete = await produto(1500, chapa);
    await ficha({ tipo: "produto", produtoId: omelete.id }, [{ ingredienteId: ovo, quantidade: "3" }]);
    const p = await balcao();
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId: p, produtoId: omelete.id, quantidade: 2 });
    const movsAntes = await contar("estoque_movimento");
    const r = await Promise.all(Array.from({ length: 6 }, (_, k) => enviarRodada(db, k % 2 ? gerente : atendente, { pedidoId: p, rodadaId })));
    expect(r.filter((x) => !x.repetido)).toHaveLength(1);
    expect(new Set(r.map((x) => JSON.stringify({ ...x, repetido: null }))).size).toBe(1);
    expect(await total({ ingredienteId: ovo })).toBe("24");
    expect(await contar("estoque_movimento")).toBe(movsAntes + 1);
    expect(await contar("producao_ticket", sql`rodada_id = ${rodadaId}`)).toBe(1);
    expect(await contar("outbox_evento", sql`tipo = 'producao.ticket_criado' AND dados->>'rodadaId' = ${String(rodadaId)}`)).toBe(1);
    // Depois, de novo: o mesmo resultado.
    expect((await enviarRodada(db, atendente, { pedidoId: p, rodadaId })).repetido).toBe(true);
  });

  it("critério 6: preparo intermediário, tamanho com ficha própria, adicionais e combo baixam certo", async () => {
    const baconCru = await ingrediente("Bacon cru");
    const pao = await ingrediente("Pão", "un");
    const queijo = await ingrediente("Queijo");
    const bacon = await salvarFicha(db, gerente, { tipo: "preparo", nome: nome("Bacon fatiado"), unidadeRendimento: "g", receita: { rende: "138", itens: [{ ingredienteId: baconCru, quantidade: "291" }] } });
    for (const i of [pao, queijo]) await entrada({ ingredienteId: i }, "1000");
    await entrada({ ingredienteId: baconCru }, "5000");
    await produzirPreparo(db, gerente, { preparoId: bacon.resumo.id, previsto: "1380", rendimento: "1380" });
    const crusAntes = await total({ ingredienteId: baconCru });
    const g = await salvarGrupoDeAdicionais(db, gerente, { nome: nome("Extras"), maximo: 3, itens: [{ nome: "Queijo extra", precoCentavos: 300, maximoPorItem: 2 }] });
    await ficha({ tipo: "adicional", adicionalId: g.itens[0]!.id }, [{ ingredienteId: queijo, quantidade: "15" }]);
    const cheese = await produto(2000, chapa, {
      tamanhos: [
        { nome: "Simples", acrescimoCentavos: 0 },
        { nome: "Duplo", acrescimoCentavos: 800 },
      ],
      gruposAdicionais: [g.id],
    });
    await ficha({ tipo: "produto", produtoId: cheese.id }, [{ ingredienteId: pao, quantidade: "1" }, { ingredienteId: queijo, quantidade: "20" }, { preparoId: bacon.resumo.id, quantidade: "28" }]);
    // O duplo tem receita própria (a do produto não vale para ele).
    await ficha({ tipo: "tamanho", tamanhoId: cheese.tamanhos[1]!.id }, [{ ingredienteId: pao, quantidade: "1" }, { ingredienteId: queijo, quantidade: "40" }, { preparoId: bacon.resumo.id, quantidade: "56" }]);
    const suco = await produto(700, cafe);
    const combo = await salvarProduto(db, gerente, {
      nome: nome("Combo"),
      categoriaId: cat,
      precoCentavos: 3000,
      combo: { partes: [{ nome: "Lanche", opcoes: [{ produtoId: cheese.id, tamanhoId: cheese.tamanhos[0]!.id, acrescimoCentavos: 0 }] }, { nome: "Bebida", opcoes: [{ produtoId: suco.id, acrescimoCentavos: 0 }] }] },
    });
    const p = await balcao();
    // 1 duplo com 2 queijos extras; 2 simples; 1 combo (simples + suco sem ficha).
    await lancarItem(db, atendente, { pedidoId: p, produtoId: cheese.id, quantidade: 1, escolha: { tamanhoId: cheese.tamanhos[1]!.id, adicionais: [{ id: g.itens[0]!.id, quantidade: 2 }] } });
    await lancarItem(db, atendente, { pedidoId: p, produtoId: cheese.id, quantidade: 2, escolha: { tamanhoId: cheese.tamanhos[0]!.id } });
    const parte = combo.combo!.partes;
    const { rodadaId } = await lancarItem(db, atendente, {
      pedidoId: p,
      produtoId: combo.id,
      quantidade: 1,
      escolha: { combo: [{ parteId: parte[0]!.id, opcaoId: parte[0]!.opcoes[0]!.id }, { parteId: parte[1]!.id, opcaoId: parte[1]!.opcoes[0]!.id }] },
    });
    const r = await enviarRodada(db, atendente, { pedidoId: p, rodadaId });
    // Pão: 1 + 2 + 1 = 4. Queijo: 40 + 2x15 + 2x20 + 20 = 130. Bacon pronto: 56 + 2x28 + 28 = 140.
    expect(await total({ ingredienteId: pao })).toBe("996");
    expect(await total({ ingredienteId: queijo })).toBe("870");
    expect(await total({ preparoId: bacon.resumo.id })).toBe("1240");
    // A venda consome o bacon pronto, nunca o cru de novo.
    expect(await total({ ingredienteId: baconCru })).toBe(crusAntes);
    expect(crusAntes).toBe("2090");
    expect(r.totalCentavos).toBe(2000 + 800 + 600 + 2 * 2000 + 3000);
    // Combo: cada opção na tela do seu tipo; o suco sem ficha vai assim mesmo, sem baixa.
    expect(r.tickets.find((t) => t.tipoProducaoId === cafe)!.itens[0]!.descricao).toContain("do combo");
    expect(r.semBaixa).toEqual([expect.objectContaining({ produtoId: suco.id, motivo: "sem_ficha" })]);
  });

  it("ficha com pendência: o item vai para a produção sem baixar e fica registrado", async () => {
    const x = await ingrediente("Farinha");
    const pastel = await produto(800, fritura);
    await ficha({ tipo: "produto", produtoId: pastel.id }, [{ ingredienteId: x, quantidade: null }]);
    const p = await balcao();
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId: p, produtoId: pastel.id, quantidade: 1 });
    const r = await enviarRodada(db, atendente, { pedidoId: p, rodadaId });
    expect(r.movimentoId).toBeNull();
    expect(r.tickets).toHaveLength(1);
    expect(r.semBaixa).toEqual([expect.objectContaining({ produtoId: pastel.id, motivo: "ficha_pendente" })]);
    const m = await sql<{ motivo: string }>`SELECT c.motivo FROM pedido_item_consumo c JOIN pedido_item i ON i.id = c.pedido_item_id WHERE i.rodada_id = ${rodadaId}`.execute(db);
    expect(m.rows[0]!.motivo).toMatch(/pendências/);
  });
});

describe("rodada e item", () => {
  it("depois de enviada a rodada não muda; o próximo item abre a rodada 2", async () => {
    const prato = await produto(1000, null);
    const p = await balcao();
    const a = await lancarItem(db, atendente, { pedidoId: p, produtoId: prato.id, quantidade: 1 });
    const tirado = await lancarItem(db, atendente, { pedidoId: p, produtoId: prato.id, quantidade: 5 });
    await tirarItem(db, atendente, { pedidoId: p, itemId: tirado.itemId });
    const r = await enviarRodada(db, atendente, { pedidoId: p, rodadaId: a.rodadaId });
    expect(r.totalCentavos).toBe(1000);
    expect((await erroDe(tirarItem(db, atendente, { pedidoId: p, itemId: a.itemId }))).message).toMatch(/já foi para a produção/);
    // Nem direto no banco.
    await expect(sql`UPDATE pedido_item SET quantidade = 9 WHERE id = ${a.itemId}`.execute(db)).rejects.toThrow(/já foi enviado/);
    await expect(sql`UPDATE pedido_rodada SET estado = 'aberta' WHERE id = ${a.rodadaId}`.execute(db)).rejects.toThrow(/já foi enviada/);
    await expect(sql`DELETE FROM pedido_item WHERE id = ${tirado.itemId}`.execute(db)).rejects.toThrow();
    const b = await lancarItem(db, atendente, { pedidoId: p, produtoId: prato.id, quantidade: 1 });
    expect(b.rodadaId).not.toBe(a.rodadaId);
    const num = await sql<{ numero: number }>`SELECT numero FROM pedido_rodada WHERE id = ${b.rodadaId}`.execute(db);
    expect(num.rows[0]!.numero).toBe(2);
  });

  it("toque duplo no lançar e no abrir: uma vez só; mesa aberta duas vezes cai na mesma comanda", async () => {
    const prato = await produto(1000, null);
    const ch = `abrir-${randomUUID()}`;
    const [a1, a2] = await Promise.all([abrirPedido(db, atendente, { tipo: "balcao", chave: ch }), abrirPedido(db, atendente, { tipo: "balcao", chave: ch })]);
    expect(a1.pedidoId).toBe(a2.pedidoId);
    const mesa = "m5";
    const ms = await Promise.all([1, 2, 3].map(() => abrirPedido(db, atendente, { tipo: "mesa", mesa })));
    expect(new Set(ms.map((x) => x.pedidoId)).size).toBe(1);
    const li = `item-${randomUUID()}`;
    const [i1, i2] = await Promise.all([1, 2].map(() => lancarItem(db, atendente, { pedidoId: a1.pedidoId, produtoId: prato.id, quantidade: 1, chave: li })));
    expect(i1!.itemId).toBe(i2!.itemId);
    const q = await sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_item WHERE chave = ${li}`.execute(db);
    expect(q.rows[0]!.n).toBe("1");
  });

  it("recusas: sem permissão, produto fora de venda, rodada vazia, pedido de outra pessoa com a mesma chave", async () => {
    const prato = await produto(1000, null);
    expect((await erroDe(abrirPedido(db, cozinheira, { tipo: "balcao" }))).codigo).toBe("sem_permissao");
    expect((await erroDe(abrirPedido(db, null, { tipo: "balcao" }))).codigo).toBe("nao_autenticado");
    expect((await erroDe(abrirPedido(db, atendente, { tipo: "mesa" }))).codigo).toBe("dados_invalidos");
    const p = await balcao();
    expect((await erroDe(lancarItem(db, cozinheira, { pedidoId: p, produtoId: prato.id, quantidade: 1 }))).codigo).toBe("sem_permissao");
    await salvarProduto(db, gerente, { id: prato.id, ativo: false });
    expect((await erroDe(lancarItem(db, atendente, { pedidoId: p, produtoId: prato.id, quantidade: 1 }))).message).toMatch(/fora de venda/);
    const outro = await produto(1000, null);
    const { rodadaId, itemId } = await lancarItem(db, atendente, { pedidoId: p, produtoId: outro.id, quantidade: 1 });
    await tirarItem(db, atendente, { pedidoId: p, itemId });
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId: p, rodadaId }))).message).toMatch(/não tem itens/);
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId: p + 100000, rodadaId }))).codigo).toBe("nao_encontrado");
    const ch = `abrir-${randomUUID()}`;
    await abrirPedido(db, atendente, { tipo: "balcao", chave: ch });
    expect((await erroDe(abrirPedido(db, gerente, { tipo: "balcao", chave: ch }))).codigo).toBe("conflito");
  });
});

describe("revisão da parte 1", () => {
  it("mesa grande (21 pratos de 10 ingredientes) vai numa baixa só", async () => {
    const ings = [];
    for (let k = 0; k < 10; k++) {
      const x = await ingrediente(`Insumo ${k}`);
      await entrada({ ingredienteId: x }, "1000");
      ings.push(x);
    }
    const p = await balcao();
    let rodadaId = 0;
    for (let k = 0; k < 21; k++) {
      const prato = await produto(1000 + k, chapa);
      await ficha({ tipo: "produto", produtoId: prato.id }, ings.map((x) => ({ ingredienteId: x, quantidade: "10" })));
      rodadaId = (await lancarItem(db, atendente, { pedidoId: p, produtoId: prato.id, quantidade: 1 })).rodadaId;
    }
    const r = await enviarRodada(db, atendente, { pedidoId: p, rodadaId });
    expect(r.tickets[0]!.itens).toHaveLength(21);
    for (const x of ings) expect(await total({ ingredienteId: x })).toBe("790");
  });

  it("conta exata: multiplica a fração e só depois arredonda; adicional vezes a quantidade do item; o que dá zero não trava", async () => {
    const sal = await ingrediente("Sal fino");
    const molho = await ingrediente("Molho");
    const pitada = await ingrediente("Pitada");
    for (const x of [sal, molho, pitada]) await entrada({ ingredienteId: x }, "10");
    const g = await salvarGrupoDeAdicionais(db, gerente, { nome: nome("Molhos"), maximo: 3, itens: [{ nome: "Molho extra", precoCentavos: 200, maximoPorItem: 2 }, { nome: "Guardanapo", precoCentavos: 0 }] });
    await ficha({ tipo: "adicional", adicionalId: g.itens[0]!.id }, [{ ingredienteId: molho, quantidade: "0.5" }]);
    const prato = await produto(1000, chapa, { gruposAdicionais: [g.id] });
    // 1 g de sal rende 3 porções: 2 porções = 2/3 g = 0,6667 (arredondar antes daria 0,6666).
    await ficha({ tipo: "produto", produtoId: prato.id }, [{ ingredienteId: sal, quantidade: "1" }], "3");
    const p = await balcao();
    await lancarItem(db, atendente, { pedidoId: p, produtoId: prato.id, quantidade: 2, escolha: { adicionais: [{ id: g.itens[0]!.id, quantidade: 2 }, { id: g.itens[1]!.id, quantidade: 1 }] } });
    const quase = await produto(500, null);
    await ficha({ tipo: "produto", produtoId: quase.id }, [{ ingredienteId: pitada, quantidade: "1" }], "30000");
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId: p, produtoId: quase.id, quantidade: 1 });
    const r = await enviarRodada(db, atendente, { pedidoId: p, rodadaId });
    expect(await total({ ingredienteId: sal })).toBe("9.3333");
    expect(await total({ ingredienteId: molho })).toBe("8"); // 0,5 x 2 adicionais x 2 itens
    expect(await total({ ingredienteId: pitada })).toBe("10"); // 1/30000 g arredonda para zero: não baixa, não trava
    // O adicional sem ficha também fica registrado, com o nome dele.
    expect(r.semBaixa).toEqual([expect.objectContaining({ adicionalId: g.itens[1]!.id, produto: "Guardanapo", motivo: "sem_ficha" })]);
  });

  it("sai da área do tipo de produção, não da área do cadastro do ingrediente", async () => {
    const leite = await ingrediente("Leite integral", "ml", "cozinha");
    await entrada({ ingredienteId: leite }, "1000", "em_uso", "cozinha");
    await entrada({ ingredienteId: leite }, "1000", "em_uso", "cafeteria");
    const latte = await produto(900, cafe);
    await ficha({ tipo: "produto", produtoId: latte.id }, [{ ingredienteId: leite, quantidade: "200" }]);
    const p = await balcao();
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId: p, produtoId: latte.id, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId: p, rodadaId });
    expect(await saldo(leite, "cafeteria")).toEqual([800, 0]);
    expect(await saldo(leite, "cozinha")).toEqual([1000, 0]);
  });

  it("falta de saldo: a gestão vê quanto há; a recusa fica na auditoria", async () => {
    const x = await ingrediente("Camarão");
    await entrada({ ingredienteId: x }, "5");
    const prato = await produto(5000, chapa);
    await ficha({ tipo: "produto", produtoId: prato.id }, [{ ingredienteId: x, quantidade: "10" }]);
    const p = await balcao(gerente);
    const { rodadaId } = await lancarItem(db, gerente, { pedidoId: p, produtoId: prato.id, quantidade: 1 });
    const e = await erroDe(enviarRodada(db, gerente, { pedidoId: p, rodadaId }));
    expect(e.message).toContain("há 5 g livre");
    const a = await sql<{ n: string }>`SELECT count(*)::text AS n FROM auditoria WHERE alvo_tipo = 'pedido_rodada' AND alvo_id = ${String(rodadaId)} AND resultado = 'recusado'`.execute(db);
    expect(a.rows[0]!.n).toBe("1");
  });

  it("pedido de outra unidade responde como se não existisse; mesa fora do mapa é recusada", async () => {
    const empresa = await db.selectFrom("empresa").select("id").executeTakeFirstOrThrow();
    const u = await db.insertInto("unidade").values({ empresa_id: empresa.id, nome: `Filial ${sufixo}` }).returning("id").executeTakeFirstOrThrow();
    const outro = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, aberto_por) VALUES (${u.id}, 'balcao', ${gerente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    const prato = await produto(1000, null);
    expect((await erroDe(lancarItem(db, atendente, { pedidoId: outro, produtoId: prato.id, quantidade: 1 }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(abrirPedido(db, atendente, { tipo: "mesa", mesa: "m999" }))).message).toMatch(/mapa da loja/);
  });

  it("lançar durante o envio: cada item vai num ticket ou fica na rodada seguinte, nunca preso numa rodada enviada", async () => {
    const prato = await produto(1000, chapa);
    for (let volta = 0; volta < 3; volta++) {
      const p = await balcao();
      const { rodadaId } = await lancarItem(db, atendente, { pedidoId: p, produtoId: prato.id, quantidade: 1 });
      await Promise.all([
        enviarRodada(db, atendente, { pedidoId: p, rodadaId }),
        ...Array.from({ length: 5 }, () => lancarItem(db, atendente, { pedidoId: p, produtoId: prato.id, quantidade: 1 })),
      ]);
      const presos = await sql<{ n: string }>`
        SELECT count(*)::text AS n FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
        WHERE r.pedido_id = ${p} AND r.estado = 'enviada' AND i.removido_em IS NULL
          AND NOT EXISTS (SELECT 1 FROM producao_ticket_item t WHERE t.pedido_item_id = i.id)`.execute(db);
      expect(presos.rows[0]!.n).toBe("0");
      const todos = await sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${p}`.execute(db);
      expect(todos.rows[0]!.n).toBe("6");
    }
  });

  it("rodada só de bebida pronta (sem tipo de produção) também avisa a outbox; o banco recusa ticket em rodada enviada", async () => {
    const agua = await produto(400, null);
    const p = await balcao();
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId: p, produtoId: agua.id, quantidade: 1 });
    const r = await enviarRodada(db, atendente, { pedidoId: p, rodadaId });
    expect(r.tickets).toEqual([]);
    expect(await contar("outbox_evento", sql`tipo = 'pedido.rodada_enviada' AND agregado_id = ${String(rodadaId)}`)).toBe(1);
    await expect(sql`INSERT INTO producao_ticket (rodada_id, tipo_producao_id) VALUES (${rodadaId}, ${chapa})`.execute(db)).rejects.toThrow(/já foi enviada/);
  });
});
