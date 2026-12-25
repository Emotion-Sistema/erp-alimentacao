/**
 * Migração 0121 (totem de autoatendimento, PR T1b: o batimento e o "sem sinal"; decisão 0066), com o executor de verdade,
 * num banco só deste arquivo, apagado no fim: as migrações de depois e a própria 0121 voltam antes; a ida cria as duas
 * tabelas (só andam: nada se apaga) e as duas funções estreitas (SECURITY DEFINER, caminho de busca fixo, nenhuma para
 * PUBLIC: a batida só para o erp_totem, a vigia só para o erp_worker; a gestão só lê a última conexão); a volta sem dados tira
 * tudo; ida de novo; com uma batida gravada, a volta é recusada (RC-17). Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0121_teste";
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
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN CREATE ROLE erp_totem NOLOGIN; END IF;
    END $$`);
  } finally {
    await base.end();
  }
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0121"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0121").toBe(true);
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
  expect(await migrar(URL, calado)).toEqual(["0121", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};
const TABELAS = ["totem_conexao", "totem_sem_sinal", "totem_sem_sinal_lembrete"];
const tabelas = async () => (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_name = ANY($1) ORDER BY 1", [TABELAS])).map((x) => x.t);
const funcoes = async () =>
  (await q<{ f: string }>("SELECT proname AS f FROM pg_proc WHERE proname IN ('totem_batimento', 'totem_sinal_vigiar', 'totem_sinal_vigiar_em', 'totem_conexao_so_avanca', 'totem_sem_sinal_so_encerra') ORDER BY 1")).map((x) => x.f);

describe("migração 0121: batimento do totem; ida, volta, ida e volta recusada com dados", () => {
  it("ida, volta sem dados, ida de novo e volta recusada com uma batida", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);

    // Dados fictícios: empresa, unidade, uma pessoa e um totem pareado (direto, como dono das tabelas).
    const unidade = (
      await q<{ id: number }>(`WITH e AS (INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa Fictícia 0121', 'Fictícia') RETURNING id)
        INSERT INTO unidade (empresa_id, nome) SELECT e.id, 'Unidade Fictícia 0121' FROM e RETURNING id`)
    )[0]!.id;
    const pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia', 'pessoa.ficticia.0121', 'x') RETURNING id"))[0]!.id;
    const totem = (await q<{ id: number }>("INSERT INTO totem (unidade_id, nome, criado_por) VALUES ($1, 'Totem 0121', $2) RETURNING id", [unidade, pessoa]))[0]!.id;
    const codigo = (await q<{ id: string }>("INSERT INTO totem_codigo (totem_id, sal, resumo, criado_por) VALUES ($1, $2, $3, $4) RETURNING id", [totem, Buffer.alloc(16, 1), Buffer.alloc(32, 2), pessoa]))[0]!.id;
    const resumo = "ab".repeat(32);
    await q("UPDATE totem SET pareado_em = now(), pareado_por = $2, token_resumo = $3, codigo_id = $4 WHERE id = $1", [totem, pessoa, resumo, codigo]);

    // 1. Ida.
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await funcoes()).toEqual(["totem_batimento", "totem_conexao_so_avanca", "totem_sem_sinal_so_encerra", "totem_sinal_vigiar", "totem_sinal_vigiar_em"]);
    const permissoes = await q<{ f: string; definer: boolean; config: string[]; publico: boolean; totem: boolean; app: boolean; worker: boolean }>(
      `SELECT p.proname AS f, p.prosecdef AS definer, p.proconfig AS config, has_function_privilege('public', p.oid, 'EXECUTE') AS publico,
         has_function_privilege('erp_totem', p.oid, 'EXECUTE') AS totem, has_function_privilege('erp_app', p.oid, 'EXECUTE') AS app,
         has_function_privilege('erp_worker', p.oid, 'EXECUTE') AS worker
       FROM pg_proc p WHERE p.proname IN ('totem_batimento', 'totem_sinal_vigiar', 'totem_sinal_vigiar_em') ORDER BY 1`,
    );
    const fixo = ["search_path=pg_catalog, public, pg_temp"];
    expect(permissoes).toEqual([
      { f: "totem_batimento", definer: true, config: fixo, publico: false, totem: true, app: false, worker: false },
      { f: "totem_sinal_vigiar", definer: true, config: fixo, publico: false, totem: false, app: false, worker: true },
      // A regra com instante: de nenhum papel (revisão do PR 440, B1).
      { f: "totem_sinal_vigiar_em", definer: false, config: fixo, publico: false, totem: false, app: false, worker: false },
    ]);
    const tab = async (papel: string, t: string, priv: string) => (await q<{ ok: boolean }>("SELECT has_table_privilege($1, $2, $3) AS ok", [papel, t, priv]))[0]!.ok;
    expect((await q<{ ok: boolean }>("SELECT has_column_privilege('erp_app', 'totem_conexao', 'ultima_em', 'SELECT') AS ok"))[0]!.ok).toBe(true);
    for (const [papel, t, priv] of [
      ["erp_app", "totem_conexao", "INSERT"],
      ["erp_app", "totem_conexao", "UPDATE"],
      ["erp_app", "totem_sem_sinal", "INSERT"],
      ["erp_app", "totem_sem_sinal_lembrete", "SELECT"],
      ["erp_worker", "totem_sem_sinal_lembrete", "SELECT"],
      ["erp_worker", "totem_conexao", "SELECT"],
      ["erp_worker", "totem_sem_sinal", "SELECT"],
      ["erp_worker", "totem_sem_sinal", "INSERT"],
      ["erp_totem", "totem_conexao", "SELECT"],
      ["erp_totem", "totem_conexao", "INSERT"],
    ] as const)
      expect(await tab(papel, t, priv), `${papel} ${t} ${priv}`).toBe(false);

    // A batida grava; a segunda logo depois, não.
    expect(await q("SELECT totem_id, gravado FROM totem_batimento($1)", [resumo])).toEqual([{ totem_id: totem, gravado: true }]);
    expect(await q("SELECT totem_id, gravado FROM totem_batimento($1)", [resumo])).toEqual([{ totem_id: totem, gravado: false }]);

    // 2. Volta com a batida gravada: recusada; a 0121 continua aplicada.
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0121 não volta/);
    expect((await q<{ v: string }>("SELECT max(versao) AS v FROM migracao_aplicada WHERE versao <= '0121'"))[0]!.v).toBe("0121");
    expect(await tabelas()).toEqual(TABELAS);
  });

  it("a volta é recusada também só com um episódio (sem batida) ou só com um alerta de sinal", { timeout: 180_000 }, async () => {
    const dados = async () => {
      const unidade = (
        await q<{ id: number }>(`WITH e AS (INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa Fictícia 0121b', 'Fictícia') RETURNING id)
          INSERT INTO unidade (empresa_id, nome) SELECT e.id, 'Unidade Fictícia 0121b' FROM e RETURNING id`)
      )[0]!.id;
      const pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia', 'pessoa.ficticia.0121b', 'x') RETURNING id"))[0]!.id;
      return { unidade, pessoa };
    };
    const novo = async () => {
      await c.end();
      await recriarBancoDeTeste(URL);
      for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
      c = new pg.Client({ connectionString: URL });
      await c.connect();
    };
    // Só um episódio (o totem nunca bateu: nenhuma linha de conexão).
    await novo();
    const a = await dados();
    const totem = (await q<{ id: number }>("INSERT INTO totem (unidade_id, nome, criado_por) VALUES ($1, 'Totem 0121b', $2) RETURNING id", [a.unidade, a.pessoa]))[0]!.id;
    await q("INSERT INTO totem_sem_sinal (totem_id, ultimo_sinal_em, aberto_em) VALUES ($1, now() - interval '10 minutes', now())", [totem]);
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM totem_conexao"))[0]!.n).toBe(0);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0121 não volta/);
    expect(await tabelas()).toEqual(TABELAS);
    // Só um alerta de sinal (nenhum episódio, nenhuma batida).
    await novo();
    const b = await dados();
    await q("INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, natureza, prioridade, expira_em) VALUES ($1, ARRAY['gerente'], 'totem.sem_sinal', 'Totem fictício sem sinal', 'alerta', 'urgente', now() + interval '12 hours')", [b.unidade]);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0121 não volta/);
    expect(await tabelas()).toEqual(TABELAS);
  });

  it("sem dados, a volta tira tudo, e a ida volta igual", { timeout: 120_000 }, async () => {
    // Um banco novo, sem nenhuma batida: a volta passa.
    await c.end();
    await recriarBancoDeTeste(URL);
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    c = new pg.Client({ connectionString: URL });
    await c.connect();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await reverterUltima(URL, calado)).toBe("0121");
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
  });
});
