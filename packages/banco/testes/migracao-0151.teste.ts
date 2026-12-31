/**
 * Migração 0151 (totem, PR T3b parte 2b: o desconto e a troca de pontos no pedido do totem, com a confirmação no celular; decisão
 * 0066, H113 a H124), com o executor de verdade, num banco só deste arquivo, apagado no fim: a 0151 volta antes; a ida cria a
 * autorização, a coluna dela no pedido e as funções do totem e do celular, e troca a regra do pedido do totem, o gatilho da
 * conexão, a conferência do pedido do totem e as duas do item do prêmio; a volta, com um pedido do totem com desconto, é
 * recusada; sem ele, devolve tudo letra por letra (e tira do papel do totem o que a 0151 deu); ida de novo. As regras em si têm
 * teste nos papéis de verdade (packages/dominio/testes/totem-desconto-troca.teste.ts). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0151");

const FUNCOES = [
  "loja_pedido_conexao_do_totem()",
  "loja_pedido_ponto_confere()",
  "clube_resgate_item_confere()",
  "clube_resgate_item_comanda_pelo_app()",
];
const estado = async () =>
  (
    await q<{ tabela: boolean; coluna: boolean; pedir: boolean; autorizar: boolean; gatilhos: number; regra: string; corpos: string[] }>(`SELECT
      to_regclass('totem_conta_autorizacao') IS NOT NULL AS tabela,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'loja_pedido' AND column_name = 'totem_autorizacao_id') AS coluna,
      to_regprocedure('totem_conta_pedir_confirmacao(text, text, integer, integer, integer[])') IS NOT NULL AS pedir,
      to_regprocedure('totem_conta_autorizar(text, uuid, text)') IS NOT NULL AS autorizar,
      (SELECT count(*)::int FROM pg_trigger WHERE tgname IN ('clube_resgate_item_do_totem', 'pedido_autor_do_totem_so_pelo_totem') AND NOT tgisinternal) AS gatilhos,
      (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'loja_pedido_do_totem') AS regra,
      ARRAY[${FUNCOES.map((f) => `pg_get_functiondef('${f}'::regprocedure)`).join(", ")}] AS corpos`)
  )[0]!;

/** O que o papel do totem pode gravar (as colunas da 0151) e o que a loja executa. */
const permissoes = async () =>
  (
    await q<{ desconto: boolean; autorizacao: boolean; premio: boolean; pedir: boolean; autorizar: boolean }>(`SELECT
      has_column_privilege('erp_totem', 'loja_pedido', 'desconto_tipo', 'INSERT') AS desconto,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'loja_pedido' AND column_name = 'totem_autorizacao_id')
        AND has_column_privilege('erp_totem', 'loja_pedido', 'totem_autorizacao_id', 'INSERT') AS autorizacao,
      has_column_privilege('erp_totem', 'clube_resgate_item', 'pedido_item_id', 'INSERT') AS premio,
      to_regprocedure('totem_conta_pedir_confirmacao(text, text, integer, integer, integer[])') IS NOT NULL
        AND has_function_privilege('erp_totem', 'totem_conta_pedir_confirmacao(text, text, integer, integer, integer[])', 'EXECUTE') AS pedir,
      to_regprocedure('totem_conta_autorizar(text, uuid, text)') IS NOT NULL
        AND has_function_privilege('erp_loja', 'totem_conta_autorizar(text, uuid, text)', 'EXECUTE') AS autorizar`)
  )[0]!;

describe("migração 0151: o desconto e a troca de pontos no totem, com a confirmação no celular", () => {
  it("volta e vai de novo: com a 0151, a autorização, as funções e as regras novas; sem PUBLIC; a volta recusada com pedido com desconto", async () => {
    await q("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN CREATE ROLE erp_totem NOLOGIN; END IF; IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN CREATE ROLE erp_loja NOLOGIN; END IF; END $$");
    await q("REVOKE INSERT (desconto_tipo, clube_versao_id, resgate_pontos, resgate_centavos) ON loja_pedido FROM erp_totem");
    await q("REVOKE INSERT ON clube_resgate_item FROM erp_totem");
    const antes = await estado();
    expect(antes).toMatchObject({ tabela: false, coluna: false, pedir: false, autorizar: false, gatilhos: 0 });
    // A regra da 0141: sem desconto nem troca no pedido do totem.
    expect(antes.regra).toMatch(/desconto_centavos = 0/);
    expect(antes.regra).not.toMatch(/totem_autorizacao_id/);
    expect(await permissoes()).toEqual({ desconto: false, autorizacao: false, premio: false, pedir: false, autorizar: false });
    await ida();
    const com = await estado();
    expect(com).toMatchObject({ tabela: true, coluna: true, pedir: true, autorizar: true, gatilhos: 2 });
    expect(com.regra).toMatch(/totem_autorizacao_id/);
    expect(com.corpos[0]).toMatch(/totem_sem_autorizacao/);
    expect(com.corpos[1]).toMatch(/resgate_centavos/);
    // As duas do item do prêmio: a 0151 refaz com o ramo do pedido do totem e mantém o da comanda e o do app (antes conferido no
    // teste da 0112, que agora vai só até ela; revisão do PR 794, L2).
    expect(com.corpos[2]).toMatch(/pedido do totem/);
    expect(com.corpos[2]).toContain("clube_premios_do_dono");
    expect(com.corpos[3]).toMatch(/totem_autor_tecnico/);
    expect(com.corpos[3]).toContain("clube_dono_app_do_item");
    for (const f of [
      "totem_conta_premios(text)",
      "totem_conta_pedir_confirmacao(text, text, integer, integer, integer[])",
      "totem_conta_autorizacao_situacao(text, bigint)",
      "totem_conta_confirmacao_do_celular(text)",
      "totem_conta_autorizar(text, uuid, text)",
      "totem_conta_conexao_do_totem(text)",
      "totem_conta_saldo_para_trocar(integer)",
      "totem_conta_autorizacao_guardar()",
      "clube_resgate_item_do_totem()",
      "pedido_autor_do_totem_so_pelo_totem()",
      "pedido_autor_e_do_totem(integer)",
    ])
      expect((await q<{ p: boolean }>(`SELECT has_function_privilege('public', '${f}', 'EXECUTE') AS p`))[0]!.p, f).toBe(false);
    expect(await permissoes()).toEqual({ desconto: true, autorizacao: true, premio: true, pedir: true, autorizar: true });
    // Com um pedido do totem com desconto, a volta é recusada (o histórico não se apaga). Gravado sem os gatilhos (o pedido inteiro
    // tem os próprios testes): só as regras da tabela valem aqui.
    await q(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, desconto_tipo, total_centavos, ponto_de_venda, totem_id,
        conta_id, totem_conexao_id, totem_autorizacao_id) VALUES (999001, 'migracao-0151-com-desconto', 'retirada', 100, 0, 10, 'funcionario', 90, 'totem', 1, 1, 1, 1); COMMIT;`);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/0151 não volta/);
    expect((await estado()).coluna).toBe(true);
    await q(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM loja_pedido WHERE chave = 'migracao-0151-com-desconto'; COMMIT;`);
    expect(await reverterUltima(URL, calado)).toBe("0151");
    // A volta tira do papel do totem o que a 0151 deu, e devolve as funções e a regra letra por letra.
    expect(await permissoes()).toEqual({ desconto: false, autorizacao: false, premio: false, pedir: false, autorizar: false });
    expect(await estado()).toEqual(antes);
    await ida();
    expect(await estado()).toEqual(com);
  });
});
