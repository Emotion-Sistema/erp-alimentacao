/**
 * O consumo dos últimos dias na Reposição e na sugestão de linhas (faxina, item 64): entra o movimento do primeiro ao último
 * instante do período, no dia da loja, em qualquer fuso (o da loja e o da conexão), e o banco lê só os movimentos do período,
 * não a história inteira do estoque. Tudo num banco só deste teste, com dados fictícios.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { registrarEntrada, salvarIngrediente, sugerirLinhas } from "../src/index";
import { atorDoCargo, bancoDeTeste, comBancoSoDoTeste } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

const HISTORIA = 20_000;
const [DE, ATE] = ["2026-10-12", "2026-10-18"];

/** Um ingrediente com entrada; `consumos`: gravados direto (sem os gatilhos), cada um no instante dado e com a quantidade dada. */
async function montar(b: Banco) {
  const gerente = await atorDoCargo(b, "gerente_geral");
  const { id: ingredienteId } = await salvarIngrediente(b, gerente, { nome: "Farinha do período", unidadeBase: "g", area: "cozinha" });
  await registrarEntrada(b, gerente, { itens: [{ ingredienteId, quantidade: "1000", local: "em_uso" }] });
  const lote = (await sql<{ item_id: number; lote_id: number }>`SELECT l.item_id, l.id AS lote_id FROM estoque_lote l JOIN estoque_item i ON i.id = l.item_id WHERE i.ingrediente_id = ${ingredienteId}`.execute(b)).rows[0]!;
  const consumos = async (trx: Banco, instantes: ReturnType<typeof sql>) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`WITH x AS (SELECT row_number() OVER () AS n, em, q FROM (${instantes}) y(em, q)),
        m AS (INSERT INTO estoque_movimento (id, tipo, autor_id, criado_em) OVERRIDING SYSTEM VALUE SELECT 900000 + n, 'consumo', ${gerente.usuarioId}, em FROM x)
      INSERT INTO estoque_movimento_linha (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade)
        SELECT 900000 + n, ${lote.item_id}, ${lote.lote_id}, 'cozinha', 'em_uso', false, -q FROM x`.execute(trx);
  };
  const consumo = async (trx: Banco) => (await sugerirLinhas(trx, gerente, { ingredienteId, dias: 7, ate: ATE, prazoDias: 1 })).consumo;
  return { consumos, consumo };
}
/** Uma transação sempre desfeita. */
const desfazendo = (b: Banco, fn: (trx: Banco) => Promise<void>) =>
  b
    .transaction()
    .execute(async (trx) => {
      await fn(trx);
      throw new Error("desfazer");
    })
    .catch((e: Error) => {
      if (e.message !== "desfazer") throw e;
    });

it("as bordas do período, no fuso da loja e com a conexão em qualquer fuso", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "reposborda", async (b) => {
    const { consumos, consumo } = await montar(b);
    for (const fuso of ["America/Sao_Paulo", "Pacific/Kiritimati", "Pacific/Pago_Pago"])
      for (const conexao of ["UTC", "Pacific/Kiritimati", "Pacific/Pago_Pago"])
        await desfazendo(b, async (trx) => {
          await sql`SET LOCAL session_replication_role = replica`.execute(trx);
          await sql`UPDATE unidade SET fuso_horario = ${fuso}`.execute(trx);
          await sql`SELECT set_config('TimeZone', ${conexao}, true)`.execute(trx);
          const em = (dia: string, mais: string) => sql`(${dia}::timestamp AT TIME ZONE ${fuso}) + ${mais}::interval`;
          // Dentro: 1 (o primeiro instante), 2 (o meio) e 4 (o último). Fora: 100 (a véspera) e 200 (o dia seguinte).
          await consumos(
            trx,
            sql`VALUES (${em(DE, "-1 microsecond")}, 100), (${em(DE, "0")}, 1), (${em(DE, "3 days")}, 2), (${em(ATE, "1 day -1 microsecond")}, 4), (${em(ATE, "1 day")}, 200)`,
          );
          expect(await consumo(trx), `loja em ${fuso}, conexão em ${conexao}`).toBe("7");
        });
    // O fim do horário de verão, que São Paulo já teve (18/02/2018: a hora das 23 às 24 do dia 17 passou duas vezes).
    await desfazendo(b, async (trx) => {
      await consumos(trx, sql`VALUES (timestamptz '2018-02-18 01:30:00+00', 1), (timestamptz '2018-02-18 02:30:00+00', 2), (timestamptz '2018-02-18 03:00:00+00', 200)`);
      expect((await sugerirLinhasEm(trx, b, "2018-02-17"))).toBe("3");
    });
  }),
);

/** O consumo do único ingrediente do teste até o dia dado. */
async function sugerirLinhasEm(trx: Banco, b: Banco, ate: string) {
  const { id } = (await sql<{ id: number }>`SELECT ingrediente_id AS id FROM estoque_item ORDER BY id DESC LIMIT 1`.execute(trx)).rows[0]!;
  return (await sugerirLinhas(trx, await atorDoCargo(b, "gerente_geral"), { ingredienteId: id, dias: 7, ate, prazoDias: 1 })).consumo;
}

it("lê só os movimentos do período, não a história inteira", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "reposleitura", async (b) => {
    const { consumos, consumo } = await montar(b);
    // Um ano de consumos até o fim do período, espalhados por igual: uns 380 nos 7 dias.
    await b.transaction().execute((trx) => consumos(trx, sql`SELECT ${ATE}::timestamptz - g * interval '1 year' / ${HISTORIA}::int, 1 FROM generate_series(1, ${HISTORIA}) g`));
    await sql`ANALYZE estoque_movimento`.execute(b);
    await sql`ANALYZE estoque_movimento_linha`.execute(b);
    await b.transaction().execute(async (trx) => {
      expect(Number(await consumo(trx))).toBeGreaterThan(300);
      const lidas = async (tabela: string) =>
        Number((await sql<{ n: string }>`SELECT seq_tup_read + coalesce(idx_tup_fetch, 0) AS n FROM pg_stat_xact_user_tables WHERE relname = ${tabela}`.execute(trx)).rows[0]!.n);
      expect(await lidas("estoque_movimento")).toBeLessThan(HISTORIA / 10);
      expect(await lidas("estoque_movimento_linha")).toBeLessThan(HISTORIA / 10);
    });
  }),
);
