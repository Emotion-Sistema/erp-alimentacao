/**
 * O banco só de um teste (comBancoSoDoTeste, apoio.ts) é cópia do molde: cada um começa só com a semente, e o que um teste
 * grava não passa para o próximo nem para o banco compartilhado; no fim, o banco some.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { nomeDoBancoNaUrl, sql, type Banco } from "@erp/banco";
import { bancoDeTeste, comBancoSoDoTeste } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

/** Quantas linhas há em cada tabela (só as que têm alguma). */
async function linhas(b: Banco): Promise<Record<string, number>> {
  const r = await sql<{ tabela: string; n: number }>`
    SELECT table_name AS tabela, (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I', table_name), false, true, '')))[1]::text::int AS n
    FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`.execute(b);
  return Object.fromEntries(r.rows.filter((x) => x.n > 0).map((x) => [x.tabela, x.n]));
}

it("cada banco começa só com a semente; o que um grava não chega ao outro; no fim, some", { timeout: 60_000 }, async () => {
  const marca = "Empresa Só Deste Teste";
  const tem = async (b: Banco) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM empresa WHERE razao_social = ${marca}`.execute(b)).rows[0]!.n;
  let nome = "";
  const primeiro = await comBancoSoDoTeste(db, "limpo", async (b, url) => {
    nome = nomeDoBancoNaUrl(url);
    expect((await sql<{ d: string }>`SELECT current_database() AS d`.execute(b)).rows[0]!.d).toBe(nome);
    const l = await linhas(b);
    await sql`INSERT INTO empresa (razao_social, nome_fantasia) VALUES (${marca}, ${marca})`.execute(b);
    expect(await tem(b)).toBe(1);
    return l;
  });
  expect(primeiro).toMatchObject({ empresa: 1 });
  expect(primeiro).not.toHaveProperty("pedido");
  const segundo = await comBancoSoDoTeste(db, "limpo", async (b) => ({ linhas: await linhas(b), tem: await tem(b) }));
  expect(segundo).toEqual({ linhas: primeiro, tem: 0 });
  expect(await tem(db)).toBe(0);
  expect((await sql`SELECT 1 FROM pg_database WHERE datname = ${nome}`.execute(db)).rows).toEqual([]);
});
