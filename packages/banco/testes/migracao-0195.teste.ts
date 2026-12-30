/**
 * Migração 0195 (os erros da conferência dos pagamentos online; revisão das filas, PR 461, pendência 3; revisão do PR 719), com
 * o executor de verdade, num banco só deste arquivo, apagado no fim: a ida cria a tabela vazia e põe o Pix online desistido na
 * regra da anonimização (0177); o total só sobe, os seguidos podem voltar a zero, a desistência não muda nem some, nada se apaga
 * (RC-17); as permissões por coluna (só o worker); a volta sem dados devolve a função da 0177 letra por letra e, com dados, é
 * recusada. A regra em si tem teste em packages/dominio/testes/loja-pagamento.teste.ts ("revisão das filas (PR 461)").
 * A `ida` aqui é a idaSoDela (as migrações de depois já voltam); a volta é só a dela (reverterUltima).
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, c, q, idaSoDela, semGatilhos } = bancoDaMigracao("0195");

const existe = async () =>
  (
    await q<{ tabela: boolean; funcao: boolean }>(`SELECT to_regclass('public.loja_pagamento_erro') IS NOT NULL AS tabela,
      EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'loja_pagamento_erro_so_avanca') AS funcao`)
  )[0]!;
const regra = async () => (await q<{ f: string }>("SELECT pg_get_functiondef('loja_pedido_anonimizavel(integer)'::regprocedure) AS f"))[0]!.f;
async function comoPapel<T>(papel: string, fn: (x: pg.Client) => Promise<T>): Promise<T> {
  const u = new globalThis.URL(URL);
  u.searchParams.set("options", `-c role=${papel}`);
  const x = new pg.Client({ connectionString: u.href });
  await x.connect();
  try {
    return await fn(x);
  } finally {
    await x.end();
  }
}

describe("migração 0195: os erros da conferência dos pagamentos online", () => {
  it("vai e volta; a regra da anonimização ganha o Pix desistido e volta igual; a contagem; as permissões; com dados, a volta é recusada", { timeout: 120_000 }, async () => {
    expect(await existe()).toEqual({ tabela: false, funcao: false });
    const daDe177 = await regra();
    expect(daDe177).not.toContain("pagamento_sem_conferir");
    await idaSoDela();
    expect(await existe()).toEqual({ tabela: true, funcao: true });
    expect(await regra()).toContain("loja_online.pagamento_sem_conferir");
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM loja_pagamento_erro"))[0]!.n).toBe(0);
    // As permissões que a implantação aplica: só o worker, só nas colunas que usa; a gestão, a loja e o totem nada.
    await c.query(PERMISSOES_DAS_TABELAS);
    const p = (
      await q<Record<string, boolean>>(`SELECT
        has_any_column_privilege('erp_app', 'loja_pagamento_erro', 'SELECT') OR has_any_column_privilege('erp_app', 'loja_pagamento_erro', 'INSERT')
          OR has_any_column_privilege('erp_app', 'loja_pagamento_erro', 'UPDATE') AS gestao,
        has_any_column_privilege('erp_loja', 'loja_pagamento_erro', 'SELECT') OR has_any_column_privilege('erp_totem', 'loja_pagamento_erro', 'SELECT') AS publicos,
        has_table_privilege('erp_worker', 'loja_pagamento_erro', 'DELETE') OR has_table_privilege('erp_worker', 'loja_pagamento_erro', 'TRUNCATE')
          OR has_column_privilege('erp_worker', 'loja_pagamento_erro', 'primeira_em', 'UPDATE') OR has_column_privilege('erp_worker', 'loja_pagamento_erro', 'seguidos', 'INSERT') AS demais,
        has_column_privilege('erp_worker', 'loja_pagamento_erro', 'loja_pagamento_id', 'INSERT') AND has_column_privilege('erp_worker', 'loja_pagamento_erro', 'seguidos', 'UPDATE')
          AND has_column_privilege('erp_worker', 'loja_pagamento_erro', 'desistiu_em', 'UPDATE') AND has_column_privilege('erp_worker', 'loja_pagamento_erro', 'seguidos', 'SELECT') AS worker`)
    )[0]!;
    expect(p).toEqual({ gestao: false, publicos: false, demais: false, worker: true });
    // Uma linha fictícia (sem o pagamento de verdade: só os gatilhos desligados aceitam a chave estrangeira solta).
    await semGatilhos("INSERT INTO loja_pagamento_erro (loja_pagamento_id) VALUES (987654)");
    const sel = async () => (await q<{ seguidos: number; total: number; desistiu: boolean }>("SELECT seguidos, total, desistiu_em IS NOT NULL AS desistiu FROM loja_pagamento_erro WHERE loja_pagamento_id = 987654"))[0]!;
    expect(await sel()).toEqual({ seguidos: 1, total: 1, desistiu: false });
    await q("UPDATE loja_pagamento_erro SET seguidos = seguidos + 1, total = total + 1, ultima_em = clock_timestamp() WHERE loja_pagamento_id = 987654");
    expect(await sel()).toEqual({ seguidos: 2, total: 2, desistiu: false });
    // A resposta válida zera os seguidos; o total fica.
    await q("UPDATE loja_pagamento_erro SET seguidos = 0 WHERE loja_pagamento_id = 987654");
    expect(await sel()).toEqual({ seguidos: 0, total: 2, desistiu: false });
    await expect(q("UPDATE loja_pagamento_erro SET total = 1 WHERE loja_pagamento_id = 987654")).rejects.toThrow(/só sobem/);
    await expect(q("UPDATE loja_pagamento_erro SET seguidos = 3 WHERE loja_pagamento_id = 987654")).rejects.toThrow(/loja_pagamento_erro_ordem/);
    await expect(q("UPDATE loja_pagamento_erro SET seguidos = -1 WHERE loja_pagamento_id = 987654")).rejects.toThrow(/seguidos_check/);
    await expect(q("UPDATE loja_pagamento_erro SET primeira_em = primeira_em - interval '1 hour' WHERE loja_pagamento_id = 987654")).rejects.toThrow(/só sobem/);
    await expect(q("UPDATE loja_pagamento_erro SET ultima_em = primeira_em - interval '1 second' WHERE loja_pagamento_id = 987654")).rejects.toThrow(/só sobem|loja_pagamento_erro_ordem/);
    await q("UPDATE loja_pagamento_erro SET desistiu_em = clock_timestamp() WHERE loja_pagamento_id = 987654");
    expect(await sel()).toEqual({ seguidos: 0, total: 2, desistiu: true });
    await expect(q("UPDATE loja_pagamento_erro SET desistiu_em = NULL WHERE loja_pagamento_id = 987654")).rejects.toThrow(/desistência não muda/);
    await expect(q("UPDATE loja_pagamento_erro SET desistiu_em = desistiu_em + interval '1 second' WHERE loja_pagamento_id = 987654")).rejects.toThrow(/desistência não muda/);
    // O worker conta pela permissão dele (a mesma soma atômica do código); a gestão nem lê.
    await comoPapel("erp_worker", (x) =>
      x.query(
        "INSERT INTO loja_pagamento_erro (loja_pagamento_id) VALUES (987654) ON CONFLICT (loja_pagamento_id) DO UPDATE SET seguidos = loja_pagamento_erro.seguidos + 1, total = loja_pagamento_erro.total + 1, ultima_em = greatest(loja_pagamento_erro.ultima_em, clock_timestamp()) RETURNING seguidos, desistiu_em IS NOT NULL AS desistiu",
      ),
    );
    expect(await sel()).toEqual({ seguidos: 1, total: 3, desistiu: true });
    await expect(comoPapel("erp_app", (x) => x.query("SELECT seguidos FROM loja_pagamento_erro"))).rejects.toThrow(/permission denied/);
    await expect(q("DELETE FROM loja_pagamento_erro")).rejects.toThrow(/RC-17/);
    await expect(q("TRUNCATE loja_pagamento_erro")).rejects.toThrow(/RC-17/);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/0195 não volta/);
    expect(await existe()).toEqual({ tabela: true, funcao: true });
    await semGatilhos("DELETE FROM loja_pagamento_erro");
    expect(await reverterUltima(URL, calado)).toBe("0195");
    expect(await existe()).toEqual({ tabela: false, funcao: false });
    // A regra da anonimização volta à da 0177, letra por letra.
    expect(await regra()).toBe(daDe177);
  });
});
