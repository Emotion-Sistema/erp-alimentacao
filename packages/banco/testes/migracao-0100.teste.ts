/**
 * Migração 0100 (Clube E-MOTION, parte 7: a aba dos sócios; decisão 0072), com o executor de verdade, num banco só deste
 * arquivo, apagado no fim: ida (os carrinhos dos membros, as funções e o gatilho da exclusão, o aceite 2026-12-24b, as
 * permissões de cada papel); volta (o aceite volta letra por letra à versão da 0098, nada da 0100 fica); a volta é RECUSADA
 * com um carrinho guardado; e ida de novo. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0100_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0100", ...[...depois].reverse()]);
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  expect(await reverterUltima(URL, calado)).toBe("0100");
};

beforeAll(async () => {
  const base = new pg.Client({ connectionString: URL_TESTE });
  await base.connect();
  try {
    await base.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN CREATE ROLE erp_loja NOLOGIN; END IF;
    END $$`);
  } finally {
    await base.end();
  }
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0100"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0100").toBe(true);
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

const NOVAS = ["clube_carrinho_guardar(integer,text,jsonb)", "clube_carrinhos_da_conta_apagada()", "clube_carrinhos_por_conta()", "clube_carrinhos_vencer()"];
const tabela = async () => (await q<{ t: string }>("SELECT c.relname::text AS t FROM pg_class c WHERE c.relname = 'clube_carrinho' AND c.relkind = 'r'")).map((r) => r.t);
const funcoesNovas = async () => (await q<{ f: string }>("SELECT p.oid::regprocedure::text AS f FROM pg_proc p WHERE replace(p.oid::regprocedure::text, ' ', '') = ANY($1)", [NOVAS])).map((r) => r.f.replace(/ /g, "")).sort();
const gatilho = async () => (await q<{ t: string }>("SELECT tgname::text AS t FROM pg_trigger WHERE tgname = 'clube_carrinhos_da_conta_apagada'")).map((r) => r.t);
const aceite = async () => (await q<{ v: string }>("SELECT clube_versao_do_aceite('clube') AS v"))[0]!.v;
const definicaoDoAceite = async () => (await q<{ d: string }>("SELECT pg_get_functiondef('clube_versao_do_aceite(text)'::regprocedure) AS d"))[0]!.d;

describe("migração 0100: os carrinhos dos membros e o aceite 2026-12-24b; ida, volta e ida", () => {
  it("a ida cria; a volta tira tudo e devolve o aceite letra por letra; recusada com carrinho guardado", { timeout: 120_000 }, async () => {
    expect(await tabela()).toEqual([]);
    expect(await funcoesNovas()).toEqual([]);
    expect(await aceite()).toBe("2026-12-24");
    const aceiteAntes = await definicaoDoAceite();
    await ida();
    expect(await tabela()).toEqual(["clube_carrinho"]);
    expect(await funcoesNovas()).toEqual([...NOVAS].sort());
    expect(await gatilho()).toEqual(["clube_carrinhos_da_conta_apagada"]);
    expect(await aceite()).toBe("2026-12-24b");
    // (A ida aplica também a 0108, que troca o aceite das ofertas para 2026-12-24.)
    expect(await definicaoDoAceite()).toBe(aceiteAntes.replace("'2026-12-24'", "'2026-12-24b'").replace("WHEN 'ofertas' THEN '2026-12-19'", "WHEN 'ofertas' THEN '2026-12-24'"));
    // As novas com o caminho de busca fixo; nenhuma executa para PUBLIC.
    const cfg = await q<{ f: string; cfg: string[] | null; publico: boolean }>(
      "SELECT p.oid::regprocedure::text AS f, p.proconfig AS cfg, has_function_privilege('public', p.oid, 'EXECUTE') AS publico FROM pg_proc p WHERE replace(p.oid::regprocedure::text, ' ', '') = ANY($1)",
      [NOVAS],
    );
    expect(cfg).toHaveLength(NOVAS.length);
    for (const x of cfg) expect([x.f, x.cfg, x.publico]).toEqual([x.f, ["search_path=pg_catalog, public, pg_temp"], false]);
    // Os carrinhos: a gestão só lê; o worker e a loja não leem; ninguém grava nem apaga direto. A loja guarda pela função; o
    // worker apaga os vencidos pela função; a gestão não executa nenhuma das duas.
    const papeis = await q<{ p: string; ler: boolean; inserir: boolean; mudar: boolean; apagar: boolean; guardar: boolean; vencer: boolean }>(
      `SELECT r.rolname::text AS p, has_table_privilege(r.rolname, 'clube_carrinho', 'SELECT') AS ler,
        has_table_privilege(r.rolname, 'clube_carrinho', 'INSERT') AS inserir, has_table_privilege(r.rolname, 'clube_carrinho', 'UPDATE') AS mudar,
        has_table_privilege(r.rolname, 'clube_carrinho', 'DELETE') AS apagar,
        has_function_privilege(r.rolname, 'clube_carrinho_guardar(integer, text, jsonb)', 'EXECUTE') AS guardar,
        has_function_privilege(r.rolname, 'clube_carrinhos_vencer()', 'EXECUTE') AS vencer
       FROM pg_roles r WHERE r.rolname IN ('erp_app', 'erp_worker', 'erp_loja') ORDER BY 1`,
    );
    expect(papeis).toEqual([
      { p: "erp_app", ler: true, inserir: false, mudar: false, apagar: false, guardar: false, vencer: false },
      { p: "erp_loja", ler: false, inserir: false, mudar: false, apagar: false, guardar: true, vencer: false },
      { p: "erp_worker", ler: false, inserir: false, mudar: false, apagar: false, guardar: false, vencer: true },
    ]);

    // Recusada com um carrinho guardado (a volta apagaria o que o aceite promete guardar até o prazo).
    const conta = (await q<{ id: number }>("INSERT INTO cliente_conta DEFAULT VALUES RETURNING id"))[0]!.id;
    await q("BEGIN");
    try {
      await q(`INSERT INTO clube_carrinho (conta_id, chave, itens) VALUES ($1, 'chave-0100-teste', '[{"produtoId": 1, "quantidade": 1}]')`, [conta]);
      const { readFileSync } = await import("node:fs");
      const { join } = await import("node:path");
      const texto = readFileSync(join(import.meta.dirname, "..", "migracoes", "0100_clube_aba_dos_socios.down.sql"), "utf8");
      await expect(q(texto)).rejects.toThrow(/A 0100 não volta/);
    } finally {
      await q("ROLLBACK");
    }
    // Sem carrinho: a volta passa, tira tudo e o aceite volta ao texto de antes.
    await volta();
    expect(await tabela()).toEqual([]);
    expect(await funcoesNovas()).toEqual([]);
    expect(await gatilho()).toEqual([]);
    expect(await aceite()).toBe("2026-12-24");
    expect(await definicaoDoAceite()).toBe(aceiteAntes);
    await ida();
    expect(await tabela()).toEqual(["clube_carrinho"]);
    expect(await aceite()).toBe("2026-12-24b");
  });
});
