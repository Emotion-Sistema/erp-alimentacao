/**
 * Migração 0237 (Segurança S8g: a loja pública só grava o pedido, os avisos e o Clube da conta do cliente da sessão desta
 * transação; decisão 0059, adendo S8g), com o executor de verdade, num banco só deste arquivo, apagado no fim: a ida cria a
 * função (SECURITY DEFINER, com o caminho fixo, ninguém executa direto) e os dois gatilhos (só para o papel da loja), e põe a
 * conferência da sessão nas quatro funções; a volta devolve EXATAMENTE as funções e os gatilhos de antes, sem tocar em dado;
 * ida de novo. O que os gatilhos e as funções recusam está em packages/dominio/testes/loja-pedido-da-propria-conta.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0237");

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
const QUATRO = ["clube_carrinho_guardar", "clube_cortesia_pedir", "loja_codigo_tentar", "loja_codigo_usar"];
const comAConferencia = async () =>
  (await q<{ f: string }>("SELECT proname AS f FROM pg_proc WHERE proname = ANY($1::text[]) AND prosrc LIKE '%loja_e_quem_chama() AND loja_sessao_da_conta_nesta_transacao(p_conta) IS NULL%' ORDER BY 1", [QUATRO])).map((x) => x.f);

describe("migração 0237: o pedido, os avisos e o Clube só da própria conta", () => {
  it("ida, volta exata e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await catalogo();
    expect(await comAConferencia()).toEqual([]);
    await ida();
    expect(
      (await q<{ g: string }>("SELECT pg_get_triggerdef(oid) AS g FROM pg_trigger WHERE tgname IN ('loja_pedido_do_proprio_cliente', 'loja_aviso_inscricao_a_loja_do_proprio_cliente') ORDER BY 1")).map((x) => x.g),
    ).toEqual([
      "CREATE TRIGGER loja_aviso_inscricao_a_loja_do_proprio_cliente BEFORE INSERT ON public.loja_aviso_inscricao FOR EACH ROW WHEN ((CURRENT_USER = 'erp_loja'::name)) EXECUTE FUNCTION loja_pedido_e_aviso_do_proprio_cliente()",
      "CREATE TRIGGER loja_pedido_do_proprio_cliente BEFORE INSERT ON public.loja_pedido FOR EACH ROW WHEN ((CURRENT_USER = 'erp_loja'::name)) EXECUTE FUNCTION loja_pedido_e_aviso_do_proprio_cliente()",
    ]);
    expect(
      await q("SELECT prosecdef AS d, array_to_string(proconfig, ',') AS c, has_function_privilege('public', oid, 'EXECUTE') AS p FROM pg_proc WHERE proname = 'loja_pedido_e_aviso_do_proprio_cliente'"),
    ).toEqual([{ d: true, c: "search_path=pg_catalog, public, pg_temp", p: false }]);
    expect(await comAConferencia()).toEqual(QUATRO);
    expect(await reverterUltima(URL, calado)).toBe("0237");
    expect(await catalogo()).toEqual(antes);
    await ida();
    expect(await comAConferencia()).toEqual(QUATRO);
  });
});
