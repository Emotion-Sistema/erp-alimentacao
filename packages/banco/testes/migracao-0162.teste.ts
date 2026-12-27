/**
 * Migração 0162 (a mesa no Pronto da TV; plano da senha, PR 6; decisão 0077, H10 a H14), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim: a ida troca a `painel_fila` pela de sete colunas (a mesa e o número gravado dela); a volta põe,
 * letra por letra, a da 0157 (cinco colunas); ida de novo. Nas duas, as mesmas permissões (só o erp_totem executa) e a mesma
 * segurança (SECURITY DEFINER, caminho fixo, STABLE). Só função: nenhuma tabela muda. O conteúdo da fila (quem entra, a regra da
 * cozinha, a mesa só no Pronto) é testado em packages/dominio/testes/painel-fila.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0162");

const forma = async () =>
  (
    await q<{ resultado: string; definidora: boolean; caminho: string[] | null; volatil: string }>(
      `SELECT pg_get_function_result(p.oid) AS resultado, p.prosecdef AS definidora, p.proconfig AS caminho, p.provolatile AS volatil
       FROM pg_proc p WHERE p.oid = 'painel_fila(text)'::regprocedure`,
    )
  )[0]!;
const definicao = async () => (await q<{ d: string }>("SELECT pg_get_functiondef('painel_fila(text)'::regprocedure) AS d"))[0]!.d;
const pode = async (papel: string) => (await q<{ ok: boolean }>("SELECT has_function_privilege($1, 'painel_fila(text)', 'EXECUTE') AS ok", [papel]))[0]!.ok;
const SEGURA = { definidora: true, caminho: ["search_path=pg_catalog, public, pg_temp"], volatil: "s" };
const SETE = "TABLE(senha integer, situacao text, pronto_em timestamp with time zone, modo text, origem text, mesa text, mesa_numero integer)";
const CINCO = "TABLE(senha integer, situacao text, pronto_em timestamp with time zone, modo text, origem text)";

describe("migração 0162: a mesa no Pronto da TV", () => {
  it("ida, volta e ida: sete colunas na ida; na volta, a função da 0157 letra por letra; a mesma segurança", { timeout: 120_000 }, async () => {
    const da0157 = await definicao();
    expect(await forma()).toEqual({ resultado: CINCO, ...SEGURA });
    await ida();
    expect(await forma()).toEqual({ resultado: SETE, ...SEGURA });
    expect(await definicao()).toMatch(/p\.tipo = 'mesa'/);
    expect(await reverterUltima(URL, calado)).toBe("0162");
    expect(await forma()).toEqual({ resultado: CINCO, ...SEGURA });
    expect(await definicao()).toBe(da0157);
    await ida();
    expect(await forma()).toEqual({ resultado: SETE, ...SEGURA });
  });

  it("só o erp_totem executa (nem PUBLIC, nem a gestão, nem o worker, nem a loja)", async () => {
    expect(await pode("erp_totem")).toBe(true);
    for (const papel of ["public", "erp_app", "erp_worker", "erp_loja"]) expect(await pode(papel), papel).toBe(false);
  });

  it("sem TV pareada com aquele token: recusada (42501), como antes", async () => {
    await expect(q("SELECT * FROM painel_fila($1)", ["b".repeat(64)])).rejects.toThrow(/TV não pareada ou revogada/);
  });
});
