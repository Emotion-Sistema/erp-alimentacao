/**
 * Migração 0110 (E29 parte 5, decisão 0073: pagar na entrega), com o executor de verdade, num banco só deste arquivo, apagado no
 * fim: ida (a chave sem a trava da 0068, os limites, as três tabelas só de inserção, a coluna do Pago, os gatilhos); volta
 * recusada com dados (RC-17); volta (tudo some, a trava da 0068 volta e a função da cozinha volta a ser a da 0095); e ida de
 * novo. As regras (chave dos sócios, pedido falso, Pago só do caixa, idempotência, concorrência) estão em
 * packages/dominio/testes/entregas-na-entrega.teste.ts. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0110_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0110", ...[...depois].reverse()]);

beforeAll(async () => {
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0110"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0110").toBe(true);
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

const TABELAS = ["entrega_recebimento", "entrega_recebimento_falta", "entrega_recebimento_forma_diferente", "loja_na_entrega_cancelamento", "loja_na_entrega_liberacao", "loja_pedido_na_entrega"];
const FUNCOES = [
  "entrega_entregue_com_recebimento",
  "entrega_prestacao_item_com_dinheiro",
  "entrega_recebimento_confere",
  "entrega_recebimento_falta_confere",
  "entrega_recebimento_forma_diferente_confere",
  "loja_na_entrega_incidente",
  "loja_na_entrega_liberacao_confere",
  "loja_na_entrega_suspensa",
  "loja_online_config_na_entrega_socio",
  "loja_pagamento_nao_na_entrega",
  "loja_pedido_na_entrega_confere",
  "pedido_conta_quitada_na_entrega",
  "pedido_fim_na_entrega_quem_pediu",
  "pedido_pagamento_na_entrega",
];
/** A conferência dos pontos do Clube (0094), que a 0110 troca e a volta devolve letra por letra (revisão do PR 414, BAIXO 1). */
const dosPontos = async () => (await q<{ d: string }>("SELECT pg_get_functiondef('loja_pedido_confere_pontos_clube'::regproc) AS d"))[0]!.d;
const tabelas = async () =>
  (await q<{ t: string }>("SELECT tablename::text AS t FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY($1::text[]) ORDER BY 1", [TABELAS])).map((r) => r.t);
const funcoes = async () => (await q<{ f: string }>("SELECT proname::text AS f FROM pg_proc WHERE proname = ANY($1::text[]) ORDER BY 1", [FUNCOES])).map((r) => r.f);
const colunas = async () =>
  (
    await q<{ c: string }>(
      "SELECT table_name || '.' || column_name AS c FROM information_schema.columns WHERE (table_name = 'loja_online_config' AND column_name LIKE 'na_entrega%') OR (table_name = 'pedido_pagamento' AND column_name = 'entrega_id') ORDER BY 1",
    )
  ).map((r) => r.c);
const daCozinha = async () => (await q<{ d: string }>("SELECT pg_get_functiondef('loja_rodada_so_com_pagamento'::regproc) AS d"))[0]!.d;
const semGatilhos = async (texto: string, valores: unknown[] = []) => {
  await c.query("BEGIN");
  await c.query("SET LOCAL session_replication_role = replica");
  await c.query(texto, valores);
  await c.query("COMMIT");
};

describe("migração 0110: pagar na entrega; ida, volta recusada com dados, volta e ida", () => {
  it("a ida tira a trava da 0068 e cria tudo só de inserção, em centavos inteiros; a volta é recusada com dados; sem dados devolve a 0095", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    const antesDaCozinha = await daCozinha();
    const antesDosPontos = await dosPontos();
    expect(antesDaCozinha).not.toMatch(/na_entrega/);
    const [emp] = await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M110', 'M110') RETURNING id");
    const [uni] = await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Unidade M110') RETURNING id", [emp!.id]);
    const [u] = await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m110.gerente', 'Gerente M110', 'x') RETURNING id");
    const ligar = (por: number) =>
      q("INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, faixa_minutos, prazo_extra_min, por, pagar_na_entrega) VALUES ($1, true, true, 0, 30, 0, $2, true)", [uni!.id, por]);
    // Antes da 0110, a trava da 0068: ligar é recusado por qualquer um.
    await expect(ligar(u!.id)).rejects.toThrow(/check/i);

    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await funcoes()).toEqual(FUNCOES);
    expect(await colunas()).toEqual(["loja_online_config.na_entrega_maximo_centavos", "loja_online_config.na_entrega_pedidos_antes", "pedido_pagamento.entrega_id"]);
    const g = (await q<{ g: string }>("SELECT tgname::text AS g FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text = ANY($1::text[])", [TABELAS])).map((r) => r.g);
    for (const t of TABELAS) expect(g, t).toEqual(expect.arrayContaining([`${t}_imutavel`, `${t}_sem_truncate`]));
    // Todas as funções com o caminho de busca fixo e sem EXECUTE para PUBLIC.
    expect(await q("SELECT proname::text AS f FROM pg_proc WHERE proname = ANY($1::text[]) AND NOT ('search_path=pg_catalog, public, pg_temp' = ANY(coalesce(proconfig, '{}')))", [FUNCOES])).toEqual([]);
    expect(await q("SELECT proname::text AS f FROM pg_proc WHERE proname = ANY($1::text[]) AND has_function_privilege('public', oid, 'EXECUTE')", [FUNCOES])).toEqual([]);
    // Dinheiro sempre em inteiros (centavos), nunca float.
    expect(await q("SELECT DISTINCT data_type AS t FROM information_schema.columns WHERE table_name = ANY($1::text[]) AND column_name LIKE '%centavos'", [TABELAS])).toEqual([{ t: "integer" }]);
    // A chave nasce desligada; o padrão dos limites (R$ 150,00 e 1 pedido antes).
    expect(await q("SELECT column_name AS c, column_default AS d FROM information_schema.columns WHERE table_name = 'loja_online_config' AND column_name IN ('pagar_na_entrega', 'na_entrega_maximo_centavos', 'na_entrega_pedidos_antes') ORDER BY 1")).toEqual([
      { c: "na_entrega_maximo_centavos", d: "15000" },
      { c: "na_entrega_pedidos_antes", d: "1" },
      { c: "pagar_na_entrega", d: "false" },
    ]);
    expect(await daCozinha()).toMatch(/loja_pedido_na_entrega/);
    expect(await dosPontos()).toMatch(/loja_pedido_na_entrega/);
    // Só um sócio (ou o programador) liga: o gerente não; o sócio sim.
    await expect(ligar(u!.id)).rejects.toThrow(/loja_online_config_na_entrega_socio/);
    const [socio] = await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m110.socio', 'Sócio M110', 'x') RETURNING id");
    await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, 'gerente_geral', $2)", [socio!.id, uni!.id]);
    await ligar(socio!.id);
    await expect(q("UPDATE loja_online_config SET pagar_na_entrega = false")).rejects.toThrow(/RC-17/);

    // As migrações que vieram depois (ex.: a 0111, do Clube) saem antes: a recusa é da volta da 0110 (o mesmo da 0102 e da 0105;
    // sem isto, o teste revertia a outra e a recusa nunca era tentada).
    for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
    // Com a chave ligada em alguma linha, a volta é recusada (o histórico de dinheiro não se perde em silêncio).
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/Volta da 0110 recusada/);
    expect(await tabelas()).toEqual(TABELAS);
    await semGatilhos("DELETE FROM loja_online_config WHERE pagar_na_entrega");

    // A volta (destrutiva, só em teste e sem dados): tudo some, a trava volta e a função da cozinha é a da 0095.
    expect(await reverterUltima(URL, calado)).toBe("0110");
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    expect(await colunas()).toEqual([]);
    expect(await daCozinha()).toBe(antesDaCozinha);
    expect(await dosPontos()).toBe(antesDosPontos);
    await expect(ligar(socio!.id)).rejects.toThrow(/check/i);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
  });
});
