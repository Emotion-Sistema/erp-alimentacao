"use client";

/**
 * Ao entrar, e a cada tela da casca (o operador da aba pode ter mudado): as pendências de envio guardadas na aba por OUTRO operador
 * saem do `sessionStorage` (L3 da revisão do PR 818; `financeiro/contas-a-pagar/pendencias-das-contas.ts`, o cofre comum das
 * telas do financeiro e do Movimento dos sócios). As do próprio operador ficam. Não desenha nada.
 */
import { useEffect } from "react";
import { pendenciasDasContas } from "./financeiro/contas-a-pagar/pendencias-das-contas";

export function LimparPendenciasDeOutros({ usuarioId }: { usuarioId: number }) {
  useEffect(() => {
    pendenciasDasContas.limparDeOutros(usuarioId);
  }, [usuarioId]);
  return null;
}
