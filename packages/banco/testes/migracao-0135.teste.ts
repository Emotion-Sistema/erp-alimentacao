/**
 * Migração 0135 (totem, depois do PR T2a: a reserva do pedido do totem sai junto com a cobrança encerrada pelo papel do totem, e
 * o pedido com reserva ativa conta nos 2 esperando o Pix; decisão 0066, H40 e H56), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim: as migrações de depois e a própria 0135 voltam antes; a ida cria o gatilho e troca as duas
 * contas; a volta tira o gatilho e devolve as contas da 0120; ida de novo. As regras em si têm teste no papel do totem
 * (packages/dominio/testes/totem-pedido.teste.ts). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0135");

const estado = async () =>
  (
    await q<{ gatilho: boolean; funcao: boolean; na_hora: boolean; abertas: boolean }>(`SELECT
      EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'totem_cobranca_encerrada_solta_reserva') AS gatilho,
      to_regproc('totem_cobranca_encerrada_solta_reserva') IS NOT NULL AS funcao,
      position('estoque_reserva' IN pg_get_functiondef('totem_pedidos_na_hora(integer)'::regprocedure)) > 0 AS na_hora,
      position('estoque_reserva' IN pg_get_functiondef('totem_cobrancas_abertas()'::regprocedure)) > 0 AS abertas`)
  )[0];

describe("migração 0135: a reserva do totem com a cobrança", () => {
  it("volta e vai de novo: o gatilho e as duas contas com a reserva ativa só com a 0135; sem PUBLIC no gatilho", { timeout: 120_000 }, async () => {
    expect(await estado()).toEqual({ gatilho: false, funcao: false, na_hora: false, abertas: false });
    await ida();
    expect(await estado()).toEqual({ gatilho: true, funcao: true, na_hora: true, abertas: true });
    expect((await q<{ p: boolean }>("SELECT has_function_privilege('public', 'totem_cobranca_encerrada_solta_reserva()', 'EXECUTE') AS p"))[0]!.p).toBe(false);
    expect(await reverterUltima(URL, calado)).toBe("0135");
    expect(await estado()).toEqual({ gatilho: false, funcao: false, na_hora: false, abertas: false });
    await ida();
    expect(await estado()).toEqual({ gatilho: true, funcao: true, na_hora: true, abertas: true });
  });
});
