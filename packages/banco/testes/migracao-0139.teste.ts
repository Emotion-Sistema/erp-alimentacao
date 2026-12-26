/**
 * Migração 0139 (faxina, defeito 8: as colunas e os índices das cobranças online encerradas), com o executor de verdade, num banco só deste
 * arquivo, apagado no fim: volta e ida de novo; o banco usa os índices na busca da conferência; a função da 0132 volta igual. A regra em si tem teste em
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

const estado = async () =>
  (
    await c.query<{ indices: number; colunas: number; funcao: string }>(`SELECT
      (SELECT count(*)::int FROM pg_class WHERE relname IN ('loja_pagamento_encerradas', 'loja_pagamento_sem_resposta')) AS indices,
      (SELECT count(*)::int FROM information_schema.columns WHERE table_name = 'loja_pagamento' AND column_name IN ('respondida_em', 'sem_resposta_em')) AS colunas,
      pg_get_functiondef('loja_pagamento_so_o_provedor_confirma()'::regprocedure) AS funcao`)
  ).rows[0]!;

describe("migração 0139: as colunas e os índices das cobranças online encerradas", () => {
  it("volta e vai de novo, e a busca da conferência usa os índices", async () => {
    const antes = await estado();
    expect(antes).toMatchObject({ indices: 0, colunas: 0, funcao: expect.not.stringContaining("respondida_em") });
    expect(await migrar(URL, calado)).toEqual(["0139", ...[...depois].reverse()]);
    expect(await estado()).toMatchObject({ indices: 2, colunas: 2, funcao: expect.stringContaining("respondida_em") });
    await c.query("BEGIN");
    // Com a tabela vazia o banco preferiria ler tudo: sem essa opção, o plano mostra se o índice serve para a busca.
    await c.query("SET LOCAL enable_seqscan = off");
    // As duas partes da busca (com muitos dados, o banco soma os dois índices na mesma leitura).
    const partes = {
      loja_pagamento_encerradas: "greatest(expira_em, encerrado_em) >= now() - make_interval(mins => 30)",
      loja_pagamento_sem_resposta: "sem_resposta_em IS NULL AND (respondida_em IS NULL OR respondida_em < expira_em)",
    };
    for (const [indice, parte] of Object.entries(partes)) {
      // Sem o outro índice no caminho: cada um tem de servir à parte dele.
      const outro = Object.keys(partes).find((x) => x !== indice)!;
      await c.query("SAVEPOINT parte");
      await c.query(`DROP INDEX ${outro}`);
      const plano = (await c.query(`EXPLAIN SELECT id FROM loja_pagamento WHERE estado IN ('expirado', 'falhou') AND forma = 'pix' AND txid IS NOT NULL AND provedor = 'simulador' AND ${parte}`)).rows;
      await c.query("ROLLBACK TO SAVEPOINT parte");
      expect(JSON.stringify(plano)).toContain(indice);
    }
    await c.query("ROLLBACK");
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    expect(await reverterUltima(URL, calado)).toBe("0139");
    expect(await estado()).toEqual(antes);
  });
});
