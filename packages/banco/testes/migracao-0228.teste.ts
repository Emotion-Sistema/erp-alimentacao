/**
 * Migração 0228 (Segurança S8f: a loja pública grava um celular novo na mesa por vez, dentro dos limites
 * da mesa; decisão 0059, adendo S8f), com o executor de verdade, num banco só deste arquivo, apagado no fim: a ida cria a
 * função (SECURITY DEFINER, com o caminho de busca fixo, ninguém executa direto) e o gatilho (só para o papel da loja); a volta
 * devolve EXATAMENTE os gatilhos e as funções de antes, sem tocar em dado; ida de novo. O que o gatilho recusa está em
 * packages/dominio/testes/loja-mesa-um-celular-por-vez.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0228");

const catalogo = async () => ({
  gatilhos: (
    await q<{ g: string }>(
      `SELECT c.relname || ':' || t.tgname || ':' || pg_get_triggerdef(t.oid) AS g FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE NOT t.tgisinternal ORDER BY 1`,
    )
  ).map((x) => x.g),
  funcoes: (
    await q<{ f: string }>(
      `SELECT p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) AS f FROM pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' ORDER BY 1`,
    )
  ).map((x) => x.f),
});
const doS8f = async () =>
  (
    await q<{ g: string }>(
      `SELECT pg_get_triggerdef(oid) AS g FROM pg_trigger WHERE tgname = 'mesa_sessao_um_celular_por_vez' ORDER BY 1`,
    )
  ).map((x) => x.g);
const funcao = async () =>
  q<{ f: string; definer: boolean; caminho: string | null; publico: boolean }>(
    `SELECT p.proname AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho, has_function_privilege('public', p.oid, 'EXECUTE') AS publico
     FROM pg_proc p WHERE p.proname = 'loja_mesa_um_celular_por_vez'`,
  );

describe("migração 0228: a loja grava um celular novo na mesa por vez", () => {
  it("ida, volta exata e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await catalogo();
    expect(await doS8f()).toEqual([]);
    await ida();
    expect(await doS8f()).toEqual([
      "CREATE TRIGGER mesa_sessao_um_celular_por_vez BEFORE INSERT ON public.mesa_sessao FOR EACH ROW WHEN ((CURRENT_USER = 'erp_loja'::name)) EXECUTE FUNCTION loja_mesa_um_celular_por_vez()",
    ]);
    expect(await funcao()).toEqual([
      {
        f: "loja_mesa_um_celular_por_vez",
        definer: true,
        caminho: "search_path=pg_catalog, public, pg_temp",
        publico: false,
      },
    ]);
    expect(await reverterUltima(URL, calado)).toBe("0228");
    expect(await catalogo()).toEqual(antes);
    await ida();
    expect(await doS8f()).toHaveLength(1);
  });
});
