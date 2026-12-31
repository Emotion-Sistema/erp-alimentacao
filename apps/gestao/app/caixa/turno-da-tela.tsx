"use client";

/**
 * O turno do caixa que esta aba mostra (revisão do PR 784, L2 e L3): a tela de Receber manda o número do turno em cada
 * recebimento e em cada Pix gerado, e o servidor recusa com `turno_outro` se o turno aberto de quem está logado agora é
 * outro (outra pessoa entrou em outra aba do mesmo navegador, e o pedido sai com o login dela; ou o turno mudou). Aí a aba
 * fica bloqueada até a página ser atualizada.
 *
 * O turno é o da 1ª situação do caixa que a aba leu, do operador dela. Sem caixa aberto ao abrir a tela, lê de novo na
 * hora de mandar, e só vale se o operador ainda é o mesmo.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CODIGO_TURNO_OUTRO, type SituacaoDoCaixa } from "@erp/dominio/caixa";
import { chamar } from "../chamar";

type TurnoDaTela = {
  /** A aba ficou antiga (o servidor recusou com `turno_outro`, ou outra pessoa entrou): nada mais é enviado. */
  antiga: boolean;
  /** O turno a mandar; `null` quando ainda não há caixa aberto; "antiga" quando a aba ficou antiga (não mande nada). */
  turnoParaEnviar: () => Promise<number | null | "antiga">;
  /** Olha a resposta: o 409 `turno_outro` bloqueia a aba. */
  verResposta: (r: { status: number; dados: unknown }) => void;
};

const Contexto = createContext<TurnoDaTela | null>(null);

/** O código do 409 que o servidor manda em `dados.codigo`. */
export const codigoDaResposta = (r: { status: number; dados: unknown }): string | null => {
  if (r.status !== 409) return null;
  const c = (r.dados as { dados?: { codigo?: unknown } } | null)?.dados?.codigo;
  return typeof c === "string" ? c : null;
};

/**
 * `operaCaixa`: quem está na tela tem `caixa.operar` (a página confere no servidor). Sem ele (ex.: o gerente em Motoboys), a
 * tela não lê o caixa: a leitura seria recusada e a recusa ficaria gravada na auditoria, que nunca se apaga (revisão do PR
 * 795, L1). Ele também não marca Pago no caixa: não há turno para mandar.
 */
export function TurnoDaTelaProvedor({ children, operaCaixa = true }: { children: ReactNode; operaCaixa?: boolean }) {
  const operador = useRef<number | null>(null);
  const turno = useRef<number | null>(null);
  const [antiga, setAntiga] = useState(false);
  const antigaAgora = useRef(false);
  const marcar = useCallback(() => {
    antigaAgora.current = true;
    setAntiga(true);
  }, []);
  const ler = useCallback(async () => {
    if (!operaCaixa) return;
    const r = await chamar<SituacaoDoCaixa>("/api/caixa");
    if (!r.ok || !r.dados) return;
    operador.current ??= r.dados.operadorId;
    if (r.dados.operadorId !== operador.current) return marcar();
    turno.current ??= r.dados.sessao?.id ?? null;
  }, [marcar, operaCaixa]);
  useEffect(() => {
    void ler();
  }, [ler]);
  const turnoParaEnviar = useCallback(async () => {
    if (!antigaAgora.current && turno.current === null) await ler();
    return antigaAgora.current ? ("antiga" as const) : turno.current;
  }, [ler]);
  const verResposta = useCallback((r: { status: number; dados: unknown }) => {
    if (codigoDaResposta(r) === CODIGO_TURNO_OUTRO) marcar();
  }, [marcar]);
  const valor = useMemo(() => ({ antiga, turnoParaEnviar, verResposta }), [antiga, turnoParaEnviar, verResposta]);
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

/** Fora do provedor (outra tela que use os formulários), nada muda: não manda turno. */
const SEM_PROVEDOR: TurnoDaTela = { antiga: false, turnoParaEnviar: async () => null, verResposta: () => {} };
export const usarTurnoDaTela = (): TurnoDaTela => useContext(Contexto) ?? SEM_PROVEDOR;
