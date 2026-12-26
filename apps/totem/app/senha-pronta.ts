"use client";

/**
 * Peças comuns do painel de retirada (TV), do "Acompanhe pelo celular" (T4) e do "Pedido confirmado" do totem. As telas
 * só LEEM da fonte.
 */
import { useEffect, useRef } from "react";
import type { LugarNaLoja } from "../fonte/tipos";

/** H90/H97: "a mesa 12" ou "a bancada", para "o atendente leva até ..."; nulo sem lugar escolhido. */
export function nomeDoLugar(lugar: LugarNaLoja | null): string | null {
  if (lugar === null) return null;
  return lugar === "bancada" ? "a bancada" : `a mesa ${lugar}`;
}

/**
 * H4/H15: na tela, só o primeiro nome. A fonte já manda só ele; isto é uma segunda trava (se vier "Ana Maria Souza",
 * aparece "Ana") e corta nomes muito longos para não estourar o quadro da TV.
 */
export function primeiroNomeParaMostrar(nome: string | null | undefined): string | null {
  const primeiro = (nome ?? "").trim().split(/\s+/)[0] ?? "";
  if (!primeiro) return null;
  return primeiro.length > 12 ? `${primeiro.slice(0, 11)}…` : primeiro;
}

export const horaCurta = (iso: string | number) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/**
 * Lê a fonte de tempos em tempos: uma leitura por vez (a próxima só é marcada quando a anterior volta). Com a aba
 * escondida não pergunta; ao reaparecer, lê na hora. `ler` devolve quanto esperar até a próxima (nulo: para de ler).
 */
export function useLeituraPeriodica(ler: (() => Promise<number | null>) | null) {
  const lerRef = useRef(ler);
  lerRef.current = ler;
  const ativa = ler !== null;
  useEffect(() => {
    if (!ativa) return;
    let parado = false;
    let lendo = false;
    let espera: ReturnType<typeof setTimeout> | undefined;
    const ciclo = async () => {
      const f = lerRef.current;
      if (parado || lendo || !f || document.visibilityState === "hidden") return;
      lendo = true;
      clearTimeout(espera);
      const proxima = await f();
      lendo = false;
      if (!parado && proxima !== null) espera = setTimeout(() => void ciclo(), proxima);
    };
    const aoVoltar = () => {
      if (document.visibilityState === "visible") void ciclo();
    };
    document.addEventListener("visibilitychange", aoVoltar);
    void ciclo();
    return () => {
      parado = true;
      clearTimeout(espera);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [ativa]);
}
