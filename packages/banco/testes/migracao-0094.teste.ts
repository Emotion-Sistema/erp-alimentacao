/**
 * Migração 0094 (Clube E-MOTION, parte 3: os pontos; decisão 0072), com o executor de verdade, num banco só deste
 * arquivo, apagado no fim: ida (o extrato, os pontos no pedido online, a validade nas regras e nas versões, os gatilhos e
 * as funções); volta (a função da exclusão do Clube volta ao texto da 0090/0091, letra por letra, e nada da 0094 fica); a
 * volta é RECUSADA com um movimento de pontos, com um pedido que gravou pontos ou com validade nas regras; e ida de novo.
 * Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0094_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0094", ...[...depois].reverse()]);
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  expect(await reverterUltima(URL, calado)).toBe("0094");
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
  for (let v = await reverterUltima(URL, calado); v !== "0094"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0094").toBe(true);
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

const NOVAS = ["clube_ponto_movimento_confere()", "clube_pontos_lotes(integer)", "clube_pontos_saldo(integer)", "clube_pontos_vencer(integer)", "loja_pagamento_ganha_pontos()", "loja_pedido_cancelamento_tira_pontos()", "loja_pedido_confere_pontos_clube()"];
const funcaoDaExclusao = async () => (await q<{ def: string }>("SELECT pg_get_functiondef('loja_conta_apagar_clube(integer)'::regprocedure) AS def"))[0]!.def;
const existe = async () => (await q<{ t: string | null }>("SELECT to_regclass('clube_ponto_movimento')::text AS t"))[0]!.t;
const colunas = async () =>
  (await q<{ c: string }>("SELECT table_name || '.' || column_name AS c FROM information_schema.columns WHERE column_name IN ('clube_pontos', 'clube_pontos_versao_id', 'pontos_validade_meses') ORDER BY 1")).map((r) => r.c);
const funcoesNovas = async () => (await q<{ f: string }>("SELECT p.oid::regprocedure::text AS f FROM pg_proc p WHERE p.oid::regprocedure::text = ANY($1) ORDER BY 1", [NOVAS])).map((r) => r.f);
/** Ida e volta só do texto da volta, numa transação desfeita no fim (o que a recusa protege não se perde). */
async function voltaRecusada(preparar: string[]) {
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const texto = readFileSync(join(import.meta.dirname, "..", "migracoes", "0094_clube_pontos.down.sql"), "utf8");
  await q("BEGIN");
  try {
    for (const p of preparar) await q(p);
    await expect(q(texto)).rejects.toThrow(/a 0094 não volta/);
  } finally {
    await q("ROLLBACK");
  }
}

describe("migração 0094: pontos do Clube; ida, volta e ida", () => {
  it("a ida cria o extrato e os gatilhos; a volta devolve a exclusão letra por letra; recusada com pontos gravados", { timeout: 120_000 }, async () => {
    expect(await existe()).toBeNull();
    expect(await colunas()).toEqual([]);
    const antes = await funcaoDaExclusao();
    await ida();
    expect(await existe()).toBe("clube_ponto_movimento");
    expect(await colunas()).toEqual(["clube_regras.pontos_validade_meses", "clube_regras_versao.pontos_validade_meses", "loja_pedido.clube_pontos", "loja_pedido.clube_pontos_versao_id"]);
    expect(await funcoesNovas()).toEqual([...NOVAS].sort());
    expect(await funcaoDaExclusao()).not.toBe(antes);
    expect(await funcaoDaExclusao()).toContain("conta_apagada");
    // As funções novas com o caminho de busca fixo, as temporárias por último; nenhuma executa para PUBLIC.
    const cfg = await q<{ f: string; cfg: string[] | null; publico: boolean }>(
      "SELECT p.oid::regprocedure::text AS f, p.proconfig AS cfg, has_function_privilege('public', p.oid, 'EXECUTE') AS publico FROM pg_proc p WHERE p.oid::regprocedure::text = ANY($1)",
      [NOVAS],
    );
    for (const x of cfg) expect([x.f, x.cfg, x.publico]).toEqual([x.f, ["search_path=pg_catalog, public, pg_temp"], false]);
    // Os pedidos e as versões de antes ficam como eram: zero ponto e sem validade.
    expect(await q("SELECT count(*)::int AS n FROM clube_regras_versao WHERE pontos_validade_meses IS NOT NULL")).toEqual([{ n: 0 }]);

    // A volta é recusada com validade nas regras, com um pedido que gravou pontos ou com um movimento.
    await voltaRecusada([
      "SET LOCAL session_replication_role = replica",
      "INSERT INTO clube_regras_versao (ligado, desconto_pb, todas_as_categorias, pontos_por_real, pontos_validade_meses, horarios) SELECT ligado, desconto_pb, true, 1, 12, horarios FROM clube_regras_versao LIMIT 1",
    ]);
    const conta = (await q<{ id: number }>("INSERT INTO cliente_conta DEFAULT VALUES RETURNING id"))[0]!.id;
    // Sem unidade neste banco novo: o pedido gravado com as checagens desligadas, só dentro da transação desfeita.
    await voltaRecusada([
      "SET LOCAL session_replication_role = replica",
      `WITH p AS (INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (1, 'retirada', 'delivery', 'M94', (SELECT id FROM usuario WHERE login = 'sistema.loja_online')) RETURNING id)
        INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, fatura_centavos, clube_pontos, clube_pontos_versao_id)
        SELECT p.id, 'm94-pontos-a', ${conta}, 'retirada', 1000, 0, 0, 1000, 0, 10, (SELECT min(id) FROM clube_regras_versao) FROM p`,
    ]);
    await voltaRecusada([
      "SET LOCAL session_replication_role = replica",
      `INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, por) VALUES (${conta}, 'conta_apagada', -5, (SELECT id FROM usuario WHERE login = 'sistema.loja_online'))`,
    ]);
    // Nada gravado: a volta passa e tira tudo; a exclusão volta ao texto de antes.
    await volta();
    expect(await existe()).toBeNull();
    expect(await colunas()).toEqual([]);
    expect(await funcoesNovas()).toEqual([]);
    expect(await funcaoDaExclusao()).toBe(antes);
    await ida();
    expect(await existe()).toBe("clube_ponto_movimento");
  });
});
