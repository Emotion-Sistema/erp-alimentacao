"use client";

import { useEffect, useRef, useState } from "react";

/** Botão "Menu" do celular: abre a lista de páginas embaixo do topo. Esc fecha e devolve o foco ao botão. */
export function MenuDoCelular({
  paginas,
  atual,
}: {
  paginas: readonly { caminho: string; texto: string }[];
  atual?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const botao = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!aberto) return;
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setAberto(false);
      botao.current?.focus();
    };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, [aberto]);

  return (
    <>
      <button
        ref={botao}
        type="button"
        className="site-menu-botao"
        aria-expanded={aberto}
        aria-controls="site-gaveta"
        onClick={() => setAberto((a) => !a)}
      >
        {aberto ? "Fechar" : "Menu"}
      </button>
      <nav id="site-gaveta" className="site-gaveta" aria-label="Páginas" hidden={!aberto}>
        {paginas.map((p) => (
          <a
            key={p.caminho}
            href={p.caminho}
            aria-current={atual === p.caminho ? "page" : undefined}
          >
            {p.texto}
          </a>
        ))}
      </nav>
    </>
  );
}
