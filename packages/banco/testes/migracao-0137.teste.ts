/**
 * Migração 0137 (LGPD: o contato dos pedidos sai; aniversário só com pedido pago; decisões do responsável de 26/12/2026), com
 * o executor de verdade, num banco só deste arquivo, apagado no fim: as migrações de depois e a própria 0137 voltam antes; a
 * ida cria a coluna, as regras, os gatilhos e as funções (SECURITY DEFINER, caminho de busca fixo, nenhuma para PUBLIC); a
 * volta sem pedido anonimizado tira tudo e devolve as funções do aniversário letra por letra; ida de novo; com um pedido
 * anonimizado, a volta é recusada. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima, urlDoBancoDeTeste } from "../src/index";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0137_teste";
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
  for (let v = await reverterUltima(URL, calado); v !== "0137"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0137").toBe(true);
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

const ida = async () => {
  expect(await migrar(URL, calado)).toEqual(["0137", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};
const NOVAS = ["clube_conta_tem_pedido_pago(integer)", "loja_conta_anonimizar_pedidos(integer)", "loja_pedido_anonimizar(integer)", "loja_pedido_anonimizavel(integer)",
  "loja_pedido_contato_so_anonimiza()", "loja_pedidos_anonimizar(integer)", "pedido_so_anonimiza()"];
const TROCADAS = ["clube_cortesia_disponivel(integer)", "clube_cortesia_pedir(integer)", "clube_presente_aniversario(integer)"];
const novas = async () => (await q<{ f: string }>("SELECT p.oid::regprocedure::text AS f FROM pg_proc p WHERE p.oid::regprocedure::text = ANY($1)", [NOVAS])).map((x) => x.f).sort();
const definicoes = async () =>
  Object.fromEntries((await q<{ f: string; d: string }>("SELECT p.oid::regprocedure::text AS f, pg_get_functiondef(p.oid) AS d FROM pg_proc p WHERE p.oid::regprocedure::text = ANY($1)", [TROCADAS])).map((x) => [x.f, x.d]));
const coluna = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'loja_pedido_contato' AND column_name = 'anonimizado_em'"))[0]!.n;
const telefoneObrigatorio = async () => (await q<{ n: string }>("SELECT is_nullable AS n FROM information_schema.columns WHERE table_name = 'loja_pedido_contato' AND column_name = 'telefone'"))[0]!.n === "NO";
const gatilhos = async () => (await q<{ t: string }>("SELECT tgrelid::regclass::text || '.' || tgname || ':' || tgfoid::regproc::text AS t FROM pg_trigger WHERE tgname IN ('pedido_imutavel', 'loja_pedido_contato_imutavel', 'loja_pedido_contato_so_anonimiza', 'loja_pedido_contato_nasce_inteiro') ORDER BY 1")).map((x) => x.t);

describe("migração 0137: o contato dos pedidos sai (LGPD) e o aniversário pede 1 pedido pago; ida, volta, ida e volta recusada", () => {
  it("ida, volta sem anonimizado (as funções voltam letra por letra), ida de novo e volta recusada com um pedido anonimizado", { timeout: 120_000 }, async () => {
    const antes = await definicoes();
    expect(Object.keys(antes).sort()).toEqual([...TROCADAS].sort());
    const gatilhosAntes = await gatilhos();
    expect(gatilhosAntes).toEqual(["loja_pedido_contato.loja_pedido_contato_imutavel:recusar_alteracao_salvo_exclusao", "pedido.pedido_imutavel:recusar_alteracao"]);
    expect(await novas()).toEqual([]);
    expect(await coluna()).toBe(0);
    expect(await telefoneObrigatorio()).toBe(true);

    // 1. Ida.
    await ida();
    expect(await novas()).toEqual([...NOVAS].sort());
    expect(await coluna()).toBe(1);
    expect(await telefoneObrigatorio()).toBe(false);
    expect(await gatilhos()).toEqual([
      "loja_pedido_contato.loja_pedido_contato_imutavel:recusar_alteracao_salvo_exclusao",
      "loja_pedido_contato.loja_pedido_contato_nasce_inteiro:loja_pedido_contato_nasce_inteiro",
      "loja_pedido_contato.loja_pedido_contato_so_anonimiza:loja_pedido_contato_so_anonimiza",
      "pedido.pedido_imutavel:pedido_so_anonimiza",
    ]);
    const ida1 = await definicoes();
    for (const f of TROCADAS) expect(ida1[f], f).toContain("clube_conta_tem_pedido_pago");
    const cfg = await q<{ f: string; definer: boolean; cfg: string[] | null; publico: boolean; app: boolean; worker: boolean; loja: boolean }>(
      `SELECT p.oid::regprocedure::text AS f, p.prosecdef AS definer, p.proconfig AS cfg, has_function_privilege('public', p.oid, 'EXECUTE') AS publico,
         has_function_privilege('erp_app', p.oid, 'EXECUTE') AS app, has_function_privilege('erp_worker', p.oid, 'EXECUTE') AS worker,
         has_function_privilege('erp_loja', p.oid, 'EXECUTE') AS loja
       FROM pg_proc p WHERE p.oid::regprocedure::text = ANY($1) ORDER BY 1`,
      [NOVAS],
    );
    expect(cfg).toHaveLength(NOVAS.length);
    for (const x of cfg) {
      expect([x.f, x.definer, x.cfg, x.publico], x.f).toEqual([x.f, true, ["search_path=pg_catalog, public, pg_temp"], false]);
      // A gestão não executa nenhuma (o REVOKE da migração; o worker e a loja recebem as suas na implantação, papeis-regras.ts).
      if (!x.f.endsWith("_so_anonimiza()")) expect(x.app, x.f).toBe(false);
    }

    // 2. Volta sem nada anonimizado: tudo como antes.
    expect(await reverterUltima(URL, calado)).toBe("0137");
    expect(await novas()).toEqual([]);
    expect(await definicoes()).toEqual(antes);
    expect(await gatilhos()).toEqual(gatilhosAntes);
    expect(await coluna()).toBe(0);
    expect(await telefoneObrigatorio()).toBe(true);

    // 3. Ida de novo; com um contato anonimizado, a volta é recusada e a 0137 fica.
    await ida();
    await q("BEGIN");
    try {
      await q("SET LOCAL session_replication_role = replica");
      const u = (await q<{ id: number }>(`WITH e AS (INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa Fictícia 0137', 'Fictícia') RETURNING id)
        INSERT INTO unidade (empresa_id, nome) SELECT e.id, 'Unidade Fictícia 0137' FROM e RETURNING id`))[0]!.id;
      const p = (await q<{ id: number }>("INSERT INTO pedido (unidade_id, tipo, canal, aberto_por, nome) VALUES ($1, 'retirada', 'delivery', 1, 'Cliente') RETURNING id", [u]))[0]!.id;
      const o = (await q<{ id: number }>(`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
        VALUES ($1, repeat('a', 64), 'retirada', 100, 0, 0, 100) RETURNING id`, [p]))[0]!.id;
      await q("INSERT INTO loja_pedido_contato (loja_pedido_id, nome, telefone, endereco, anonimizado_em) VALUES ($1, 'Cliente', NULL, NULL, now())", [o]);
      await q("COMMIT");
    } catch (e) {
      await q("ROLLBACK");
      throw e;
    }
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0137 não volta/);
    expect(await coluna()).toBe(1);
  });
});
