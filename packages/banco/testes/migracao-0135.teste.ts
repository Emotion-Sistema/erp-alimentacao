/**
 * Migração 0135 (totem, depois do PR T2a: a reserva do pedido do totem sai junto com a cobrança encerrada pelo papel do totem, e
 * o pedido com reserva ativa conta nos 2 esperando o Pix; decisão 0066, H40 e H56), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim: as migrações de depois e a própria 0135 voltam antes; a ida cria o gatilho e troca as duas
 * contas; a volta tira o gatilho e devolve as contas da 0120; ida de novo. As regras em si têm teste no papel do totem
 * (packages/dominio/testes/totem-pedido.teste.ts). Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, reverterUltima, urlDoBancoDeTeste } from "../src/index";
import { copiarDoMolde } from "../src/molde-de-teste";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0135_teste";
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
  await copiarDoMolde(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0135"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0135").toBe(true);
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
  expect(await migrar(URL, calado)).toEqual(["0135", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};
const estado = async () =>
  (
    await q<{ gatilho: boolean; funcao: boolean; na_hora: boolean; abertas: boolean }>(`SELECT
      EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'totem_cobranca_encerrada_solta_reserva') AS gatilho,
      to_regproc('totem_cobranca_encerrada_solta_reserva') IS NOT NULL AS funcao,
      position('estoque_reserva' IN pg_get_functiondef('totem_pedidos_na_hora(integer)'::regprocedure)) > 0 AS na_hora,
      position('estoque_reserva' IN pg_get_functiondef('totem_cobrancas_abertas()'::regprocedure)) > 0 AS abertas`)
  )[0];

describe("migração 0135: a reserva do totem com a cobrança", () => {
  it("volta e vai de novo: o gatilho e as duas contas com a reserva ativa só com a 0135; sem PUBLIC no gatilho", async () => {
    expect(await estado()).toEqual({ gatilho: false, funcao: false, na_hora: false, abertas: false });
    await ida();
    expect(await estado()).toEqual({ gatilho: true, funcao: true, na_hora: true, abertas: true });
    expect((await q<{ p: boolean }>("SELECT has_function_privilege('public', 'totem_cobranca_encerrada_solta_reserva()', 'EXECUTE') AS p"))[0]!.p).toBe(false);
    expect(await reverterUltima(URL, calado)).toBe("0135");
    expect(await estado()).toEqual({ gatilho: false, funcao: false, na_hora: false, abertas: false });
    await ida();
    expect(await estado()).toEqual({ gatilho: true, funcao: true, na_hora: true, abertas: true });
  });
});
