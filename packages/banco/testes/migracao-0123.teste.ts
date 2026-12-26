/**
 * Migração 0123 (Totem T2b: a senha do dia por unidade; decisão 0066, H60 a H64), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim: as migrações de depois e a própria 0123 voltam antes; ida (as duas tabelas, o gatilho
 * adiado no envio, a função SECURITY DEFINER com caminho de busca fixo e sem PUBLIC, a gestão e o worker só lendo); volta
 * sem dados (nada fica); ida de novo; e volta RECUSADA com uma senha dada. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0123_teste";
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
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN CREATE ROLE erp_totem NOLOGIN; END IF;
    END $$`);
  } finally {
    await base.end();
  }
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0123"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0123").toBe(true);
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
  expect(await migrar(URL, calado)).toEqual(["0123", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};
const tabelas = async () =>
  (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_name IN ('pedido_senha', 'pedido_senha_dia') ORDER BY 1")).map((x) => x.t);
const funcoes = async () =>
  (await q<{ f: string }>("SELECT proname AS f FROM pg_proc WHERE proname LIKE 'pedido\\_senha%' OR proname IN ('loja_pagamento_senha_do_dia', 'totem_senha_do_pedido') ORDER BY 1")).map(
    (x) => x.f,
  );
const gatilho = async () =>
  (await q<{ adiado: boolean; deferivel: boolean }>("SELECT tginitdeferred AS adiado, tgdeferrable AS deferivel FROM pg_trigger WHERE tgname = 'loja_pagamento_senha_do_dia' AND tgrelid = 'loja_pagamento'::regclass"))[0];

describe("migração 0123: a senha do dia; ida, volta, ida e volta recusada com dados", () => {
  it("ida, volta sem dados, ida de novo e volta recusada com uma senha dada", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);

    // 1. Ida.
    await ida();
    expect(await tabelas()).toEqual(["pedido_senha", "pedido_senha_dia"]);
    expect(await funcoes()).toEqual(["loja_pagamento_senha_do_dia", "pedido_senha_dar", "pedido_senha_dia_so_avanca", "totem_senha_do_pedido"]);
    expect(await gatilho()).toEqual({ adiado: true, deferivel: true });
    // As três do banco: SECURITY DEFINER, caminho de busca fixo e nenhuma para PUBLIC.
    const f = await q<{ f: string; definer: boolean; config: string[]; publico: boolean }>(
      `SELECT proname AS f, prosecdef AS definer, proconfig AS config, has_function_privilege('public', oid, 'EXECUTE') AS publico FROM pg_proc
       WHERE proname IN ('pedido_senha_dar', 'loja_pagamento_senha_do_dia', 'totem_senha_do_pedido') ORDER BY 1`,
    );
    for (const x of f) expect(x, x.f).toEqual({ f: x.f, definer: true, config: ["search_path=pg_catalog, public, pg_temp"], publico: false });
    expect(f).toHaveLength(3);
    // A gestão e o worker só leem (as permissões que a implantação aplica, papeis-regras.ts): quem grava é o gatilho. As
    // permissões citam tabelas das migrações de depois: com todas aplicadas, e depois elas voltam de novo.
    await migrar(URL, calado);
    await c.query(PERMISSOES_DAS_TABELAS);
    for (const papel of ["erp_app", "erp_worker"])
      for (const tabela of ["pedido_senha", "pedido_senha_dia"]) {
        const p = (
          await q<{ ler: boolean; inserir: boolean; mudar: boolean }>(
            "SELECT has_table_privilege($1, $2, 'SELECT') AS ler, has_table_privilege($1, $2, 'INSERT') AS inserir, has_table_privilege($1, $2, 'UPDATE') AS mudar",
            [papel, tabela],
          )
        )[0];
        expect(p, `${papel} ${tabela}`).toEqual({ ler: true, inserir: false, mudar: false });
      }
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);

    // 2. Volta sem dados: nada fica.
    expect(await reverterUltima(URL, calado)).toBe("0123");
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    expect(await gatilho()).toBeUndefined();

    // 3. Ida de novo e uma senha dada (dados fictícios): a volta é recusada, e nada muda.
    await ida();
    const u = (
      await q<{ id: number }>(`WITH e AS (INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa Fictícia 0123', 'Fictícia') RETURNING id)
        INSERT INTO unidade (empresa_id, nome) SELECT e.id, 'Unidade Fictícia 0123' FROM e RETURNING id`)
    )[0]!.id;
    const pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia', 'pessoa.ficticia.0123', 'x') RETURNING id"))[0]!.id;
    const p = (await q<{ id: number }>("INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por) VALUES ($1, 'balcao', 'Cliente', 'loja', $2) RETURNING id", [u, pessoa]))[0]!.id;
    await q("INSERT INTO pedido_rodada (pedido_id, numero, estado, criada_por, enviada_por, enviada_em) VALUES ($1, 1, 'enviada', $2, $2, now())", [p, pessoa]);
    // Só o pedido do totem ganha senha pelo gatilho (H60); o balcão enviado, não. O miolo dá a senha a qualquer pedido enviado.
    expect(await q("SELECT numero FROM pedido_senha WHERE pedido_id = $1", [p])).toEqual([]);
    await q("SELECT pedido_senha_dar($1, now())", [p]);
    expect(await q("SELECT numero FROM pedido_senha WHERE pedido_id = $1", [p])).toEqual([{ numero: 1 }]);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0123 não volta/);
    expect(await tabelas()).toEqual(["pedido_senha", "pedido_senha_dia"]);
    expect(await q("SELECT numero FROM pedido_senha WHERE pedido_id = $1", [p])).toEqual([{ numero: 1 }]);
  });
});
