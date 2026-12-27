/**
 * Migração 0169 ("Combina com" do totem com dados reais, A4; decisão 0066, H280 a H285), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim: a ida cria só a função estreita `totem_combina_com` (SECURITY DEFINER, caminho fixo, só o
 * totem executa; devolve só pares de ids e a posição); a volta a tira; ida de novo. A regra (o que está à venda, nunca
 * sobremesa, a opção leve) é testada em packages/dominio/testes/totem-combina.teste.ts. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0169");

const funcao = async () =>
  (
    await q<{ definidora: boolean; caminho: boolean; resultado: string }>(
      `SELECT prosecdef AS definidora, 'search_path=pg_catalog, public, pg_temp' = ANY(proconfig) AS caminho,
         pg_get_function_result(oid) AS resultado FROM pg_proc WHERE proname = 'totem_combina_com'`,
    )
  )[0] ?? null;

describe("migração 0169: Combina com do totem", () => {
  it("ida, volta e ida: só a função estreita, que devolve pares de ids; a volta a tira", { timeout: 120_000 }, async () => {
    expect(await funcao()).toBeNull();
    await ida();
    expect(await funcao()).toEqual({ definidora: true, caminho: true, resultado: "TABLE(produto_id integer, sugestao_id integer, posicao integer)" });
    expect(await reverterUltima(URL, calado)).toBe("0169");
    expect(await funcao()).toBeNull();
    await ida();
    expect(await funcao()).not.toBeNull();
  });

  it("só o totem executa (nem PUBLIC, nem a gestão, nem o worker, nem a loja)", async () => {
    const pode = async (papel: string) => (await q<{ ok: boolean }>("SELECT has_function_privilege($1, 'totem_combina_com(text)', 'EXECUTE') AS ok", [papel]))[0]!.ok;
    expect(await pode("erp_totem")).toBe(true);
    for (const papel of ["public", "erp_app", "erp_worker", "erp_loja", "erp_site"]) expect(await pode(papel), papel).toBe(false);
  });

  it("sem totem pareado com aquele token, nada (nem com pedidos na unidade)", async () => {
    expect(await q("SELECT * FROM totem_combina_com($1)", ["x".repeat(64)])).toEqual([]);
  });
});
