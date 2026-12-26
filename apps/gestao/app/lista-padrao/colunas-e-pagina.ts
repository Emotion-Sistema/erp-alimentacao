"use client";

/**
 * O que toda lista faz com as colunas escondidas e com a página (faxina, item 60): antes, as mesmas linhas estavam em cada
 * tela. As regras de cada lista (o que é filtro, se a ordem volta à página 1) continuam na tela, na chave do filtro.
 */
import { useState } from "react";
import type { ColunaEscolhivel } from "./BarraDaLista";
import type { ColunaDaLista } from "./TabelaPadrao";

/**
 * As colunas à vista (as fixas sempre) e o que o `BotaoColunas` precisa para esconder e mostrar as outras.
 * `<BotaoColunas {...botaoColunas} />`; a escolha vai para as preferências da pessoa.
 */
export function colunasDaLista<T, P extends { escondidas: string[] }>(
  todas: ColunaDaLista<T>[],
  prefs: P,
  setPrefs: (p: P) => void,
): { colunas: ColunaDaLista<T>[]; botaoColunas: { colunas: ColunaEscolhivel[]; aoMudar: (id: string, visivel: boolean) => void } } {
  const escondidas = new Set(prefs.escondidas);
  return {
    colunas: todas.filter((c) => c.fixa || !escondidas.has(c.id)),
    botaoColunas: {
      colunas: todas.map((c) => ({ id: c.id, titulo: c.titulo, visivel: c.fixa || !escondidas.has(c.id), fixa: c.fixa })),
      aoMudar: (id, visivel) => setPrefs({ ...prefs, escondidas: visivel ? prefs.escondidas.filter((x) => x !== id) : [...prefs.escondidas, id] }),
    },
  };
}

/** Faz algo quando a chave do filtro muda, antes de desenhar (ex.: limpar a seleção: a ação nunca pega quem não está à vista). */
export function usarMudancaDeFiltro(chaveDoFiltro: string, aoMudar: () => void): void {
  const [anterior, setAnterior] = useState(chaveDoFiltro);
  if (anterior !== chaveDoFiltro) {
    setAnterior(chaveDoFiltro);
    aoMudar();
  }
}

/** Linhas por página da lista padrão. */
export const POR_PAGINA = 50;

/**
 * As linhas da página (50 por vez) e o que a `Paginacao` precisa: `<Paginacao {...paginacao} nome={["nota", "notas"]} />`.
 * Mudou a chave do filtro (busca, visão, filtros e, se a tela quiser, a ordem): volta à página 1. Se a lista encolheu, vale a
 * última página que existe. `inteira`: a lista toda, sem página (cartões do celular). `naPagina`: enquanto vier, mostra esta.
 */
export function usarPagina<T>(
  linhas: T[],
  chaveDoFiltro: string,
  { inteira = false, naPagina }: { inteira?: boolean; naPagina?: number } = {},
): { daPagina: T[]; paginacao: { pagina: number; total: number; porPagina: number; aoMudar: (p: number) => void } } {
  const [escolhida, setEscolhida] = useState(1);
  usarMudancaDeFiltro(chaveDoFiltro, () => setEscolhida(1));
  const pagina = Math.min(naPagina ?? escolhida, Math.max(1, Math.ceil(linhas.length / POR_PAGINA)));
  return {
    daPagina: inteira ? linhas : linhas.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA),
    paginacao: { pagina, total: linhas.length, porPagina: POR_PAGINA, aoMudar: setEscolhida },
  };
}
