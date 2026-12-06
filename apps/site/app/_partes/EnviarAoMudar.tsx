"use client";

import { useEffect, useRef } from "react";

/**
 * Filtro marcado ou desmarcado já busca de novo (sem precisar tocar em "Buscar"). Sem JavaScript, o
 * botão "Buscar" do formulário faz o mesmo.
 */
export function EnviarAoMudar() {
  const marca = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = marca.current?.closest("form");
    if (!form) return;
    const aoMudar = (e: Event) => {
      if (e.target instanceof HTMLInputElement && e.target.type === "checkbox") form.requestSubmit();
    };
    form.addEventListener("change", aoMudar);
    return () => form.removeEventListener("change", aoMudar);
  }, []);
  return <span ref={marca} hidden />;
}
