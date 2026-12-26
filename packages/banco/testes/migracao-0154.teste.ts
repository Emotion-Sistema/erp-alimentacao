/**
 * Migração 0154 (totem, PR T2c: a sobremesa no fim do pedido e a regra das 3; decisão 0066, H17 a H23 e H140 a H153), com o
 * executor de verdade, num banco só deste arquivo, apagado no fim: a 0154 volta antes; a ida cria a coluna da rodada para depois,
 * o índice refeito (uma rodada não enviada por pedido, fora a para depois), as tabelas do pedido, do envio e da falta, os campos da
 * categoria e as permissões dos papéis; a volta, com uma rodada para depois, é recusada; sem ela, devolve tudo; ida de novo. As
 * regras em si têm teste nos papéis de verdade (packages/dominio/testes/totem-sobremesa.teste.ts). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0154");

const estado = async () =>
  (
    await q<{ coluna: boolean; categoria: number; tabelas: number; indice: string | null; paraDepois: string | null; gatilhos: number }>(`SELECT
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'pedido_rodada' AND column_name = 'para_depois') AS coluna,
      (SELECT count(*)::int FROM information_schema.columns WHERE table_name = 'categoria' AND column_name IN ('pode_ficar_para_depois', 'esconder_online_com')) AS categoria,
      (SELECT count(*)::int FROM pg_class WHERE relname IN ('pedido_rodada_depois_pedido', 'pedido_rodada_depois_envio', 'pedido_rodada_depois_falta', 'pedido_rodada_depois_encerrada') AND relkind = 'r') AS tabelas,
      (SELECT pg_get_indexdef(oid) FROM pg_class WHERE relname = 'pedido_rodada_uma_aberta') AS indice,
      (SELECT pg_get_indexdef(oid) FROM pg_class WHERE relname = 'pedido_rodada_uma_para_depois') AS "paraDepois",
      (SELECT count(*)::int FROM pg_trigger WHERE tgname IN ('pedido_rodada_para_depois_confere', 'pedido_item_para_depois_fechado', 'loja_pedido_para_depois_confere',
        'pedido_rodada_para_depois_com_motivo') AND NOT tgisinternal) AS gatilhos`)
  )[0]!;

const permissoes = async () =>
  (
    await q<{ totem: boolean; loja: boolean; lojaEnvio: boolean; worker: boolean }>(`SELECT
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'pedido_rodada' AND column_name = 'para_depois')
        AND has_column_privilege('erp_totem', 'pedido_rodada', 'para_depois', 'INSERT') AS totem,
      to_regclass('pedido_rodada_depois_pedido') IS NOT NULL AND has_table_privilege('erp_loja', 'pedido_rodada_depois_pedido', 'INSERT') AS loja,
      to_regclass('pedido_rodada_depois_envio') IS NOT NULL AND has_table_privilege('erp_loja', 'pedido_rodada_depois_envio', 'INSERT') AS "lojaEnvio",
      to_regclass('pedido_rodada_depois_envio') IS NOT NULL AND has_table_privilege('erp_worker', 'pedido_rodada_depois_envio', 'INSERT') AS worker`)
  )[0]!;

describe("migração 0154: a sobremesa no fim do pedido do totem e a regra das 3", () => {
  it("volta e vai de novo: a rodada para depois, o índice refeito, as tabelas e as permissões; sem PUBLIC; a volta recusada com rodada para depois", async () => {
    await q(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN CREATE ROLE erp_totem NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN CREATE ROLE erp_loja NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`);
    const antes = await estado();
    expect(antes).toMatchObject({ coluna: false, categoria: 0, tabelas: 0, paraDepois: null, gatilhos: 0 });
    expect(antes.indice).toMatch(/WHERE \(estado <> 'enviada'::text\)$/);
    expect(await permissoes()).toEqual({ totem: false, loja: false, lojaEnvio: false, worker: false });
    // Uma categoria "Sobremesas" já cadastrada passa a poder ficar para depois e some do app com 3 ou menos.
    await q(`INSERT INTO categoria (nome, ordem) VALUES ('Sobremesas', 70), ('Sobremesa da casa', 71)`);
    await ida();
    const com = await estado();
    expect(com).toMatchObject({ coluna: true, categoria: 2, tabelas: 4, gatilhos: 4 });
    expect(com.indice).toMatch(/UNIQUE INDEX pedido_rodada_uma_aberta .* WHERE \(\(estado <> 'enviada'::text\) AND \(NOT para_depois\)\)/);
    expect(com.paraDepois).toMatch(/UNIQUE INDEX pedido_rodada_uma_para_depois .* WHERE para_depois/);
    expect(await q(`SELECT nome, pode_ficar_para_depois AS depois, esconder_online_com AS com FROM categoria WHERE nome LIKE 'Sobremesa%' ORDER BY nome`)).toEqual([
      { nome: "Sobremesa da casa", depois: false, com: null },
      { nome: "Sobremesas", depois: true, com: 3 },
    ]);
    for (const f of [
      "sobremesa_prazo_minutos()",
      "pedido_rodada_para_depois_confere()",
      "pedido_item_para_depois_fechado()",
      "loja_pedido_para_depois_confere()",
      "pedido_rodada_depois_pedido_confere()",
      "pedido_rodada_depois_envio_confere()",
      "pedido_rodada_para_depois_com_motivo()",
      "pedido_rodada_depois_falta_confere()",
      "pedido_rodada_depois_encerrada_confere()",
    ])
      expect((await q<{ p: boolean }>(`SELECT has_function_privilege('public', '${f}', 'EXECUTE') AS p`))[0]!.p, f).toBe(false);
    // O totem grava a coluna nova; a loja só pede a sobremesa (nunca o envio); o worker grava o envio.
    expect(await permissoes()).toEqual({ totem: true, loja: true, lojaEnvio: false, worker: true });
    // Com uma rodada para depois, a volta é recusada (o histórico não se apaga). Gravada sem os gatilhos: só a regra da volta vale.
    await q(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO pedido_rodada (pedido_id, numero, criada_por, para_depois) VALUES (999001, 2, 1, true); COMMIT;`);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/0154 não volta/);
    expect((await estado()).coluna).toBe(true);
    await q(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM pedido_rodada WHERE para_depois; COMMIT;`);
    expect(await reverterUltima(URL, calado)).toBe("0154");
    expect(await permissoes()).toEqual({ totem: false, loja: false, lojaEnvio: false, worker: false });
    expect(await estado()).toEqual(antes);
    await ida();
    expect(await estado()).toEqual(com);
  });
});
