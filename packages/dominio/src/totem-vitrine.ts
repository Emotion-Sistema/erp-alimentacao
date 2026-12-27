/**
 * A vitrine do totem com dados reais (decisão 0066, adendo do PR A3, H210 a H219): as fotos do cardápio e do descanso, a
 * cozinha cheia (com o selo "Demora mais agora" nos pratos de preparo longo) e os atalhos do almoço. Vai junto do cardápio do
 * totem (`cardapioDoTotem`, campo `vitrine`): uma leitura só, pelo papel `erp_totem`.
 *
 * Nada aqui é regra nova de dinheiro ou de estoque: o que está à venda continua vindo do cardápio da loja (RC-09); a foto é a
 * mesma que a loja online e o site mostram (a visão `loja_foto`, migração 0096); a cozinha cheia é a MESMA regra da loja
 * online (`cozinhaCheiaAgora`, loja-online.ts). Só ids, versões e sim ou não: nada de quem cadastrou, do tempo de preparo em
 * número ou da contagem de pedidos.
 */
import { sql, type Banco } from "@erp/banco";
import { vendavel } from "./cardapio-comum";
import { fotosDoCardapioOnline, type VersaoDaFotoNaLoja } from "./fotos";
import { configDaLojaOnline, cozinhaCheiaAgora } from "./loja-online";
import type { ItemDoCardapioDoTotem } from "./totem-pedido-comum";

/** H212: preparo longo é o produto com tempo de preparo, no cadastro, de 15 minutos ou mais. */
export const PREPARO_LONGO_MIN = 15;
/** H213: os atalhos do almoço são no máximo 2 (o protótipo mostra dois cartões grandes). */
export const ATALHOS_NO_MAXIMO = 2;
/** H214: o descanso troca entre no máximo 8 fotos. */
export const FOTOS_DO_DESCANSO_NO_MAXIMO = 8;

/** Um atalho grande no topo do cardápio (H30, H213): o produto, com o nome da categoria embaixo. */
export type AtalhoNoTotem = { titulo: string; subtitulo: string; produtoId: number };

export type VitrineDoTotem = {
  /** H210: a mesma `cheia` da loja online (a faixa de agora já tem o limite de pedidos). */
  cozinhaCheia: boolean;
  /** H212: com a cozinha cheia, os produtos de preparo longo ("Demora mais agora"). Vazio com a cozinha livre. */
  demoraMais: number[];
  /** A versão da foto de cada produto do cardápio que tem foto (o endereço é /api/totem/foto/<id>?v=<versão>). */
  fotos: { produtoId: number; versao: string }[];
  /** H213: vazio se não houver categoria de almoço ou prato do dia com produto à venda agora. */
  atalhos: AtalhoNoTotem[];
  /** H214: os produtos à venda agora com foto, na ordem do cardápio, para o descanso. */
  descanso: number[];
};

const semAcento = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");

/** H213: a categoria é a do almoço se o nome tem "prato do dia" (ou "pratos do dia") ou "almoço", sem ligar para acento e caixa. */
export function ehCategoriaDoAlmoco(nome: string): boolean {
  const n = semAcento(nome);
  return /(^|[^a-z0-9])pratos? do dia([^a-z0-9]|$)/.test(n) || /(^|[^a-z0-9])almocos?([^a-z0-9]|$)/.test(n);
}

/** A ordem do cardápio: a da categoria e, dentro dela, a que veio (a do cadastro). */
function naOrdemDoCardapio<T extends Pick<ItemDoCardapioDoTotem, "categoria">>(itens: readonly T[]): T[] {
  return itens.map((x, n) => ({ x, n })).sort((a, b) => a.x.categoria.ordem - b.x.categoria.ordem || a.n - b.n).map(({ x }) => x);
}

/**
 * H213: os atalhos do almoço. Só aparecem se houver uma categoria do almoço (ou do prato do dia) com produto À VENDA agora (o
 * horário da categoria decide o turno, RC-09); senão, nenhum. No máximo 2, na ordem do cardápio.
 */
export function atalhosDoAlmoco(itens: readonly Pick<ItemDoCardapioDoTotem, "id" | "nome" | "categoria" | "situacao">[]): AtalhoNoTotem[] {
  return naOrdemDoCardapio(itens.filter((i) => vendavel(i.situacao) && ehCategoriaDoAlmoco(i.categoria.nome)))
    .slice(0, ATALHOS_NO_MAXIMO)
    .map((i) => ({ titulo: i.nome, subtitulo: i.categoria.nome, produtoId: i.id }));
}

/** H214: as fotos do descanso: os produtos à venda agora que têm foto, na ordem do cardápio, no máximo 8. Sem foto, nenhuma. */
export function fotosDoDescanso(itens: readonly Pick<ItemDoCardapioDoTotem, "id" | "categoria" | "situacao">[], comFoto: ReadonlySet<number>): number[] {
  return naOrdemDoCardapio(itens.filter((i) => vendavel(i.situacao) && comFoto.has(i.id)))
    .slice(0, FOTOS_DO_DESCANSO_NO_MAXIMO)
    .map((i) => i.id);
}

/** H212: dos produtos dados, os de preparo longo (só os ids; o tempo em número não sai do servidor). */
async function dePreparoLongo(db: Banco, ids: number[]): Promise<number[]> {
  if (!ids.length) return [];
  return (await sql<{ id: number }>`SELECT id FROM produto WHERE id = ANY(${ids}::int[]) AND tempo_preparo_min >= ${PREPARO_LONGO_MIN}`.execute(db)).rows.map((x) => x.id);
}

/** A vitrine do cardápio do totem (os itens já são só os que vendem no totem). */
export async function vitrineDoTotem(db: Banco, unidadeId: number, itens: readonly ItemDoCardapioDoTotem[]): Promise<VitrineDoTotem> {
  const ids = itens.map((i) => i.id);
  const [{ config }, fotos] = await Promise.all([configDaLojaOnline(db, unidadeId), fotosDoCardapioOnline(db, ids)]);
  const cozinhaCheia = await cozinhaCheiaAgora(db, unidadeId, config);
  const demoraMais = cozinhaCheia ? await dePreparoLongo(db, ids) : [];
  return {
    cozinhaCheia,
    demoraMais,
    fotos: [...fotos].map(([produtoId, f]) => ({ produtoId, versao: f.versao })),
    atalhos: atalhosDoAlmoco(itens),
    descanso: fotosDoDescanso(itens, new Set(fotos.keys())),
  };
}

// ---------------------------------------------------------------- a rota da foto (apps/totem/servidor/rotas-vitrine.ts)

/**
 * As fotos que o totem pode mostrar: as da visão `loja_foto` (a foto ativa de um produto que o site mostra; a mesma regra da
 * loja online) só dos produtos ativos marcados "vende no totem" (H7). Foto de outro produto, inativa ou de produto que não vende
 * no totem fica fora (a rota responde 404).
 */
export async function fotosDoTotem(db: Banco): Promise<Map<number, VersaoDaFotoNaLoja>> {
  const [fotos, noTotem] = await Promise.all([
    fotosDoCardapioOnline(db),
    sql<{ id: number }>`SELECT id FROM produto WHERE ativo AND vende_no_totem`.execute(db),
  ]);
  const vende = new Set(noTotem.rows.map((x) => x.id));
  for (const id of [...fotos.keys()]) if (!vende.has(id)) fotos.delete(id);
  return fotos;
}
