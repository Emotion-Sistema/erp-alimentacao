/**
 * Migração 0161 (Totem T5-2a: o cartão presencial no motor do totem; decisão 0066, H240 a H249), com o executor de verdade, num
 * banco só deste arquivo, apagado no fim: as migrações de depois e a própria 0161 voltam antes; a ida cria as tabelas, as
 * funções e as regras; a volta sem dados tira tudo (e as regras da cobrança voltam às da 0076); ida de novo; com uma marca do
 * simulador gravada, a volta é recusada (RC-17). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0161");

const TABELAS = ["cartao_presencial_simulador_marca", "totem_cartao_cobranca", "totem_terminal"];
const FUNCOES = [
  "cartao_presencial_simulador_cancelar",
  "cartao_presencial_simulador_consultar",
  "cartao_presencial_simulador_iniciar",
  "cartao_presencial_simulador_linha",
  "cartao_presencial_simulador_terminar",
  "loja_pagamento_cartao_com_terminal",
  "loja_pagamento_cartao_presencial",
  "totem_cartao_cobranca_confere",
  "totem_cartao_terminal",
  "totem_terminal_confere",
];
const tabelas = async () => (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_name = ANY($1) ORDER BY 1", [TABELAS])).map((x) => x.t);
const funcoes = async () => (await q<{ f: string }>("SELECT proname AS f FROM pg_proc WHERE proname = ANY($1) ORDER BY 1", [FUNCOES])).map((x) => x.f);
const forma = async () => (await q<{ d: string }>("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'loja_pagamento_forma_check'"))[0]!.d;

const regrasDoTotem = async () =>
  (
    await q<{ funcao: string; gatilho: string }>(
      "SELECT pg_get_functiondef('loja_pagamento_pelo_totem'::regproc) AS funcao, (SELECT pg_get_triggerdef(oid) FROM pg_trigger WHERE tgname = 'totem_cobranca_encerrada_solta_reserva') AS gatilho",
    )
  )[0]!;

describe("migração 0161: o cartão presencial do totem; ida, volta, ida e volta recusada com dados", () => {
  it("ida, volta sem dados (tudo sai e as regras da cobrança voltam às da 0076), ida de novo e volta recusada com uma marca do simulador", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    expect(await forma()).not.toMatch(/cartao_presencial/);
    // A regra do papel do totem na cobrança (0120) e o gatilho que solta a reserva (0135), como estavam antes da 0161.
    const antes = await regrasDoTotem();

    // 1. Ida.
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await funcoes()).toEqual(FUNCOES);
    expect(await forma()).toMatch(/cartao_presencial/);

    // 2. Volta sem dados: nada fica.
    expect(await reverterUltima(URL, calado)).toBe("0161");
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    expect(await forma()).not.toMatch(/cartao_presencial/);
    // A volta devolve a função da 0120 e o WHEN do gatilho da 0135, iguais aos de antes.
    expect(await regrasDoTotem()).toEqual(antes);

    // 3. Ida de novo. O simulador: uma cobrança esperando por terminal, o prazo de 30 s a 3 h e o cancelamento.
    await ida();
    expect((await q("SELECT * FROM cartao_presencial_simulador_iniciar('MIG0161A', 'T0161', 100, 60)"))[0]).toMatchObject({ referencia: "MIG0161A", fim: null });
    await expect(q("SELECT * FROM cartao_presencial_simulador_iniciar('MIG0161B', 'T0161', 100, 60)")).rejects.toThrow(/já tem uma cobrança esperando/);
    await expect(q("SELECT * FROM cartao_presencial_simulador_iniciar('MIG0161C', 'T0162', 100, 29)")).rejects.toThrow(/cobrança inválida/);
    expect((await q("SELECT * FROM cartao_presencial_simulador_cancelar('MIG0161A')"))[0]).toMatchObject({ fim: "cancelado" });
    // Com uma marca do simulador gravada, a volta é recusada (o histórico não se apaga) e a 0161 continua aplicada.
    await q("INSERT INTO cartao_presencial_simulador_marca (referencia, marca) VALUES ('MIG0161A', 'prazo_passou')");
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0161 não volta/);
    expect(await tabelas()).toEqual(TABELAS);
  });
});
