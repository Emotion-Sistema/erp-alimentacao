import type { Metadata } from "next";
import { NOME } from "../conteudo";

/**
 * Título, descrição e prévia no WhatsApp (Open Graph) de uma página. A imagem é uma foto do site
 * recortada para compartilhar (public/compartilhar, 1,91:1, JPEG para todo aplicativo abrir).
 */
export function metadados({
  titulo,
  descricao,
  caminho,
  imagem,
  tituloInteiro = false,
}: {
  titulo: string;
  descricao: string;
  caminho: string;
  imagem: string;
  /** true: o título vai como está, sem "| E-MOTION" no fim (página inicial). */
  tituloInteiro?: boolean;
}): Metadata {
  const tituloFinal = tituloInteiro ? titulo : `${titulo} | ${NOME}`;
  return {
    title: tituloInteiro ? { absolute: titulo } : titulo,
    description: descricao,
    alternates: { canonical: caminho },
    openGraph: {
      title: tituloFinal,
      description: descricao,
      url: caminho,
      siteName: NOME,
      locale: "pt_BR",
      type: "website",
      images: [{ url: `/compartilhar/${imagem}.jpg`, width: 640, height: 336, alt: "" }],
    },
  };
}
