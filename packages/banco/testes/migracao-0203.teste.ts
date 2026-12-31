/**
 * Migração 0203 (Segurança S3: os papéis públicos não escolhem o id nem a hora; decisão 0059, adendo S3), com o executor de
 * verdade, num banco só deste arquivo, apagado no fim. Antes, como a implantação deixava (papeis-regras.ts antes da S3): a loja
 * insere nas tabelas inteiras e tem USAGE em todas as sequências (menos a da matrícula), o totem insere em
 * estoque_reserva_linha inteira e tem USAGE nas sequências das tabelas em que insere. A ida deixa EXATAMENTE as permissões que
 * o papeis.ts aplica hoje (permissoesDaLoja e permissoesDoTotem: só as colunas, nenhuma sequência); a volta deixa tudo
 * exatamente como antes; ida de novo. As recusas de verdade (o id, a hora, nextval e setval, com os papéis reais) estão em
 * packages/dominio/testes/papeis-publicos-sem-id.teste.ts. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { permissoesDaLoja, permissoesDoTotem, TABELAS_DA_LOJA, TABELAS_DO_TOTEM } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0203");

type Permissao = { papel: string; objeto: string; coluna: string; permissao: string };
/** Toda permissão dada aos dois papéis no esquema public: nas tabelas, nas visões, nas sequências e nas colunas. */
const retrato = () =>
  q<Permissao>(
    `SELECT r.rolname AS papel, c.relname AS objeto, '' AS coluna, x.privilege_type AS permissao
       FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) x JOIN pg_roles r ON r.oid = x.grantee
       WHERE c.relnamespace = 'public'::regnamespace AND r.rolname IN ('erp_loja', 'erp_totem')
     UNION ALL
     SELECT r.rolname, c.relname, a.attname, x.privilege_type
       FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
       CROSS JOIN LATERAL aclexplode(a.attacl) x JOIN pg_roles r ON r.oid = x.grantee
       WHERE c.relnamespace = 'public'::regnamespace AND r.rolname IN ('erp_loja', 'erp_totem')
     ORDER BY 1, 2, 3, 4`,
  );
const dos = (ps: Permissao[], f: (p: Permissao) => boolean) => ps.filter(f).map((p) => `${p.papel} ${p.objeto}${p.coluna ? `.${p.coluna}` : ""} ${p.permissao}`);
const ehSequencia = async () => new Set((await q<{ n: string }>("SELECT relname AS n FROM pg_class WHERE relkind = 'S' AND relnamespace = 'public'::regnamespace")).map((r) => r.n));

/** As permissões de hoje (as do papeis.ts) e, por cima, as que a implantação dava antes da S3, montadas pelas listas do código. */
async function comoAntes() {
  await q(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN CREATE ROLE erp_loja NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN CREATE ROLE erp_totem NOLOGIN; END IF; END $$`);
  await q(permissoesDaLoja());
  await q(permissoesDoTotem());
  const t = TABELAS_DA_LOJA;
  const lista = (x: string[]) => x.map((n) => `"${n}"`).join(", ");
  // A loja: INSERT nas tabelas inteiras (inserir, mudar e soInserir) e USAGE em todas as sequências, menos a da matrícula.
  // (O REVOKE na tabela tira também as colunas: antes não havia INSERT por coluna nelas.)
  // O código de entrada (cliente_codigo) estava nas listas da loja na 0203; saiu delas na 0233 (Segurança S10a).
  const inteiras = lista([...new Set([...t.inserir, ...t.mudar, ...t.soInserir, "cliente_codigo"])]);
  await q(`REVOKE INSERT ON ${inteiras} FROM erp_loja`);
  await q(`GRANT INSERT ON ${inteiras} TO erp_loja`);
  await q("GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO erp_loja");
  await q("REVOKE ALL ON SEQUENCE usuario_matricula_seq FROM erp_loja");
  // O totem: a reserva_linha inteira e o USAGE nas sequências das tabelas em que insere.
  await q("REVOKE INSERT ON estoque_reserva_linha FROM erp_totem");
  await q("GRANT INSERT ON estoque_reserva_linha TO erp_totem");
  const doTotem = Object.entries(TABELAS_DO_TOTEM.gravar).filter(([, g]) => g.inserir !== undefined).map(([n]) => n);
  const seqs = await q<{ s: string }>(
    `SELECT pg_get_serial_sequence(format('%I', t), a.attname) AS s FROM unnest($1::text[]) t
       JOIN pg_attribute a ON a.attrelid = to_regclass(format('%I', t)) AND a.attnum > 0 AND NOT a.attisdropped
     WHERE pg_get_serial_sequence(format('%I', t), a.attname) IS NOT NULL`,
    [doTotem],
  );
  for (const { s } of seqs) await q(`GRANT USAGE ON SEQUENCE ${s} TO erp_totem`);
  return seqs.length;
}

describe("migração 0203: os papéis públicos não escolhem o id nem a hora", () => {
  it("ida: só as colunas e nenhuma sequência, igual ao papeis.ts; a volta é exata; ida de novo", { timeout: 180_000 }, async () => {
    const seqsDoTotem = await comoAntes();
    const antes = await retrato();
    const seqs = await ehSequencia();
    // Antes: a loja insere na auditoria e no estoque_movimento inteiros e gasta números; o totem, nas sequências dele.
    expect(dos(antes, (p) => p.permissao === "INSERT" && !p.coluna && p.papel === "erp_loja")).toContain("erp_loja auditoria INSERT");
    expect(dos(antes, (p) => p.permissao === "INSERT" && !p.coluna && p.papel === "erp_loja")).toContain("erp_loja estoque_movimento INSERT");
    expect(dos(antes, (p) => p.permissao === "INSERT" && !p.coluna && p.papel === "erp_totem")).toEqual(["erp_totem estoque_reserva_linha INSERT"]);
    expect(dos(antes, (p) => seqs.has(p.objeto) && p.papel === "erp_loja").length).toBe(seqs.size - 1);
    expect(seqsDoTotem).toBeGreaterThan(5);
    expect(dos(antes, (p) => seqs.has(p.objeto) && p.papel === "erp_totem").length).toBe(seqsDoTotem);

    await ida();
    const depois = await retrato();
    // Nenhum INSERT na tabela inteira, nenhuma permissão em sequência, nenhum INSERT no id ou na hora do banco.
    expect(dos(depois, (p) => p.permissao === "INSERT" && !p.coluna)).toEqual([]);
    expect(dos(depois, (p) => seqs.has(p.objeto))).toEqual([]);
    const proibidas = new Set(
      (
        await q<{ c: string }>(
          `SELECT c.relname || '.' || a.attname AS c FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
             LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
           WHERE c.relnamespace = 'public'::regnamespace AND (a.attidentity <> '' OR pg_get_expr(d.adbin, d.adrelid) ~* '(nextval|now\\(|clock_timestamp|current_timestamp)')`,
        )
      ).map((r) => r.c),
    );
    expect(dos(depois, (p) => p.permissao === "INSERT" && proibidas.has(`${p.objeto}.${p.coluna}`))).toEqual([]);
    // O resto (ler, mudar, apagar, as colunas de leitura) não mudou.
    const fora = (ps: Permissao[]) => dos(ps, (p) => p.permissao !== "INSERT" && !seqs.has(p.objeto));
    expect(fora(depois)).toEqual(fora(antes));
    // A migração deixa o que o papeis.ts aplica a cada implantação (as listas de papeis-regras.ts), nem mais nem menos.
    await q(permissoesDaLoja());
    await q(permissoesDoTotem());
    // Menos o código de entrada (cliente_codigo): desde a 0233 (Segurança S10a) a loja não tem mais nada nele (as listas de hoje
    // já não o têm; a 0203 ainda dava a inserção pelas colunas).
    const semOCodigo = (ps: Permissao[]) => ps.filter((p) => p.objeto !== "cliente_codigo");
    expect(semOCodigo(await retrato())).toEqual(semOCodigo(depois));

    // Volta: exatamente como antes.
    expect(await reverterUltima(URL, calado)).toBe("0203");
    expect(await retrato()).toEqual(antes);

    // Ida de novo.
    await ida();
    expect(await retrato()).toEqual(depois);
  });
});
