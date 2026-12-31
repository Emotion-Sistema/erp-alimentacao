/**
 * Migração 0233 (Segurança S10a: o código de entrada da conta conferido no banco; decisão 0059, adendo S10a), com o executor de
 * verdade, num banco só deste arquivo, apagado no fim: a ida cria as colunas dos erros, as tentativas e as funções do código
 * (SECURITY DEFINER, caminho fixo, ninguém executa direto, a loja sem nada na tabela das tentativas) e troca o "Entrar" pelo
 * número da linha pelas duas etapas que conferem o código em texto; com uma entrada parada segurando a tabela dos códigos, a ida
 * desiste em 5 segundos (lock_timeout); a volta devolve EXATAMENTE o banco de antes (o retrato inteiro), sem tocar nos códigos
 * gravados; ida de novo. O que as funções recusam (também com o login de verdade da loja e em paralelo) está em
 * packages/dominio/testes/loja-codigo-conferido-no-banco.teste.ts.
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";
import { retratoDoBanco } from "./retrato";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0233");

const NOVAS = [
  "loja_codigo_do_aparelho(text,text)",
  "loja_codigo_gravar(text,text,text,integer)",
  "loja_codigo_nao_saiu(bigint)",
  "loja_codigos_da_conta_apagada(text)",
  "loja_conta_entrar(bigint,text,text,integer,text,text,text)",
  "loja_conta_tentar(text,text,text)",
];
const novas = async () =>
  q<{ f: string; definer: boolean; caminho: string | null; publico: boolean; app: boolean; worker: boolean; loja: boolean }>(
    `SELECT p.oid::regprocedure::text AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho,
       has_function_privilege('public', p.oid, 'EXECUTE') AS publico, has_function_privilege('erp_app', p.oid, 'EXECUTE') AS app,
       has_function_privilege('erp_worker', p.oid, 'EXECUTE') AS worker, has_function_privilege('erp_loja', p.oid, 'EXECUTE') AS loja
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
    const antes = await retratoDoBanco(URL);
    // Com uma entrada parada segurando a tabela dos códigos, a ida desiste em 5 segundos em vez de esperar para sempre.
    const outra = new pg.Client({ connectionString: URL });
    await outra.connect();
    try {
      await outra.query("BEGIN");
      await outra.query("LOCK TABLE cliente_codigo IN ROW EXCLUSIVE MODE");
      await expect(ida()).rejects.toThrow(/lock timeout/);
      await outra.query("ROLLBACK");
    } finally {
      await outra.end();
    }
    expect(await retratoDoBanco(URL)).toEqual(antes);
    await ida();
    // Ninguém executa direto (a loja recebe pelas regras de permissão da implantação, não pela migração).
    expect(await novas()).toEqual(NOVAS.map((f) => ({ f, definer: true, caminho: "search_path=pg_catalog, public, pg_temp", publico: false, app: false, worker: false, loja: false })));
    const naTabela = await q<{ papel: string; tem: boolean }>(
      `SELECT r AS papel, has_table_privilege(r, 'cliente_codigo_tentativa', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') AS tem
       FROM unnest(ARRAY['erp_loja', 'erp_app', 'erp_worker']) r ORDER BY 1`,
    );
    expect(naTabela.every((x) => !x.tem)).toBe(true);
    const colunas = (await q<{ c: string }>(`SELECT attname || ':' || format_type(atttypid, atttypmod) AS c FROM pg_attribute WHERE attrelid = 'cliente_codigo'::regclass AND attnum > 0 AND NOT attisdropped`)).map((x) => x.c);
    expect(colunas).toEqual(expect.arrayContaining(["erros_de_fora:smallint", "erros_do_aparelho:smallint"]));
    expect(await reverterUltima(URL, calado)).toBe("0233");
    expect(await retratoDoBanco(URL)).toEqual(antes);
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM cliente_codigo WHERE id = $1", [codigo]))[0]!.n).toBe(1);
    await ida();
    expect(await novas()).toHaveLength(NOVAS.length);
  });
});
