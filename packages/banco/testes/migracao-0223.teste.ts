/**
 * Migração 0223 (Segurança S8c: a loja pública só grava o evento do próprio celular na mesa, com o segredo dele nesta
 * transação; decisão 0059, adendo S8c), com o executor de verdade, num banco só deste arquivo, apagado no fim: a ida cria as
 * funções (SECURITY DEFINER, com o caminho de busca fixo, ninguém executa direto) e os gatilhos (só para o papel da loja); a volta
 * devolve EXATAMENTE os gatilhos e as funções de antes, sem tocar em dado; ida de novo. O que os gatilhos recusam está em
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
      `SELECT pg_get_triggerdef(oid) AS g FROM pg_trigger WHERE tgname IN ('mesa_sessao_evento_so_do_celular', 'pedido_item_vem_do_proprio_celular') ORDER BY 1`,
    )
  ).map((x) => x.g);
const funcao = async () =>
  q<{ f: string; definer: boolean; caminho: string | null; publico: boolean }>(
    `SELECT p.proname AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho, has_function_privilege('public', p.oid, 'EXECUTE') AS publico
     FROM pg_proc p WHERE p.proname IN ('loja_mesa_item_so_do_dono', 'loja_mesa_so_com_o_segredo') ORDER BY 1`,
  );

describe("migração 0223: a loja só grava o evento do próprio celular na mesa", () => {
  it("ida, volta exata e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await catalogo();
    expect(await doS8c()).toEqual([]);
    await ida();
    expect(await doS8c()).toEqual([
      "CREATE TRIGGER mesa_sessao_evento_so_do_celular BEFORE INSERT ON public.mesa_sessao_evento FOR EACH ROW WHEN ((CURRENT_USER = 'erp_loja'::name)) EXECUTE FUNCTION loja_mesa_so_com_o_segredo()",
      "CREATE TRIGGER pedido_item_vem_do_proprio_celular BEFORE INSERT OR UPDATE ON public.pedido_item FOR EACH ROW WHEN ((CURRENT_USER = 'erp_loja'::name)) EXECUTE FUNCTION loja_mesa_item_so_do_dono()",
    ]);
    expect(await funcao()).toEqual(
      ["loja_mesa_item_so_do_dono", "loja_mesa_so_com_o_segredo"].map((f) => ({ f, definer: true, caminho: "search_path=pg_catalog, public, pg_temp", publico: false })),
    );
    expect(await reverterUltima(URL, calado)).toBe("0223");
    expect(await catalogo()).toEqual(antes);
    await ida();
    expect(await doS8c()).toHaveLength(2);
  });
});
