/**
 * Migração 0098 (Clube E-MOTION: as decisões finais do responsável de 24/12/2026; decisão 0072), com o executor de verdade,
 * num banco só deste arquivo, apagado no fim: ida (a troca só na retirada, a cortesia de aniversário pedida, a reconferência
 * ao mudar o endereço ou o telefone, o aceite novo); volta (as 6 funções trocadas voltam letra por letra, o motivo do fim
 * do membro e as permissões voltam ao de antes, nada da 0098 fica); a volta é RECUSADA com uma alteração para conferir, um
 * membro tirado pelo gerente ou uma cortesia pedida; e ida de novo.
 * Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0098_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0098", ...[...depois].reverse()]);
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  expect(await reverterUltima(URL, calado)).toBe("0098");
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
  for (let v = await reverterUltima(URL, calado); v !== "0098"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0098").toBe(true);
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
  "cliente_dados_reconferir_clube()",
  "clube_alteracao_certo(bigint,integer,text)",
  "clube_alteracao_esperando(bigint,integer,text)",
  "clube_alteracao_reconferir(integer,text)",
  "clube_alteracao_tirar(bigint,integer,text)",
  "clube_cortesia_disponivel(integer)",
  "clube_cortesia_pedir(integer)",
  "clube_membro_dados_reconferir()",
  "clube_membro_fim_fecha_alteracoes()",
];
const TROCADAS = [
  "clube_entrada_conferir(integer,text,text,date,text,jsonb,boolean,text[],boolean,text,text,text)",
  "clube_entrada_liberar(bigint,integer,text)",
  "clube_ponto_movimento_confere()",
  "clube_presentes_dar(integer)",
  "clube_versao_do_aceite(text)",
  "loja_pedido_confere_resgate()",
];
const TABELAS = ["clube_alteracao_conferencia", "clube_alteracao_conferencia_conta", "clube_alteracao_decisao"];
const GATILHOS = ["cliente_dados_reconferir_clube", "clube_membro_dados_reconferir", "clube_membro_fim_fecha_alteracoes"];
const definicoes = async () =>
  Object.fromEntries(
    (await q<{ f: string; def: string }>("SELECT p.oid::regprocedure::text AS f, pg_get_functiondef(p.oid) AS def FROM pg_proc p WHERE p.oid::regprocedure::text = ANY($1)", [TROCADAS])).map((r) => [
      r.f.replace(/ /g, ""),
      r.def,
    ]),
  );
const tabelas = async () => (await q<{ t: string }>("SELECT c.relname::text AS t FROM pg_class c WHERE c.relname = ANY($1) AND c.relkind = 'r'", [TABELAS])).map((r) => r.t).sort();
const funcoesNovas = async () => (await q<{ f: string }>("SELECT p.oid::regprocedure::text AS f FROM pg_proc p WHERE replace(p.oid::regprocedure::text, ' ', '') = ANY($1)", [NOVAS])).map((r) => r.f.replace(/ /g, "")).sort();
const gatilhos = async () => (await q<{ t: string }>("SELECT tgname::text AS t FROM pg_trigger WHERE tgname = ANY($1)", [GATILHOS])).map((r) => r.t).sort();
const motivoDoFim = async () => (await q<{ d: string }>("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'clube_membro_fim_motivo_check'"))[0]!.d;
const aceite = async () => (await q<{ v: string }>("SELECT clube_versao_do_aceite('clube') AS v"))[0]!.v;
/** A ida aplica também as migrações depois da 0098: a 0100 (parte 7 do Clube) troca o aceite de novo, para 2026-12-24b. */
const aceiteDaIda = () => (depois.some((v) => v >= "0100") ? "2026-12-24b" : "2026-12-24");
/** Quem executa o presente de aniversário de uma conta e as funções novas da loja. */
const execucao = async () =>
  (
    await q<{ p: string }>(
      `SELECT r.rolname || ':' || f || '=' || has_function_privilege(r.rolname, f, 'EXECUTE') AS p
       FROM pg_roles r, unnest(ARRAY['clube_presente_aniversario(integer)']) f WHERE r.rolname IN ('erp_app', 'erp_worker', 'erp_loja') ORDER BY 1`,
    )
  ).map((x) => x.p);
const comentario = async () => (await q<{ c: string | null }>("SELECT obj_description('clube_presente_aniversario(integer)'::regprocedure, 'pg_proc') AS c"))[0]!.c;
const colunaDoTelefone = async () =>
  (await q<{ n: number }>("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'clube_entrada_conferencia_dados' AND column_name = 'telefone_para_comparar'"))[0]!.n;
async function voltaRecusada(preparar: string[]) {
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const texto = readFileSync(join(import.meta.dirname, "..", "migracoes", "0098_clube_troca_na_loja.down.sql"), "utf8");
  await q("BEGIN");
  try {
    for (const p of preparar) await q(p);
    await expect(q(texto)).rejects.toThrow(/A 0098 não volta/);
  } finally {
    await q("ROLLBACK");
  }
}

describe("migração 0098: troca só na loja, cortesia pedida e a reconferência; ida, volta e ida", () => {
  it("a ida cria e troca; a volta devolve as funções letra por letra; recusada com alteração, membro tirado ou cortesia pedida", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    expect(await gatilhos()).toEqual([]);
    // Como a implantação deixava antes (permissoesDaLoja da 0097): a loja executava o presente de aniversário de uma conta.
    await q("GRANT EXECUTE ON FUNCTION clube_presente_aniversario(integer) TO erp_loja; REVOKE EXECUTE ON FUNCTION clube_presente_aniversario(integer) FROM erp_app, erp_worker");
    const execucaoAntes = await execucao();
    expect(execucaoAntes).toContain("erp_loja:clube_presente_aniversario(integer)=true");
    const antes = await definicoes();
    const motivoAntes = await motivoDoFim();
    expect(Object.keys(antes).sort()).toEqual([...TROCADAS].sort());
    expect(await aceite()).toBe("2026-12-23");
    await ida();
    expect(await tabelas()).toEqual([...TABELAS].sort());
    expect(await funcoesNovas()).toEqual([...NOVAS].sort());
    expect(await gatilhos()).toEqual([...GATILHOS].sort());
    expect(await motivoDoFim()).toContain("gerente");
    expect(await aceite()).toBe(aceiteDaIda());
    const ida1 = await definicoes();
    for (const f of TROCADAS) expect(ida1[f]).not.toBe(antes[f]);
    // As trocas pedidas, e só elas: a recusa da entrega, sem o aniversário automático, a marca da cortesia pedida.
    expect(ida1["loja_pedido_confere_resgate()"]).toContain("premio_so_na_loja");
    expect(ida1["clube_presentes_dar(integer)"]).not.toContain("clube_presente_aniversario");
    for (const f of ["clube_entrada_conferir(integer,text,text,date,text,jsonb,boolean,text[],boolean,text,text,text)", "clube_entrada_liberar(bigint,integer,text)"]) {
      expect(ida1[f]).not.toContain("clube_presente_aniversario");
      expect(ida1[f]!.replace(/\n {2}PERFORM clube_presente_aniversario\([a-z_]+\);/, "")).toBe(ida1[f]);
    }
    // A entrada guarda o telefone do pedido; a liberação refaz a comparação se ele mudou na espera (revisão do PR 398, item 2).
    const [conferir, liberar] = ["clube_entrada_conferir(integer,text,text,date,text,jsonb,boolean,text[],boolean,text,text,text)", "clube_entrada_liberar(bigint,integer,text)"];
    expect(antes[conferir]!.replace(/\n {2}PERFORM clube_presente_aniversario\(p_conta\);/, "").replace("alergenicos, outra)\n", "alergenicos, outra, telefone_para_comparar)\n").replace("ELSE coalesce(p_outra, false) END FROM e", "ELSE coalesce(p_outra, false) END, v_tel FROM e")).toBe(ida1[conferir]);
    expect(ida1[liberar]).toContain("PERFORM clube_alteracao_reconferir(v_conta, 'telefone');");
    expect(ida1["clube_ponto_movimento_confere()"]).toContain("erp.clube_cortesia_pedida");
    expect(await execucao()).toEqual(["erp_app:clube_presente_aniversario(integer)=false", "erp_loja:clube_presente_aniversario(integer)=false", "erp_worker:clube_presente_aniversario(integer)=false"]);
    // A ida anotou quem executava antes (só a loja, neste estado).
    expect(await comentario()).toBe("0098, executavam antes: erp_loja");
    // Novas e trocadas com o caminho de busca fixo; nenhuma executa para PUBLIC.
    const cfg = await q<{ f: string; cfg: string[] | null; publico: boolean }>(
      "SELECT p.oid::regprocedure::text AS f, p.proconfig AS cfg, has_function_privilege('public', p.oid, 'EXECUTE') AS publico FROM pg_proc p WHERE replace(p.oid::regprocedure::text, ' ', '') = ANY($1)",
      [[...NOVAS, ...TROCADAS]],
    );
    expect(cfg).toHaveLength(NOVAS.length + TROCADAS.length);
    for (const x of cfg) expect([x.f, x.cfg, x.publico]).toEqual([x.f, ["search_path=pg_catalog, public, pg_temp"], false]);
    // As alterações: a gestão lê, a loja e o worker não; ninguém grava direto (só os gatilhos).
    const leitura = await q<{ p: string; ler: boolean; gravar: boolean }>(
      `SELECT r.rolname::text AS p, has_table_privilege(r.rolname, 'clube_alteracao_conferencia', 'SELECT') AS ler,
        has_table_privilege(r.rolname, 'clube_alteracao_decisao', 'INSERT') AS gravar FROM pg_roles r WHERE r.rolname IN ('erp_app', 'erp_worker', 'erp_loja') ORDER BY 1`,
    );
    expect(leitura).toEqual([
      { p: "erp_app", ler: true, gravar: false },
      { p: "erp_loja", ler: false, gravar: false },
      { p: "erp_worker", ler: false, gravar: false },
    ]);

    // Recusada: uma alteração para conferir, um membro tirado pelo gerente, ou uma cortesia de aniversário pedida.
    const conta = (await q<{ id: number }>("INSERT INTO cliente_conta DEFAULT VALUES RETURNING id"))[0]!.id;
    await voltaRecusada([`INSERT INTO clube_alteracao_conferencia (conta_id, mudou) VALUES (${conta}, 'endereco')`]);
    await voltaRecusada([
      `INSERT INTO cliente_dados (conta_id, nome, email, telefone) VALUES (${conta}, 'Conta Fictícia', 'ficticia.0098@exemplo.com', '32999990098')`,
      `INSERT INTO clube_membro (conta_id) VALUES (${conta})`,
      `INSERT INTO clube_membro_fim (membro_id, motivo) SELECT id, 'gerente' FROM clube_membro WHERE conta_id = ${conta}`,
    ]);
    await voltaRecusada([
      "SET LOCAL session_replication_role = replica",
      `INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
        VALUES (${conta}, 'presente', 10, now() + interval '1 day', 'aniversario', '2026', coalesce((SELECT id FROM usuario ORDER BY id LIMIT 1), 0))`,
    ]);
    // Nada gravado: a volta passa, tira tudo e as funções voltam ao texto de antes.
    await volta();
    expect(await tabelas()).toEqual([]);
    expect(await funcoesNovas()).toEqual([]);
    expect(await gatilhos()).toEqual([]);
    expect(await definicoes()).toEqual(antes);
    expect(await motivoDoFim()).toBe(motivoAntes);
    expect(await aceite()).toBe("2026-12-23");
    expect(await execucao()).toEqual(execucaoAntes);
    expect(await comentario()).toBeNull();
    expect(await colunaDoTelefone()).toBe(0);
    // Outro estado de antes (revisão do PR 398, item 3): só o aplicativo e o worker executavam (como num banco só de
    // migrações). A ida tira dos três; a volta devolve exatamente a esses dois.
    await q("REVOKE EXECUTE ON FUNCTION clube_presente_aniversario(integer) FROM erp_loja; GRANT EXECUTE ON FUNCTION clube_presente_aniversario(integer) TO erp_app, erp_worker");
    const outroAntes = await execucao();
    expect(outroAntes).toEqual(["erp_app:clube_presente_aniversario(integer)=true", "erp_loja:clube_presente_aniversario(integer)=false", "erp_worker:clube_presente_aniversario(integer)=true"]);
    await ida();
    expect(await comentario()).toBe("0098, executavam antes: erp_app,erp_worker");
    expect((await execucao()).every((x) => x.endsWith("=false"))).toBe(true);
    expect(await colunaDoTelefone()).toBe(1);
    await volta();
    expect(await execucao()).toEqual(outroAntes);
    expect(await comentario()).toBeNull();
    await ida();
    expect(await tabelas()).toEqual([...TABELAS].sort());
    expect(await aceite()).toBe(aceiteDaIda());
  });
});
