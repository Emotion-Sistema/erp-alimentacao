/**
 * Migração 0211 (Segurança S5: a baixa e a reserva da loja pública conferidas pela ficha técnica; decisão 0059, adendo S5), com o
 * executor de verdade, num banco só deste arquivo, apagado no fim: a ida cria as funções (SECURITY DEFINER, com o caminho de
 * busca fixo, ninguém executa direto) e os dois gatilhos do fim da transação, só para o papel da loja; a volta devolve EXATAMENTE
 * os gatilhos e as funções de antes, sem tocar em dado; ida de novo. A conta e as recusas estão em
 * packages/dominio/testes/loja-baixa-e-reserva-pela-ficha.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0211");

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
const daS5 = async () =>
  (
    await q<{ g: string }>(
      `SELECT c.relname || ':' || t.tgname || ':' || CASE WHEN t.tgdeferrable AND t.tginitdeferred THEN 'no_fim' ELSE 'na_hora' END AS g
       FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE t.tgname IN ('loja_reserva_pela_ficha', 'loja_so_o_proprio_baixa_pela_ficha') ORDER BY 1`,
    )
  ).map((x) => x.g);
const FUNCOES = ["loja_consumo_da_rodada", "loja_consumo_por_item", "loja_ficha_completa", "loja_fracao_em_q4", "loja_reserva_pela_ficha", "loja_so_o_proprio_baixa_pela_ficha"];
const funcoes = async () =>
  q<{ f: string; definer: boolean; caminho: string | null; publico: boolean }>(
    `SELECT p.proname AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho,
       has_function_privilege('public', p.oid, 'EXECUTE') AS publico FROM pg_proc p WHERE p.proname = ANY($1) ORDER BY 1`,
    [FUNCOES],
  );

describe("migração 0211: a baixa e a reserva da loja conferidas pela ficha técnica", () => {
  it("ida, volta exata e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await catalogo();
    expect(await daS5()).toEqual([]);
    await ida();
    expect(await daS5()).toEqual(["estoque_reserva:loja_reserva_pela_ficha:no_fim", "pedido_rodada:loja_so_o_proprio_baixa_pela_ficha:no_fim"]);
    // Todos só para o papel da loja (o WHEN), SECURITY DEFINER com o caminho de busca fixo e sem EXECUTE para ninguém.
    const quando = await q<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_trigger WHERE tgname IN ('loja_reserva_pela_ficha', 'loja_so_o_proprio_baixa_pela_ficha')
         AND pg_get_triggerdef(oid) NOT LIKE '%WHEN ((CURRENT_USER = ''erp_loja''::name))%'`,
    );
    expect(quando[0]!.n).toBe(0);
    expect(await funcoes()).toEqual(FUNCOES.map((f) => ({ f, definer: true, caminho: "search_path=pg_catalog, public, pg_temp", publico: false })));
    expect(await reverterUltima(URL, calado)).toBe("0211");
    expect(await catalogo()).toEqual(antes);
    await ida();
    expect(await daS5()).toHaveLength(2);
  });
});
