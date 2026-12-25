/**
 * Migração 0105 (E29 parte 3, decisão 0073: a regra de quanto o motoboy recebe e a prestação de contas), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim: ida (as seis tabelas, os gatilhos de conferência, os adiados e os de "nada muda nem se apaga"); volta recusada com linhas (RC-17); volta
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


const TABELAS = ["entrega_prestacao", "entrega_prestacao_ajuste", "entrega_prestacao_diaria", "entrega_prestacao_item", "entrega_regra_bairro", "entrega_regra_versao"];
const FUNCOES = [
  "entrega_dia_da_loja",
  "entrega_prestacao_ajuste_confere",
  "entrega_prestacao_confere",
  "entrega_prestacao_diaria_confere",
  "entrega_prestacao_item_confere",
  "entrega_prestacao_soma_confere",
  "entrega_regra_bairro_confere",
  "entrega_regra_da_entrega",
  "entrega_regra_versao_completa",
  "entrega_regra_vigente_em",
  "entrega_valor_pela_regra",
  "entrega_versao_da_diaria",
];
const tabelas = async () =>
  (await q<{ t: string }>("SELECT tablename::text AS t FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY($1::text[]) ORDER BY 1", [TABELAS])).map((r) => r.t);
const funcoes = async () => (await q<{ f: string }>("SELECT proname::text AS f FROM pg_proc WHERE proname = ANY($1::text[]) ORDER BY 1", [FUNCOES])).map((r) => r.f);
const gatilhos = async () =>
  (await q<{ g: string }>("SELECT tgname::text AS g FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text = ANY($1::text[]) ORDER BY 1", [TABELAS])).map((r) => r.g);
/** Só no banco de teste, com os gatilhos desligados: tira as linhas fictícias para a volta passar. */
const semGatilhos = async (texto: string) => {
  await c.query("BEGIN");
  await c.query("SET LOCAL session_replication_role = replica");
  await c.query(texto);
  await c.query("COMMIT");
};

describe("migração 0105: regra do motoboy, prestação de contas e ajustes; ida, volta recusada com dados, volta e ida", () => {
  it("a ida cria as tabelas, só de inserção, com o dinheiro em inteiros; nada nasce cadastrado; a volta é recusada com linhas; sem linhas tira tudo", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    const colunasDasEntregas = await q("SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_name IN ('entrega', 'entrega_saida', 'entrega_evento') ORDER BY table_name, column_name");
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await funcoes()).toEqual(FUNCOES);
    const g = await gatilhos();
    for (const t of TABELAS) expect(g, t).toEqual(expect.arrayContaining([`${t}_imutavel`, `${t}_sem_truncate`]));
    expect(g).toEqual(expect.arrayContaining(["entrega_prestacao_item_confere", "entrega_prestacao_soma", "entrega_prestacao_ajuste_confere", "entrega_regra_versao_completa"]));
    // Todas as funções com o caminho de busca fixo.
    expect(await q("SELECT proname::text AS f FROM pg_proc WHERE proname = ANY($1::text[]) AND NOT ('search_path=pg_catalog, public, pg_temp' = ANY(coalesce(proconfig, '{}')))", [FUNCOES])).toEqual([]);
    // As tabelas da parte 1 não mudam.
    expect(await q("SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_name IN ('entrega', 'entrega_saida', 'entrega_evento') ORDER BY table_name, column_name")).toEqual(colunasDasEntregas);
    // Nenhum valor nasce cadastrado: a regra começa "a definir" (os sócios cadastram na gestão; H19).
    expect(await q("SELECT count(*)::int AS n FROM entrega_regra_versao")).toEqual([{ n: 0 }]);
    // Dinheiro sempre em inteiros (centavos), nunca float.
    expect(await q("SELECT DISTINCT data_type AS t FROM information_schema.columns WHERE table_name = ANY($1::text[]) AND column_name LIKE '%centavos'", [TABELAS])).toEqual([{ t: "integer" }]);
    // Dados fictícios: uma versão da regra; nada muda nem se apaga.
    const [emp] = await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M105', 'M105') RETURNING id");
    const [uni] = await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Unidade M105') RETURNING id", [emp!.id]);
    const [socio] = await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m105.socio', 'Sócio M105', 'x') RETURNING id");
    await expect(q("INSERT INTO entrega_regra_versao (unidade_id, formato, diaria_centavos, criada_por) VALUES ($1, 'por_entrega', 100, $2)", [uni!.id, socio!.id])).rejects.toThrow(/entrega_regra_versao_formato/);
    const [v] = await q<{ id: number }>("INSERT INTO entrega_regra_versao (unidade_id, formato, diaria_centavos, criada_por) VALUES ($1, 'diaria', 100, $2) RETURNING id", [uni!.id, socio!.id]);
    expect(await q("SELECT entrega_regra_vigente_em($1, now()) AS v", [uni!.id])).toEqual([{ v: v!.id }]);
    expect(await q("SELECT entrega_regra_vigente_em($1, now() - interval '1 day') AS v", [uni!.id])).toEqual([{ v: null }]);
    await expect(q("UPDATE entrega_regra_versao SET diaria_centavos = 200 WHERE id = $1", [v!.id])).rejects.toThrow(/RC-17/);
    await expect(q("DELETE FROM entrega_regra_versao WHERE id = $1", [v!.id])).rejects.toThrow(/RC-17/);
    await expect(q("TRUNCATE entrega_regra_versao CASCADE")).rejects.toThrow(/RC-17/);
    // Prestação sem nenhuma entrega: recusada no fim da transação; a própria: recusada pela restrição.
    const [moto] = await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m105.moto', 'Motoboy M105', 'x') RETURNING id");
    await expect(q("INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, chave, fechada_por) VALUES ($1, $2, 'turno', gen_random_uuid(), $3)", [uni!.id, moto!.id, socio!.id])).rejects.toThrow(/sem nenhuma entrega/);
    await expect(q("INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, chave, fechada_por) VALUES ($1, $2, 'turno', gen_random_uuid(), $2)", [uni!.id, moto!.id])).rejects.toThrow(/entrega_prestacao_nao_a_propria/);

    // As migrações que vieram depois (ex.: a 0110, pagar na entrega) saem antes: a recusa é da volta da 0105 (com outra migração
    // depois, o teste revertia a outra e a recusa nunca era tentada; o mesmo da 0102).
    for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
    // B6: com uma versão da regra gravada, a volta é recusada (o histórico de dinheiro não se perde em silêncio).
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/Volta da 0105 recusada/);
    expect(await tabelas()).toEqual(TABELAS);
    await semGatilhos("DELETE FROM entrega_regra_versao");

    // A volta (destrutiva, só em teste e sem linhas): tudo some; as entregas da parte 1 continuam.
    expect(await reverterUltima(URL, calado)).toBe("0105");
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    expect(await q("SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_name IN ('entrega', 'entrega_saida', 'entrega_evento') ORDER BY table_name, column_name")).toEqual(colunasDasEntregas);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
  });
});
