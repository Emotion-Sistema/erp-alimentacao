/**
 * O molde dos testes de migração (src/molde-de-teste.ts), com bancos só deste arquivo, apagados no fim: a cópia é igual a um
 * banco feito do zero (o esquema inteiro, as permissões e as linhas que as migrações criam), uma cópia não suja a outra nem o
 * molde, molde velho ou pela metade é refeito, e a guarda recusa banco que não é do teste.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nomeDoBancoNaUrl, recriarBancoDeTeste, urlDoBancoDeTeste } from "../src/index";
import { apagarMolde, copiarDoMolde, urlDoMolde } from "../src/molde-de-teste";
import { comConexao, retratoDoBanco } from "./retrato";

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

const existem = () =>
  comConexao(comNome("postgres"), async (c) => (await c.query<{ n: string }>("SELECT datname::text AS n FROM pg_database WHERE starts_with(datname, $1) ORDER BY 1", [FAMILIA])).rows.map((r) => r.n));

const limpar = async () => {
  await apagarMolde(SESSAO);
  for (const url of [DO_ZERO, COPIA]) await comConexao(comNome("postgres"), (c) => c.query(`DROP DATABASE IF EXISTS "${nomeDoBancoNaUrl(url)}" WITH (FORCE)`));
};
beforeAll(limpar);
afterAll(limpar);

describe("o molde dos testes de migração", () => {
  it("a cópia é igual a um banco feito do zero; uma cópia não suja a outra nem o molde", { timeout: 120_000 }, async () => {
    await copiarDoMolde(COPIA, SESSAO); // cria os papéis e o molde
    await recriarBancoDeTeste(DO_ZERO);
    const doZero = await retratoDoBanco(DO_ZERO);
    expect(doZero.versoes.length).toBeGreaterThan(100);
    expect(doZero.funcoes.length).toBeGreaterThan(100);
    expect(await retratoDoBanco(COPIA)).toEqual(doZero);

    await comConexao(COPIA, (c) => c.query("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa Fictícia', 'Fictícia'); DROP VIEW IF EXISTS vitrine_produto CASCADE; CREATE TABLE sobra (id int)"));
    await copiarDoMolde(COPIA, SESSAO);
    expect(await retratoDoBanco(COPIA)).toEqual(doZero);
    expect(await existem()).toEqual([COPIA, DO_ZERO, MOLDE].map(nomeDoBancoNaUrl));
  });

  it("molde pela metade ou de outra versão das migrações é refeito, não copiado", { timeout: 120_000 }, async () => {
    // Como ficaria um molde interrompido no meio: existe, com uma sobra, e sem o resumo das migrações de agora.
    await copiarDoMolde(COPIA, SESSAO);
    await comConexao(MOLDE, (c) => c.query("CREATE TABLE sobra (id int)"));
    await comConexao(comNome("postgres"), (c) => c.query(`COMMENT ON DATABASE "${nomeDoBancoNaUrl(MOLDE)}" IS 'outra versão'`));
    await copiarDoMolde(COPIA, SESSAO);
    expect(await comConexao(COPIA, async (c) => (await c.query("SELECT to_regclass('sobra')::text AS t")).rows)).toEqual([{ t: null }]);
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
