"use client";

/**
 * Sem internet (E28 parte 2, decisão 0070; RC-08 "sem conexão: mostra o cardápio em cache e avisa que não dá para pedir").
 * Duas fontes, uma resposta só para a tela:
 * - o navegador diz que está sem rede (`navigator.onLine`);
 * - o cardápio que a loja recebeu veio GUARDADO no aparelho (o service worker marca: sem rede, ou rede lenta demais).
 * Nos dois casos, o aviso aparece e o "Pagar" não sai do aparelho. Quem decide preço e disponibilidade é sempre o servidor.
 */
import { useSyncExternalStore } from "react";

/** O aviso, igual em toda página. */
export const AVISO_SEM_INTERNET = "Sem internet: o cardápio pode estar desatualizado; para pedir, conecte-se.";
/** No "Pagar" sem internet. */
export const PAGAR_SEM_INTERNET = "Sem internet: para pedir, conecte-se.";

let cardapioDoAparelho = false;
const ouvintes = new Set<() => void>();
const avisar = () => ouvintes.forEach((f) => f());

/** A loja recebeu o cardápio guardado (sim) ou da rede (não). */
export function marcarCardapioDoAparelho(sim: boolean) {
  if (cardapioDoAparelho === sim) return;
  cardapioDoAparelho = sim;
  avisar();
}

function assinar(f: () => void) {
  ouvintes.add(f);
  window.addEventListener("online", f);
  window.addEventListener("offline", f);
  return () => {
    ouvintes.delete(f);
    window.removeEventListener("online", f);
    window.removeEventListener("offline", f);
  };
}
const agora = () => !navigator.onLine || cardapioDoAparelho;

/** Está sem internet (o navegador diz, ou o cardápio veio do aparelho). No servidor (montagem da página): não. */
export function useSemInternet(): boolean {
  return useSyncExternalStore(assinar, agora, () => false);
}
