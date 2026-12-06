"use client";

import { useState, type ReactNode } from "react";

/**
 * Abas Coffee break / Almoço / Noite de hambúrguer (protótipo v20). Sem JavaScript, cada aba é um link e a
 * página volta com a aba escolhida (feita no servidor). Com JavaScript, troca na hora, sem recarregar.
 * Os painéis vêm prontos do servidor (um por aba); só o da aba escolhida aparece.
 */
export function AbasDePacotes({ abas, inicial, paineis }: { abas: { codigo: string; aba: string }[]; inicial: string; paineis: Record<string, ReactNode> }) {
  const [atual, setAtual] = useState(inicial);
  return (
    <>
      <div className="site-pac-abas" role="tablist" aria-label="Tipo de encontro">
        {abas.map((a) => (
          <a
            key={a.codigo}
            role="tab"
            id={`aba-${a.codigo}`}
            aria-selected={a.codigo === atual}
            aria-controls="painel-de-pacotes"
            href={`/para-empresas?aba=${a.codigo}#pacotes`}
            onClick={(e) => {
              e.preventDefault();
              setAtual(a.codigo);
              try {
                history.replaceState(null, "", `/para-empresas?aba=${a.codigo}#pacotes`);
              } catch {
                /* sem histórico: só não guarda a aba */
              }
            }}
          >
            {a.aba}
          </a>
        ))}
      </div>
      <div role="tabpanel" id="painel-de-pacotes" aria-labelledby={`aba-${atual}`} data-testid="painel-de-pacotes" data-aba={atual}>
        {paineis[atual]}
      </div>
    </>
  );
}
