/**
 * Migração 0117 (a nota fiscal com o desconto do presente do Clube no item; decisão 0048, H10, revista em 25/12/2026 com a
 * resposta do contador), com o executor de verdade, num banco só deste arquivo, apagado no fim: as migrações de depois e a
 * própria 0117 voltam antes; a ida cria só a função (só leitura, SECURITY DEFINER com o caminho de busca fixo, fora do
 * público e da loja, para o aplicativo e o worker); a volta a tira; ida de novo. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0117_teste";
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
  // As migrações de depois desta voltam primeiro; depois a própria 0117 (a ida do teste a aplica de novo).
  for (let v = await reverterUltima(URL, calado); v !== "0117"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0117").toBe(true);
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

const F = "clube_presente_item_do_pedido(integer)";
const existe = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'clube_presente_item_do_pedido'"))[0]!.n;
const estado = async () =>
  (
    await q<Record<string, unknown>>(
      `SELECT p.proconfig AS config, p.prosecdef AS definer, p.provolatile AS volatil,
        has_function_privilege('public', p.oid, 'EXECUTE') AS publico,
        has_function_privilege('erp_loja', p.oid, 'EXECUTE') AS loja,
        has_function_privilege('erp_app', p.oid, 'EXECUTE') AS app,
        has_function_privilege('erp_worker', p.oid, 'EXECUTE') AS worker
       FROM pg_proc p WHERE p.oid = $1::regprocedure`,
      [F],
    )
  )[0]!;
const tabelas = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'"))[0]!.n;

describe("migração 0117: a função do item do presente na nota; ida, volta e ida", () => {
  it("a ida cria só a função (leitura, definer, caminho fixo, sem público nem loja); a volta a tira; nenhuma tabela muda", { timeout: 120_000 }, async () => {
    expect(await existe()).toBe(0);
    const antes = await tabelas();
    expect(await migrar(URL, calado)).toEqual(["0117", ...[...depois].reverse()]);
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    expect(await estado()).toEqual({ config: ["search_path=pg_catalog, public, pg_temp"], definer: true, volatil: "s", publico: false, loja: false, app: true, worker: true });
    expect(await tabelas()).toBe(antes);
    // Sem uso de presente no pedido: nada.
    expect(await q("SELECT * FROM clube_presente_item_do_pedido(1)")).toEqual([]);

    expect(await reverterUltima(URL, calado)).toBe("0117");
    expect(await existe()).toBe(0);
    expect(await tabelas()).toBe(antes);
    expect(await migrar(URL, calado)).toEqual(["0117", ...[...depois].reverse()]);
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    expect(await existe()).toBe(1);
  });
});
