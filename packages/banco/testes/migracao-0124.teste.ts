/**
 * Migração 0124 (totem, PR T3b: a conta do app ligada ao totem; decisão 0066), com o executor de verdade, num banco só deste
 * arquivo, apagado no fim: as migrações de depois e a própria 0124 voltam antes; a ida cria as duas tabelas, o gatilho da
 * revogação e as funções (as do totem e as do celular SECURITY DEFINER, caminho de busca fixo, nenhuma para PUBLIC, cada uma
 * só para o seu papel); a volta sem dados tira tudo; ida de novo; com um código do QR registrado, a volta é recusada (RC-17).
 * Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0124_teste";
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
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN CREATE ROLE erp_totem NOLOGIN; END IF;
    END $$`);
  } finally {
    await base.end();
  }
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0124"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0124").toBe(true);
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
  expect(await migrar(URL, calado)).toEqual(["0124", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};

const TABELAS = ["totem_conta_codigo", "totem_conta_conexao"];
const DO_TOTEM = ["totem_conta_codigo_novo(text, bytea)", "totem_conta_situacao(text, bigint)", "totem_conta_encerrar(text, text)", "totem_conta_confirmar(text)"];
const DO_CELULAR = ["totem_conta_previa(text, text)", "totem_conta_conectar(text, text, uuid)", "totem_conta_do_celular(text)", "totem_conta_sair_celular(text)"];
const tabelas = async () => (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_name = ANY($1) ORDER BY 1", [TABELAS])).map((x) => x.t);
const funcoes = async () => (await q<{ f: string }>("SELECT p.proname AS f FROM pg_proc p WHERE p.proname LIKE 'totem\\_conta\\_%' ORDER BY 1")).map((x) => x.f);
const gatilhoDaRevogacao = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'totem_conta_ao_revogar'"))[0]!.n;
const temRef = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'totem' AND column_name = 'ref'"))[0]!.n === 1;

describe("migração 0124: a conta do app no totem; ida, volta, ida e volta recusada com dados", () => {
  it("ida, volta sem dados, ida de novo e volta recusada com um código do QR", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    expect(await gatilhoDaRevogacao()).toBe(0);
    expect(await temRef()).toBe(false);

    // 1. Ida.
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await funcoes()).toEqual([
      "totem_conta_ao_revogar",
      "totem_conta_arrumar",
      "totem_conta_codigo_guardar",
      "totem_conta_codigo_novo",
      "totem_conta_conectar",
      "totem_conta_conexao_guardar",
      "totem_conta_confirmar",
      "totem_conta_do_celular",
      "totem_conta_encerrar",
      "totem_conta_previa",
      "totem_conta_ref_nao_muda",
      "totem_conta_sair_celular",
      "totem_conta_sessao",
      "totem_conta_situacao",
    ]);
    expect(await gatilhoDaRevogacao()).toBe(1);
    expect(await temRef()).toBe(true);
    const permissoes = await q<{ f: string; definer: boolean; config: string[]; publico: boolean; totem: boolean; loja: boolean; app: boolean; worker: boolean }>(
      `SELECT p.oid::regprocedure::text AS f, p.prosecdef AS definer, p.proconfig AS config,
         has_function_privilege('public', p.oid, 'EXECUTE') AS publico, has_function_privilege('erp_totem', p.oid, 'EXECUTE') AS totem,
         has_function_privilege('erp_loja', p.oid, 'EXECUTE') AS loja, has_function_privilege('erp_app', p.oid, 'EXECUTE') AS app,
         has_function_privilege('erp_worker', p.oid, 'EXECUTE') AS worker
       FROM pg_proc p WHERE p.oid = ANY($1::regprocedure[]) ORDER BY 1`,
      [[...DO_TOTEM, ...DO_CELULAR, "totem_conta_sessao(text)", "totem_conta_arrumar(integer, timestamptz)"]],
    );
    for (const p of permissoes) {
      const sem = (x: string) => x.replace(/\s/g, "");
      const doTotem = DO_TOTEM.map(sem).includes(sem(p.f));
      const doCelular = DO_CELULAR.map(sem).includes(sem(p.f));
      expect(p, p.f).toEqual({
        f: p.f,
        definer: doTotem || doCelular,
        config: ["search_path=pg_catalog, public, pg_temp"],
        publico: false,
        totem: doTotem,
        loja: doCelular,
        app: false,
        worker: false,
      });
    }
    for (const papel of ["erp_app", "erp_worker", "erp_loja", "erp_totem"])
      for (const tabela of TABELAS)
        for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"])
          expect((await q<{ ok: boolean }>("SELECT has_table_privilege($1, $2, $3) AS ok", [papel, tabela, priv]))[0]!.ok, `${papel} ${priv} ${tabela}`).toBe(false);

    // 2. Volta sem dados: nada fica.
    expect(await reverterUltima(URL, calado)).toBe("0124");
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    expect(await gatilhoDaRevogacao()).toBe(0);
    expect(await temRef()).toBe(false);

    // 3. Ida de novo; com um código do QR registrado, a volta é recusada e a 0124 continua aplicada.
    await ida();
    const unidade = (
      await q<{ id: number }>(`WITH e AS (INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa Fictícia 0124', 'Fictícia') RETURNING id)
        INSERT INTO unidade (empresa_id, nome) SELECT e.id, 'Unidade Fictícia 0124' FROM e RETURNING id`)
    )[0]!.id;
    const pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia', 'pessoa.ficticia.0124', 'x') RETURNING id"))[0]!.id;
    const totem = (await q<{ id: number }>("INSERT INTO totem (unidade_id, nome, criado_por) VALUES ($1, 'Totem de teste', $2) RETURNING id", [unidade, pessoa]))[0]!.id;
    // A referência do totem é sorteada e nunca muda.
    await expect(q("UPDATE totem SET ref = gen_random_uuid() WHERE id = $1", [totem])).rejects.toThrow(/referência do totem não muda/);
    await q("INSERT INTO totem_conta_codigo (totem_id, resumo) VALUES ($1, sha256('codigo-ficticio'))", [totem]);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0124 não volta/);
    expect((await q<{ v: string }>("SELECT max(versao) AS v FROM migracao_aplicada WHERE versao <= '0124'"))[0]!.v).toBe("0124");
    expect(await tabelas()).toEqual(TABELAS);
  });
});
