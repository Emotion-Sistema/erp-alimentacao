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
const gatilhos = async () =>
  (await q<{ g: string }>("SELECT tgname AS g FROM pg_trigger WHERE tgname IN ('loja_pedido_pontos_zero_so_na_entrega', 'pedido_conta_evento_pontos_na_entrega') ORDER BY 1")).map((x) => x.g);
const pode = async (papel: string, f: string) => (await q<{ ok: boolean }>("SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [papel, f]))[0]!.ok;
const papelExiste = async (papel: string) => (await q("SELECT 1 FROM pg_roles WHERE rolname = $1", [papel])).length > 0;

describe("migração 0190: os pontos do Clube no Pago do caixa do pagar na entrega", () => {
  it("ida, volta e ida de novo: o gatilho do ganho entra e o adiado do 0 sai; a volta devolve tudo como era", { timeout: 120_000 }, async () => {
    const antes = await definicoes();
    expect(await gatilhos()).toEqual(["loja_pedido_pontos_zero_so_na_entrega"]);
    await ida();
    expect(await gatilhos()).toEqual(["pedido_conta_evento_pontos_na_entrega"]);
    const depois = await definicoes();
    expect(depois).toHaveLength(4);
    for (const f of FUNCOES) {
      expect(await pode("public", f), f).toBe(false);
      for (const papel of ["erp_loja", "erp_totem"]) if (await papelExiste(papel)) expect(await pode(papel, f), `${papel} ${f}`).toBe(false);
    }
    // Um pedido que não existe: nenhum Pago do caixa.
    expect(await q("SELECT loja_na_entrega_pago_do_caixa(-1) AS por")).toEqual([{ por: null }]);
    expect(await reverterUltima(URL, calado)).toBe("0190");
    expect(await definicoes()).toEqual(antes);
    expect(await gatilhos()).toEqual(["loja_pedido_pontos_zero_so_na_entrega"]);
    await ida();
    expect(await definicoes()).toEqual(depois);
  });
});
