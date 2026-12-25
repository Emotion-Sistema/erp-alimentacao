/**
 * Migração 0115 (Clube E-MOTION: o presente de desconto em produto também pelo QR Code da mesa; decisão 0072, H198 a H206),
 * com o executor de verdade, num banco só deste arquivo, apagado no fim: as migrações de depois e a própria 0115 voltam
 * antes; ida (a escolha só de inserção, o uso da 6a aceitando o celular da mesa, o gatilho do envio, as funções novas com o
 * caminho de busca fixo e sem PUBLIC, as permissões mínimas de cada papel); a volta é RECUSADA com presente escolhido pela
 * mesa; volta (as 2 funções trocadas letra por letra, a coluna e a regra de antes); e ida de novo. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0115_teste";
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
  // As migrações de depois desta voltam primeiro; depois a própria 0115 (a ida do teste a aplica de novo).
  for (let v = await reverterUltima(URL, calado); v !== "0115"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0115").toBe(true);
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

const TROCADAS = ["clube_mesa_descontos_por_conta(integer)", "clube_presente_uso_so_desfaz()"];
const NOVAS = [
  "clube_mesa_descontos_so_do_clube(integer)",
  "clube_mesa_presentes_da_comanda(integer)",
  "clube_mesa_presente(text, text, integer)",
  "clube_mesa_presente_da_sessao(text)",
  "pedido_rodada_clube_presente()",
  "pedido_rodada_clube_travas()",
];
const definicoes = async () => Promise.all(TROCADAS.map(async (f) => (await q<{ d: string }>("SELECT pg_get_functiondef($1::regprocedure) AS d", [f]))[0]!.d));
const novas = async () => (await q<{ f: string }>("SELECT to_regprocedure(x)::text AS f FROM unnest($1::text[]) x", [NOVAS])).map((r) => r.f).filter(Boolean);
const tabela = async () => (await q<{ t: string }>("SELECT to_regclass('mesa_sessao_clube_presente')::text AS t"))[0]!.t;
const colunas = async () =>
  (
    await q<{ c: string; nulo: string }>(
      "SELECT column_name::text AS c, is_nullable::text AS nulo FROM information_schema.columns WHERE table_name = 'clube_presente_uso' AND column_name IN ('loja_pedido_id', 'mesa_link_id') ORDER BY 1",
    )
  ).map((r) => `${r.c}:${r.nulo}`);
const privilegios = async () =>
  (
    await q<Record<string, boolean>>(`SELECT
      has_table_privilege('erp_app', 'mesa_sessao_clube_presente', 'SELECT') AS app_le,
      has_table_privilege('erp_app', 'mesa_sessao_clube_presente', 'INSERT') AS app_insere,
      has_table_privilege('erp_worker', 'mesa_sessao_clube_presente', 'SELECT') AS worker_le,
      has_table_privilege('erp_loja', 'mesa_sessao_clube_presente', 'SELECT') AS loja_le,
      has_function_privilege('erp_loja', 'clube_mesa_presente(text, text, integer)', 'EXECUTE') AS loja_escolhe,
      has_function_privilege('erp_app', 'clube_mesa_presente(text, text, integer)', 'EXECUTE') AS app_escolhe,
      has_function_privilege('erp_worker', 'clube_mesa_presente(text, text, integer)', 'EXECUTE') AS worker_escolhe,
      has_function_privilege('erp_loja', 'clube_mesa_presente_da_sessao(text)', 'EXECUTE') AS loja_le_o_seu,
      has_function_privilege('erp_app', 'clube_mesa_presente_da_sessao(text)', 'EXECUTE') AS app_le_o_seu,
      EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = ANY ((SELECT array_agg(to_regprocedure(x)) FROM unnest($1::text[]) x)::oid[]) AND a.grantee = 0) AS publico`, [NOVAS])
  )[0]!;
const semGatilhos = async (texto: string) => {
  await c.query("BEGIN");
  await c.query("SET LOCAL session_replication_role = replica");
  await c.query(texto);
  await c.query("COMMIT");
};

describe("migração 0115: o presente do Clube pelo QR da mesa; ida, volta recusada, volta letra por letra e ida", () => {
  it("a ida cria a escolha, o uso pela mesa e o gatilho; a volta é recusada com presente escolhido; a volta devolve tudo; a ida de novo", { timeout: 120_000 }, async () => {
    expect(await tabela()).toBeNull();
    expect(await novas()).toEqual([]);
    const antes = { defs: await definicoes(), colunas: await colunas() };
    expect(antes.colunas).toEqual(["loja_pedido_id:NO"]);

    expect(await migrar(URL, calado)).toEqual(["0115", ...[...depois].reverse()]);
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    expect(await tabela()).toBe("mesa_sessao_clube_presente");
    expect((await novas()).length).toBe(NOVAS.length);
    expect(await colunas()).toEqual(["loja_pedido_id:YES", "mesa_link_id:YES"]);
    const trocadas = await definicoes();
    for (const [i, d] of trocadas.entries()) expect(d, TROCADAS[i]).not.toBe(antes.defs[i]);
    expect(trocadas[0]).toContain("clube_mesa_presentes_da_comanda");
    expect(trocadas[1]).toContain("mesa_link_id");
    // O gatilho do envio só na passagem para "enviada", depois do da 0112 (pela ordem do nome).
    const g = (await q<{ d: string }>("SELECT pg_get_triggerdef(t.oid) AS d FROM pg_trigger t WHERE t.tgname = 'pedido_rodada_clube_presente'"))[0]!.d;
    expect(g).toContain("AFTER UPDATE OF estado ON public.pedido_rodada");
    expect(g).toContain("(new.estado = 'enviada'::text)");
    // O PostgreSQL dispara os gatilhos da mesma hora pela ordem do nome (bytes): as travas, o da 0112, o do presente.
    expect(
      (await q<{ t: string }>("SELECT tgname::text AS t FROM pg_trigger WHERE tgrelid = 'pedido_rodada'::regclass AND tgname LIKE 'pedido_rodada_clube_%' ORDER BY tgname COLLATE \"C\"")).map((r) => r.t),
    ).toEqual(["pedido_rodada_clube_a_travas", "pedido_rodada_clube_da_mesa", "pedido_rodada_clube_presente"]);
    // As travas das contas, todas de uma vez e em ordem, antes dos dois (revisão do PR 427, 1).
    const travas = (await q<{ d: string }>("SELECT pg_get_triggerdef(t.oid) AS d FROM pg_trigger t WHERE t.tgname = 'pedido_rodada_clube_a_travas'"))[0]!.d;
    expect(travas).toContain("AFTER UPDATE OF estado ON public.pedido_rodada");
    // A escolha só de inserção e sem TRUNCATE; o uso exige um lugar só (o pedido online ou o celular da mesa).
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid = 'mesa_sessao_clube_presente'::regclass AND (tgname LIKE '%so_insercao' OR tgname LIKE '%sem_truncate')"))[0]!.n).toBe(2);
    expect((await q("SELECT 1 FROM pg_constraint WHERE conname = 'clube_presente_uso_onde'")).length).toBe(1);
    // O caminho de busca fixo em todas as novas e trocadas.
    expect(
      await q(
        "SELECT p.oid::regprocedure::text AS f FROM pg_proc p WHERE p.oid = ANY ((SELECT array_agg(to_regprocedure(x)) FROM unnest($1::text[]) x)::oid[]) AND NOT coalesce('search_path=pg_catalog, public, pg_temp' = ANY (p.proconfig), false)",
        [[...NOVAS, ...TROCADAS]],
      ),
    ).toEqual([]);
    expect(await privilegios()).toMatchObject({
      app_le: true,
      app_insere: false,
      worker_le: false,
      loja_le: false,
      loja_escolhe: true,
      app_escolhe: false,
      worker_escolhe: false,
      loja_le_o_seu: true,
      app_le_o_seu: false,
      publico: false,
    });

    // A volta é recusada com um presente escolhido pela mesa (uma linha fictícia, só no banco de teste).
    await semGatilhos("INSERT INTO mesa_sessao_clube_presente (link_id, presente_id) VALUES (999999, NULL)");
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/presente do Clube escolhido ou usado/);
    expect(await tabela()).toBe("mesa_sessao_clube_presente");
    await semGatilhos("DELETE FROM mesa_sessao_clube_presente");

    expect(await reverterUltima(URL, calado)).toBe("0115");
    expect(await tabela()).toBeNull();
    expect(await novas()).toEqual([]);
    expect(await definicoes()).toEqual(antes.defs);
    expect(await colunas()).toEqual(antes.colunas);
    expect((await q("SELECT 1 FROM pg_trigger WHERE tgname IN ('pedido_rodada_clube_presente', 'pedido_rodada_clube_a_travas')")).length).toBe(0);

    expect(await migrar(URL, calado)).toEqual(["0115", ...[...depois].reverse()]);
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    expect(await definicoes()).toEqual(trocadas);
    expect(await migrar(URL, calado)).toEqual([...depois].reverse());
  });
});
