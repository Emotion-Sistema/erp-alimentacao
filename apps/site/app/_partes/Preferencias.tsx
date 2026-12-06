"use client";

import { useEffect, useState } from "react";
import { PREFERENCIAS, chaveDaPreferencia } from "./preferencias-comum";

/**
 * Letra grande e alto contraste (P7). A escolha vira uma classe no <html> e fica guardada neste
 * aparelho (localStorage, sem cookie). O script do layout aplica a escolha antes de a página aparecer.
 */
export function Preferencias() {
  const [ligadas, setLigadas] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const html = document.documentElement;
    setLigadas(
      Object.fromEntries(PREFERENCIAS.map((p) => [p.classe, html.classList.contains(p.classe)])),
    );
  }, []);

  function alternar(classe: string) {
    const ligar = !ligadas[classe];
    document.documentElement.classList.toggle(classe, ligar);
    try {
      if (ligar) localStorage.setItem(chaveDaPreferencia(classe), "1");
      else localStorage.removeItem(chaveDaPreferencia(classe));
    } catch {
      // Sem acesso ao armazenamento (janela anônima, bloqueio): vale só até fechar a página.
    }
    setLigadas((l) => ({ ...l, [classe]: ligar }));
  }

  return (
    <div className="site-preferencias" role="group" aria-label="Leitura">
      {PREFERENCIAS.map((p) => (
        <button
          key={p.classe}
          type="button"
          aria-pressed={!!ligadas[p.classe]}
          onClick={() => alternar(p.classe)}
        >
          {p.texto}
        </button>
      ))}
    </div>
  );
}
