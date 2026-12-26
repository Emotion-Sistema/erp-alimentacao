/**
 * O molde dos testes de migração (src/molde-de-teste.ts), com bancos só deste arquivo, apagados no fim: a cópia é igual a um
 * banco feito do zero (o esquema inteiro, as permissões e as linhas que as migrações criam), uma cópia não suja a outra nem o
 * molde, molde velho ou pela metade é refeito, e a guarda recusa banco que não é do teste.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { nomeDoBancoNaUrl, recriarBancoDeTeste, urlDoBancoDeTeste } from "../src/index";
import { apagarMolde, copiarDoMolde, urlDoMolde } from "../src/molde-de-teste";

const comNome = (nome: string) => {
  const u = new URL(urlDoBancoDeTeste());
  u.pathname = `/${nome}`;
  return u.href;
};
/** Uma sessão de mentira, com o próprio molde: o molde de verdade da rodada não é mexido aqui. */
const FAMILIA = nomeDoBancoNaUrl(urlDoBancoDeTeste()).replace(/_teste$/, "") + "_provamolde";
const SESSAO = comNome(`${FAMILIA}_teste`);
const DO_ZERO = comNome(`${FAMILIA}_dozero_teste`);
const COPIA = comNome(`${FAMILIA}_copia_teste`);
const MOLDE = comNome(`${FAMILIA}_molde_teste`);

async function em<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}
const existem = () =>
  em(comNome("postgres"), async (c) => (await c.query<{ n: string }>("SELECT datname::text AS n FROM pg_database WHERE starts_with(datname, $1) ORDER BY 1", [FAMILIA])).rows.map((r) => r.n));

/** Tudo o que as migrações deixam: cada objeto com a definição, o dono e as permissões, e quantas linhas cada tabela tem. */
const retrato = (url: string) =>
  em(url, async (c) => {
    const lista = async (texto: string) => (await c.query<{ x: string }>(texto)).rows.map((r) => r.x);
    const doEsquema = "relnamespace = 'public'::regnamespace";
    const tabelas = await lista(`SELECT relname::text AS x FROM pg_class WHERE ${doEsquema} AND relkind = 'r' ORDER BY 1`);
    const linhas: string[] = [];
    for (const t of tabelas) linhas.push(`${t}: ${(await c.query<{ n: string }>(`SELECT count(*)::text AS n FROM "${t}"`)).rows[0]!.n}`);
    return {
      linhas,
      esquema: await lista("SELECT concat_ws(' | ', nspname, nspowner::regrole, nspacl) AS x FROM pg_namespace WHERE nspname = 'public'"),
      relacoes: await lista(`SELECT concat_ws(' | ', relname, relkind, relowner::regrole, relacl, reloptions) AS x FROM pg_class WHERE ${doEsquema} ORDER BY 1`),
      colunas: await lista(`SELECT concat_ws(' | ', c.relname, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attacl, a.attgenerated, a.attidentity, pg_get_expr(d.adbin, d.adrelid)) AS x
        FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum WHERE c.${doEsquema} ORDER BY 1`),
      regras: await lista("SELECT concat_ws(' | ', conrelid::regclass, conname, pg_get_constraintdef(oid)) AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1"),
      indices: await lista("SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1"),
      visoes: await lista("SELECT concat_ws(' | ', viewname, definition) AS x FROM pg_views WHERE schemaname = 'public' ORDER BY 1"),
      gatilhos: await lista(`SELECT concat_ws(' | ', pg_get_triggerdef(t.oid), t.tgenabled) AS x FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND c.${doEsquema} ORDER BY 1`),
      funcoes: await lista("SELECT concat_ws(' | ', pg_get_functiondef(oid), proowner::regrole, proacl) AS x FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prokind IN ('f', 'p') ORDER BY 1"),
      sequencias: await lista("SELECT concat_ws(' | ', sequencename, last_value) AS x FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1"),
      extensoes: await lista("SELECT extname::text AS x FROM pg_extension ORDER BY 1"),
      versoes: await lista("SELECT concat_ws(' | ', versao, nome) AS x FROM migracao_aplicada ORDER BY 1"),
    };
  });

const limpar = async () => {
  await apagarMolde(SESSAO);
  for (const url of [DO_ZERO, COPIA]) await em(comNome("postgres"), (c) => c.query(`DROP DATABASE IF EXISTS "${nomeDoBancoNaUrl(url)}" WITH (FORCE)`));
};
beforeAll(limpar);
afterAll(limpar);

describe("o molde dos testes de migração", () => {
  it("a cópia é igual a um banco feito do zero; uma cópia não suja a outra nem o molde", { timeout: 120_000 }, async () => {
    await copiarDoMolde(COPIA, SESSAO); // cria os papéis e o molde
    await recriarBancoDeTeste(DO_ZERO);
    const doZero = await retrato(DO_ZERO);
    expect(doZero.versoes.length).toBeGreaterThan(100);
    expect(doZero.funcoes.length).toBeGreaterThan(100);
    expect(await retrato(COPIA)).toEqual(doZero);

    await em(COPIA, (c) => c.query("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa Fictícia', 'Fictícia'); DROP VIEW IF EXISTS vitrine_produto CASCADE; CREATE TABLE sobra (id int)"));
    await copiarDoMolde(COPIA, SESSAO);
    expect(await retrato(COPIA)).toEqual(doZero);
    expect(await existem()).toEqual([COPIA, DO_ZERO, MOLDE].map(nomeDoBancoNaUrl));
  });

  it("molde pela metade ou de outra versão das migrações é refeito, não copiado", { timeout: 120_000 }, async () => {
    // Como ficaria um molde interrompido no meio: existe, com uma sobra, e sem o resumo das migrações de agora.
    await copiarDoMolde(COPIA, SESSAO);
    await em(MOLDE, (c) => c.query("CREATE TABLE sobra (id int)"));
    await em(comNome("postgres"), (c) => c.query(`COMMENT ON DATABASE "${nomeDoBancoNaUrl(MOLDE)}" IS 'outra versão'`));
    await copiarDoMolde(COPIA, SESSAO);
    expect(await em(COPIA, async (c) => (await c.query("SELECT to_regclass('sobra')::text AS t")).rows)).toEqual([{ t: null }]);
  });

  it("apagarMolde não deixa o molde para trás", async () => {
    await apagarMolde(SESSAO);
    expect(await existem()).not.toContain(nomeDoBancoNaUrl(MOLDE));
    await apagarMolde(SESSAO); // sem molde, não é erro
  });

  it("a guarda: só copia para um banco próprio do teste, da família da sessão; o molde só existe para banco de teste", async () => {
    expect(nomeDoBancoNaUrl(urlDoMolde(SESSAO))).toBe(`${FAMILIA}_molde_teste`);
    for (const nome of ["erp", "postgres", "erp_teste", "erp_outra_sessao_teste", `${FAMILIA}_copia`, `${FAMILIA}_molde_teste`, `${FAMILIA}_teste`, `${FAMILIA}_a"b_teste`])
      await expect(copiarDoMolde(comNome(encodeURIComponent(nome)), SESSAO), nome).rejects.toThrow(/só se copia o molde/);
    for (const nome of ["erp", "erp_producao", "erp_treino", "erp_teste_copia"]) {
      expect(() => urlDoMolde(comNome(nome)), nome).toThrow(/só existe para banco de teste/);
      await expect(apagarMolde(comNome(nome)), nome).rejects.toThrow(/só existe para banco de teste/);
    }
    // Nome comprido demais: o PostgreSQL cortaria, e dois bancos virariam um.
    expect(() => urlDoMolde(comNome(`erp_${"a".repeat(50)}_teste`))).toThrow(/comprido demais/);
  });
});
