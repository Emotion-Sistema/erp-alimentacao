/**
 * Fotografia da vigia do caixa (faxina, item 31): o que conta como "hoje" nos descontos, convênios e estornos do operador é o
 * dia da loja (São Paulo), da meia-noite em diante; o de ontem, por um instante que seja, não conta, nem o de outro operador.
 * Num banco só deste teste (os lançamentos são postos direto, com os gatilhos desligados). Só dados fictícios.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { LIMITES_DA_VIGIA, vigiarDescontoOuEstorno } from "../src/index";
import { atorDoCargo, bancoDeTeste, comBancoSoDoTeste, naMesmaJanela } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(async () => {
  await db.destroy();
});

/** A meia-noite de hoje em São Paulo; "ontem" é um microssegundo antes. */
const MEIA_NOITE = sql`((clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date)::timestamp AT TIME ZONE 'America/Sao_Paulo'`;
const ONTEM = sql`${MEIA_NOITE} - interval '1 microsecond'`;
const AGORA = sql`clock_timestamp()`;

it("5 descontos ou estornos hoje alertam uma vez; 20 convênios, à parte; ontem e outro operador não contam", { timeout: 60_000 }, async () => {
  await comBancoSoDoTeste(db, "vigia", async (b) => {
    const [a, outro] = [await atorDoCargo(b, "caixa"), await atorDoCargo(b, "gerente_geral")];
    const unidadeId = a.unidadeId!;
    let n = 0;
    const semGatilho = (fn: (trx: Banco) => Promise<unknown>) =>
      b.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await fn(trx);
      });
    const desconto = (por: number, em: ReturnType<typeof sql>, tipo: "porcento" | "valor" | "cortesia" | "convenio" | "nenhum" | "funcionario" = "valor", quantos = 1) =>
      semGatilho(async (trx) => {
        for (let i = 0; i < quantos; i++) {
          const conv = tipo === "convenio";
          await sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, valor_centavos, itens, motivo, autorizado_por, funcionario_id, chave, por, em, convenio_versao_id, convenio_pessoa_id, convenio_valor_centavos, convenio_dia)
            VALUES (1, ${tipo}, ${tipo === "porcento" || tipo === "funcionario" ? 10 : null}, ${tipo === "valor" || conv ? 100 : null}, ${tipo === "cortesia" || conv ? sql`'[{"itemId":1,"quantidade":1}]'::jsonb` : null}, 'Teste da vigia',
              ${outro.usuarioId}, ${tipo === "funcionario" ? outro.usuarioId : null}, ${`teste-vigia-${++n}`}, ${por}, ${em}, ${conv ? 1 : null}, ${conv ? 1 : null}, ${conv ? 900 : null}, ${conv ? sql`current_date` : null})`.execute(trx);
        }
      });
    const estorno = (por: number, em: ReturnType<typeof sql>) =>
      semGatilho((trx) => sql`INSERT INTO pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por, em) VALUES (${1_000_000 + ++n}, 1, 'Teste da vigia', ${por}, ${por}, ${em})`.execute(trx));
    const vigiar = () => b.transaction().execute((trx) => vigiarDescontoOuEstorno(trx, unidadeId, a.usuarioId));
    const alertas = async () => (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo LIKE 'caixa.muitos%' ORDER BY id`.execute(b)).rows.map((x) => x.texto);

    // Virar o dia no meio recomeçaria a contagem: então recomeça do zero (a virada do dia da loja é sempre uma virada de hora).
    await naMesmaJanela(b, ["hora"], async () => {
      await semGatilho(async (trx) => {
        for (const t of ["pedido_desconto", "pedido_pagamento_estorno", "caixa_vigia_alerta"]) await sql`DELETE FROM ${sql.table(t)}`.execute(trx);
        await sql`DELETE FROM aviso_destino WHERE aviso_id IN (SELECT id FROM aviso WHERE tipo LIKE 'caixa.muitos%')`.execute(trx);
        await sql`DELETE FROM aviso WHERE tipo LIKE 'caixa.muitos%'`.execute(trx);
      });
      // Quatro de hoje (o primeiro exatamente à meia-noite) e muitos que não contam.
      await desconto(a.usuarioId, MEIA_NOITE);
      await desconto(a.usuarioId, AGORA, "porcento");
      await desconto(a.usuarioId, AGORA, "cortesia");
      await estorno(a.usuarioId, MEIA_NOITE);
      await desconto(a.usuarioId, ONTEM, "valor", 5);
      await estorno(a.usuarioId, ONTEM);
      await desconto(a.usuarioId, sql`now() - interval '40 days'`, "valor", 5);
      await desconto(outro.usuarioId, AGORA, "valor", 5);
      await estorno(outro.usuarioId, AGORA);
      await desconto(a.usuarioId, AGORA, "nenhum");
      await desconto(a.usuarioId, AGORA, "funcionario");
      // Convênio é contado à parte: 19 de hoje e um de ontem.
      await desconto(a.usuarioId, MEIA_NOITE, "convenio", LIMITES_DA_VIGIA.conveniosNoDia - 1);
      await desconto(a.usuarioId, ONTEM, "convenio");
      await vigiar();
      expect(await alertas()).toEqual([]);

      await estorno(a.usuarioId, AGORA);
      await vigiar();
      await vigiar();
      expect(await alertas()).toEqual([`${a.nome} já lançou 5 descontos ou estornos hoje.`]);
      await desconto(a.usuarioId, AGORA, "convenio");
      await vigiar();
      await vigiar();
      expect(await alertas()).toEqual([`${a.nome} já lançou 5 descontos ou estornos hoje.`, `${a.nome} já lançou 20 descontos de convênio de empresa hoje.`]);
    });
  });
});
