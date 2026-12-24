/**
 * Migração 0108 (Clube E-MOTION, parte 6b: as campanhas por notificação; decisão 0072), com o executor de verdade, num
 * banco só deste arquivo, apagado no fim: ida (as 5 tabelas, as funções com o caminho de busca fixo e sem PUBLIC, os gatilhos,
 * o aceite das ofertas 2026-12-24, as permissões de cada papel, a chave do aviso antes de vencer travada); a volta é RECUSADA
 * com uma chave mudada; volta (o aceite letra por letra como antes, nada da 0108 fica); e ida de novo. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0108_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0108", ...[...depois].reverse()]);
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  expect(await reverterUltima(URL, calado)).toBe("0108");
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
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0108"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0108").toBe(true);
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

const TABELAS = ["clube_aviso_envio", "clube_campanha_disparo", "clube_chave", "clube_ofertas_inscricao", "clube_ofertas_inscricao_fim"];
const NOVAS = [
  "clube_aviso_envio_so_avanca()",
  "clube_avisos_de_vencimento(integer)",
  "clube_campanha_enviar(integer,integer,integer,text)",
  "clube_campanha_passa_do_limite(integer)",
  "clube_campanha_previa(integer)",
  "clube_campanha_do_dia(integer,timestampwithtimezone)",
  "clube_campanha_resumo(integer)",
  "clube_campanha_publico_agora(integer)",
  "clube_campanha_so_envia_pelo_disparo()",
  "clube_chave_confere()",
  "clube_chave_ligada(text)",
  "clube_pode_enviar_campanhas(integer)",
  "clube_ofertas_aparelhos_por_conta()",
  "clube_ofertas_descadastrar(text)",
  "clube_ofertas_inscricao_ativa(bigint)",
  "clube_ofertas_inscricao_confere()",
  "clube_ofertas_inscricao_so_limpa()",
  "clube_ofertas_param()",
  "clube_recebe_ofertas(integer)",
];
const tabelas = async () => (await q<{ t: string }>("SELECT c.relname::text AS t FROM pg_class c WHERE c.relname = ANY($1) AND c.relkind = 'r' ORDER BY 1", [TABELAS])).map((r) => r.t);
const funcoesNovas = async () =>
  (await q<{ f: string }>("SELECT p.oid::regprocedure::text AS f FROM pg_proc p WHERE replace(p.oid::regprocedure::text, ' ', '') = ANY($1)", [NOVAS])).map((r) => r.f.replace(/ /g, "")).sort();
const aceite = async () => (await q<{ v: string }>("SELECT clube_versao_do_aceite('ofertas') AS v"))[0]!.v;
const definicaoDoAceite = async () => (await q<{ d: string }>("SELECT pg_get_functiondef('clube_versao_do_aceite(text)'::regprocedure) AS d"))[0]!.d;
const gatilhosDaCampanha = async () => (await q<{ t: string }>("SELECT tgname::text AS t FROM pg_trigger WHERE tgrelid = 'clube_campanha'::regclass AND NOT tgisinternal ORDER BY 1")).map((r) => r.t);

describe("migração 0108: as campanhas por notificação; ida, volta e ida", () => {
  it("a ida cria; a volta tira tudo e devolve o aceite letra por letra; recusada com uma chave mudada", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    expect(await funcoesNovas()).toEqual([]);
    expect(await aceite()).toBe("2026-12-19");
    const aceiteAntes = await definicaoDoAceite();
    const gatilhosAntes = await gatilhosDaCampanha();
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await funcoesNovas()).toEqual([...NOVAS].sort());
    expect(await aceite()).toBe("2026-12-24");
    expect(await definicaoDoAceite()).toBe(aceiteAntes.replace("WHEN 'ofertas' THEN '2026-12-19'", "WHEN 'ofertas' THEN '2026-12-24'"));
    expect(await gatilhosDaCampanha()).toEqual([...gatilhosAntes, "clube_campanha_nasce_agendada", "clube_campanha_so_envia_pelo_disparo"].sort());
    const cfg = await q<{ f: string; cfg: string[] | null; publico: boolean }>(
      "SELECT p.oid::regprocedure::text AS f, p.proconfig AS cfg, has_function_privilege('public', p.oid, 'EXECUTE') AS publico FROM pg_proc p WHERE replace(p.oid::regprocedure::text, ' ', '') = ANY($1)",
      [NOVAS],
    );
    expect(cfg).toHaveLength(NOVAS.length);
    for (const x of cfg) expect([x.f, x.cfg, x.publico]).toEqual([x.f, ["search_path=pg_catalog, public, pg_temp"], false]);
    // Os papéis (o que a migração tira e dá; o resto vem do papeis.ts): a gestão nunca lê o endereço do aparelho nem o código
    // do descadastro, não grava disparo nem aviso, não executa o vencimento nem o descadastro; o worker não envia campanha;
    // a loja só insere a inscrição e descadastra pela função.
    const papeis = await q<{ p: string; endpoint: boolean; codigo: boolean; disparo: boolean; aviso: boolean; enviar: boolean; vencer: boolean; descadastrar: boolean; inscrever: boolean; resumo: boolean }>(
      `SELECT r.rolname::text AS p,
        has_column_privilege(r.rolname, 'clube_ofertas_inscricao', 'endpoint', 'SELECT') AS endpoint,
        has_column_privilege(r.rolname, 'clube_aviso_envio', 'descadastro', 'SELECT') AS codigo,
        has_table_privilege(r.rolname, 'clube_campanha_disparo', 'INSERT') AS disparo,
        has_table_privilege(r.rolname, 'clube_aviso_envio', 'INSERT') AS aviso,
        has_function_privilege(r.rolname, 'clube_campanha_enviar(integer, integer, integer, text)', 'EXECUTE') AS enviar,
        has_function_privilege(r.rolname, 'clube_avisos_de_vencimento(integer)', 'EXECUTE') AS vencer,
        has_function_privilege(r.rolname, 'clube_ofertas_descadastrar(text)', 'EXECUTE') AS descadastrar,
        has_table_privilege(r.rolname, 'clube_ofertas_inscricao', 'INSERT') AS inscrever,
        has_function_privilege(r.rolname, 'clube_campanha_resumo(integer)', 'EXECUTE') AS resumo
       FROM pg_roles r WHERE r.rolname IN ('erp_app', 'erp_worker', 'erp_loja') ORDER BY 1`,
    );
    expect(papeis[0]).toMatchObject({ p: "erp_app", endpoint: false, codigo: false, disparo: false, aviso: false, vencer: false, descadastrar: false, inscrever: false, resumo: false });
    expect(papeis[1]).toMatchObject({ p: "erp_loja", endpoint: false, codigo: false, disparo: false, aviso: false, enviar: false, vencer: false, descadastrar: true, inscrever: true });
    expect(papeis[2]).toMatchObject({ p: "erp_worker", disparo: false, aviso: false, enviar: false, descadastrar: false, inscrever: false, resumo: false });
    // O aviso antes de vencer fica travado no banco até o jurídico.
    const usuario = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Teste 0108', 'teste.m0108', 'x') RETURNING id"))[0]!.id;
    // Só quem tem o cargo de sócio ou programador muda uma chave (revisão do PR 412, B6).
    await expect(q("INSERT INTO clube_chave (chave, ligada, por) VALUES ('campanhas', true, $1)", [usuario])).rejects.toThrow(/Só os sócios e o programador/);
    const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M108', 'M108') RETURNING id"))[0]!.id;
    const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja M108') RETURNING id", [empresa]))[0]!.id;
    await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, 'programador', $2)", [usuario, unidade]);
    await expect(q("INSERT INTO clube_chave (chave, ligada, por) VALUES ('aviso_vencimento', true, $1)", [usuario])).rejects.toThrow(/jurídico/);
    // Recusada com uma chave mudada (a volta apagaria quem ligou e quando).
    await q("BEGIN");
    try {
      await q("INSERT INTO clube_chave (chave, ligada, por) VALUES ('campanhas', true, $1)", [usuario]);
      const { readFileSync } = await import("node:fs");
      const { join } = await import("node:path");
      const texto = readFileSync(join(import.meta.dirname, "..", "migracoes", "0108_clube_campanhas.down.sql"), "utf8");
      await expect(q(texto)).rejects.toThrow(/A 0108 não volta/);
    } finally {
      await q("ROLLBACK");
    }
    await volta();
    expect(await tabelas()).toEqual([]);
    expect(await funcoesNovas()).toEqual([]);
    expect(await aceite()).toBe("2026-12-19");
    expect(await definicaoDoAceite()).toBe(aceiteAntes);
    expect(await gatilhosDaCampanha()).toEqual(gatilhosAntes);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await aceite()).toBe("2026-12-24");
  });
});
