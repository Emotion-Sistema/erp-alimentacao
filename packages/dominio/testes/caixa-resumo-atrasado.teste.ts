/**
 * O resumo do caixa das 23h40 quando o worker estava fora na hora: sai depois, uma vez só, com os números do DIA CERTO (o da
 * última 23h40), e não os do dia que acabou de começar. Banco só deste teste, com as linhas gravadas direto.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { diaDoResumoDevido, enviarResumosDoDia } from "../src/index";
import { bancoDeTeste, comBancoSoDoTeste } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

describe("o dia do resumo", () => {
  // Horas de São Paulo (UTC-3).
  it.each([
    ["às 23h40 em ponto: o próprio dia", "2026-12-26T23:40:00-03:00", "2026-12-26"],
    ["23h40 no banco, com este processo 1 minuto atrás: o próprio dia", "2026-12-26T23:39:00-03:00", "2026-12-26"],
    ["23h59: o próprio dia", "2026-12-26T23:59:59-03:00", "2026-12-26"],
    ["depois da meia-noite: o dia anterior", "2026-12-27T00:00:00-03:00", "2026-12-26"],
    ["na manhã seguinte: o dia anterior", "2026-12-27T08:15:00-03:00", "2026-12-26"],
    ["na virada do ano", "2027-01-01T00:10:00-03:00", "2026-12-31"],
  ])("%s", (_, agora, dia) => expect(diaDoResumoDevido(new Date(agora))).toBe(dia));
});

it("o resumo de ontem mandado hoje: só a loja que abriu caixa ontem, com os números e a data de ontem, uma vez", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "resumo", async (banco) => {
    const { ontem, dataDeOntem } = (
      await sql<{ ontem: string; dataDeOntem: string }>`SELECT d::text AS ontem, to_char(d, 'DD/MM') AS "dataDeOntem" FROM (SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date - 1 AS d) x`.execute(banco)
    ).rows[0]!;
    const as = (dia: string, hora: string) => sql`(${`${dia} ${hora}`}::timestamp AT TIME ZONE 'America/Sao_Paulo')`;
    await banco.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      // Loja 900001: caixa aberto e fechado ontem. Loja 900002: só abriu depois de ontem.
      for (const [sessao, unidade, abre, fecha] of [
        [900001, 900001, as(ontem, "10:00"), as(ontem, "22:00")],
        [900002, 900002, sql`${as(ontem, "10:00")} + interval '1 day'`, null],
      ] as const)
        await sql`INSERT INTO caixa_sessao (id, unidade_id, terminal_id, operador_id, aberta_em, fechada_em, fundo_centavos, fundo_detalhe, checklist, chave)
          OVERRIDING SYSTEM VALUE VALUES (${sessao}, ${unidade}, ${sessao}, ${sessao}, ${abre}, ${fecha}, 0, '{}', '[]', ${`sessao-${sessao}`})`.execute(trx);
      for (const [n, valor, em] of [
        [1, 1500, as(ontem, "12:00")],
        [2, 700, sql`${as(ontem, "00:00")} + interval '1 day'`],
      ] as const)
        await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, por, chave, em) VALUES (900001, 900001, 'pix', ${valor}, 1, ${`pagamento-${n}`}, ${em})`.execute(trx);
    });
    await sql`INSERT INTO unidade (id, empresa_id, nome) OVERRIDING SYSTEM VALUE SELECT 900000 + g, (SELECT min(id) FROM empresa), 'Loja ' || g FROM generate_series(1, 2) g`.execute(banco);

    // Dois workers juntos e uma repetição: um resumo só.
    const n = await Promise.all([enviarResumosDoDia(banco, ontem), enviarResumosDoDia(banco, ontem)]);
    expect(n[0]! + n[1]!).toBe(1);
    expect(await enviarResumosDoDia(banco, ontem)).toBe(0);
    const doSocio = (await sql<{ unidade_id: number; texto: string }>`SELECT unidade_id, texto FROM aviso WHERE tipo = 'caixa.resumo_do_dia' AND dados->>'dia' = ${ontem} AND 'dono' = ANY(para_cargos)`.execute(banco)).rows;
    expect(doSocio).toEqual([{ unidade_id: 900001, texto: expect.stringContaining(`Resumo do caixa de ${dataDeOntem}: recebido R$ 15,00 (Pix R$ 15,00)`) }]);
    expect(doSocio[0]!.texto).toContain("1 fechamento(s)");
  }));
