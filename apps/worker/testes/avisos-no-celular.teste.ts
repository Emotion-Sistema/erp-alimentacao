/**
 * Os avisos no celular no worker de verdade, num banco só deste teste: uma campanha do Clube demorada não segura os avisos
 * do pedido (loja) nem os da equipe. A demora é uma trava na tabela que só a volta das ofertas usa; sem as chaves do Web
 * Push o worker não manda nada, mas cada volta encerra e limpa as inscrições que terminaram, e é isso que o teste olha.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { bancoDeTeste, comBancoSoDoTeste } from "../../../packages/dominio/testes/apoio";
import { aquecerWorker, comWorker, esperarAte, ligarWorker, PRAZO_PARA_AQUECER_MS, type WorkerLigado } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
// A compilação a frio fica fora do prazo do "worker no ar" (apoio.ts, PRAZO_PARA_AQUECER_MS).
beforeAll(aquecerWorker, PRAZO_PARA_AQUECER_MS);
afterAll(() => db.destroy());

/** Um aparelho cuja sessão ou pedido já terminou: a próxima volta tem de encerrar e limpar (gravado direto, sem gatilhos). */
const aparelhoTerminado = (banco: Banco, tabela: string, dono: string, valores: string) =>
  banco.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql.raw(`INSERT INTO ${tabela} (id, ${dono}, endpoint, p256dh, auth, endpoint_resumo) OVERRIDING SYSTEM VALUE
      VALUES (900001, ${valores}, 'https://fcm.googleapis.com/x', repeat('A', 87), repeat('B', 22), sha256('x'))`).execute(trx);
  });
const limpa = async (banco: Banco, tabela: string) => (await sql`SELECT 1 FROM ${sql.table(tabela)} WHERE id = 900001 AND limpa_em IS NOT NULL`.execute(banco)).rows.length === 1;

/** Quantas conexões do worker esperam uma trava com esta tabela na consulta. */
const paradasEm = async (banco: Banco, tabela: string) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE ${`%${tabela}%`}`.execute(banco)).rows[0]!.n;

it("com os avisos da loja falhando, a volta espera a equipe acabar: a da equipe nunca roda duas vezes junta", { timeout: 120_000 }, () =>
  comBancoSoDoTeste(db, "avisoserro", async (isolado, url) => {
    // Só os avisos da loja usam esta tabela: sem ela, toda volta deles falha na hora.
    await sql`ALTER TABLE loja_aviso_inscricao_fim RENAME TO loja_aviso_inscricao_fim_fora`.execute(isolado);
    let worker: WorkerLigado | undefined;
    await comWorker(() => worker, async () => {
      await isolado.transaction().execute(async (trava) => {
        await sql`LOCK TABLE equipe_aviso_inscricao IN ACCESS EXCLUSIVE MODE`.execute(trava);
        worker = await ligarWorker(url);
        await esperarAte("os avisos da loja falharem", () => worker!.linhas.some((l) => l.mensagem === "falha nos avisos no celular"));
        await esperarAte("a volta da equipe parar na trava", async () => (await paradasEm(isolado, "equipe_aviso_inscricao")) === 1);
        await new Promise((ok) => setTimeout(ok, 6_000));
        expect(await paradasEm(isolado, "equipe_aviso_inscricao")).toBe(1);
      });
    });
  }));

it("a campanha demorada não segura os avisos do pedido nem os da equipe, nunca roda duas vezes junta, e termina no encerramento", { timeout: 120_000 }, () =>
  comBancoSoDoTeste(db, "avisoscel", async (isolado, url) => {
    await isolado.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO loja_pedido (id, pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, criado_em)
        OVERRIDING SYSTEM VALUE VALUES (900001, 900001, 'chave-900001', 'retirada', 1000, 0, 0, 1000, now() - interval '1 year')`.execute(trx);
    });
    const paradas = () => paradasEm(isolado, "clube_ofertas_inscricao_fim");

    let worker: Awaited<ReturnType<typeof ligarWorker>> | undefined;
    let saida: Promise<number | null> | undefined;
    try {
      await isolado.transaction().execute(async (trava) => {
        await sql`LOCK TABLE clube_ofertas_inscricao_fim IN ACCESS EXCLUSIVE MODE`.execute(trava);
        worker = await ligarWorker(url);
        await esperarAte("a volta das ofertas parar na trava", async () => (await paradas()) === 1);
        // Com a campanha parada, os outros dois continuam: duas vezes seguidas, para passar da volta que já estava rodando.
        await aparelhoTerminado(isolado, "loja_aviso_inscricao", "loja_pedido_id, etapa_inicial", "900001, 'pago'");
        await aparelhoTerminado(isolado, "equipe_aviso_inscricao", "usuario_id, sessao_id", "1, 900001");
        await esperarAte("a loja limpar o aparelho", () => limpa(isolado, "loja_aviso_inscricao"), 15_000);
        await esperarAte("a equipe limpar o aparelho", () => limpa(isolado, "equipe_aviso_inscricao"), 15_000);
        // Passou pelo menos uma vez da campanha (a cada 5 s) e ela não começou de novo por cima.
        await new Promise((ok) => setTimeout(ok, 5_500));
        expect(await paradas()).toBe(1);
        // Encerrar espera a campanha em andamento: com ela parada, o processo não sai.
        saida = worker.encerrar();
        await esperarAte("o worker receber o pedido de encerrar", () => worker!.linhas.some((l) => l.mensagem.startsWith("encerrando")));
        expect(await Promise.race([saida, new Promise((ok) => setTimeout(() => ok("esperando"), 1_500))])).toBe("esperando");
      });
      expect(await saida).toBe(0);
      expect(worker!.linhas.filter((l) => l.nivel === "erro")).toEqual([]);
    } finally {
      await worker?.encerrar();
    }
  }));
