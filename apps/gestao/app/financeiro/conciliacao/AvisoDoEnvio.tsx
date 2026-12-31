"use client";

/**
 * O aviso do envio que pode ter entrado (a proteção do envio das telas do financeiro, `pendencias-das-contas.ts`): a hora do
 * envio, o que fazer ("tocar de novo confere sem gravar de novo") e "Descartar este envio", com confirmação (descartar só tira o
 * aviso; não desfaz nada no servidor).
 */
import { useState, type ReactNode } from "react";
import { Aviso, Botao } from "@erp/interface";
import { horaNaLoja } from "../../formatar";

export function AvisoDoEnvio({
  em,
  children,
  aoDescartar,
  testid = "aviso-pendente",
  naoEntrou = false,
}: {
  em: number;
  children: ReactNode;
  aoDescartar: () => void;
  testid?: string;
  /** A tela lida depois do envio mostra que ele não entrou (L6 da revisão do PR 818): o aviso diz isso. */
  naoEntrou?: boolean;
}) {
  const [confirmando, setConfirmando] = useState(false);
  return (
    <Aviso tipo="atencao" data-testid={testid}>
      {naoEntrou ? `O envio anterior (às ${horaNaLoja(new Date(em))}) não entrou: a tela lida depois dele não o mostra.` : `O envio anterior (às ${horaNaLoja(new Date(em))}) pode ter entrado.`}{" "}
      {children}{" "}
      {confirmando ? (
        <>
          Descartar? Se o envio anterior entrou, ele já aparece na tela depois de ler de novo; descartar só tira este aviso.{" "}
          <Botao type="button" variante="perigo" onClick={() => (setConfirmando(false), aoDescartar())} data-testid="confirmar-descartar-envio">
            Sim, descartar
          </Botao>{" "}
          <Botao type="button" variante="secundario" onClick={() => setConfirmando(false)}>
            Não
          </Botao>
        </>
      ) : (
        <Botao type="button" variante="secundario" onClick={() => setConfirmando(true)} data-testid="descartar-envio">
          Descartar este envio
        </Botao>
      )}
    </Aviso>
  );
}
