/**
 * Migração 0233 (Segurança S10a: o código de entrada da conta conferido no banco; decisão 0059, adendo S10a), com o executor de
 * verdade, num banco só deste arquivo, apagado no fim: a ida cria a coluna dos erros, as funções do código (SECURITY DEFINER,
 * caminho fixo, ninguém executa direto) e troca o "Entrar" pelo número da linha pelo que confere o código em texto; a volta
 * devolve EXATAMENTE as funções e as colunas de antes, sem tocar nos códigos gravados; ida de novo. O que as funções recusam
 * está em packages/dominio/testes/loja-codigo-conferido-no-banco.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0233");

const catalogo = async () => ({
  funcoes: (
    await q<{ f: string }>(
      `SELECT p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) AS f FROM pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' ORDER BY 1`,
    )
  ).map((x) => x.f),
  colunas: (
    await q<{ c: string }>(
      `SELECT attname || ':' || format_type(atttypid, atttypmod) AS c FROM pg_attribute WHERE attrelid = 'cliente_codigo'::regclass
       AND attnum > 0 AND NOT attisdropped ORDER BY attnum`,
    )
  ).map((x) => x.c),
  // Quem executa o "Entrar" (pelas permissões da implantação; aqui, o que a volta devolve).
  entrar: (
    await q<{ e: string }>(
      `SELECT p.oid::regprocedure::text || ':' || has_function_privilege('erp_app', p.oid, 'EXECUTE') || ':' || has_function_privilege('erp_worker', p.oid, 'EXECUTE') AS e
       FROM pg_proc p WHERE p.proname = 'loja_conta_entrar' ORDER BY 1`,
    )
  ).map((x) => x.e),
});
const NOVAS = [
  "loja_codigo_do_aparelho(text,text)",
  "loja_codigo_gravar(text,text,text,integer)",
  "loja_codigo_nao_saiu(bigint)",
  "loja_codigos_da_conta_apagada(text)",
  "loja_conta_entrar(text,text,text,text,integer,text,text,text)",
];
const novas = async () =>
  q<{ f: string; definer: boolean; caminho: string | null; publico: boolean; app: boolean; worker: boolean }>(
    `SELECT p.oid::regprocedure::text AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho,
       has_function_privilege('public', p.oid, 'EXECUTE') AS publico, has_function_privilege('erp_app', p.oid, 'EXECUTE') AS app,
       has_function_privilege('erp_worker', p.oid, 'EXECUTE') AS worker
     FROM pg_proc p WHERE p.oid::regprocedure::text = ANY($1::text[]) ORDER BY 1`,
    [NOVAS],
  );

describe("migração 0233: o código de entrada conferido no banco", () => {
  it("ida, volta exata (o código gravado fica) e ida de novo", { timeout: 120_000 }, async () => {
    await q(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN CREATE ROLE erp_loja NOLOGIN; END IF;
    END $$`);
    // Um código gravado antes: a ida e a volta não o apagam.
    const codigo = (
      await q<{ id: string }>(
        `INSERT INTO cliente_codigo (email_resumo, codigo_resumo, aparelho_resumo, expira_em)
         VALUES (sha256('email:x@exemplo.com'), sha256('codigo:x@exemplo.com:123456'), sha256('aparelho:a'), now() + interval '10 minutes') RETURNING id`,
      )
    )[0]!.id;
    const antes = await catalogo();
    expect(antes.entrar).toEqual(["loja_conta_entrar(text,bigint,text,integer,text,text,text):false:false"]);
    await ida();
    expect(await novas()).toEqual(NOVAS.map((f) => ({ f, definer: true, caminho: "search_path=pg_catalog, public, pg_temp", publico: false, app: false, worker: false })));
    expect((await catalogo()).entrar).toEqual(["loja_conta_entrar(text,text,text,text,integer,text,text,text):false:false"]);
    expect((await catalogo()).colunas).toContain("erros:smallint");
    expect(await reverterUltima(URL, calado)).toBe("0233");
    expect(await catalogo()).toEqual(antes);
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM cliente_codigo WHERE id = $1", [codigo]))[0]!.n).toBe(1);
    await ida();
    expect(await novas()).toHaveLength(NOVAS.length);
  });
});
