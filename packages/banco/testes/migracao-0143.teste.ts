/**
 * Migração 0143 (LGPD: só o resumo do telefone de quem não recebeu o pagar na entrega; decisão do responsável, opção B, de
 * 26/12/2026), com o executor de verdade, num banco só deste arquivo, apagado no fim: as migrações de depois e a própria 0143
 * voltam antes; os pedidos de antes (um em andamento, um resolvido) entram sem o resumo; a ida cria a tabela, as regras e as
 * funções (SECURITY DEFINER, caminho de busca fixo, nenhuma para PUBLIC, nenhuma para a gestão e o worker; a loja só insere);
 * o pedido em andamento de antes ganha a linha sem resumo, o resolvido não; a volta tira tudo e devolve as funções da 0110 e
 * da 0133 letra por letra; ida de novo; com um resumo de pedido anonimizado, a volta é recusada. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima, urlDoBancoDeTeste } from "../src/index";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0143_teste";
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
  for (let v = await reverterUltima(URL, calado); v !== "0143"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0143").toBe(true);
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

const ida = async () => {
  expect(await migrar(URL, calado)).toEqual(["0143", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};
const NOVAS = [
  "loja_na_entrega_da_conta(integer,bytea)",
  "loja_na_entrega_resolvido(integer)",
  "loja_na_entrega_suspensa(integer,bytea,text)",
  "loja_na_entrega_telefone_conferir(integer)",
  "loja_na_entrega_telefone_gatilho()",
  "loja_na_entrega_telefone_nasce()",
  "loja_na_entrega_telefone_prazo()",
  "loja_na_entrega_telefone_so_resolvido()",
  "loja_na_entrega_telefone_vencido_confere()",
  "loja_na_entrega_telefone_venceu(integer)",
  "loja_na_entrega_telefones_vencer(integer)",
];
const ANTIGAS = ["loja_na_entrega_da_conta(integer)", "loja_na_entrega_suspensa(integer,text)"];
const TROCADAS = ["loja_pedido_na_entrega_confere()", ...ANTIGAS];
const existentes = async (lista: string[]) =>
  (await q<{ f: string }>("SELECT replace(p.oid::regprocedure::text, ', ', ',') AS f FROM pg_proc p WHERE replace(p.oid::regprocedure::text, ', ', ',') = ANY($1)", [lista])).map((x) => x.f).sort();
const definicoes = async () =>
  Object.fromEntries(
    (await q<{ f: string; d: string }>("SELECT replace(p.oid::regprocedure::text, ', ', ',') AS f, pg_get_functiondef(p.oid) AS d FROM pg_proc p WHERE replace(p.oid::regprocedure::text, ', ', ',') = ANY($1)", [TROCADAS])).map((x) => [x.f, x.d]),
  );
const tabela = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_class WHERE relname = 'loja_na_entrega_telefone' AND relkind = 'r'"))[0]!.n === 1;
const gatilhos = async () =>
  (
    await q<{ t: string }>(
      "SELECT tgrelid::regclass::text || '.' || tgname AS t FROM pg_trigger WHERE NOT tgisinternal AND (tgrelid::regclass::text = 'loja_na_entrega_telefone' OR tgfoid::regproc::text LIKE 'loja_na_entrega_telefone%') ORDER BY 1",
    )
  ).map((x) => x.t);

/** Os pedidos de antes da 0143 (os gatilhos desligados nesta transação, como uma cópia de dados): um em andamento, um pago. */
async function pedidosDeAntes(): Promise<{ andando: number; pago: number }> {
  await q("BEGIN");
  try {
    await q("SET LOCAL session_replication_role = replica");
    const u = (await q<{ id: number }>(`WITH e AS (INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa Fictícia 0143', 'Fictícia') RETURNING id)
      INSERT INTO unidade (empresa_id, nome) SELECT e.id, 'Unidade Fictícia 0143' FROM e RETURNING id`))[0]!.id;
    const um = async (letra: string, fim: boolean) => {
      const p = (await q<{ id: number }>("INSERT INTO pedido (unidade_id, tipo, canal, aberto_por, nome) VALUES ($1, 'retirada', 'delivery', 1, 'Rui') RETURNING id", [u]))[0]!.id;
      const o = (await q<{ id: number }>(`INSERT INTO loja_pedido (pedido_id, chave, receber, bairro_id, conta_id, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
        VALUES ($1, repeat($2, 64), 'entrega', 1, 1, 2500, 500, 0, 3000) RETURNING id`, [p, letra]))[0]!.id;
      await q("INSERT INTO loja_pedido_contato (loja_pedido_id, nome, telefone) VALUES ($1, 'Rui', '37999990143')", [o]);
      await q("INSERT INTO loja_pedido_na_entrega (loja_pedido_id, forma, valor_centavos, config_id) VALUES ($1, 'dinheiro', 3000, 1)", [o]);
      if (fim) await q("INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES ($1, 'fechado', 1)", [p]);
      return o;
    };
    const r = { andando: await um("b", false), pago: await um("c", true) };
    await q("COMMIT");
    return r;
  } catch (e) {
    await q("ROLLBACK");
    throw e;
  }
}

describe("migração 0143: só o resumo do telefone do problema do pagar na entrega; ida, volta, ida e volta recusada", () => {
  it("ida (os pedidos de antes sem resumo), as permissões, volta letra por letra, ida de novo e volta recusada com resumo de pedido anonimizado", { timeout: 120_000 }, async () => {
    const antes = await definicoes();
    expect(Object.keys(antes).sort()).toEqual([...TROCADAS].sort());
    expect(await existentes(NOVAS)).toEqual([]);
    expect(await tabela()).toBe(false);
    const deAntes = await pedidosDeAntes();

    // 1. Ida.
    await ida();
    expect(await tabela()).toBe(true);
    expect(await existentes(NOVAS)).toEqual([...NOVAS].sort());
    expect(await existentes(ANTIGAS)).toEqual([]);
    expect(await gatilhos()).toEqual([
      "loja_na_entrega_decisao.loja_na_entrega_decisao_telefone",
      "loja_na_entrega_liberacao.loja_na_entrega_liberacao_telefone",
      "loja_na_entrega_telefone.loja_na_entrega_telefone_conferir",
      "loja_na_entrega_telefone.loja_na_entrega_telefone_imutavel",
      "loja_na_entrega_telefone.loja_na_entrega_telefone_nasce",
      "loja_na_entrega_telefone.loja_na_entrega_telefone_sem_truncate",
      "loja_na_entrega_telefone.loja_na_entrega_telefone_so_resolvido",
      "loja_na_entrega_telefone_vencido.loja_na_entrega_telefone_vencido_confere",
      "pedido_fim.pedido_fim_na_entrega_telefone",
    ]);
    expect((await definicoes())["loja_pedido_na_entrega_confere()"]).toContain("loja_pedido_na_entrega_resumo");
    // Os pedidos de antes: o em andamento ganha a linha sem resumo (vale o telefone em claro enquanto existir); o pago, nada.
    expect(await q("SELECT loja_pedido_id, resumo FROM loja_na_entrega_telefone ORDER BY 1")).toEqual([{ loja_pedido_id: deAntes.andando, resumo: null }]);
    // As funções: SECURITY DEFINER, caminho de busca fixo, nenhuma para PUBLIC; a gestão e o worker não executam as que se
    // chamam; a loja, só a da revisão do carrinho.
    const cfg = await q<{ f: string; definer: boolean; cfg: string[] | null; publico: boolean; app: boolean; worker: boolean; loja: boolean }>(
      `SELECT replace(p.oid::regprocedure::text, ', ', ',') AS f, p.prosecdef AS definer, p.proconfig AS cfg, has_function_privilege('public', p.oid, 'EXECUTE') AS publico,
         has_function_privilege('erp_app', p.oid, 'EXECUTE') AS app, has_function_privilege('erp_worker', p.oid, 'EXECUTE') AS worker,
         has_function_privilege('erp_loja', p.oid, 'EXECUTE') AS loja
       FROM pg_proc p WHERE replace(p.oid::regprocedure::text, ', ', ',') = ANY($1) ORDER BY 1`,
      [NOVAS],
    );
    expect(cfg).toHaveLength(NOVAS.length);
    for (const x of cfg) {
      expect([x.f, x.definer, x.cfg, x.publico], x.f).toEqual([x.f, true, ["search_path=pg_catalog, public, pg_temp"], false]);
      if (!x.f.endsWith("()")) {
        expect([x.f, x.app, x.worker], x.f).toEqual([x.f, false, x.f === "loja_na_entrega_telefones_vencer(integer)"]);
        expect([x.f, x.loja], x.f).toEqual([x.f, x.f === "loja_na_entrega_da_conta(integer,bytea)"]);
      }
    }
    const tab = (papel: string, p: string) => q<{ s: boolean }>(`SELECT has_table_privilege('${papel}', 'loja_na_entrega_telefone', '${p}') AS s`).then((r) => r[0]!.s);
    for (const papel of ["erp_app", "erp_worker", "erp_loja"])
      for (const p of ["SELECT", "UPDATE", "DELETE", "TRUNCATE"]) expect([papel, p, await tab(papel, p)]).toEqual([papel, p, false]);
    expect(await tab("erp_loja", "INSERT")).toBe(true);
    // O registro de prazo (H32): ninguém lê nem grava direto.
    for (const papel of ["erp_app", "erp_worker", "erp_loja"])
      for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE"])
        expect([papel, p, (await q<{ s: boolean }>(`SELECT has_table_privilege('${papel}', 'loja_na_entrega_telefone_vencido', '${p}') AS s`))[0]!.s]).toEqual([papel, p, false]);
    expect(await tab("erp_app", "INSERT")).toBe(false);
    expect(await tab("erp_worker", "INSERT")).toBe(false);

    // 2. Volta (sem resumo de pedido anonimizado): tudo como antes, letra por letra.
    expect(await reverterUltima(URL, calado)).toBe("0143");
    expect(await tabela()).toBe(false);
    expect(await existentes(NOVAS)).toEqual([]);
    expect(await definicoes()).toEqual(antes);
    expect(await gatilhos()).toEqual([]);

    // 3. Ida de novo; um resumo guardado de um pedido já sem o telefone: a volta é recusada e a 0143 fica.
    await ida();
    await q("BEGIN");
    try {
      await q("SET LOCAL session_replication_role = replica");
      await q("DELETE FROM loja_na_entrega_telefone WHERE loja_pedido_id = $1", [deAntes.andando]);
      await q("INSERT INTO loja_na_entrega_telefone (loja_pedido_id, resumo) VALUES ($1, decode(repeat('ab', 32), 'hex'))", [deAntes.andando]);
      await q("UPDATE loja_pedido_contato SET nome = 'Cliente', telefone = NULL, endereco = NULL, anonimizado_em = now() WHERE loja_pedido_id = $1", [deAntes.andando]);
      await q("COMMIT");
    } catch (e) {
      await q("ROLLBACK");
      throw e;
    }
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0143 não volta/);
    expect(await tabela()).toBe(true);
  });
});
