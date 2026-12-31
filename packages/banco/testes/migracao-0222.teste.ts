/**
 * Migração 0222 (Segurança S8b: a loja pública só encerra vínculo do próprio cliente, o da sessão da conta nesta transação;
 * decisão 0059, adendo S8b), com o executor de verdade, num banco só deste arquivo, apagado no fim: a ida cria a função
 * (SECURITY DEFINER, com o caminho de busca fixo, ninguém executa direto) e os quatro gatilhos (só para o papel da loja); a volta
 * devolve EXATAMENTE os gatilhos e as funções de antes, sem tocar em dado; ida de novo. O que os gatilhos recusam está em
 * packages/dominio/testes/loja-vinculo-so-do-proprio.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0222");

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
const doS8b = async () => (await q<{ g: string }>(`SELECT pg_get_triggerdef(oid) AS g FROM pg_trigger WHERE tgname = 'loja_vinculo_so_do_proprio' ORDER BY 1`)).map((x) => x.g);
const funcao = async () =>
  q<{ f: string; definer: boolean; caminho: string | null; publico: boolean }>(
    `SELECT p.proname AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho, has_function_privilege('public', p.oid, 'EXECUTE') AS publico
     FROM pg_proc p WHERE p.proname = 'loja_vinculo_so_do_proprio'`,
  );

describe("migração 0222: a loja só encerra vínculo do próprio cliente", () => {
  it("ida, volta exata e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await catalogo();
    expect(await doS8b()).toEqual([]);
    await ida();
    expect(await doS8b()).toEqual(
      ["cliente_conta_fim", "cliente_convenio_fim", "cliente_funcionario_fim", "clube_membro_fim"].map(
        (t) => `CREATE TRIGGER loja_vinculo_so_do_proprio BEFORE INSERT ON public.${t} FOR EACH ROW WHEN ((CURRENT_USER = 'erp_loja'::name)) EXECUTE FUNCTION loja_vinculo_so_do_proprio()`,
      ),
    );
    expect(await funcao()).toEqual([{ f: "loja_vinculo_so_do_proprio", definer: true, caminho: "search_path=pg_catalog, public, pg_temp", publico: false }]);
    expect(await reverterUltima(URL, calado)).toBe("0222");
    expect(await catalogo()).toEqual(antes);
    await ida();
    expect(await doS8b()).toHaveLength(4);
  });
});
