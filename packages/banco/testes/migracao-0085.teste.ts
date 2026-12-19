/**
 * Migração 0085 (sangria cega até a recontagem; decisão 0069), com o executor de verdade (migrar / reverterUltima), num
 * banco só deste arquivo, ao lado do banco de teste (ex.: erp_teste -> erp_m0085_teste), apagado no fim:
 *   - ida: a tabela de quem viu o valor, as regras `caixa_sessao_anterior`, `caixa_sessao_seguinte`, `caixa_cadeia_limite`,
 *     `caixa_passa_adiante`, `caixa_passa_adiante_sem_conferencia`, `caixa_envelope_esperando`, `caixa_ve_tudo`,
 *     `caixa_cadeia_atras`, `caixa_cadeia_atras_corte`, `caixa_cadeia_frente`, `caixa_esperam_atras`,
 *     `caixa_esperam_frente`, `caixa_motivo_cego`,
 *     `caixa_cego` e `caixa_conhece_o_envelope` (o aplicativo e o worker executam; PUBLIC não), os dois índices delas
 *     (rodada 5) e as duas regras novas (recontagem e conferência);
 *   - volta: as duas regras voltam ao texto da 0048 e da 0049, letra por letra; as funções e os índices novos saem; quem viu
 *     o valor fica na tabela de arquivo (nada se apaga, RC-17);
 *   - ida de novo: o mesmo da primeira ida, e quem viu volta do arquivo para a tabela;
 *   - segunda volta e terceira ida: sem erro, e nada se perde.
 * O comportamento (quem reconta, quando a conferência sai) está em packages/dominio/testes/sangria-cega.teste.ts.
 * As migrações que vieram depois da 0085 são desfeitas no começo e refeitas junto em cada ida. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0085_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const REGRAS = ["caixa_envelope_recontagem_regra()", "caixa_conferencia_outro()"];
const NOVAS = [
  "caixa_sessao_anterior(integer)",
  "caixa_sessao_seguinte(integer)",
  "caixa_cadeia_limite()",
  "caixa_passa_adiante(integer)",
  "caixa_passa_adiante_sem_conferencia(integer)",
  "caixa_envelope_esperando(integer)",
  "caixa_ve_tudo(integer, integer)",
  "caixa_cadeia_atras(integer)",
  "caixa_cadeia_atras_corte(integer)",
  "caixa_cadeia_frente(integer)",
  "caixa_esperam_atras(integer)",
  "caixa_esperam_frente(integer)",
  "caixa_motivo_cego(integer)",
  "caixa_cego(integer)",
  "caixa_conhece_o_envelope(integer, integer)",
];
const regras = async () => q<{ f: string; def: string }>("SELECT f::text AS f, pg_get_functiondef(f) AS def FROM unnest($1::regprocedure[]) AS f ORDER BY 1", [REGRAS]);
const INDICES = ["caixa_sessao_terminal_abertura", "caixa_envelope_sessao"];
const existe = async (nome: string) => (await q<{ t: string | null }>("SELECT to_regclass($1)::text AS t", [nome]))[0]!.t !== null;

const ida = async () => expect(await migrar(URL, calado)).toEqual(["0085", ...[...depois].reverse()]);
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  expect(await reverterUltima(URL, calado)).toBe("0085");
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
  for (let v = await reverterUltima(URL, calado); v !== "0085"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0085").toBe(true);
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

describe("migração 0085: sangria cega até a recontagem, ida, volta e ida", () => {
  it("cria o que é novo, a volta devolve as regras de antes letra por letra e guarda quem viu, a ida de novo refaz", { timeout: 120_000 }, async () => {
    expect((await q<{ v: string }>("SELECT max(versao) AS v FROM migracao_aplicada"))[0]!.v).toBe("0084");
    const antes = await regras();
    expect(await existe("caixa_autorizacao_visto")).toBe(false);

    const conferirIda = async () => {
      expect(await existe("caixa_autorizacao_visto")).toBe(true);
      for (const i of INDICES) expect(await existe(i), i).toBe(true);
      const funcoes = await q<{ f: string; app: boolean; worker: boolean; loja: boolean; publico: boolean; config: string[] }>(
        `SELECT f::text AS f, has_function_privilege('erp_app', f, 'EXECUTE') AS app, has_function_privilege('erp_worker', f, 'EXECUTE') AS worker,
           has_function_privilege('erp_loja', f, 'EXECUTE') AS loja,
           coalesce(EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0), true) AS publico, p.proconfig AS config
         FROM unnest($1::regprocedure[]) AS f JOIN pg_proc p ON p.oid = f ORDER BY 1`,
        [NOVAS],
      );
      expect(funcoes).toHaveLength(NOVAS.length);
      for (const f of funcoes)
        expect(f, f.f).toMatchObject({ app: true, worker: true, loja: false, publico: false, config: ["search_path=pg_catalog, public, pg_temp"] });
      const novas = await regras();
      expect(novas.find((x) => x.f === "caixa_envelope_recontagem_regra()")!.def).toMatch(/caixa_conhece_o_envelope/);
      // A conferência espera o caixa deixar de estar cego; o sócio passa só quando o seguinte segura (H12).
      expect(novas.find((x) => x.f === "caixa_conferencia_outro()")!.def).toMatch(/caixa_motivo_cego[\s\S]*seguinte_aberto[\s\S]*caixa_ve_tudo/);
      // As duas regras (gatilhos) com o search_path fixo.
      const config = await q<{ f: string; config: string[] | null }>("SELECT f::text AS f, p.proconfig AS config FROM unnest($1::regprocedure[]) AS f JOIN pg_proc p ON p.oid = f ORDER BY 1", [REGRAS]);
      for (const x of config) expect(x.config, x.f).toEqual(["search_path=pg_catalog, public, pg_temp"]);
      // Só inserção.
      await expect(q("TRUNCATE caixa_autorizacao_visto")).rejects.toThrow();
    };

    await ida();
    await conferirIda();
    // Uma linha de "quem viu", com dados fictícios, para a volta guardar.
    const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M85', 'M85') RETURNING id"))[0]!.id;
    const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja M85') RETURNING id", [empresa]))[0]!.id;
    const pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('m85.caixa', 'm85.caixa', NULL) RETURNING id"))[0]!.id;
    const terminal = (await q<{ id: number }>("INSERT INTO caixa_terminal (unidade_id, nome) VALUES ($1, 'Caixa M85') RETURNING id", [unidade]))[0]!.id;
    const sessao = (
      await q<{ id: number }>(
        `INSERT INTO caixa_sessao (unidade_id, terminal_id, operador_id, fundo_centavos, fundo_detalhe, checklist, chave)
         VALUES ($1, $2, $3, 0, '{}', '[]', 'm85-sessao') RETURNING id`,
        [unidade, terminal, pessoa],
      )
    )[0]!.id;
    const pedido = (
      await q<{ id: number }>(
        `INSERT INTO caixa_autorizacao_pedido (unidade_id, sessao_id, pedido_por, operacao, contexto, resumo, chave, expira_em)
         VALUES ($1, $2, $3, 'sangria', '{"operacao":"sangria","valorCentavos":1000}', 'Sangria de R$ 10,00', 'm85-pedido-1', now() + interval '10 minutes') RETURNING id`,
        [unidade, sessao, pessoa],
      )
    )[0]!.id;
    await q("INSERT INTO caixa_autorizacao_visto (pedido_id, usuario_id) VALUES ($1, $2)", [pedido, pessoa]);
    await expect(q("DELETE FROM caixa_autorizacao_visto")).rejects.toThrow();
    await expect(q("UPDATE caixa_autorizacao_visto SET em = now()")).rejects.toThrow();

    await volta();
    expect(await regras()).toEqual(antes);
    expect(await existe("caixa_autorizacao_visto")).toBe(false);
    for (const i of INDICES) expect(await existe(i), i).toBe(false);
    expect(await q("SELECT pedido_id, usuario_id FROM caixa_autorizacao_visto_arquivo_0085")).toEqual([{ pedido_id: pedido, usuario_id: pessoa }]);
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_proc WHERE proname = ANY($1)", [NOVAS.map((x) => x.split("(")[0])]))[0]!.n).toBe(0);

    await ida();
    await conferirIda();
    // Quem viu voltou do arquivo para a tabela (a regra da recontagem volta a valer para ele); o arquivo continua.
    expect(await q("SELECT pedido_id, usuario_id FROM caixa_autorizacao_visto")).toEqual([{ pedido_id: pedido, usuario_id: pessoa }]);
    expect(await q("SELECT pedido_id, usuario_id FROM caixa_autorizacao_visto_arquivo_0085")).toEqual([{ pedido_id: pedido, usuario_id: pessoa }]);
    // Uma linha nova depois da ida; segunda volta e terceira ida: as duas linhas ficam no arquivo e voltam para a tabela.
    const outro = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('m85.gerente', 'm85.gerente', NULL) RETURNING id"))[0]!.id;
    await q("INSERT INTO caixa_autorizacao_visto (pedido_id, usuario_id) VALUES ($1, $2)", [pedido, outro]);
    await volta();
    expect(await regras()).toEqual(antes);
    const ambas = [{ pedido_id: pedido, usuario_id: pessoa }, { pedido_id: pedido, usuario_id: outro }].sort((a, b) => a.usuario_id - b.usuario_id);
    expect(await q("SELECT pedido_id, usuario_id FROM caixa_autorizacao_visto_arquivo_0085 ORDER BY usuario_id")).toEqual(ambas);
    await ida();
    await conferirIda();
    expect(await q("SELECT pedido_id, usuario_id FROM caixa_autorizacao_visto ORDER BY usuario_id")).toEqual(ambas);
  });
});
