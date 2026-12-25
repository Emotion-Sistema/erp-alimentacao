/**
 * Migração 0113 (E29 parte 5, decisão 0073, H79 e H80: os ajustes finais do pagar na entrega), com o executor de verdade, num
 * banco só deste arquivo, apagado no fim: ida (a decisão dos sócios só de inserção, o incidente com a decisão, o gatilho adiado
 * de quem pediu o cancelamento); volta recusada com decisão gravada (RC-17); volta (tudo some e o incidente volta a ser o da
 * 0110 letra por letra); e ida de novo. As regras (o Outro motivo, só os sócios, o cancelamento conferido) estão em
 * packages/dominio/testes/entregas-na-entrega.teste.ts. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0113_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0113", ...[...depois].reverse()]);

beforeAll(async () => {
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0113"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0113").toBe(true);
    depois.push(v!);
  }
  c = new pg.Client({ connectionString: URL });
  await c.connect();
}, 120_000);

afterAll(async () => {
  await c?.end();
  const admin = new globalThis.URL(URL);
  const nome = decodeURIComponent(admin.pathname.slice(1));
  admin.pathname = "/postgres";
  const a = new pg.Client({ connectionString: admin.href });
  await a.connect();
  try {
    await a.query(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`);
  } finally {
    await a.end();
  }
});

const FUNCOES = ["loja_na_entrega_cancelamento_confere", "loja_na_entrega_decisao_confere", "loja_na_entrega_para_decidir"];
const tabela = async () => (await q<{ t: string }>("SELECT tablename::text AS t FROM pg_tables WHERE schemaname = 'public' AND tablename = 'loja_na_entrega_decisao'")).map((r) => r.t);
const funcoes = async () => (await q<{ f: string }>("SELECT proname::text AS f FROM pg_proc WHERE proname = ANY($1::text[]) ORDER BY 1", [FUNCOES])).map((r) => r.f);
const doIncidente = async () => (await q<{ d: string }>("SELECT pg_get_functiondef('loja_na_entrega_incidente'::regproc) AS d"))[0]!.d;
const gatilhosDoCancelamento = async () =>
  (await q<{ g: string }>("SELECT tgname::text AS g FROM pg_trigger WHERE NOT tgisinternal AND tgrelid = 'loja_na_entrega_cancelamento'::regclass ORDER BY 1")).map((r) => r.g);
const semGatilhos = async (texto: string, valores: unknown[] = []) => {
  await c.query("BEGIN");
  await c.query("SET LOCAL session_replication_role = replica");
  await c.query(texto, valores);
  await c.query("COMMIT");
};

describe("migração 0113: os ajustes finais do pagar na entrega; ida, volta recusada com dados, volta e ida", () => {
  it("a ida cria a decisão só de inserção e confere quem pediu o cancelamento; a volta é recusada com decisão; sem ela devolve a 0110", { timeout: 120_000 }, async () => {
    expect(await tabela()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    const antes = await doIncidente();
    expect(antes).not.toMatch(/loja_na_entrega_decisao/);
    const gatilhosAntes = await gatilhosDoCancelamento();
    expect(gatilhosAntes).not.toContain("loja_na_entrega_cancelamento_confere");

    await ida();
    expect(await tabela()).toEqual(["loja_na_entrega_decisao"]);
    expect(await funcoes()).toEqual(FUNCOES);
    expect(await doIncidente()).toMatch(/loja_na_entrega_decisao d WHERE d\.loja_pedido_id = o\.id AND d\.suspende/);
    const g = (await q<{ g: string }>("SELECT tgname::text AS g FROM pg_trigger WHERE NOT tgisinternal AND tgrelid = 'loja_na_entrega_decisao'::regclass ORDER BY 1")).map((r) => r.g);
    expect(g).toEqual(["loja_na_entrega_decisao_confere", "loja_na_entrega_decisao_imutavel", "loja_na_entrega_decisao_sem_truncate"]);
    // O gatilho de quem pediu o cancelamento é adiado (no fim da transação, junto do fim "cancelado").
    expect(await q("SELECT tgdeferrable AS a, tginitdeferred AS b FROM pg_trigger WHERE tgname = 'loja_na_entrega_cancelamento_confere'")).toEqual([{ a: true, b: true }]);
    // Todas as funções com o caminho de busca fixo e sem EXECUTE para PUBLIC (o incidente também, trocado).
    const todas = [...FUNCOES, "loja_na_entrega_incidente"];
    expect(await q("SELECT proname::text AS f FROM pg_proc WHERE proname = ANY($1::text[]) AND NOT ('search_path=pg_catalog, public, pg_temp' = ANY(coalesce(proconfig, '{}')))", [todas])).toEqual([]);
    expect(await q("SELECT proname::text AS f FROM pg_proc WHERE proname = ANY($1::text[]) AND has_function_privilege('public', oid, 'EXECUTE')", [todas])).toEqual([]);
    // O motivo: ao menos 10 letras, sem controle, sem espaço nas pontas (a mesma regra das outras justificativas).
    const regra = (await q<{ d: string }>("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'loja_na_entrega_decisao_motivo'"))[0]!.d;
    expect(regra).toMatch(/>= 10/);
    // Nada se apaga: a decisão é só de inserção.
    await semGatilhos("INSERT INTO loja_na_entrega_decisao (loja_pedido_id, suspende, motivo, por) VALUES (-1, true, 'Decisão fictícia de teste', -1)");
    await expect(q("UPDATE loja_na_entrega_decisao SET suspende = false")).rejects.toThrow(/RC-17/);
    await expect(q("DELETE FROM loja_na_entrega_decisao")).rejects.toThrow(/RC-17/);

    // As migrações que vieram depois saem antes: a recusa é da volta da 0113.
    for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/Volta da 0113 recusada/);
    expect(await tabela()).toEqual(["loja_na_entrega_decisao"]);
    await semGatilhos("DELETE FROM loja_na_entrega_decisao");

    // A volta (só em teste e sem dados): tudo some; o incidente e os gatilhos do cancelamento voltam aos da 0110.
    expect(await reverterUltima(URL, calado)).toBe("0113");
    expect(await tabela()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    expect(await doIncidente()).toBe(antes);
    expect(await gatilhosDoCancelamento()).toEqual(gatilhosAntes);
    await ida();
    expect(await tabela()).toEqual(["loja_na_entrega_decisao"]);
  });
});
