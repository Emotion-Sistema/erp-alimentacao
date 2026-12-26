/**
 * Migração 0141 (totem, PR T3b parte 2a: a conta do app no pedido do totem e os pontos; decisão 0066, H100 a H110), com o
 * executor de verdade, num banco só deste arquivo, apagado no fim: a 0141 volta antes; a ida cria a coluna da conexão, o gatilho
 * da conta, as entradas do totem e o alerta, e troca a regra do pedido do totem e a conferência dos pontos; a volta devolve a
 * regra da 0120 e a função da 0110 letra por letra; ida de novo. As regras em si têm teste nos papéis de verdade
 * (packages/dominio/testes/totem-conta-pontos.teste.ts). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0141");

const estado = async () =>
  (
    await q<{ coluna: boolean; gatilho: boolean; alerta: boolean; entradas: boolean; regra: string; pontos_do_totem: boolean }>(`SELECT
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'loja_pedido' AND column_name = 'totem_conexao_id') AS coluna,
      EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'loja_pedido_conexao_do_totem') AS gatilho,
      EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'clube_ponto_totem_alerta') AS alerta,
      to_regprocedure('totem_conta_entradas(text, boolean)') IS NOT NULL AS entradas,
      (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'loja_pedido_do_totem') AS regra,
      position('clube_conta_em_servico' IN pg_get_functiondef('loja_pedido_confere_pontos_clube()'::regprocedure)) > 0 AS pontos_do_totem`)
  )[0]!;

describe("migração 0141: a conta do app no pedido do totem e os pontos", () => {
  it("volta e vai de novo: com a 0141, a conexão, o gatilho, as entradas, o alerta e as regras novas; sem PUBLIC nas funções novas", async () => {
    const antes = await estado();
    expect(antes).toMatchObject({ coluna: false, gatilho: false, alerta: false, entradas: false, pontos_do_totem: false });
    // A regra da 0120: sem conta nem pontos no pedido do totem.
    expect(antes.regra).toMatch(/conta_id IS NULL/);
    expect(antes.regra).not.toMatch(/totem_conexao_id/);
    await ida();
    const com = await estado();
    expect(com).toMatchObject({ coluna: true, gatilho: true, alerta: true, entradas: true, pontos_do_totem: true });
    expect(com.regra).toMatch(/totem_conexao_id/);
    for (const f of ["totem_conta_entradas(text, boolean)", "loja_pedido_conexao_do_totem()", "clube_ponto_totem_alerta()", "totem_conta_conexao_vale(totem_conta_conexao, timestamptz)"])
      expect((await q<{ p: boolean }>(`SELECT has_function_privilege('public', '${f}', 'EXECUTE') AS p`))[0]!.p, f).toBe(false);
    expect(await reverterUltima(URL, calado)).toBe("0141");
    const depois = await estado();
    expect(depois).toEqual(antes);
    await ida();
    expect(await estado()).toEqual(com);
  });
});
