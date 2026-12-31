/**
 * Migração 0227 (Segurança S8e: a loja pública só grava em nome do cliente da sessão ou do link do pedido, nesta transação;
 * decisão 0059, adendo S8e), com o executor de verdade, num banco só deste arquivo, apagado no fim: a ida cria a função
 * (SECURITY DEFINER, com o caminho de busca fixo, ninguém executa direto) e os cinco gatilhos (só para o papel da loja); a
 * volta devolve EXATAMENTE os gatilhos e as funções de antes, sem tocar em dado; ida de novo. O que os gatilhos recusam está
 * em packages/dominio/testes/loja-em-nome-do-proprio-cliente.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0227");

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
const doS8e = async () =>
  (
    await q<{ g: string }>(
      `SELECT pg_get_triggerdef(oid) AS g FROM pg_trigger WHERE tgname = 'loja_em_nome_do_proprio_cliente' ORDER BY 1`,
    )
  ).map((x) => x.g);
const funcao = async () =>
  q<{ f: string; definer: boolean; caminho: string | null; publico: boolean }>(
    `SELECT p.proname AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho, has_function_privilege('public', p.oid, 'EXECUTE') AS publico
     FROM pg_proc p WHERE p.proname = 'loja_em_nome_do_proprio_cliente'`,
  );

describe("migração 0227: a loja só grava em nome do próprio cliente", () => {
  it("ida, volta exata e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await catalogo();
    expect(await doS8e()).toEqual([]);
    await ida();
    expect(await doS8e()).toEqual(
      [
        "cliente_aceite",
        "cliente_convenio_pedido",
        "cliente_evento",
        "clube_ofertas_inscricao_fim",
        "loja_aviso_inscricao_fim",
      ].map(
        (t) =>
          `CREATE TRIGGER loja_em_nome_do_proprio_cliente BEFORE INSERT ON public.${t} FOR EACH ROW WHEN ((CURRENT_USER = 'erp_loja'::name)) EXECUTE FUNCTION loja_em_nome_do_proprio_cliente()`,
      ),
    );
    // A inscrição das ofertas (B1 da revisão do PR 797), antes do gatilho do dono (ordem alfabética).
    expect((await q<{ g: string }>("SELECT pg_get_triggerdef(oid) AS g FROM pg_trigger WHERE tgname = 'clube_ofertas_inscricao_a_loja_em_nome'")).map((x) => x.g)).toEqual([
      "CREATE TRIGGER clube_ofertas_inscricao_a_loja_em_nome BEFORE INSERT ON public.clube_ofertas_inscricao FOR EACH ROW WHEN ((CURRENT_USER = 'erp_loja'::name)) EXECUTE FUNCTION loja_em_nome_do_proprio_cliente()",
    ]);
    // A entrada no Clube exige a sessão da conta (B1 da revisão do PR 797); a sessão desta transação, numa função do dono.
    expect((await q<{ s: string }>("SELECT prosrc AS s FROM pg_proc WHERE proname = 'clube_entrada_conferir'"))[0]!.s).toContain("loja_sessao_da_conta_nesta_transacao(p_conta) IS NULL");
    expect(await q("SELECT prosecdef AS d, has_function_privilege('public', oid, 'EXECUTE') AS p FROM pg_proc WHERE proname = 'loja_sessao_da_conta_nesta_transacao'")).toEqual([{ d: false, p: false }]);
    expect(await funcao()).toEqual([
      {
        f: "loja_em_nome_do_proprio_cliente",
        definer: true,
        caminho: "search_path=pg_catalog, public, pg_temp",
        publico: false,
      },
    ]);
    expect(await reverterUltima(URL, calado)).toBe("0227");
    expect(await catalogo()).toEqual(antes);
    await ida();
    expect(await doS8e()).toHaveLength(5);
  });
});
