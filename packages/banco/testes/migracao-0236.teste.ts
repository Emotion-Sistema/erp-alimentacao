/**
 * Migração 0236 (os leves da revisão do PR 810: o nome do celular da mesa; decisão 0059, adendo S8f), com o executor de
 * verdade, num banco só deste arquivo, apagado no fim: a ida troca as duas funções do nome da 0228; a volta devolve EXATAMENTE as
 * da 0228; ida de novo. O que elas recusam está em packages/dominio/testes/loja-mesa-um-celular-por-vez.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0236");

const funcoes = async () =>
  (
    await q<{ f: string }>(
      `SELECT p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) AS f FROM pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' ORDER BY 1`,
    )
  ).map((x) => x.f);
const compara = async (nome: string) => (await q<{ n: string }>("SELECT loja_mesa_nome_para_comparar($1) AS n", [nome]))[0]!.n;

describe("migração 0236: os leves do nome do celular da mesa", () => {
  it("ida, volta exata e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await funcoes();
    expect(await compara("Ana\uFE0F")).toBe("ana\uFE0F");
    await ida();
    expect(await compara("Ana\uFE0F")).toBe("ana");
    expect((await q<{ v: boolean }>("SELECT loja_mesa_tem_invisivel($1) AS v", ["Ana\u3000\u200DPaula"]))[0]!.v).toBe(true);
    expect(await reverterUltima(URL, calado)).toBe("0236");
    expect(await funcoes()).toEqual(antes);
    await ida();
    expect(await compara("Ana\uFE0F")).toBe("ana");
  });
});
