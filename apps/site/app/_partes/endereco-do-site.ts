/** Endereço oficial do site: único, com HTTPS e sem "www" (skill pagina-publica, item 5). */
export const ENDERECO_DO_SITE = "https://emotionjf.com.br";

/** As páginas do site, na ordem do menu. Mapa do site, menu e rodapé leem daqui. */
export const PAGINAS = [
  { caminho: "/", texto: "Início" },
  { caminho: "/cardapio", texto: "Cardápio" },
  { caminho: "/para-empresas", texto: "Para empresas" },
  { caminho: "/quem-somos", texto: "Quem somos" },
  { caminho: "/visite", texto: "Visite" },
  { caminho: "/perguntas", texto: "Perguntas" },
] as const;

/** Páginas que entram no mapa do site além das do menu. */
export const OUTRAS_PAGINAS = [
  { caminho: "/para-empresas/coffee-break", texto: "Coffee break" },
  { caminho: "/para-empresas/almoco-corporativo", texto: "Almoço corporativo" },
  { caminho: "/para-empresas/eventos", texto: "Eventos" },
  { caminho: "/privacidade", texto: "Política de privacidade" },
  { caminho: "/agenda", texto: "Agenda" },
] as const;
