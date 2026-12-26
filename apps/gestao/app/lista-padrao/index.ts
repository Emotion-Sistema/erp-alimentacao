/**
 * LISTA PADRÃO da gestão (decisão 0042, parte 4). Um lugar só para as peças que toda lista usa; a primeira
 * tela é Produtos (`../cadastros/produtos/ListaDeProdutos.tsx`) e a parte 11 aplica às outras listas.
 * Guia e API: docs/visual-balcao.md ("Lista padrão: os componentes") e a skill tela-da-gestao.
 * O estilo está em `lista-padrao.css` (importado no layout raiz), só com as variáveis do tema.
 */
export { TopoDaLista, AbasDeVisoes, BarraDaLista, BuscaDaLista, ChipDeFiltro, BotaoColunas, MenuDeEscolha } from "./BarraDaLista";
export type { Visao, OpcaoDoFiltro, ColunaEscolhivel } from "./BarraDaLista";
export {
  TabelaPadrao,
  CartoesDaLista,
  CaixaDeSelecao,
  Interruptor,
  BarraDeSelecao,
  Paginacao,
  EstadoDaLista,
  BotaoFlutuante,
  AbasDaGaveta,
  PainelDaAba,
  NomeQueAbre,
  CartaoQueAbre,
  ordenarLinhas,
  proximaOrdem,
} from "./TabelaPadrao";
export type { ColunaDaLista, Ordem, SelecaoDaLista, AbaDaGaveta } from "./TabelaPadrao";
export { usarPreferenciaDaLista, usarCelular, semAcento, achaNaBusca, conferirColunasEOrdem, validadorDePreferencias } from "./preferencias";
export type { ColunasEOrdem, PreferenciasDaLista } from "./preferencias";
export { colunasDaLista, usarMudancaDeFiltro, usarPagina, POR_PAGINA } from "./colunas-e-pagina";
export { atalhoLivre } from "./atalhos";
