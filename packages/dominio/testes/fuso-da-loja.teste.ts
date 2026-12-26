/** O fuso da loja nas consultas: o da primeira unidade; sem nenhuma, o de São Paulo. Tudo desfeito no fim. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { FUSO_DA_LOJA } from "../src/fuso-da-loja";
import { bancoDeTeste } from "./apoio";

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
