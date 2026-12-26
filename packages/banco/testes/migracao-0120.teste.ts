/**
 * Migração 0120 (totem, PR T2a: pagar antes do preparo; decisão 0066), com o executor de verdade, num banco só deste arquivo,
 * apagado no fim: as migrações de depois voltam antes; a ida cria "vende no totem" (ligado por padrão), o ponto de venda e o
 * totem no pedido do motor (o que já existia fica "online"), as regras do totem e as funções (as de gatilho e as estreitas com
 * caminho de busca fixo, nenhuma para PUBLIC); a volta sem dados tira tudo; ida de novo; com um produto desmarcado do totem,
 * a volta é recusada (RC-17). Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, reverterUltima, urlDoBancoDeTeste } from "../src/index";
import { copiarDoMolde } from "../src/molde-de-teste";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0120_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];
const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;

const FUNCOES = [
  "totem_autor_tecnico()",
  "totem_pedido_confere(integer, integer, integer)",
  "loja_pedido_ponto_confere()",
  "pedido_aberto_pelo_totem()",
  "pedido_rodada_liberacao_do_totem()",
  "totem_rodada_sem_falta()",
  "pedido_pagamento_do_totem()",
  "loja_pagamento_pelo_totem()",
  "pedido_fim_pelo_totem()",
  "pedido_fim_do_totem_confere()",
  "totem_preco_do_item(integer, jsonb)",
  "totem_item_no_preco_da_loja(integer)",
  "pedido_do_totem_tem_loja_pedido()",
  "totem_alvo_proprio(text, bigint)",
  "totem_so_o_proprio()",
  "totem_cobranca(text, integer)",
  "totem_chave_usada(text)",
  "totem_pedidos_na_hora(integer)",
  "totem_cobrancas_abertas()",
  "loja_pedido_link_so_online()",
];
/**
 * As que olham quem grava (o usuário corrente) não podem ser SECURITY DEFINER; as do preço (só leem o cardápio, chamadas de
 * dentro da conferência) também não. As outras são.
 */
const SEM_DEFINER = new Set([
  "loja_pedido_ponto_confere", "pedido_aberto_pelo_totem", "loja_pagamento_pelo_totem", "pedido_fim_pelo_totem", "pedido_do_totem_tem_loja_pedido",
  "totem_so_o_proprio", "totem_preco_do_item", "totem_item_no_preco_da_loja",
]);
/** As que o papel do totem executa direto (as outras só os gatilhos chamam). */
const DO_TOTEM = new Set(["totem_autor_tecnico", "totem_pedido_confere", "totem_alvo_proprio", "totem_cobranca", "totem_chave_usada", "totem_pedidos_na_hora"]);

const existentes = async () =>
  (await q<{ f: string }>("SELECT to_regprocedure(x)::text AS f FROM unnest($1::text[]) x WHERE to_regprocedure(x) IS NOT NULL ORDER BY 1", [FUNCOES])).map((r) => r.f);
const colunas = async () =>
  (
    await q<{ c: string }>(
      `SELECT table_name || '.' || column_name AS c FROM information_schema.columns
       WHERE table_schema = 'public' AND ((table_name = 'produto' AND column_name = 'vende_no_totem') OR (table_name = 'loja_pedido' AND column_name IN ('ponto_de_venda', 'totem_id'))) ORDER BY 1`,
    )
  ).map((r) => r.c);

beforeAll(async () => {
  const base = new pg.Client({ connectionString: URL_TESTE });
  await base.connect();
  try {
    await base.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN CREATE ROLE erp_totem NOLOGIN; END IF;
    END $$`);
  } finally {
    await base.end();
  }
  await copiarDoMolde(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0120"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0120").toBe(true);
    depois.push(v!);
  }
  c = new pg.Client({ connectionString: URL });
  await c.connect();
  // Desfeita só para começar: a ida de novo vem no teste.
  await migrar(URL, calado);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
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

describe("migração 0120 (totem: pagar antes do preparo)", () => {
  it("ida, volta sem dados, ida de novo; com produto desmarcado do totem a volta é recusada", async () => {
    // 1. Ida (aplicada no preparo): colunas, padrões e funções.
    expect(await colunas()).toEqual(["loja_pedido.ponto_de_venda", "loja_pedido.totem_id", "produto.vende_no_totem"]);
    expect((await q<{ d: string }>("SELECT column_default AS d FROM information_schema.columns WHERE table_name = 'produto' AND column_name = 'vende_no_totem'"))[0]!.d).toBe("true");
    expect((await q<{ d: string }>("SELECT column_default AS d FROM information_schema.columns WHERE table_name = 'loja_pedido' AND column_name = 'ponto_de_venda'"))[0]!.d).toBe("'online'::text");
    const fs = await q<{ f: string; definer: boolean; config: string[]; publico: boolean; totem: boolean }>(
      `SELECT p.proname AS f, p.prosecdef AS definer, p.proconfig AS config, has_function_privilege('public', p.oid, 'EXECUTE') AS publico,
         has_function_privilege('erp_totem', p.oid, 'EXECUTE') AS totem
       FROM pg_proc p WHERE p.oid = ANY($1::regprocedure[]) ORDER BY 1`,
      [FUNCOES],
    );
    expect(fs).toHaveLength(FUNCOES.length);
    for (const f of fs) {
      expect(f.config, f.f).toEqual(["search_path=pg_catalog, public, pg_temp"]);
      expect(f.publico, f.f).toBe(false);
      expect(f.definer, f.f).toBe(!SEM_DEFINER.has(f.f));
      expect(f.totem, f.f).toBe(DO_TOTEM.has(f.f));
    }
    // O autor técnico do totem (da 0118) pela função.
    expect((await q<{ nome: string }>("SELECT nome FROM totem_autor_tecnico()")).length).toBe(1);

    // 2. Volta sem dados: nada da 0120 fica.
    expect(await reverterUltima(URL, calado)).toBe("0120");
    expect(await colunas()).toEqual([]);
    expect(await existentes()).toEqual([]);
    expect(
      (await q<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_trigger WHERE tgname IN ('loja_pedido_ponto_confere', 'pedido_aberto_pelo_totem', 'totem_rodada_sem_falta', 'pedido_fim_do_totem_confere', 'totem_so_o_proprio', 'pedido_do_totem_tem_loja_pedido', 'totem_cobrancas_abertas', 'loja_pedido_link_so_online')",
      ))[0]!.n,
    ).toBe(0);

    // 3. Ida de novo; com um produto desmarcado do totem, a volta é recusada e a 0120 continua aplicada.
    expect(await migrar(URL, calado)).toEqual(["0120", ...[...depois].reverse()]);
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    const categoria = (await q<{ id: number }>("INSERT INTO categoria (nome) VALUES ('Categoria 0120') RETURNING id"))[0]!.id;
    await q("INSERT INTO produto (nome, categoria_id, preco_centavos, vende_no_totem) VALUES ('Produto 0120', $1, 1000, false)", [categoria]);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0120 não volta/);
    expect((await q<{ v: string }>("SELECT max(versao) AS v FROM migracao_aplicada WHERE versao <= '0120'"))[0]!.v).toBe("0120");
    expect(await colunas()).toHaveLength(3);
    // Com um pedido do totem gravado (e o produto de volta ao totem), a volta também é recusada (revisão do PR T2a, BAIXO 9).
    // Um pedido do totem de verdade pede totem pareado, pedido e itens; aqui basta a linha (sem os gatilhos, só nesta transação).
    await q("UPDATE produto SET vende_no_totem = true");
    await q("BEGIN");
    await q("SET LOCAL session_replication_role = replica");
    await q(
      "INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id) VALUES (999999, 'totem-chave-da-migracao-0120', 'retirada', 100, 0, 0, 100, 'totem', 999999)",
    );
    await q("COMMIT");
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0120 não volta/);
    expect(await colunas()).toHaveLength(3);
  });
});
