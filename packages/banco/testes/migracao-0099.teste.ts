/**
 * Migração 0099 (E29 parte 1, decisão 0073: saídas, entregas e passos do motoboy), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim: ida (as três tabelas, os gatilhos de conferência e os de "nada muda nem se apaga"); volta
 * (tudo some, nada mais muda); e ida de novo. As regras (ordem dos passos, um motoboy por vez) estão em
 * packages/dominio/testes/entregas.teste.ts. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, reverterUltima, urlDoBancoDeTeste } from "../src/index";
import { copiarDoMolde } from "../src/molde-de-teste";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0099_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0099", ...[...depois].reverse()]);
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  expect(await reverterUltima(URL, calado)).toBe("0099");
};

beforeAll(async () => {
  await copiarDoMolde(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0099"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0099").toBe(true);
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

const tabelas = async () =>
  (await q<{ t: string }>("SELECT tablename::text AS t FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('entrega_saida', 'entrega', 'entrega_evento') ORDER BY 1")).map((r) => r.t);
const funcoes = async () =>
  (await q<{ f: string }>("SELECT proname::text AS f FROM pg_proc WHERE proname IN ('entrega_saida_confere', 'entrega_confere', 'entrega_evento_confere') ORDER BY 1")).map((r) => r.f);
const gatilhos = async () =>
  (
    await q<{ g: string }>(
      // Sem o da migração 0104 (o código da entrega, parte 2), que a ida aplica junto e tem o próprio teste.
      "SELECT tgname::text AS g FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text IN ('entrega_saida', 'entrega', 'entrega_evento') AND tgname NOT IN ('entrega_evento_exige_codigo', 'entrega_entregue_com_recebimento') ORDER BY 1",
    )
  ).map((r) => r.g);

/** A lista dos pedidos de entrega abertos (B2 da 2ª rodada) e os gatilhos dela, que ficam em tabelas que continuam. */
const listaDosAbertos = async () => ({
  tabela: (await q<{ ok: boolean }>("SELECT to_regclass('public.entrega_pedido_aberto') IS NOT NULL AS ok"))[0]!.ok,
  gatilhos: (await q<{ g: string }>("SELECT tgname::text AS g FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('entrega_pedido_abriu', 'entrega_pedido_terminou') ORDER BY 1")).map((r) => r.g),
  funcoes: (await q<{ f: string }>("SELECT proname::text AS f FROM pg_proc WHERE proname IN ('entrega_pedido_abriu', 'entrega_pedido_terminou') ORDER BY 1")).map((r) => r.f),
});

describe("migração 0099: saídas, entregas e passos do motoboy; ida, volta e ida", () => {
  it("a ida cria as tabelas e os gatilhos; nada muda nem se apaga; a volta tira tudo; a ida de novo devolve", { timeout: 120_000 }, async () => {
    // Antes da 0099 não há nada; o pedido do resto do sistema não é tocado.
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    const colunasDoPedido = await q("SELECT column_name, data_type FROM information_schema.columns WHERE table_name IN ('pedido', 'pedido_fim', 'loja_pedido') ORDER BY table_name, column_name");
    expect(await listaDosAbertos()).toEqual({ tabela: false, gatilhos: [], funcoes: [] });
    await ida();
    expect(await listaDosAbertos()).toEqual({ tabela: true, gatilhos: ["entrega_pedido_abriu", "entrega_pedido_terminou"], funcoes: ["entrega_pedido_abriu", "entrega_pedido_terminou"] });
    expect(await tabelas()).toEqual(["entrega", "entrega_evento", "entrega_saida"]);
    expect(await funcoes()).toEqual(["entrega_confere", "entrega_evento_confere", "entrega_saida_confere"]);
    expect(await gatilhos()).toEqual([
      "entrega_confere",
      "entrega_evento_confere",
      "entrega_evento_imutavel",
      "entrega_evento_sem_truncate",
      "entrega_imutavel",
      "entrega_saida_confere",
      "entrega_saida_imutavel",
      "entrega_saida_sem_truncate",
      "entrega_sem_truncate",
    ]);
    // (A ida aplica também as migrações depois da 0099; as colunas que elas acrescentam ficam de fora: clube_presente_id, 0107;
    // ponto_de_venda e totem_id, 0120; corpo_resumo, 0132.)
    expect(
      await q(
        "SELECT column_name, data_type FROM information_schema.columns WHERE table_name IN ('pedido', 'pedido_fim', 'loja_pedido') AND column_name NOT IN ('clube_presente_id', 'ponto_de_venda', 'totem_id', 'corpo_resumo') ORDER BY table_name, column_name",
      ),
    ).toEqual(colunasDoPedido);
    // Dados fictícios: a saída só para quem é motoboy da unidade.
    const [emp] = await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M99', 'M99') RETURNING id");
    const [uni] = await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Unidade M99') RETURNING id", [emp!.id]);
    const [moto] = await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m99.moto', 'Motoboy M99', 'x') RETURNING id");
    const [cx] = await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m99.caixa', 'Caixa M99', 'x') RETURNING id");
    await expect(q("INSERT INTO entrega_saida (unidade_id, motoboy_id, criada_por) VALUES ($1, $2, $3)", [uni!.id, moto!.id, cx!.id])).rejects.toThrow(/não é motoboy/);
    await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, 'motoboy', $2)", [moto!.id, uni!.id]);
    const [s] = await q<{ id: number }>("INSERT INTO entrega_saida (unidade_id, motoboy_id, criada_por) VALUES ($1, $2, $3) RETURNING id", [uni!.id, moto!.id, cx!.id]);
    await expect(q("UPDATE entrega_saida SET criada_em = criada_em WHERE id = $1", [s!.id])).rejects.toThrow(/RC-17/);
    await expect(q("DELETE FROM entrega_saida WHERE id = $1", [s!.id])).rejects.toThrow(/RC-17/);
    await expect(q("TRUNCATE entrega_saida CASCADE")).rejects.toThrow(/RC-17/);
    // Um pedido que não é da loja online não entra numa saída.
    const [p] = await q<{ id: number }>("INSERT INTO pedido (unidade_id, tipo, aberto_por) VALUES ($1, 'balcao', $2) RETURNING id", [uni!.id, cx!.id]);
    await expect(q("INSERT INTO entrega (saida_id, pedido_id, ordem, tentativa) VALUES ($1, $2, 1, 1)", [s!.id, p!.id])).rejects.toThrow(/não é de entrega/);

    // A volta (destrutiva, só em teste): tudo some.
    await volta();
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    expect(await listaDosAbertos()).toEqual({ tabela: false, gatilhos: [], funcoes: [] });
    await ida();
    expect(await tabelas()).toEqual(["entrega", "entrega_evento", "entrega_saida"]);
  });
});
