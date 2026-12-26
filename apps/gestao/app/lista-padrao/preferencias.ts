"use client";

/**
 * Preferências da lista padrão (decisão 0042, parte 4): colunas, visão e ordem que a pessoa escolheu ficam
 * NESTE aparelho, por pessoa (`erp.lista.<lista>.<usuário>`). Não é regra nem dado da empresa: some ao trocar de
 * aparelho, e a lista volta ao padrão. Sem armazenamento (aba anônima, bloqueado), funciona igual, só não lembra.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

const prefixo = "erp.lista.";

/**
 * Valor guardado da lista (ex.: `{ visao, colunas, ordem }`). Lê depois de montar (o servidor não sabe) e grava a
 * cada mudança. `validar` recusa o que veio estragado ou de uma versão antiga (volta ao padrão).
 */
export function usarPreferenciaDaLista<T>(chave: string, padrao: T, validar: (v: unknown) => T | null): [T, (v: T) => void, boolean] {
  const [valor, setValor] = useState<T>(padrao);
  const [lido, setLido] = useState(false);
  useEffect(() => {
    try {
      const bruto = window.localStorage.getItem(prefixo + chave);
      const v = bruto === null ? null : validar(JSON.parse(bruto));
      if (v !== null) setValor(v);
    } catch {
      /* sem armazenamento ou valor estragado: fica o padrão */
    }
    setLido(true);
    // A chave muda só quando muda a pessoa; `validar` é estável por tela.
  }, [chave]);
  const mudar = useCallback(
    (v: T) => {
      setValor(v);
      try {
        window.localStorage.setItem(prefixo + chave, JSON.stringify(v));
      } catch {
        /* sem armazenamento: só não lembra */
      }
    },
    [chave],
  );
  return [valor, mudar, lido];
}

const CELULAR = "(max-width: 40rem)";
const assinar = (avisar: () => void) => {
  const m = window.matchMedia(CELULAR);
  m.addEventListener("change", avisar);
  return () => m.removeEventListener("change", avisar);
};

/** Tela de celular (até 640 px, a mesma medida do CSS): a lista vira cartões e a gaveta, folha de baixo. */
export function usarCelular(): boolean {
  return useSyncExternalStore(
    assinar,
    () => window.matchMedia(CELULAR).matches,
    () => false,
  );
}

// ---------------------------------------------------------------- ajudas comuns das listas (parte 11a)

/** Texto para comparar na busca: sem acento e sem maiúscula ("pao" acha "Pão", "acucar" acha "Açúcar"). */
export const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");

/** A busca da lista: algum dos textos tem o termo (sem acento). Termo vazio acha tudo. */
export function achaNaBusca(termo: string, ...textos: (string | null | undefined)[]): boolean {
  const t = semAcento(termo.trim());
  return !t || textos.some((x) => !!x && semAcento(x).includes(t));
}

/** O que a lista guarda neste aparelho, por pessoa: a visão, as colunas escondidas e a ordem. */
export type PreferenciasDaLista<V extends string> = { visao: V; escondidas: string[]; ordem: { coluna: string; sentido: "asc" | "desc" } | null };

/** A parte que toda lista guarda: as colunas escondidas (só texto, até 20) e a ordem (coluna e sentido). Estragado: o padrão. */
export type ColunasEOrdem = Pick<PreferenciasDaLista<string>, "escondidas" | "ordem">;
export function conferirColunasEOrdem(v: unknown, escondidasDoPadrao: string[]): ColunasEOrdem | null {
  if (!v || typeof v !== "object") return null;
  const x = v as Partial<ColunasEOrdem>;
  const escondidas = Array.isArray(x.escondidas) ? x.escondidas.filter((c): c is string => typeof c === "string").slice(0, 20) : escondidasDoPadrao;
  const o = x.ordem;
  const ordem = o && typeof o.coluna === "string" && (o.sentido === "asc" || o.sentido === "desc") ? { coluna: o.coluna, sentido: o.sentido } : null;
  return { escondidas, ordem };
}

/**
 * Confere o valor guardado (pode vir estragado ou de uma versão antiga): visão que não existe volta à padrão,
 * colunas só texto, ordem só com coluna e sentido. Para usar com `usarPreferenciaDaLista`.
 */
export function validadorDePreferencias<V extends string>(visoes: readonly V[], padrao: PreferenciasDaLista<V>) {
  return (v: unknown): PreferenciasDaLista<V> | null => {
    const comum = conferirColunasEOrdem(v, padrao.escondidas);
    if (!comum) return null;
    const { visao } = v as Partial<PreferenciasDaLista<V>>;
    return { visao: visoes.includes(visao as V) ? (visao as V) : padrao.visao, ...comum };
  };
}
