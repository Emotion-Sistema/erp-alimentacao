/**
 * O laço da entrega à produção, com o worker de verdade: o erro num passo dos avisos do salão não pula os seguintes. Banco
 * só deste teste, com as linhas gravadas direto.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { bancoDeTeste, comBancoSoDoTeste } from "../../../packages/dominio/testes/apoio";
import { aquecerWorker, comWorker, esperarAte, ligarWorker, PRAZO_PARA_AQUECER_MS } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
// A compilação a frio fica fora do prazo do "worker no ar" (apoio.ts, PRAZO_PARA_AQUECER_MS).
beforeAll(aquecerWorker, PRAZO_PARA_AQUECER_MS);
afterAll(() => db.destroy());

it("com o aviso dos pedidos parados falhando, o pedido pronto que ninguém pegou continua subindo para todos", { timeout: 120_000 }, () =>
  comBancoSoDoTeste(db, "laco", async (isolado, url) => {
    await isolado.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO retirada (id, rodada_id, pedido_id, unidade_id, parte, locais, para_usuario, criada_em)
        OVERRIDING SYSTEM VALUE VALUES (900001, 900001, 900001, 1, 'tudo', '{cozinha}', 1, now() - interval '5 minutes')`.execute(trx);
    });
    // Só o aviso dos parados usa esta tabela: sem ela, todo passo dele falha.
    await sql`ALTER TABLE producao_ticket_parado RENAME TO producao_ticket_parado_fora`.execute(isolado);
    const worker = await ligarWorker(url);
    await comWorker(() => worker, async () => {
      await esperarAte("a retirada subir", async () => (await sql`SELECT 1 FROM retirada_evento WHERE retirada_id = 900001 AND tipo = 'subiu'`.execute(isolado)).rows.length === 1);
      await esperarAte("o aviso da retirada ir ao registro", () => worker.linhas.some((l) => l.mensagem === "avisos de retirada"));
      expect(worker.linhas.find((l) => l.mensagem === "avisos de retirada")).toMatchObject({ nivel: "info", desfeitas: 0, abertas: 0, subiram: 1 });
      expect(worker.linhas.filter((l) => l.nivel === "erro").map((l) => l.mensagem)).toEqual(["falha ao avisar os pedidos parados"]);
    });
  }));
