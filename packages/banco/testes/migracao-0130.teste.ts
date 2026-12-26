/**
 * Migração 0130 (aparelho conhecido da gestão; Portão 3, revisão do PR 467, MÉDIO 2), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim: a ida cria as duas tabelas e os gatilhos (só marcar a revogação e a última entrada; nada
 * se apaga); a volta sem dados tira tudo; ida de novo; com um aparelho registrado, a volta é recusada (RC-17). Só dados
 * fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima, urlDoBancoDeTeste } from "../src/index";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0130_teste";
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
  for (let v = await reverterUltima(URL, calado); v !== "0130"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0130").toBe(true);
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
  expect(await migrar(URL, calado)).toEqual(["0130", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};


const TABELAS = ["aparelho_conhecido", "aparelho_conhecido_pessoa"];
const tabelas = async () => (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_name = ANY($1) ORDER BY 1", [TABELAS])).map((x) => x.t);
const R = "a".repeat(64);

describe("migração 0130: aparelho conhecido; ida, volta, ida e volta recusada com dados", () => {
  it("ida, volta sem dados, ida de novo, só marca a revogação, nada se apaga, e a volta é recusada com um aparelho", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    // Como na implantação, a gestão e o worker recebem leitura das tabelas novas: a 0130 tira a do worker.
    await q("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO erp_app, erp_worker");
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    for (const tabela of TABELAS) expect((await q<{ ok: boolean }>("SELECT has_table_privilege('erp_app', $1, 'SELECT') AS ok", [tabela]))[0]!.ok, tabela).toBe(true);
    for (const papel of ["erp_loja", "erp_totem", "erp_worker"])
      for (const tabela of TABELAS)
        expect((await q<{ ok: boolean }>("SELECT has_table_privilege($1, $2, 'SELECT') AS ok", [papel, tabela]))[0]!.ok, `${papel} ${tabela}`).toBe(false);

    expect(await reverterUltima(URL, calado)).toBe("0130");
    expect(await tabelas()).toEqual([]);

    await ida();
    const pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia', 'pessoa.ficticia.0130', 'x') RETURNING id"))[0]!.id;
    const aparelho = (await q<{ id: string }>("INSERT INTO aparelho_conhecido (resumo) VALUES ($1) RETURNING id::text AS id", [R]))[0]!.id;
    await q("INSERT INTO aparelho_conhecido_pessoa (aparelho_id, usuario_id) VALUES ($1, $2)", [aparelho, pessoa]);
    await expect(q("INSERT INTO aparelho_conhecido (resumo) VALUES ('nao-e-resumo')")).rejects.toThrow(/check/i);
    // Só a última entrada e a revogação mudam; uma vez revogado, nada mais muda; nada se apaga.
    await q("UPDATE aparelho_conhecido_pessoa SET ultima_em = now() WHERE aparelho_id = $1", [aparelho]);
    await expect(q("UPDATE aparelho_conhecido_pessoa SET primeira_em = now() - interval '1 day' WHERE aparelho_id = $1", [aparelho])).rejects.toThrow(/só se marca/);
    await expect(q("UPDATE aparelho_conhecido SET resumo = $2 WHERE id = $1", [aparelho, "b".repeat(64)])).rejects.toThrow(/só se marca/);
    await expect(q("UPDATE aparelho_conhecido_pessoa SET ultima_em = now() + interval '1 day' WHERE aparelho_id = $1", [aparelho])).rejects.toThrow(/futuro/);
    await expect(q("UPDATE aparelho_conhecido_pessoa SET motivo = 'sem revogar' WHERE aparelho_id = $1", [aparelho])).rejects.toThrow(/junto com a revogação/);
    await expect(q("UPDATE aparelho_conhecido SET revogado_por = $2 WHERE id = $1", [aparelho, pessoa])).rejects.toThrow(/junto com a revogação/);
    await q("UPDATE aparelho_conhecido_pessoa SET revogado_em = now(), revogado_por = $2, motivo = 'desligada' WHERE aparelho_id = $1", [aparelho, pessoa]);
    await expect(q("UPDATE aparelho_conhecido_pessoa SET revogado_em = NULL WHERE aparelho_id = $1", [aparelho])).rejects.toThrow(/só se marca/);
    await expect(q("UPDATE aparelho_conhecido_pessoa SET ultima_em = now() WHERE aparelho_id = $1", [aparelho])).rejects.toThrow(/só se marca/);
    await expect(q("DELETE FROM aparelho_conhecido_pessoa WHERE aparelho_id = $1", [aparelho])).rejects.toThrow(/não se apaga/);
    await expect(q("DELETE FROM aparelho_conhecido WHERE id = $1", [aparelho])).rejects.toThrow(/não se apaga/);
    await expect(q("TRUNCATE aparelho_conhecido_pessoa")).rejects.toThrow();
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0130 não volta/);
    expect((await q<{ v: string }>("SELECT max(versao) AS v FROM migracao_aplicada WHERE versao <= '0130'"))[0]!.v).toBe("0130");
    expect(await tabelas()).toEqual(TABELAS);
  });
});
