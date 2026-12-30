/**
 * Migração 0215 (Segurança S7a: a loja pública só muda a cobrança do próprio cliente, com o link do pedido dele nesta
 * transação, e só encerra o pedido sem cobrança aberta; decisão 0059, adendo S7a), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim: a ida cria as funções (SECURITY DEFINER, com o caminho de busca fixo, ninguém executa direto)
 * e os gatilhos (só para o papel da loja); a volta devolve EXATAMENTE os gatilhos e as funções de antes, sem tocar em dado; ida
 * de novo. O que os gatilhos recusam está em packages/dominio/testes/loja-cobranca-so-do-proprio.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0215");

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
const doS7a = async () =>
  (await q<{ g: string }>(`SELECT pg_get_triggerdef(oid) AS g FROM pg_trigger WHERE tgname IN ('loja_pagamento_so_do_proprio_link', 'loja_pedido_link_so_para_o_proprio', 'loja_pedido_fim_sem_cobranca_aberta') ORDER BY 1`)).map((x) => x.g);
const funcao = async () =>
  q<{ f: string; definer: boolean; caminho: string | null; publico: boolean }>(
    `SELECT p.proname AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho, has_function_privilege('public', p.oid, 'EXECUTE') AS publico
     FROM pg_proc p WHERE p.proname IN ('loja_cobranca_so_do_proprio_link', 'loja_fim_sem_cobranca_aberta', 'loja_link_so_do_proprio') ORDER BY 1`,
  );

describe("migração 0215: a loja só muda a cobrança do próprio cliente", () => {
  it("ida, volta exata e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await catalogo();
    expect(await doS7a()).toEqual([]);
    await ida();
    expect(await doS7a()).toEqual([
      "CREATE TRIGGER loja_pagamento_so_do_proprio_link BEFORE UPDATE ON public.loja_pagamento FOR EACH ROW WHEN ((CURRENT_USER = 'erp_loja'::name)) EXECUTE FUNCTION loja_cobranca_so_do_proprio_link()",
      "CREATE TRIGGER loja_pedido_fim_sem_cobranca_aberta BEFORE INSERT ON public.pedido_fim FOR EACH ROW WHEN ((CURRENT_USER = 'erp_loja'::name)) EXECUTE FUNCTION loja_fim_sem_cobranca_aberta()",
      "CREATE TRIGGER loja_pedido_link_so_para_o_proprio BEFORE INSERT ON public.loja_pedido_link FOR EACH ROW WHEN ((CURRENT_USER = 'erp_loja'::name)) EXECUTE FUNCTION loja_link_so_do_proprio()",
    ]);
    expect(await funcao()).toEqual(
      ["loja_cobranca_so_do_proprio_link", "loja_fim_sem_cobranca_aberta", "loja_link_so_do_proprio"].map((f) => ({ f, definer: true, caminho: "search_path=pg_catalog, public, pg_temp", publico: false })),
    );
    expect(await reverterUltima(URL, calado)).toBe("0215");
    expect(await catalogo()).toEqual(antes);
    await ida();
    expect(await doS7a()).toHaveLength(3);
  });
});
