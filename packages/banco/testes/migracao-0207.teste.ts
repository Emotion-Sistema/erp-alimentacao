/**
 * Migração 0207 (o pago visto no "Cancelar pedido" do totem; revisão do PR 744, L1), com o executor de verdade, num banco só deste
 * arquivo, apagado no fim: a ida cria a função estreita (SECURITY DEFINER, search_path fixo, só sim ou não, sem PUBLIC); a volta a
 * tira. A regra em si tem teste em packages/dominio/testes/totem-pago-sem-confirmacao.teste.ts.
 * A `ida` aqui é a idaSoDela (as migrações de depois já voltam); a volta é só a dela (reverterUltima).
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela } = bancoDaMigracao("0207");

const funcao = async () =>
  (
    await q<{ definer: boolean; config: string[]; retorno: string; publico: boolean }>(`SELECT p.prosecdef AS definer, p.proconfig AS config,
      pg_get_function_result(p.oid) AS retorno, has_function_privilege('public', p.oid, 'EXECUTE') AS publico
      FROM pg_proc p WHERE p.proname = 'totem_cobranca_pago_visto'`)
  )[0] ?? null;

describe("migração 0207: a função do pago visto no cancelar do totem", () => {
  it("vai (estreita: SECURITY DEFINER, search_path fixo, só sim ou não, sem PUBLIC) e volta", async () => {
    expect(await funcao()).toBeNull();
    await idaSoDela();
    expect(await funcao()).toEqual({ definer: true, config: ["search_path=pg_catalog, public, pg_temp"], retorno: "boolean", publico: false });
    expect((await q<{ v: boolean }>("SELECT totem_cobranca_pago_visto('nao-existe', 1) AS v"))[0]!.v).toBe(false);
    expect(await reverterUltima(URL, calado)).toBe("0207");
    expect(await funcao()).toBeNull();
  });
});
