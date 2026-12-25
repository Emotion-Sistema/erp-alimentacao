/**
 * Migração 0114 (Clube E-MOTION, parte 5e: o limite de unidades do membro segue o item deixado "para depois"; decisão 0072,
 * H197), com o executor de verdade, num banco só deste arquivo, apagado no fim: as migrações de depois e a própria 0114 voltam
 * antes; a ida troca só a função (a origem pelo veio_de), com o caminho de busca fixo e as mesmas permissões; a volta
 * devolve a da 0112 letra por letra; ida de novo. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0114_teste";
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
  // As migrações de depois desta voltam primeiro; depois a própria 0114 (a ida do teste a aplica de novo).
  for (let v = await reverterUltima(URL, calado); v !== "0114"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0114").toBe(true);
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

const F = "clube_mesa_quantidade_do_dono(integer)";
const definicao = async () => (await q<{ d: string }>("SELECT pg_get_functiondef($1::regprocedure) AS d", [F]))[0]!.d;
const estado = async () =>
  (
    await q<Record<string, unknown>>(
      `SELECT p.proconfig AS config, p.prosecdef AS definer, p.provolatile AS volatil,
        has_function_privilege('public', p.oid, 'EXECUTE') AS publico,
        has_function_privilege('erp_loja', p.oid, 'EXECUTE') AS loja
       FROM pg_proc p WHERE p.oid = $1::regprocedure`,
      [F],
    )
  )[0]!;

describe("migração 0114: o limite do membro segue o item deixado para depois; ida, volta letra por letra e ida", () => {
  it("a volta devolve a função da 0112; a ida olha a origem pelo veio_de, com as mesmas permissões", { timeout: 120_000 }, async () => {
    // Antes (a 0114 voltou no começo): a função da 0112.
    const volta = await definicao();
    const antes = await estado();
    expect(volta).not.toContain("veio_de");
    expect(volta).toContain("x.pedido_item_id = i.id");
    expect(antes).toMatchObject({ config: ["search_path=pg_catalog, public, pg_temp"], definer: false, volatil: "s", publico: false, loja: false });

    expect(await migrar(URL, calado)).toEqual(["0114", ...[...depois].reverse()]);
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    const ida = await definicao();
    expect(ida).toContain("WITH RECURSIVE origem");
    expect(ida).toContain("a.id = o.veio_de");
    expect(await estado()).toEqual(antes);

    expect(await reverterUltima(URL, calado)).toBe("0114");
    expect(await definicao()).toBe(volta);
    expect(await estado()).toEqual(antes);
    expect(await migrar(URL, calado)).toEqual(["0114", ...[...depois].reverse()]);
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    expect(await definicao()).toBe(ida);
  });
});
