import { describe, expect, it } from "vitest";
import type { Montagem } from "../app/contexto";
import { escolher, precoDaMontagem } from "../app/telas/Produto";
import type { GrupoDeOpcoes, ProdutoDoTotem } from "../fonte/tipos";

/** Tocar de novo numa opção já marcada (defeito 14 da faxina): o adicional opcional de "até 1" não saía mais. */
const grupo = (minimo: number, maximo: number): GrupoDeOpcoes => ({
  id: "g",
  nome: "Grupo",
  regra: "",
  minimo,
  maximo,
  definePreco: false,
  padrao: [],
  opcoes: ["a", "b", "c"].map((id) => ({ id, nome: id, precoCentavos: 500, esgotada: false })),
});
/** Toca nas opções, na ordem; devolve o que ficou marcado e o preço (produto de R$ 30,00, cada opção R$ 5,00). */
function tocar(g: GrupoDeOpcoes, ...toques: string[]) {
  const produto = { precoCentavos: 3000, grupos: [g] } as unknown as ProdutoDoTotem;
  const m = toques.reduce((x, id) => escolher(x, g, id), { produto, escolhas: {}, sem: [], observacao: "", quantidade: 1 } as Montagem);
  return [m.escolhas.g, precoDaMontagem(m)];
}

describe("tocar nas opções do produto", () => {
  it("opcional, até 1: marca, troca e desmarca", () => {
    const g = grupo(0, 1);
    expect(tocar(g, "a")).toEqual([["a"], 3500]);
    expect(tocar(g, "a", "b")).toEqual([["b"], 3500]);
    expect(tocar(g, "a", "a")).toEqual([[], 3000]);
    expect(tocar(g, "a", "a", "a")).toEqual([["a"], 3500]);
  });
  it("obrigatório, 1: troca, e tocar de novo não deixa sem escolha", () => {
    expect(tocar(grupo(1, 1), "a", "a")).toEqual([["a"], 3500]);
    expect(tocar(grupo(1, 1), "a", "b")).toEqual([["b"], 3500]);
  });
  it("até 2: marca e desmarca; a terceira não entra", () => {
    expect(tocar(grupo(0, 2), "a", "b", "c")).toEqual([["a", "b"], 4000]);
    expect(tocar(grupo(0, 2), "a", "b", "a")).toEqual([["b"], 3500]);
  });
});
