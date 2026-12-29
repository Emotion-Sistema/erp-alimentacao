/**
 * Migração 0190 (os pontos do Clube no pedido para pagar na entrega, no Pago do caixa; decisão 0073, H71), com o executor de
 * verdade, num banco só deste arquivo, apagado no fim: a ida tira o adiado do "0 aceito" (H75), cria a função do Pago do caixa e
 * o gatilho do ganho em pedido_conta_evento (nenhuma das duas para PUBLIC, nem para a loja ou o totem); a volta devolve as
 * funções e o adiado exatamente como eram; ida de novo. As regras (o ganho uma vez só, o autor, a conferência do extrato, o
 * cancelamento) estão no teste do domínio (entregas-na-entrega.teste.ts). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0190");

const FUNCOES = ["loja_na_entrega_pago_do_caixa(integer)", "pedido_conta_evento_pontos_na_entrega()"];
const definicoes = async () =>
  (
    await q<{ f: string }>(
      `SELECT p.proname || ':' || md5(pg_get_functiondef(p.oid)) AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname IN ('clube_ponto_movimento_confere', 'loja_pedido_confere_pontos_clube', 'loja_na_entrega_pago_do_caixa', 'pedido_conta_evento_pontos_na_entrega')
       ORDER BY 1`,
    )
  ).map((x) => x.f);
/** Os gatilhos que a 0190 tira e põe, pela definição inteira (tabela, momento, condição, função; revisão do PR 714, L6). */
const gatilhos = async () =>
  (
    await q<{ g: string }>(
      "SELECT pg_get_triggerdef(oid) AS g FROM pg_trigger WHERE tgname IN ('loja_pedido_pontos_zero_so_na_entrega', 'pedido_conta_evento_pontos_na_entrega') ORDER BY tgname",
    )
  ).map((x) => x.g);
const ADIADO_DA_0110 =
  "CREATE CONSTRAINT TRIGGER loja_pedido_pontos_zero_so_na_entrega AFTER INSERT ON public.loja_pedido DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN ((new.clube_pontos = 0)) EXECUTE FUNCTION loja_pedido_confere_pontos_clube()";
const DO_GANHO =
  "CREATE TRIGGER pedido_conta_evento_pontos_na_entrega AFTER INSERT ON public.pedido_conta_evento FOR EACH ROW WHEN ((new.tipo = 'quitada'::text)) EXECUTE FUNCTION pedido_conta_evento_pontos_na_entrega()";
/** O texto inteiro das funções que a 0190 troca e cria (a volta devolve letra por letra). */
const textos = async () =>
  (
    await q<{ f: string; d: string }>(
      `SELECT p.proname AS f, pg_get_functiondef(p.oid) AS d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname IN ('clube_ponto_movimento_confere', 'loja_pedido_confere_pontos_clube', 'loja_na_entrega_pago_do_caixa', 'pedido_conta_evento_pontos_na_entrega')
       ORDER BY 1`,
    )
  ).map((x) => [x.f, x.d]);
const pode = async (papel: string, f: string) => (await q<{ ok: boolean }>("SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [papel, f]))[0]!.ok;
const papelExiste = async (papel: string) => (await q("SELECT 1 FROM pg_roles WHERE rolname = $1", [papel])).length > 0;

describe("migração 0190: os pontos do Clube no Pago do caixa do pagar na entrega", () => {
  it("ida, volta e ida de novo: o gatilho do ganho entra e o adiado do 0 sai; a volta devolve tudo como era", { timeout: 120_000 }, async () => {
    const antes = await definicoes();
    const textosAntes = await textos();
    expect(await gatilhos()).toEqual([ADIADO_DA_0110]);
    await ida();
    expect(await gatilhos()).toEqual([DO_GANHO]);
    const depois = await definicoes();
    expect(depois).toHaveLength(4);
    // O que muda por dentro: a conferência dos pontos sem o "0 aceito"; a do extrato com o Pago do caixa; o ganho com o autor.
    const t = Object.fromEntries(await textos());
    expect(t.loja_pedido_confere_pontos_clube).not.toMatch(/loja_pedido_na_entrega|TG_WHEN/);
    expect(t.clube_ponto_movimento_confere).toMatch(/loja_na_entrega_pago_do_caixa\(o\.id\) IS NOT DISTINCT FROM NEW\.por/);
    expect(t.pedido_conta_evento_pontos_na_entrega).toMatch(/ON CONFLICT \(loja_pedido_id\) WHERE \(?tipo = 'ganho'/);
    expect(t.loja_na_entrega_pago_do_caixa).toMatch(/pedido_pagamento_estorno/);
    expect(t.loja_na_entrega_pago_do_caixa).toMatch(/'quitada'/);
    for (const f of FUNCOES) {
      expect(await pode("public", f), f).toBe(false);
      for (const papel of ["erp_loja", "erp_totem"]) if (await papelExiste(papel)) expect(await pode(papel, f), `${papel} ${f}`).toBe(false);
    }
    // Um pedido que não existe: nenhum Pago do caixa.
    expect(await q("SELECT loja_na_entrega_pago_do_caixa(-1) AS por")).toEqual([{ por: null }]);
    expect(await reverterUltima(URL, calado)).toBe("0190");
    expect(await definicoes()).toEqual(antes);
    expect(await textos()).toEqual(textosAntes);
    expect(await gatilhos()).toEqual([ADIADO_DA_0110]);
    await ida();
    expect(await definicoes()).toEqual(depois);
    expect(await gatilhos()).toEqual([DO_GANHO]);
  });
});
