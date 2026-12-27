/** Sugestões ao cliente nunca trazem sobremesa (decisão do responsável, adendo de 26/12/2026 da 0066). Sem banco. */
import { describe, expect, it } from "vitest";
import { ehCategoriaDeSobremesa, sugestoesSemSobremesa } from "../src/sugestoes-comum";

describe("categoria de sobremesa", () => {
  it.each(["Sobremesas", "SOBREMESA", "Doces", "Doces da casa", "Bolos", "Tortas", "Fatias de torta"])("%s é de sobremesa", (nome) => {
    expect(ehCategoriaDeSobremesa(nome)).toBe(true);
  });

  it.each(["Hambúrgueres", "Almoço", "Porções", "Cafeteria", "Bebidas", "Sucos", "Salgados", ""])("%s não é de sobremesa", (nome) => {
    expect(ehCategoriaDeSobremesa(nome)).toBe(false);
  });
});

describe("sugestões sem sobremesa", () => {
  const categoria: Record<string, string> = { b: "Bebidas", d: "Sobremesas", p: "Porções", t: "Tortas" };
  const s = (id: number, cat: string) => ({ id, cat });
  const nomeDa = (x: { cat: string }) => categoria[x.cat];

  it("tira a sobremesa mesmo quando ela é a mais pedida junto, e mantém a ordem do resto", () => {
    const maisPedidosJuntos = [s(40, "d"), s(50, "b"), s(41, "t"), s(21, "p"), s(53, "b")];
    expect(sugestoesSemSobremesa(maisPedidosJuntos, nomeDa).map((x) => x.id)).toEqual([50, 21, 53]);
  });

  it("só sobremesas: nenhuma sugestão", () => {
    expect(sugestoesSemSobremesa([s(40, "d"), s(41, "t")], nomeDa)).toEqual([]);
  });

  it("sem a categoria conhecida, não sugere (na dúvida, não sugerir)", () => {
    expect(sugestoesSemSobremesa([s(1, "?"), s(50, "b")], nomeDa).map((x) => x.id)).toEqual([50]);
    expect(sugestoesSemSobremesa([s(1, "b")], () => null)).toEqual([]);
  });

  it("não muda a lista recebida", () => {
    const lista = [s(40, "d"), s(50, "b")];
    sugestoesSemSobremesa(lista, nomeDa);
    expect(lista.map((x) => x.id)).toEqual([40, 50]);
  });
});
