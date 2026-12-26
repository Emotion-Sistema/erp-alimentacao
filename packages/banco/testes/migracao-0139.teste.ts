/**
 * Migração 0139 (faxina, defeito 8: o índice das cobranças online encerradas), com o executor de verdade, num banco só deste
 * arquivo, apagado no fim: volta e ida de novo; o banco usa o índice na busca da conferência. A regra em si tem teste em
 * packages/dominio/testes/loja-pagamento-encerradas.teste.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima, urlDoBancoDeTeste } from "../src/index";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0139_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

beforeAll(async () => {
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0139"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0139").toBe(true);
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

const indice = async () => (await c.query<{ def: string }>("SELECT pg_get_indexdef(indexrelid) AS def FROM pg_index WHERE indexrelid = to_regclass('loja_pagamento_encerradas')")).rows[0]?.def ?? null;

describe("migração 0139: o índice das cobranças online encerradas", () => {
  it("volta e vai de novo, e a busca da conferência usa o índice", async () => {
    expect(await indice()).toBeNull();
    expect(await migrar(URL, calado)).toEqual(["0139", ...[...depois].reverse()]);
    expect(await indice()).toMatch(/\(provedor, expira_em\) WHERE/);
    await c.query("BEGIN");
    // Com a tabela vazia o banco preferiria ler tudo: sem essa opção, o plano mostra se o índice serve para a busca.
    await c.query("SET LOCAL enable_seqscan = off");
    const plano = (
      await c.query(`EXPLAIN SELECT id FROM loja_pagamento WHERE estado IN ('expirado', 'falhou') AND forma = 'pix' AND txid IS NOT NULL AND provedor = 'simulador'
        AND expira_em >= now() - make_interval(mins => 30)`)
    ).rows;
    await c.query("ROLLBACK");
    expect(JSON.stringify(plano)).toContain("loja_pagamento_encerradas");
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    expect(await reverterUltima(URL, calado)).toBe("0139");
    expect(await indice()).toBeNull();
  });
});
