/**
 * A vitrine com o painel aplicado (E25.5, decisão 0054): o cardápio que o site mostra é o do sistema (vitrine do banco)
 * com o que a equipe escolheu no painel (Cardápio no site): produtos escondidos só no site saem de tudo (cardápio, busca,
 * Início, mapa do site, foto), os destaques ganham o selo e vêm primeiro na categoria, e os textos de cada turno e de
 * cada categoria vêm do painel. Também separa o "Hoje no almoço" (S2) e o cardápio da semana (P11).
 * Sem leitura do painel (banco nunca respondeu), os textos são os da versão 1 (reserva, como os Dados da casa).
 */
import type { ConteudoDe, FotoUsada } from "@erp/dominio/site-cms";
import { horaLocal } from "./agora";
import type { FotoNaPagina, Site } from "./site";
import { lerVitrine, type ProdutoDaVitrine, type Vitrine } from "./vitrine";

export type TextosDoCardapio = ConteudoDe<"cardapio">;
export type ProdutoDoSite = ProdutoDaVitrine & { destaque: boolean };
export type VitrineDoSite = Omit<Vitrine, "produtos"> & {
  produtos: ProdutoDoSite[];
  textos: TextosDoCardapio;
  /** Endereço e tamanho de uma foto do painel. */
  foto: (f: FotoUsada) => FotoNaPagina;
  /** Hoje, no fuso da casa ("2026-12-24"). */
  hoje: string;
  /** Os pratos de hoje (S2), sem os escondidos. */
  hojeNoAlmoco: ProdutoDoSite[];
  /** De hoje em diante, os dias com pratos escolhidos (P11). */
  semanaDoAlmoco: { data: string; produtos: ProdutoDoSite[] }[];
};

export function vitrineDoSite(v: Vitrine | null, site: Site, agora = new Date()): VitrineDoSite | null {
  if (!v) return null;
  const textos = site.cardapio();
  // Na prévia do Cardápio no site valem os do rascunho; senão, os publicados (lidos com a vitrine, pelo id do produto).
  const painel = site.previa?.painel ?? v.painel;
  const escondidos = new Set(painel.escondidos);
  const destaques = new Set(painel.destaques);
  // Os destaques primeiro dentro de cada categoria (a ordem das categorias não muda); o resto na ordem do cadastro.
  const visiveis = v.produtos.filter((p) => !escondidos.has(p.slug)).map((p) => ({ ...p, destaque: destaques.has(p.slug) }));
  const primeiraDaCategoria = new Map<string, number>();
  visiveis.forEach((p, i) => primeiraDaCategoria.has(p.categoria) || primeiraDaCategoria.set(p.categoria, i));
  const produtos = visiveis
    .map((p, i) => ({ p, i, c: primeiraDaCategoria.get(p.categoria)! }))
    .sort((a, b) => a.c - b.c || Number(b.p.destaque) - Number(a.p.destaque) || a.i - b.i)
    .map((x) => x.p);
  const porSlug = new Map(produtos.map((p) => [p.slug, p]));
  const hoje = horaLocal(agora, v.fuso).data;
  const pratos = (lista: string[]) => lista.map((s) => porSlug.get(s)).filter((p): p is ProdutoDoSite => !!p);
  const semanaDoAlmoco = v.almoco.filter((d) => d.data >= hoje).map((d) => ({ data: d.data, produtos: pratos(d.produtos) })).filter((d) => d.produtos.length > 0);
  return {
    ...v,
    painel,
    produtos,
    textos,
    foto: (f) => site.foto(f),
    hoje,
    hojeNoAlmoco: semanaDoAlmoco.find((d) => d.data === hoje)?.produtos ?? [],
    semanaDoAlmoco,
  };
}

/** A vitrine desta visita com o painel aplicado (nula: banco nunca respondeu). */
export async function lerVitrineDoSite(site: Site): Promise<VitrineDoSite | null> {
  return vitrineDoSite(await lerVitrine(), site);
}

/** Os destaques da casa que estão à venda (na ordem escolhida no painel). */
export function destaquesDaCasa(v: VitrineDoSite): ProdutoDoSite[] {
  const porSlug = new Map(v.produtos.map((p) => [p.slug, p]));
  return v.painel.destaques.map((s) => porSlug.get(s)).filter((p): p is ProdutoDoSite => !!p);
}
