"use client";

/**
 * Peças da gaveta da conta (E17; layout novo, decisão 0042): o rodapé fixo onde cada passo põe o próprio botão
 * forte e a trava contra clique duplo. Usadas pela conta (JanelaDaConta) e pelo painel do Pix (PainelDoPix).
 */
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Aviso } from "@erp/interface";

/**
 * Trava contra clique duplo: enquanto um envio espera a resposta, outro não sai (a trava por ref vale já no segundo
 * clique, antes de a tela redesenhar; o `ocupado` desabilita o botão). O servidor continua conferindo tudo.
 */
export function usarEnvioUnico() {
  const trava = useRef(false);
  const [ocupado, setOcupado] = useState(false);
  const enviar = useCallback(async (fazer: () => Promise<void>) => {
    if (trava.current) return;
    trava.current = true;
    setOcupado(true);
    try {
      await fazer();
    } finally {
      trava.current = false;
      setOcupado(false);
    }
  }, []);
  return { ocupado, enviar };
}

/** O rodapé fixo da gaveta: cada passo põe ali o próprio botão forte (e o erro), fora do formulário (`form=`). */
export const ContextoDoRodape = createContext<HTMLElement | null>(null);
export function NoRodape({ erro, children }: { erro?: string; children: ReactNode }) {
  const alvo = useContext(ContextoDoRodape);
  if (!alvo) return null;
  return createPortal(
    <>
      <div className="lp-gaveta-erro" aria-live="polite">
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      </div>
      {children}
    </>,
    alvo,
  );
}
