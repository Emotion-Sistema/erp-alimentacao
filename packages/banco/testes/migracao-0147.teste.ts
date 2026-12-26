/**
 * Migração 0147 (a senha do dia também no pedido do app para retirar; decisão 0066, H130 a H137), com o executor de verdade,
 * num banco só deste arquivo, apagado no fim: as migrações de depois voltam antes; ida (o gatilho dá a senha ao totem e ao app
 * para retirar; a função estreita da loja, SECURITY DEFINER com caminho de busca fixo, só para a loja); volta (o gatilho de
 * antes, só do totem; a função da loja sai; as senhas já dadas ficam, RC-17); ida de novo. O comportamento com pedidos de
 * verdade está em packages/dominio/testes/senha-do-app.teste.ts. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima, urlDoBancoDeTeste } from "../src/index";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0147_teste";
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
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site') THEN CREATE ROLE erp_site NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site_orcamento') THEN CREATE ROLE erp_site_orcamento NOLOGIN; END IF;
    END $$`);
  } finally {
    await base.end();
  }
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0147"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0147").toBe(true);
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
  expect(await migrar(URL, calado)).toEqual(["0147", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};
/** O corpo do gatilho da senha, sem espaços repetidos. */
const corpoDoGatilho = async () =>
  (await q<{ s: string }>("SELECT prosrc AS s FROM pg_proc WHERE oid = 'loja_pagamento_senha_do_dia()'::regprocedure"))[0]!.s.replace(/\s+/g, " ");
const funcaoDaLoja = async () =>
  (
    await q<{ definidora: boolean; config: string[]; publico: boolean; loja: boolean; app: boolean; worker: boolean; totem: boolean }>(
      `SELECT prosecdef AS definidora, proconfig AS config, has_function_privilege('public', oid, 'EXECUTE') AS publico,
         has_function_privilege('erp_loja', oid, 'EXECUTE') AS loja, has_function_privilege('erp_app', oid, 'EXECUTE') AS app,
         has_function_privilege('erp_worker', oid, 'EXECUTE') AS worker, has_function_privilege('erp_totem', oid, 'EXECUTE') AS totem
       FROM pg_proc WHERE proname = 'loja_senha_do_pedido'`,
    )
  )[0];
/** O gatilho do pedido do convênio (H133): adiado, no "quitada". */
const gatilhoDoConvenio = async () =>
  (
    await q<{ adiado: boolean; publico: boolean; config: string[] }>(
      `SELECT t.tginitdeferred AS adiado, has_function_privilege('public', t.tgfoid, 'EXECUTE') AS publico, p.proconfig AS config
       FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid WHERE t.tgname = 'pedido_conta_evento_senha_do_dia' AND t.tgrelid = 'pedido_conta_evento'::regclass`,
    )
  )[0];
const gatilho = async () =>
  (await q<{ adiado: boolean; deferivel: boolean }>("SELECT tginitdeferred AS adiado, tgdeferrable AS deferivel FROM pg_trigger WHERE tgname = 'loja_pagamento_senha_do_dia' AND tgrelid = 'loja_pagamento'::regclass"))[0];

describe("migração 0147: a senha do dia no pedido do app", () => {
  it("ida, volta (as senhas dadas ficam) e ida de novo", { timeout: 120_000 }, async () => {
    // Antes: só o totem ganha; a loja não tem função de senha.
    expect(await corpoDoGatilho()).toContain("o.ponto_de_venda = 'totem';");
    expect(await corpoDoGatilho()).not.toContain("receber");
    expect(await funcaoDaLoja()).toBeUndefined();
    expect(await gatilhoDoConvenio()).toBeUndefined();

    // 1. Ida: o totem e o app para retirar (o delivery, não); o mesmo gatilho, adiado; a função estreita só para a loja.
    await ida();
    expect(await corpoDoGatilho()).toContain("(o.ponto_de_venda = 'totem' OR (o.ponto_de_venda = 'online' AND o.receber = 'retirada'))");
    expect(await gatilho()).toEqual({ adiado: true, deferivel: true });
    expect(await gatilhoDoConvenio()).toEqual({ adiado: true, publico: false, config: ["search_path=pg_catalog, public, pg_temp"] });
    expect(await funcaoDaLoja()).toEqual({ definidora: true, config: ["search_path=pg_catalog, public, pg_temp"], publico: false, loja: true, app: false, worker: false, totem: false });

    // Uma senha dada (dados fictícios, pelo miolo): a volta não apaga.
    const u = (
      await q<{ id: number }>(`WITH e AS (INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa Fictícia 0147', 'Fictícia') RETURNING id)
        INSERT INTO unidade (empresa_id, nome) SELECT e.id, 'Unidade Fictícia 0147' FROM e RETURNING id`)
    )[0]!.id;
    const pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia', 'pessoa.ficticia.0147', 'x') RETURNING id"))[0]!.id;
    const p = (await q<{ id: number }>("INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por) VALUES ($1, 'retirada', 'Cliente', 'delivery', $2) RETURNING id", [u, pessoa]))[0]!.id;
    await q("INSERT INTO pedido_rodada (pedido_id, numero, estado, criada_por, enviada_por, enviada_em) VALUES ($1, 1, 'enviada', $2, $2, now())", [p, pessoa]);
    await q("SELECT pedido_senha_dar($1, now())", [p]);
    expect(await q("SELECT numero FROM pedido_senha WHERE pedido_id = $1", [p])).toEqual([{ numero: 1 }]);

    // 2. Volta: o gatilho de antes (só o totem), a função da loja sai, a senha dada fica.
    expect(await reverterUltima(URL, calado)).toBe("0147");
    expect(await corpoDoGatilho()).toContain("o.ponto_de_venda = 'totem';");
    expect(await corpoDoGatilho()).not.toContain("receber");
    expect(await gatilho()).toEqual({ adiado: true, deferivel: true });
    expect(await funcaoDaLoja()).toBeUndefined();
    expect(await gatilhoDoConvenio()).toBeUndefined();
    expect(await q("SELECT numero FROM pedido_senha WHERE pedido_id = $1", [p])).toEqual([{ numero: 1 }]);
    const publico = await q<{ publico: boolean }>("SELECT has_function_privilege('public', 'loja_pagamento_senha_do_dia()'::regprocedure, 'EXECUTE') AS publico");
    expect(publico).toEqual([{ publico: false }]);

    // 3. Ida de novo.
    await ida();
    expect(await corpoDoGatilho()).toContain("o.receber = 'retirada'");
    expect((await funcaoDaLoja())?.loja).toBe(true);
    expect((await gatilhoDoConvenio())?.adiado).toBe(true);
  });
});
