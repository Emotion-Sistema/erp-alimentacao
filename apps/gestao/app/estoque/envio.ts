"use client";

/** Envio de formulário do estoque com chave e trava contra toque duplo (o servidor devolve o já gravado). */
import { useRef, useState } from "react";
import { chamar } from "../chamar";
import { novaChave } from "./comum";

/**
 * O servidor respondeu: gravou (2xx) ou recusou (4xx). Nos dois casos a chave troca: a recusa não grava nada, e o
 * próximo envio (já corrigido) não pode ficar preso na chave da tentativa recusada. Sem resposta (sem conexão, 5xx) a
 * chave fica: o reenvio é o mesmo envio (o servidor devolve o já gravado). Mesmo padrão do caixa (revisão do PR 693).
 */
export const servidorRespondeu = (r: { ok: boolean; status: number }) => r.ok || (r.status >= 400 && r.status < 500);

/** Envio com chave e trava contra toque duplo; devolve a resposta pronta. */
export function useEnvio() {
  const [chave, setChave] = useState(novaChave);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  const travado = useRef(false);
  async function enviar<T>(url: string, corpo: Record<string, unknown>): Promise<T | null> {
    if (travado.current) return null;
    travado.current = true;
    setOcupado(true);
    setErro("");
    const r = await chamar<T>(url, "POST", { ...corpo, chave });
    travado.current = false;
    setOcupado(false);
    if (servidorRespondeu(r)) setChave(novaChave());
    if (!r.ok || !r.dados) {
      setErro(r.mensagem);
      return null;
    }
    return r.dados;
  }
  return { enviar, ocupado, erro, setErro };
}
