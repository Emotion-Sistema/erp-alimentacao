"use client";

import { useEffect, useState } from "react";

/** A tela é desenhada num tamanho fixo (totem 1080 x 1920, TV 1920 x 1080) e encaixada no aparelho: o quanto encolher. */
export function useEscala(largura: number, altura: number): number {
  const [escala, setEscala] = useState(1);
  useEffect(() => {
    const ajustar = () => setEscala(Math.min(window.innerWidth / largura, window.innerHeight / altura));
    ajustar();
    window.addEventListener("resize", ajustar);
    return () => window.removeEventListener("resize", ajustar);
  }, [largura, altura]);
  return escala;
}
