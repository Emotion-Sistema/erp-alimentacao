/**
 * Migração 0221 (Segurança S8a: a loja pública só grava "para quem" nos itens do pedido que ela grava nesta transação; decisão
 * 0059, adendo S8a), com o executor de verdade, num banco só deste arquivo, apagado no fim: a ida cria a função (SECURITY
 * DEFINER, com o caminho de busca fixo, ninguém executa direto) e o gatilho (só para o papel da loja); a volta devolve EXATAMENTE
 * os gatilhos e as funções de antes, sem tocar em dado; ida de novo. O que o gatilho recusa está em
 * packages/dominio/testes/clube-alergias.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0221");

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
const doS8a = async () => (await q<{ g: string }>(`SELECT pg_get_triggerdef(oid) AS g FROM pg_trigger WHERE tgname = 'pedido_item_para_quem_so_do_proprio'`)).map((x) => x.g);
const funcao = async () =>
  q<{ f: string; definer: boolean; caminho: string | null; publico: boolean }>(
    `SELECT p.proname AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho, has_function_privilege('public', p.oid, 'EXECUTE') AS publico
     FROM pg_proc p WHERE p.proname = 'loja_para_quem_so_do_proprio'`,
  );

describe("migração 0221: a loja só marca 'para quem' no próprio pedido", () => {
  it("ida, volta exata e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await catalogo();
    expect(await doS8a()).toEqual([]);
    await ida();
    expect(await doS8a()).toEqual([
      "CREATE TRIGGER pedido_item_para_quem_so_do_proprio BEFORE INSERT ON public.pedido_item_para_quem FOR EACH ROW WHEN ((CURRENT_USER = 'erp_loja'::name)) EXECUTE FUNCTION loja_para_quem_so_do_proprio()",
    ]);
    expect(await funcao()).toEqual([{ f: "loja_para_quem_so_do_proprio", definer: true, caminho: "search_path=pg_catalog, public, pg_temp", publico: false }]);
    expect(await reverterUltima(URL, calado)).toBe("0221");
    expect(await catalogo()).toEqual(antes);
    await ida();
    expect(await doS8a()).toHaveLength(1);
  });
});
