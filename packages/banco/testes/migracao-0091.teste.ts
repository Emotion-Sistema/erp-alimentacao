/**
 * Migração 0091 (Clube E-MOTION, parte 2; decisão 0072), com o executor de verdade, num banco só deste arquivo, apagado
 * no fim: ida (a tabela dos cancelamentos, a versão vigente sem as canceladas, o gatilho com o horário, o padrão de 0
 * ponto por real); volta (as duas funções voltam ao texto da 0090, letra por letra, e o padrão de 1 ponto); a volta é
 * RECUSADA com um cancelamento gravado; e ida de novo. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0091_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0091", ...[...depois].reverse()]);
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  expect(await reverterUltima(URL, calado)).toBe("0091");
};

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
  for (let v = await reverterUltima(URL, calado); v !== "0091"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0091").toBe(true);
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

const FUNCOES = ["clube_versao_vigente()", "loja_pedido_confere_desconto_clube()"];
const funcoes = async () => q<{ f: string; def: string }>("SELECT f::text AS f, pg_get_functiondef(f) AS def FROM unnest($1::regprocedure[]) AS f ORDER BY 1", [FUNCOES]);
const padrao = async () => (await q<{ d: string; p: number }>("SELECT (SELECT column_default FROM information_schema.columns WHERE table_name = 'clube_regras' AND column_name = 'pontos_por_real') AS d, pontos_por_real AS p FROM clube_regras"))[0]!;
/** A versão que vale agora: o autor e os pontos. */
const vigente = async () => (await q<{ id: number; criada_por: number | null; pontos_por_real: number }>("SELECT id, criada_por, pontos_por_real FROM clube_regras_versao WHERE id = clube_versao_vigente()"))[0]!;
const versoes = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM clube_regras_versao"))[0]!.n;
const existe = async () => (await q<{ t: string | null }>("SELECT to_regclass('clube_regras_versao_cancelada')::text AS t"))[0]!.t;

describe("migração 0091: agendar, cancelar, horário no gatilho e pontos desligados; ida, volta e ida", () => {
  it("a volta devolve o texto da 0090; recusada com cancelamento gravado", { timeout: 120_000 }, async () => {
    const da0090 = await funcoes();
    expect(await padrao()).toEqual({ d: "1", p: 1 });
    const v1 = await vigente();
    expect(v1.pontos_por_real).toBe(1);
    expect(await versoes()).toBe(1);
    await ida();
    // Revisão do PR 371, item 3: ninguém salvou as regras, então a VERSÃO vigente também passa a 0 ponto (uma cópia da 1).
    const v2 = await vigente();
    expect(v2).toMatchObject({ criada_por: null, pontos_por_real: 0 });
    expect(v2.id).not.toBe(v1.id);
    expect(await versoes()).toBe(2);
    expect(await existe()).toBe("clube_regras_versao_cancelada");
    expect(await padrao()).toEqual({ d: "0", p: 0 });
    const da0091 = await funcoes();
    expect(da0091.find((f) => f.f.startsWith("loja_pedido"))!.def).toMatch(/fora do horário do desconto/);
    expect(da0091.find((f) => f.f.startsWith("clube_versao"))!.def).toMatch(/clube_regras_versao_cancelada/);
    await volta();
    expect(await existe()).toBeNull();
    expect(await funcoes()).toEqual(da0090);
    expect(await padrao()).toEqual({ d: "1", p: 1 });
    // A volta tira a cópia de 0 ponto (sem pedido nela): fica só a versão 1.
    expect(await versoes()).toBe(1);
    expect((await vigente()).id).toBe(v1.id);
    // Com uma versão salva por uma pessoa (os sócios já mexeram), a ida não cria a cópia: os pontos ficam como os sócios
    // deixaram.
    const u = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Sócio M91b', 'm91.socio.b', NULL) RETURNING id"))[0]!.id;
    await q("INSERT INTO clube_regras_versao (ligado, desconto_pb, todas_as_categorias, pontos_por_real, horarios, criada_por) SELECT ligado, desconto_pb, true, 3, horarios, $1 FROM clube_regras_versao WHERE id = clube_versao_vigente()", [u]);
    await ida();
    expect((await vigente()).pontos_por_real).toBe(3);
    expect(await versoes()).toBe(2);
    expect(await funcoes()).toEqual(da0091);
    // Com um cancelamento gravado, a volta é recusada.
    // (o mesmo sócio de cima)
    const v = (await q<{ id: number }>("INSERT INTO clube_regras_versao (vale_desde, ligado, desconto_pb, todas_as_categorias, pontos_por_real, horarios) SELECT clock_timestamp() + interval '1 day', ligado, 900, true, 0, horarios FROM clube_regras_versao LIMIT 1 RETURNING id"))[0]!.id;
    await q("INSERT INTO clube_regras_versao_cancelada (versao_id, por, motivo) VALUES ($1, $2, 'teste m91')", [v, u]);
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/troca do Clube cancelada/);
    expect(await existe()).toBe("clube_regras_versao_cancelada");
    if (depois.length) expect(await migrar(URL, calado)).toEqual([...depois].reverse());
  });
});
