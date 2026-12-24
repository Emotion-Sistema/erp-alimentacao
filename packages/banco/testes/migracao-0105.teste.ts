/**
 * Migração 0105 (E29 parte 3, decisão 0073: a regra de quanto o motoboy recebe e a prestação de contas), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim: ida (as cinco tabelas, os gatilhos de conferência, os adiados da soma e os de "nada muda nem se apaga"); volta
 * (tudo some, nada mais muda); e ida de novo. As regras (soma, diferença com justificativa, idempotência, concorrência) estão em
 * packages/dominio/testes/entregas-prestacao.teste.ts. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0105_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0105", ...[...depois].reverse()]);
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  expect(await reverterUltima(URL, calado)).toBe("0105");
};

beforeAll(async () => {
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0105"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0105").toBe(true);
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


const TABELAS = ["entrega_prestacao", "entrega_prestacao_diaria", "entrega_prestacao_item", "entrega_regra_bairro", "entrega_regra_versao"];
const tabelas = async () =>
  (await q<{ t: string }>("SELECT tablename::text AS t FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY($1::text[]) ORDER BY 1", [TABELAS])).map((r) => r.t);
const funcoes = async () =>
  (
    await q<{ f: string }>(
      "SELECT proname::text AS f FROM pg_proc WHERE proname IN ('entrega_regra_vigente', 'entrega_regra_bairro_confere', 'entrega_regra_versao_completa', 'entrega_prestacao_confere', 'entrega_valor_pela_regra', 'entrega_prestacao_item_confere', 'entrega_prestacao_diaria_confere', 'entrega_prestacao_soma_confere') ORDER BY 1",
    )
  ).map((r) => r.f);
const gatilhos = async () =>
  (await q<{ g: string }>("SELECT tgname::text AS g FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text = ANY($1::text[]) ORDER BY 1", [TABELAS])).map((r) => r.g);

describe("migração 0105: regra do motoboy e prestação de contas; ida, volta e ida", () => {
  it("a ida cria as tabelas, só de inserção, com o dinheiro em inteiros; nada nasce cadastrado (a definir); a volta tira tudo; a ida de novo devolve", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    const colunasDasEntregas = await q("SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_name IN ('entrega', 'entrega_saida', 'entrega_evento') ORDER BY table_name, column_name");
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await funcoes()).toHaveLength(8);
    expect(await gatilhos()).toEqual([
      "entrega_prestacao_confere",
      "entrega_prestacao_diaria_confere",
      "entrega_prestacao_diaria_imutavel",
      "entrega_prestacao_diaria_sem_truncate",
      "entrega_prestacao_diaria_soma",
      "entrega_prestacao_imutavel",
      "entrega_prestacao_item_confere",
      "entrega_prestacao_item_imutavel",
      "entrega_prestacao_item_sem_truncate",
      "entrega_prestacao_item_soma",
      "entrega_prestacao_sem_truncate",
      "entrega_prestacao_soma",
      "entrega_regra_bairro_confere",
      "entrega_regra_bairro_imutavel",
      "entrega_regra_bairro_sem_truncate",
      "entrega_regra_versao_completa",
      "entrega_regra_versao_imutavel",
      "entrega_regra_versao_sem_truncate",
    ]);
    // As tabelas da parte 1 não mudam.
    expect(await q("SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_name IN ('entrega', 'entrega_saida', 'entrega_evento') ORDER BY table_name, column_name")).toEqual(colunasDasEntregas);
    // Nenhum valor nasce cadastrado: a regra começa "a definir" (os sócios cadastram na gestão; H19).
    expect(await q("SELECT count(*)::int AS n FROM entrega_regra_versao")).toEqual([{ n: 0 }]);
    // Dinheiro sempre em inteiros (centavos), nunca float.
    const tipos = await q<{ t: string }>("SELECT DISTINCT data_type AS t FROM information_schema.columns WHERE table_name = ANY($1::text[]) AND column_name LIKE '%centavos'", [TABELAS]);
    expect(tipos).toEqual([{ t: "integer" }]);
    // Dados fictícios: uma versão da regra; nada muda nem se apaga.
    const [emp] = await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M105', 'M105') RETURNING id");
    const [uni] = await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Unidade M105') RETURNING id", [emp!.id]);
    const [socio] = await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m105.socio', 'Sócio M105', 'x') RETURNING id");
    await expect(q("INSERT INTO entrega_regra_versao (unidade_id, formato, diaria_centavos, criada_por) VALUES ($1, 'por_entrega', 100, $2)", [uni!.id, socio!.id])).rejects.toThrow(/entrega_regra_versao_formato/);
    const [v] = await q<{ id: number }>("INSERT INTO entrega_regra_versao (unidade_id, formato, diaria_centavos, criada_por) VALUES ($1, 'diaria', 100, $2) RETURNING id", [uni!.id, socio!.id]);
    expect(await q("SELECT entrega_regra_vigente($1) AS v", [uni!.id])).toEqual([{ v: v!.id }]);
    await expect(q("UPDATE entrega_regra_versao SET diaria_centavos = 200 WHERE id = $1", [v!.id])).rejects.toThrow(/RC-17/);
    await expect(q("DELETE FROM entrega_regra_versao WHERE id = $1", [v!.id])).rejects.toThrow(/RC-17/);
    await expect(q("TRUNCATE entrega_regra_versao CASCADE")).rejects.toThrow(/RC-17/);
    // Prestação sem nenhuma entrega: recusada no fim da transação.
    const [moto] = await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m105.moto', 'Motoboy M105', 'x') RETURNING id");
    await expect(
      q("INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, regra_versao_id, pela_regra_centavos, devido_centavos, chave, fechada_por) VALUES ($1, $2, 'turno', $3, 0, 0, gen_random_uuid(), $4)", [uni!.id, moto!.id, v!.id, socio!.id]),
    ).rejects.toThrow(/sem nenhuma entrega/);
    // Diferença sem justificativa: recusada pela restrição.
    await expect(
      q("INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, regra_versao_id, pela_regra_centavos, diferenca_centavos, devido_centavos, chave, fechada_por) VALUES ($1, $2, 'turno', $3, 0, 100, 100, gen_random_uuid(), $4)", [uni!.id, moto!.id, v!.id, socio!.id]),
    ).rejects.toThrow(/entrega_prestacao_justificativa/);
    // Ninguém fecha a própria prestação (a mesma pessoa com os cargos Motoboy e Caixa).
    await expect(
      q("INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, regra_versao_id, pela_regra_centavos, devido_centavos, chave, fechada_por) VALUES ($1, $2, 'turno', $3, 0, 0, gen_random_uuid(), $2)", [uni!.id, moto!.id, v!.id]),
    ).rejects.toThrow(/entrega_prestacao_nao_a_propria/);

    // A volta (destrutiva, só em teste): tudo some; as entregas da parte 1 continuam.
    await volta();
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    expect(await q("SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_name IN ('entrega', 'entrega_saida', 'entrega_evento') ORDER BY table_name, column_name")).toEqual(colunasDasEntregas);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
  });
});
