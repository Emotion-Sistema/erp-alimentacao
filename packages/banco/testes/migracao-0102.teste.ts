/**
 * Migração 0102 (Clube E-MOTION, parte 5a: as alergias no pedido e na cozinha e a cópia dos dados; decisão 0072), com o
 * executor de verdade, num banco só deste arquivo, apagado no fim: ida (a tabela "para quem", a função do alerta, o evento
 * da cópia, as permissões); a volta é RECUSADA com uma escolha gravada ou uma cópia baixada; volta (nada da 0102 fica, o
 * evento volta à lista de antes, a loja volta a só inserir os aceites); e ida de novo. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0102_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0102", ...[...depois].reverse()]);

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
  for (let v = await reverterUltima(URL, calado); v !== "0102"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0102").toBe(true);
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

const existe = async () =>
  (
    await q<{ t: boolean; f: boolean; g: boolean }>(`SELECT to_regclass('public.pedido_item_para_quem') IS NOT NULL AS t,
      to_regprocedure('producao_alertas_de_alergia(bigint[])') IS NOT NULL AS f, to_regprocedure('pedido_item_para_quem_confere()') IS NOT NULL AS g`)
  )[0]!;
const tipoDoEvento = async () => (await q<{ d: string }>("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'cliente_evento_tipo_check'"))[0]!.d;
const lojaLeAceites = async () => (await q<{ ok: boolean }>("SELECT has_table_privilege('erp_loja', 'cliente_aceite', 'SELECT') AS ok"))[0]!.ok;
/** Só no banco de teste, com os gatilhos desligados (as chaves estrangeiras também): uma linha fictícia. */
const semGatilhos = async (texto: string) => {
  await c.query("BEGIN");
  await c.query("SET LOCAL session_replication_role = replica");
  await c.query(texto);
  await c.query("COMMIT");
};

describe("migração 0102: o 'para quem', o alerta e a cópia; ida, volta recusada, volta e ida", () => {
  it("a ida cria tudo com as permissões; a volta é recusada com escolha ou cópia; a volta tira tudo; a ida de novo devolve", { timeout: 120_000 }, async () => {
    expect(await existe()).toEqual({ t: false, f: false, g: false });
    const antes = await tipoDoEvento();
    expect(antes).not.toContain("copia_baixada");

    await ida();
    expect(await existe()).toEqual({ t: true, f: true, g: true });
    expect(await tipoDoEvento()).toContain("copia_baixada");
    const priv = (
      await q<Record<string, boolean>>(`SELECT
        has_table_privilege('erp_loja', 'pedido_item_para_quem', 'INSERT') AS loja_insere,
        has_table_privilege('erp_loja', 'pedido_item_para_quem', 'SELECT') AS loja_le,
        has_table_privilege('erp_loja', 'pedido_item_para_quem', 'UPDATE') AS loja_muda,
        has_table_privilege('erp_loja', 'pedido_item_para_quem', 'DELETE') AS loja_apaga,
        has_table_privilege('erp_app', 'pedido_item_para_quem', 'SELECT') AS app_le,
        has_table_privilege('erp_worker', 'pedido_item_para_quem', 'SELECT') AS worker_le,
        has_function_privilege('erp_worker', 'producao_alertas_de_alergia(bigint[])', 'EXECUTE') AS worker_executa,
        has_function_privilege('erp_loja', 'producao_alertas_de_alergia(bigint[])', 'EXECUTE') AS loja_executa,
        has_table_privilege('erp_loja', 'cliente_aceite', 'SELECT') AS loja_le_aceites`)
    )[0]!;
    expect(priv).toEqual({
      loja_insere: true,
      loja_le: true,
      loja_muda: false,
      loja_apaga: false,
      app_le: false,
      worker_le: false,
      worker_executa: false,
      loja_executa: false,
      loja_le_aceites: true,
    });
    // A função do alerta é estreita (SECURITY DEFINER, caminho de busca fixo) e só de leitura.
    expect((await q<{ d: boolean; v: string; c: string[] }>("SELECT prosecdef AS d, provolatile::text AS v, proconfig AS c FROM pg_proc WHERE oid = 'producao_alertas_de_alergia(bigint[])'::regprocedure"))[0]).toEqual({
      d: true,
      v: "s",
      c: ["search_path=pg_catalog, public, pg_temp"],
    });

    // As migrações que vieram depois (ex.: a 0104, código da entrega) saem antes: a recusa é da volta da 0102 (antes, com outra
    // migração depois, o teste revertia a outra e a recusa nunca era tentada).
    for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
    // A volta é recusada com uma escolha gravada...
    await semGatilhos("INSERT INTO pedido_item_para_quem (pedido_item_id, para) VALUES (999999, 'outra')");
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/escolha "para quem"/);
    await semGatilhos("DELETE FROM pedido_item_para_quem");
    // ... com uma limpeza das escolhas registrada...
    await semGatilhos("INSERT INTO pedido_item_para_quem_limpeza (motivo, linhas) VALUES ('prazo', 1)");
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/limpeza de escolhas/);
    await semGatilhos("DELETE FROM pedido_item_para_quem_limpeza");
    // ... e com uma cópia baixada.
    await semGatilhos("INSERT INTO cliente_evento (conta_id, tipo) VALUES (999999, 'copia_baixada')");
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/cópia dos dados/);
    await semGatilhos("DELETE FROM cliente_evento WHERE tipo = 'copia_baixada'");
    expect(await existe()).toEqual({ t: true, f: true, g: true });

    expect(await reverterUltima(URL, calado)).toBe("0102");
    expect(await existe()).toEqual({ t: false, f: false, g: false });
    expect(await tipoDoEvento()).toBe(antes);
    expect(await lojaLeAceites()).toBe(false);

    await ida();
    expect(await existe()).toEqual({ t: true, f: true, g: true });
    expect(await tipoDoEvento()).toContain("copia_baixada");
  });
});
