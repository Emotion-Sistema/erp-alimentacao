/**
 * Migração 0178 (a loja executa clube_pontos_algum_vencido; pendência do PR 393), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim: antes, só a gestão e o worker executam; a ida dá o EXECUTE à loja; a volta tira; ida de
 * novo. Nas três, a função é a mesma: devolve só um sim ou não, SECURITY INVOKER (só lê o extrato, que a loja já lê), STABLE,
 * com o caminho de busca fixo; PUBLIC, o site e o totem nunca executam. Só permissão: nenhuma tabela muda. O que a loja faz
 * com ela está em packages/dominio/testes/clube-pontos-vencido.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { bancoDaMigracao } from "./apoio";

const { q, ida, volta } = bancoDaMigracao("0178");

const FUNCAO = "clube_pontos_algum_vencido(integer)";
const forma = async () =>
  (
    await q<{ resultado: string; definidora: boolean; caminho: string[] | null; volatil: string }>(
      `SELECT pg_get_function_result(p.oid) AS resultado, p.prosecdef AS definidora, p.proconfig AS caminho, p.provolatile AS volatil
       FROM pg_proc p WHERE p.oid = $1::regprocedure`,
      [FUNCAO],
    )
  )[0]!;
const definicao = async () => (await q<{ d: string }>("SELECT pg_get_functiondef($1::regprocedure) AS d", [FUNCAO]))[0]!.d;
const PAPEIS = ["public", "erp_app", "erp_worker", "erp_loja", "erp_totem", "erp_site", "erp_site_orcamento"];
/** Quem executa a função (uma consulta por vez: a conexão do arquivo é uma só). */
const permissoes = async () => {
  const r: Record<string, boolean> = {};
  for (const p of PAPEIS) r[p] = (await q<{ ok: boolean }>("SELECT has_function_privilege($1, $2::regprocedure, 'EXECUTE') AS ok", [p, FUNCAO]))[0]!.ok;
  return r;
};
const FORMA = { resultado: "boolean", definidora: false, caminho: ["search_path=pg_catalog, public, pg_temp"], volatil: "s" };
const SEM_A_LOJA = { public: false, erp_app: true, erp_worker: true, erp_loja: false, erp_totem: false, erp_site: false, erp_site_orcamento: false };
const COM_A_LOJA = { ...SEM_A_LOJA, erp_loja: true };

describe("migração 0178: a loja executa clube_pontos_algum_vencido", () => {
  it("antes, ida, volta e ida: só a permissão da loja muda; a função fica igual (sim ou não, sem SECURITY DEFINER, caminho fixo)", { timeout: 120_000 }, async () => {
    const antes = await definicao();
    expect(await forma()).toEqual(FORMA);
    expect(await permissoes()).toEqual(SEM_A_LOJA);
    await ida();
    expect(await forma()).toEqual(FORMA);
    expect(await permissoes()).toEqual(COM_A_LOJA);
    expect(await definicao()).toBe(antes);
    await volta();
    expect(await forma()).toEqual(FORMA);
    expect(await permissoes()).toEqual(SEM_A_LOJA);
    expect(await definicao()).toBe(antes);
    await ida();
    expect(await permissoes()).toEqual(COM_A_LOJA);
  });
});
