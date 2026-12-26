/**
 * O retrato de um banco: tudo o que as migrações deixam nele, para comparar dois bancos por extenso. Usado pelo teste do molde
 * (a cópia é igual ao feito do zero) e pelo da ordem das migrações (a ordem de chegada dá o mesmo banco que a do número).
 *
 * Fora do retrato, de propósito: a posição da coluna na tabela (só muda onde ela aparece num SELECT *) e a ordem em que as
 * permissões de um mesmo objeto foram dadas.
 */
import pg from "pg";

export async function comConexao<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** Cada objeto com a definição, o dono e as permissões, e as linhas de cada tabela (quantas e o resumo do conteúdo). */
export const retratoDoBanco = (url: string) =>
  comConexao(url, async (c) => {
    const lista = async (texto: string) => (await c.query<{ x: string }>(texto)).rows.map((r) => r.x);
    const permissoes = (coluna: string) => `(SELECT array_agg(p::text ORDER BY p::text) FROM unnest(${coluna}) p)`;
    const doEsquema = "relnamespace = 'public'::regnamespace";
    const tabelas = await lista(`SELECT relname::text AS x FROM pg_class WHERE ${doEsquema} AND relkind = 'r' ORDER BY 1`);
    // As linhas que as migrações criam ou mudam: quantas são e o resumo do conteúdo, sem o que varia de uma vez para outra (a
    // hora, o número que o banco dá sozinho e o código da instalação fiscal, sorteado na 0065).
    const linhas: string[] = [];
    for (const t of tabelas) {
      const variaveis = await lista(`SELECT attname::text AS x FROM pg_attribute WHERE attrelid = 'public."${t}"'::regclass AND attnum > 0 AND NOT attisdropped AND (attidentity <> '' OR atttypid = 'timestamptz'::regtype OR ('${t}', attname) = ('fiscal_instalacao', 'codigo'))`);
      linhas.push((await c.query<{ x: string }>(`SELECT concat_ws(' | ', '${t}', count(*), md5(string_agg(l, chr(10) ORDER BY l COLLATE "C"))) AS x FROM (SELECT (to_jsonb(t) - $1::text[])::text AS l FROM "${t}" t) z`, [variaveis])).rows[0]!.x);
    }
    return {
      linhas,
      esquema: await lista(`SELECT concat_ws(' | ', nspname, nspowner::regrole, ${permissoes("nspacl")}) AS x FROM pg_namespace WHERE nspname = 'public'`),
      relacoes: await lista(`SELECT concat_ws(' | ', relname, relkind, relowner::regrole, ${permissoes("relacl")}, reloptions) AS x FROM pg_class WHERE ${doEsquema} ORDER BY 1`),
      colunas: await lista(`SELECT concat_ws(' | ', c.relname, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, ${permissoes("a.attacl")}, a.attgenerated, a.attidentity, pg_get_expr(d.adbin, d.adrelid)) AS x
        FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum WHERE c.${doEsquema} ORDER BY 1`),
      regras: await lista("SELECT concat_ws(' | ', conrelid::regclass, conname, pg_get_constraintdef(oid)) AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1"),
      indices: await lista("SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1"),
      visoes: await lista("SELECT concat_ws(' | ', viewname, definition) AS x FROM pg_views WHERE schemaname = 'public' ORDER BY 1"),
      gatilhos: await lista(`SELECT concat_ws(' | ', pg_get_triggerdef(t.oid), t.tgenabled) AS x FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND c.${doEsquema} ORDER BY 1`),
      funcoes: await lista(`SELECT concat_ws(' | ', pg_get_functiondef(oid), proowner::regrole, ${permissoes("proacl")}) AS x FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prokind IN ('f', 'p') ORDER BY 1`),
      sequencias: await lista("SELECT concat_ws(' | ', sequencename, last_value) AS x FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1"),
      extensoes: await lista("SELECT extname::text AS x FROM pg_extension ORDER BY 1"),
      versoes: await lista("SELECT concat_ws(' | ', versao, nome) AS x FROM migracao_aplicada ORDER BY 1"),
    };
  });
