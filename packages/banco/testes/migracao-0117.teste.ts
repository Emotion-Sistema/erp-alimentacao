/**
 * Migração 0117 (a nota fiscal com o desconto do presente e do Clube da loja online no item; decisão 0048, H10, revista em 25/12/2026 com a
 * resposta do contador), com o executor de verdade, num banco só deste arquivo, apagado no fim: as migrações de depois e a
 * própria 0117 voltam antes; a ida cria a função (só leitura, SECURITY DEFINER com o caminho de busca fixo, fora do público e
 * da loja) e a tabela dos itens do Clube (só de inserção, só pelo gatilho); a volta recusa com registro (RC-17) e, sem, tira
 * tudo; ida de novo. Só dados fictícios.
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
const existe = async () =>
  (await q<{ n: number }>(`SELECT ((SELECT count(*) FROM pg_proc WHERE proname IN ('clube_presente_item_do_pedido', 'loja_pedido_grava_clube_item', 'loja_pedido_clube_item_so_pelo_pedido'))
    + (SELECT count(*) FROM pg_tables WHERE tablename = 'loja_pedido_clube_item') + (SELECT count(*) FROM pg_trigger WHERE tgname = 'loja_pedido_grava_clube_item'))::int AS n`))[0]!.n;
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
const tabela = async () =>
  (
    await q<Record<string, unknown>>(
      `SELECT has_table_privilege('erp_app', 'loja_pedido_clube_item', 'SELECT') AS app_le, has_table_privilege('erp_app', 'loja_pedido_clube_item', 'INSERT') AS app_grava,
        has_table_privilege('erp_worker', 'loja_pedido_clube_item', 'SELECT') AS worker_le, has_table_privilege('erp_worker', 'loja_pedido_clube_item', 'INSERT') AS worker_grava,
        has_table_privilege('erp_loja', 'loja_pedido_clube_item', 'SELECT') AS loja_le,
        (SELECT p.prosecdef FROM pg_proc p WHERE p.proname = 'loja_pedido_grava_clube_item') AS gatilho_definer`,
    )
  )[0]!;
const tabelas = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'"))[0]!.n;
/** Uma linha fictícia (só aqui: sem as chaves e sem o gatilho, pelo modo réplica) para a volta recusar. */
const comLinha = async (sim: boolean) => {
  await c.query("BEGIN");
  await c.query("SET LOCAL session_replication_role = replica");
  await c.query(sim ? "INSERT INTO loja_pedido_clube_item (pedido_item_id, loja_pedido_id) VALUES (999999, 999999)" : "DELETE FROM loja_pedido_clube_item");
  await c.query("COMMIT");
};

describe("migração 0117: a função do presente e os itens do Clube do pedido online na nota; ida, volta (recusada com registro) e ida", () => {
  it("a ida cria a função (leitura, definer, caminho fixo, sem público nem loja) e a tabela só de inserção; a volta recusa com registro e, sem, tira tudo", { timeout: 120_000 }, async () => {
    expect(await existe()).toBe(0);
    const antes = await tabelas();
    expect(await migrar(URL, calado)).toEqual(["0117", ...[...depois].reverse()]);
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    expect(await existe()).toBe(5);
    expect(await estado()).toEqual({ config: ["search_path=pg_catalog, public, pg_temp"], definer: true, volatil: "s", publico: false, loja: false, app: true, worker: true });
    expect(await tabela()).toEqual({ app_le: true, app_grava: false, worker_le: true, worker_grava: false, loja_le: false, gatilho_definer: true });
    expect(await tabelas()).toBe(antes + 1);
    // Sem uso de presente no pedido: nada. O dono das tabelas gravando direto, sem a marca do gatilho: recusado pela trava contra
    // engano (quem barra a gestão e o worker é a permissão, conferida acima).
    expect(await q("SELECT * FROM clube_presente_item_do_pedido(1)")).toEqual([]);
    await expect(c.query("INSERT INTO loja_pedido_clube_item (pedido_item_id, loja_pedido_id) VALUES (1, 1)")).rejects.toThrow(/só são gravados pelo banco/);

    // Com registro: a volta recusa (RC-17) e nada muda.
    await comLinha(true);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/não volta/);
    expect(await existe()).toBe(5);
    await comLinha(false);
    expect(await reverterUltima(URL, calado)).toBe("0117");
    expect(await existe()).toBe(0);
    expect(await tabelas()).toBe(antes);
    expect(await migrar(URL, calado)).toEqual(["0117", ...[...depois].reverse()]);
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    expect(await existe()).toBe(5);
  });
});
