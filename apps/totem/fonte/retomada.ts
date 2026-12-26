/**
 * A cobrança que está na tela, guardada no aparelho: se a página recarregar ou o totem reiniciar com o Pix aberto, quem pagou
 * ainda vê a senha (faxina, defeito 11). Só a referência da cobrança e se é comer aqui ou levar; nada da pessoa nem do pedido.
 * Some quando a cobrança acaba e o cliente já viu o fim dela. É só da fonte real (fora de `tipos.ts`, que é comum às duas).
 */
import type { CobrancaPix, ModoDeComer, SituacaoDoPagamento } from "./tipos";

export type Retomada = { modo: ModoDeComer; cobranca: CobrancaPix } | { modo: ModoDeComer; fim: Extract<SituacaoDoPagamento, { estado: "pago" | "devolvido" }> };

export interface RetomaCobranca {
  /** O QR desta cobrança apareceu na tela: guarda a referência no aparelho. */
  mostrada(cobrancaId: string, modo: ModoDeComer): void;
  /**
   * Primeiro acerta o "Pagar" cuja resposta se perdeu: acha a cobrança pela chave e a cancela (o QR dela nunca apareceu). Depois,
   * a cobrança que ficou de antes: aberta (volta para a tela do Pix), paga ou devolvida (mostra o fim), ou nenhuma.
   */
  retomar(): Promise<Retomada | null>;
  /** O cliente já viu a senha ou a devolução: esquece. */
  terminou(): void;
}

/** O que fica no aparelho: a cobrança na tela e, à parte, a chave do "Pagar" que ainda não teve resposta. */
export type Guardada = { cobrancaId: string; modo: ModoDeComer };
export type Gaveta = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const NOME = "erp_totem_cobranca";
const NOME_DA_CHAVE = "erp_totem_pagando";

/** O armazenamento do navegador do totem (nulo fora dele, ou bloqueado). */
export function gavetaDoNavegador(): Gaveta | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Lê e grava no aparelho; sem armazenamento (ou com ele cheio ou bloqueado), vale só a memória. */
export function criarGaveta(gaveta: Gaveta | null) {
  let atual: Guardada | null = ler();
  let pagando: string | null = lerChave();
  function gravar(nome: string, valor: string | null) {
    try {
      if (valor) gaveta?.setItem(nome, valor);
      else gaveta?.removeItem(nome);
    } catch {
      // Sem armazenamento: vale a memória.
    }
  }
  function lerChave(): string | null {
    try {
      const c = gaveta?.getItem(NOME_DA_CHAVE);
      return c && /^[A-Za-z0-9_-]{20,100}$/.test(c) ? c : null;
    } catch {
      return null;
    }
  }
  function ler(): Guardada | null {
    try {
      const g = JSON.parse(gaveta?.getItem(NOME) ?? "null") as Partial<Guardada> | null;
      return g && /^\d{1,10}$/.test(g.cobrancaId ?? "") && (g.modo === "aqui" || g.modo === "levar") ? { cobrancaId: g.cobrancaId!, modo: g.modo } : null;
    } catch {
      return null;
    }
  }
  return {
    get atual() {
      return atual;
    },
    guardar(g: Guardada | null) {
      atual = g;
      gravar(NOME, g && JSON.stringify(g));
    },
    get pagando() {
      return pagando;
    },
    guardarPagando(chave: string | null) {
      pagando = chave;
      gravar(NOME_DA_CHAVE, chave);
    },
  };
}
