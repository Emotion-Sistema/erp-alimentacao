/**
 * As tarefas agendadas do worker (pg-boss `schedule`, que também mora no PostgreSQL): cada uma é uma linha da lista passada
 * a `agendarTarefas`. A fila "stately" evita acumular; duas execuções juntas não repetem aviso (cada tarefa se protege no
 * banco, dito na lista).
 */
import type { PgBoss } from "pg-boss";

export type TarefaAgendada = {
  fila: string;
  /** Formato cron, no fuso da loja. */
  horario: string;
  fazer: () => Promise<void>;
  /** Também roda quando o worker liga (depois de uma implantação ou de uma queda). */
  aoSubir?: true;
  /** Com o worker fora na hora marcada, manda uma só pelas que passaram (`missed: once`). */
  recuperarPerdida?: true;
};

export async function agendarTarefas(boss: PgBoss, fuso: string, tarefas: readonly TarefaAgendada[]): Promise<void> {
  for (const t of tarefas) {
    await boss.createQueue(t.fila, { policy: "stately" });
    await boss.work(t.fila, () => t.fazer());
    await boss.schedule(t.fila, t.horario, null, { tz: fuso, ...(t.recuperarPerdida ? { missed: "once" as const } : {}) });
    if (t.aoSubir) await boss.send(t.fila, null);
  }
}
