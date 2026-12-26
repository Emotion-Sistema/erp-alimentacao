/**
 * Migração 0160 ("repetir o último pedido" no totem, PR T3b parte 2c), com o executor de verdade, num banco só deste arquivo,
 * apagado no fim: a ida cria a função estreita, só o papel do totem executa; com um token que não é de totem nenhum, ela responde
 * nulo (nada da conta); a volta tira a função e a permissão; ida de novo. As regras (conta confirmada, último pago, sem preço nem
 * observação) estão no teste do domínio (totem-repetir.teste.ts). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0160");

const existe = async () => (await q("SELECT 1 FROM pg_proc WHERE proname IN ('totem_conta_ultimo_pedido', 'totem_repetir_itens')")).length === 2;
const naoExiste = async () => (await q("SELECT 1 FROM pg_proc WHERE proname IN ('totem_conta_ultimo_pedido', 'totem_repetir_itens')")).length === 0;
const pode = async (papel: string) =>
  (await q<{ ok: boolean }>("SELECT has_function_privilege($1, 'totem_conta_ultimo_pedido(text)', 'EXECUTE') AS ok", [papel]))[0]!.ok;

describe("migração 0160: repetir o último pedido no totem", () => {
  it("ida e volta: a função nasce só para o papel do totem e sai na volta; ida de novo", { timeout: 120_000 }, async () => {
    expect(await naoExiste()).toBe(true);
    await ida();
    expect(await existe()).toBe(true);
    for (const papel of ["erp_totem"]) if ((await q("SELECT 1 FROM pg_roles WHERE rolname = $1", [papel])).length) expect(await pode(papel), papel).toBe(true);
    for (const papel of ["erp_app", "erp_worker", "erp_loja"]) if ((await q("SELECT 1 FROM pg_roles WHERE rolname = $1", [papel])).length) expect(await pode(papel), papel).toBe(false);
    expect((await q<{ publico: boolean }>("SELECT has_function_privilege('public', 'totem_conta_ultimo_pedido(text)', 'EXECUTE') AS publico"))[0]!.publico).toBe(false);
    // A ajudante dos itens: nenhum papel executa (só a função de cima, como dona).
    for (const papel of ["erp_totem", "erp_app", "erp_worker", "erp_loja", "public"])
      if (papel === "public" || (await q("SELECT 1 FROM pg_roles WHERE rolname = $1", [papel])).length)
        expect((await q<{ ok: boolean }>("SELECT has_function_privilege($1, 'totem_repetir_itens(integer)', 'EXECUTE') AS ok", [papel]))[0]!.ok, papel).toBe(false);
    // Token de totem nenhum: nulo (nem lista vazia: o totem não fica sabendo de conta nenhuma).
    expect(await q("SELECT totem_conta_ultimo_pedido(repeat('a', 64)) AS r")).toEqual([{ r: null }]);
    expect(await reverterUltima(URL, calado)).toBe("0160");
    expect(await naoExiste()).toBe(true);
    await ida();
    expect(await existe()).toBe(true);
  });
});
