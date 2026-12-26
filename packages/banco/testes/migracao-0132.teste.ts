/**
 * Migração 0132 (Portão 3, M2 e M5: o "pago" só pelo provedor; a chave do carrinho só como resumo), com o executor de
 * verdade, num banco só deste arquivo, apagado no fim: a 0132 volta antes; um pedido online gravado ANTES dela (chave em
 * texto) passa ao resumo na ida (o mesmo que o código calcula); a ida cria a coluna do pedido de conferência, o gatilho
 * que recusa o "pago" da loja e do totem, a função do resumo e a coluna do resumo do corpo; com um pedido gravado depois
 * dela, a volta é recusada; só com os de antes, a volta tira tudo (a chave deles fica como resumo); ida de novo. Só dados
 * fictícios.
 */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, reverterUltima, urlDoBancoDeTeste } from "../src/index";
import { copiarDoMolde } from "../src/molde-de-teste";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0132_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];
const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
/** O mesmo resumo que o código grava (resumoDaChaveDoCarrinho, em @erp/dominio). */
const resumo = (chave: string) => createHash("sha256").update(`loja_pedido_chave:${chave}`, "utf8").digest("base64url");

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
  await copiarDoMolde(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0132"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0132").toBe(true);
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
  expect(await migrar(URL, calado)).toEqual(["0132", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};
const coluna = async (tabela: string, nome: string) =>
  (await q<{ n: number }>("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = $1 AND column_name = $2", [tabela, nome]))[0]!.n === 1;
const gatilho = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'loja_pagamento_a_loja_nao_confirma'"))[0]!.n;
const funcaoDoResumo = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'loja_chave_resumo'"))[0]!.n;
/** Um pedido online gravado direto (só no banco de teste: sem as chaves estrangeiras nem os gatilhos, só a linha). */
const gravarPedido = async (chave: string) => {
  await q("BEGIN");
  await q("SET LOCAL session_replication_role = replica");
  await q(
    `INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
     VALUES ((SELECT coalesce(max(pedido_id), 0) + 1000000 FROM loja_pedido), $1, 'retirada', 2500, 0, 0, 2500)`,
    [chave],
  );
  await q("COMMIT");
};
const apagarPedidos = async () => {
  await q("BEGIN");
  await q("SET LOCAL session_replication_role = replica");
  await q("DELETE FROM loja_pedido");
  await q("COMMIT");
};

describe("migração 0132: o pago só pelo provedor e a chave do carrinho só como resumo", () => {
  it("o pedido de antes passa ao resumo; ida, volta recusada com pedido de depois, volta só com os de antes e ida de novo", { timeout: 120_000 }, async () => {
    // 0. Antes: nada da 0132; um pedido online com a chave em texto.
    expect(await coluna("loja_pagamento", "conferir_pedido_em")).toBe(false);
    expect(await coluna("loja_pedido", "corpo_resumo")).toBe(false);
    expect(await gatilho()).toBe(0);
    expect(await funcaoDoResumo()).toBe(0);
    const chave = "chave-de-antes-da-0132-ficticia_ABCxyz";
    await gravarPedido(chave);

    // 1. Ida: a chave em texto vira o resumo (o mesmo do código); a coluna, o gatilho e a função existem.
    await ida();
    const linhas = await q<{ chave: string; sql: string; corpo: string | null }>("SELECT chave, loja_chave_resumo($1) AS sql, corpo_resumo AS corpo FROM loja_pedido", [chave]);
    expect(linhas).toEqual([{ chave: resumo(chave), sql: resumo(chave), corpo: null }]);
    expect(await q("SELECT 1 FROM loja_pedido WHERE chave = $1", [chave])).toEqual([]);
    expect(await coluna("loja_pagamento", "conferir_pedido_em")).toBe(true);
    expect(await coluna("loja_pedido", "corpo_resumo")).toBe(true);
    expect(await gatilho()).toBe(1);
    expect(await funcaoDoResumo()).toBe(1);
    // O "só inserção" do pedido online continua ligado depois da passagem ao resumo.
    await expect(q("UPDATE loja_pedido SET total_centavos = total_centavos")).rejects.toThrow();
    // O carrinho do Clube procura o pedido pelo resumo (a função nova).
    expect((await q<{ src: string }>("SELECT prosrc AS src FROM pg_proc WHERE proname = 'clube_carrinho_guardar'"))[0]!.src).toContain("loja_chave_resumo(p_chave)");
    // Nenhuma função nova para PUBLIC além do resumo (que só calcula).
    expect((await q<{ ok: boolean }>("SELECT has_function_privilege('public', 'loja_pagamento_so_o_provedor_confirma()', 'EXECUTE') AS ok"))[0]!.ok).toBe(false);

    // 2. Com um pedido gravado DEPOIS da 0132 (com o resumo do corpo), a volta é recusada e a 0132 continua aplicada.
    await q("BEGIN");
    await q("SET LOCAL session_replication_role = replica");
    await q(
      `INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, corpo_resumo)
       VALUES (2000000, $1, 'retirada', 2500, 0, 0, 2500, $2)`,
      [resumo("chave-depois-da-0132-ficticia"), resumo("corpo-ficticio")],
    );
    await q("COMMIT");
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0132 não volta/);
    expect(await gatilho()).toBe(1);
    // Um pedido do totem (sem o resumo do corpo, mas com a chave só como resumo): a volta também é recusada.
    await apagarPedidos();
    await q("BEGIN");
    await q("SET LOCAL session_replication_role = replica");
    await q(
      `INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id)
       VALUES (2000001, $1, 'retirada', 2500, 0, 0, 2500, 'totem', 1)`,
      [resumo("chave-do-totem-ficticia")],
    );
    await q("COMMIT");
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0132 não volta/);

    // 3. Só com o pedido de antes (só no banco de teste, o de depois sai), a volta tira tudo; a chave dele fica como resumo.
    await apagarPedidos();
    await gravarPedido("outra-chave-de-antes-ficticia_123");
    await q("BEGIN");
    await q("SET LOCAL session_replication_role = replica");
    await q("UPDATE loja_pedido SET chave = loja_chave_resumo(chave)");
    await q("COMMIT");
    expect(await reverterUltima(URL, calado)).toBe("0132");
    expect(await q<{ chave: string }>("SELECT chave FROM loja_pedido")).toEqual([{ chave: resumo("outra-chave-de-antes-ficticia_123") }]);
    await apagarPedidos();
    expect(await coluna("loja_pagamento", "conferir_pedido_em")).toBe(false);
    expect(await coluna("loja_pedido", "corpo_resumo")).toBe(false);
    expect(await gatilho()).toBe(0);
    expect(await funcaoDoResumo()).toBe(0);
    expect((await q<{ src: string }>("SELECT prosrc AS src FROM pg_proc WHERE proname = 'clube_carrinho_guardar'"))[0]!.src).not.toContain("loja_chave_resumo");
    await ida();
    expect(await gatilho()).toBe(1);
  });
});
