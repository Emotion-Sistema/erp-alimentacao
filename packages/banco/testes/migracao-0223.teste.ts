/**
 * Migração 0223 (Segurança S8c: a loja pública só grava o evento do próprio celular na mesa, com o segredo dele nesta
 * transação; decisão 0059, adendo S8c), com o executor de verdade, num banco só deste arquivo, apagado no fim: a ida cria a
 * função (SECURITY DEFINER, com o caminho de busca fixo, ninguém executa direto) e o gatilho (só para o papel da loja); a volta
 * devolve EXATAMENTE os gatilhos e as funções de antes, sem tocar em dado; ida de novo. O que o gatilho recusa está em
 * packages/dominio/testes/loja-mesa-so-com-o-segredo.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0223");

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
const doS8c = async () =>
  (
    await q<{ g: string }>(
      `SELECT pg_get_triggerdef(oid) AS g FROM pg_trigger WHERE tgname = 'mesa_sessao_evento_so_do_celular'`,
    )
  ).map((x) => x.g);
const funcao = async () =>
  q<{ f: string; definer: boolean; caminho: string | null; publico: boolean }>(
    `SELECT p.proname AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho, has_function_privilege('public', p.oid, 'EXECUTE') AS publico
     FROM pg_proc p WHERE p.proname = 'loja_mesa_so_com_o_segredo'`,
  );

describe("migração 0223: a loja só grava o evento do próprio celular na mesa", () => {
  it("ida, volta exata e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await catalogo();
    expect(await doS8c()).toEqual([]);
    await ida();
    expect(await doS8c()).toEqual([
      "CREATE TRIGGER mesa_sessao_evento_so_do_celular BEFORE INSERT ON public.mesa_sessao_evento FOR EACH ROW WHEN ((CURRENT_USER = 'erp_loja'::name)) EXECUTE FUNCTION loja_mesa_so_com_o_segredo()",
    ]);
    expect(await funcao()).toEqual([
      {
        f: "loja_mesa_so_com_o_segredo",
        definer: true,
        caminho: "search_path=pg_catalog, public, pg_temp",
        publico: false,
      },
    ]);
    expect(await reverterUltima(URL, calado)).toBe("0223");
    expect(await catalogo()).toEqual(antes);
    await ida();
    expect(await doS8c()).toHaveLength(1);
  });
});
