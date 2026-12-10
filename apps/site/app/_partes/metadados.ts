import type { Metadata } from "next";
import type { Site } from "./site";

/**
 * Título, descrição e prévia no WhatsApp (Open Graph) de uma página. A imagem é uma foto do site
 * recortada para compartilhar (public/compartilhar, 1,91:1, JPEG para todo aplicativo abrir).
 * O título e a descrição vêm do painel (Busca do Google de cada página); o nome da casa, dos Dados da casa.
 */
export function metadados({
  site,
  titulo,
  descricao,
  caminho,
  imagem,
  tituloInteiro = false,
}: {
  site: Site;
  titulo: string;
  descricao: string;
  caminho: string;
  imagem: string;
  /** true: o título vai como está, sem "| E-MOTION" no fim (página inicial). */
  tituloInteiro?: boolean;
}): Metadata {
  const nome = site.geral.nome;
  const tituloFinal = tituloInteiro ? titulo : `${titulo} | ${nome}`;
  return {
    title: tituloInteiro ? { absolute: titulo } : { absolute: tituloFinal },
    description: descricao,
    alternates: { canonical: caminho },
    openGraph: {
      title: tituloFinal,
      description: descricao,
      url: caminho,
      siteName: nome,
      locale: "pt_BR",
      type: "website",
      images: [{ url: `/compartilhar/${imagem}.jpg`, width: 640, height: 336, alt: "" }],
    },
  };
}

/** A prévia e a página fora do ar não entram no Google. */
export const FORA_DO_GOOGLE: Metadata["robots"] = { index: false, follow: false };
