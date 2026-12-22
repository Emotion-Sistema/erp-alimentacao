/**
 * Migração 0090 (Clube E-MOTION, parte 1; decisão 0072), com o executor de verdade (migrar / reverterUltima), num banco só
 * deste arquivo, ao lado do banco de teste (ex.: erp_teste -> erp_m0090_teste), apagado no fim:
 *   - ida: a versão 1 das regras é o retrato do que estava em clube_regras (o que a gestão já tinha salvo); as tabelas,
 *     os gatilhos, as funções e as permissões; nenhuma coluna existente muda;
 *   - volta: tudo o que a 0090 pôs sai (as regras de clube_regras ficam como estavam); e a volta é RECUSADA quando já há
 *     versão das regras salva depois da migração ou membro do Clube gravado (o histórico não se perde em silêncio);
 *   - ida de novo: o mesmo da primeira ida.
 * As migrações que vieram depois da 0090 são desfeitas no começo e refeitas junto em cada ida. Só dados fictícios.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0090_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0090", ...[...depois].reverse()]);
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  expect(await reverterUltima(URL, calado)).toBe("0090");
};
const TABELAS = ["clube_membro", "clube_membro_alergia", "clube_membro_dados", "clube_membro_fim", "clube_regras_versao"];
const existem = async () => (await q<{ t: string }>("SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY($1) ORDER BY 1", [TABELAS])).map((r) => r.t);
/** As colunas de loja_pedido, cliente_aceite e cliente_evento, e as regras (o que a volta tem de deixar igual). */
const antes = async () => ({
  colunas: await q("SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_name IN ('loja_pedido', 'cliente_aceite', 'cliente_evento') ORDER BY 1, 2"),
  regras: await q("SELECT ligado, desconto_pb, todas_as_categorias, teto_desconto_centavos, pontos_por_real FROM clube_regras"),
});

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
  for (let v = await reverterUltima(URL, calado); v !== "0090"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0090").toBe(true);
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

describe("migração 0090: membro do Clube e versões das regras, ida, volta e ida", () => {
  it("a versão 1 retrata as regras de antes; a volta tira tudo e é recusada com membro gravado", { timeout: 120_000 }, async () => {
    // Antes da 0090: as regras que a gestão já tinha salvo (ligado, 7,5%, só uma categoria, teto, terça só à tarde).
    await q("UPDATE clube_regras SET ligado = true, desconto_pb = 750, todas_as_categorias = false, teto_desconto_centavos = 900, pontos_por_real = 2");
    const cat = (await q<{ id: number }>("INSERT INTO categoria (nome) VALUES ('Categoria M90') RETURNING id"))[0]!.id;
    await q("INSERT INTO clube_categoria (categoria_id, ativo) VALUES ($1, true)", [cat]);
    await q("UPDATE clube_horario_desconto SET modo = 'janela', inicio = '14:00', fim = '17:00' WHERE dia = 2");
    const semClube = await antes();
    expect(await existem()).toEqual([]);

    await ida();
    expect(await existem()).toEqual(TABELAS);
    const v1 = (await q<{ id: number; ligado: boolean; desconto_pb: number; todas_as_categorias: boolean; categorias: number[]; teto_desconto_centavos: number; pontos_por_real: number; horarios: { dia: number; modo: string; inicio: string | null; fim: string | null }[]; criada_por: number | null }>(
      "SELECT * FROM clube_regras_versao ORDER BY id LIMIT 1",
    ))[0]!;
    expect(v1).toMatchObject({ ligado: true, desconto_pb: 750, todas_as_categorias: false, categorias: [cat], teto_desconto_centavos: 900, pontos_por_real: 2, criada_por: null });
    expect(v1.horarios.find((h) => h.dia === 2)).toEqual({ dia: 2, modo: "janela", inicio: "14:00", fim: "17:00" });
    expect(v1.horarios.find((h) => h.dia === 3)).toEqual({ dia: 3, modo: "todo_horario", inicio: null, fim: null });
    // A vigente: a versão 1, ou (com a 0091 junto, que desliga os pontos quando ninguém salvou) a cópia dela com 0 ponto.
    const vig = (await q<{ id: number; desconto_pb: number; pontos_por_real: number }>("SELECT id, desconto_pb, pontos_por_real FROM clube_regras_versao WHERE id = clube_versao_vigente()"))[0]!;
    expect(vig.id === v1.id || (vig.desconto_pb === 750 && vig.pontos_por_real === 0)).toBe(true);
    // As permissões da loja e do worker.
    const priv = async (papel: string, t: string, a: string) => (await q<{ p: boolean }>("SELECT has_table_privilege($1, $2, $3) AS p", [papel, t, a]))[0]!.p;
    // A gestão não tem NENHUM acesso ao cadastro nem às alergias (revisão do PR 365, rodadas 1 e 2), nem ao número da conta.
    for (const t of ["clube_membro_dados", "clube_membro_alergia"]) {
      for (const a of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect(await priv("erp_app", t, a), `${t} ${a}`).toBe(false);
      expect((await q<{ p: boolean }>("SELECT has_any_column_privilege('erp_app', $1, 'SELECT') AS p", [t]))[0]!.p, t).toBe(false);
    }
    expect(await priv("erp_worker", "clube_membro_dados", "SELECT")).toBe(false);
    // As versões não mudam.
    await expect(q("UPDATE clube_regras_versao SET desconto_pb = 1")).rejects.toThrow(/não pode ser/);

    await volta();
    expect(await existem()).toEqual([]);
    expect(await antes()).toEqual(semClube);
    expect((await q("SELECT 1 FROM pg_proc WHERE proname IN ('clube_versao_vigente', 'clube_membro_ativo', 'loja_pedido_confere_desconto_clube', 'loja_conta_apagar_clube')"))).toEqual([]);

    await ida();
    expect(await existem()).toEqual(TABELAS);
    // Revisão do PR 365, item 6: com uma versão das regras salva depois da migração, a volta é recusada (o histórico das
    // regras se perderia). O texto da volta roda numa transação desfeita no fim (a versão não se apaga).
    const textoDaVolta = readFileSync(join(import.meta.dirname, "..", "migracoes", "0090_clube_membro.down.sql"), "utf8");
    const versoesAntes = (await q<{ n: number }>("SELECT count(*)::int AS n FROM clube_regras_versao"))[0]!.n;
    await q("BEGIN");
    try {
      await q("INSERT INTO clube_regras_versao (ligado, desconto_pb, todas_as_categorias, pontos_por_real, horarios) SELECT ligado, 900, true, 0, horarios FROM clube_regras_versao LIMIT 1");
      await expect(q(textoDaVolta)).rejects.toThrow(/versão das regras do Clube salva depois da 0090/);
    } finally {
      await q("ROLLBACK");
    }
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM clube_regras_versao"))[0]!.n).toBe(versoesAntes);
    // Com um membro gravado, a volta é recusada e nada muda.
    const conta = (await q<{ id: number }>("INSERT INTO cliente_conta DEFAULT VALUES RETURNING id"))[0]!.id;
    await q("INSERT INTO cliente_dados (conta_id, nome, email, telefone) VALUES ($1, 'Cliente M90', 'm90@exemplo.com', '32999990090')", [conta]);
    await q("INSERT INTO clube_membro (conta_id) VALUES ($1)", [conta]);
    for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/membro do Clube gravado/);
    expect(await existem()).toEqual(TABELAS);
    // Deixa o banco com tudo aplicado de novo (as que vieram depois).
    if (depois.length) expect(await migrar(URL, calado)).toEqual([...depois].reverse());
  });
});
