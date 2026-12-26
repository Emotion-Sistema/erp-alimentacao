/**
 * As tarefas agendadas do worker (pg-boss), com o worker de verdade ligado num banco só deste teste: quais são, em que
 * horário e fuso, quais recuperam a hora perdida, quais rodam ao subir, e o encerramento limpo.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { bancoDeTeste, comBancoSoDoTeste } from "../../../packages/dominio/testes/apoio";
import { esperarAte, ligarWorker } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

const AGENDADAS = [
  { name: "caixa-resumo-do-dia", cron: "40 23 * * *", missed: null },
  { name: "caixa-vigia", cron: "*/5 * * * *", missed: null },
  { name: "estimativa-tempos-medidos", cron: "20 * * * *", missed: null },
  { name: "estoque-avisos-subir", cron: "*/5 * * * *", missed: null },
  { name: "estoque-avisos-validade", cron: "10 * * * *", missed: null },
  { name: "estoque-reposicao-virada", cron: "1 * * * *", missed: "once" },
  { name: "financeiro-conta-funcionario", cron: "*/5 * * * *", missed: null },
  { name: "sorvete-potes", cron: "15 * * * *", missed: "once" },
];
const AO_SUBIR = ["estoque-avisos-validade", "estoque-reposicao-virada", "sorvete-potes"];

it("agenda as 8 tarefas no fuso da loja, roda 3 ao subir e encerra sem erro", { timeout: 120_000 }, () =>
  comBancoSoDoTeste(db, "agendadas", async (isolado, url) => {
    // Um fuso diferente do padrão prova que ele vem do cadastro da loja.
    await sql`UPDATE unidade SET fuso_horario = 'America/Manaus'`.execute(isolado);
    const worker = await ligarWorker(url);
    try {
      const agenda = (
        await sql<{ name: string; cron: string; timezone: string; missed: string | null; data: unknown; politica: string }>`
          SELECT a.name, a.cron, a.timezone, a.options->>'missed' AS missed, a.data, q.policy AS politica
          FROM fila.schedule a JOIN fila.queue q ON q.name = a.name ORDER BY a.name COLLATE "C"`.execute(isolado)
      ).rows;
      expect(agenda).toEqual(AGENDADAS.map((a) => ({ ...a, timezone: "America/Manaus", data: null, politica: "stately" })));
      // As que rodam ao subir, sem as que o relógio dispara (essas levam a hora marcada em singleton_on).
      const aoSubir = async () =>
        (await sql<{ name: string; state: string }>`SELECT name, state::text FROM fila.job WHERE singleton_on IS NULL AND name NOT LIKE '\\_\\_pgboss%' ORDER BY name COLLATE "C"`.execute(isolado)).rows;
      await esperarAte("as tarefas de subir terminarem", async () => (await aoSubir()).filter((j) => AO_SUBIR.includes(j.name)).every((j) => j.state === "completed"));
      expect(await aoSubir()).toEqual(AO_SUBIR.map((name) => ({ name, state: "completed" })));
      expect(worker.linhas.filter((l) => l.nivel === "erro")).toEqual([]);
    } finally {
      expect(await worker.encerrar()).toBe(0);
    }
  }));
