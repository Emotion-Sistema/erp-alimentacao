/**
 * Migração 0210 (os presentes do worker, uma conta por transação; revisão do PR 752, L2), com o executor de verdade, num
 * banco só deste arquivo, apagado no fim: a ida cria as duas funções (só do worker: nem PUBLIC, nem a gestão, nem a loja, nem
 * o totem), com o caminho de busca fixo; a função antiga fica como era; a volta tira as duas; ida de novo. As regras estão em
 * packages/dominio/testes/clube-premios.teste.ts e clube-presentes-travas.teste.ts. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0210");

const NOVAS = ["clube_presentes_candidatas(integer, integer, integer)", "clube_presente_sentimos_falta_dar(integer, text)"];
const existem = async () =>
  (await q<{ f: string }>("SELECT proname AS f FROM pg_proc WHERE proname IN ('clube_presentes_candidatas', 'clube_presente_sentimos_falta_dar') ORDER BY 1")).map((x) => x.f);
const antiga = async () => (await q<{ d: string }>("SELECT pg_get_functiondef('clube_presentes_dar(integer)'::regprocedure) AS d"))[0]!.d;
const pode = async (papel: string, f: string) => (await q<{ ok: boolean }>("SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [papel, f]))[0]!.ok;
const papelExiste = async (papel: string) => (await q("SELECT 1 FROM pg_roles WHERE rolname = $1", [papel])).length > 0;

describe("migração 0210: os presentes do worker, uma conta por transação", () => {
  it("ida, volta e ida de novo: as duas funções só do worker, com o caminho de busca fixo; a antiga não muda", { timeout: 120_000 }, async () => {
    const antes = await antiga();
    expect(await existem()).toEqual([]);
    await ida();
    expect(await existem()).toEqual(["clube_presente_sentimos_falta_dar", "clube_presentes_candidatas"]);
    expect(await antiga()).toBe(antes);
    for (const f of NOVAS) {
      expect(await pode("public", f), f).toBe(false);
      for (const papel of ["erp_app", "erp_loja", "erp_totem"]) if (await papelExiste(papel)) expect(await pode(papel, f), `${papel} ${f}`).toBe(false);
      if (await papelExiste("erp_worker")) expect(await pode("erp_worker", f), `erp_worker ${f}`).toBe(true);
    }
    expect(
      await q("SELECT proname::text AS f FROM pg_proc WHERE proname IN ('clube_presentes_candidatas', 'clube_presente_sentimos_falta_dar') AND NOT ('search_path=pg_catalog, public, pg_temp' = ANY(coalesce(proconfig, '{}')))"),
    ).toEqual([]);
    // Sem Clube ligado nem presente: ninguém; a conta que não existe não recebe.
    expect(await q("SELECT * FROM clube_presentes_candidatas(10)")).toEqual([]);
    expect(await q("SELECT clube_presente_sentimos_falta_dar(-1, 'membro:-1') AS ok")).toEqual([{ ok: false }]);
    expect(await reverterUltima(URL, calado)).toBe("0210");
    expect(await existem()).toEqual([]);
    expect(await antiga()).toBe(antes);
    await ida();
    expect(await existem()).toEqual(["clube_presente_sentimos_falta_dar", "clube_presentes_candidatas"]);
  });
});
