/**
 * Segurança S11 (achado grave da revisão do PR 790), 31/12/2026. Contra PostgreSQL real, com o papel real do worker
 * (`erp_worker`) e só dados fictícios. Regra crítica de PERMISSÃO.
 *   - o ataque: o worker invadido inseria em `sessao` uma sessão do gerente geral, com token próprio e o segundo fator já
 *     conferido, e a gestão a aceitava como sessão de sócio: entrava como qualquer pessoa da equipe, sem senha;
 *   - o worker não grava em nenhuma tabela de identidade, sessão ou permissão, fora as 3 escritas das tarefas dele, só na operação
 *     e nas colunas que usam (ESCRITAS_DE_IDENTIDADE_DO_WORKER);
 *   - a regra das funções se inverteu: das SECURITY DEFINER (fora as de gatilho), o worker executa só as da lista dele
 *     (FUNCOES_DO_WORKER), e uma função nova nasce sem ele;
 *   - as tarefas de verdade continuam (a limpeza dos códigos, o código de funcionário vencido).
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { FUNCOES_DO_WORKER, IDENTIDADE_SEM_ESCRITA_DO_WORKER, PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import { atorDaSessao, hashToken, limparDadosCurtosDaLoja, marcarCodigosDaLojaVencidos } from "../src/index";
import { bancoDeTeste, bancoDoPapel, prepararDados } from "./apoio";

let db: Banco;
let worker: Banco;
const negado = /permission denied|permissão negada/;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  worker = await bancoDoPapel(db, "erp_worker");
}, 120_000);
afterAll(async () => {
  await worker.destroy();
  await db.destroy();
});

const gerente = async () => (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'gerente.geral'`.execute(db)).rows[0]!.id;

describe("o ataque (achado grave da revisão do PR 790)", () => {
  it("uma sessão inventada para o gerente geral abriria a gestão; o worker não consegue gravá-la", async () => {
    const token = randomBytes(32).toString("base64url");
    const linha = async () => ({ id: hashToken(token), usuario_id: await gerente(), expira_em: new Date(Date.now() + 3_600_000), cargo_ativo: "gerente", segundo_fator_ok: true });
    // O que o ataque conseguia: a linha certa na `sessao` vira uma sessão aceita (aqui gravada pelo dono, no banco de teste).
    const outro = randomBytes(32).toString("base64url");
    await db.insertInto("sessao").values({ ...(await linha()), id: hashToken(outro) }).execute();
    expect((await atorDaSessao(db, outro))?.usuarioId).toBe(await gerente());
    await db.updateTable("sessao").set({ revogada_em: new Date() }).where("id", "=", hashToken(outro)).execute();
    // O worker não grava, não estica e não "confere o segundo fator" de sessão nenhuma.
    await expect(worker.insertInto("sessao").values(await linha()).execute()).rejects.toThrow(negado);
    await expect(sql`UPDATE sessao SET segundo_fator_ok = true, expira_em = now() + interval '1 day' WHERE false`.execute(worker)).rejects.toThrow(negado);
    await expect(sql`DELETE FROM sessao WHERE false`.execute(worker)).rejects.toThrow(negado);
    // Nem dá a si mesmo um cargo, nem muda um perfil.
    await expect(sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) SELECT usuario_id, perfil_codigo, unidade_id FROM usuario_perfil WHERE false`.execute(worker)).rejects.toThrow(negado);
    await expect(sql`UPDATE perfil SET nome = nome WHERE false`.execute(worker)).rejects.toThrow(negado);
    expect(await atorDaSessao(db, token)).toBeNull();
  });
});

describe("identidade, sessão e permissão", () => {
  it("o worker não grava em nenhuma delas, fora as 3 escritas das tarefas dele (operação e colunas exatas)", async () => {
    const r = await sql<{ t: string; op: string; coluna: string | null }>`
      SELECT c.relname AS t, p AS op, NULL::text AS coluna FROM pg_class c CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) p
      WHERE c.relname = ANY(${IDENTIDADE_SEM_ESCRITA_DO_WORKER}::text[]) AND c.relnamespace = 'public'::regnamespace AND has_table_privilege('erp_worker', c.oid, p)
      UNION ALL
      SELECT c.relname, p, a.attname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE']) p
      WHERE c.relname = ANY(${IDENTIDADE_SEM_ESCRITA_DO_WORKER}::text[]) AND c.relnamespace = 'public'::regnamespace
        AND has_column_privilege('erp_worker', c.oid, a.attnum, p) AND NOT has_table_privilege('erp_worker', c.oid, p)
      ORDER BY 1, 2, 3`.execute(db);
    expect(r.rows.map((x) => `${x.t} ${x.op}${x.coluna ? ` ${x.coluna}` : ""}`)).toEqual([
      // Só para travar o caixa da cobrança Pix (FOR SHARE); o gatilho da 0238 recusa a mudança (Segurança S11b).
      "caixa_sessao UPDATE id",
      "cliente_codigo DELETE",
      "loja_codigo_funcionario UPDATE encerrado_em",
      "loja_codigo_funcionario UPDATE encerramento",
      "mesa_sessao_evento INSERT por",
      "mesa_sessao_evento INSERT sessao_id",
      "mesa_sessao_evento INSERT tipo",
    ]);
    // A lista tem só tabelas que existem (uma renomeada não abre nem fecha nada em silêncio).
    const existem = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = ANY(${IDENTIDADE_SEM_ESCRITA_DO_WORKER}::text[])`.execute(db)).rows[0]!.n;
    expect(existem).toBe(IDENTIDADE_SEM_ESCRITA_DO_WORKER.length);
  });

  it("as tarefas de verdade continuam: a limpeza dos códigos e o código de funcionário vencido", async () => {
    await expect(limparDadosCurtosDaLoja(worker)).resolves.toMatchObject({ codigos: expect.any(Number) });
    await expect(marcarCodigosDaLojaVencidos(worker)).resolves.toEqual(expect.any(Number));
    // Só o fim do código de funcionário: nem o prazo, nem a pessoa.
    await expect(sql`UPDATE loja_codigo_funcionario SET expira_em = now() + interval '1 day' WHERE false`.execute(worker)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO cliente_codigo (email_resumo, codigo_resumo, aparelho_resumo, expira_em) SELECT email_resumo, codigo_resumo, aparelho_resumo, expira_em FROM cliente_codigo WHERE false`.execute(worker)).rejects.toThrow(negado);
  });
});

describe("as funções SECURITY DEFINER (a regra invertida)", () => {
  const doWorker = async () =>
    (
      await sql<{ f: string }>`SELECT p.oid::regprocedure::text AS f FROM pg_proc p
        WHERE p.pronamespace = 'public'::regnamespace AND p.prokind IN ('f', 'p') AND p.prosecdef AND p.prorettype <> 'trigger'::regtype
          AND has_function_privilege('erp_worker', p.oid, 'EXECUTE') ORDER BY 1`.execute(db)
    ).rows.map((x) => x.f);

  it("o worker executa exatamente as da lista dele, e todas existem", async () => {
    const lista = (await sql<{ f: string }>`SELECT to_regprocedure(x)::text AS f FROM unnest(${FUNCOES_DO_WORKER}::text[]) x ORDER BY 1`.execute(db)).rows.map((x) => x.f);
    expect(lista).not.toContain(null);
    expect(await doWorker()).toEqual(lista);
    // Exemplos do que ele executava sem usar: ligar a conta a um funcionário, a prévia do site, o orçamento das empresas.
    await expect(sql`SELECT loja_codigo_tentar(1, 'ABCDEFGHJK')`.execute(worker)).rejects.toThrow(negado);
    await expect(sql`SELECT loja_codigo_usar(1, 1)`.execute(worker)).rejects.toThrow(negado);
    await expect(sql`SELECT site_ler_previa('x')`.execute(worker)).rejects.toThrow(negado);
  });

  it("uma função SECURITY DEFINER nova nasce sem o worker (as permissões de cada implantação a tiram)", async () => {
    await sql`CREATE FUNCTION s11_teste_nova() RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS 'SELECT 1'`.execute(db);
    try {
      await sql`GRANT EXECUTE ON FUNCTION s11_teste_nova() TO erp_worker`.execute(db);
      await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
      expect(await doWorker()).not.toContain("s11_teste_nova()");
      // A comum (sem SECURITY DEFINER) continua: roda com as permissões do próprio worker (o dia da loja, nas tarefas).
      expect((await sql<{ ok: boolean }>`SELECT has_function_privilege('erp_worker', 'hoje_na_loja()'::regprocedure, 'EXECUTE') AS ok`.execute(db)).rows[0]!.ok).toBe(true);
    } finally {
      await sql`DROP FUNCTION s11_teste_nova()`.execute(db);
    }
  });
});
