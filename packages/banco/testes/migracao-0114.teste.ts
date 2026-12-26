/**
 * Migração 0114 (Clube E-MOTION, parte 5e: o limite de unidades do membro segue o item deixado "para depois"; decisão 0072,
 * H197), com o executor de verdade, num banco só deste arquivo, apagado no fim: as migrações de depois e a própria 0114 voltam
 * antes; a ida troca só a função (a origem pelo veio_de), com o caminho de busca fixo e as mesmas permissões; a volta
 * devolve a da 0112 letra por letra; ida de novo. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { migrar, reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, depois } = bancoDaMigracao("0114");

const F = "clube_mesa_quantidade_do_dono(integer)";
const definicao = async () => (await q<{ d: string }>("SELECT pg_get_functiondef($1::regprocedure) AS d", [F]))[0]!.d;
const estado = async () =>
  (
    await q<Record<string, unknown>>(
      `SELECT p.proconfig AS config, p.prosecdef AS definer, p.provolatile AS volatil,
        has_function_privilege('public', p.oid, 'EXECUTE') AS publico,
        has_function_privilege('erp_loja', p.oid, 'EXECUTE') AS loja
       FROM pg_proc p WHERE p.oid = $1::regprocedure`,
      [F],
    )
  )[0]!;

describe("migração 0114: o limite do membro segue o item deixado para depois; ida, volta letra por letra e ida", () => {
  it("a volta devolve a função da 0112; a ida olha a origem pelo veio_de, com as mesmas permissões", { timeout: 120_000 }, async () => {
    // Antes (a 0114 voltou no começo): a função da 0112.
    const volta = await definicao();
    const antes = await estado();
    expect(volta).not.toContain("veio_de");
    expect(volta).toContain("x.pedido_item_id = i.id");
    expect(antes).toMatchObject({ config: ["search_path=pg_catalog, public, pg_temp"], definer: false, volatil: "s", publico: false, loja: false });

    expect(await migrar(URL, calado)).toEqual(["0114", ...[...depois].reverse()]);
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    const ida = await definicao();
    expect(ida).toContain("WITH RECURSIVE origem");
    expect(ida).toContain("a.id = o.veio_de");
    expect(await estado()).toEqual(antes);

    expect(await reverterUltima(URL, calado)).toBe("0114");
    expect(await definicao()).toBe(volta);
    expect(await estado()).toEqual(antes);
    expect(await migrar(URL, calado)).toEqual(["0114", ...[...depois].reverse()]);
    for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
    expect(await definicao()).toBe(ida);
  });
});
