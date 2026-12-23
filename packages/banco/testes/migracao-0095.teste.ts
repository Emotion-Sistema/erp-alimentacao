/**
 * Migração 0095 (Clube E-MOTION, parte 4: prêmios, troca e presentes; decisão 0072), com o executor de verdade, num banco só deste
 * arquivo, apagado no fim: ida (as versões dos prêmios, os itens de prêmio, a troca no pedido, o valor de referência, os
 * tipos novos do extrato, os gatilhos e as funções); volta (as funções trocadas da 0078, da 0091 e da 0094 voltam letra por
 * letra, e nada da 0095 fica); a volta é RECUSADA com troca, presente, item de prêmio, versão gravada por alguém ou valor de
 * referência; e ida de novo.
 * Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0095_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0095", ...[...depois].reverse()]);
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  expect(await reverterUltima(URL, calado)).toBe("0095");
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
  for (let v = await reverterUltima(URL, calado); v !== "0095"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0095").toBe(true);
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
  "clube_pontos_algum_vencido(integer)",
  "clube_premio_versionar()",
  "clube_premio_vigente(integer)",
  "clube_presentes_dar(integer)",
  "clube_resgate_item_confere()",
  "loja_pagamento_desfaz_resgate()",
  "loja_pagamento_presente_boas_vindas()",
  "loja_pedido_confere_resgate()",
  "loja_pedido_resgata_pontos()",
];
const TROCADAS = [
  "clube_ponto_movimento_confere()",
  "clube_pontos_lotes(integer)",
  "clube_pontos_vencer(integer)",
  "loja_fatura_online_confere(integer,integer,integer,integer,integer)",
  "loja_pedido_cancelamento_tira_pontos()",
  "loja_pedido_confere_desconto_clube()",
  "loja_rodada_so_com_pagamento()",
];
const definicoes = async () =>
  Object.fromEntries((await q<{ f: string; def: string }>("SELECT p.oid::regprocedure::text AS f, pg_get_functiondef(p.oid) AS def FROM pg_proc p WHERE p.oid::regprocedure::text = ANY($1)", [TROCADAS])).map((r) => [r.f, r.def]));
const tabelas = async () =>
  (await q<{ t: string }>("SELECT c.relname::text AS t FROM pg_class c WHERE c.relname IN ('clube_premio_versao', 'clube_resgate_item', 'clube_ponto_referencia') AND c.relkind = 'r' ORDER BY 1")).map((r) => r.t);
const colunas = async () =>
  (
    await q<{ c: string }>(
      "SELECT table_name || '.' || column_name AS c FROM information_schema.columns WHERE (table_name, column_name) IN (('loja_pedido', 'resgate_pontos'), ('loja_pedido', 'resgate_centavos'), ('clube_premio', 'atualizado_por'), ('clube_ponto_movimento', 'presente'), ('clube_ponto_movimento', 'presente_ref')) ORDER BY 1",
    )
  ).map((r) => r.c);
const funcoesNovas = async () => (await q<{ f: string }>("SELECT p.oid::regprocedure::text AS f FROM pg_proc p WHERE p.oid::regprocedure::text = ANY($1) ORDER BY 1", [NOVAS])).map((r) => r.f);
async function voltaRecusada(preparar: string[]) {
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const texto = readFileSync(join(import.meta.dirname, "..", "migracoes", "0095_clube_premios_e_presentes.down.sql"), "utf8");
  await q("BEGIN");
  try {
    for (const p of preparar) await q(p);
    await expect(q(texto)).rejects.toThrow(/a 0095 não volta/);
  } finally {
    await q("ROLLBACK");
  }
}

describe("migração 0095: prêmios, troca e presentes do Clube; ida, volta e ida", () => {
  it("a ida cria as tabelas, as colunas e os gatilhos; a volta devolve as funções letra por letra; recusada com dados", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    expect(await colunas()).toEqual([]);
    // Um prêmio de antes da 0095 vira a versão 1 (sem autor: é da migração).
    await q("INSERT INTO clube_premio (nome, pontos) VALUES ('Prêmio antigo M95', 30)");
    const antes = await definicoes();
    expect(Object.keys(antes).sort()).toEqual([...TROCADAS].sort());
    await ida();
    expect(await tabelas()).toEqual(["clube_ponto_referencia", "clube_premio_versao", "clube_resgate_item"]);
    expect(await colunas()).toEqual(["clube_ponto_movimento.presente", "clube_ponto_movimento.presente_ref", "clube_premio.atualizado_por", "loja_pedido.resgate_centavos", "loja_pedido.resgate_pontos"]);
    expect(await funcoesNovas()).toEqual([...NOVAS].sort());
    const ida1 = await definicoes();
    for (const f of TROCADAS) expect(ida1[f]).not.toBe(antes[f]);
    expect(await q("SELECT v.numero, v.pontos, v.por FROM clube_premio_versao v JOIN clube_premio p ON p.id = v.premio_id WHERE p.nome = 'Prêmio antigo M95'")).toEqual([{ numero: 1, pontos: 30, por: null }]);
    // Novas e trocadas com o caminho de busca fixo; nenhuma executa para PUBLIC.
    const cfg = await q<{ f: string; cfg: string[] | null; publico: boolean }>(
      "SELECT p.oid::regprocedure::text AS f, p.proconfig AS cfg, has_function_privilege('public', p.oid, 'EXECUTE') AS publico FROM pg_proc p WHERE p.oid::regprocedure::text = ANY($1)",
      [[...NOVAS, ...TROCADAS]],
    );
    for (const x of cfg) expect([x.f, x.cfg, x.publico]).toEqual([x.f, ["search_path=pg_catalog, public, pg_temp"], false]);

    const por = "(SELECT id FROM usuario WHERE login = 'sistema.loja_online')";
    const premio = "(SELECT id FROM clube_premio WHERE nome = 'Prêmio antigo M95')";
    // Recusada: valor de referência; versão gravada por alguém; presente; troca; item de prêmio; pedido com troca.
    await voltaRecusada([`INSERT INTO clube_ponto_referencia (valor_centavos, por) VALUES (5, ${por})`]);
    await voltaRecusada([`UPDATE clube_premio SET pontos = 31, atualizado_por = ${por} WHERE id = ${premio}`]);
    const conta = (await q<{ id: number }>("INSERT INTO cliente_conta DEFAULT VALUES RETURNING id"))[0]!.id;
    await voltaRecusada([
      "SET LOCAL session_replication_role = replica",
      `INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por) VALUES (${conta}, 'presente', 5, now(), 'aniversario', '2026', ${por})`,
    ]);
    const pedido = `WITH p AS (INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (1, 'retirada', 'delivery', 'M95', ${por}) RETURNING id)`;
    await voltaRecusada([
      "SET LOCAL session_replication_role = replica",
      `${pedido} INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, fatura_centavos, resgate_pontos, resgate_centavos)
        SELECT p.id, 'm95-troca-a', ${conta}, 'retirada', 1000, 0, 0, 1000, 0, 10, 600 FROM p`,
    ]);
    await voltaRecusada([
      "SET LOCAL session_replication_role = replica",
      `${pedido}, l AS (INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, fatura_centavos)
          SELECT p.id, 'm95-troca-b', ${conta}, 'retirada', 1000, 0, 0, 1000, 0 FROM p RETURNING id)
        INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, por) SELECT ${conta}, 'resgate', -10, l.id, ${por} FROM l`,
    ]);
    // Nada gravado: a volta passa, tira tudo e as funções voltam ao texto de antes.
    await volta();
    expect(await tabelas()).toEqual([]);
    expect(await colunas()).toEqual([]);
    expect(await funcoesNovas()).toEqual([]);
    expect(await definicoes()).toEqual(antes);
    await ida();
    expect(await tabelas()).toEqual(["clube_ponto_referencia", "clube_premio_versao", "clube_resgate_item"]);
  });
});
