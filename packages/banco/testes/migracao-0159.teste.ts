/**
 * Migração 0159 (a regra das 3; decisão 0066, adendo de 26/12/2026), com o executor de verdade, num banco só deste arquivo, apagado
 * no fim: a 0159 volta antes; a ida cria o número da categoria e começa com 3 nas categorias Sobremesa(s); a volta tira; ida de
 * novo. A regra em si tem teste contra os papéis de verdade (packages/dominio/testes/regra-das-3.teste.ts). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0159");

const coluna = async () =>
  (await q<{ c: string | null }>(`SELECT (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'categoria'::regclass AND pg_get_constraintdef(oid) LIKE '%esconder_online_com%') AS c`))[0]!.c;

describe("migração 0159: a regra das 3", () => {
  it("volta e vai de novo: o número da categoria (1 a 99 ou nulo), 3 nas Sobremesas", async () => {
    expect(await coluna()).toBeNull();
    await q(`INSERT INTO categoria (nome, ordem) VALUES ('Sobremesas', 70), ('Sobremesa', 71), ('Sobremesa da casa', 72)`);
    await ida();
    expect(await coluna()).toMatch(/esconder_online_com >= 1.*esconder_online_com <= 99/);
    expect(await q(`SELECT nome, esconder_online_com AS n FROM categoria WHERE nome LIKE 'Sobremesa%' ORDER BY nome`)).toEqual([
      { nome: "Sobremesa", n: 3 },
      { nome: "Sobremesa da casa", n: null },
      { nome: "Sobremesas", n: 3 },
    ]);
    await expect(q(`UPDATE categoria SET esconder_online_com = 0 WHERE nome = 'Sobremesas'`)).rejects.toThrow(/check constraint/);
    expect(await reverterUltima(URL, calado)).toBe("0159");
    expect(await coluna()).toBeNull();
    await ida();
    expect(await coluna()).not.toBeNull();
  });
});
