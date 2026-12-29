"use client";

/**
 * Quem, na tela do Clube, tem algo digitado e ainda não salvo (ou uma janela de prêmio/campanha aberta). A leitura ao
 * voltar para a tela (`TelaDoClube`) pergunta isso antes de trocar o painel: trocar as regras recomeçaria as abas e
 * apagaria o que a pessoa digitou (revisão do PR 711, L2).
 */
import { createContext, useContext, useEffect, useId } from "react";

export type InformarMexido = (quem: string, mexido: boolean) => void;

export const ContextoDoMexido = createContext<InformarMexido>(() => {});

/** Avisa a tela do Clube enquanto este formulário (ou janela) estiver mexido; ao sair da tela, deixa de estar. */
export function usarMexido(mexido: boolean) {
  const informar = useContext(ContextoDoMexido);
  const quem = useId();
  useEffect(() => {
    informar(quem, mexido);
  }, [informar, quem, mexido]);
  // Separado do de cima: só ao sair da tela (não a cada mudança) conta como "não mexido".
  useEffect(() => () => informar(quem, false), [informar, quem]);
}
