/**
 * Migração 0097 (Clube E-MOTION: as respostas do responsável à parte 4, H44 e H55; decisão 0072), com o executor de verdade,
 * num banco só deste arquivo, apagado no fim: ida (as entradas para conferir, a normalização, a entrada, liberar, recusar,
 * vencer, o presente de aniversário de uma conta, a trava do presente em R$ e os eventos novos); volta (as funções trocadas
 * da 0094 e da 0095 voltam letra por letra, os eventos voltam ao de antes e nada da 0097 fica); a volta é RECUSADA com uma
 * entrada para conferir (ou um evento dela); e ida de novo.
 * Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, reverterUltima, urlDoBancoDeTeste } from "../src/index";
import { copiarDoMolde } from "../src/molde-de-teste";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0097_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0097", ...[...depois].reverse()]);
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  expect(await reverterUltima(URL, calado)).toBe("0097");
};

beforeAll(async () => {
  const base = new pg.Client({ connectionString: URL_TESTE });
  await base.connect();
  try {
    await base.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN CREATE ROLE erp_loja NOLOGIN; END IF;
    END $$`);
  } finally {
    await base.end();
  }
  await copiarDoMolde(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0097"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0097").toBe(true);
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

const NOVAS = [
  "clube_aniversario_inicio(date,date)",
  "clube_aniversario_no_ano(date,integer)",
  "clube_endereco_para_comparar(text,jsonb)",
  "clube_conta_em_conferencia(integer)",
  "clube_entrada_conferir(integer,text,text,date,text,jsonb,boolean,text[],boolean,text,text,text)",
  "clube_entrada_esperando(bigint,integer,text)",
  "clube_entrada_liberar(bigint,integer,text)",
  "clube_entrada_recusar(bigint,integer,text)",
  "clube_entrada_travar(text,date,text,text)",
  "clube_entradas_vencer(integer)",
  "clube_fim_do_dia_na_loja(date)",
  "clube_presente_aniversario(integer)",
  "clube_presente_sem_reais()",
  "clube_telefone_para_comparar(text)",
  "clube_texto_para_comparar(text)",
  "clube_versao_do_aceite(text)",
];
const TROCADAS = ["clube_ponto_movimento_confere()", "clube_presentes_dar(integer)", "loja_conta_apagar_clube(integer)"];
const TABELAS = ["clube_entrada_conferencia", "clube_entrada_conferencia_conta", "clube_entrada_conferencia_dados", "clube_entrada_decisao"];
const definicoes = async () =>
  Object.fromEntries((await q<{ f: string; def: string }>("SELECT p.oid::regprocedure::text AS f, pg_get_functiondef(p.oid) AS def FROM pg_proc p WHERE p.oid::regprocedure::text = ANY($1)", [TROCADAS])).map((r) => [r.f, r.def]));
// Ordenadas no JavaScript (o mesmo sort das listas esperadas): a ordenação do banco depende do locale (no CI, en_US ignora
// o "_" e põe clube_entradas_vencer antes de clube_entrada_travar).
const tabelas = async () => (await q<{ t: string }>("SELECT c.relname::text AS t FROM pg_class c WHERE c.relname = ANY($1) AND c.relkind = 'r'", [TABELAS])).map((r) => r.t).sort();
const funcoesNovas = async () => (await q<{ f: string }>("SELECT p.oid::regprocedure::text AS f FROM pg_proc p WHERE p.oid::regprocedure::text = ANY($1)", [NOVAS])).map((r) => r.f).sort();
const eventos = async () => (await q<{ d: string }>("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'cliente_evento_tipo_check'"))[0]!.d;
/** O que cada papel pode no membro e no cadastro do Clube (INSERT e UPDATE). */
const permissoes = async () =>
  (
    await q<{ p: string }>(
      `SELECT r.rolname || ':' || t.tabela || ':' || a.acao || '=' || has_table_privilege(r.rolname, t.tabela, a.acao) AS p
       FROM pg_roles r, (VALUES ('clube_membro'), ('clube_membro_dados')) t(tabela), (VALUES ('INSERT'), ('UPDATE')) a(acao)
       WHERE r.rolname IN ('erp_app', 'erp_worker', 'erp_loja') ORDER BY 1`,
    )
  ).map((x) => x.p);
const gatilhoSemReais = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'clube_presente_sem_reais'"))[0]!.n;
async function voltaRecusada(preparar: string[]) {
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const texto = readFileSync(join(import.meta.dirname, "..", "migracoes", "0097_clube_entrada_conferida_e_aniversario.down.sql"), "utf8");
  await q("BEGIN");
  try {
    for (const p of preparar) await q(p);
    await expect(q(texto)).rejects.toThrow(/a 0097 não volta/);
  } finally {
    await q("ROLLBACK");
  }
}

describe("migração 0097: entradas no Clube para conferir e o aniversário na semana; ida, volta e ida", () => {
  it("a ida cria as tabelas, as funções e o gatilho; a volta devolve as funções letra por letra; recusada com entrada para conferir", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    expect(await gatilhoSemReais()).toBe(0);
    // As permissões de antes, como a implantação deixava (PERMISSOES_DAS_TABELAS e permissoesDaLoja): a loja inseria o membro e
    // o cadastro; a gestão e o worker, o membro (revisão 2 do PR 396, item 4: a volta devolve isso).
    await q("GRANT INSERT, UPDATE ON clube_membro TO erp_app, erp_worker; GRANT SELECT, INSERT ON clube_membro TO erp_loja; GRANT SELECT, INSERT, UPDATE ON clube_membro_dados TO erp_loja");
    const permissoesAntes = await permissoes();
    expect(permissoesAntes).toContain("erp_worker:clube_membro:INSERT=true");
    const antes = await definicoes();
    const eventosAntes = await eventos();
    expect(Object.keys(antes).sort()).toEqual([...TROCADAS].sort());
    await ida();
    expect(await tabelas()).toEqual([...TABELAS].sort());
    expect(await funcoesNovas()).toEqual([...NOVAS].sort());
    expect(await gatilhoSemReais()).toBe(1);
    // Depois da ida, ninguém insere o membro nem o cadastro direto (só a função da entrada). A ida passa também pela 0133
    // (Portão 3, M1): a loja nem corrige o cadastro direto (só pelas funções da sessão).
    expect((await permissoes()).filter((p) => p.endsWith("=true"))).toEqual([]);
    const ida1 = await definicoes();
    for (const f of TROCADAS) expect(ida1[f]).not.toBe(antes[f]);
    expect(await eventos()).toContain("clube_conferencia");
    // Novas e trocadas com o caminho de busca fixo; nenhuma executa para PUBLIC.
    const cfg = await q<{ f: string; cfg: string[] | null; publico: boolean }>(
      "SELECT p.oid::regprocedure::text AS f, p.proconfig AS cfg, has_function_privilege('public', p.oid, 'EXECUTE') AS publico FROM pg_proc p WHERE p.oid::regprocedure::text = ANY($1)",
      [[...NOVAS, ...TROCADAS]],
    );
    expect(cfg).toHaveLength(NOVAS.length + TROCADAS.length);
    for (const x of cfg) expect([x.f, x.cfg, x.publico]).toEqual([x.f, ["search_path=pg_catalog, public, pg_temp"], false]);
    // O cadastro guardado para a conferência: ninguém do aplicativo nem do worker lê.
    const leitura = await q<{ p: string; pode: boolean }>(
      "SELECT r.rolname::text AS p, has_table_privilege(r.rolname, 'clube_entrada_conferencia_dados', 'SELECT') AS pode FROM pg_roles r WHERE r.rolname IN ('erp_app', 'erp_worker', 'erp_loja') ORDER BY 1",
    );
    expect(leitura.every((x) => !x.pode)).toBe(true);

    // Recusada: uma entrada para conferir (com o cadastro guardado), ou só o evento dela.
    const conta = (await q<{ id: number }>("INSERT INTO cliente_conta DEFAULT VALUES RETURNING id"))[0]!.id;
    await voltaRecusada([`INSERT INTO clube_entrada_conferencia (conta_id) VALUES (${conta})`]);
    await voltaRecusada([`INSERT INTO cliente_evento (conta_id, tipo) VALUES (${conta}, 'clube_liberado')`]);
    // Nada gravado: a volta passa, tira tudo e as funções voltam ao texto de antes.
    await volta();
    expect(await tabelas()).toEqual([]);
    expect(await funcoesNovas()).toEqual([]);
    expect(await gatilhoSemReais()).toBe(0);
    expect(await definicoes()).toEqual(antes);
    expect(await eventos()).toBe(eventosAntes);
    expect(await permissoes()).toEqual(permissoesAntes);
    await ida();
    expect(await tabelas()).toEqual([...TABELAS].sort());
  });
});
