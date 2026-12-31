/**
 * Painéis, PR 6 (E33, decisão 0081 seção 8): estoque, contra PostgreSQL real, com os movimentos feitos pelas funções de
 * verdade (entrada, produção de preparo, venda com a baixa, cancelamento com devolução, perda, desfazer).
 * - Giro e dias de estoque por item e área (H7): o consumo (venda, uso e o que a produção gastou, menos a devolução), o estoque
 *   médio (o saldo no fim de cada dia do período), o de agora, o giro e os dias de estoque. Perda não é consumo.
 * - Sobra de produção x produzido dos preparos (D6): a perda "Sobra descartada" contra o que a produção rendeu.
 * - Cada número é a soma da lista que ele abre, no mesmo instante; o que se faz depois do instante não muda a lista.
 * - Quem vê: as áreas do estoque que o cargo cuida (todas com `custos.ver_estoque`); o R$ só com `custos.ver` e todas as áreas.
 * Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  bloquear,
  cancelarItemEnviado,
  conferirEstoque as conferirEstoqueDoBanco,
  consumirNaTransacao,
  transferir,
  desfazerMovimento,
  enviarRodada,
  lancarItem,
  origemDoNumero,
  paineisDeEstoque,
  produzirPreparo,
  registrarEntrada,
  registrarPerda,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  type Ator,
  type ListaDeOrigem,
  type PaineisDeEstoque,
  type PedidoDaOrigem,
} from "../src/index";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let supervisor: Ator;
let financeiro: Ator;
let caixa: Ator;
let atendente: Ator;
let a: number;
let p: number;
let itemA: number;
let itemP: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
const ch = () => `teste-paineis-estoque-${sufixo}-${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  gerente = await atorDoCargo(db, "gerente");
  supervisor = await atorDoCargo(db, "supervisor");
  financeiro = await atorDoCargo(db, "financeiro");
  caixa = await atorDoCargo(db, "caixa");
  atendente = await atorDoCargo(db, "atendente");
  // A: 1000 g por R$ 10,00 (1 centavo por grama). P: o preparo, 1000 g com 200 g de A.
  a = (await salvarIngrediente(db, gerente, { nome: nome("Farinha"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: a, quantidade: "1000", local: "em_uso", valorCentavos: 1000 }] });
  p = (await salvarFicha(db, gerente, { tipo: "preparo", nome: nome("Massa"), unidadeRendimento: "g", receita: { rende: "1000", itens: [{ ingredienteId: a, quantidade: "200" }] } })).resumo.id;
  await produzirPreparo(db, gerente, { preparoId: p, previsto: "1000", rendimento: "1000" });
  // A venda: 2 pizzas de 150 g de massa (300 g de P); uma cancelada com o material servindo (devolve 150 g).
  const cat = (await salvarCategoria(db, gerente, { nome: nome("Estoque painéis") })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: nome("Forno"), area: "cozinha" })).id;
  const pizza = (await salvarProduto(db, gerente, { nome: nome("Pizza"), categoriaId: cat, precoCentavos: 3000, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: pizza, receita: { rende: "1", itens: [{ preparoId: p, quantidade: "150" }] } });
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  const l = await lancarItem(db, atendente, { pedidoId, produtoId: pizza, quantidade: 2 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId: l.rodadaId });
  await cancelarItemEnviado(db, gerente, { pedidoId, pedidoItemId: l.itemId, quantidade: 1, materialServe: true, motivoTipo: "cliente_trocou", motivo: "Trocou no teste", chave: ch() });
  // Perdas: 50 g de A venceram (não é consumo); 100 g de P sobraram; 30 g de P "sobraram" por engano e o lançamento foi desfeito.
  await registrarPerda(db, gerente, { ingredienteId: a, quantidade: "50", area: "cozinha", local: "em_uso", motivo: "venceu" });
  await registrarPerda(db, gerente, { preparoId: p, quantidade: "100", area: "cozinha", local: "em_uso", motivo: "sobra_descartada" });
  const errada = await registrarPerda(db, gerente, { preparoId: p, quantidade: "30", area: "cozinha", local: "em_uso", motivo: "sobra_descartada" });
  await desfazerMovimento(db, gerente, { movimentoId: errada.movimentoId, observacao: "Lançado errado no teste" });
  itemA = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${a}`.execute(db)).rows[0]!.id;
  itemP = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE preparo_id = ${p}`.execute(db)).rows[0]!.id;
});
afterAll(async () => {
  await db.destroy();
});

async function origemInteira(ator: Ator, pedido: PedidoDaOrigem, opcoes: { agora?: Date } = {}) {
  const primeira = await origemDoNumero(db, ator, pedido, opcoes);
  const linhas: ListaDeOrigem["linhas"] = [...primeira.linhas];
  for (let k = 2; k <= primeira.paginas; k++) linhas.push(...(await origemDoNumero(db, ator, { ...pedido, pagina: k }, opcoes)).linhas);
  return { primeira, linhas };
}

/** Cada número do estoque é a soma (ou a contagem) da lista que ele abre, no instante do painel. */
async function conferirEstoque(ator: Ator, e: PaineisDeEstoque, opcoes: { agora?: Date } = {}) {
  const f = { ...e.filtro, instante: e.agora };
  const itens = await origemInteira(ator, { ...f, alvo: "estoqueItens" }, opcoes);
  expect([itens.primeira.soma.eventos, itens.linhas.length]).toEqual([e.itensComConsumo, e.itensComConsumo]);
  expect((await origemInteira(ator, { ...f, alvo: "estoqueItens", acabando: true }, opcoes)).primeira.soma.eventos).toBe(e.acabando);
  // Os primeiros da lista são os do painel, na mesma ordem.
  expect(itens.linhas.slice(0, e.giro.length).map((l) => (l.tipo === "item_do_estoque" ? `${l.itemId}:${l.area}` : ""))).toEqual(e.giro.map((g) => `${g.itemId}:${g.area}`));
  // A linha de cada item do painel é a mesma na lista (consumo, médio, agora, giro e dias), no mesmo instante.
  for (const g of e.giro) expect(itens.linhas.find((l) => l.tipo === "item_do_estoque" && l.itemId === g.itemId && l.area === g.area)).toEqual({ tipo: "item_do_estoque", ...g });
  for (const g of itens.linhas.filter((x) => x.tipo === "item_do_estoque" && (x.itemId === itemA || x.itemId === itemP))) {
    if (g.tipo !== "item_do_estoque") continue;
    const o = await origemInteira(ator, { ...f, alvo: "estoqueConsumo", itemId: g.itemId, area: g.area }, opcoes);
    expect(o.primeira.soma.q4, `consumo ${g.nome}`).toBe(g.consumoQ4);
    expect(o.linhas.reduce((t, l) => t + (l.tipo === "movimento_do_estoque" ? l.q4 : 0), 0)).toBe(g.consumoQ4);
  }
  for (const s of e.sobra.filter((x) => x.itemId === itemP)) {
    const o = await origemInteira(ator, { ...f, alvo: "estoqueSobra", itemId: s.itemId, area: s.area }, opcoes);
    expect([o.primeira.soma.q4, o.primeira.soma.sobraQ4], `sobra ${s.nome}`).toEqual([s.produzidoQ4, s.sobraQ4]);
  }
}

/**
 * O item na lista inteira (o painel mostra só os 30 que acabam primeiro; no CI o banco de teste tem os itens de todos os
 * arquivos, e os deste podem ficar fora dos 30), no instante do painel.
 */
async function doItem(e: PaineisDeEstoque, itemId: number, ator: Ator = gerente, opcoes: { agora?: Date } = {}) {
  const o = await origemInteira(ator, { ...e.filtro, alvo: "estoqueItens", instante: e.agora }, opcoes);
  const l = o.linhas.find((x) => x.tipo === "item_do_estoque" && x.itemId === itemId);
  return l && l.tipo === "item_do_estoque" ? l : undefined;
}

describe("giro e dias de estoque; sobra x produzido: o número abre a lista", () => {
  it("hoje: o consumo (produção, venda menos a devolução; a perda não), o estoque de agora, o giro e a sobra", async () => {
    const e = await paineisDeEstoque(db, gerente, {});
    // Dias de estoque: o livre ÷ o consumo por dia (como a reposição). O item nasceu hoje: o consumo divide por 1 dia de
    // movimento, não por 28 (L2 da 2ª revisão do PR 761): 750 ÷ 200 = 3,8 dias (acaba logo, mesmo na loja recém-aberta).
    expect(await doItem(e, itemA)).toMatchObject({ area: "cozinha", unidade: "g", emContagem: false, consumoQ4: 2_000_000, hojeQ4: 7_500_000, medioQ4: 7_500_000, giro: "0,27", dias: "3,8", diasDeMovimento: 1 });
    expect(await doItem(e, itemP)).toMatchObject({ area: "cozinha", unidade: "g", consumoQ4: 1_500_000, hojeQ4: 7_500_000, medioQ4: 7_500_000, giro: "0,20", dias: "5,0", diasDeMovimento: 1 });
    expect(e.diasDoConsumo).toBe(28);
    // D6: 1000 g produzidos, 100 g de sobra (a de 30 g foi desfeita): 10%; o valor, R$ 0,20 (o custo médio da massa).
    expect(e.sobra.find((s) => s.itemId === itemP)).toMatchObject({ produzidoQ4: 10_000_000, sobraQ4: 1_000_000, porcento: "10,0", sobraCentavos: 20 });
    expect(e.sobra.some((s) => s.itemId === itemA)).toBe(false);
    await conferirEstoque(gerente, e);
  });

  it("o estoque médio é a média do saldo no fim de cada dia (7 dias, com o painel dois dias à frente)", async () => {
    // Os itens nasceram hoje: nos dias antes o saldo era zero; hoje e nos 2 dias seguintes, 750 g.
    const agora = new Date(Date.now() + 2 * 86_400_000);
    const e = await paineisDeEstoque(db, gerente, { periodo: "7dias" }, { agora });
    expect(await doItem(e, itemA, gerente, { agora })).toMatchObject({ consumoQ4: 2_000_000, hojeQ4: 7_500_000, medioQ4: Math.round((750 * 3 * 10_000) / 7), giro: "0,62" });
    await conferirEstoque(gerente, e, { agora });
  });

  it("no instante do painel: a produção feita depois dele não muda a lista", async () => {
    const e = await paineisDeEstoque(db, gerente, {});
    await produzirPreparo(db, gerente, { preparoId: p, previsto: "1000", rendimento: "1000" });
    await conferirEstoque(gerente, e);
    const depois = await paineisDeEstoque(db, gerente, {});
    expect((await doItem(depois, itemA))!.consumoQ4).toBe(4_000_000);
    await conferirEstoque(gerente, depois);
  });

  it("filtro de área: só a cozinha; a área de bebidas não tem os itens da cozinha", async () => {
    const c = await paineisDeEstoque(db, gerente, { area: "cozinha" });
    expect(c.areas).toEqual(["cozinha"]);
    expect(await doItem(c, itemA)).toBeDefined();
    await conferirEstoque(gerente, c);
    const b = await paineisDeEstoque(db, gerente, { area: "bebidas_salao" });
    expect([await doItem(b, itemA), b.sobra.find((s) => s.itemId === itemP)]).toEqual([undefined, undefined]);
  });

  it("quem vê: o supervisor só as áreas do salão (a cozinha é recusada); o financeiro todas, com o R$; o caixa não", async () => {
    const s = await paineisDeEstoque(db, supervisor, {});
    expect(s.areas).toEqual(["bebidas_salao", "cafeteria", "sorvete"]);
    expect(await doItem(s, itemA, supervisor)).toBeUndefined();
    expect(s.sobraCentavos).toBeNull();
    expect((await erroDe(paineisDeEstoque(db, supervisor, { area: "cozinha" }))).codigo).toBe("sem_permissao");
    expect((await erroDe(origemDoNumero(db, supervisor, { alvo: "estoqueConsumo", itemId: itemA, area: "cozinha" }))).codigo).toBe("sem_permissao");
    await conferirEstoque(supervisor, s);
    const f = await paineisDeEstoque(db, financeiro, {});
    expect(f.areas).toHaveLength(4);
    expect(f.sobra.find((x) => x.itemId === itemP)!.sobraCentavos).toBe(20);
    expect((await erroDe(paineisDeEstoque(db, caixa, {}))).codigo).toBe("sem_permissao");
    expect((await erroDe(origemDoNumero(db, caixa, { alvo: "estoqueItens" }))).codigo).toBe("sem_permissao");
  });

  it("pedido inválido: canal no estoque; área ou item fora do estoque; movimentos sem o item", async () => {
    expect((await erroDe(paineisDeEstoque(db, gerente, { canal: "mesa" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(origemDoNumero(db, gerente, { alvo: "estoqueItens", canal: "mesa" }))).message).toBe("O estoque tem só o filtro de período e de área.");
    expect((await erroDe(origemDoNumero(db, gerente, { alvo: "vendas", area: "cozinha" }))).message).toBe("Área e item só no estoque.");
    expect((await erroDe(origemDoNumero(db, gerente, { alvo: "estoqueConsumo" }))).message).toBe("Escolha o item.");
  });
});

describe("o que as sabotagens da revisão do PR 761 mostraram", () => {
  const ingrediente = async (base: string, area: "cozinha" | "cafeteria" = "cozinha") => (await salvarIngrediente(db, gerente, { nome: nome(base), unidadeBase: "g", area })).id;
  const itemDe = async (ingredienteId: number) => (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${ingredienteId}`.execute(db)).rows[0]!.id;
  const consumir = (ingredienteId: number, quantidade: string, area: "cozinha" | "cafeteria" = "cozinha") =>
    db.transaction().execute((trx) => consumirNaTransacao(trx, { autorId: gerente.usuarioId, chave: ch(), itens: [{ ingredienteId, quantidade, area }] }));
  const hojeNaLoja = async (mais = 0) => (await sql<{ d: string }>`SELECT to_char(hoje_na_loja() + ${mais}::int, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;

  it("B2: os dias e o alerta usam o livre (sem bloqueado e sem vencido); o estoque médio continua com tudo", async () => {
    // Bloqueado: 1000 g, 100 g consumidos, 300 g bloqueados: livre 600, tudo 900.
    const b = await ingrediente("Bloqueado");
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: b, quantidade: "1000", local: "em_uso" }] });
    await consumir(b, "100");
    await bloquear(db, gerente, { ingredienteId: b, quantidade: "300", area: "cozinha", local: "em_uso", motivo: "quarentena" });
    const e = await paineisDeEstoque(db, gerente, {});
    expect(await doItem(e, await itemDe(b))).toMatchObject({ consumoQ4: 1_000_000, medioQ4: 9_000_000, hojeQ4: 6_000_000, dias: "6,0" });
    await conferirEstoque(gerente, e);
    // Vencido: o lote vence hoje; com o painel amanhã, o livre é zero e o item acaba "em 0 dias".
    const v = await ingrediente("Vencido");
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: v, quantidade: "1000", local: "em_uso", validade: await hojeNaLoja() }] });
    await consumir(v, "100");
    const amanha = new Date(Date.now() + 86_400_000);
    const e2 = await paineisDeEstoque(db, gerente, { periodo: "7dias" }, { agora: amanha });
    const iv = await itemDe(v);
    expect(await doItem(e2, iv, gerente, { agora: amanha })).toMatchObject({ consumoQ4: 1_000_000, hojeQ4: 0, dias: "0,0" });
    const acabando = await origemInteira(gerente, { ...e2.filtro, alvo: "estoqueItens", acabando: true, instante: e2.agora }, { agora: amanha });
    expect(acabando.linhas.some((l) => l.tipo === "item_do_estoque" && l.itemId === iv)).toBe(true);
    await conferirEstoque(gerente, e2, { agora: amanha });
  });

  it("L1: o desfazer DEPOIS do instante não muda a lista do instante", async () => {
    const x = await ingrediente("Desfeito depois");
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: x, quantidade: "1000", local: "em_uso" }] });
    const c = await consumir(x, "100");
    const e = await paineisDeEstoque(db, gerente, {});
    const ix = await itemDe(x);
    expect((await doItem(e, ix))!.consumoQ4).toBe(1_000_000);
    await desfazerMovimento(db, gerente, { movimentoId: c.movimentoId, observacao: "Lançado errado no teste" });
    // A lista do instante do painel ainda tem o consumo; o painel novo não tem mais o item.
    expect((await doItem(e, ix))!.consumoQ4).toBe(1_000_000);
    await conferirEstoque(gerente, e);
    expect(await doItem(await paineisDeEstoque(db, gerente, {}), ix)).toBeUndefined();
  });

  it('L1: o "a receber" (transferido de outra área, ainda não confirmado) não entra no saldo', async () => {
    const r = await ingrediente("A receber");
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: r, quantidade: "500", local: "em_uso" }] });
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: r, quantidade: "200", local: "em_uso", area: "cafeteria" }] });
    await consumir(r, "100");
    const cozinheira = await atorDoCargo(db, "cozinheira");
    await transferir(db, gerente, { ingredienteId: r, quantidade: "200", de: { area: "cafeteria", local: "em_uso" }, para: { area: "cozinha", local: "em_uso" }, recebidoPor: cozinheira.usuarioId });
    const e = await paineisDeEstoque(db, gerente, { area: "cozinha" });
    expect(await doItem(e, await itemDe(r))).toMatchObject({ consumoQ4: 1_000_000, medioQ4: 4_000_000, hojeQ4: 4_000_000 });
  });

  it("L1 e L2: o dia é o da loja (a entrada das 22h30 de sexta conta no saldo de sexta); os dias de estoque usam 28 dias de consumo", async () => {
    // Gravado sem os gatilhos, nas horas escolhidas, com o estoque consistente (saldo, linhas, totais e movimentos batem, como
    // conferirEstoque confere): 400 g em 05/11, 280 g consumidos em 10/11, 1000 g na sexta 20/11 às 22h30 (01:30 UTC de
    // sábado) e 200 g consumidos no sábado 21/11 ao meio-dia.
    const autor = gerente.usuarioId;
    const z = await ingrediente("Fuso");
    const iz = await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      const item = (await sql<{ id: number }>`INSERT INTO estoque_item (ingrediente_id, quantidade, valor_centavos) VALUES (${z}, 920, 920) RETURNING id`.execute(trx)).rows[0]!.id;
      const mov = async (tipo: string, em: string) => (await sql<{ id: string }>`INSERT INTO estoque_movimento (tipo, autor_id, criado_em) VALUES (${tipo}, ${autor}, ${em}::timestamptz) RETURNING id::text`.execute(trx)).rows[0]!.id;
      const lote = async (m: string, em: string) => (await sql<{ id: number }>`INSERT INTO estoque_lote (item_id, movimento_id, criado_em) VALUES (${item}, ${m}::bigint, ${em}::timestamptz) RETURNING id`.execute(trx)).rows[0]!.id;
      const passo = async (m: string, l: number, q: number, depois: number) => {
        await sql`INSERT INTO estoque_movimento_linha (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade) VALUES (${m}::bigint, ${item}, ${l}, 'cozinha', 'em_uso', false, ${q})`.execute(trx);
        await sql`INSERT INTO estoque_movimento_item (movimento_id, item_id, quantidade, valor_centavos, quantidade_depois, valor_depois) VALUES (${m}::bigint, ${item}, ${q}, ${q}, ${depois}, ${depois})`.execute(trx);
      };
      // Movimento antes dos 28 dias (setembro): o item já tem mais de 28 dias de movimento (L2 da 2ª revisão do PR 761).
      const e00 = await mov("entrada", "2026-09-20T15:00:00Z");
      const l00 = await lote(e00, "2026-09-20T15:00:00Z");
      await passo(e00, l00, 100, 100);
      await passo(await mov("consumo", "2026-09-25T15:00:00Z"), l00, -100, 0);
      const e0 = await mov("entrada", "2026-11-05T15:00:00Z");
      const l0 = await lote(e0, "2026-11-05T15:00:00Z");
      await passo(e0, l0, 400, 400);
      await passo(await mov("consumo", "2026-11-10T15:00:00Z"), l0, -280, 120);
      const e1 = await mov("entrada", "2026-11-21T01:30:00Z");
      const l1 = await lote(e1, "2026-11-21T01:30:00Z");
      await passo(e1, l1, 1000, 1120);
      await passo(await mov("consumo", "2026-11-21T15:00:00Z"), l1, -200, 920);
      await sql`INSERT INTO estoque_saldo (lote_id, area, local, bloqueado, item_id, quantidade) VALUES (${l0}, 'cozinha', 'em_uso', false, ${item}, 120), (${l1}, 'cozinha', 'em_uso', false, ${item}, 800)`.execute(trx);
      return item;
    });
    expect(await conferirEstoqueDoBanco(db)).toEqual([]);
    // 7 dias até sábado 21/11, 15h: o saldo no fim de cada dia é 120 (15 a 19), 1120 (sexta) e 920 (sábado, no instante).
    const agora = new Date("2026-11-21T18:00:00Z");
    const e = await paineisDeEstoque(db, gerente, { periodo: "7dias" }, { agora });
    // Os dias de estoque usam os 28 dias de consumo (480 g), qualquer que seja o período: 920 ÷ (480 ÷ 28) = 53,7 (L2). O item
    // tem movimento de setembro: divide por 28, não pelos dias desde o primeiro consumo dentro dos 28.
    expect(await doItem(e, iz, gerente, { agora })).toMatchObject({ consumoQ4: 2_000_000, medioQ4: Math.round((2640 * 10_000) / 7), hojeQ4: 9_200_000, dias: "53,7", diasDeMovimento: 28 });
    // A lista do período anterior (8 a 14/11, com o consumo de 10/11) não tem "agora": nem o livre nem os dias (L3).
    const anterior = await origemInteira(gerente, { ...e.filtro, alvo: "estoqueItens", serie: "anterior", instante: e.agora }, { agora });
    expect(anterior.linhas.find((l) => l.tipo === "item_do_estoque" && l.itemId === iz)).toMatchObject({ consumoQ4: 2_800_000, hojeQ4: null, dias: null });
    expect(anterior.linhas.every((l) => l.tipo === "item_do_estoque" && l.hojeQ4 === null && l.dias === null)).toBe(true);
    const h = await paineisDeEstoque(db, gerente, {}, { agora });
    expect(await doItem(h, iz, gerente, { agora })).toMatchObject({ consumoQ4: 2_000_000, dias: "53,7" });
  });

  /** Leva um movimento (e o desfazer dele) 60 dias para trás, antes da janela de 28 dias. Só a hora muda; o estoque continua igual. */
  const levarParaTras = (movimentoId: string | number) =>
    db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE estoque_movimento SET criado_em = criado_em - interval '60 days' WHERE id = ${String(movimentoId)}::bigint OR estorno_de = ${String(movimentoId)}::bigint`.execute(trx);
    });

  it("L1 da revisão do PR 766: o primeiro consumo de OUTRA área não conta nos dias de movimento", async () => {
    // 1000 g na cozinha e 1000 g na cafeteria; 100 g consumidos na cafeteria há 60 dias e 100 g na cozinha hoje.
    const x = await ingrediente("Outra área");
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: x, quantidade: "1000", local: "em_uso" }, { ingredienteId: x, quantidade: "1000", local: "em_uso", area: "cafeteria" }] });
    await levarParaTras((await consumir(x, "100", "cafeteria")).movimentoId);
    await consumir(x, "100");
    // Na cozinha o item tem 1 dia de movimento: 900 ÷ (100 ÷ 1) = 9,0 dias (com os 28 da cafeteria seriam 252,0).
    const e = await paineisDeEstoque(db, gerente, { area: "cozinha" });
    expect(await doItem(e, await itemDe(x))).toMatchObject({ consumoQ4: 1_000_000, hojeQ4: 9_000_000, dias: "9,0", diasDeMovimento: 1 });
    await conferirEstoque(gerente, e);
  });

  it("L1 da revisão do PR 766: o consumo desfeito não conta nos dias de movimento", async () => {
    // 1000 g; 100 g consumidos há 60 dias e desfeitos (lançado errado); 50 g consumidos hoje.
    const y = await ingrediente("Desfeito antes");
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: y, quantidade: "1000", local: "em_uso" }] });
    const errado = await consumir(y, "100");
    await desfazerMovimento(db, gerente, { movimentoId: errado.movimentoId, observacao: "Lançado errado no teste" });
    await levarParaTras(errado.movimentoId);
    await consumir(y, "50");
    // 1 dia de movimento: 950 ÷ 50 = 19,0 dias (com o desfeito contando, 28 dias: 532,0).
    const e = await paineisDeEstoque(db, gerente, {});
    expect(await doItem(e, await itemDe(y))).toMatchObject({ consumoQ4: 500_000, hojeQ4: 9_500_000, dias: "19,0", diasDeMovimento: 1 });
    await conferirEstoque(gerente, e);
  });

  it("L1 e L4: a recusa da área e a do item de outra área ficam na auditoria; a do item não diz o nome", async () => {
    const recusas = async (motivo?: string) =>
      (
        await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${supervisor.usuarioId} AND resultado = 'recusado'
          AND ${motivo ? sql`detalhes ->> 'motivo' = ${motivo}` : sql`acao = 'estoque.cozinha'`}`.execute(db)
      ).rows[0]!.n;
    const antes = await recusas();
    expect((await erroDe(paineisDeEstoque(db, supervisor, { area: "cozinha" }))).codigo).toBe("sem_permissao");
    expect(await recusas()).toBe(antes + 1);
    const antesDoItem = await recusas("item_de_outra_area");
    const erro = await erroDe(origemDoNumero(db, supervisor, { alvo: "estoqueConsumo", itemId: itemA }));
    expect(erro.codigo).toBe("sem_permissao");
    const nomeDeA = (await sql<{ nome: string }>`SELECT nome FROM ingrediente WHERE id = ${a}`.execute(db)).rows[0]!.nome;
    expect(erro.message).not.toContain(nomeDeA);
    expect(await recusas("item_de_outra_area")).toBe(antesDoItem + 1);
  });
});
