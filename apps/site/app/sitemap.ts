import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { ENDERECO_DO_SITE, OUTRAS_PAGINAS, PAGINAS } from "./_partes/endereco-do-site";
import { linkDaCategoria, linkDoProduto } from "./_partes/cardapio";
import { siteDaVisita } from "./_partes/site";
import { lerVitrineDoSite } from "./_partes/vitrine-do-site";

/**
 * Mapa do site para o Google: as páginas fixas e, do cardápio (E25.2), cada categoria e cada produto,
 * no endereço oficial (sem www). Feito a cada pedido: produto novo entra sozinho. Banco fora: a última
 * leitura boa; sem nenhuma, só as páginas fixas.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const fixas: MetadataRoute.Sitemap = [...PAGINAS, ...OUTRAS_PAGINAS].map((p) => ({
    url: p.caminho === "/" ? ENDERECO_DO_SITE : `${ENDERECO_DO_SITE}${p.caminho}`,
    changeFrequency: p.caminho === "/cardapio" ? "daily" : "monthly",
    priority: p.caminho === "/" ? 1 : 0.7,
  }));
  // Páginas livres do painel (E25.4) que estão no ar.
  const site = await siteDaVisita();
  const livres: MetadataRoute.Sitemap = site.livres.map((p) => ({ url: `${ENDERECO_DO_SITE}${p.endereco}`, changeFrequency: "weekly", priority: 0.5 }));
  // Sem os produtos escondidos só no site (painel, Cardápio no site) e sem categoria que ficou vazia por isso.
  const v = await lerVitrineDoSite(site);
  if (!v) return [...fixas, ...livres];
  return [
    ...fixas,
    ...livres,
    ...v.categorias.filter((c) => v.produtos.some((p) => p.categoria === c.slug)).map((c) => ({ url: `${ENDERECO_DO_SITE}${linkDaCategoria(c.slug)}`, changeFrequency: "daily" as const, priority: 0.6 })),
    ...v.produtos.map((p) => ({ url: `${ENDERECO_DO_SITE}${linkDoProduto(p)}`, changeFrequency: "weekly" as const, priority: 0.5 })),
  ];
}
