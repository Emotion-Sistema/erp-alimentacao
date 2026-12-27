/**
 * O "Combina com" do totem com dados reais (A4; decisão 0066, H31, o adendo de 26/12/2026 sobre sobremesa e H280 a H285).
 *
 * Não existe cadastro de sugestões. A regra automática (hipótese reversível):
 *   1. os itens mais pedidos JUNTO com o produto nos últimos 30 dias, na unidade do totem (a função estreita do banco
 *      `totem_combina_com`, migração 0169: só pares de ids, sem contagem; o totem não lê pedidos para isso);
 *   2. só o que está à venda AGORA no totem (RC-09: a mesma disponibilidade e o mesmo horário do cardápio do totem, e "vende no
 *      totem"), nunca o próprio produto;
 *   3. NUNCA sobremesa (`sugestoesSemSobremesa`, a regra única; sai antes de escolher as 3);
 *   4. até 3 sugestões, sempre com uma opção leve (H281: bebida, reconhecida pelo nome da categoria);
 *   5. sem histórico bastante, completa com outras categorias à venda agora (o horário de venda já é o do turno), uma de cada.
 * A resposta leva só ids (a tela acha o nome no cardápio que já tem): nada de dado pessoal nem de contagem.
 */
import { sql, type Banco } from "@erp/banco";
import { cardapioDaUnidade } from "./cardapio";
import { vendavel } from "./cardapio-comum";
import { sugestoesSemSobremesa } from "./sugestoes-comum";
import { vendemNoTotem } from "./totem-pedido";

/** H31: no máximo 3 sugestões no "Combina com". */
export const SUGESTOES_NO_COMBINA = 3;

/**
 * H281: a "opção leve" é uma bebida, reconhecida pelo NOME DA CATEGORIA (como a sobremesa; o cadastro não tem marca de "leve").
 * "Bebidas", "Sucos", "Refrigerantes", "Águas", "Chás"...
 */
export const PALAVRAS_DE_LEVE = /bebida|suco|refri|água|agua|chá|\bcha\b/;
export const ehCategoriaLeve = (nomeDaCategoria: string): boolean => PALAVRAS_DE_LEVE.test(nomeDaCategoria.toLocaleLowerCase("pt-BR"));

/** O que a escolha precisa de cada produto à venda agora no totem (sem nada interno). */
export type ParaSugerir = { id: number; precoCentavos: number; categoria: { id: number; nome: string; ordem: number } };

/**
 * A escolha, sem banco. `juntos`: os mais pedidos junto com o produto, na ordem (do banco). `aVenda`: o que está à venda agora no
 * totem, na ordem do cardápio (categoria e produto). Devolve até 3 ids: os juntos primeiro, depois as outras categorias; a opção
 * leve por último (como a fonte de exemplo).
 */
export function escolherCombina(produtoId: number, juntos: readonly number[], aVenda: readonly ParaSugerir[]): number[] {
  const doProduto = aVenda.find((p) => p.id === produtoId);
  // Nunca o próprio produto e nunca sobremesa (antes de contar as 3).
  const podem = sugestoesSemSobremesa(
    aVenda.filter((p) => p.id !== produtoId),
    (p) => p.categoria.nome,
  );
  const porId = new Map(podem.map((p) => [p.id, p]));
  const ordemDosJuntos = juntos.flatMap((id) => porId.get(id) ?? []);
  const leves = podem.filter((p) => ehCategoriaLeve(p.categoria.nome));
  // A opção leve: a bebida mais pedida junto; sem ela, a bebida mais barata à venda (H281). Sem bebida à venda, nenhuma.
  const leve = ordemDosJuntos.find((p) => ehCategoriaLeve(p.categoria.nome)) ?? [...leves].sort((a, b) => a.precoCentavos - b.precoCentavos || a.id - b.id)[0];
  const vagas = SUGESTOES_NO_COMBINA - (leve ? 1 : 0);
  const escolhidos: ParaSugerir[] = [];
  const cabe = (p: ParaSugerir) => p !== leve && !escolhidos.includes(p);
  for (const p of ordemDosJuntos) if (escolhidos.length < vagas && cabe(p) && !ehCategoriaLeve(p.categoria.nome)) escolhidos.push(p);
  // H283: sem histórico bastante, outras categorias à venda agora (não a do produto, nem bebida, que já é a leve), uma de cada,
  // na ordem do cardápio.
  const categoriasUsadas = new Set([doProduto?.categoria.id, ...escolhidos.map((p) => p.categoria.id)]);
  for (const p of podem) {
    if (escolhidos.length >= vagas) break;
    if (!cabe(p) || ehCategoriaLeve(p.categoria.nome) || categoriasUsadas.has(p.categoria.id)) continue;
    escolhidos.push(p);
    categoriasUsadas.add(p.categoria.id);
  }
  return [...escolhidos, ...(leve ? [leve] : [])].map((p) => p.id);
}

/**
 * Os mais pedidos junto com cada produto, na unidade do aparelho (pelo resumo do token): produto -> sugestões na ordem. Pela
 * função estreita do banco (0169); totem revogado ou token desconhecido: lista vazia.
 */
export async function maisPedidosJuntos(db: Banco, tokenResumo: string): Promise<Map<number, number[]>> {
  const r = await sql<{ produto_id: number; sugestao_id: number }>`
    SELECT produto_id, sugestao_id FROM totem_combina_com(${tokenResumo}) ORDER BY produto_id, posicao`.execute(db);
  const mapa = new Map<number, number[]>();
  for (const x of r.rows) {
    const lista = mapa.get(x.produto_id);
    if (lista) lista.push(x.sugestao_id);
    else mapa.set(x.produto_id, [x.sugestao_id]);
  }
  return mapa;
}

/**
 * O que está à venda agora no totem (RC-09): o cardápio da loja na unidade (preço, horário e disponibilidade do canal loja, o
 * mesmo do cardápio do totem), só os marcados "vende no totem" e só o que pode lançar agora.
 */
export async function aVendaNoTotem(db: Banco, unidadeId: number): Promise<ParaSugerir[]> {
  const todos = await cardapioDaUnidade(db, unidadeId, "loja");
  const marcados = await vendemNoTotem(db, todos.map((i) => i.id));
  return todos.filter((i) => marcados.has(i.id) && vendavel(i.situacao)).map((i) => ({ id: i.id, precoCentavos: i.precoCentavos, categoria: i.categoria }));
}

/**
 * O "Combina com" de um produto no totem. `juntos` e `aVenda` podem vir guardados (o servidor do totem guarda os juntos por 10
 * minutos e o que está à venda por alguns segundos); sem eles, lê agora. Produto fora do totem ou que não está à venda: nada.
 */
export async function combinaComNoTotem(
  db: Banco,
  totem: { unidadeId: number; tokenResumo: string },
  produtoId: number,
  guardados: { juntos?: Map<number, number[]>; aVenda?: ParaSugerir[] } = {},
): Promise<number[]> {
  const aVenda = guardados.aVenda ?? (await aVendaNoTotem(db, totem.unidadeId));
  if (!aVenda.some((p) => p.id === produtoId)) return [];
  const juntos = guardados.juntos ?? (await maisPedidosJuntos(db, totem.tokenResumo));
  return escolherCombina(produtoId, juntos.get(produtoId) ?? [], aVenda);
}
