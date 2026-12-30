/**
 * As pendências da tela do caixa (`apps/gestao/app/caixa/pendencias-do-caixa.ts`) quando o `sessionStorage` deixa ler mas
 * recusa gravar (cota cheia, modo privado): a pendência fica na reserva em memória e a leitura a encontra (revisão do PR 732).
 * Só dados fictícios.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { esvaziarReservaParaTeste, pendencias, type Pendencia } from "../app/caixa/pendencias-do-caixa";

/** Um `sessionStorage` de mentira: guarda em memória; com `recusarGravar`, o setItem lança como o navegador com a cota cheia. */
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
    if (this.recusarGravar) throw new DOMException("Cota cheia (teste)", "QuotaExceededError");
    this.dados.set(k, v);
  }
  removeItem(k: string) {
    this.dados.delete(k);
  }
}

const pendencia = (chave: string): Pendencia => ({
  chave,
  conteudo: JSON.stringify(["suprimento", 5000, "Troco", ""]),
  valor: "50,00",
  motivo: "Troco",
  envelope: "",
  centavos: 5000,
  em: 0,
  envios: 1,
});

let armazenamento: ArmazenamentoDeTeste;
beforeEach(() => {
  armazenamento = new ArmazenamentoDeTeste();
  (globalThis as { sessionStorage?: unknown }).sessionStorage = armazenamento;
  esvaziarReservaParaTeste();
});
afterEach(() => {
  delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
});

describe("pendências do caixa: o sessionStorage lê mas recusa gravar", () => {
  it("sem nada guardado no sessionStorage, a leitura acha a pendência na reserva em memória", () => {
    armazenamento.recusarGravar = true;
    pendencias.gravar("suprimento", pendencia("caixa-suprimento-a"), 7, 3);
    expect(armazenamento.dados.size).toBe(0);
    expect(pendencias.ler("suprimento", 7)?.chave).toBe("caixa-suprimento-a");
    // A outra do mesmo turno continua vazia; outro turno não vê.
    expect(pendencias.ler("sangria", 7)).toBeNull();
    expect(pendencias.ler("suprimento", 8)).toBeNull();
    // Apagar (a resposta do servidor) também vale na reserva.
    pendencias.gravar("suprimento", null, 7, 3);
    expect(pendencias.ler("suprimento", 7)).toBeNull();
  });

  it("a cópia velha que estava no sessionStorage sai quando a gravação nova é recusada (a leitura acha a da reserva)", () => {
    pendencias.gravar("suprimento", pendencia("caixa-suprimento-velha"), 7, 3);
    expect(armazenamento.dados.size).toBe(1);
    armazenamento.recusarGravar = true;
    pendencias.gravar("sangria", { ...pendencia("caixa-sangria-nova"), conteudo: JSON.stringify(["sangria", 5000, "Gaveta", "A1"]) }, 7, 3);
    expect(pendencias.ler("sangria", 7)?.chave).toBe("caixa-sangria-nova");
    // A do suprimento veio junto (ler, mudar, gravar): continua na reserva.
    expect(pendencias.ler("suprimento", 7)?.chave).toBe("caixa-suprimento-velha");
  });

  it("quando o sessionStorage volta a gravar, a reserva sai (e não volta a aparecer depois)", () => {
    armazenamento.recusarGravar = true;
    pendencias.gravar("suprimento", pendencia("caixa-suprimento-a"), 7, 3);
    armazenamento.recusarGravar = false;
    pendencias.gravar("suprimento", null, 7, 3);
    expect(pendencias.ler("suprimento", 7)).toBeNull();
    expect(armazenamento.dados.size).toBe(0);
  });

  it("descartar os turnos fechados do operador limpa também a reserva, e não mexe na de outro operador", () => {
    armazenamento.recusarGravar = true;
    pendencias.gravar("suprimento", pendencia("caixa-suprimento-de-a"), 7, 3);
    pendencias.gravar("suprimento", pendencia("caixa-suprimento-de-b"), 9, 4);
    pendencias.descartarFechados(3, 11);
    expect(pendencias.ler("suprimento", 7)).toBeNull();
    expect(pendencias.ler("suprimento", 9)?.chave).toBe("caixa-suprimento-de-b");
  });
});
