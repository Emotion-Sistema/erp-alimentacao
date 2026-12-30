/**
 * Migração 0206 (a marca de convênio das boas-vindas com a regra do online: o Clube ligado e o presente em pontos com o valor;
 * revisão 3 do PR 737, L1), com o executor de verdade, num banco só deste arquivo, apagado no fim: a ida troca só a função
 * do gatilho; a volta devolve a da 0201 letra por letra; ida de novo. A regra está em
 * packages/dominio/testes/entregas-na-entrega.teste.ts. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0206");

const funcao = async () =>
  (await q<{ d: string }>("SELECT pg_get_functiondef('pedido_conta_evento_boas_vindas_convenio'::regproc) AS d"))[0]!.d;
const gatilho = async () =>
  (await q<{ g: string }>("SELECT pg_get_triggerdef(oid) AS g FROM pg_trigger WHERE tgname = 'pedido_conta_evento_boas_vindas_convenio'")).map((x) => x.g);

describe("migração 0206: a marca de convênio das boas-vindas confere o Clube ligado", () => {
  it("ida, volta e ida de novo: só a função muda; a volta devolve a da 0201 letra por letra", { timeout: 120_000 }, async () => {
    const antes = await funcao();
    const gatilhoAntes = await gatilho();
    expect(antes).not.toMatch(/clube_versao_vigente/);
    await ida();
    const depois = await funcao();
    expect(depois).toMatch(/clube_regras_versao x WHERE x\.id = clube_versao_vigente\(\)\), false\)/);
    expect(depois).toMatch(/cfg\.beneficio <> 'pontos' OR cfg\.valor IS NULL/);
    expect(await gatilho()).toEqual(gatilhoAntes);
    expect((await q<{ p: boolean }>("SELECT has_function_privilege('public', 'pedido_conta_evento_boas_vindas_convenio()', 'EXECUTE') AS p"))[0]!.p).toBe(false);
    expect(await reverterUltima(URL, calado)).toBe("0206");
    expect(await funcao()).toBe(antes);
    await ida();
    expect(await funcao()).toBe(depois);
  });
});
