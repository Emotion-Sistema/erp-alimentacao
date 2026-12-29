/**
 * Migração 0182 (sondagem de segurança do papel da loja, 29/12/2026, parte (a), A1, A3 e A4; decisão 0059, adendo S1), com o
 * executor de verdade, num banco só deste arquivo, apagado no fim: a ida cria os dois gatilhos (na hora, na rodada; no fim da
 * transação, na rodada, no item, no ticket, no item do ticket e no consumo, só para o papel da loja); a volta tira exatamente
 * eles e as funções, sem tocar em dado; ida de novo. O que os gatilhos recusam está em loja-so-envia-o-proprio.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0182");

const gatilhos = async () =>
  (
    await q<{ g: string }>(
      `SELECT c.relname || ':' || t.tgname || ':' || CASE WHEN t.tgdeferrable AND t.tginitdeferred THEN 'no_fim' ELSE 'na_hora' END AS g
       FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE t.tgname IN ('loja_so_o_proprio', 'loja_rodada_so_aberta_ou_envio') ORDER BY 1`,
    )
  ).map((x) => x.g);
const funcoes = async () =>
  (
    await q<{ f: string; definer: boolean; publico: boolean }>(
      `SELECT p.proname AS f, p.prosecdef AS definer, has_function_privilege('public', p.oid, 'EXECUTE') AS publico FROM pg_proc p
       WHERE p.proname IN ('loja_so_o_proprio', 'loja_rodada_so_aberta_ou_envio') ORDER BY 1`,
    )
  );

describe("migração 0182: a loja só manda para a cozinha o próprio pedido online", () => {
  it("ida, volta e ida de novo: os gatilhos (sem SECURITY DEFINER, ninguém executa direto); a volta tira só eles", { timeout: 120_000 }, async () => {
    expect(await gatilhos()).toEqual([]);
    await ida();
    expect(await gatilhos()).toEqual([
      "pedido_item:loja_so_o_proprio:no_fim",
      "pedido_item_consumo:loja_so_o_proprio:no_fim",
      "pedido_rodada:loja_rodada_so_aberta_ou_envio:na_hora",
      "pedido_rodada:loja_so_o_proprio:no_fim",
      "producao_ticket:loja_so_o_proprio:no_fim",
      "producao_ticket_item:loja_so_o_proprio:no_fim",
    ]);
    // Sem SECURITY DEFINER de propósito (o usuário corrente é o de quem grava) e sem EXECUTE para ninguém.
    expect(await funcoes()).toEqual([
      { f: "loja_rodada_so_aberta_ou_envio", definer: false, publico: false },
      { f: "loja_so_o_proprio", definer: false, publico: false },
    ]);
    expect(await reverterUltima(URL, calado)).toBe("0182");
    expect(await gatilhos()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    await ida();
    expect(await gatilhos()).toHaveLength(6);
  });
});
