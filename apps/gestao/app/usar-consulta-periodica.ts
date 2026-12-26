"use client";

/**
 * "Perguntar de tempos em tempos" ao servidor, num lugar só (faxina, item 17): a central de avisos, os pedidos prontos, os
 * clientes da mesa chamando e as saídas do motoboy. Cada tela tem os seus tempos e diz quando parar.
 */
import { useEffect, type RefObject } from "react";

type Tempos = {
  aCadaMs: number;
  /** Com a aba escondida, pergunta mais devagar. */
  aCadaEscondidaMs: number;
  /** Também pergunta quando a janela volta ao foco. */
  noFoco?: boolean;
};

/**
 * Pergunta ao montar, de tempos em tempos (o tempo conta depois de a resposta chegar: nunca duas seguidas no ar) e na hora em
 * que a aba volta a aparecer. `parou` verdadeiro (sem sessão ou sem permissão) encerra. `consultar` tem de ser estável
 * (`useCallback`): se mudar, começa de novo.
 */
export function usarConsultaPeriodica(consultar: () => Promise<void>, parou: RefObject<boolean>, { aCadaMs, aCadaEscondidaMs, noFoco = false }: Tempos): void {
  useEffect(() => {
    let tempo: ReturnType<typeof setTimeout>;
    let vivo = true;
    const agendar = () => {
      tempo = setTimeout(
        async () => {
          await consultar();
          if (vivo && !parou.current) agendar();
        },
        document.hidden ? aCadaEscondidaMs : aCadaMs,
      );
    };
    void consultar().then(() => vivo && !parou.current && agendar());
    const aoVoltar = () => {
      if (!document.hidden) void consultar();
    };
    if (noFoco) window.addEventListener("focus", aoVoltar);
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      vivo = false;
      clearTimeout(tempo);
      if (noFoco) window.removeEventListener("focus", aoVoltar);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [consultar, parou, aCadaMs, aCadaEscondidaMs, noFoco]);
}
