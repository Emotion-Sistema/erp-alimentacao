/**
 * A limpeza dos avisos no celular (loja e Clube) roda a cada 5 segundos: ela só pode ler as inscrições que ainda têm os
 * dados do aparelho (os índices `*_com_dados`), nunca a história toda. Banco só deste teste, com 20 mil inscrições já
 * encerradas e limpas em cada tabela (gravadas direto, sem os gatilhos).
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { encerrarELimparAvisos } from "../src/index";
import { limparOfertasDoClube } from "../src/clube-avisos-envio";
import { bancoDeTeste, comBancoSoDoTeste } from "./apoio";

const HISTORIA = 20_000;
let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

const VIVA = sql`'https://fcm.googleapis.com/x', repeat('A', 87), repeat('B', 22), sha256('x')`;

async function montar(banco: Banco) {
  await banco.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    // Pedidos: 900001 de um ano atrás (o link venceu) e 900002 de agora.
    await sql`INSERT INTO loja_pedido (id, pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, criado_em)
      OVERRIDING SYSTEM VALUE SELECT id, id, 'chave-' || id, 'retirada', 1000, 0, 0, 1000, em
      FROM (VALUES (900001, now() - interval '1 year'), (900002, now())) AS p(id, em)`.execute(trx);
    for (const [tabela, dono] of [["loja_aviso_inscricao", sql`loja_pedido_id, etapa_inicial`], ["clube_ofertas_inscricao", sql`conta_id, sessao_id`]] as const) {
      const donoVelho = tabela === "loja_aviso_inscricao" ? sql`900001, 'pago'` : sql`900001, 900001`;
      const donoNovo = tabela === "loja_aviso_inscricao" ? sql`900002, 'pago'` : sql`900001, 900001`;
      const t = sql.table(tabela);
      const fim = sql.table(`${tabela}_fim`);
      await sql`INSERT INTO ${t} (id, ${dono}, endpoint_resumo, criada_em, limpa_em) OVERRIDING SYSTEM VALUE
        SELECT g, ${donoVelho}, sha256('x'), now() - interval '1 year', now() - interval '1 year' FROM generate_series(1, ${HISTORIA}) g`.execute(trx);
      await sql`INSERT INTO ${fim} (inscricao_id, motivo) SELECT g, 'cliente' FROM generate_series(1, ${HISTORIA}) g`.execute(trx);
      // 100001: ainda ligada, mas não vale mais; 100002: ligada (na loja, valendo); 100003: já encerrada, falta limpar.
      await sql`INSERT INTO ${t} (id, ${dono}, endpoint, p256dh, auth, endpoint_resumo) OVERRIDING SYSTEM VALUE
        VALUES (100001, ${donoVelho}, ${VIVA}), (100002, ${donoNovo}, ${VIVA}), (100003, ${donoNovo}, ${VIVA})`.execute(trx);
      await sql`INSERT INTO ${fim} (inscricao_id, motivo) VALUES (100003, 'cliente')`.execute(trx);
    }
  });
  await sql`ANALYZE loja_aviso_inscricao`.execute(banco);
  await sql`ANALYZE loja_aviso_inscricao_fim`.execute(banco);
  await sql`ANALYZE clube_ofertas_inscricao`.execute(banco);
  await sql`ANALYZE clube_ofertas_inscricao_fim`.execute(banco);
}

/** Roda `fazer` numa transação e conta, pelo próprio PostgreSQL, quantas linhas da tabela ela leu. */
async function contandoLeituras<T>(banco: Banco, tabela: string, fazer: (trx: Banco) => Promise<T>) {
  return banco.transaction().execute(async (trx) => {
    const r = await fazer(trx);
    const lidas = Number((await sql<{ n: string }>`SELECT seq_tup_read + coalesce(idx_tup_fetch, 0) AS n FROM pg_stat_xact_user_tables WHERE relname = ${tabela}`.execute(trx)).rows[0]!.n);
    return { r, lidas };
  });
}
const estado = async (banco: Banco, tabela: string) =>
  (await sql<{ id: string; motivo: string | null; limpa: boolean }>`
    SELECT i.id::text, f.motivo, i.limpa_em IS NOT NULL AS limpa FROM ${sql.table(tabela)} i LEFT JOIN ${sql.table(`${tabela}_fim`)} f ON f.inscricao_id = i.id WHERE i.id > ${HISTORIA} ORDER BY i.id`.execute(banco)).rows;

it("encerra e limpa só o que falta, sem reler as inscrições já limpas", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "limpeza", async (banco) => {
    await montar(banco);

    const loja = await contandoLeituras(banco, "loja_aviso_inscricao", (trx) => encerrarELimparAvisos(trx));
    expect(loja.r).toEqual({ encerradas: 1, limpas: 2 });
    expect(await estado(banco, "loja_aviso_inscricao")).toEqual([
      { id: "100001", motivo: "link_vencido", limpa: true },
      { id: "100002", motivo: null, limpa: false },
      { id: "100003", motivo: "cliente", limpa: true },
    ]);

    const clube = await contandoLeituras(banco, "clube_ofertas_inscricao", (trx) => limparOfertasDoClube(trx));
    expect(clube.r).toEqual({ encerradas: 2, canceladas: 0, limpas: 3 });
    expect(await estado(banco, "clube_ofertas_inscricao")).toEqual([
      { id: "100001", motivo: "saiu_da_conta", limpa: true },
      { id: "100002", motivo: "saiu_da_conta", limpa: true },
      { id: "100003", motivo: "cliente", limpa: true },
    ]);

    // As já limpas não são relidas (sem o filtro, cada volta lia as 20 mil).
    expect(loja.lidas).toBeLessThan(100);
    expect(clube.lidas).toBeLessThan(100);
  }));
