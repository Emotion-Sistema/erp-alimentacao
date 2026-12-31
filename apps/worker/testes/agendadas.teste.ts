/**
 * As tarefas agendadas do worker (pg-boss), com o worker de verdade ligado num banco só deste teste: quais são, em que
 * horário e fuso, quais recuperam a hora perdida, quais rodam ao subir, e o encerramento limpo.
 */
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { diaDoResumoDevido } from "@erp/dominio";
import { bancoDeTeste, comBancoSoDoTeste } from "../../../packages/dominio/testes/apoio";
import { agendarTarefas, PERGUNTAR_A_CADA_S } from "../src/agendadas";
import { aquecerWorker, comWorker, esperarAte, ligarWorker, PRAZO_PARA_AQUECER_MS, type WorkerLigado } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
// A compilação a frio fica fora do prazo do "worker no ar" (apoio.ts, PRAZO_PARA_AQUECER_MS).
beforeAll(aquecerWorker, PRAZO_PARA_AQUECER_MS);
afterAll(() => db.destroy());

const AGENDADAS = [
  { name: "caixa-resumo-do-dia", cron: "40 23 * * *", missed: "once" },
  { name: "caixa-vigia", cron: "*/5 * * * *", missed: null },
  { name: "estimativa-tempos-medidos", cron: "20 * * * *", missed: null },
  { name: "estoque-avisos-subir", cron: "*/5 * * * *", missed: null },
  { name: "estoque-avisos-validade", cron: "10 * * * *", missed: null },
  { name: "estoque-reposicao-virada", cron: "1 * * * *", missed: "once" },
  { name: "financeiro-compras-recebidas", cron: "*/5 * * * *", missed: null },
  { name: "financeiro-conta-funcionario", cron: "*/5 * * * *", missed: null },
  { name: "financeiro-contas-a-pagar-vencimento", cron: "20 * * * *", missed: null },
  { name: "financeiro-despesas-fixas", cron: "40 * * * *", missed: null },
  { name: "financeiro-faturas-do-cartao", cron: "20 * * * *", missed: null },
  { name: "financeiro-motoboys", cron: "*/5 * * * *", missed: null },
  { name: "financeiro-sem-caixa", cron: "*/5 * * * *", missed: null },
  { name: "financeiro-valores-a-receber", cron: "*/5 * * * *", missed: null },
  { name: "paineis-sem-venda", cron: "*/5 * * * *", missed: null },
  { name: "sorvete-potes", cron: "15 * * * *", missed: "once" },
];
const AO_SUBIR = ["estoque-avisos-validade", "estoque-reposicao-virada", "financeiro-compras-recebidas", "financeiro-contas-a-pagar-vencimento", "financeiro-despesas-fixas", "financeiro-faturas-do-cartao", "financeiro-motoboys", "financeiro-sem-caixa", "financeiro-valores-a-receber", "paineis-sem-venda", "sorvete-potes"];

it("agenda as 16 tarefas no fuso da loja, roda 11 ao subir e encerra sem erro", { timeout: 120_000 }, () =>
  comBancoSoDoTeste(db, "agendadas", async (isolado, url) => {
    // Um fuso diferente do padrão prova que ele vem do cadastro da loja.
    await sql`UPDATE unidade SET fuso_horario = 'America/Manaus'`.execute(isolado);
    const worker = await ligarWorker(url);
    await comWorker(() => worker, async () => {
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
    });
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
        // As 3 tentativas saem uma por pergunta: com os 30 s do servidor, o teste levaria mais de um minuto.
        1,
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
    // A tarefa das 23h40 já está na fila quando o worker liga (ele pergunta ao ligar e depois a cada 30 s).
    const boss = new PgBoss({ connectionString: url, schema: "fila", createSchema: true, schedule: false, supervise: false });
    await boss.start();
    const antes = diaDoResumoDevido();
    let worker: WorkerLigado | undefined;
    await comWorker(() => worker, async () => {
      try {
        await boss.createQueue("caixa-resumo-do-dia", { policy: "stately" });
        await boss.send("caixa-resumo-do-dia", null);
        worker = await ligarWorker(url);
        const dias = async () => (await sql<{ dia: string }>`SELECT DISTINCT dados->>'dia' AS dia FROM aviso WHERE tipo = 'caixa.resumo_do_dia'`.execute(isolado)).rows.map((x) => x.dia);
        await esperarAte("o resumo sair", async () => (await dias()).length > 0);
        // Se as 23h35 passarem no meio do teste, vale o dia de antes ou o de depois.
        expect([antes, diaDoResumoDevido()]).toContain((await dias())[0]);
      } finally {
        await boss.stop({ graceful: true, timeout: 5_000 });
      }
    });
  }));

it("a tarefa espera no máximo 30 s para começar, e a de subir entra na fila antes da primeira pergunta", async () => {
  const chamadas: unknown[][] = [];
  const anotar = (nome: string) => async (...a: unknown[]) => void chamadas.push([nome, ...a.filter((x) => typeof x !== "function")]);
  const boss = { createQueue: anotar("createQueue"), send: anotar("send"), work: anotar("work"), schedule: anotar("schedule") } as unknown as PgBoss;
  const fazer = async () => undefined;
  await agendarTarefas(boss, "America/Sao_Paulo", [
    { fila: "sobe", horario: "1 * * * *", aoSubir: true, recuperarPerdida: true, fazer },
    { fila: "comum", horario: "*/5 * * * *", fazer },
  ], () => undefined);
  expect(PERGUNTAR_A_CADA_S).toBe(30);
  expect(chamadas).toEqual([
    ["createQueue", "sobe", { policy: "stately" }],
    ["send", "sobe", null],
    ["work", "sobe", { pollingIntervalSeconds: 30 }],
    ["schedule", "sobe", "1 * * * *", null, { tz: "America/Sao_Paulo", missed: "once" }],
    ["createQueue", "comum", { policy: "stately" }],
    ["work", "comum", { pollingIntervalSeconds: 30 }],
    ["schedule", "comum", "*/5 * * * *", null, { tz: "America/Sao_Paulo" }],
  ]);
});
