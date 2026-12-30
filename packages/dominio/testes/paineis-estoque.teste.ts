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
  cancelarItemEnviado,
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
    expect(await doItem(e, itemA)).toMatchObject({ area: "cozinha", unidade: "g", consumoQ4: 2_000_000, hojeQ4: 7_500_000, medioQ4: 7_500_000, giro: "0,27" });
    expect(await doItem(e, itemP)).toMatchObject({ area: "cozinha", unidade: "g", consumoQ4: 1_500_000, hojeQ4: 7_500_000, medioQ4: 7_500_000, giro: "0,20" });
    // Dias de estoque: o de agora ÷ o consumo por dia (o de hoje até agora, na fração do dia que passou).
    const fracao = (Date.parse(e.agora) - Date.parse(`${e.de}T00:00:00-03:00`)) / 86_400_000;
    expect(Number((await doItem(e, itemA))!.dias!.replace(",", "."))).toBeCloseTo(750 / (200 / fracao), 0);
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
