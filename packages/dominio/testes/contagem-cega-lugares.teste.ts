/**
 * Contagem cega nos lugares que não tinham teste próprio (faxina, item 50): a central de alertas, as linhas e a sugestão da
 * reposição, o aviso de validade e o giro do estoque nos Painéis (B1 da revisão do PR 761). Com a contagem aberta naquela área, esconde de quem conta (a gestão continua vendo; o
 * aviso de validade espera para todos); contagem de outra área não esconde; terminada, volta.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirContagem,
  avisarValidades,
  cancelarContagem,
  centralDeAlertas,
  consumirNaTransacao,
  criarAviso,
  definirLinhas,
  linhasDoItem,
  origemDoNumero,
  paineisDeEstoque,
  produzirPreparo,
  registrarEntrada,
  registrarPerda,
  salvarFicha,
  salvarIngrediente,
  sugerirLinhas,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let cozinheira: Ator;
let hoje: string;
let meioDia: Date;
const sufixo = randomUUID().slice(0, 6);
let n = 0;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  cozinheira = await atorDoCargo(db, "cozinheira");
  const r = await sql<{ hoje: string; meio_dia: Date }>`
    SELECT to_char(hoje_na_loja(), 'YYYY-MM-DD') AS hoje, (hoje_na_loja() + time '12:00') AT TIME ZONE u.fuso_horario AS meio_dia FROM unidade u ORDER BY u.id LIMIT 1`.execute(db);
  hoje = r.rows[0]!.hoje;
  meioDia = r.rows[0]!.meio_dia;
});
afterAll(() => db.destroy());

const mais = (dias: number) => new Date(Date.parse(`${hoje}T00:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);
/** Um ingrediente da cozinha com 500 g na cozinha e 300 g na cafeteria. */
async function item(validade?: string) {
  const nome = `Cega ${sufixo} ${++n}`;
  const ingredienteId = (await salvarIngrediente(db, gerente, { nome, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, {
    itens: [
      { ingredienteId, quantidade: "500", local: "em_uso", ...(validade ? { validade } : {}) },
      { ingredienteId, quantidade: "300", local: "em_uso", area: "cafeteria" },
    ],
  });
  const itemId = (await db.selectFrom("estoque_item").select("id").where("ingrediente_id", "=", ingredienteId).executeTakeFirstOrThrow()).id;
  return { nome, ingredienteId, itemId };
}
/** Roda `ver` sem contagem, com a contagem aberta na outra área, com a contagem aberta na cozinha e depois de cancelada. */
async function nosQuatroMomentos<T>(ingredienteId: number, ver: () => Promise<T>): Promise<{ antes: T; outraArea: T; aberta: T; depois: T }> {
  const com = async (area: "cozinha" | "cafeteria") => {
    const c = await abrirContagem(db, gerente, { tipo: "item", area, itens: [{ ingredienteId, local: "em_uso" }] });
    const visto = await ver();
    await cancelarContagem(db, gerente, { contagemId: c.id, observacao: "teste" });
    return visto;
  };
  return { antes: await ver(), outraArea: await com("cafeteria"), aberta: await com("cozinha"), depois: await ver() };
}

it("central de alertas: o aviso do item em contagem some para quem conta e volta", async () => {
  const { nome, ingredienteId, itemId } = await item();
  const unidadeId = gerente.unidadeId!;
  const para = ["cozinheira", "gerente_geral"] as const;
  await criarAviso(db, { unidadeId, paraCargos: para, tipo: "estoque.perto_do_vencimento", texto: `Vence logo: ${nome}`, dados: { itemId, area: "cozinha" } });
  const ve = async (quem: Ator) => JSON.stringify(await centralDeAlertas(db, quem)).includes(nome);
  expect(await nosQuatroMomentos(ingredienteId, async () => [await ve(cozinheira), await ve(gerente)])).toEqual({
    antes: [true, true],
    outraArea: [true, true],
    aberta: [false, true],
    depois: [true, true],
  });
});

it("reposição: a situação e o total do item em contagem somem para quem conta e voltam", async () => {
  const { ingredienteId } = await item();
  await definirLinhas(db, gerente, { ingredienteId, area: "cozinha", saudavel: "800", emergencia: "600" });
  const linhas = async (quem: Ator) => (await linhasDoItem(db, quem, { ingredienteId })).areas.find((x) => x.area === "cozinha")!.situacao;
  const vistas = await nosQuatroMomentos(ingredienteId, async () => [await linhas(cozinheira), await linhas(gerente)]);
  const situacao = vistas.antes[1];
  expect(situacao).toEqual(expect.any(String));
  expect(vistas).toEqual({ antes: [situacao, situacao], outraArea: [situacao, situacao], aberta: [null, situacao], depois: [situacao, situacao] });
  const total = async (quem: Ator) => (await sugerirLinhas(db, quem, { ingredienteId, area: "cozinha", prazoDias: 2 })).total;
  expect(await nosQuatroMomentos(ingredienteId, () => total(gerente))).toEqual({ antes: "500", outraArea: "500", aberta: "500", depois: "500" });
});

it("aviso de validade: espera a contagem da área fechar, para todos; contagem de outra área não segura", async () => {
  const [segurado, livre] = [await item(mais(30)), await item(mais(30))];
  const avisos = async (itemId: number) =>
    (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'estoque.perto_do_vencimento' AND (dados->>'itemId')::int = ${itemId}`.execute(db)).rows[0]!.n;
  const naCozinha = await abrirContagem(db, gerente, { tipo: "item", area: "cozinha", itens: [{ ingredienteId: segurado.ingredienteId, local: "em_uso" }] });
  const naCafeteria = await abrirContagem(db, gerente, { tipo: "item", area: "cafeteria", itens: [{ ingredienteId: livre.ingredienteId, local: "em_uso" }] });
  const avisar = () => avisarValidades(db, { dia: mais(29), agora: meioDia });
  await avisar();
  expect([await avisos(segurado.itemId), await avisos(livre.itemId)]).toEqual([0, 1]);
  await cancelarContagem(db, gerente, { contagemId: naCozinha.id, observacao: "teste" });
  await cancelarContagem(db, gerente, { contagemId: naCafeteria.id, observacao: "teste" });
  await avisar();
  expect([await avisos(segurado.itemId), await avisos(livre.itemId)]).toEqual([1, 1]);
});

it("Painéis, aba Estoque: o item em contagem na área não mostra o livre, o médio, o giro nem os dias para quem conta; fica no fim e fora de \"acabam logo\"", async () => {
  // Um item da cafeteria (área do supervisor, que conta às cegas: sem estoque.desfazer) que acaba logo: 300 g, 290 consumidos.
  const { ingredienteId, itemId } = await item();
  await db.transaction().execute((trx) => consumirNaTransacao(trx, { autorId: gerente.usuarioId, chave: `cega-${randomUUID()}`, itens: [{ ingredienteId, quantidade: "290", area: "cafeteria" }] }));
  // Outro item da cafeteria que dura muito (300 g, 10 consumidos): sem a contagem, o nosso vem antes dele; com ela, depois.
  const outro = await item();
  await db.transaction().execute((trx) => consumirNaTransacao(trx, { autorId: gerente.usuarioId, chave: `cega-${randomUUID()}`, itens: [{ ingredienteId: outro.ingredienteId, quantidade: "10", area: "cafeteria" }] }));
  const supervisor = await atorDoCargo(db, "supervisor");
  /**
   * A lista inteira (todas as páginas). O estoque é um só para todas as lojas: outros arquivos da suíte deixam itens da
   * cafeteria com consumo hoje, alguns em contagem aberta (o estoque-contagem deixa uma contagem rápida com "Leite em pó").
   * Por isso nada aqui depende de quantos itens há nem de ser o último (falha de ordem vista na suíte inteira, 31/12/2026).
   */
  const listaInteira = async (quem: Ator, pedido: Record<string, unknown>) => {
    const primeira = await origemDoNumero(db, quem, pedido);
    const linhas = [...primeira.linhas];
    for (let k = 2; k <= primeira.paginas; k++) linhas.push(...(await origemDoNumero(db, quem, { ...pedido, pagina: k })).linhas);
    return linhas.flatMap((l) => (l.tipo === "item_do_estoque" ? [l] : []));
  };
  const ver = async (quem: Ator) => {
    const e = await paineisDeEstoque(db, quem, { area: "cafeteria" });
    const linhas = await listaInteira(quem, { alvo: "estoqueItens", area: "cafeteria", instante: e.agora });
    const k = linhas.findIndex((l) => l.itemId === itemId);
    const doItem = linhas[k];
    const acabando = { linhas: await listaInteira(quem, { alvo: "estoqueItens", area: "cafeteria", acabando: true, instante: e.agora }) };
    // Os movimentos do item (a gaveta do consumo) também somem para quem conta (L1 da 2ª revisão do PR 761).
    const movimentos = await origemDoNumero(db, quem, { alvo: "estoqueConsumo", itemId, area: "cafeteria", instante: e.agora });
    return {
      valores: doItem && doItem.tipo === "item_do_estoque" ? [doItem.emContagem, doItem.medioQ4 !== null, doItem.hojeQ4 !== null, doItem.giro !== null, doItem.dias !== null] : null,
      // "No fim": no bloco dos itens em contagem, depois de todos os que não estão (com outros itens em contagem de outros
      // arquivos, o nosso não precisa ser o último; a ordem entre eles segue o consumo).
      noFim: k >= 0 && linhas.slice(k).every((l) => l.emContagem) && linhas.slice(0, k).some((l) => l.itemId === outro.itemId),
      acabando: acabando.linhas.some((l) => l.tipo === "item_do_estoque" && l.itemId === itemId),
      noPainel: e.giro.find((g) => g.itemId === itemId)?.emContagem ?? null,
      movimentos: movimentos.emContagem ? "escondidos" : movimentos.linhas.length,
    };
  };
  const vistas = { antes: [await ver(supervisor), await ver(gerente)] } as Record<string, unknown[]>;
  const com = async (area: "cozinha" | "cafeteria") => {
    const c = await abrirContagem(db, gerente, { tipo: "item", area, itens: [{ ingredienteId, local: "em_uso" }] });
    const v = [await ver(supervisor), await ver(gerente)];
    await cancelarContagem(db, gerente, { contagemId: c.id, observacao: "teste" });
    return v;
  };
  vistas.outraArea = await com("cozinha");
  vistas.aberta = await com("cafeteria");
  vistas.depois = [await ver(supervisor), await ver(gerente)];
  const ve = { valores: [false, true, true, true, true], noFim: false, acabando: true, movimentos: 1 };
  const cego = { valores: [true, false, false, false, false], noFim: true, acabando: false, movimentos: "escondidos" };
  expect(vistas.antes).toEqual([expect.objectContaining(ve), expect.objectContaining(ve)]);
  expect(vistas.outraArea).toEqual([expect.objectContaining(ve), expect.objectContaining(ve)]);
  expect(vistas.aberta).toEqual([expect.objectContaining(cego), expect.objectContaining(ve)]);
  expect(vistas.depois).toEqual([expect.objectContaining(ve), expect.objectContaining(ve)]);
});

it("Painéis, aba Estoque: a sobra do preparo em contagem na área some do bloco e da gaveta para quem conta, e volta (L2 e L3 da revisão do PR 766)", async () => {
  // Um preparo da cafeteria (área do supervisor, que conta às cegas): 1000 g produzidos, 100 g de sobra descartada.
  const { ingredienteId } = await item();
  const preparoId = (await salvarFicha(db, gerente, { tipo: "preparo", nome: `Calda cega ${sufixo}`, unidadeRendimento: "g", receita: { rende: "1000", itens: [{ ingredienteId, quantidade: "100" }] } })).resumo.id;
  await sql`INSERT INTO estoque_item (preparo_id, area_preparo) VALUES (${preparoId}, 'cafeteria') ON CONFLICT (preparo_id) DO UPDATE SET area_preparo = 'cafeteria'`.execute(db);
  await produzirPreparo(db, gerente, { preparoId, previsto: "1000", rendimento: "1000" });
  await registrarPerda(db, gerente, { preparoId, quantidade: "100", area: "cafeteria", local: "em_uso", motivo: "sobra_descartada" });
  const itemId = (await db.selectFrom("estoque_item").select("id").where("preparo_id", "=", preparoId).executeTakeFirstOrThrow()).id;
  const supervisor = await atorDoCargo(db, "supervisor");
  const ver = async (quem: Ator) => {
    const e = await paineisDeEstoque(db, quem, { area: "cafeteria" });
    const bloco = e.sobra.find((x) => x.itemId === itemId && x.area === "cafeteria");
    const gaveta = await origemDoNumero(db, quem, { alvo: "estoqueSobra", itemId, area: "cafeteria", instante: e.agora });
    return {
      bloco: bloco ? (bloco.emContagem ? "em contagem" : [bloco.produzidoQ4, bloco.sobraQ4, bloco.porcento]) : null,
      gaveta: gaveta.emContagem ? "em contagem" : [gaveta.linhas.length, gaveta.soma.q4],
    };
  };
  const com = async (area: "cozinha" | "cafeteria") => {
    const c = await abrirContagem(db, gerente, { tipo: "item", area, itens: [{ preparoId, local: "em_uso" }] });
    const v = [await ver(supervisor), await ver(gerente)];
    await cancelarContagem(db, gerente, { contagemId: c.id, observacao: "teste" });
    return v;
  };
  const ve = { bloco: [10_000_000, 1_000_000, "10,0"], gaveta: [2, 10_000_000] };
  const cego = { bloco: "em contagem", gaveta: "em contagem" };
  expect([await ver(supervisor), await ver(gerente)]).toEqual([ve, ve]);
  expect(await com("cozinha")).toEqual([ve, ve]);
  expect(await com("cafeteria")).toEqual([cego, ve]);
  expect([await ver(supervisor), await ver(gerente)]).toEqual([ve, ve]);
});
