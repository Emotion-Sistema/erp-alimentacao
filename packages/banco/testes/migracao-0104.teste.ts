/**
 * Migração 0104 (E29 parte 2, decisão 0073: o código de confirmação da entrega), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim: ida (as três tabelas, as funções, a trava do Entregue sem código e os gatilhos de "nada
 * muda nem se apaga"); volta (tudo some e o Entregue volta a entrar sem código, como na parte 1); e ida de novo. As regras
 * (o código certo, a trava de 3 erros, a liberação do caixa, o toque repetido) estão em
 * packages/dominio/testes/entregas-codigo.teste.ts. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0104_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0104", ...[...depois].reverse()]);
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  expect(await reverterUltima(URL, calado)).toBe("0104");
};

beforeAll(async () => {
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0104"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0104").toBe(true);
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

const TABELAS = ["entrega_codigo", "entrega_codigo_liberacao", "entrega_codigo_tentativa"];
const FUNCOES = ["entrega_codigo_confere", "entrega_codigo_erros_seguidos", "entrega_codigo_liberacao_confere", "entrega_codigo_tentar", "entrega_evento_codigo_confere", "entrega_na_rua"];
const tabelas = async () =>
  (await q<{ t: string }>("SELECT tablename::text AS t FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY($1) ORDER BY 1", [TABELAS])).map((r) => r.t);
const funcoes = async () => (await q<{ f: string }>("SELECT proname::text AS f FROM pg_proc WHERE proname = ANY($1) ORDER BY 1", [FUNCOES])).map((r) => r.f);
const gatilhos = async () =>
  // Sem o gatilho da 0110 (pagar na entrega) no Entregue: ele chega com a ida até a última migração e é de outra parte.
  (
    await q<{ g: string }>("SELECT tgname::text AS g FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text = ANY($1) AND tgname <> 'entrega_entregue_com_recebimento' ORDER BY 1", [
      [...TABELAS, "entrega_evento"],
    ])
  ).map((r) => r.g);

describe("migração 0104: o código de confirmação da entrega; ida, volta e ida", () => {
  it("a ida cria as tabelas, as funções e a trava do Entregue; nada muda nem se apaga; a volta tira tudo; a ida de novo devolve", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    const antes = await gatilhos();
    expect(antes).not.toContain("entrega_evento_exige_codigo");
    // Dados fictícios: uma entrega na rua, montada antes da 0104 (como uma da parte 1 já em andamento).
    const [emp] = await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M101', 'M101') RETURNING id");
    const [uni] = await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Unidade M101') RETURNING id", [emp!.id]);
    const [moto] = await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m101.moto', 'Motoboy M101', 'x') RETURNING id");
    const [cx] = await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m101.caixa', 'Caixa M101', 'x') RETURNING id");
    await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, 'motoboy', $2)", [moto!.id, uni!.id]);
    const [p] = await q<{ id: number }>("INSERT INTO pedido (unidade_id, tipo, aberto_por) VALUES ($1, 'balcao', $2) RETURNING id", [uni!.id, cx!.id]);
    // O gatilho da 0099 só aceita pedido de entrega da loja online: aqui, direto, desligado só nesta transação de teste.
    await q("BEGIN");
    await q("SET LOCAL session_replication_role = replica");
    const [s] = await q<{ id: number }>("INSERT INTO entrega_saida (unidade_id, motoboy_id, criada_por) VALUES ($1, $2, $3) RETURNING id", [uni!.id, moto!.id, cx!.id]);
    const [e] = await q<{ id: number }>("INSERT INTO entrega (saida_id, pedido_id, ordem, tentativa) VALUES ($1, $2, 1, 1) RETURNING id", [s!.id, p!.id]);
    await q("INSERT INTO entrega_evento (entrega_id, tipo, por) VALUES ($1, 'aceita', $2), ($1, 'saiu', $2)", [e!.id, moto!.id]);
    await q("COMMIT");

    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await funcoes()).toEqual(FUNCOES);
    expect((await gatilhos()).filter((g) => !antes.includes(g))).toEqual([
      "entrega_codigo_confere",
      "entrega_codigo_imutavel",
      "entrega_codigo_liberacao_confere",
      "entrega_codigo_liberacao_imutavel",
      "entrega_codigo_liberacao_sem_truncate",
      "entrega_codigo_sem_truncate",
      "entrega_codigo_tentativa_imutavel",
      "entrega_codigo_tentativa_sem_truncate",
      "entrega_evento_exige_codigo",
    ]);
    // Nenhum papel executa a tentativa pelo PUBLIC.
    expect((await q<{ ok: boolean }>("SELECT has_function_privilege('public', 'entrega_codigo_tentar(integer, bytea, uuid, integer, timestamptz)', 'EXECUTE') AS ok"))[0]!.ok).toBe(false);
    // A entrega que já estava na rua: o Entregue sem código é recusado; com a liberação "sem código" do caixa, entra.
    await expect(q("INSERT INTO entrega_evento (entrega_id, tipo, por) VALUES ($1, 'entregue', $2)", [e!.id, moto!.id])).rejects.toThrow(/sem o código/);
    await q("INSERT INTO entrega_codigo (entrega_id, sal, resumo) VALUES ($1, $2, $3)", [e!.id, Buffer.alloc(16, 1), Buffer.alloc(32, 2)]);
    await expect(q("INSERT INTO entrega_codigo (entrega_id, sal, resumo) VALUES ($1, $2, $3)", [e!.id, Buffer.alloc(15, 1), Buffer.alloc(32, 2)])).rejects.toThrow();
    const tentar = (resumo: Buffer, chave: string) => q<{ acertou: boolean; erros_seguidos: number; repetida: boolean }>("SELECT * FROM entrega_codigo_tentar($1, $2, $3, $4, NULL)", [e!.id, resumo, chave, moto!.id]);
    expect((await tentar(Buffer.alloc(32, 9), "00000000-0000-4000-8000-000000000001"))[0]).toEqual({ acertou: false, erros_seguidos: 1, repetida: false });
    await q("INSERT INTO entrega_codigo_liberacao (entrega_id, tipo, motivo, por) VALUES ($1, 'sem_codigo', 'Cliente confirmou', $2)", [e!.id, cx!.id]);
    await expect(q("UPDATE entrega_codigo SET criado_em = criado_em")).rejects.toThrow(/RC-17/);
    await expect(q("DELETE FROM entrega_codigo_tentativa")).rejects.toThrow(/RC-17/);
    await expect(q("TRUNCATE entrega_codigo_liberacao")).rejects.toThrow(/RC-17/);

    // A volta (destrutiva, só em teste): tudo some e o Entregue volta a entrar sem código (parte 1).
    await volta();
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    expect(await gatilhos()).toEqual(antes);
    await q("INSERT INTO entrega_evento (entrega_id, tipo, por) VALUES ($1, 'entregue', $2)", [e!.id, moto!.id]);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
  });
});
