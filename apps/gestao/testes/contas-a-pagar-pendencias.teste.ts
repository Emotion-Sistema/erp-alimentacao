/**
 * As pendências das contas a pagar (`apps/gestao/app/financeiro/contas-a-pagar/pendencias-das-contas.ts`; revisão do PR 748, B1):
 * guardadas antes de enviar, somem só com 2xx ou 409 da MESMA chave; 401, 5xx e a falta de resposta não apagam; uma por pessoa e
 * por alvo; o pagamento pendente da conta é achado de qualquer parcela; com o `sessionStorage` recusando gravar, a reserva em
 * memória vale; e só as do operador da aba ficam (outro operador que entra apaga as de quem saiu; L3 da revisão do PR 818). Só dados fictícios.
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
  it("guardada antes de enviar; 401, 5xx, sem resposta e 409 sem código não apagam; 2xx e 409 ja_gravado apagam (L1)", () => {
    p.guardar(7, alvoDeLancar, "chave-1", { descricao: "Energia" });
    for (const [status, codigo] of [[0, null], [401, null], [500, null], [502, null], [409, null]] as const) {
      expect(p.responder(7, alvoDeLancar, "chave-1", status, codigo)).toBeNull();
      expect(p.ler(7, alvoDeLancar)?.chave, String(status)).toBe("chave-1");
    }
    expect(p.responder(7, alvoDeLancar, "chave-1", 201)).toBe("entrou");
    expect(p.ler(7, alvoDeLancar)).toBeNull();
    p.guardar(7, alvoDeLancar, "chave-2", { descricao: "Água" });
    expect(p.responder(7, alvoDeLancar, "chave-2", 409, "ja_gravado")).toBe("entrou");
    expect(p.ler(7, alvoDeLancar)).toBeNull();
  });

  it("recusa clara (4xx que não é 401, e o 409 versao_mudou) apaga só com um envio da chave; com dois, fica (L2)", () => {
    p.guardar(7, alvoDePagar(1, 1), "um", { valor: "1,00" });
    expect(p.responder(7, alvoDePagar(1, 1), "um", 400)).toBe("recusada");
    expect(p.ler(7, alvoDePagar(1, 1))).toBeNull();
    p.guardar(7, alvoDePagar(1, 1), "versao", { valor: "1,00" });
    expect(p.responder(7, alvoDePagar(1, 1), "versao", 409, "versao_mudou")).toBe("recusada");
    expect(p.ler(7, alvoDePagar(1, 1))).toBeNull();
    // A taxa do cartão já cadastrada (E30 PR 12): nada entrou, a pendência sai.
    p.guardar(7, "taxas:cadastrar", "taxa", { empresa: "Exemplo" });
    expect(p.responder(7, "taxas:cadastrar", "taxa", 409, "ja_cadastrada")).toBe("recusada");
    expect(p.ler(7, "taxas:cadastrar")).toBeNull();
    // A mesma chave enviada duas vezes: um envio anterior pode ter entrado; a recusa não apaga.
    p.guardar(7, alvoDePagar(1, 1), "dois", { valor: "1,00" });
    p.guardar(7, alvoDePagar(1, 1), "dois", { valor: "1,00" });
    expect(p.responder(7, alvoDePagar(1, 1), "dois", 400)).toBeNull();
    expect(p.ler(7, alvoDePagar(1, 1))?.chave).toBe("dois");
    // Descartar (com confirmação na tela) tira sem perguntar ao servidor.
    p.descartar(7, alvoDePagar(1, 1));
    expect(p.ler(7, alvoDePagar(1, 1))).toBeNull();
  });

  it("a resposta de uma chave velha não apaga a pendência nova; a mesma chave de novo conta mais um envio e fica a hora do primeiro", () => {
    p.guardar(7, alvoDeMudar(3), "velha", { motivo: "a" });
    p.guardar(7, alvoDeMudar(3), "nova", { motivo: "b" });
    expect(p.responder(7, alvoDeMudar(3), "velha", 200)).toBeNull();
    expect(p.ler<{ motivo: string }>(7, alvoDeMudar(3))).toMatchObject({
      chave: "nova",
      campos: { motivo: "b" },
      envios: 1,
    });
    const em = p.ler(7, alvoDeMudar(3))!.em;
    p.guardar(7, alvoDeMudar(3), "nova", { motivo: "b" });
    expect(p.ler(7, alvoDeMudar(3))).toMatchObject({ envios: 2, em });
  });

  it("uma por alvo; o pagamento pendente da conta é achado de qualquer parcela", () => {
    p.guardar(7, alvoDePagar(10, 2), "pg", { valor: "400,00" });
    expect(p.doPagamento(7, 11)).toBeNull();
    expect(p.doPagamento<{ valor: string }>(7, 10)).toMatchObject({
      alvo: "pagar:10:2",
      pendencia: { chave: "pg", campos: { valor: "400,00" } },
    });
    // Conta 1 não confunde com a conta 10.
    expect(p.doPagamento(7, 1)).toBeNull();
  });

  it("só as do operador da aba (L3 da revisão do PR 818): outro operador que entra ou lê apaga as de quem saiu; as próprias ficam", () => {
    p.guardar(7, alvoDePagar(10, 2), "pg", { valor: "400,00" });
    p.guardar(7, alvoDeLancar, "l", { descricao: "Energia" });
    // Ao entrar (a Casca chama): as do 7 saem do sessionStorage, as do 8 ficam.
    p.guardar(8, alvoDeMudar(3), "m", { motivo: "x" });
    expect([...armazenamento.dados.keys()].filter((k) => k.includes(":7:"))).toHaveLength(0);
    expect(p.ler(8, alvoDeMudar(3))?.chave).toBe("m");
    // O 7 volta à aba: ao guardar, as do 8 saem.
    p.guardar(7, alvoDeLancar, "l2", { descricao: "Água" });
    expect([...armazenamento.dados.keys()].filter((k) => k.includes(":8:"))).toHaveLength(0);
    // `limparDeOutros` (a Casca, ao entrar) apaga e conta as de outro operador que estiverem na aba.
    armazenamento.dados.set("erp-contas-a-pagar:8:mudar:4", JSON.stringify({ chave: "m2", campos: {}, em: 1, envios: 1 }));
    expect(p.limparDeOutros(7)).toBe(1);
    expect(p.ler(7, alvoDeLancar)?.chave).toBe("l2");
    // Ler como outro operador (a tela de outra pessoa na mesma aba) também apaga, e não vê nada.
    expect(p.ler(8, alvoDeLancar)).toBeNull();
    expect(p.doPagamento(8, 10)).toBeNull();
    expect(armazenamento.dados.size).toBe(0);
    // Uma chave que não é das pendências não é tocada.
    armazenamento.dados.set("outra-coisa", "1");
    p.limparDeOutros(9);
    expect(armazenamento.dados.get("outra-coisa")).toBe("1");
  });

  it("na reserva em memória (sessionStorage recusando gravar), as de outro operador também saem", () => {
    armazenamento.recusarGravar = true;
    p.guardar(7, alvoDeLancar, "r", { descricao: "Gás" });
    expect(p.ler(7, alvoDeLancar)?.chave).toBe("r");
    expect(p.limparDeOutros(8)).toBe(1);
    expect(p.ler(7, alvoDeLancar)).toBeNull();
  });

  it("com o sessionStorage recusando gravar, a reserva em memória vale (e some com a resposta)", () => {
    armazenamento.recusarGravar = true;
    p.guardar(7, alvoDePagar(5, 1), "r", { valor: "1,00" });
    expect(armazenamento.dados.size).toBe(0);
    expect(p.doPagamento(7, 5)?.pendencia.chave).toBe("r");
    expect(p.ler(7, alvoDePagar(5, 1))?.chave).toBe("r");
    expect(p.responder(7, alvoDePagar(5, 1), "r", 200)).toBe("entrou");
    expect(p.ler(7, alvoDePagar(5, 1))).toBeNull();
  });
});
