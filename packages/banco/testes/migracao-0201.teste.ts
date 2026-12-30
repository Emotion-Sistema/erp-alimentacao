/**
 * Migração 0201 (as boas-vindas do Clube no Pago do caixa do pagar na entrega; decidido pelo responsável em 29/12/2026), com o
 * executor de verdade, num banco só deste arquivo, apagado no fim: a ida cria a marca das boas-vindas adiadas
 * (`clube_boas_vindas_adiada`, só de inserção), a vez das boas-vindas (`clube_boas_vindas_vez`), o gatilho das boas-vindas em
 * pedido_conta_evento e troca as boas-vindas do online e a conferência do extrato para usarem a vez; nenhuma função nova para PUBLIC, nem para a loja ou o totem; a volta
 * devolve tudo letra por letra; ida de novo. As regras estão em packages/dominio/testes/entregas-na-entrega.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida, semGatilhos } = bancoDaMigracao("0201");

const NOVAS = [
  "clube_boas_vindas_vez(integer, integer, timestamptz)",
  "clube_boas_vindas_decidir(integer, integer, timestamptz)",
  "clube_boas_vindas_adiada_confere()",
  "clube_pedido_pago_pelo_convenio(integer)",
  "pedido_conta_evento_boas_vindas_na_entrega()",
  "pedido_conta_evento_boas_vindas_convenio()",
];
const textos = async () =>
  (
    await q<{ f: string; d: string }>(
      `SELECT p.proname AS f, pg_get_functiondef(p.oid) AS d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname IN ('clube_ponto_movimento_confere', 'loja_pagamento_presente_boas_vindas', 'clube_boas_vindas_vez', 'clube_boas_vindas_decidir', 'clube_boas_vindas_adiada_confere', 'clube_pedido_pago_pelo_convenio', 'pedido_conta_evento_boas_vindas_na_entrega', 'pedido_conta_evento_boas_vindas_convenio')
       ORDER BY 1`,
    )
  ).map((x) => [x.f, x.d]);
const gatilhos = async () =>
  (
    await q<{ g: string }>(
      "SELECT pg_get_triggerdef(oid) AS g FROM pg_trigger WHERE tgname IN ('pedido_conta_evento_boas_vindas_na_entrega', 'pedido_conta_evento_boas_vindas_convenio') ORDER BY tgname",
    )
  ).map((x) => x.g);
const DO_PRESENTE = [
  "CREATE TRIGGER pedido_conta_evento_boas_vindas_convenio AFTER INSERT ON public.pedido_conta_evento FOR EACH ROW WHEN ((new.tipo = 'quitada'::text)) EXECUTE FUNCTION pedido_conta_evento_boas_vindas_convenio()",
  "CREATE TRIGGER pedido_conta_evento_boas_vindas_na_entrega AFTER INSERT ON public.pedido_conta_evento FOR EACH ROW WHEN ((new.tipo = 'quitada'::text)) EXECUTE FUNCTION pedido_conta_evento_boas_vindas_na_entrega()",
];
const pode = async (papel: string, f: string) => (await q<{ ok: boolean }>("SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [papel, f]))[0]!.ok;
const papelExiste = async (papel: string) => (await q("SELECT 1 FROM pg_roles WHERE rolname = $1", [papel])).length > 0;

describe("migração 0201: as boas-vindas do Clube no Pago do caixa do pagar na entrega", () => {
  it("ida, volta e ida de novo: a marca, a vez e o gatilho entram; a volta é recusada com marca gravada e, sem ela, devolve as funções da 0141 e da 0190 letra por letra", { timeout: 120_000 }, async () => {
    const antes = await textos();
    expect(antes.map((x) => x[0])).toEqual(["clube_ponto_movimento_confere", "loja_pagamento_presente_boas_vindas"]);
    expect(await gatilhos()).toEqual([]);
    await ida();
    expect(await gatilhos()).toEqual(DO_PRESENTE);
    const t = Object.fromEntries(await textos());
    expect(Object.keys(t)).toHaveLength(8);
    expect(t.loja_pagamento_presente_boas_vindas).toMatch(/clube_boas_vindas_decidir\(o\.conta_id, o\.id, mb\.entrou_em\) <> 'ganha'/);
    expect(t.clube_ponto_movimento_confere).toMatch(/clube_boas_vindas_vez\(NEW\.conta_id, o\.id, mb\.entrou_em\) <> 'ganha'/);
    expect(t.clube_ponto_movimento_confere).toMatch(/loja_na_entrega_pago_do_caixa\(o\.id\) IS NOT DISTINCT FROM NEW\.por/);
    for (const f of NOVAS) {
      expect(await pode("public", f), f).toBe(false);
      for (const papel of ["erp_loja", "erp_totem"]) if (await papelExiste(papel)) expect(await pode(papel, f), `${papel} ${f}`).toBe(false);
    }
    // Um pedido que não existe: nenhum anterior, a vez é dele.
    expect(await q("SELECT clube_boas_vindas_vez(-1, -1, now()) AS x")).toEqual([{ x: "ganha" }]);
    const tabela = async () => (await q("SELECT 1 FROM pg_class WHERE relname = 'clube_boas_vindas_adiada'")).length === 1;
    expect(await tabela()).toBe(true);
    const depois = await textos();
    // Com uma marca de adiado gravada (por fora dos gatilhos, só neste banco), a volta é recusada (histórico, RC-17).
    await semGatilhos("INSERT INTO clube_boas_vindas_adiada (loja_pedido_id, conta_id, motivo) VALUES (999001, 1, 'convenio')");
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0201 não volta/);
    await semGatilhos("DELETE FROM clube_boas_vindas_adiada");
    expect(await reverterUltima(URL, calado)).toBe("0201");
    expect(await tabela()).toBe(false);
    expect(await textos()).toEqual(antes);
    expect(await gatilhos()).toEqual([]);
    await ida();
    expect(await textos()).toEqual(depois);
    expect(await gatilhos()).toEqual(DO_PRESENTE);
  });
});
