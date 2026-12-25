/**
 * Migração 0111 (Clube E-MOTION, ajuste 5c: só 2 comandas por dia ganham pontos e o registro dos sócios; decisão 0072, H109
 * com teto 2 e H150 a H155), com o executor de verdade, num banco só deste arquivo, apagado no fim: as migrações de depois
 * voltam antes; ida (a marca ganha_pontos sem valor padrão, os índices, as 2 funções trocadas com o caminho de busca fixo e
 * as mesmas permissões); a volta é RECUSADA com comanda identificada sem pontos; volta (as 2 funções voltam letra por letra,
 * a coluna e os índices saem); e ida de novo. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0111_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;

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
  // As migrações de depois desta voltam primeiro; depois a própria 0111 (a ida do teste a aplica de novo).
  for (let v = await reverterUltima(URL, calado); v !== "0111"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0111").toBe(true);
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

const TROCADAS = ["clube_comanda_identificar(integer, text, integer)", "clube_pontos_da_comanda(integer)"];
const definicoes = async () => Promise.all(TROCADAS.map(async (f) => (await q<{ d: string }>("SELECT pg_get_functiondef($1::regprocedure) AS d", [f]))[0]!.d));
const coluna = async () =>
  (await q<{ nulo: string; padrao: string | null }>("SELECT is_nullable AS nulo, column_default AS padrao FROM information_schema.columns WHERE table_name = 'pedido_clube' AND column_name = 'ganha_pontos'"))[0] ??
  null;
const indices = async () => (await q<{ i: string }>("SELECT indexname::text AS i FROM pg_indexes WHERE tablename = 'pedido_clube' AND indexname IN ('pedido_clube_conta_em', 'pedido_clube_em') ORDER BY 1")).map((r) => r.i);
const privilegios = async () =>
  (
    await q<Record<string, boolean>>(`SELECT
      has_function_privilege('erp_app', 'clube_comanda_identificar(integer, text, integer)', 'EXECUTE') AS app_identifica,
      has_function_privilege('erp_worker', 'clube_comanda_identificar(integer, text, integer)', 'EXECUTE') AS worker_identifica,
      has_function_privilege('erp_loja', 'clube_comanda_identificar(integer, text, integer)', 'EXECUTE') AS loja_identifica,
      has_function_privilege('erp_worker', 'clube_pontos_da_comanda(integer)', 'EXECUTE') AS worker_pontos,
      has_function_privilege('erp_loja', 'clube_pontos_da_comanda(integer)', 'EXECUTE') AS loja_pontos,
      has_table_privilege('erp_app', 'pedido_clube', 'SELECT') AS app_le,
      has_table_privilege('erp_app', 'pedido_clube', 'INSERT') AS app_insere,
      has_table_privilege('erp_app', 'pedido_clube', 'UPDATE') AS app_muda,
      has_table_privilege('erp_worker', 'pedido_clube', 'SELECT') AS worker_le,
      EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid IN ('clube_comanda_identificar(integer, text, integer)'::regprocedure, 'clube_pontos_da_comanda(integer)'::regprocedure) AND a.grantee = 0) AS publico`)
  )[0]!;
const semGatilhos = async (texto: string) => {
  await c.query("BEGIN");
  await c.query("SET LOCAL session_replication_role = replica");
  await c.query(texto);
  await c.query("COMMIT");
};

describe("migração 0111: o teto de 2 comandas com pontos; ida, volta recusada, volta letra por letra e ida", () => {
  it("a ida marca cada identificação; a volta é recusada com comanda sem pontos; a volta devolve as funções da 0106; a ida de novo", { timeout: 120_000 }, async () => {
    expect(await coluna()).toBeNull();
    const antes = { defs: await definicoes(), priv: await privilegios() };
    expect(antes.defs[0]).toContain(">= 5 THEN");

    expect(await migrar(URL, calado)).toEqual(["0111", ...[...depois].reverse()]);
    // As de depois voltam de novo: o teste mexe só na 0111.
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    // Sem valor padrão: só a função diz se a comanda ganha pontos.
    expect(await coluna()).toEqual({ nulo: "NO", padrao: null });
    expect(await indices()).toEqual(["pedido_clube_conta_em", "pedido_clube_em"]);
    const trocadas = await definicoes();
    for (const [i, d] of trocadas.entries()) expect(d, TROCADAS[i]).not.toBe(antes.defs[i]);
    expect(trocadas[0]).toContain(") < 2;");
    expect(trocadas[0]).toContain("identificado_sem_pontos:");
    expect(trocadas[1]).toContain("ganha_pontos");
    // As mesmas permissões de antes (CREATE OR REPLACE guarda as da 0106): a gestão executa a identificação, a loja e o
    // worker não; ninguém grava direto em pedido_clube; nada para PUBLIC.
    expect(await privilegios()).toEqual(antes.priv);
    expect(antes.priv).toMatchObject({ app_identifica: true, worker_identifica: false, loja_identifica: false, app_insere: false, app_muda: false, worker_le: false, publico: false });
    expect(
      await q("SELECT p.proname FROM pg_proc p WHERE p.proname IN ('clube_comanda_identificar', 'clube_pontos_da_comanda') AND NOT coalesce('search_path=pg_catalog, public, pg_temp' = ANY (p.proconfig), false)"),
    ).toEqual([]);

    // A volta é recusada com uma comanda identificada sem pontos (uma linha fictícia, só no banco de teste).
    await semGatilhos("INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por, ganha_pontos) VALUES (999999, 999999, 999999, 999999, false)");
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/identificada sem pontos/);
    expect(await coluna()).toEqual({ nulo: "NO", padrao: null });
    await semGatilhos("DELETE FROM pedido_clube");
    // Com pontos (a regra de antes), a volta passa.
    await semGatilhos("INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por, ganha_pontos) VALUES (999999, 999999, 999999, 999999, true)");
    expect(await reverterUltima(URL, calado)).toBe("0111");
    expect(await coluna()).toBeNull();
    expect(await indices()).toEqual([]);
    expect(await definicoes()).toEqual(antes.defs);
    expect(await privilegios()).toEqual(antes.priv);
    await semGatilhos("DELETE FROM pedido_clube");

    expect(await migrar(URL, calado)).toEqual(["0111", ...[...depois].reverse()]);
    // As de depois voltam de novo para comparar: a 0112 (o Clube no QR da mesa) troca as mesmas 2 funções.
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    expect(await definicoes()).toEqual(trocadas);
    expect(await coluna()).toEqual({ nulo: "NO", padrao: null });
  });
});
