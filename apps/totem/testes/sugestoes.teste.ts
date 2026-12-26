/**
 * A cópia da regra "sugestão nunca traz sobremesa" no totem (fonte/sugestoes.ts) é igual à do domínio (adendo de
 * 26/12/2026 da 0066). O totem não importa o domínio (testes/telas.teste.ts); este teste segura as duas juntas.
 */
import * as dominio from "@erp/dominio/sugestoes";
import { describe, expect, it } from "vitest";
import * as totem from "../fonte/sugestoes";

const NOMES = ["Sobremesas", "SOBREMESA", "Doces", "Cafés e doces", "Bolos", "Tortas", "Hambúrgueres", "Almoço", "Porções", "Cafeteria", "Bebidas", "Salgados", ""];

describe("a regra do totem é a do domínio", () => {
  it("as mesmas palavras", () => {
    expect(totem.PALAVRAS_DE_SOBREMESA.source).toBe(dominio.PALAVRAS_DE_SOBREMESA.source);
    expect(totem.PALAVRAS_DE_SOBREMESA.flags).toBe(dominio.PALAVRAS_DE_SOBREMESA.flags);
  });

  it.each(NOMES)("a mesma resposta para %j", (nome) => {
    expect(totem.ehCategoriaDeSobremesa(nome)).toBe(dominio.ehCategoriaDeSobremesa(nome));
  });

  it("a mesma lista filtrada, na mesma ordem", () => {
    const lista = [...NOMES, null, undefined].map((cat, id) => ({ id, cat }));
    const ids = (f: typeof totem.sugestoesSemSobremesa) => f(lista, (x) => x.cat).map((x) => x.id);
    expect(ids(totem.sugestoesSemSobremesa)).toEqual(ids(dominio.sugestoesSemSobremesa));
    expect(ids(totem.sugestoesSemSobremesa).map((i) => lista[i]!.cat)).toEqual(["Hambúrgueres", "Almoço", "Porções", "Cafeteria", "Bebidas", "Salgados", ""]);
  });
});
