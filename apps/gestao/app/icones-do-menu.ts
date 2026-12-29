import type { IconeDoMenu } from "@erp/dominio";

/** Desenhos (SVG, traço de 24 px) dos ícones da barra de baixo do celular. */
export const ICONES_DO_MENU: Record<IconeDoMenu, string> = {
  relogio: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2",
  mesa: "M4 8h16M6 8v11M18 8v11M4 8l2-3h12l2 3",
  dinheiro:
    "M3 7h18v10H3zM9.5 12a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M6 10v4M18 10v4",
  moto: "M5 17a3 3 0 1 0 0-.01M19 17a3 3 0 1 0 0-.01M8 17h7l3-6h-4l-2-3H9",
  lista: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  chama: "M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2-6 2 1 3 3 3 3",
  caixa: "M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10",
  salao: "M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 10h2a2 2 0 0 1 0 4h-2",
  carrinho: "M3 4h2l2.5 11h11L21 7H7M9 20h.01M18 20h.01",
  ferramenta:
    "M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z",
  moeda:
    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2s1.3 1.8 3 2 3 .8 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6v2M12 16v2",
  painel: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z",
  pessoas:
    "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1a6 6 0 0 1 12 0v1M16 3.5a4 4 0 0 1 0 7.5M22 21v-1a6 6 0 0 0-4-5.6",
  escudo: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4",
  megafone: "M3 10v4h4l6 4V6L7 10zM16 8a5 5 0 0 1 0 8M19 5a9 9 0 0 1 0 14",
  turno: "M12 3a9 9 0 1 0 9 9M12 7v5h5M17 3v4h4",
  tablet: "M5 3h14v18H5zM11 18h2",
  folha: "M5 19c0-8 6-14 14-14 0 8-6 14-14 14zM5 19l7-7",
  pacote: "M4 8l8-4 8 4-8 4zM4 8v8l8 4 8-4V8M12 12v8",
  caminhao:
    "M3 6h11v10H3zM14 9h4l3 3v4h-7M7 19a2 2 0 1 0 0-.01M17 19a2 2 0 1 0 0-.01",
  xicara:
    "M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 10h2a2 2 0 0 1 0 4h-2M8 3v3M12 3v3",
  etiqueta: "M3 12V4h8l10 10-8 8L3 12zM7.5 7.5h.01",
  calendario: "M4 5h16v16H4zM4 10h16M9 3v4M15 3v4M8 14h3v3H8z",
  grafico: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  recibo: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h4",
  documento: "M7 3h8l4 4v14H7zM15 3v4h4M10 12h6M10 16h6",
  entrega: "M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10M7.5 5l9 4",
  adicional: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8v8M8 12h8",
  // Casquinha com uma bola: potes de sorvete da 60 Sabores.
  sorvete: "M8 10a4 4 0 1 1 8 0M7 10h10l-5 11zM9.5 14h5",
  estrela: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z",
  // Folha de receita com a colher ao lado: lista de ingredientes.
  receita: "M5 3h10l3 3v15H5zM8 8h6M8 12h6M8 16h4M20 4v8M19 4v4a1 1 0 0 0 2 0V4",
  // Maleta de trabalho: Para empresas (pedidos de orçamento).
  maleta: "M3 8h18v12H3zM9 8V5h6v3M3 13h18M11 13v2h2v-2",
  // Crachá com a pessoa: convênio de almoço das empresas (decisão 0047).
  cracha: "M5 5h14v16H5zM10 3h4v3h-4zM9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0M8 18c1.5-2 6.5-2 8 0",
  // Menu agrupado (decisão 0042).
  casa: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  sino: "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0",
  lupa: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4",
  cofre: "M4 4h16v16H4zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 12h3M7 20v1M17 20v1",
  livro: "M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4zM20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z",
  engrenagem:
    "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1",
  // Calculadora (E32, decisão 0083): o visor em cima e as teclas embaixo.
  calculadora: "M6 3h12v18H6zM9 6h6v3H9zM9 13h.01M12 13h.01M15 13h.01M9 17h.01M12 17h.01M15 17h.01",
};

/** Estrela cheia (favorito marcado) e olho (esconder ou mostrar no menu). */
export const ICONE_ESTRELA = ICONES_DO_MENU.estrela;
export const ICONE_OLHO = "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z";
export const ICONE_OLHO_FECHADO = "M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.7 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2";
export const ICONE_SETA = "M9 6l6 6-6 6";

export const ICONE_MAIS = "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z";
export const ICONE_INICIO = "M4 11l8-7 8 7v9h-5v-6H9v6H4z";

/** Ícone de cada aplicativo no trilho do lançador (decisão 0028). Aplicativo novo sem ícone usa o painel. */
export const ICONE_DO_APP: Record<string, IconeDoMenu> = {
  caixa: "dinheiro",
  atendimento: "mesa",
  producao: "chama",
  estoque: "caixa",
  gestao: "painel",
  cadastros: "lista",
  financeiro: "moeda",
  entregas: "moto",
};
