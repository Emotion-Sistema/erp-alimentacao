/**
 * Migração 0138 (faxina, item 31: índices por operador e hora para a vigia do caixa), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim: a ida cria os dois índices, a volta tira só eles, ida de novo; e a contagem de hoje do
 * operador usa os índices quando há histórico. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima, urlDoBancoDeTeste } from "../src/index";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0138_teste";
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
  for (let v = await reverterUltima(URL, calado); v !== "0138"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0138").toBe(true);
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
  expect(await migrar(URL, calado)).toEqual(["0138", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};
const indices = async () =>
  (await q<{ nome: string }>(`SELECT indexname AS nome FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('pedido_desconto', 'pedido_pagamento_estorno') ORDER BY 1`)).map((x) => x.nome);
const NOVOS = ["pedido_desconto_por", "pedido_pagamento_estorno_por"];

describe("migração 0138", () => {
  it("ida, volta e ida: só os dois índices entram e saem", async () => {
    const antes = await indices();
    expect(antes).not.toEqual(expect.arrayContaining([NOVOS[0]]));
    await ida();
    expect(await indices()).toEqual([...antes, ...NOVOS].sort());
    expect(await reverterUltima(URL, calado)).toBe("0138");
    expect(await indices()).toEqual(antes);
    await ida();
    expect(await indices()).toEqual([...antes, ...NOVOS].sort());
  }, 60_000);

  it("com histórico, a contagem de hoje do operador lê pelo índice (a janela de 2 dias da vigia)", async () => {
    await q("SET session_replication_role = replica");
    await q(`INSERT INTO pedido_desconto (pedido_id, tipo, valor_centavos, motivo, autorizado_por, chave, por, em)
      SELECT 1, 'valor', 100, 'Teste da 0138', 1, 'teste-0138-' || g, g % 5, now() - g * interval '1 hour' FROM generate_series(1, 5000) g`);
    await q("ANALYZE pedido_desconto");
    const plano = (await q<{ "QUERY PLAN": string }>(`EXPLAIN SELECT count(*) FROM pedido_desconto d WHERE d.por = 3 AND d.tipo = 'convenio'
      AND (d.em >= now() - interval '2 days' AND (d.em AT TIME ZONE 'America/Sao_Paulo')::date = (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date)`)).map((x) => x["QUERY PLAN"]).join("\n");
    expect(plano).toMatch(/pedido_desconto_por/);
    expect(plano).not.toMatch(/Seq Scan/);
  });
});
