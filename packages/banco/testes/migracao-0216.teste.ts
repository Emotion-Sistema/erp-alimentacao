/**
 * Migração 0216 (Segurança S7b: a loja pública só grava a reposição que a baixa do próprio pedido online pede, com a conta do
 * banco e os eventos certos; decisão 0059, adendo S7b), com o executor de verdade, num banco só deste arquivo, apagado no fim: a
 * ida cria as funções (SECURITY DEFINER, com o caminho de busca fixo, ninguém executa direto) e os três gatilhos (só para o papel
 * da loja; o do fim da transação adiado); a volta devolve EXATAMENTE os gatilhos e as funções de antes, sem tocar em dado; ida de
 * novo. O que os gatilhos recusam está em packages/dominio/testes/loja-reposicao-pela-baixa.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0216");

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
const doS7b = async () =>
  (
    await q<{ g: string }>(
      `SELECT pg_get_triggerdef(oid) AS g FROM pg_trigger
       WHERE tgname IN ('loja_reposicao_evento_confere', 'loja_reposicao_estado_confere', 'loja_estoque_no_fim_reposicao') ORDER BY 1`,
    )
  ).map((x) => x.g);
const FUNCOES = ["loja_baixa_avaliou_reposicao", "loja_reposicao_da_baixa", "loja_reposicao_da_conta", "loja_reposicao_estado_confere", "loja_reposicao_evento_confere", "loja_reposicao_gravidade"];
const funcoes = async () =>
  q<{ f: string; definer: boolean; caminho: string | null; publico: boolean }>(
    `SELECT p.proname AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho, has_function_privilege('public', p.oid, 'EXECUTE') AS publico
     FROM pg_proc p WHERE p.proname = ANY ($1) ORDER BY 1`,
    [FUNCOES],
  );

describe("migração 0216: a loja só grava a reposição da própria baixa", () => {
  it("ida, volta exata e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await catalogo();
    expect(await doS7b()).toEqual([]);
    await ida();
    expect(await doS7b()).toEqual([
      "CREATE CONSTRAINT TRIGGER loja_estoque_no_fim_reposicao AFTER INSERT ON public.estoque_movimento_linha DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN ((CURRENT_USER = 'erp_loja'::name)) EXECUTE FUNCTION loja_baixa_avaliou_reposicao()",
      "CREATE TRIGGER loja_reposicao_estado_confere BEFORE INSERT OR UPDATE ON public.estoque_reposicao_estado FOR EACH ROW WHEN ((CURRENT_USER = 'erp_loja'::name)) EXECUTE FUNCTION loja_reposicao_estado_confere()",
      "CREATE TRIGGER loja_reposicao_evento_confere BEFORE INSERT ON public.estoque_reposicao_evento FOR EACH ROW WHEN ((CURRENT_USER = 'erp_loja'::name)) EXECUTE FUNCTION loja_reposicao_evento_confere()",
    ]);
    expect(await funcoes()).toEqual(FUNCOES.map((f) => ({ f, definer: true, caminho: "search_path=pg_catalog, public, pg_temp", publico: false })));
    expect(await reverterUltima(URL, calado)).toBe("0216");
    expect(await catalogo()).toEqual(antes);
    await ida();
    expect(await doS7b()).toHaveLength(3);
  });
});
