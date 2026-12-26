/**
 * A observação do item como chega à cozinha: "Sem: cebola, picles. bem passado". O servidor aceita 140 letras, contando o
 * "Sem: ..."; a tela não deixa passar disso, e nada é cortado sem o cliente ver (uma alergia escrita no fim não pode sumir).
 */
import type { ItemDoPedido } from "./tipos";

/** O mesmo teto do servidor (packages/dominio/src/loja-online-esquemas.ts, esquemaItem). */
export const LETRAS_DA_OBSERVACAO = 140;

export const observacaoParaACozinha = (i: Pick<ItemDoPedido, "sem" | "observacao">): string =>
  [i.sem.length ? `Sem: ${i.sem.join(", ")}` : "", i.observacao.trim()].filter(Boolean).join(". ");

export const cabeNaObservacao = (i: Pick<ItemDoPedido, "sem" | "observacao">): boolean => observacaoParaACozinha(i).length <= LETRAS_DA_OBSERVACAO;

/** Quantas letras o cliente pode escrever, já descontado o "Sem: ...". */
export const letrasParaEscrever = (sem: string[]): number => (sem.length ? Math.max(0, LETRAS_DA_OBSERVACAO - observacaoParaACozinha({ sem, observacao: "" }).length - ". ".length) : LETRAS_DA_OBSERVACAO);
