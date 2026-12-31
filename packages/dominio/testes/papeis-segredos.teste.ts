/**
 * Segurança S9 (revisão do PR 775), 31/12/2026: os segredos da equipe e das tabelas com resumos e sais fora dos papéis que não
 * precisam deles. Contra PostgreSQL real, com as MESMAS permissões da implantação (PERMISSOES_DAS_TABELAS, a loja e o totem),
 * coluna por coluna:
 *   - de `usuario`, o worker lê só COLUNAS_DE_USUARIO_DO_WORKER e não grava; a loja e o totem, só id, nome e ativo; os papéis do
 *     site, nada; a senha, o código de entrada e o segundo fator (SEGREDOS_DE_USUARIO), só a gestão (erp_app), que faz o login;
 *   - o worker não lê os segredos de SEGREDOS_FORA_DO_WORKER e continua lendo as outras colunas dessas tabelas.
 * O ensaio da homologação (infra/homologacao/ensaio-local.sh) confere o mesmo no banco montado pelo papeis.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { COLUNAS_DE_USUARIO_DO_WORKER, SEGREDOS_DE_USUARIO, SEGREDOS_FORA_DO_WORKER } from "../../banco/src/papeis-regras";
import { bancoDaLoja, bancoDeTeste, bancoDoPapel, bancoDoTotem, prepararDados } from "./apoio";

let db: Banco;
let worker: Banco;
let loja: Banco;
let totem: Banco;

/** As colunas de uma tabela que o papel lê (em ordem alfabética). */
const lidas = async (papel: string, tabela: string) =>
  (
    await sql<{ c: string }>`SELECT a.attname AS c FROM pg_attribute a
      WHERE a.attrelid = ${`public.${tabela}`}::regclass AND a.attnum > 0 AND NOT a.attisdropped
        AND has_column_privilege(${papel}, a.attrelid, a.attnum, 'SELECT') ORDER BY 1`.execute(db)
  ).rows.map((x) => x.c);
const papeisPublicos = async () =>
  (await sql<{ r: string }>`SELECT rolname AS r FROM pg_roles WHERE rolname IN ('erp_loja', 'erp_totem', 'erp_site', 'erp_site_orcamento') ORDER BY 1`.execute(db)).rows.map(
    (x) => x.r,
  );
const negado = /permission denied|permissão negada/;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  worker = await bancoDoPapel(db, "erp_worker");
  loja = await bancoDaLoja(db);
  totem = await bancoDoTotem(db);
}, 120_000);
afterAll(async () => {
  for (const b of [worker, loja, totem]) await b.destroy();
  await db.destroy();
});

describe("a pessoa da equipe (usuario), coluna por coluna", () => {
  it("o worker lê só id, nome, login e ativo e não grava; a loja e o totem só id, nome e ativo; o site, nada", async () => {
    expect(await lidas("erp_worker", "usuario")).toEqual([...COLUNAS_DE_USUARIO_DO_WORKER].sort());
    expect(await lidas("erp_loja", "usuario")).toEqual(["ativo", "id", "nome"]);
    expect(await lidas("erp_totem", "usuario")).toEqual(["ativo", "id", "nome"]);
    for (const r of (await papeisPublicos()).filter((x) => x.startsWith("erp_site"))) expect(await lidas(r, "usuario"), r).toEqual([]);
    const grava = await sql<{ i: boolean; u: boolean }>`SELECT has_table_privilege('erp_worker', 'usuario', 'INSERT') AS i,
      EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = 'usuario'::regclass AND a.attnum > 0 AND has_column_privilege('erp_worker', a.attrelid, a.attnum, 'UPDATE')) AS u`.execute(db);
    expect(grava.rows[0]).toEqual({ i: false, u: false });
  });

  it("a senha, o código de entrada e o segundo fator: só a gestão lê (o worker, a loja, o totem e o site, não)", async () => {
    for (const c of SEGREDOS_DE_USUARIO) {
      for (const r of ["erp_worker", ...(await papeisPublicos())]) expect(await lidas(r, "usuario"), `${r} ${c}`).not.toContain(c);
      expect(await lidas("erp_app", "usuario"), c).toContain(c);
    }
  });

  it("de verdade, no papel do worker: os segredos recusados; o que os avisos e as tarefas usam, lido", async () => {
    for (const c of SEGREDOS_DE_USUARIO) await expect(sql`SELECT ${sql.ref(c)} FROM usuario LIMIT 1`.execute(worker), c).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM usuario LIMIT 1`.execute(worker)).rejects.toThrow(negado);
    const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM (SELECT id, nome, login, ativo FROM usuario) x`.execute(worker);
    expect(r.rows[0]!.n).toBeGreaterThan(0);
    await expect(sql`UPDATE usuario SET nome = nome WHERE false`.execute(worker)).rejects.toThrow(negado);
  });
});

describe("os outros segredos que o worker não usa", () => {
  it("cada segredo de SEGREDOS_FORA_DO_WORKER fora do SELECT do worker; as outras colunas da tabela continuam lidas", async () => {
    for (const [tabela, segredos] of Object.entries(SEGREDOS_FORA_DO_WORKER)) {
      const todas = (
        await sql<{ c: string }>`SELECT attname AS c FROM pg_attribute WHERE attrelid = ${`public.${tabela}`}::regclass AND attnum > 0 AND NOT attisdropped ORDER BY 1`.execute(db)
      ).rows.map((x) => x.c);
      for (const s of segredos) expect(todas, `${tabela}.${s} existe`).toContain(s);
      expect(await lidas("erp_worker", tabela), tabela).toEqual(todas.filter((c) => !segredos.includes(c)));
      for (const s of segredos) await expect(sql`SELECT ${sql.ref(s)} FROM ${sql.table(tabela)} LIMIT 1`.execute(worker), `${tabela}.${s}`).rejects.toThrow(negado);
    }
  });

  it("a gestão (erp_app) continua lendo esses segredos (esta regra é só do worker)", async () => {
    for (const [tabela, segredos] of Object.entries(SEGREDOS_FORA_DO_WORKER)) expect(await lidas("erp_app", tabela), tabela).toEqual(expect.arrayContaining(segredos));
  });
});

describe("as funções que devolvem segredo (B1 da revisão do PR 790)", () => {
  it("o worker não executa o sal do convênio nem a busca pelo resumo do CPF; a loja continua", async () => {
    for (const f of ["loja_convenio_para_conferir(integer, text)", "loja_convenio_pessoa_do_resumo(integer, text, text, text)"]) {
      const r = (await sql<{ w: boolean; l: boolean }>`SELECT has_function_privilege('erp_worker', ${f}::regprocedure, 'EXECUTE') AS w,
        has_function_privilege('erp_loja', ${f}::regprocedure, 'EXECUTE') AS l`.execute(db)).rows[0]!;
      expect(r, f).toEqual({ w: false, l: true });
    }
    await expect(sql`SELECT * FROM loja_convenio_para_conferir(1, 'cpf')`.execute(worker)).rejects.toThrow(negado);
    await expect(sql`SELECT loja_convenio_pessoa_do_resumo(1, 'cpf', '', '')`.execute(worker)).rejects.toThrow(negado);
  });

  it("nenhuma função SECURITY DEFINER que o worker executa devolve um sal, um resumo, um token ou um segredo", async () => {
    const r = await sql<{ f: string; tipo: string }>`SELECT p.oid::regprocedure::text AS f, pg_get_function_result(p.oid) AS tipo FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.prosecdef AND has_function_privilege('erp_worker', p.oid, 'EXECUTE')
        AND pg_get_function_result(p.oid) ~* '(sal|resumo|token|segredo|hash|cpf)[a-z_]* ' ORDER BY 1`.execute(db);
    expect(r.rows).toEqual([]);
  });
});

