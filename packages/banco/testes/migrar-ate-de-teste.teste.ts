/**
 * O "até a versão N" dos testes de migração (`migrarAteDeTeste`) e o `migrar` de produção, que continua aplicando sempre
 * todas: com o executor de verdade, num banco só deste arquivo, apagado no fim. Só dados fictícios (nenhum).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { nomeDoBancoNaUrl, urlDoBancoDeTeste } from "../src/index";
import { listarMigracoes, migrar, migrarAteDeTeste } from "../src/migrar";
import { calado } from "./apoio";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const endereco = new URL(urlDoBancoDeTeste());
const nome = `${nomeDoBancoNaUrl(endereco.href).replace(/_teste$/, "")}_migrarate_teste`;
endereco.pathname = `/${nome}`;
const URL_PROPRIA = endereco.href;
const admin = (() => {
  const u = new URL(URL_PROPRIA);
  u.pathname = "/postgres";
  return u.href;
})();
const comoAdmin = async (texto: string) => {
  const a = new pg.Client({ connectionString: admin });
  await a.connect();
  try {
    await a.query(texto);
  } finally {
    await a.end();
  }
};

beforeAll(async () => {
  for (const papel of ["erp_app", "erp_worker", "erp_loja", "erp_site", "erp_site_orcamento", "erp_totem"])
    await comoAdmin(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${papel}') THEN CREATE ROLE ${papel} NOLOGIN; END IF; END $$`);
  await comoAdmin(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`);
  await comoAdmin(`CREATE DATABASE "${nome}"`);
});
afterAll(() => comoAdmin(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`));

describe("migrar até a versão N (só testes) e o migrar de produção", () => {
  it("até a 0010 aplica só da 0001 à 0010, em ordem; repetir não aplica nada; o migrar de produção aplica depois todas as outras", async () => {
    const todas = (await listarMigracoes()).map((m) => m.versao);
    expect(todas.length).toBeGreaterThan(10);
    const ate = await migrarAteDeTeste(URL_PROPRIA, "0010", calado);
    expect(ate).toEqual(todas.filter((v) => v <= "0010"));
    expect(await migrarAteDeTeste(URL_PROPRIA, "0010", calado)).toEqual([]);
    // O de produção não tem corte: aplica todas as que faltam, até a última.
    expect(await migrar(URL_PROPRIA, calado)).toEqual(todas.filter((v) => v > "0010"));
    expect(await migrar(URL_PROPRIA, calado)).toEqual([]);
  }, 120_000);

  it("recusa banco que não é de teste (sem conectar) e versão que não existe", async () => {
    await expect(migrarAteDeTeste("postgres://erp:erp@127.0.0.1:1/erp", "0010", calado)).rejects.toThrow(/só existe para banco de teste/);
    await expect(migrarAteDeTeste("postgres://erp:erp@127.0.0.1:1/erp_producao", "0010", calado)).rejects.toThrow(/só existe para banco de teste/);
    // O nome do banco conta, não a URL inteira: um parâmetro terminado em "_teste" não engana (revisão do PR 794, L5).
    await expect(migrarAteDeTeste("postgres://erp:erp@127.0.0.1:1/erp?application_name=x_teste", "0010", calado)).rejects.toThrow(/só existe para banco de teste/);
    await expect(migrarAteDeTeste("postgres://erp:erp@127.0.0.1:1/erp?options=-c%20search_path%3Dx_teste", "0010", calado)).rejects.toThrow(/só existe para banco de teste/);
    await expect(migrarAteDeTeste(URL_PROPRIA, "9999", calado)).rejects.toThrow(/Migração 9999 não existe/);
  });

  it("nada fora dos testes usa o corte: a linha de comando, o servidor e o worker só têm o migrar de sempre", () => {
    const usam: string[] = [];
    const andar = (pasta: string) => {
      for (const n of readdirSync(pasta)) {
        if (["node_modules", ".next", "dist", ".git", "testes", "testes-tela", "testes-treino"].includes(n)) continue;
        const p = join(pasta, n);
        if (statSync(p).isDirectory()) andar(p);
        else if (/\.(ts|tsx|mts|js|mjs|sh)$/.test(n) && readFileSync(p, "utf8").includes("migrarAteDeTeste")) usam.push(relative(RAIZ, p));
      }
    };
    for (const pasta of ["apps", "packages", "scripts", "infra"]) andar(join(RAIZ, pasta));
    // Só onde ela mora (migrar.ts); o índice do pacote não a exporta.
    expect(usam).toEqual(["packages/banco/src/migrar.ts"]);
    const cli = readFileSync(join(RAIZ, "packages/banco/src/cli.ts"), "utf8");
    expect(cli).toMatch(/await migrar\(url\);/);
  });
});
