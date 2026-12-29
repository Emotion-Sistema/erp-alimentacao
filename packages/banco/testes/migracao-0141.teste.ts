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
    await q<{ coluna: boolean; gatilho: boolean; alerta: boolean; entradas: boolean; regra: string; pontos_do_totem: boolean; presente_do_totem: boolean }>(`SELECT
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'loja_pedido' AND column_name = 'totem_conexao_id') AS coluna,
      EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'loja_pedido_conexao_do_totem') AS gatilho,
      EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'clube_ponto_totem_alerta') AS alerta,
      to_regprocedure('totem_conta_entradas(text, boolean)') IS NOT NULL AS entradas,
      (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'loja_pedido_do_totem') AS regra,
      position('totem_em_servico' IN pg_get_functiondef('loja_pedido_confere_pontos_clube()'::regprocedure)) > 0 AS pontos_do_totem,
      position('totem_em_servico' IN pg_get_functiondef('loja_pagamento_presente_boas_vindas()'::regprocedure)) > 0
        AND position('totem_em_servico' IN pg_get_functiondef('clube_ponto_movimento_confere()'::regprocedure)) > 0
        AND position('totem_em_servico' IN pg_get_functiondef('clube_conta_tem_pedido_pago(integer)'::regprocedure)) > 0 AS presente_do_totem`)
  )[0]!;

/** O que o papel do totem pode gravar no pedido (as colunas da 0141). */
const insertDoTotem = async () =>
  (
    await q<{ pontos: boolean; versao: boolean }>(`SELECT has_column_privilege('erp_totem', 'loja_pedido', 'clube_pontos', 'INSERT') AS pontos,
      has_column_privilege('erp_totem', 'loja_pedido', 'clube_pontos_versao_id', 'INSERT') AS versao`)
  )[0]!;

describe("migração 0141: a conta do app no pedido do totem e os pontos", () => {
  it("volta e vai de novo: com a 0141, a conexão, o gatilho, as entradas, o alerta e as regras novas; sem PUBLIC nas funções novas", { timeout: 120_000 }, async () => {
    await q("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN CREATE ROLE erp_totem NOLOGIN; END IF; END $$");
    await q("REVOKE INSERT (clube_pontos, clube_pontos_versao_id) ON loja_pedido FROM erp_totem");
    const antes = await estado();
    expect(antes).toMatchObject({ coluna: false, gatilho: false, alerta: false, entradas: false, pontos_do_totem: false, presente_do_totem: false });
    // A regra da 0120: sem conta nem pontos no pedido do totem.
    expect(antes.regra).toMatch(/conta_id IS NULL/);
    expect(antes.regra).not.toMatch(/totem_conexao_id/);
    await ida();
    const com = await estado();
    expect(com).toMatchObject({ coluna: true, gatilho: true, alerta: true, entradas: true, pontos_do_totem: true, presente_do_totem: true });
    expect(com.regra).toMatch(/totem_conexao_id/);
    for (const f of ["totem_conta_entradas(text, boolean)", "loja_pedido_conexao_do_totem()", "clube_ponto_totem_alerta()", "totem_conta_conexao_vale(totem_conta_conexao, timestamptz)"])
      expect((await q<{ p: boolean }>(`SELECT has_function_privilege('public', '${f}', 'EXECUTE') AS p`))[0]!.p, f).toBe(false);
    expect(await insertDoTotem()).toEqual({ pontos: true, versao: true });
    // Com um pedido do totem com a conta, a volta é recusada (o histórico não se apaga). Gravado sem os gatilhos (o pedido inteiro,
    // com conta, conexão e pagamento, tem os próprios testes): só as regras da tabela valem aqui.
    await q(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id,
        conta_id, totem_conexao_id) VALUES (999001, 'migracao-0141-com-conta', 'retirada', 100, 0, 0, 100, 'totem', 1, 1, 1); COMMIT;`);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/0141 não volta/);
    expect((await estado()).coluna).toBe(true);
    await q(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM loja_pedido WHERE chave = 'migracao-0141-com-conta'; COMMIT;`);
    expect(await reverterUltima(URL, calado)).toBe("0141");
    // A volta tira do papel do totem o que a 0141 deu (revisão do PR 538, B3).
    expect(await insertDoTotem()).toEqual({ pontos: false, versao: false });
    const depois = await estado();
    expect(depois).toEqual(antes);
    await ida();
    expect(await estado()).toEqual(com);
  });
});
