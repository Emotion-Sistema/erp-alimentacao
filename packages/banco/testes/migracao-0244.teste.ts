/**
 * Migração 0244 (Segurança S11d: o estoque do worker e da loja conferido pela diferença desta transação, sem somar o histórico;
 * decisão 0011, adendo S11d), com o executor de verdade, num banco só deste arquivo, apagado no fim: a ida cria a tabela das
 * anotações (ninguém grava nem lê direto), as funções e os gatilhos, e troca as regras da 0208 e da 0242; a volta devolve
 * EXATAMENTE os gatilhos, as funções e as tabelas de antes, sem tocar em dado; ida de novo. O que é recusado está em
 * packages/dominio/testes/worker-linhas.teste.ts e loja-estoque-so-da-propria-baixa.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0244");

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
  tabelas: (await q<{ t: string }>(`SELECT relname AS t FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY 1`)).map((x) => x.t),
});
const daDiferenca = async () =>
  (
    await q<{ g: string }>(
      `SELECT c.relname || ':' || t.tgname AS g FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE t.tgname LIKE '%diferenca%' OR t.tgname IN ('worker_estoque_no_fim', 'loja_estoque_no_fim') ORDER BY 1`,
    )
  ).map((x) => x.g);

describe("migração 0244: o estoque pela diferença desta transação", () => {
  it("ida, volta exata e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await catalogo();
    const gatilhosAntes = await daDiferenca();
    expect(gatilhosAntes).toEqual([
      "estoque_item:worker_estoque_no_fim",
      "estoque_movimento:loja_estoque_no_fim",
      "estoque_movimento_linha:loja_estoque_no_fim",
      "estoque_movimento_linha:worker_estoque_no_fim",
      "estoque_reserva:loja_estoque_no_fim",
      "estoque_reserva_fim:loja_estoque_no_fim",
      "estoque_saldo:loja_estoque_no_fim",
      "estoque_saldo:worker_estoque_no_fim",
    ]);
    await ida();
    expect(await daDiferenca()).toEqual([
      "estoque_diferenca:estoque_diferenca_fecha",
      "estoque_item:estoque_item_diferenca_da_loja",
      "estoque_item:estoque_item_diferenca_do_worker",
      "estoque_movimento:loja_estoque_no_fim",
      "estoque_movimento_item:estoque_movimento_item_diferenca_da_loja",
      "estoque_movimento_item:estoque_movimento_item_diferenca_do_worker",
      "estoque_movimento_linha:estoque_movimento_linha_diferenca_da_loja",
      "estoque_movimento_linha:estoque_movimento_linha_diferenca_do_worker",
      "estoque_movimento_linha:loja_estoque_no_fim",
      "estoque_movimento_linha:worker_estoque_no_fim",
      "estoque_reserva:loja_estoque_no_fim",
      "estoque_reserva_fim:loja_estoque_no_fim",
      "estoque_saldo:estoque_saldo_diferenca_da_loja",
      "estoque_saldo:estoque_saldo_diferenca_do_worker",
    ]);
    // As anotações: ninguém além do dono lê ou grava; as funções que gravam são SECURITY DEFINER, sem EXECUTE para o PUBLIC.
    expect(await q(`SELECT has_table_privilege('public', 'estoque_diferenca', 'SELECT') OR has_table_privilege('public', 'estoque_diferenca', 'INSERT') AS x`)).toEqual([{ x: false }]);
    expect(
      await q(`SELECT p.proname AS f, p.prosecdef AS definer, has_function_privilege('public', p.oid, 'EXECUTE') AS publico FROM pg_proc p
        WHERE p.proname IN ('estoque_diferenca_somar', 'estoque_diferenca_anotar', 'estoque_diferenca_fecha', 'worker_xid8_do_xmin') ORDER BY 1`),
    ).toEqual([
      { f: "estoque_diferenca_anotar", definer: true, publico: false },
      { f: "estoque_diferenca_fecha", definer: true, publico: false },
      { f: "estoque_diferenca_somar", definer: true, publico: false },
      { f: "worker_xid8_do_xmin", definer: false, publico: false },
    ]);
    expect(await reverterUltima(URL, calado)).toBe("0244");
    expect(await catalogo()).toEqual(antes);
    expect(await daDiferenca()).toEqual(gatilhosAntes);
    await ida();
    expect((await daDiferenca()).length).toBe(14);
  });
});
