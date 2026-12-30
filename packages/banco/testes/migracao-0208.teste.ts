/**
 * Migração 0208 (Segurança S4: a loja pública só mexe no estoque na baixa e na reserva do próprio pedido online; decisão 0059,
 * adendo S4), com o executor de verdade, num banco só deste arquivo, apagado no fim: a ida cria as funções (SECURITY DEFINER,
 * com o caminho de busca fixo, ninguém executa direto) e os gatilhos (na hora e no fim da transação, só para o papel da loja); a
 * volta devolve EXATAMENTE os gatilhos e as funções de antes, sem tocar em dado; ida de novo. O que os gatilhos recusam está em
 * packages/dominio/testes/loja-estoque-so-da-propria-baixa.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0208");

/** Todos os gatilhos e todas as funções do esquema (para a volta exata). */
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
const daS4 = async () =>
  (
    await q<{ g: string }>(
      `SELECT c.relname || ':' || t.tgname || ':' || CASE WHEN t.tgdeferrable AND t.tginitdeferred THEN 'no_fim' ELSE 'na_hora' END AS g
       FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE t.tgname IN ('loja_estoque_na_hora', 'loja_estoque_no_fim') ORDER BY 1`,
    )
  ).map((x) => x.g);
const FUNCOES = ["loja_baixa_desta_transacao", "loja_estoque_na_hora", "loja_estoque_no_fim", "loja_pedido_e_da_loja", "loja_rodada_da_chave"];
const funcoes = async () =>
  q<{ f: string; definer: boolean; caminho: string | null; publico: boolean }>(
    `SELECT p.proname AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho,
       has_function_privilege('public', p.oid, 'EXECUTE') AS publico FROM pg_proc p WHERE p.proname = ANY($1) ORDER BY 1`,
    [FUNCOES],
  );

describe("migração 0208: a loja só mexe no estoque na baixa e na reserva do próprio pedido online", () => {
  it("ida, volta exata e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await catalogo();
    expect(await daS4()).toEqual([]);
    await ida();
    expect(await daS4()).toEqual([
      "estoque_item:loja_estoque_na_hora:na_hora",
      "estoque_movimento:loja_estoque_na_hora:na_hora",
      "estoque_movimento:loja_estoque_no_fim:no_fim",
      "estoque_movimento_item:loja_estoque_na_hora:na_hora",
      "estoque_movimento_linha:loja_estoque_na_hora:na_hora",
      "estoque_movimento_linha:loja_estoque_no_fim:no_fim",
      "estoque_reserva:loja_estoque_na_hora:na_hora",
      "estoque_reserva:loja_estoque_no_fim:no_fim",
      "estoque_reserva_fim:loja_estoque_na_hora:na_hora",
      "estoque_reserva_fim:loja_estoque_no_fim:no_fim",
      "estoque_reserva_linha:loja_estoque_na_hora:na_hora",
      "estoque_saldo:loja_estoque_no_fim:no_fim",
    ]);
    // Todos só para o papel da loja (o WHEN), SECURITY DEFINER com o caminho de busca fixo e sem EXECUTE para ninguém.
    const quando = await q<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_trigger WHERE tgname IN ('loja_estoque_na_hora', 'loja_estoque_no_fim')
         AND pg_get_triggerdef(oid) NOT LIKE '%WHEN ((CURRENT_USER = ''erp_loja''::name))%'`,
    );
    expect(quando[0]!.n).toBe(0);
    expect(await funcoes()).toEqual(FUNCOES.map((f) => ({ f, definer: true, caminho: "search_path=pg_catalog, public, pg_temp", publico: false })));
    expect(await reverterUltima(URL, calado)).toBe("0208");
    expect(await catalogo()).toEqual(antes);
    await ida();
    expect(await daS4()).toHaveLength(12);
  });
});
