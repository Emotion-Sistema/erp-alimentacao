/** O fuso da loja nas consultas: o da primeira unidade; sem nenhuma, o de São Paulo. Tudo desfeito no fim. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { etiquetasDoMovimento, listarEntradas, registrarEntrada, salvarIngrediente } from "../src/index";
import { FUSO_DA_LOJA } from "../src/fuso-da-loja";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

/** O dia (no fuso da loja) de um instante logo depois da meia-noite de São Paulo. */
const dia = async (trx: Banco) => (await sql<{ d: string }>`SELECT ((timestamptz '2026-12-27 00:30:00-03') AT TIME ZONE ${FUSO_DA_LOJA})::date::text AS d`.execute(trx)).rows[0]!.d;

it("vale o fuso da primeira unidade; as outras não contam; sem unidade, São Paulo", async () => {
  await db
    .transaction()
    .execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`DELETE FROM unidade`.execute(trx);
      expect(await dia(trx)).toBe("2026-12-27");
      await sql`INSERT INTO unidade (id, empresa_id, nome, fuso_horario) OVERRIDING SYSTEM VALUE VALUES (2, 1, 'Segunda', 'America/Sao_Paulo'), (1, 1, 'Primeira', 'America/Manaus')`.execute(trx);
      expect(await dia(trx)).toBe("2026-12-26");
      throw new Error("desfazer");
    })
    .catch((e: Error) => {
      if (e.message !== "desfazer") throw e;
    });
});

it("entradas do estoque: o filtro de datas e o dia da etiqueta seguem o fuso da loja", async () => {
  await prepararDados(db);
  const gerente = await atorDoCargo(db, "gerente_geral");
  const ingrediente = await salvarIngrediente(db, gerente, { nome: `Bacon do fuso ${randomUUID().slice(0, 8)}`, unidadeBase: "g", area: "cozinha" });
  const { movimentoId } = await registrarEntrada(db, gerente, { itens: [{ ingredienteId: ingrediente.id, quantidade: "1", local: "em_uso" }] });
  await db
    .transaction()
    .execute(async (trx) => {
      // Sem os gatilhos (o movimento é imutável): a entrada foi às 00:30 de São Paulo, 23:30 da véspera em Manaus.
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE estoque_movimento SET criado_em = '2026-12-27 00:30:00-03' WHERE id = ${movimentoId}::bigint`.execute(trx);
      await sql`UPDATE estoque_lote SET criado_em = '2026-12-27 00:30:00-03', etiqueta = coalesce(etiqueta, 'FUSO-001') WHERE movimento_id = ${movimentoId}::bigint`.execute(trx);
      const aparece = async (filtro: { desde?: string; ate?: string }) => (await listarEntradas(trx, gerente, { ...filtro, antesDe: String(BigInt(movimentoId) + 1n), limite: 1 })).some((e) => e.movimentoId === movimentoId);
      for (const [fuso, diaCerto, vespera, seguinte] of [
        ["America/Sao_Paulo", "2026-12-27", "2026-12-26", "2026-12-28"],
        ["America/Manaus", "2026-12-26", "2026-12-25", "2026-12-27"],
      ] as const) {
        await sql`UPDATE unidade SET fuso_horario = ${fuso}`.execute(trx);
        expect((await etiquetasDoMovimento(trx, movimentoId)).map((e) => e.dia)).toEqual([diaCerto]);
        expect([await aparece({ desde: diaCerto, ate: diaCerto }), await aparece({ desde: seguinte }), await aparece({ ate: vespera })]).toEqual([true, false, false]);
      }
      throw new Error("desfazer");
    })
    .catch((e: Error) => {
      if (e.message !== "desfazer") throw e;
    });
});
