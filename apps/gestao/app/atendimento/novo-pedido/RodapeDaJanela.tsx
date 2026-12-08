"use client";

/**
 * Rodapé das gavetas do Novo pedido (escolher o item e alterar o que já foi para a cozinha), no molde da gaveta da lista
 * padrão (decisão 0042, parte 12b): o erro do servidor e o que falta escolher, "Cancelar" (pelo mesmo caminho do Esc: se
 * algo foi mexido, pergunta antes) e, por último, o botão forte, que envia o formulário da gaveta (`form`).
 */
import type { ReactNode } from "react";
import { Botao } from "@erp/interface";
import { usarPedirFechar } from "../../cadastros/JanelaModal";

export function RodapeDaJanela({ erro, falta, children }: { erro: string; falta?: string | null; children: ReactNode }) {
  const pedirFechar = usarPedirFechar();
  return (
    <>
      <div className="lp-gaveta-erro np-gaveta__avisos" aria-live="polite">
        {erro && (
          <p className="np-escolher__erro" role="alert">
            {erro}
          </p>
        )}
        {falta && <p className="np-escolher__falta">{falta}</p>}
      </div>
      <Botao type="button" variante="secundario" onClick={pedirFechar}>
        Cancelar
      </Botao>
      {children}
    </>
  );
}
