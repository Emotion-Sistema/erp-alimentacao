/**
 * Migração 0106 (Clube E-MOTION, parte 5b: o Clube na mesa e no balcão; decisão 0072), com o executor de verdade, num banco
 * só deste arquivo, apagado no fim: ida (o código, a comanda identificada, as colunas novas do extrato, as funções e as
 * permissões); a volta é RECUSADA com código, comanda identificada ou movimento da comanda; volta (as 4 funções trocadas
 * voltam letra por letra, a regra do extrato e as colunas voltam ao de antes, nada da 0106 fica); e ida de novo. Só dados
 * fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0106_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0106", ...[...depois].reverse()]);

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
  for (let v = await reverterUltima(URL, calado); v !== "0106"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0106").toBe(true);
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

const TROCADAS = ["clube_pontos_lotes(integer)", "clube_ponto_movimento_confere()", "clube_resgate_item_confere()", "producao_alertas_de_alergia(bigint[])", "clube_membro_alergia_limpa_para_quem()"];
const definicoes = async () => Promise.all(TROCADAS.map(async (f) => (await q<{ d: string }>("SELECT pg_get_functiondef($1::regprocedure) AS d", [f]))[0]!.d));
const regraDoExtrato = async () => (await q<{ d: string }>("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'clube_ponto_movimento_forma'"))[0]!.d;
const colunas = async () =>
  (await q<{ c: string }>("SELECT column_name::text AS c FROM information_schema.columns WHERE table_name = 'clube_ponto_movimento' ORDER BY ordinal_position")).map((r) => r.c);
const existe = async () =>
  (
    await q<{ t: boolean; f: boolean }>(`SELECT to_regclass('public.pedido_clube') IS NOT NULL AND to_regclass('public.clube_codigo_comanda') IS NOT NULL AS t,
      to_regprocedure('clube_comanda_identificar(integer, text, integer)') IS NOT NULL AS f`)
  )[0]!;
/** Só no banco de teste, com os gatilhos desligados (as chaves estrangeiras também): uma linha fictícia. */
const semGatilhos = async (texto: string) => {
  await c.query("BEGIN");
  await c.query("SET LOCAL session_replication_role = replica");
  await c.query(texto);
  await c.query("COMMIT");
};

describe("migração 0106: o Clube na comanda; ida, volta recusada, volta letra por letra e ida", () => {
  it("a ida cria tudo; a volta é recusada com dado da comanda; a volta devolve as funções e a regra de antes; a ida de novo", { timeout: 120_000 }, async () => {
    expect(await existe()).toEqual({ t: false, f: false });
    const antes = { defs: await definicoes(), regra: await regraDoExtrato(), colunas: await colunas() };
    const entradaPorConta = async () => (await q<{ d: string | null }>("SELECT pg_get_functiondef(to_regprocedure('clube_entrada_da_conta(integer)')) AS d"))[0]!.d;
    const entradaPelaSessao = async () => (await q<{ ok: boolean }>("SELECT to_regprocedure('clube_entrada_da_sessao(text)') IS NOT NULL AS ok"))[0]!.ok;
    const porContaAntes = await entradaPorConta();
    expect(porContaAntes).not.toBeNull();

    await ida();
    expect(await existe()).toEqual({ t: true, f: true });
    expect(await colunas()).toEqual([...antes.colunas, "conta_evento_id", "pedido_item_id"]);
    // A entrada da cópia pela sessão (revisão do PR 404, rodada 2): a por conta sai; a loja executa só a nova.
    expect([await entradaPorConta(), await entradaPelaSessao()]).toEqual([null, true]);
    expect((await q<{ ok: boolean }>("SELECT has_function_privilege('erp_loja', 'clube_entrada_da_sessao(text)', 'EXECUTE') AS ok"))[0]!.ok).toBe(true);
    const trocadas = await definicoes();
    for (const [i, d] of trocadas.entries()) expect(d, TROCADAS[i]).not.toBe(antes.defs[i]);
    const priv = (
      await q<Record<string, boolean>>(`SELECT
        has_table_privilege('erp_app', 'pedido_clube', 'SELECT') AS app_le,
        has_table_privilege('erp_app', 'pedido_clube', 'INSERT') AS app_insere,
        has_table_privilege('erp_worker', 'pedido_clube', 'SELECT') AS worker_le,
        has_table_privilege('erp_loja', 'clube_codigo_comanda', 'INSERT') AS loja_insere_codigo,
        has_table_privilege('erp_loja', 'clube_codigo_comanda', 'SELECT') AS loja_le_codigo,
        has_table_privilege('erp_app', 'clube_codigo_comanda', 'SELECT') AS app_le_codigo,
        has_function_privilege('erp_loja', 'clube_codigo_comanda_novo(text)', 'EXECUTE') AS loja_pede_codigo,
        has_function_privilege('erp_app', 'clube_codigo_comanda_novo(text)', 'EXECUTE') AS app_pede_codigo,
        has_function_privilege('erp_worker', 'clube_codigos_comanda_limpar()', 'EXECUTE') AS worker_limpa,
        has_function_privilege('erp_app', 'clube_codigos_comanda_limpar()', 'EXECUTE') AS app_limpa,
        has_function_privilege('erp_app', 'clube_comanda_identificar(integer, text, integer)', 'EXECUTE') AS app_identifica,
        has_function_privilege('erp_worker', 'clube_comanda_identificar(integer, text, integer)', 'EXECUTE') AS worker_identifica,
        has_function_privilege('erp_loja', 'clube_comanda_identificar(integer, text, integer)', 'EXECUTE') AS loja_identifica`)
    )[0]!;
    expect(priv).toEqual({
      app_le: true,
      app_insere: false,
      worker_le: false,
      // Revisão do PR 408 (BAIXOS 5 e 6): a loja pede o código só pela função (amarrada à sessão); a gestão não lê os códigos.
      loja_insere_codigo: false,
      loja_le_codigo: false,
      app_le_codigo: false,
      loja_pede_codigo: true,
      app_pede_codigo: false,
      worker_limpa: true,
      app_limpa: false,
      app_identifica: true,
      worker_identifica: false,
      loja_identifica: false,
    });
    // Toda função nova com o caminho de busca fixo.
    expect(
      await q("SELECT p.proname FROM pg_proc p WHERE p.proname LIKE ANY (ARRAY['clube_comanda%', 'clube_pontos_da_comanda', 'clube_ganho_da_comanda', 'caixa_base_sem_servico', 'pedido_%clube%', 'clube_codigo%', 'cliente_conta_fim_apaga_codigos_do_clube', 'clube_ponto_movimento_confere_comanda', 'clube_premios_da_comanda']) AND NOT coalesce('search_path=pg_catalog, public, pg_temp' = ANY (p.proconfig), false)"),
    ).toEqual([]);

    // As migrações de depois desta voltam primeiro (a volta desta é a próxima).
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    // A volta é recusada com um código, com uma comanda identificada e com um movimento da comanda.
    await semGatilhos("INSERT INTO clube_codigo_comanda (conta_id, resumo, expira_em) VALUES (999999, repeat('a', 64), now())");
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/código do Clube ou comanda identificada/);
    await semGatilhos("DELETE FROM clube_codigo_comanda");
    await semGatilhos("INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por) VALUES (999999, 999999, 999999, 999999)");
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/código do Clube ou comanda identificada/);
    await semGatilhos("DELETE FROM pedido_clube");
    await semGatilhos("INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, pedido_item_id, por) VALUES (999999, 'resgate', -1, 999999, 999999)");
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/pontos do Clube da comanda/);
    await semGatilhos("DELETE FROM clube_ponto_movimento");

    expect(await reverterUltima(URL, calado)).toBe("0106");
    expect(await existe()).toEqual({ t: false, f: false });
    expect(await definicoes()).toEqual(antes.defs);
    expect(await regraDoExtrato()).toBe(antes.regra);
    expect(await colunas()).toEqual(antes.colunas);
    expect([await entradaPorConta(), await entradaPelaSessao()]).toEqual([porContaAntes, false]);

    await ida();
    expect(await existe()).toEqual({ t: true, f: true });
    expect(await definicoes()).toEqual(trocadas);
  });
});
