/**
 * Migração 0140 (faxina, item 32: situacao_de_venda responde sempre uma linha, e o banco passa a saber), com o executor de
 * verdade, num banco só deste arquivo, apagado no fim: a ida muda só a estimativa (o corpo e as permissões ficam); a volta
 * devolve a de antes; ida de novo. E a resposta tem mesmo uma linha só, em todos os caminhos da função. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima, urlDoBancoDeTeste } from "../src/index";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0140_teste";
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
  for (let v = await reverterUltima(URL, calado); v !== "0140"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0140").toBe(true);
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
  expect(await migrar(URL, calado)).toEqual(["0140", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};
const funcao = async () =>
  (
    await q<{ linhas: number; corpo: string; donos: string | null; volatil: string }>(
      `SELECT prorows AS linhas, prosrc AS corpo, proacl::text AS donos, provolatile AS volatil FROM pg_proc WHERE oid = 'situacao_de_venda(integer, text, integer, timestamptz)'::regprocedure`,
    )
  )[0]!;

describe("migração 0140", () => {
  it("ida, volta e ida: muda só a estimativa de linhas; o corpo e as permissões da função ficam", async () => {
    const antes = await funcao();
    expect(antes.linhas).toBe(1000);
    await ida();
    expect(await funcao()).toEqual({ ...antes, linhas: 1 });
    expect(await reverterUltima(URL, calado)).toBe("0140");
    expect(await funcao()).toEqual(antes);
    await ida();
    expect((await funcao()).linhas).toBe(1);
  }, 60_000);

  it("a resposta tem uma linha só, em todos os caminhos", async () => {
    const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa fictícia 0140', 'Fictícia 0140') RETURNING id"))[0]!.id;
    const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja fictícia 0140') RETURNING id", [empresa]))[0]!.id;
    const categoria = async (nome: string, ativo = true) => (await q<{ id: number }>("INSERT INTO categoria (nome, ativo) VALUES ($1, $2) RETURNING id", [nome, ativo]))[0]!.id;
    const aberta = await categoria("Aberta 0140");
    const fechada = await categoria("Fechada 0140");
    const inativa = await categoria("Inativa 0140", false);
    /** Quinta, 24/12/2026, na hora dada (fuso de São Paulo). */
    const linhas = async (categoriaId: number | null, hora: string, canal = "loja") =>
      (await q<{ aberta: boolean; motivo: string | null }>("SELECT aberta, motivo FROM situacao_de_venda($1, $2, $3, $4)", [unidade, canal, categoriaId, `2026-12-24T${hora}:00-03:00`])).map((x) => [x.aberta, x.motivo]);
    await q("DELETE FROM horario_unidade WHERE unidade_id = $1", [unidade]);
    expect(await linhas(aberta, "12:00")).toEqual([[false, "unidade_fechada"]]);
    await q("INSERT INTO horario_unidade (unidade_id, dia, aberta, abre, ultimo_pedido, fecha) SELECT $1, d, true, '10:00', '22:00', '23:00' FROM generate_series(1, 7) d", [unidade]);
    expect(await linhas(null, "12:00")).toEqual([[true, null]]);
    expect(await linhas(aberta, "12:00")).toEqual([[true, null]]);
    expect(await linhas(aberta, "08:00")).toHaveLength(1);
    expect(await linhas(aberta, "22:30")).toHaveLength(1);
    expect(await linhas(inativa, "12:00")).toEqual([[false, "categoria_inativa"]]);
    await q("INSERT INTO horario_venda (unidade_id, canal, categoria_id, dia, modo, inicio, fim) SELECT $1, 'loja', $2, d, 'fechado', NULL, NULL FROM generate_series(1, 7) d", [unidade, fechada]);
    await q("INSERT INTO horario_venda (unidade_id, canal, categoria_id, dia, modo, inicio, fim) SELECT $1, 'delivery', NULL, d, 'fechado', NULL, NULL FROM generate_series(1, 7) d", [unidade]);
    expect(await linhas(fechada, "12:00")).toEqual([[false, "categoria_fechada"]]);
    expect(await linhas(aberta, "12:00", "delivery")).toEqual([[false, "canal_fechado"]]);
    await q("INSERT INTO pausa_venda (unidade_id, inicio, motivo, criada_por) SELECT $1, '2026-12-24T11:00:00-03:00', 'Teste da 0140', min(id) FROM usuario", [unidade]);
    expect(await linhas(aberta, "12:00")).toEqual([[false, "pausado"]]);
  });
});
