/**
 * Migração 0201 (as boas-vindas do Clube no Pago do caixa do pagar na entrega; decidido pelo responsável em 29/12/2026), com o
 * executor de verdade, num banco só deste arquivo, apagado no fim: a ida cria a regra comum do "primeiro enviado"
 * (`clube_boas_vindas_outro_antes`), o gatilho das boas-vindas em pedido_conta_evento e troca as boas-vindas do online e a
 * conferência do extrato para usarem a regra comum; nenhuma função nova para PUBLIC, nem para a loja ou o totem; a volta
 * devolve tudo letra por letra; ida de novo. As regras estão em packages/dominio/testes/entregas-na-entrega.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0201");

const NOVAS = ["clube_boas_vindas_outro_antes(integer, integer, timestamptz)", "pedido_conta_evento_boas_vindas_na_entrega()"];
const textos = async () =>
  (
    await q<{ f: string; d: string }>(
      `SELECT p.proname AS f, pg_get_functiondef(p.oid) AS d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname IN ('clube_ponto_movimento_confere', 'loja_pagamento_presente_boas_vindas', 'clube_boas_vindas_outro_antes', 'pedido_conta_evento_boas_vindas_na_entrega')
       ORDER BY 1`,
    )
  ).map((x) => [x.f, x.d]);
const gatilhos = async () =>
  (await q<{ g: string }>("SELECT pg_get_triggerdef(oid) AS g FROM pg_trigger WHERE tgname = 'pedido_conta_evento_boas_vindas_na_entrega'")).map((x) => x.g);
const DO_PRESENTE =
  "CREATE TRIGGER pedido_conta_evento_boas_vindas_na_entrega AFTER INSERT ON public.pedido_conta_evento FOR EACH ROW WHEN ((new.tipo = 'quitada'::text)) EXECUTE FUNCTION pedido_conta_evento_boas_vindas_na_entrega()";
const pode = async (papel: string, f: string) => (await q<{ ok: boolean }>("SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [papel, f]))[0]!.ok;
const papelExiste = async (papel: string) => (await q("SELECT 1 FROM pg_roles WHERE rolname = $1", [papel])).length > 0;

describe("migração 0201: as boas-vindas do Clube no Pago do caixa do pagar na entrega", () => {
  it("ida, volta e ida de novo: o gatilho e a regra comum entram; a volta devolve as funções da 0141 e da 0190 letra por letra", { timeout: 120_000 }, async () => {
    const antes = await textos();
    expect(antes.map((x) => x[0])).toEqual(["clube_ponto_movimento_confere", "loja_pagamento_presente_boas_vindas"]);
    expect(await gatilhos()).toEqual([]);
    await ida();
    expect(await gatilhos()).toEqual([DO_PRESENTE]);
    const t = Object.fromEntries(await textos());
    expect(Object.keys(t)).toHaveLength(4);
    expect(t.loja_pagamento_presente_boas_vindas).toMatch(/clube_boas_vindas_outro_antes\(o\.conta_id, o\.id, mb\.entrou_em\)/);
    expect(t.clube_ponto_movimento_confere).toMatch(/clube_boas_vindas_outro_antes\(NEW\.conta_id, o\.id, mb\.entrou_em\)/);
    expect(t.clube_ponto_movimento_confere).toMatch(/loja_na_entrega_pago_do_caixa\(o\.id\) IS NOT NULL/);
    for (const f of NOVAS) {
      expect(await pode("public", f), f).toBe(false);
      for (const papel of ["erp_loja", "erp_totem"]) if (await papelExiste(papel)) expect(await pode(papel, f), `${papel} ${f}`).toBe(false);
    }
    // Um pedido que não existe: nenhum outro antes.
    expect(await q("SELECT clube_boas_vindas_outro_antes(-1, -1, now()) AS x")).toEqual([{ x: false }]);
    const depois = await textos();
    expect(await reverterUltima(URL, calado)).toBe("0201");
    expect(await textos()).toEqual(antes);
    expect(await gatilhos()).toEqual([]);
    await ida();
    expect(await textos()).toEqual(depois);
    expect(await gatilhos()).toEqual([DO_PRESENTE]);
  });
});
