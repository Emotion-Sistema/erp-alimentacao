/**
 * Migração 0092 (o Programador vê tudo no caixa; decisões 0011 e 0069), com o executor de verdade (migrar /
 * reverterUltima), num banco só deste arquivo, ao lado do banco de teste (ex.: erp_teste -> erp_m0092_teste), apagado no
 * fim:
 *   - antes: o texto da 0085 (só os sócios);
 *   - ida: `caixa_ve_tudo` aceita o programador (e continua aceitando os dois sócios e recusando os outros cargos);
 *   - volta: a regra volta ao texto da 0085, letra por letra (só os sócios), com as mesmas permissões;
 *   - ida de novo: o programador volta a ver tudo.
 * O comportamento (o que o Programador lê) está em packages/dominio/testes/sangria-cega.teste.ts. As migrações que vieram
 * depois da 0092 são desfeitas no começo e refeitas junto em cada ida. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0092_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];
const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;

const ida = async () => expect(await migrar(URL, calado)).toEqual(["0092", ...[...depois].reverse()]);
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  expect(await reverterUltima(URL, calado)).toBe("0092");
};
const definicao = async () => (await q<{ def: string }>("SELECT pg_get_functiondef('caixa_ve_tudo(integer, integer)'::regprocedure) AS def"))[0]!.def;
const permissoes = async () =>
  q<{ papel: string; pode: boolean }>(
    `SELECT r.papel, has_function_privilege(r.papel, 'caixa_ve_tudo(integer, integer)', 'EXECUTE') AS pode
     FROM (VALUES ('erp_app'), ('erp_worker')) AS r(papel) ORDER BY 1`,
  );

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
  for (let v = await reverterUltima(URL, calado); v !== "0092"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0092").toBe(true);
    depois.push(v!);
  }
  c = new pg.Client({ connectionString: URL });
  await c.connect();
}, 120_000);

afterAll(async () => {
  await c?.end();
  const a = new pg.Client({ connectionString: URL_TESTE });
  await a.connect();
  try {
    const nome = decodeURIComponent(new globalThis.URL(URL).pathname.slice(1));
    await a.query(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`);
  } finally {
    await a.end();
  }
});

describe("migração 0092: o Programador vê tudo no caixa", () => {
  it("ida, volta e ida de novo: a regra do banco aceita o programador só com a 0092; os sócios sempre; os outros nunca; as permissões ficam", async () => {
    // O banco está sem a 0092 (ela e as de depois foram desfeitas no começo). Uma loja e uma pessoa por cargo.
    const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M92', 'M92') RETURNING id"))[0]!.id;
    const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja M92') RETURNING id", [empresa]))[0]!.id;
    const pessoa: Record<string, number> = {};
    for (const cargo of ["dono", "gerente_geral", "programador", "administrador", "gerente", "caixa"]) {
      pessoa[cargo] = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ($1, $1, NULL) RETURNING id", [`m92.${cargo}`]))[0]!.id;
      await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, $2, $3)", [pessoa[cargo], cargo, unidade]);
    }
    const quemVe = async () => {
      const r: string[] = [];
      for (const [cargo, id] of Object.entries(pessoa)) if ((await q<{ v: boolean }>("SELECT caixa_ve_tudo($1, $2) AS v", [id, unidade]))[0]!.v) r.push(cargo);
      return r;
    };
    const comPermissoes = [
      { papel: "erp_app", pode: true },
      { papel: "erp_worker", pode: true },
    ];
    expect(await quemVe()).toEqual(["dono", "gerente_geral"]);
    expect(await permissoes()).toEqual(comPermissoes);

    // Ida.
    await ida();
    expect(await quemVe()).toEqual(["dono", "gerente_geral", "programador"]);
    expect(await definicao()).toContain("'programador'");
    expect(await permissoes()).toEqual(comPermissoes);

    // Volta: o texto da 0085 (só os sócios), as permissões ficam e os dados também.
    await volta();
    expect(await quemVe()).toEqual(["dono", "gerente_geral"]);
    expect(await definicao()).not.toContain("programador");
    expect(await definicao()).toContain("up.perfil_codigo IN ('dono', 'gerente_geral')");
    expect(await permissoes()).toEqual(comPermissoes);

    // Ida de novo.
    await ida();
    expect(await quemVe()).toEqual(["dono", "gerente_geral", "programador"]);
    expect(await permissoes()).toEqual(comPermissoes);
  });
});
