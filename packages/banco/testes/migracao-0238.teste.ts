/**
 * Migração 0238 (Segurança S11b: o worker apaga só o contador de tentativa de mais de 2 dias, só trava o caixa (nunca muda) e
 * confirma a devolução online só pela tarefa dele; decisão 0011, adendo S11b), com o executor de verdade, num banco só deste arquivo, apagado no fim: a ida
 * cria as funções e os gatilhos dos contadores e do caixa (SECURITY DEFINER, com o caminho de busca fixo, ninguém executa direto, só para o
 * worker) e troca a confirmação da devolução (os mesmos donos e permissões); a volta devolve EXATAMENTE os gatilhos e as
 * funções de antes, sem tocar em dado; ida de novo. O que é recusado está em packages/dominio/testes/worker-escritas.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0238");

const catalogo = async () => ({
  gatilhos: (
    await q<{ g: string }>(
      `SELECT c.relname || ':' || t.tgname || ':' || pg_get_triggerdef(t.oid) AS g FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE NOT t.tgisinternal ORDER BY 1`,
    )
  ).map((x) => x.g),
  funcoes: (
    await q<{ f: string }>(
      `SELECT p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') AS f FROM pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' ORDER BY 1`,
    )
  ).map((x) => x.f),
});
const doS11b = async () =>
  (
    await q<{ g: string }>(
      `SELECT pg_get_triggerdef(oid) AS g FROM pg_trigger WHERE tgname IN ('caixa_sessao_do_worker_so_trava', 'limite_tentativa_worker_so_os_velhos') ORDER BY 1`,
    )
  ).map((x) => x.g);
const definicao = async (f: string) =>
  (await q<{ d: string }>(`SELECT pg_get_functiondef($1::regprocedure) AS d`, [f]))[0]!.d;

describe("migração 0238: o worker só apaga o contador velho e só confirma a devolução da tarefa dele", () => {
  it("ida, volta exata e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await catalogo();
    const confirmar = "loja_estorno_confirmar(integer, text, integer, integer, text, integer)";
    expect(await doS11b()).toEqual([]);
    expect(await definicao(confirmar)).not.toMatch(/session_user/);
    await ida();
    expect(await doS11b()).toEqual([
      "CREATE TRIGGER caixa_sessao_do_worker_so_trava BEFORE DELETE OR UPDATE ON public.caixa_sessao FOR EACH ROW WHEN ((CURRENT_USER = 'erp_worker'::name)) EXECUTE FUNCTION worker_caixa_sessao_so_trava()",
      "CREATE TRIGGER limite_tentativa_worker_so_os_velhos BEFORE DELETE ON public.limite_tentativa FOR EACH ROW WHEN ((CURRENT_USER = 'erp_worker'::name)) EXECUTE FUNCTION worker_limite_tentativa_so_os_velhos()",
    ]);
    expect(
      await q(`SELECT p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho, has_function_privilege('public', p.oid, 'EXECUTE') AS publico
        FROM pg_proc p WHERE p.proname IN ('worker_caixa_sessao_so_trava', 'worker_limite_tentativa_so_os_velhos') ORDER BY p.proname`),
    ).toEqual([
      { definer: true, caminho: "search_path=pg_catalog, public, pg_temp", publico: false },
      { definer: true, caminho: "search_path=pg_catalog, public, pg_temp", publico: false },
    ]);
    expect(await definicao(confirmar)).toMatch(/session_user = 'erp_worker'/);
    expect(await reverterUltima(URL, calado)).toBe("0238");
    expect(await catalogo()).toEqual(antes);
    await ida();
    expect(await doS11b()).toHaveLength(2);
  });
});
