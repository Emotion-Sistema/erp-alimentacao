/**
 * Migração 0084 (o contador externo nunca tem desconto de funcionário; decisões 0062 e 0063, H11), com o executor de
 * verdade (migrar / reverterUltima), num banco só deste arquivo, ao lado do banco de teste (ex.: erp_teste ->
 * erp_m0084_teste), apagado no fim:
 *   - antes (0083): o furo existe: quem só tem o cargo de contador, com a chave "sim", tem o desconto, e a gerência liga;
 *   - ida: o contador com "sim" fica sem o desconto, também com outro cargo (regra estrita, revisão do PR 343); a gerência
 *     não liga a chave de quem tem o cargo de contador, nem com outro cargo; nenhum dado muda (a chave e o histórico
 *     iguais); as permissões e o search_path fixo continuam;
 *   - volta: as duas funções voltam ao texto da 0080, letra por letra, sem mexer em dado;
 *   - ida de novo: o mesmo da primeira ida.
 * As migrações que vieram depois da 0084 são desfeitas no começo e refeitas junto em cada ida. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0084_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
/** As migrações depois da 0084 (da mais nova para a mais antiga), desfeitas no começo. */
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const vale = async (id: number) => (await q<{ v: boolean }>("SELECT funcionario_tem_desconto($1) AS v", [id]))[0]!.v;
/** A chave e o histórico inteiros (o que a migração não pode mudar). */
const dados = async () => ({
  chave: await q("SELECT usuario_id, ligado, origem, mudado_em, mudado_por FROM funcionario_desconto_chave ORDER BY usuario_id"),
  historico: await q("SELECT id, usuario_id, antes, depois, por, em FROM funcionario_desconto_chave_mudanca ORDER BY id"),
});
const FUNCOES = ["funcionario_tem_desconto(integer)", "funcionario_desconto_chave_confere()"];
/** O texto, o search_path, quem executa e se roda como o dono, de cada função mexida. */
const funcoes = async () =>
  q<{ f: string; def: string; config: string[] | null; definer: boolean; app: boolean; worker: boolean; loja: boolean; publico: boolean }>(
    `SELECT f::text AS f, pg_get_functiondef(f) AS def, p.proconfig AS config, p.prosecdef AS definer,
            has_function_privilege('erp_app', f, 'EXECUTE') AS app, has_function_privilege('erp_worker', f, 'EXECUTE') AS worker,
            has_function_privilege('erp_loja', f, 'EXECUTE') AS loja,
            coalesce(EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0), true) AS publico
     FROM unnest($1::regprocedure[]) AS f JOIN pg_proc p ON p.oid = f ORDER BY 1`,
    [FUNCOES],
  );

/** Ida: aplica a 0084 e as que vieram depois dela. */
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0084", ...[...depois].reverse()]);
/** Desfaz as que vieram depois da 0084 e a 0084. */
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  expect(await reverterUltima(URL, calado)).toBe("0084");
};

beforeAll(async () => {
  // Os papéis de sempre (como em papeis.teste.ts), para as permissões da 0080 e da 0084 entrarem.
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
  // Banco novo com TODAS as migrações e, logo, a volta até antes da 0084: fica como um banco que ainda não tinha a 0084.
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0084"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0084").toBe(true);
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

describe("migração 0084: o contador externo sem desconto, ida, volta e ida", () => {
  it("fecha o furo sem mexer em dado; a volta devolve o texto da 0080; a ida de novo fecha outra vez", { timeout: 120_000 }, async () => {
    expect((await q<{ v: string }>("SELECT max(versao) AS v FROM migracao_aplicada"))[0]!.v).toBe("0083");
    // Gente de antes da 0084 (só SQL). O gatilho do primeiro cargo dá a chave do cadastro ("sim", menos o contador).
    const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M84', 'M84') RETURNING id"))[0]!.id;
    const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja M84') RETURNING id", [empresa]))[0]!.id;
    const pessoa = async (login: string, cargos: string[]) => {
      const id = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ($1, $1, NULL) RETURNING id", [login]))[0]!.id;
      for (const cargo of cargos) await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, $2, $3)", [id, cargo, unidade]);
      return id;
    };
    const socio = await pessoa("m84.dono", ["dono"]);
    const contadorSim = await pessoa("m84.contador.sim", ["contador"]);
    const contadorNao = await pessoa("m84.contador.nao", ["contador"]);
    // O padrão vem do PRIMEIRO cargo: caixa ("sim") e depois contador.
    const contadorECaixa = await pessoa("m84.contador.caixa", ["caixa", "contador"]);
    const atendente = await pessoa("m84.atendente", ["atendente"]);
    const ligar = (id: number) => q("UPDATE funcionario_desconto_chave SET ligado = true, origem = 'gerencia', mudado_por = $2 WHERE usuario_id = $1", [id, socio]);
    // O furo, antes da 0084: a gerência liga a chave do contador, e ele passa a ter o desconto.
    await ligar(contadorSim);
    expect(await vale(contadorSim)).toBe(true);
    const fotoDosDados = await dados();
    const fotoDas0080 = await funcoes();
    // O aplicativo e o worker executam todas as funções (decisão 0053); a loja e o PUBLIC, nenhuma destas duas.
    expect(fotoDas0080.map(({ f, app, worker, loja, publico, definer }) => ({ f, app, worker, loja, publico, definer }))).toEqual([
      { f: "funcionario_desconto_chave_confere()", app: true, worker: true, loja: false, publico: false, definer: false },
      { f: "funcionario_tem_desconto(integer)", app: true, worker: true, loja: false, publico: false, definer: false },
    ]);

    /** Depois de cada ida: o contador sem desconto, nenhum dado mudou, as permissões e o search_path iguais. */
    const conferirIda = async () => {
      expect(await vale(contadorSim)).toBe(false);
      expect(await vale(contadorNao)).toBe(false);
      expect(await vale(contadorECaixa)).toBe(false);
      expect(await vale(atendente)).toBe(true);
      expect(await dados()).toEqual(fotoDosDados);
      const agora = await funcoes();
      // Tudo igual, menos o texto (que é o da 0084).
      const semTexto = (l: typeof agora) => l.map(({ f, config, definer, app, worker, loja, publico }) => ({ f, config, definer, app, worker, loja, publico }));
      expect(semTexto(agora)).toEqual(semTexto(fotoDas0080));
      for (const f of agora) expect(f.config, f.f).toEqual(["search_path=pg_catalog, public, pg_temp"]);
      // A gerência não liga a chave de quem tem o cargo de contador, nem com outro cargo; desligar pode (desfeito no fim).
      await expect(ligar(contadorNao)).rejects.toThrow(/O contador externo não tem desconto de funcionário/);
      await q("BEGIN");
      try {
        await q("UPDATE funcionario_desconto_chave SET ligado = false, origem = 'gerencia', mudado_por = $2 WHERE usuario_id = $1", [contadorSim, socio]);
        await q("UPDATE funcionario_desconto_chave SET ligado = false, origem = 'gerencia', mudado_por = $2 WHERE usuario_id = $1", [contadorECaixa, socio]);
        await expect(ligar(contadorECaixa)).rejects.toThrow(/O contador externo não tem desconto de funcionário/);
      } finally {
        await q("ROLLBACK");
      }
      expect(await dados()).toEqual(fotoDosDados);
    };

    await ida();
    await conferirIda();
    // Volta: o texto da 0080, letra por letra, sem mexer em dado (o furo reabre só porque a regra voltou).
    await volta();
    expect(await funcoes()).toEqual(fotoDas0080);
    expect(await dados()).toEqual(fotoDosDados);
    expect(await vale(contadorSim)).toBe(true);
    expect(await vale(contadorECaixa)).toBe(true);
    // Ida de novo.
    await ida();
    await conferirIda();
  });
});
