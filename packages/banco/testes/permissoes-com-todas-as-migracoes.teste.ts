/**
 * As permissões que as MIGRAÇÕES deixam, com todas aplicadas, sem as da implantação (`permissoesDaLoja()` e companhia, em
 * papeis-regras.ts): o banco começa antes da 0097 com as permissões largas de antes (o Clube aberto para a gestão, o worker e a
 * loja), e a 0097 (só a função da entrada insere o membro e o cadastro) e a 0133 (Portão 3, M1: a loja não corrige o cadastro
 * direto, só pelas funções da sessão) as tiram. Cada teste de migração confere só a sua (bancoDaMigracao vai só até ela); este
 * confere as duas juntas, como ficam no servidor (revisão do PR 794, L1). Só dados fictícios (nenhum).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { nomeDoBancoNaUrl, urlDoBancoDeTeste } from "../src/index";
import { listarMigracoes, migrar, recriarBancoDeTeste } from "../src/migrar";
import { calado, versaoAntes } from "./apoio";

const endereco = new URL(urlDoBancoDeTeste());
const nome = `${nomeDoBancoNaUrl(endereco.href).replace(/_teste$/, "")}_permtodas_teste`;
endereco.pathname = `/${nome}`;
const URL_PROPRIA = endereco.href;
let c: pg.Client;
const q = async <T extends Record<string, unknown>>(texto: string) => (await c.query<T>(texto)).rows;
const comoAdmin = async (texto: string) => {
  const u = new URL(URL_PROPRIA);
  u.pathname = "/postgres";
  const a = new pg.Client({ connectionString: u.href });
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
  await recriarBancoDeTeste(URL_PROPRIA, await versaoAntes("0097"));
  c = new pg.Client({ connectionString: URL_PROPRIA });
  await c.connect();
});
afterAll(async () => {
  await c?.end();
  await comoAdmin(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`);
});

/** Quem insere ou corrige o membro do Clube e o cadastro dele direto (sem as funções). */
const permissoes = async () =>
  (
    await q<{ p: string }>(
      `SELECT r.rolname || ':' || t.tabela || ':' || a.acao || '=' || has_table_privilege(r.rolname, t.tabela, a.acao) AS p
       FROM pg_roles r, (VALUES ('clube_membro'), ('clube_membro_dados')) t(tabela), (VALUES ('INSERT'), ('UPDATE')) a(acao)
       WHERE r.rolname IN ('erp_app', 'erp_worker', 'erp_loja') ORDER BY 1`,
    )
  ).map((x) => x.p);

describe("as permissões com todas as migrações aplicadas (sem as da implantação)", () => {
  it("de antes da 0097, com as permissões largas, até a última: ninguém insere o membro nem o cadastro direto, e a loja não corrige o cadastro (UPDATE em clube_membro_dados)", async () => {
    // As permissões de antes da 0097 (como no teste dela).
    await q("GRANT INSERT, UPDATE ON clube_membro TO erp_app, erp_worker; GRANT SELECT, INSERT ON clube_membro TO erp_loja; GRANT SELECT, INSERT, UPDATE ON clube_membro_dados TO erp_loja");
    expect(await permissoes()).toContain("erp_loja:clube_membro_dados:UPDATE=true");
    // Todas as migrações, com o `migrar` de produção.
    const todas = (await listarMigracoes()).map((m) => m.versao).filter((v) => v >= "0097");
    expect(await migrar(URL_PROPRIA, calado)).toEqual(todas);
    expect((await permissoes()).filter((p) => p.endsWith("=true"))).toEqual([]);
  });
});
