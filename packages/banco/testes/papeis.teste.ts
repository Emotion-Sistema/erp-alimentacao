/**
 * O papeis.ts usa o banco da URL_ADMIN (E24, decisão 0050) e recusa os bancos de sistema do PostgreSQL.
 */
import { describe, expect, it } from "vitest";
import { nomeDoBancoDosPapeis } from "../src/papeis-regras";

describe("banco dos papéis e das migrações", () => {
  it("aceita o banco do ERP (homologação e treino)", () => {
    expect(nomeDoBancoDosPapeis("postgres://postgres:x@banco:5432/erp")).toBe("erp");
    expect(nomeDoBancoDosPapeis("postgres://postgres:x@banco-treino:5432/erp_treino")).toBe("erp_treino");
  });

  it("recusa postgres, template0, template1 e qualquer template*, e a URL sem banco", () => {
    for (const nome of ["postgres", "template0", "template1", "Template_meu"])
      expect(() => nomeDoBancoDosPapeis(`postgres://postgres:x@banco:5432/${nome}`), nome).toThrow(/banco de sistema/);
    expect(() => nomeDoBancoDosPapeis("postgres://postgres:x@banco:5432/")).toThrow(/sem o nome do banco/);
    expect(() => nomeDoBancoDosPapeis("não é url")).toThrow(/inválida/);
  });
});
