/**
 * Migração 0142 (equipe no site sem o contador externo; decisão 0055, adendo de 28/12/2026), com o executor de verdade, num
 * banco só deste arquivo, apagado no fim: ida, volta e ida. A ida põe o filtro do contador na visão do site e no gatilho
 * da autorização; a volta devolve os da 0072. Ficam iguais: a leitura do erp_site nas visões, o dono da visão
 * equipe_no_site e o dono e as permissões (ACL) da função do gatilho. O efeito nos dados (o contador não sai, os outros
 * cargos saem) está em packages/dominio/testes/site-equipe.teste.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima, urlDoBancoDeTeste } from "../src/index";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0142_teste";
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
  for (let v = await reverterUltima(URL, calado); v !== "0142"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0142").toBe(true);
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
  expect(await migrar(URL, calado)).toEqual(["0142", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};
type Estado = { visao: string; donoDaVisao: string; gatilho: string; donoDoGatilho: string; aclDoGatilho: string | null; site: boolean[] };
const estado = async (): Promise<Estado> => {
  const visao = (await q<{ d: string }>("SELECT pg_get_viewdef('equipe_no_site'::regclass) AS d"))[0]!.d;
  const donoDaVisao = (await q<{ dono: string }>("SELECT relowner::regrole::text AS dono FROM pg_class WHERE oid = 'equipe_no_site'::regclass"))[0]!.dono;
  const g = (await q<{ corpo: string; dono: string; acl: string | null }>(
    "SELECT prosrc AS corpo, proowner::regrole::text AS dono, proacl::text AS acl FROM pg_proc WHERE oid = 'equipe_conferir_autorizacao()'::regprocedure",
  ))[0]!;
  const site = (await q<{ a: boolean; b: boolean; c: boolean }>(
    "SELECT has_table_privilege('erp_site', 'vitrine_equipe', 'SELECT') AS a, has_table_privilege('erp_site', 'vitrine_equipe_foto', 'SELECT') AS b, has_table_privilege('erp_site', 'equipe_no_site', 'SELECT') AS c",
  ))[0]!;
  return { visao, donoDaVisao, gatilho: g.corpo, donoDoGatilho: g.dono, aclDoGatilho: g.acl, site: [site.a, site.b, site.c] };
};

describe("migração 0142", () => {
  it("ida, volta e ida: o filtro do contador entra e sai da visão e do gatilho; donos e permissões ficam", async () => {
    const antes = await estado();
    expect(antes.visao).not.toMatch(/contador/);
    expect(antes.gatilho).not.toMatch(/contador/);
    expect(antes.site).toEqual([true, true, false]);
    await ida();
    const depoisDaIda = await estado();
    expect(depoisDaIda.visao).toMatch(/perfil_codigo = 'contador'/);
    expect(depoisDaIda.gatilho).toMatch(/perfil_codigo = 'contador'/);
    expect(depoisDaIda.site).toEqual(antes.site);
    expect(depoisDaIda.donoDoGatilho).toEqual(antes.donoDoGatilho);
    expect(depoisDaIda.aclDoGatilho).toEqual(antes.aclDoGatilho);
    expect(depoisDaIda.donoDaVisao).toEqual(antes.donoDaVisao);
    expect(await reverterUltima(URL, calado)).toBe("0142");
    expect(await estado()).toEqual(antes);
    await ida();
    expect(await estado()).toEqual(depoisDaIda);
  }, 60_000);
});
