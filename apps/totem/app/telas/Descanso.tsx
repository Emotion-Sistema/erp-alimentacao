"use client";

import { useEffect, useState } from "react";
import { reais } from "../comum";
import { useTotem } from "../contexto";
import { Icone } from "../icones";

/** Uma foto fica parada 6 s; a próxima entra por cima, só por transparência (nada pisca, nada de zoom). */
const TROCA_MS = 6_000;

/**
 * Descanso por horário (pedido do responsável, 22/12/2026): fotos paradas, só produtos do momento, o turno do site em
 * destaque e a logo como adesivo. Toque em qualquer lugar para começar.
 */
export function TelaDescanso() {
  const { descanso, situacao, ir } = useTotem();
  const fotos = descanso?.fotos ?? [];
  const [{ atual, saindo }, setFotos] = useState<{ atual: number; saindo: number | null }>({ atual: 0, saindo: null });

  useEffect(() => {
    if (fotos.length < 2) return;
    const t = window.setInterval(() => setFotos(({ atual: i }) => ({ atual: (i + 1) % fotos.length, saindo: i })), TROCA_MS);
    return () => window.clearInterval(t);
  }, [fotos.length]);

  // A que saiu fica embaixo até a nova terminar de aparecer.
  useEffect(() => {
    if (saindo === null) return;
    const t = window.setTimeout(() => setFotos((f) => ({ ...f, saindo: null })), 1_500);
    return () => window.clearTimeout(t);
  }, [saindo]);

  const foto = fotos[atual % Math.max(1, fotos.length)];
  const cartao = situacao?.formasDePagar.includes("cartao");

  return (
    <button type="button" className="tela tela--descanso" onClick={() => ir("inicio")} aria-label="Toque para começar o seu pedido">
      <div className="slides" aria-hidden="true">
        {fotos.map((f, i) => (
          <img key={f.foto + i} src={f.foto} alt="" className={i === atual % fotos.length ? "ativa" : i === saindo ? "saindo" : undefined} />
        ))}
      </div>
      <div className="descanso-veu" />
      <div className="descanso-topo">
        <div className="logo-caixa">
          <img src="/marca/logo-completa.webp" alt="E-MOTION Coffee, Grill, Express" />
        </div>
      </div>
      {foto && (
        <div className="descanso-prato">
          <b>{foto.nome}</b>
          <span>
            {foto.aPartirDe ? "a partir de " : ""}
            {reais(foto.precoCentavos)} · imagem ilustrativa
          </span>
        </div>
      )}
      <div className="descanso-texto">
        <p className="descanso-turno">{descanso?.titulo ?? "Autoatendimento"}</p>
        <h1>
          Peça aqui.
          <br />
          <em>Sem fila.</em>
        </h1>
        <p>Escolha, pague e acompanhe sua senha.</p>
      </div>
      <div className="toque">
        <Icone nome="dedo" />
        Toque para começar
      </div>
      <div className="pagamentos-descanso">{cartao ? "Aceitamos Pix, crédito e débito" : "Pagamento por Pix"} · Prefere o caixa? Ele está sempre aberto</div>
    </button>
  );
}
