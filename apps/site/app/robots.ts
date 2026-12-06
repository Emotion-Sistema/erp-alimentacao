import type { MetadataRoute } from "next";
import { ENDERECO_DO_SITE } from "./_partes/endereco-do-site";

/** Robôs de busca podem ler o site todo; o mapa do site fica no endereço oficial. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/" },
    sitemap: `${ENDERECO_DO_SITE}/sitemap.xml`,
  };
}
