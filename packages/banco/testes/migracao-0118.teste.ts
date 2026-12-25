/**
 * Migração 0118 (totem de autoatendimento, PR T1a: o aparelho; decisão 0066), com o executor de verdade, num banco só deste
 * arquivo, apagado no fim: as migrações de depois e a própria 0118 voltam antes; a ida cria o autor técnico do totem (sem
 * matrícula, nunca entra, as travas da 0081 valendo para ele), as três tabelas e as três funções estreitas (SECURITY
 * DEFINER, caminho de busca fixo, nenhuma para PUBLIC, só para o erp_totem); a volta sem dados devolve as travas da 0081
 * letra por letra e tira tudo; ida de novo; com um totem cadastrado, a volta é recusada (RC-17). Só dados fictícios.
 * As travas "de antes" vêm de um SEGUNDO banco, que nunca recebeu a 0118 (revisão do PR 430, B2): comparar a volta com o
 * banco depois da própria volta não pegaria um erro no arquivo de volta.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { listarMigracoes, migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0118_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
/** As travas de um banco que nunca recebeu a 0118 (nem as de depois): o executor de verdade, com elas marcadas como feitas. */
let semA0118: Awaited<ReturnType<typeof travas>>;
const URL_REF = (() => {
  const u = new globalThis.URL(URL);
  u.pathname = u.pathname.replace(/_m0118_teste$/, "_m0118ref_teste");
  return u.href;
})();
async function comoAdmin(fn: (a: pg.Client) => Promise<void>) {
  const admin = new globalThis.URL(URL);
  admin.pathname = "/postgres";
  const a = new pg.Client({ connectionString: admin.href });
  await a.connect();
  try {
    await fn(a);
  } finally {
    await a.end();
  }
}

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
  // O banco de referência: as migrações até a de antes da 0118, pelo executor (a 0118 e as de depois marcadas como feitas).
  const nomeRef = decodeURIComponent(new globalThis.URL(URL_REF).pathname.slice(1));
  await comoAdmin(async (a) => {
    await a.query(`DROP DATABASE IF EXISTS "${nomeRef}" WITH (FORCE)`);
    await a.query(`CREATE DATABASE "${nomeRef}"`);
  });
  const ref = new pg.Client({ connectionString: URL_REF });
  await ref.connect();
  try {
    await ref.query("CREATE TABLE migracao_aplicada (versao text PRIMARY KEY, nome text NOT NULL, aplicada_em timestamptz NOT NULL DEFAULT now())");
    for (const m of await listarMigracoes()) if (m.versao >= "0118") await ref.query("INSERT INTO migracao_aplicada (versao, nome) VALUES ($1, $2)", [m.versao, m.nome]);
    await migrar(URL_REF, calado);
    semA0118 = await travas(ref);
  } finally {
    await ref.end();
    await comoAdmin((a) => a.query(`DROP DATABASE IF EXISTS "${nomeRef}" WITH (FORCE)`).then(() => undefined));
  }
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0118"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0118").toBe(true);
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
  expect(await migrar(URL, calado)).toEqual(["0118", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};

const TRAVAS = ["usuario_matricula_guardar()", "usuario_tecnico_guardar()", "usuario_tecnico_sem_pessoa()"];
const FUNCOES = ["totem_pareamento_tentar(text, text, text)", "totem_pareamento_usar(bigint, text)", "totem_do_token(text)", "totem_acesso_recusado(text, integer, text)"];
const TABELAS = ["totem", "totem_codigo", "totem_tentativa"];

/** As travas do autor técnico (0081): o texto das funções, com dono e permissões, e as duas regras da tabela de usuários. */
async function travas(cliente: pg.Client = c) {
  const r = async <T extends pg.QueryResultRow>(texto: string, valores: unknown[] = []) => (await cliente.query<T>(texto, valores)).rows;
  return {
    funcoes: await r<{ d: string; acl: string | null; definer: boolean }>(
      "SELECT pg_get_functiondef(p.oid) AS d, p.proacl::text AS acl, p.prosecdef AS definer FROM pg_proc p WHERE p.oid = ANY($1::regprocedure[]) ORDER BY p.proname",
      [TRAVAS],
    ),
    regras: await r<{ nome: string; d: string }>(
      "SELECT conname AS nome, pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = 'usuario'::regclass AND conname IN ('usuario_matricula_obrigatoria', 'usuario_tecnico_nao_entra') ORDER BY conname",
    ),
  };
}
const tabelas = async () => (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_name = ANY($1) ORDER BY 1", [TABELAS])).map((x) => x.t);
const funcoes = async () => (await q<{ f: string }>("SELECT p.proname AS f FROM pg_proc p WHERE p.proname LIKE 'totem\\_%' ORDER BY 1")).map((x) => x.f);
const tecnico = async () => (await q<{ ativo: boolean; senha_hash: string | null; matricula: number | null }>("SELECT ativo, senha_hash, matricula FROM usuario WHERE login = 'sistema.totem'"))[0];

describe("migração 0118: o aparelho do totem; ida, volta letra por letra, ida e volta recusada com dados", () => {
  it("ida, volta sem dados, ida de novo e volta recusada com um totem", { timeout: 120_000 }, async () => {
    // Antes (a 0118 voltou no começo): as travas da 0081, sem nada do totem.
    // O banco que recebeu a 0118 e a volta dela tem as mesmas travas do banco que nunca a recebeu.
    const antes = await travas();
    expect(antes).toEqual(semA0118);
    expect(antes.regras.map((r) => r.d)).toEqual([
      "CHECK (((matricula IS NOT NULL) OR (login = 'sistema.loja_online'::text)))",
      expect.stringContaining("(lower(login) <> 'sistema.loja_online'::text)"),
    ]);
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    expect(await tecnico()).toBeUndefined();

    // Dados fictícios: uma empresa, uma unidade e uma pessoa (o banco novo só tem o autor técnico da loja).
    const unidade = (
      await q<{ id: number }>(`WITH e AS (INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa Fictícia 0118', 'Fictícia') RETURNING id)
        INSERT INTO unidade (empresa_id, nome) SELECT e.id, 'Unidade Fictícia 0118' FROM e RETURNING id`)
    )[0]!.id;
    const pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia', 'pessoa.ficticia', 'x') RETURNING id"))[0]!.id;

    // 1. Ida.
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await funcoes()).toEqual([
      "totem_acesso_recusado",
      "totem_codigo_hora_do_banco",
      "totem_codigo_so_encerra",
      "totem_do_token",
      "totem_pareamento_tentar",
      "totem_pareamento_usar",
      "totem_so_avanca",
      "totem_tentativa_so_avalia",
    ]);
    // O autor técnico: desligado, sem senha e sem matrícula; as travas da 0081 valem para ele.
    expect(await tecnico()).toEqual({ ativo: false, senha_hash: null, matricula: null });
    await expect(q("UPDATE usuario SET senha_hash = 'x' WHERE login = 'sistema.totem'")).rejects.toThrow(/usuario_tecnico_nao_entra/);
    await expect(q("UPDATE usuario SET nome = 'Outro' WHERE login = 'sistema.totem'")).rejects.toThrow(/não muda de login nem de nome/);
    await expect(q("DELETE FROM usuario WHERE login = 'sistema.totem'")).rejects.toThrow(/não se apaga/);
    await expect(q("UPDATE usuario SET login = 'sistema.totem' WHERE id = $1", [pessoa])).rejects.toThrow(
      /é do autor técnico|usuario_tecnico_nao_entra/,
    );
    await expect(
      q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) SELECT u.id, 'gerente', $1 FROM usuario u WHERE u.login = 'sistema.totem'", [unidade]),
    ).rejects.toThrow(/não é pessoa/);
    // A da loja continua valendo como antes.
    await expect(q("UPDATE usuario SET senha_hash = 'x' WHERE login = 'sistema.loja_online'")).rejects.toThrow(/usuario_tecnico_nao_entra/);
    // As três funções do totem: SECURITY DEFINER, caminho de busca fixo, nenhuma para PUBLIC, só o erp_totem executa.
    const permissoes = await q<{ f: string; definer: boolean; config: string[]; publico: boolean; totem: boolean; app: boolean; worker: boolean; loja: boolean }>(
      `SELECT p.proname AS f, p.prosecdef AS definer, p.proconfig AS config,
         has_function_privilege('public', p.oid, 'EXECUTE') AS publico, has_function_privilege('erp_totem', p.oid, 'EXECUTE') AS totem,
         has_function_privilege('erp_app', p.oid, 'EXECUTE') AS app, has_function_privilege('erp_worker', p.oid, 'EXECUTE') AS worker,
         has_function_privilege('erp_loja', p.oid, 'EXECUTE') AS loja
       FROM pg_proc p WHERE p.oid = ANY($1::regprocedure[]) ORDER BY 1`,
      [FUNCOES],
    );
    for (const p of permissoes)
      expect(p, p.f).toEqual({ f: p.f, definer: true, config: ["search_path=pg_catalog, public, pg_temp"], publico: false, totem: true, app: false, worker: false, loja: false });
    // A gestão: só as colunas dela; nunca o resumo do token, o sal nem o resumo do código; nada das tentativas. O worker e
    // o totem: nenhuma tabela do totem.
    const col = async (papel: string, tabela: string, coluna: string, priv: string) =>
      (await q<{ ok: boolean }>("SELECT has_column_privilege($1, $2, $3, $4) AS ok", [papel, tabela, coluna, priv]))[0]!.ok;
    expect(await col("erp_app", "totem", "nome", "SELECT")).toBe(true);
    expect(await col("erp_app", "totem", "token_resumo", "SELECT")).toBe(false);
    expect(await col("erp_app", "totem", "token_resumo", "UPDATE")).toBe(false);
    expect(await col("erp_app", "totem", "pareado_em", "UPDATE")).toBe(false);
    expect(await col("erp_app", "totem", "revogado_em", "UPDATE")).toBe(true);
    expect(await col("erp_app", "totem_codigo", "sal", "SELECT")).toBe(false);
    expect(await col("erp_app", "totem_codigo", "resumo", "SELECT")).toBe(false);
    for (const [papel, tabela] of [["erp_app", "totem_tentativa"], ["erp_worker", "totem"], ["erp_worker", "totem_codigo"], ["erp_totem", "totem"], ["erp_totem", "totem_codigo"], ["erp_totem", "totem_tentativa"]])
      expect((await q<{ ok: boolean }>("SELECT has_table_privilege($1, $2, 'SELECT') AS ok", [papel, tabela]))[0]!.ok, `${papel} ${tabela}`).toBe(false);
    const depoisDaIda = await travas();
    expect(depoisDaIda.funcoes.map((f) => f.d)).not.toEqual(antes.funcoes.map((f) => f.d));
    // Ninguém ganhou nem perdeu permissão nas travas (CREATE OR REPLACE guarda as de antes).
    expect(depoisDaIda.funcoes.map((f) => [f.acl, f.definer])).toEqual(antes.funcoes.map((f) => [f.acl, f.definer]));

    // 2. Volta sem dados: as travas da 0081 letra por letra; nada do totem fica.
    expect(await reverterUltima(URL, calado)).toBe("0118");
    expect(await travas()).toEqual(semA0118);
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    expect(await tecnico()).toBeUndefined();

    // 3. Ida de novo; com um totem cadastrado, a volta é recusada e a 0118 continua aplicada.
    await ida();
    expect(await travas()).toEqual(depoisDaIda);
    await q("INSERT INTO totem (unidade_id, nome, criado_por) VALUES ($1, 'Totem de teste', $2)", [unidade, pessoa]);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0118 não volta/);
    expect((await q<{ v: string }>("SELECT max(versao) AS v FROM migracao_aplicada WHERE versao <= '0118'"))[0]!.v).toBe("0118");
    expect(await tabelas()).toEqual(TABELAS);
  });
});
