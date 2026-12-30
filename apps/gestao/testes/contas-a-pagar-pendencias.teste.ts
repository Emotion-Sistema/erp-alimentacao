/**
 * As pendências das contas a pagar (`apps/gestao/app/financeiro/contas-a-pagar/pendencias-das-contas.ts`; revisão do PR 748, B1):
 * guardadas antes de enviar, somem só com 2xx ou 409 da MESMA chave; 401, 5xx e a falta de resposta não apagam; uma por pessoa e
 * por alvo; o pagamento pendente da conta é achado de qualquer parcela; com o `sessionStorage` recusando gravar, a reserva em
 * memória vale. Só dados fictícios.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  alvoDeLancar,
  alvoDeMudar,
  alvoDePagar,
  esvaziarReservaParaTeste,
  pendenciasDasContas as p,
} from "../app/financeiro/contas-a-pagar/pendencias-das-contas";

class ArmazenamentoDeTeste {
  dados = new Map<string, string>();
  recusarGravar = false;
  get length() {
    return this.dados.size;
  }
  key(i: number) {
    return [...this.dados.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.dados.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (this.recusarGravar)
      throw new DOMException("Cota cheia (teste)", "QuotaExceededError");
    this.dados.set(k, v);
  }
  removeItem(k: string) {
    this.dados.delete(k);
  }
}
let armazenamento: ArmazenamentoDeTeste;
beforeEach(() => {
  armazenamento = new ArmazenamentoDeTeste();
  (globalThis as { sessionStorage?: unknown }).sessionStorage = armazenamento;
  esvaziarReservaParaTeste();
});
afterEach(() => {
  delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
});

describe("pendências das contas a pagar (B1)", () => {
  it("guardada antes de enviar; 401, 5xx e sem resposta não apagam; 2xx e 409 da mesma chave apagam", () => {
    p.guardar(7, alvoDeLancar, "chave-1", { descricao: "Energia" });
    for (const status of [0, 401, 500, 502]) {
      expect(p.responder(7, alvoDeLancar, "chave-1", status)).toBe(false);
      expect(p.ler(7, alvoDeLancar)?.chave, String(status)).toBe("chave-1");
    }
    expect(p.responder(7, alvoDeLancar, "chave-1", 201)).toBe(true);
    expect(p.ler(7, alvoDeLancar)).toBeNull();
    p.guardar(7, alvoDeLancar, "chave-2", { descricao: "Água" });
    expect(p.responder(7, alvoDeLancar, "chave-2", 409)).toBe(true);
    expect(p.ler(7, alvoDeLancar)).toBeNull();
  });

  it("a resposta de uma chave velha não apaga a pendência nova; a mesma chave de novo conta mais um envio e fica a hora do primeiro", () => {
    p.guardar(7, alvoDeMudar(3), "velha", { motivo: "a" });
    p.guardar(7, alvoDeMudar(3), "nova", { motivo: "b" });
    p.responder(7, alvoDeMudar(3), "velha", 200);
    expect(p.ler<{ motivo: string }>(7, alvoDeMudar(3))).toMatchObject({
      chave: "nova",
      campos: { motivo: "b" },
      envios: 1,
    });
    const em = p.ler(7, alvoDeMudar(3))!.em;
    p.guardar(7, alvoDeMudar(3), "nova", { motivo: "b" });
    expect(p.ler(7, alvoDeMudar(3))).toMatchObject({ envios: 2, em });
  });

  it("uma por pessoa e por alvo; o pagamento pendente da conta é achado de qualquer parcela", () => {
    p.guardar(7, alvoDePagar(10, 2), "pg", { valor: "400,00" });
    expect(p.ler(8, alvoDePagar(10, 2))).toBeNull();
    expect(p.doPagamento(8, 10)).toBeNull();
    expect(p.doPagamento(7, 11)).toBeNull();
    expect(p.doPagamento<{ valor: string }>(7, 10)).toMatchObject({
      alvo: "pagar:10:2",
      pendencia: { chave: "pg", campos: { valor: "400,00" } },
    });
    // Conta 1 não confunde com a conta 10.
    expect(p.doPagamento(7, 1)).toBeNull();
  });

  it("com o sessionStorage recusando gravar, a reserva em memória vale (e some com a resposta)", () => {
    armazenamento.recusarGravar = true;
    p.guardar(7, alvoDePagar(5, 1), "r", { valor: "1,00" });
    expect(armazenamento.dados.size).toBe(0);
    expect(p.doPagamento(7, 5)?.pendencia.chave).toBe("r");
    expect(p.ler(7, alvoDePagar(5, 1))?.chave).toBe("r");
    p.responder(7, alvoDePagar(5, 1), "r", 200);
    expect(p.ler(7, alvoDePagar(5, 1))).toBeNull();
  });
});
