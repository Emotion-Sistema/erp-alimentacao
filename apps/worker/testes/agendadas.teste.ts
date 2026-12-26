/**
 * As tarefas agendadas do worker (pg-boss), com o worker de verdade ligado num banco só deste teste: quais são, em que
 * horário e fuso, quais recuperam a hora perdida, quais rodam ao subir, e o encerramento limpo.
 */
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { diaDoResumoDevido } from "@erp/dominio";
import { bancoDeTeste, comBancoSoDoTeste } from "../../../packages/dominio/testes/apoio";
import { agendarTarefas } from "../src/agendadas";
import { esperarAte, ligarWorker } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

const AGENDADAS = [
  { name: "caixa-resumo-do-dia", cron: "40 23 * * *", missed: "once" },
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

it("a tarefa que falha vai ao log com o nome dela, tenta de novo e termina como falha; as outras seguem", { timeout: 120_000 }, () =>
  comBancoSoDoTeste(db, "agendafalha", async (isolado, url) => {
    const boss = new PgBoss({ connectionString: url, schema: "fila", createSchema: true });
    const registros: unknown[] = [];
    let chamadas = 0;
    let boas = 0;
    await boss.start();
    try {
      await agendarTarefas(
        boss,
        "America/Sao_Paulo",
        [
          { fila: "tarefa-quebrada", horario: "0 0 1 1 *", aoSubir: true, fazer: async () => (chamadas++, Promise.reject(new Error("a tarefa quebrou"))) },
          { fila: "tarefa-boa", horario: "0 0 1 1 *", aoSubir: true, fazer: async () => void boas++ },
        ],
        (...registro) => registros.push(registro),
      );
      const estado = async (fila: string) => (await sql<{ state: string }>`SELECT state::text FROM fila.job WHERE name = ${fila} AND singleton_on IS NULL`.execute(isolado)).rows.map((j) => j.state);
      await esperarAte("a tarefa quebrada desistir", async () => (await estado("tarefa-quebrada"))[0] === "failed");
      await esperarAte("a tarefa boa terminar", async () => (await estado("tarefa-boa"))[0] === "completed");
      expect(chamadas).toBe(3);
      expect(boas).toBe(1);
      expect(registros).toEqual([["erro", "falha na tarefa agendada", { tarefa: "tarefa-quebrada", erro: "a tarefa quebrou" }]]);
    } finally {
      await boss.stop({ graceful: true, timeout: 20_000 });
    }
  }));

it("o resumo do caixa que o worker manda é o do dia da última 23h40, e não o do dia que começou", { timeout: 120_000 }, () =>
  comBancoSoDoTeste(db, "agendaresumo", async (isolado, url) => {
    // Um caixa aberto há 3 dias: a loja tem resumo a mandar tanto de ontem quanto de hoje.
    await isolado.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO caixa_sessao (unidade_id, terminal_id, operador_id, aberta_em, fundo_centavos, fundo_detalhe, checklist, chave)
        VALUES (1, 1, 1, now() - interval '3 days', 0, '{}', '[]', 'chave-do-teste')`.execute(trx);
    });
    const worker = await ligarWorker(url);
    const boss = new PgBoss({ connectionString: url, schema: "fila", createSchema: false, schedule: false, supervise: false });
    try {
      await boss.start();
      const antes = diaDoResumoDevido();
      await boss.send("caixa-resumo-do-dia", null);
      const dias = async () => (await sql<{ dia: string }>`SELECT DISTINCT dados->>'dia' AS dia FROM aviso WHERE tipo = 'caixa.resumo_do_dia'`.execute(isolado)).rows.map((x) => x.dia);
      await esperarAte("o resumo sair", async () => (await dias()).length > 0);
      // Se as 23h35 passarem no meio do teste, vale o dia de antes ou o de depois.
      expect([antes, diaDoResumoDevido()]).toContain((await dias())[0]);
    } finally {
      await boss.stop({ graceful: true, timeout: 5_000 });
      expect(await worker.encerrar()).toBe(0);
    }
  }));
