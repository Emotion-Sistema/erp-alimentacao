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
  /** A cobrança que ficou de antes: aberta (volta para a tela do Pix), paga ou devolvida (mostra o fim), ou nenhuma. */
  retomar(): Promise<Retomada | null>;
  /** O cliente já viu a senha ou a devolução: esquece. */
  terminou(): void;
}

/** O que fica no aparelho. */
export type Guardada = { cobrancaId: string; modo: ModoDeComer };
export type Gaveta = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const NOME = "erp_totem_cobranca";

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
      try {
        if (g) gaveta?.setItem(NOME, JSON.stringify(g));
        else gaveta?.removeItem(NOME);
      } catch {
        // Sem armazenamento: vale a memória.
      }
    },
  };
}
