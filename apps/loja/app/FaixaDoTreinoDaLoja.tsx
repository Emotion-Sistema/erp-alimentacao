"use client";

/**
 * A faixa AMBIENTE DE TREINO na loja do cliente (E24, decisão 0050). Fica no navegador, e não no layout do servidor,
 * para as páginas da loja continuarem estáticas fora do treino (cache e velocidade iguais aos da homologação): ela
 * pergunta ao servidor (`/api/ambiente`) se ele é o de treino e, se for, mostra a faixa e a moldura e põe "TREINO" no
 * começo do título da aba. Fora do treino não mostra nada.
 */
import { useEffect, useState } from "react";
import { FaixaDoTreino } from "@erp/interface";

export function FaixaDoTreinoDaLoja() {
  const [treino, setTreino] = useState(false);
  useEffect(() => {
    let vivo = true;
    fetch("/api/ambiente", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { treino?: boolean } | null) => vivo && setTreino(d?.treino === true))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, []);
  useEffect(() => {
    if (!treino) return;
    document.documentElement.setAttribute("data-treino", "");
    // O título muda a cada página (Next): mantém o "TREINO" no começo.
    const prefixar = () => {
      if (!document.title.startsWith("TREINO")) document.title = `TREINO: ${document.title}`;
    };
    prefixar();
    const titulo = document.querySelector("title");
    const observador = new MutationObserver(prefixar);
    if (titulo) observador.observe(titulo, { childList: true });
    return () => observador.disconnect();
  }, [treino]);
  return treino ? <FaixaDoTreino /> : null;
}
