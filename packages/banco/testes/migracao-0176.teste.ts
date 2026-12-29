/**
 * Migração 0176 (o cargo de contador não fica junto com outro cargo, agora também no banco; decisão 0041, item 9), com o
 * executor de verdade, num banco só deste arquivo, apagado no fim: ida, volta e ida. A ida põe o gatilho e a função (sem
 * PUBLIC) e não muda nenhuma linha (o dado antigo, contador com outro cargo, fica); a volta tira os dois e a regra volta a
 * ficar só no servidor. Os casos de cada lado, o UPDATE e a corrida estão em
 * packages/dominio/testes/funcionario-financeiro-contador.teste.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima, urlDoBancoDeTeste } from "../src/index";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0176_teste";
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
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site') THEN CREATE ROLE erp_site NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site_orcamento') THEN CREATE ROLE erp_site_orcamento NOLOGIN; END IF;
    END $$`);
  } finally {
    await base.end();
  }
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0176"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0176").toBe(true);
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
  expect(await migrar(URL, calado)).toEqual(["0176", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};
type Estado = { gatilho: string | null; publico: boolean | null; linhas: unknown[] };
const estado = async (): Promise<Estado> => {
  const g = (await q<{ def: string }>("SELECT pg_get_triggerdef(oid) AS def FROM pg_trigger WHERE tgname = 'usuario_perfil_contador_sozinho'"))[0];
  const f = (await q<{ publico: boolean }>(
    "SELECT coalesce(EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0), true) AS publico FROM pg_proc p WHERE p.proname = 'usuario_perfil_contador_sozinho'",
  ))[0];
  const linhas = await q("SELECT id, usuario_id, perfil_codigo, unidade_id, removido_em FROM usuario_perfil ORDER BY id");
  return { gatilho: g?.def ?? null, publico: f?.publico ?? null, linhas };
};
/** "23514" (recusa do gatilho) ou "aceito"; a tentativa não fica gravada. */
const tentar = async (usuario: number, cargo: string, unidade: number) => {
  await q("BEGIN");
  try {
    await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, $2, $3)", [usuario, cargo, unidade]);
    return "aceito";
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  } finally {
    await q("ROLLBACK");
  }
};

describe("migração 0176", () => {
  it("ida, volta e ida: a trava entra e sai; nenhuma linha muda; o dado antigo fica; sem PUBLIC", async () => {
    expect((await q<{ v: string }>("SELECT max(versao) AS v FROM migracao_aplicada"))[0]!.v < "0176").toBe(true);
    // Gente de antes da 0176 (só SQL), inclusive o dado antigo: contador com o cargo de caixa junto.
    const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M176', 'M176') RETURNING id"))[0]!.id;
    const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja M176') RETURNING id", [empresa]))[0]!.id;
    const pessoa = async (login: string, cargos: string[]) => {
      const id = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ($1, $1, NULL) RETURNING id", [login]))[0]!.id;
      for (const cargo of cargos) await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, $2, $3)", [id, cargo, unidade]);
      return id;
    };
    const antigo = await pessoa("m176.contador.caixa", ["caixa", "contador"]);
    const caixa = await pessoa("m176.caixa", ["caixa"]);
    const contador = await pessoa("m176.contador", ["contador"]);
    const antes = await estado();
    expect([antes.gatilho, antes.publico]).toEqual([null, null]);
    expect(await tentar(caixa, "contador", unidade)).toBe("aceito");

    await ida();
    const depoisDaIda = await estado();
    expect(depoisDaIda.gatilho).toMatch(/BEFORE INSERT OR UPDATE OF usuario_id, perfil_codigo, removido_em ON public\.usuario_perfil FOR EACH ROW WHEN \(\(new\.removido_em IS NULL\)\)/);
    expect(depoisDaIda.publico).toBe(false);
    expect(depoisDaIda.linhas).toEqual(antes.linhas);
    expect(await tentar(caixa, "contador", unidade)).toBe("23514");
    expect(await tentar(contador, "atendente", unidade)).toBe("23514");
    expect(await tentar(antigo, "atendente", unidade)).toBe("23514");
    expect(await tentar(caixa, "atendente", unidade)).toBe("aceito");

    expect(await reverterUltima(URL, calado)).toBe("0176");
    expect(await estado()).toEqual(antes);
    expect(await tentar(caixa, "contador", unidade)).toBe("aceito");
    await ida();
    expect(await estado()).toEqual(depoisDaIda);
  }, 60_000);
});
