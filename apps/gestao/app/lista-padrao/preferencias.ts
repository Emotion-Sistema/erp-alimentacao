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
