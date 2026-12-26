/**
 * Migração 0133 (Portão 3, M1: os dados pessoais da conta e do Clube só pela sessão do aparelho), com o executor de verdade,
 * num banco só deste arquivo, apagado no fim: as migrações de depois e a própria 0133 voltam antes; a ida cria as funções
 * da sessão (SECURITY DEFINER, caminho de busca fixo, nenhuma para PUBLIC, nem para a gestão nem para o worker), o gatilho do
 * fim da sessão, passa clube_membro_ativo a SECURITY DEFINER e tira da loja o acesso direto às tabelas; a volta (que não
 * apaga dado nenhum) tira tudo e devolve à loja EXATAMENTE as permissões de antes; ida de novo. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, reverterUltima, urlDoBancoDeTeste } from "../src/index";
import { copiarDoMolde } from "../src/molde-de-teste";
import { FUNCOES_DA_SESSAO_DA_LOJA } from "../src/papeis-regras";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0133_teste";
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
  await copiarDoMolde(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0133"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0133").toBe(true);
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
  expect(await migrar(URL, calado)).toEqual(["0133", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};
const TABELAS = ["cliente_conta", "cliente_dados", "cliente_sessao", "clube_membro_alergia", "clube_membro_dados"];
/** O que a loja pode em cada tabela (e na coluna do fim da sessão). */
const daLoja = async () =>
  (
    await q<{ t: string; p: string }>(
      `SELECT t, string_agg(p, ',' ORDER BY p) AS p FROM unnest($1::text[]) t CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p
       WHERE has_table_privilege('erp_loja', t, p) GROUP BY t ORDER BY t`,
      [TABELAS],
    )
  ).map((x) => `${x.t}:${x.p}`);
const fimDaSessao = async () => (await q<{ ok: boolean }>("SELECT has_column_privilege('erp_loja', 'cliente_sessao', 'encerrada_em', 'UPDATE') AS ok"))[0]!.ok;
const funcoes = async () =>
  (await q<{ f: string }>("SELECT p.proname AS f FROM pg_proc p WHERE p.proname LIKE 'loja\\_conta\\_%' OR p.proname LIKE 'loja\\_clube\\_%' OR p.proname IN ('loja_sessao_da_conta', 'loja_na_entrega_da_conta', 'cliente_sessao_so_encerra') ORDER BY 1")).map((x) => x.f);
const membroAtivoDefinidor = async () => (await q<{ d: boolean }>("SELECT prosecdef AS d FROM pg_proc WHERE oid = 'clube_membro_ativo(integer)'::regprocedure"))[0]!.d;

describe("migração 0133: os dados pessoais só pela sessão; ida, volta (devolve as permissões de antes) e ida", () => {
  it("ida, volta sem apagar nada, ida de novo", { timeout: 120_000 }, async () => {
    // Antes: as permissões de tabela da loja como a implantação aplicava (papeis-regras.ts antes da 0133).
    await q(`GRANT SELECT, INSERT, UPDATE, DELETE ON cliente_dados, clube_membro_alergia TO erp_loja;
      GRANT SELECT, UPDATE, DELETE ON clube_membro_dados TO erp_loja;
      GRANT SELECT, INSERT, UPDATE ON cliente_sessao TO erp_loja;
      GRANT SELECT, INSERT ON cliente_conta TO erp_loja`);
    const antes = await daLoja();
    expect(antes).toEqual([
      "cliente_conta:INSERT,SELECT",
      "cliente_dados:DELETE,INSERT,SELECT,UPDATE",
      "cliente_sessao:INSERT,SELECT,UPDATE",
      "clube_membro_alergia:DELETE,INSERT,SELECT,UPDATE",
      "clube_membro_dados:DELETE,SELECT,UPDATE",
    ]);
    expect(await funcoes()).toEqual(["loja_conta_apagar_clube", "loja_conta_apagar_vinculos"]);
    expect(await membroAtivoDefinidor()).toBe(false);

    // 1. Ida: as funções, o gatilho, o membro ativo SECURITY DEFINER; a loja sem os dados pessoais e, da sessão, só o fim.
    await ida();
    expect(await daLoja()).toEqual(["cliente_conta:SELECT", "cliente_sessao:SELECT"]);
    expect(await fimDaSessao()).toBe(true);
    expect(await membroAtivoDefinidor()).toBe(true);
    const permissoes = await q<{ f: string; definer: boolean; config: string[]; publico: boolean; app: boolean; worker: boolean }>(
      `SELECT p.oid::regprocedure::text AS f, p.prosecdef AS definer, p.proconfig AS config, has_function_privilege('public', p.oid, 'EXECUTE') AS publico,
         has_function_privilege('erp_app', p.oid, 'EXECUTE') AS app, has_function_privilege('erp_worker', p.oid, 'EXECUTE') AS worker
       FROM pg_proc p WHERE p.oid = ANY($1::regprocedure[]) ORDER BY 1`,
      [FUNCOES_DA_SESSAO_DA_LOJA],
    );
    expect(permissoes).toHaveLength(FUNCOES_DA_SESSAO_DA_LOJA.length);
    for (const p of permissoes) expect(p, p.f).toEqual({ f: p.f, definer: true, config: ["search_path=pg_catalog, public, pg_temp"], publico: false, app: false, worker: false });
    // O gatilho: a sessão só ganha o fim.
    const conta = (await q<{ id: number }>("INSERT INTO cliente_conta DEFAULT VALUES RETURNING id"))[0]!.id;
    const outra = (await q<{ id: number }>("INSERT INTO cliente_conta DEFAULT VALUES RETURNING id"))[0]!.id;
    const sessao = (await q<{ id: string }>("INSERT INTO cliente_sessao (conta_id, resumo, expira_em) VALUES ($1, sha256('0133-ficticio'), now() + interval '1 day') RETURNING id", [conta]))[0]!.id;
    await expect(q("UPDATE cliente_sessao SET conta_id = $1 WHERE id = $2", [outra, sessao])).rejects.toThrow(/só recebe o fim/);
    await q("UPDATE cliente_sessao SET encerrada_em = now() WHERE id = $1", [sessao]);
    await expect(q("UPDATE cliente_sessao SET encerrada_em = now() + interval '1 hour' WHERE id = $1", [sessao])).rejects.toThrow(/só recebe o fim/);

    // 2. Volta: nada é apagado (a conta e a sessão ficam), as funções e o gatilho saem e a loja volta a ter exatamente o de antes.
    expect(await reverterUltima(URL, calado)).toBe("0133");
    expect(await funcoes()).toEqual(["loja_conta_apagar_clube", "loja_conta_apagar_vinculos"]);
    expect(await membroAtivoDefinidor()).toBe(false);
    expect(await daLoja()).toEqual(antes);
    expect(await fimDaSessao()).toBe(true); // o UPDATE da tabela inteira (o de antes) cobre a coluna
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM cliente_sessao WHERE id = $1", [sessao]))[0]!.n).toBe(1);

    // 3. Ida de novo.
    await ida();
    expect(await daLoja()).toEqual(["cliente_conta:SELECT", "cliente_sessao:SELECT"]);
    expect(await funcoes()).toHaveLength(FUNCOES_DA_SESSAO_DA_LOJA.length + 3);
  });
});
