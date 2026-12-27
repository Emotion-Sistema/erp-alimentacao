/** A limpeza da loja online, com o worker de verdade: ao subir, tira o contato dos pedidos que já podem ficar sem ele (LGPD). */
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

it.each([{ caso: "tudo certo", limpezaFalha: false }, { caso: "com a limpeza curta falhando", limpezaFalha: true }])("$caso: tira o contato do pedido sem conta concluído há mais de 90 dias, e só dele; o registro só diz quantos", { timeout: 120_000 }, ({ limpezaFalha }) =>
  comBancoSoDoTeste(db, "limpezaloja", async (isolado, url) => {
    await isolado.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      for (const [id, dias] of [[900001, 91], [900002, 10]] as const) {
        await sql`INSERT INTO pedido (id, unidade_id, tipo, canal, aberto_por, nome) OVERRIDING SYSTEM VALUE VALUES (${id}, 1, 'retirada', 'delivery', 1, 'Fulana')`.execute(trx);
        await sql`INSERT INTO loja_pedido (id, pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
          OVERRIDING SYSTEM VALUE VALUES (${id}, ${id}, ${`chave-${id}`}, 'retirada', 1000, 0, 0, 1000)`.execute(trx);
        await sql`INSERT INTO loja_pedido_contato (loja_pedido_id, nome, telefone) VALUES (${id}, 'Fulana', '32900000000')`.execute(trx);
        await sql`INSERT INTO pedido_fim (pedido_id, situacao, por, em) VALUES (${id}, 'fechado', 1, now() - make_interval(days => ${dias}))`.execute(trx);
      }
    });
    // Só a limpeza curta usa esta tabela: as duas tarefas são independentes (revisão do PR 493, B3).
    if (limpezaFalha) await sql`ALTER TABLE cliente_codigo RENAME TO cliente_codigo_fora`.execute(isolado);
    const worker = await ligarWorker(url);
    await comWorker(() => worker, async () => {
      const doContato = () => worker.linhas.filter((l) => l.mensagem === "pedidos online sem o contato (LGPD)");
      await esperarAte("o contato sair", () => doContato().length > 0);
      expect(doContato()).toMatchObject([{ nivel: "info", pedidos: 1 }]);
      if (limpezaFalha) await esperarAte("a limpeza curta falhar", () => worker.linhas.some((l) => l.mensagem === "falha na limpeza curta da loja online"));
      expect(JSON.stringify(worker.linhas)).not.toMatch(/Fulana|32900000000/);
      const r = await sql`SELECT k.nome, k.anonimizado_em IS NOT NULL AS sem_contato FROM pedido p JOIN loja_pedido o ON o.pedido_id = p.id JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id ORDER BY p.id`.execute(isolado);
      expect(r.rows).toEqual([{ nome: "Cliente", sem_contato: true }, { nome: "Fulana", sem_contato: false }]);
    });
  }));
