import { useEffect } from "react";
import type { FonteDaTela } from "../../fonte";
import type { Janela, Tela } from "../contexto";
import { AVISO_DE_INATIVIDADE_MS, SEM_INATIVIDADE, VOLTA_AO_DESCANSO_MS } from "./tempos";

/** O totem sem ninguém: o aviso aos 75 s e a volta ao descanso depois da senha ou do cancelado. */
export function useInatividade({
  fonte,
  tela,
  janela,
  setJanela,
  voltarAoDescanso,
}: {
  fonte: FonteDaTela | null;
  tela: Tela;
  janela: Janela | null;
  setJanela: (j: Janela) => void;
  voltarAoDescanso: () => void;
}) {
  // H8: inatividade. Qualquer toque recomeça a conta.
  useEffect(() => {
    if (!fonte || SEM_INATIVIDADE.has(tela) || janela === "inativo") return;
    let t = window.setTimeout(() => setJanela("inativo"), AVISO_DE_INATIVIDADE_MS);
    const tocar = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => setJanela("inativo"), AVISO_DE_INATIVIDADE_MS);
    };
    window.addEventListener("pointerdown", tocar);
    window.addEventListener("keydown", tocar);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("pointerdown", tocar);
      window.removeEventListener("keydown", tocar);
    };
  }, [fonte, tela, janela]);

  // Confirmado e cancelado: voltam ao descanso em 20 s.
  useEffect(() => {
    if (tela !== "pronto" && tela !== "cancelado") return;
    const t = window.setTimeout(() => voltarAoDescanso(), VOLTA_AO_DESCANSO_MS);
    return () => window.clearTimeout(t);
  }, [tela, voltarAoDescanso]);
}
