/**
 * Cores que arquivos fora do CSS precisam (manifesto, ícones, cor da barra do navegador).
 * Espelho de tema.css e publico.css (marca E-MOTION, decisão 0019); trocar junto.
 * Um teste confere que os valores são os mesmos.
 */
export const CORES_DO_TEMA_CLARO = {
  fundo: "#FDF8F0",
  primaria: "#B8470E",
  primariaTexto: "#FFFDF9",
  marca: "#E77019",
  ambar: "#F6A52B",
  faixaEscura: "#351E17",
  faixaEscuraTexto: "#F6DD8C",
} as const;

/**
 * Kit para empresas em PDF (E25.7, decisão 0056): as cores das faixas do site, espelho das variáveis --site-* de
 * apps/site/app/tema-do-site.css (escuro, creme-texto, creme-apoio, creme-link, creme, ambar, escuro-titulo). Um teste do
 * site confere que são as mesmas.
 */
export const CORES_DO_KIT_EM_PDF = {
  escuro: "#2a1710",
  texto: "#351e17",
  apoio: "#5a3a28",
  brasa: "#9c3b0a",
  creme: "#f2e7d8",
  ambar: "#f6a52b",
  claro: "#fff7ea",
} as const;

/** Modo escuro: só nos apps do cliente (loja e site). */
export const CORES_DO_TEMA_ESCURO = {
  fundo: "#1B1411",
} as const;

/**
 * O vídeo do pendrive das TVs de produtos (E34, decisão 0080): desenhado num canvas, fora do CSS. Fundo escuro da marca (o do
 * tema escuro), o preço na cor primária com a letra creme (contraste bom de longe) e a faixa escura embaixo do nome.
 */
export const CORES_DO_VIDEO_DO_PENDRIVE = {
  fundo: "#1B1411",
  preco: "#B8470E",
  texto: "#FFFDF9",
  faixaInicio: "rgba(0,0,0,0)",
  faixaMeio: "rgba(0,0,0,0.72)",
  faixaFim: "rgba(0,0,0,0.85)",
} as const;
