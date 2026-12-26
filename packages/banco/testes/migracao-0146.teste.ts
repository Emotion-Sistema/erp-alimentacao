/**
 * Migração 0146 (Clube E-MOTION: a linha da troca só com a saída dos pontos na mesma transação; revisão de segurança de
 * 26/12/2026), com o executor de verdade, num banco só deste arquivo, apagado no fim: ida (a conferência adiada para o fim
 * da transação, de inserção, por linha; a função com o caminho de busca fixo, do dono e sem PUBLIC), volta (nada da 0146 fica;
 * os outros gatilhos da tabela iguais) e ida de novo. A regra em si tem teste nos papéis de verdade
 * (packages/dominio/testes/clube-mesa.teste.ts e clube-premios.teste.ts). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0146");

type Estado = {
  funcao: boolean;
  gatilho: {
    adiavel: boolean;
    adiado: boolean;
    restricao: boolean;
    tipo: number;
  } | null;
  definer: boolean | null;
  caminho: string[] | null;
  publico: boolean | null;
  outros: string[];
};
const estado = async (): Promise<Estado> => {
  const f = (
    await q<{ f: string | null }>(
      "SELECT to_regprocedure('clube_resgate_item_exige_pontos()')::text AS f",
    )
  )[0]!.f;
  const g = (
    await q<{
      adiavel: boolean;
      adiado: boolean;
      restricao: boolean;
      tipo: number;
    }>(
      `SELECT t.tgdeferrable AS adiavel, t.tginitdeferred AS adiado, t.tgconstraint <> 0 AS restricao, t.tgtype::int AS tipo
       FROM pg_trigger t WHERE t.tgrelid = 'clube_resgate_item'::regclass AND t.tgname = 'clube_resgate_item_exige_pontos'`,
    )
  )[0];
  const p = f
    ? (
        await q<{
          definer: boolean;
          caminho: string[] | null;
          publico: boolean;
        }>(
          `SELECT prosecdef AS definer, proconfig AS caminho, has_function_privilege('public', oid, 'EXECUTE') AS publico
           FROM pg_proc WHERE oid = 'clube_resgate_item_exige_pontos()'::regprocedure`,
        )
      )[0]!
    : null;
  const outros = (
    await q<{ n: string }>(
      "SELECT tgname::text AS n FROM pg_trigger WHERE tgrelid = 'clube_resgate_item'::regclass AND NOT tgisinternal AND tgname <> 'clube_resgate_item_exige_pontos' ORDER BY 1",
    )
  ).map((r) => r.n);
  return {
    funcao: f !== null,
    gatilho: g ?? null,
    definer: p?.definer ?? null,
    caminho: p?.caminho ?? null,
    publico: p?.publico ?? null,
    outros,
  };
};

describe("migração 0146: a linha da troca exige a saída dos pontos", () => {
  it("ida, volta e ida: a conferência adiada (de inserção, por linha) entra e sai; os outros gatilhos da tabela ficam", async () => {
    const sem = await estado();
    expect(sem).toMatchObject({ funcao: false, gatilho: null });
    expect(sem.outros).toEqual(
      expect.arrayContaining([
        "clube_resgate_item_comanda_pelo_app",
        "clube_resgate_item_confere",
        "clube_resgate_item_sem_truncate",
        "clube_resgate_item_so_insercao",
      ]),
    );
    await ida();
    const com = await estado();
    expect(com.funcao).toBe(true);
    // tgtype 5 = por linha (1) + inserção (4), depois (AFTER: sem o bit 2).
    expect(com.gatilho).toEqual({
      adiavel: true,
      adiado: true,
      restricao: true,
      tipo: 5,
    });
    expect(com).toMatchObject({
      definer: true,
      caminho: ["search_path=pg_catalog, public, pg_temp"],
      publico: false,
    });
    expect(com.outros).toEqual(sem.outros);
    expect(await reverterUltima(URL, calado)).toBe("0146");
    expect(await estado()).toEqual(sem);
    await ida();
    expect(await estado()).toEqual(com);
  }, 60_000);
});
