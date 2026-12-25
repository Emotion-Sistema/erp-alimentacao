/**
 * Migração 0112 (Clube E-MOTION, parte 5e: o Clube no QR da mesa; decisão 0072, H170 a H184), com o executor de verdade, num
 * banco só deste arquivo, apagado no fim: as migrações de depois voltam antes; ida (as 2 tabelas só de inserção, o gatilho do
 * envio, as funções novas com o caminho de busca fixo e sem PUBLIC, as 8 funções trocadas, as chaves dos pontos por conta,
 * as permissões mínimas de cada papel); a volta é RECUSADA com celular ligado ao Clube; volta (as funções voltam letra por
 * letra, as chaves de antes, nada da 0112 fica); e ida de novo. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0112_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;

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
  // As migrações de depois desta voltam primeiro; depois a própria 0112 (a ida do teste a aplica de novo).
  for (let v = await reverterUltima(URL, calado); v !== "0112"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0112").toBe(true);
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

const TROCADAS = [
  "clube_comanda_ganha_pontos_hoje(integer, integer)",
  "clube_pontos_da_comanda(integer)",
  "pedido_conta_evento_pontos_do_clube()",
  "clube_ponto_movimento_confere_comanda(clube_ponto_movimento)",
  "clube_resgate_item_confere()",
  "clube_comanda_para_outra(integer, integer, integer)",
  "producao_alertas_de_alergia(bigint[])",
  "clube_membro_alergia_limpa_para_quem()",
  "clube_resgate_item_comanda_pelo_app()",
];
const NOVAS = [
  "clube_mesa_sessao(text)",
  "clube_dono_do_item(integer)",
  "clube_dono_app_do_item(integer)",
  "clube_premios_do_dono(integer, integer)",
  "pedido_clube_ganha_pontos()",
  "mesa_sessao_clube_hora_do_banco()",
  "clube_mesa_link_do_item(integer)",
  "clube_mesa_acesso_valendo(integer)",
  "clube_mesa_quantidade_do_dono(integer)",
  "pedido_item_limite_do_clube()",
  "clube_conta_em_servico(integer, integer)",
  "clube_mesa_previa(text)",
  "clube_mesa_ligar(text, text)",
  "clube_mesa_da_sessao(text, text)",
  "pedido_rodada_clube_da_mesa()",
  "clube_mesa_descontos_por_conta(integer)",
  "clube_mesa_descontos(integer)",
  "clube_mesa_membros(integer)",
  "clube_mesa_trocar(text, text, integer, integer)",
  "clube_mesa_para_outra(text, text, integer)",
  "pedido_item_para_quem_da_mesa()",
  "clube_ganho_da_comanda_da_conta(integer, integer)",
  "pedido_item_clube_so_pelo_envio()",
];
const TABELAS = ["mesa_sessao_clube", "mesa_sessao_clube_acesso", "mesa_sessao_clube_pontos", "pedido_item_clube", "pedido_item_clube_limite"];
const definicoes = async () => Promise.all(TROCADAS.map(async (f) => (await q<{ d: string }>("SELECT pg_get_functiondef($1::regprocedure) AS d", [f]))[0]!.d));
const tabelas = async () =>
  (await q<{ t: string }>("SELECT c.relname::text AS t FROM pg_class c WHERE c.relname = ANY ($1::text[]) AND c.relkind = 'r' ORDER BY 1", [TABELAS])).map((r) => r.t);
const novas = async () => (await q<{ f: string }>("SELECT to_regprocedure(x)::text AS f FROM unnest($1::text[]) x", [NOVAS])).map((r) => r.f).filter(Boolean);
const chaves = async () =>
  (
    await q<{ d: string }>(
      "SELECT indexdef AS d FROM pg_indexes WHERE tablename = 'clube_ponto_movimento' AND indexname IN ('clube_ponto_um_ganho_da_comanda', 'clube_ponto_um_estorno_da_comanda') ORDER BY indexname",
    )
  ).map((r) => r.d.replace(/^.* USING btree /, ""));
const privilegios = async () =>
  (
    await q<Record<string, boolean>>(`SELECT
      has_table_privilege('erp_app', 'mesa_sessao_clube', 'SELECT') AS app_le_celular,
      has_table_privilege('erp_app', 'mesa_sessao_clube', 'INSERT') AS app_insere_celular,
      has_table_privilege('erp_app', 'pedido_item_clube', 'INSERT') AS app_insere_dono,
      has_table_privilege('erp_worker', 'mesa_sessao_clube', 'SELECT') AS worker_le_celular,
      has_table_privilege('erp_loja', 'mesa_sessao_clube', 'SELECT') AS loja_le_celular,
      has_table_privilege('erp_loja', 'pedido_item_clube', 'SELECT') AS loja_le_dono,
      has_function_privilege('erp_loja', 'clube_mesa_ligar(text, text)', 'EXECUTE') AS loja_liga,
      has_function_privilege('erp_app', 'clube_mesa_ligar(text, text)', 'EXECUTE') AS app_liga,
      has_function_privilege('erp_worker', 'clube_mesa_ligar(text, text)', 'EXECUTE') AS worker_liga,
      has_function_privilege('erp_loja', 'clube_mesa_trocar(text, text, integer, integer)', 'EXECUTE') AS loja_troca,
      has_function_privilege('erp_app', 'clube_mesa_trocar(text, text, integer, integer)', 'EXECUTE') AS app_troca,
      has_function_privilege('erp_loja', 'clube_mesa_para_outra(text, text, integer)', 'EXECUTE') AS loja_para_outra,
      has_function_privilege('erp_app', 'clube_mesa_para_outra(text, text, integer)', 'EXECUTE') AS app_para_outra,
      has_table_privilege('erp_loja', 'mesa_sessao_clube_acesso', 'SELECT') AS loja_le_acesso,
      has_table_privilege('erp_app', 'mesa_sessao_clube_pontos', 'INSERT') AS app_insere_marca,
      has_function_privilege('erp_loja', 'clube_mesa_descontos(integer)', 'EXECUTE') AS loja_descontos,
      has_function_privilege('erp_app', 'clube_mesa_descontos(integer)', 'EXECUTE') AS app_descontos,
      has_function_privilege('erp_app', 'clube_mesa_membros(integer)', 'EXECUTE') AS app_membros,
      has_function_privilege('erp_worker', 'clube_mesa_membros(integer)', 'EXECUTE') AS worker_membros,
      has_function_privilege('erp_app', 'clube_mesa_da_sessao(text, text)', 'EXECUTE') AS app_sessao,
      has_function_privilege('erp_loja', 'clube_mesa_previa(text)', 'EXECUTE') AS loja_previa,
      has_function_privilege('erp_app', 'clube_mesa_previa(text)', 'EXECUTE') AS app_previa,
      has_table_privilege('erp_loja', 'pedido_item_clube_limite', 'SELECT') AS loja_le_limite,
      has_table_privilege('erp_app', 'pedido_item_clube_limite', 'INSERT') AS app_insere_limite,
      EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = ANY ((SELECT array_agg(to_regprocedure(x)) FROM unnest($1::text[]) x)::oid[]) AND a.grantee = 0) AS publico`, [NOVAS])
  )[0]!;
const semGatilhos = async (texto: string) => {
  await c.query("BEGIN");
  await c.query("SET LOCAL session_replication_role = replica");
  await c.query(texto);
  await c.query("COMMIT");
};

describe("migração 0112: o Clube no QR da mesa; ida, volta recusada, volta letra por letra e ida", () => {
  it("a ida cria as tabelas, o gatilho e as funções; a volta é recusada com celular ligado; a volta devolve as funções; a ida de novo", { timeout: 120_000 }, async () => {
    // As de depois (a 0113 do pagar na entrega, PR 421, e as que vierem) voltaram antes da 0112.
    expect(depois).toContain("0113");
    expect(await tabelas()).toEqual([]);
    expect(await novas()).toEqual([]);
    const antes = { defs: await definicoes(), chaves: await chaves() };
    expect(antes.chaves).toEqual(["(conta_evento_id) WHERE (tipo = 'estorno'::text)", "(conta_evento_id) WHERE (tipo = 'ganho'::text)"]);

    expect(await migrar(URL, calado)).toEqual(["0112", ...[...depois].reverse()]);
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    expect(await tabelas()).toEqual(TABELAS);
    expect((await novas()).length).toBe(NOVAS.length);
    const trocadas = await definicoes();
    for (const [i, d] of trocadas.entries()) expect(d, TROCADAS[i]).not.toBe(antes.defs[i]);
    expect(trocadas[0]).toContain("mesa_sessao_clube");
    expect(trocadas[8]).toContain("clube_dono_app_do_item");
    // A marca de pontos decidida pelo banco (revisão do PR 419): na inserção em pedido_clube; a do celular, no primeiro envio
    // (mesa_sessao_clube_pontos, pelo gatilho do envio). A hora do banco no celular e nos acessos; a guarda do "para quem".
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_trigger WHERE tgname IN ('pedido_clube_ganha_pontos', 'mesa_sessao_clube_hora_do_banco', 'mesa_sessao_clube_acesso_hora_do_banco', 'pedido_item_para_quem_da_mesa', 'pedido_item_limite_do_clube') AND NOT tgisinternal"))[0]!.n).toBe(5);
    expect((await q<{ d: string }>("SELECT pg_get_functiondef('pedido_rodada_clube_da_mesa()'::regprocedure) AS d"))[0]!.d).toContain("mesa_sessao_clube_pontos");
    expect(trocadas[1]).toContain("clube_mesa_descontos_por_conta");
    expect(trocadas[4]).toContain("clube_premios_do_dono");
    expect(await chaves()).toEqual(["(conta_evento_id, conta_id) WHERE (tipo = 'estorno'::text)", "(conta_evento_id, conta_id) WHERE (tipo = 'ganho'::text)"]);
    // O gatilho do envio só na passagem para "enviada".
    const g = (await q<{ d: string }>("SELECT pg_get_triggerdef(t.oid) AS d FROM pg_trigger t WHERE t.tgname = 'pedido_rodada_clube_da_mesa'"))[0]!.d;
    expect(g).toContain("AFTER UPDATE OF estado ON public.pedido_rodada");
    expect(g).toContain("(new.estado = 'enviada'::text)");
    // Só de inserção e sem TRUNCATE.
    for (const t of TABELAS)
      expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid = $1::regclass AND tgname LIKE '%so_insercao' OR tgrelid = $1::regclass AND tgname LIKE '%sem_truncate'", [t]))[0]!.n).toBe(2);
    // O caminho de busca fixo em todas as novas e trocadas.
    expect(
      await q(
        "SELECT p.oid::regprocedure::text AS f FROM pg_proc p WHERE p.oid = ANY ((SELECT array_agg(to_regprocedure(x)) FROM unnest($1::text[]) x)::oid[]) AND NOT coalesce('search_path=pg_catalog, public, pg_temp' = ANY (p.proconfig), false)",
        [[...NOVAS, ...TROCADAS]],
      ),
    ).toEqual([]);
    // As permissões mínimas: a gestão só lê e lê os membros; a loja liga, troca e lê os descontos pelas funções, sem ler as
    // tabelas; o worker nada; nenhuma função para PUBLIC.
    expect(await privilegios()).toMatchObject({
      app_le_celular: true,
      app_insere_celular: false,
      app_insere_dono: false,
      worker_le_celular: false,
      loja_le_celular: false,
      loja_le_dono: false,
      loja_liga: true,
      app_liga: false,
      worker_liga: false,
      loja_troca: true,
      app_troca: false,
      loja_para_outra: true,
      app_para_outra: false,
      loja_le_acesso: false,
      app_insere_marca: false,
      loja_descontos: true,
      app_descontos: true,
      app_membros: true,
      worker_membros: false,
      app_sessao: false,
      loja_previa: true,
      app_previa: false,
      loja_le_limite: false,
      app_insere_limite: false,
      publico: false,
    });

    // A volta é recusada com um celular ligado (uma linha fictícia, só no banco de teste).
    await semGatilhos("INSERT INTO mesa_sessao_clube (sessao_id, pedido_id, conta_id) VALUES (999999, 999999, 999999)");
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/celular da mesa ligado/);
    expect(await tabelas()).toEqual(TABELAS);
    await semGatilhos("DELETE FROM mesa_sessao_clube");

    expect(await reverterUltima(URL, calado)).toBe("0112");
    expect(await tabelas()).toEqual([]);
    expect(await novas()).toEqual([]);
    expect(await definicoes()).toEqual(antes.defs);
    expect(await chaves()).toEqual(antes.chaves);
    expect((await q("SELECT 1 FROM pg_trigger WHERE tgname IN ('pedido_rodada_clube_da_mesa', 'pedido_clube_ganha_pontos', 'pedido_item_para_quem_da_mesa', 'pedido_item_limite_do_clube')")).length).toBe(0);

    expect(await migrar(URL, calado)).toEqual(["0112", ...[...depois].reverse()]);
    expect(await definicoes()).toEqual(trocadas);
    expect(await tabelas()).toEqual(TABELAS);
  });
});
