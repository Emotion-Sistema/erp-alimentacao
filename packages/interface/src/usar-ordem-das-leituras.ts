"use client";

import { useCallback, useRef } from "react";

/**
 * Telas que releem sozinhas e também depois de uma ação: duas leituras podem estar no ar, e a mais antiga pode chegar por
 * último. Sem isto, ela trocaria o que a tela já mostra pelo de antes (ex.: a comanda vazia depois de lançar o item, e o
 * atendente lança de novo). Usada pela gestão e pela mesa no celular do cliente.
 *
 * `const vale = novaLeitura()` antes de perguntar; `if (!vale()) return` quando a resposta chega (a de erro também).
 */
export function usarOrdemDasLeituras(): () => () => boolean {
  const ultimaPedida = useRef(0);
  const ultimaAplicada = useRef(0);
  return useCallback(() => {
    const esta = ++ultimaPedida.current;
    return () => {
      if (esta < ultimaAplicada.current) return false;
      ultimaAplicada.current = esta;
      return true;
    };
  }, []);
}
