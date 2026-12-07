/**
 * Tela Reposição (decisão 0042, parte 6), contra PostgreSQL real, com itens inventados.
 * Cobre: só o que está abaixo da linha saudável (a regra de `itensParaRepor`), em uso e guardado, dias até
 * acabar igual ao "dura até" da sugestão, valor sugerido pela estimativa da entrada sem preço (custo médio,
 * último custo, custo de referência, sem custo), um pedido por fornecedor, item sem fornecedor e item sem
 * quantidade fora dos pedidos, o resumo do topo, o valor fora da resposta de quem não vê custo, permissão
 * (recusa auditada) e que a leitura não grava nada.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  consumirNaTransacao,
  definirLinhas,
  ErroDeRegra,
  itensParaRepor,
  registrarEntrada,
  registrarPerda,
  reposicao,
  salvarCustoDeReferencia,
  salvarFornecedor,
  salvarIngrediente,
  sugerirLinhas,
  type Ator,
} from "../src/index";
import { acabaLogo, daAba, pedidosPorFornecedor, prazoDoItem, respostaDaReposicao, resumoDaReposicao, type ItemDaReposicao } from "../src/reposicao-comum";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let gerenteNaoSocio: Ator;
let cozinheira: Ator;
let supervisor: Ator;
let atendente: Ator;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  gerenteNaoSocio = await atorDoCargo(db, "gerente");
  cozinheira = await atorDoCargo(db, "cozinheira");
  supervisor = await atorDoCargo(db, "supervisor");
  atendente = await atorDoCargo(db, "atendente");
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

const ingrediente = async (base: string, extra: Record<string, unknown> = {}) =>
  (await salvarIngrediente(db, gerente, { nome: nome(base), unidadeBase: "g", area: "cozinha", ...extra })).id;
const linhas = (ingredienteId: number, l: Record<string, unknown>) => definirLinhas(db, gerente, { ingredienteId, ...l });
const consumir = (ingredienteId: number, quantidade: string) =>
  db.transaction().execute((trx) => consumirNaTransacao(trx, { autorId: gerente.usuarioId, chave: `teste-${randomUUID()}`, itens: [{ ingredienteId, quantidade }] }));

describe("tela Reposição: lista, dias até acabar e valor sugerido", () => {
  let x = 0; // fornecedor A, custo médio, consumo
  let y = 0; // fornecedor B, esgotado, custo de referência
  let z = 0; // sem fornecedor, esgotado, sem custo
  let w = 0; // fornecedor A, esgotado, sem linha saudável (sem quanto pedir)
  let v = 0; // fornecedor A, último custo (tudo perdido)
  let s = 0; // saudável: não aparece
  let bebida = 0; // salão
  let fornA = 0;
  let fornB = 0;

  beforeAll(async () => {
    fornA = (await salvarFornecedor(db, gerente, { nome: nome("Frigorífico"), prazoEntregaDias: 2 })).id;
    fornB = (await salvarFornecedor(db, gerente, { nome: nome("Laticínios"), prazoEntregaDias: 1 })).id;
    x = await ingrediente("Bacon", { fornecedorId: fornA });
    y = await ingrediente("Cheddar", { fornecedorId: fornB });
    z = await ingrediente("Cebola roxa");
    w = await ingrediente("Peito", { fornecedorId: fornA });
    v = await ingrediente("Linguiça", { fornecedorId: fornA });
    s = await ingrediente("Sal", { fornecedorId: fornA });
    bebida = (await salvarIngrediente(db, gerente, { nome: nome("Refrigerante"), unidadeBase: "un", area: "bebidas_salao", fornecedorId: fornB })).id;

    // x: 1 kg em uso (R$ 20,00) e 500 g guardado (R$ 10,00); 700 g usados hoje -> 800 g livres (300 em uso, 500 guardado).
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: x, quantidade: "1000", local: "em_uso", valorCentavos: 2000 }] });
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: x, quantidade: "500", local: "guardado", valorCentavos: 1000 }] });
    await consumir(x, "700");
    await linhas(x, { saudavel: "5000", emergencia: "100" });
    // y: nada no estoque; custo de referência R$ 32,00 por kg; saudável 2 kg.
    await salvarCustoDeReferencia(db, gerente, { ingredienteId: y, custoCentavos: 3200, quantidade: "1000" });
    await linhas(y, { saudavel: "2000", emergencia: "500" });
    // z: sem fornecedor e sem custo.
    await linhas(z, { saudavel: "1000" });
    // w: só a linha de emergência (sem saudável: sem quanto pedir).
    await linhas(w, { emergencia: "300" });
    // v: comprou 2 kg por R$ 30,00 e perdeu tudo: vale o último custo.
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: v, quantidade: "2000", local: "guardado", valorCentavos: 3000 }] });
    await registrarPerda(db, gerente, { ingredienteId: v, quantidade: "2000", area: "cozinha", local: "guardado", motivo: "estragou" });
    await linhas(v, { saudavel: "1000" });
    // s: acima da linha: saudável.
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: s, quantidade: "900", local: "em_uso" }] });
    await linhas(s, { saudavel: "500" });
    // bebida: 4 em uso, 6 guardadas (R$ 9,00 cada); saudável 24.
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: bebida, quantidade: "4", local: "em_uso", valorCentavos: 3600 }] });
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: bebida, quantidade: "6", local: "guardado", valorCentavos: 5400 }] });
    await linhas(bebida, { saudavel: "24", emergencia: "6" });
  });

  const meus = (r: { itens: ItemDaReposicao[] }) => {
    const ids = new Set([x, y, z, w, v, s, bebida]);
    return r.itens.filter((i) => i.ingredienteId !== null && ids.has(i.ingredienteId));
  };
  const de = (lista: ItemDaReposicao[], id: number) => lista.find((i) => i.ingredienteId === id);

  it("os mesmos itens de itensParaRepor (abaixo da linha saudável), com em uso, guardado e o valor sugerido", async () => {
    const r = await reposicao(db, gerente);
    expect(r.podeVerCusto).toBe(true);
    expect(r.diasDoRitmo).toBe(28);
    const lista = meus(r);
    // A mesma lista (mesma ordem e mesmos campos) que a função de compras já usa.
    const base = (await itensParaRepor(db, gerente)).filter((i) => lista.some((l) => l.itemId === i.itemId && l.area === i.area));
    const semExtras = (i: ItemDaReposicao) => Object.fromEntries(Object.entries(i).filter(([k]) => !["emUso", "guardado", "duraDias", "valorSugeridoCentavos"].includes(k)));
    expect(lista.map(semExtras)).toEqual(base);
    expect(de(lista, s)).toBeUndefined();

    // x: 800 g livres (300 em uso + 500 guardado); pede 4,2 kg; custo médio R$ 30,00 por 1,5 kg menos o que saiu
    // (valor do estoque / quantidade): 4200 g a 2 centavos por grama = R$ 84,00.
    expect(de(lista, x)).toMatchObject({ situacao: "repor", quantidade: "800", emUso: "300", guardado: "500", paraRepor: "4200", valorSugeridoCentavos: "8400", fornecedor: { id: fornA } });
    // y: esgotado, pede 2 kg pelo custo de referência (R$ 32,00 o kg) = R$ 64,00.
    expect(de(lista, y)).toMatchObject({ situacao: "esgotado", emUso: "0", guardado: "0", paraRepor: "2000", valorSugeridoCentavos: "6400", duraDias: null });
    // z: sem custo conhecido.
    expect(de(lista, z)).toMatchObject({ situacao: "esgotado", paraRepor: "1000", valorSugeridoCentavos: null, fornecedor: null });
    // w: sem linha saudável, nada a pedir.
    expect(de(lista, w)).toMatchObject({ situacao: "esgotado", paraRepor: null, valorSugeridoCentavos: null });
    // v: perdeu tudo; vale o último custo (R$ 30,00 por 2 kg): 1 kg = R$ 15,00.
    expect(de(lista, v)).toMatchObject({ situacao: "esgotado", paraRepor: "1000", valorSugeridoCentavos: "1500" });
    // bebida: 10 livres; pede 14 a R$ 9,00 = R$ 126,00.
    expect(de(lista, bebida)).toMatchObject({ area: "bebidas_salao", emUso: "4", guardado: "6", paraRepor: "14", valorSugeridoCentavos: "12600" });
  });

  it("ordem da estimativa: com saldo, vale o custo médio, mesmo com o último custo diferente (Reposição e entrada sem preço)", async () => {
    const m = await ingrediente("Mussarela", { fornecedorId: fornB });
    // 1 kg a R$ 20,00 e depois 1 kg a R$ 60,00: custo médio 4 centavos por grama; último custo 6 centavos por grama.
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: m, quantidade: "1000", local: "guardado", valorCentavos: 2000 }] });
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: m, quantidade: "1000", local: "guardado", valorCentavos: 6000 }] });
    const item = (await sql<{ ultimo_c: string; ultimo_q: string; valor: string; quantidade: string }>`
      SELECT e.ultimo_custo_centavos::text AS ultimo_c, e.ultimo_custo_quantidade::text AS ultimo_q, e.valor_centavos::text AS valor, e.quantidade::text AS quantidade
      FROM estoque_item e WHERE e.ingrediente_id = ${m}`.execute(db)).rows[0]!;
    expect(item).toMatchObject({ ultimo_c: "6000", valor: "8000" });
    expect(Number(item.ultimo_q)).toBe(1000);
    expect(Number(item.quantidade)).toBe(2000);
    await linhas(m, { saudavel: "5000" });
    // Reposição: pede 3 kg. Pelo custo médio, R$ 120,00 (pelo último custo seria R$ 180,00).
    expect(de((await reposicao(db, gerente)).itens, m)).toMatchObject({ paraRepor: "3000", valorSugeridoCentavos: "12000" });
    // Entrada de mercadoria sem preço (500 g): estimada pelo custo médio, R$ 20,00 (pelo último seria R$ 30,00).
    const e = await registrarEntrada(db, gerente, { itens: [{ ingredienteId: m, quantidade: "500", local: "guardado" }] });
    const linha = (await sql<{ valor: string; estimado: boolean }>`
      SELECT mi.valor_centavos::text AS valor, mi.custo_estimado AS estimado FROM estoque_movimento_item mi JOIN estoque_item e ON e.id = mi.item_id
      WHERE mi.movimento_id = ${e.movimentoId}::bigint AND e.ingrediente_id = ${m}`.execute(db)).rows[0]!;
    expect(linha).toEqual({ valor: "2000", estimado: true });
  });

  it("dias até acabar = o 'dura até' da sugestão (mesmo consumo, mesmo período)", async () => {
    const lista = meus(await reposicao(db, gerente));
    const sug = await sugerirLinhas(db, gerente, { ingredienteId: x });
    // 700 g em 28 dias; 800 g livres: 800 x 28 / 700 = 32 dias.
    expect(sug.duraDias).toBe(32);
    expect(de(lista, x)!.duraDias).toBe(sug.duraDias);
    // Sem consumo: sem dias.
    expect(de(lista, bebida)!.duraDias).toBeNull();
    expect(prazoDoItem(de(lista, x)!)).toEqual({ situacao: null, texto: "32 dias" });
    expect(prazoDoItem(de(lista, y)!)).toEqual({ situacao: "urgente", texto: "Esgotado" });
    expect(prazoDoItem(de(lista, bebida)!)).toEqual({ situacao: "inativo", texto: "Sem consumo" });
  });

  it("acaba logo: consumo forte deixa o item com 1 dia", async () => {
    const q = await ingrediente("Tomate", { fornecedorId: fornA });
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: q, quantidade: "29000", local: "em_uso" }] });
    await consumir(q, "28000"); // 1 kg por dia nos 28 dias
    await linhas(q, { saudavel: "5000" });
    const item = de((await reposicao(db, gerente)).itens, q)!;
    expect(item.duraDias).toBe(1);
    expect(acabaLogo(item)).toBe(true);
    expect(prazoDoItem(item)).toEqual({ situacao: "atencao", texto: "1 dia" });
    await registrarPerda(db, gerente, { ingredienteId: q, quantidade: "500", area: "cozinha", local: "em_uso", motivo: "estragou" });
    const depois = de((await reposicao(db, gerente)).itens, q)!;
    expect(depois.duraDias).toBe(0);
    expect(prazoDoItem(depois)).toEqual({ situacao: "urgente", texto: "Acaba hoje" });
  });

  it("um pedido por fornecedor; sem fornecedor e sem quantidade ficam de fora", async () => {
    const lista = meus(await reposicao(db, gerente)).filter((i) => daAba(i, "cozinha"));
    const { pedidos, semFornecedor, semQuantidade } = pedidosPorFornecedor(lista);
    expect(pedidos.map((p) => p.fornecedor.id)).toEqual([fornA, fornB]); // Frigorífico antes de Laticínios
    const a = pedidos.find((p) => p.fornecedor.id === fornA)!;
    expect(a.itens.map((i) => i.ingredienteId).sort()).toEqual([x, v].sort());
    expect(a.totalCentavos).toBe("9900"); // 84,00 + 15,00
    expect(pedidos.find((p) => p.fornecedor.id === fornB)).toMatchObject({ totalCentavos: "6400" });
    expect(semFornecedor.map((i) => i.ingredienteId)).toEqual([z]);
    expect(semQuantidade.map((i) => i.ingredienteId)).toEqual([w]);
    // Um item sem custo no pedido: o total do fornecedor fica sem número (não soma pela metade).
    const semCusto = { ...a.itens[0]!, valorSugeridoCentavos: null };
    expect(pedidosPorFornecedor([semCusto, a.itens[1]!]).pedidos[0]!.totalCentavos).toBeNull();
  });

  it("resumo do topo: em falta, acabam logo e valor (centavos inteiros)", async () => {
    const lista = meus(await reposicao(db, gerente)).filter((i) => daAba(i, "cozinha") && [x, y, z, w, v].includes(i.ingredienteId!));
    expect(resumoDaReposicao(lista, true)).toEqual({ emFalta: 4, acabamLogo: 0, valorCentavos: "16300", semCusto: 1 });
    expect(resumoDaReposicao(lista, false)).toEqual({ emFalta: 4, acabamLogo: 0, valorCentavos: null, semCusto: 0 });
  });

  it("quem não vê custo não recebe o campo do valor (nem nulo)", async () => {
    const lista = meus(await reposicao(db, gerente));
    const r = respostaDaReposicao(lista, false, 28);
    expect(r.podeVerCusto).toBe(false);
    expect(r.itens.every((i) => !("valorSugeridoCentavos" in i))).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/valorSugerido/);
    expect(respostaDaReposicao(lista, true, 28).itens.every((i) => "valorSugeridoCentavos" in i)).toBe(true);
    // O gerente (não sócio) compra e vê custo (custos.ver): recebe o valor.
    expect(de(meus(await reposicao(db, gerenteNaoSocio)), x)).toMatchObject({ valorSugeridoCentavos: "8400" });
  });

  it("permissão: só quem compra (compras.gerenciar); a recusa fica na auditoria", async () => {
    const recusas = async (u: Ator) =>
      Number((await sql<{ n: string }>`SELECT count(*) AS n FROM auditoria WHERE usuario_id = ${u.usuarioId} AND acao = 'compras.gerenciar' AND resultado = 'recusado'`.execute(db)).rows[0]!.n);
    for (const quem of [cozinheira, supervisor, atendente]) {
      const antes = await recusas(quem);
      expect((await erroDe(reposicao(db, quem))).codigo).toBe("sem_permissao");
      expect(await recusas(quem)).toBe(antes + 1);
    }
    expect((await erroDe(reposicao(db, null))).codigo).toBe("nao_autenticado");
    expect((await erroDe(reposicao(db, gerente, { area: "inventada" }))).codigo).toBe("dados_invalidos");
    // Filtro por área: só a do salão.
    const salao = meus(await reposicao(db, gerente, { area: "bebidas_salao" }));
    expect(salao.map((i) => i.ingredienteId)).toEqual([bebida]);
  });

  it("só lê: nada é gravado (movimentos, estado, auditoria e avisos iguais)", async () => {
    const contar = async () =>
      (
        await sql<{ m: string; e: string; a: string; v: string }>`SELECT (SELECT count(*) FROM estoque_movimento) AS m, (SELECT count(*) FROM estoque_reposicao_evento) AS e,
          (SELECT count(*) FROM auditoria) AS a, (SELECT count(*) FROM aviso) AS v`.execute(db)
      ).rows[0];
    const antes = await contar();
    await reposicao(db, gerente);
    await reposicao(db, gerente, { area: "cozinha" });
    expect(await contar()).toEqual(antes);
  });
});
