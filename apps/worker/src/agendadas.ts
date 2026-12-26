/**
 * As tarefas agendadas do worker (pg-boss `schedule`, que também mora no PostgreSQL): cada uma é uma linha da lista passada
 * a `agendarTarefas`. A fila "stately" evita acumular; duas execuções juntas não repetem aviso (cada tarefa se protege no
 * banco, dito na lista).
 * A tarefa que falha vai ao log e o erro segue para o pg-boss, que tenta de novo (3 vezes ao todo) e depois só marca
 * "failed" na tabela dele, sem avisar ninguém: sem o registro aqui, uma tarefa podia parar por semanas em silêncio.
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

/**
 * De quanto em quanto tempo cada tarefa pergunta ao banco se chegou a vez dela. O padrão do pg-boss (2 s) eram 4 consultas por
 * segundo para tarefas de 5 em 5 minutos ou mais espaçadas. A tarefa pode começar até 30 s depois da hora marcada (nenhuma
 * depende do segundo: o resumo das 23h40 sai no mesmo dia, e a virada roda à 00:01). Quem marca a hora é outra parte do
 * pg-boss, que continua igual: a tarefa fica gravada na fila e espera a pergunta seguinte.
 */
export const PERGUNTAR_A_CADA_S = 30;

type Registrar = (nivel: string, mensagem: string, extra: Record<string, unknown>) => void;

export async function agendarTarefas(boss: PgBoss, fuso: string, tarefas: readonly TarefaAgendada[], registrar: Registrar, perguntarACadaS = PERGUNTAR_A_CADA_S): Promise<void> {
  for (const t of tarefas) {
    // O mesmo erro (as novas tentativas vêm em seguida) vai ao log no máximo uma vez por minuto.
    let ultimo = { texto: "", em: 0 };
    await boss.createQueue(t.fila, { policy: "stately" });
    // Antes do `work`: ele pergunta ao banco assim que liga, e a tarefa de subir já está lá (depois dele, esperaria 30 s).
    if (t.aoSubir) await boss.send(t.fila, null);
    await boss.work(t.fila, { pollingIntervalSeconds: perguntarACadaS }, async () => {
      try {
        await t.fazer();
      } catch (erro) {
        const texto = erro instanceof Error ? erro.message : String(erro);
        if (texto !== ultimo.texto || Date.now() - ultimo.em > 60_000) {
          registrar("erro", "falha na tarefa agendada", { tarefa: t.fila, erro: texto });
          ultimo = { texto, em: Date.now() };
        }
        throw erro;
      }
    });
    await boss.schedule(t.fila, t.horario, null, { tz: fuso, ...(t.recuperarPerdida ? { missed: "once" as const } : {}) });
  }
}
