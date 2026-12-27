/**
 * Migração 0165 (cartão presencial pela Mercado Pago Point: a ligação da nossa referência ao número da ordem dela, os envios
 * e as devoluções; decisão 0066, H250 a H259), com o executor de verdade, num banco só deste arquivo, apagado no fim: a ida
 * cria as quatro tabelas, só de inserção, um número de ordem por cobrança, nenhuma permissão para a loja, o totem ou o site;
 * a volta sem dados tira tudo; ida de novo; com uma cobrança gravada, a volta é recusada (RC-17). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { listarMigracoes, reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, c, q, idaSoDela: ida } = bancoDaMigracao("0165");

const TABELAS = ["cartao_presencial_mp_cobranca", "cartao_presencial_mp_devolucao", "cartao_presencial_mp_devolucao_pedida", "cartao_presencial_mp_envio", "cartao_presencial_mp_ordem"];
const tabelas = async () => (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_name = ANY($1)", [TABELAS])).map((x) => x.t).sort();
const gatilhos = async () => (await q<{ g: string }>("SELECT tgname AS g FROM pg_trigger WHERE tgname LIKE 'cartao\\_presencial\\_mp\\_%' ORDER BY 1")).map((x) => x.g);
const REF = "TOTMIGRACAO0165";
const ORDEM = "ORD01" + "A".repeat(24);
const cobranca = () => q("INSERT INTO cartao_presencial_mp_cobranca (referencia, terminal, valor_centavos, validade_segundos, descricao) VALUES ($1, 'NEWLAND_N950__SBX0000001', 2500, 120, 'teste')", [REF]);
const eDesfaz = async (fn: () => Promise<void>) => {
  await c.query("BEGIN");
  try {
    await fn();
  } finally {
    await c.query("ROLLBACK");
  }
};
const recusa = async (texto: string, valores: unknown[] = []) => {
  await c.query("SAVEPOINT s");
  try {
    await c.query(texto, valores);
  } catch (e) {
    await c.query("ROLLBACK TO SAVEPOINT s");
    return (e as Error).message;
  }
  throw new Error(`não recusou: ${texto}`);
};

describe("migração 0165: a Mercado Pago Point; ida, volta, ida e volta recusada com dados", () => {
  it("ida, volta sem dados, ida de novo e volta recusada com cobrança gravada", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);

    // 1. Ida.
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect((await gatilhos()).sort()).toEqual(TABELAS.flatMap((t) => [`${t}_imutavel`, `${t}_sem_truncate`]).sort());
    for (const papel of ["erp_loja", "erp_totem", "erp_site", "erp_site_orcamento"])
      for (const tabela of TABELAS)
        for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"])
          expect((await q<{ ok: boolean }>("SELECT has_table_privilege($1, $2, $3) AS ok", [papel, tabela, priv]))[0]!.ok, `${papel} ${priv} ${tabela}`).toBe(false);

    // As funções estreitas: SECURITY DEFINER, nunca de PUBLIC (nem da loja nem do site).
    const FUNCOES = ["cartao_presencial_mp_enviar", "cartao_presencial_mp_gravar_ordem", "cartao_presencial_mp_linha", "cartao_presencial_mp_pedir"];
    expect((await q<{ f: string; d: boolean }>("SELECT proname AS f, prosecdef AS d FROM pg_proc WHERE proname LIKE 'cartao\\_presencial\\_mp\\_%' ORDER BY 1")).map((x) => `${x.f}:${x.d}`)).toEqual(FUNCOES.map((f) => `${f}:true`));
    for (const papel of ["erp_loja", "erp_site", "erp_site_orcamento"])
      for (const f of FUNCOES)
        expect((await q<{ ok: boolean }>("SELECT bool_or(has_function_privilege($1, p.oid, 'EXECUTE')) AS ok FROM pg_proc p WHERE proname = $2", [papel, f]))[0]!.ok, `${papel} ${f}`).toBe(false);

    await eDesfaz(async () => {
      await cobranca();
      expect(await recusa("INSERT INTO cartao_presencial_mp_cobranca (referencia, terminal, valor_centavos, validade_segundos, descricao) VALUES ($1, 'T', 1, 30, '')", [REF])).toMatch(/duplicate key|duplicada/);
      expect(await recusa("INSERT INTO cartao_presencial_mp_cobranca (referencia, terminal, valor_centavos, validade_segundos, descricao) VALUES ('REFCURTA', 'T', 1, 29, '')")).toMatch(/check/i);
      expect(await recusa("INSERT INTO cartao_presencial_mp_cobranca (referencia, terminal, valor_centavos, validade_segundos, descricao) VALUES ('REFLONGA', 'T', 1, 10801, '')")).toMatch(/check/i);
      expect(await recusa("INSERT INTO cartao_presencial_mp_cobranca (referencia, terminal, valor_centavos, validade_segundos, descricao) VALUES ('REF-TRACO', 'T', 1, 30, '')")).toMatch(/check/i);
      expect(await recusa("INSERT INTO cartao_presencial_mp_ordem (referencia, order_id) VALUES ($1, 'ORD123')", [REF])).toMatch(/check/i);
      await q("INSERT INTO cartao_presencial_mp_ordem (referencia, order_id) VALUES ($1, $2)", [REF, ORDEM]);
      expect(await recusa("INSERT INTO cartao_presencial_mp_ordem (referencia, order_id) VALUES ($1, $2)", [REF, "ORD01" + "B".repeat(24)])).toMatch(/duplicate key|duplicada/);
      expect(await recusa("INSERT INTO cartao_presencial_mp_envio (referencia, resultado) VALUES ($1, 'recusado')", [REF])).toMatch(/cartao_presencial_mp_envio_codigo/);
      expect(await recusa("INSERT INTO cartao_presencial_mp_envio (referencia, resultado, codigo) VALUES ($1, 'enviado', 'x')", [REF])).toMatch(/cartao_presencial_mp_envio_codigo/);
      await q("INSERT INTO cartao_presencial_mp_envio (referencia, resultado) VALUES ($1, 'enviado')", [REF]);
      await q("INSERT INTO cartao_presencial_mp_devolucao_pedida (chave, order_id, valor_centavos) VALUES ('CHAVE0165', $1, 2500)", [ORDEM]);
      expect(await recusa("INSERT INTO cartao_presencial_mp_devolucao_pedida (chave, order_id, valor_centavos) VALUES ('CHAVE0165', $1, 2500)", [ORDEM])).toMatch(/duplicate key|duplicada/);
      // A linha diz que há devolução pedida para a ordem (H260); e a função é VOLATILE (o relógio muda no mesmo comando).
      expect((await q<{ d: boolean }>("SELECT devolucao_pedida AS d FROM cartao_presencial_mp_linha($1)", [REF]))[0]!.d).toBe(true);
      expect((await q<{ v: string }>("SELECT provolatile AS v FROM pg_proc WHERE proname = 'cartao_presencial_mp_linha'"))[0]!.v).toBe("v");
      await q("INSERT INTO cartao_presencial_mp_devolucao (chave, order_id, valor_centavos, id_devolucao) VALUES ('CHAVE0165', $1, 2500, 'REF01X')", [ORDEM]);
      expect(await recusa("INSERT INTO cartao_presencial_mp_devolucao (chave, order_id, valor_centavos, id_devolucao) VALUES ('CHAVE0165B', 'ORD01' || repeat('C', 24), 2500, 'REF01Y')")).toMatch(/foreign key|chave estrangeira/);
      for (const t of TABELAS) {
        expect(await recusa(`DELETE FROM ${t}`)).not.toBe("");
        expect(await recusa(`TRUNCATE ${t} CASCADE`)).not.toBe("");
      }
      expect(await recusa("UPDATE cartao_presencial_mp_ordem SET order_id = 'ORD01' || repeat('D', 24)")).not.toBe("");
      expect(await recusa("UPDATE cartao_presencial_mp_cobranca SET valor_centavos = 1")).not.toBe("");
    });

    // 2. Volta sem dados: nada fica.
    expect(await reverterUltima(URL, calado)).toBe("0165");
    expect(await tabelas()).toEqual([]);
    expect(await q("SELECT 1 FROM pg_proc WHERE proname LIKE 'cartao\\_presencial\\_mp\\_%'")).toEqual([]);
    expect(await gatilhos()).toEqual([]);

    // 3. Ida de novo; com uma cobrança gravada, a volta é recusada (pelo SQL e pelo executor).
    await ida();
    const descer = (await listarMigracoes()).find((m) => m.versao === "0165")!.descer!;
    await eDesfaz(async () => {
      await cobranca();
      expect(await recusa(descer)).toMatch(/A 0165 não volta/);
    });
    await cobranca();
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0165 não volta/);
    expect(await tabelas()).toEqual(TABELAS);
  });
});
