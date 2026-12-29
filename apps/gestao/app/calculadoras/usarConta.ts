"use client";

/**
 * A conta de uma calculadora pela API (decisão 0083): o resultado, o erro e "calculando". Guarda o número do último pedido:
 * a resposta de um pedido antigo (feito antes de a pessoa mudar um campo) é descartada (revisão do PR 702, L9).
 */
import { useCallback, useRef, useState } from "react";
import type { ResultadoDaCalculadora } from "@erp/dominio/calculadoras";
import { chamar } from "../chamar";

export function usarConta(url: string) {
  const [resultado, setResultado] = useState<ResultadoDaCalculadora | null>(null);
  const [erro, setErro] = useState("");
  const [calculando, setCalculando] = useState(false);
  const pedido = useRef(0);
  /** Um campo mudou: o resultado na tela não vale mais e a resposta que ainda não chegou é descartada. */
  const mudou = useCallback(() => {
    pedido.current++;
    setCalculando(false);
    setResultado(null);
    setErro("");
  }, []);
  const calcular = useCallback(
    async (corpo: unknown) => {
      const este = ++pedido.current;
      setCalculando(true);
      setErro("");
      const r = await chamar<ResultadoDaCalculadora>(url, "POST", corpo);
      if (este !== pedido.current) return;
      setCalculando(false);
      if (r.ok && r.dados) setResultado(r.dados);
      else {
        setResultado(null);
        setErro(r.mensagem);
      }
    },
    [url],
  );
  return { resultado, erro, calculando, calcular, mudou };
}
