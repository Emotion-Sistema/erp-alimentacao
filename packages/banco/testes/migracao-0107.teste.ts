/**
 * Migração 0107 (Clube E-MOTION, parte 6a: o presente de desconto em produto; decisão 0072), com o executor de verdade, num
 * banco só deste arquivo, apagado no fim: ida (as 3 tabelas, as funções com o caminho de busca fixo e sem PUBLIC, os
 * gatilhos, o tipo de desconto 'presente', as permissões de cada papel); a volta é RECUSADA com um presente criado; volta (a
 * regra do tipo de desconto letra por letra como antes, nada da 0107 fica); e ida de novo. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0107_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0107", ...[...depois].reverse()]);
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  expect(await reverterUltima(URL, calado)).toBe("0107");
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
  for (let v = await reverterUltima(URL, calado); v !== "0107"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0107").toBe(true);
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

const TABELAS = ["clube_presente_desconto", "clube_presente_desconto_fim", "clube_presente_uso"];
const NOVAS = [
  "clube_presente_desconto_vale(integer)",
  "clube_presente_no_pedido(integer,integer)",
  "clube_presente_uso_so_desfaz()",
  "loja_pagamento_desfaz_presente()",
  "loja_pedido_confere_presente()",
  "loja_pedido_usa_presente()",
  "loja_rodada_presente_confere()",
];
const GATILHOS = [
  "clube_presente_desconto_fim_imutavel",
  "clube_presente_desconto_fim_sem_truncate",
  "clube_presente_desconto_imutavel",
  "clube_presente_desconto_sem_truncate",
  "clube_presente_uso_sem_truncate",
  "clube_presente_uso_so_desfaz",
  "loja_pagamento_desfaz_presente",
  "loja_pedido_confere_presente",
  "loja_pedido_usa_presente",
  "loja_rodada_presente_confere",
];
const tabelas = async () => (await q<{ t: string }>("SELECT c.relname::text AS t FROM pg_class c WHERE c.relname = ANY($1) AND c.relkind = 'r' ORDER BY 1", [TABELAS])).map((r) => r.t);
const funcoesNovas = async () =>
  (await q<{ f: string }>("SELECT p.oid::regprocedure::text AS f FROM pg_proc p WHERE replace(p.oid::regprocedure::text, ' ', '') = ANY($1)", [NOVAS.map((x) => x.replace(/ /g, ""))])).map((r) => r.f.replace(/ /g, "")).sort();
const gatilhos = async () => (await q<{ t: string }>("SELECT tgname::text AS t FROM pg_trigger WHERE tgname = ANY($1) ORDER BY 1", [GATILHOS])).map((r) => r.t);
const regraDoTipo = async () => (await q<{ d: string }>("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'loja_pedido_desconto_tipo_check'"))[0]!.d;
const coluna = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'loja_pedido' AND column_name = 'clube_presente_id'"))[0]!.n;

describe("migração 0107: o presente de desconto em produto; ida, volta e ida", () => {
  it("a ida cria; a volta tira tudo e devolve a regra do tipo de desconto letra por letra; recusada com presente criado", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    expect(await funcoesNovas()).toEqual([]);
    expect(await coluna()).toBe(0);
    const regraAntes = await regraDoTipo();
    expect(regraAntes).not.toMatch(/presente/);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await funcoesNovas()).toEqual([...NOVAS].map((x) => x.replace(/ /g, "")).sort());
    expect(await gatilhos()).toEqual(GATILHOS);
    expect(await coluna()).toBe(1);
    expect(await regraDoTipo()).toMatch(/'presente'::text/);
    // Nunca em reais (H45): a tabela do presente não tem coluna de valor; só o percentual.
    const colunas = (await q<{ c: string }>("SELECT column_name::text AS c FROM information_schema.columns WHERE table_name = 'clube_presente_desconto' ORDER BY ordinal_position")).map((r) => r.c);
    expect(colunas).toEqual(["id", "nome", "alvo", "produto_id", "categoria_id", "percentual_pb", "vale_ate", "criado_em", "criado_por"]);
    // As novas com o caminho de busca fixo; nenhuma executa para PUBLIC.
    const cfg = await q<{ f: string; cfg: string[] | null; publico: boolean }>(
      "SELECT p.oid::regprocedure::text AS f, p.proconfig AS cfg, has_function_privilege('public', p.oid, 'EXECUTE') AS publico FROM pg_proc p WHERE replace(p.oid::regprocedure::text, ' ', '') = ANY($1)",
      [NOVAS.map((x) => x.replace(/ /g, ""))],
    );
    expect(cfg).toHaveLength(NOVAS.length);
    for (const x of cfg) expect([x.f, x.cfg, x.publico]).toEqual([x.f, ["search_path=pg_catalog, public, pg_temp"], false]);
    // Os papéis: a gestão lê e cria o presente e o fim (não muda), e só lê o uso; o worker nada; a loja lê o presente (sem
    // quem criou), o fim (só o presente) e o uso; ninguém grava o uso.
    const papeis = await q<{ p: string; ler: boolean; criar: boolean; mudar: boolean; autor: boolean; motivo: boolean; usoLer: boolean; usoPedido: boolean; usoGravar: boolean; usoMudar: boolean }>(
      `SELECT r.rolname::text AS p,
        has_column_privilege(r.rolname, 'clube_presente_desconto', 'percentual_pb', 'SELECT') AS ler,
        has_table_privilege(r.rolname, 'clube_presente_desconto', 'INSERT') AS criar,
        has_table_privilege(r.rolname, 'clube_presente_desconto', 'UPDATE') AS mudar,
        has_column_privilege(r.rolname, 'clube_presente_desconto', 'criado_por', 'SELECT') AS autor,
        has_column_privilege(r.rolname, 'clube_presente_desconto_fim', 'motivo', 'SELECT') AS motivo,
        has_column_privilege(r.rolname, 'clube_presente_uso', 'presente_id', 'SELECT') AS "usoLer",
        has_column_privilege(r.rolname, 'clube_presente_uso', 'loja_pedido_id', 'SELECT') AS "usoPedido",
        has_table_privilege(r.rolname, 'clube_presente_uso', 'INSERT') AS "usoGravar",
        has_table_privilege(r.rolname, 'clube_presente_uso', 'UPDATE') AS "usoMudar"
       FROM pg_roles r WHERE r.rolname IN ('erp_app', 'erp_worker', 'erp_loja') ORDER BY 1`,
    );
    // (Neste banco a leitura e a criação da gestão vêm do papeis.ts, que não roda aqui: só o que a migração tira e dá.)
    expect(papeis[0]).toMatchObject({ p: "erp_app", mudar: false, usoGravar: false, usoMudar: false });
    expect(papeis.slice(1)).toEqual([
      { p: "erp_loja", ler: true, criar: false, mudar: false, autor: false, motivo: false, usoLer: true, usoPedido: false, usoGravar: false, usoMudar: false },
      { p: "erp_worker", ler: false, criar: false, mudar: false, autor: false, motivo: false, usoLer: false, usoPedido: false, usoGravar: false, usoMudar: false },
    ]);

    // Recusada com um presente criado (a volta apagaria o histórico de quem criou e de quem usou).
    const usuario = (await q<{ id: number }>("SELECT id FROM usuario ORDER BY id LIMIT 1"))[0]?.id;
    const produto = (await q<{ id: number }>("SELECT id FROM produto ORDER BY id LIMIT 1"))[0]?.id;
    await q("BEGIN");
    try {
      if (usuario === undefined || produto === undefined) {
        const u = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Teste 0107', 'teste.m0107', 'x') RETURNING id"))[0]!.id;
        const cat = (await q<{ id: number }>("INSERT INTO categoria (nome) VALUES ('Categoria 0107') RETURNING id"))[0]!.id;
        await q("INSERT INTO clube_presente_desconto (nome, alvo, categoria_id, percentual_pb, vale_ate, criado_por) VALUES ('Presente 0107', 'categoria', $1, 1000, now() + interval '1 day', $2)", [cat, u]);
      } else {
        await q("INSERT INTO clube_presente_desconto (nome, alvo, produto_id, percentual_pb, vale_ate, criado_por) VALUES ('Presente 0107', 'produto', $1, 1000, now() + interval '1 day', $2)", [produto, usuario]);
      }
      const { readFileSync } = await import("node:fs");
      const { join } = await import("node:path");
      const texto = readFileSync(join(import.meta.dirname, "..", "migracoes", "0107_clube_presente_desconto.down.sql"), "utf8");
      await expect(q(texto)).rejects.toThrow(/A 0107 não volta/);
    } finally {
      await q("ROLLBACK");
    }
    // Sem presente: a volta passa, tira tudo e a regra do tipo de desconto volta ao texto de antes.
    await volta();
    expect(await tabelas()).toEqual([]);
    expect(await funcoesNovas()).toEqual([]);
    expect(await gatilhos()).toEqual([]);
    expect(await coluna()).toBe(0);
    expect(await regraDoTipo()).toBe(regraAntes);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await regraDoTipo()).toMatch(/'presente'::text/);
  });
});
