import type { MetadataRoute } from "next";
import { ENDERECO_DO_SITE, OUTRAS_PAGINAS, PAGINAS } from "./_partes/endereco-do-site";

/** Mapa do site para o Google: todas as páginas públicas, no endereço oficial (sem www). */
export default function sitemap(): MetadataRoute.Sitemap {
  return [...PAGINAS, ...OUTRAS_PAGINAS].map((p) => ({
    url: p.caminho === "/" ? ENDERECO_DO_SITE : `${ENDERECO_DO_SITE}${p.caminho}`,
    changeFrequency: p.caminho === "/cardapio" ? "daily" : "monthly",
    priority: p.caminho === "/" ? 1 : 0.7,
  }));
}
