/**
 * Desligar e religar, SÓ NO TESTE, o gatilho que deixa o `aviso` só receber inserção (para envelhecer um aviso), sem esperar
 * para sempre pela trava da tabela. O `ALTER TABLE aviso DISABLE TRIGGER` pede uma trava que espera qualquer transação aberta
 * que escreveu em `aviso` em OUTRA sessão do mesmo banco. Sozinho, leva uns 0,2 s; numa suíte local de 26/12/2026 ele
 * esperou até estourar os 20 s do teste (operacao.teste.ts), e não deu para saber quem segurava.
 *
 * Aqui: a espera tem teto de 5 s (`lock_timeout`, só nesta transação; bem acima do normal e bem abaixo dos 20 s do teste).
 * Passou de 1 s, uma conexão à parte fotografa quem bloqueia (`pg_blocking_pids` só responde enquanto a espera existe). Se
 * estourar os 5 s, o erro traz a foto e quem segura trava em `aviso` naquele momento (pid, estado, início da transação,
 * consulta), para a próxima falha no CI dizer a causa. Nada é afrouxado: o teste continua falhando, só que com o motivo.
 */
import { sql, type Banco } from "@erp/banco";
import { bancoDeTeste } from "./apoio";

const ESPERA_MAXIMA = "5s";
const FOTO_DEPOIS_DE_MS = 1000;

type Sessao = Record<string, unknown>;

/** As sessões do banco (fora `pid`) com o que estão fazendo e as travas que têm em `aviso`. `soAsQueBloqueiam`: só as de `pg_blocking_pids(pid)`. */
async function sessoes(olhar: Banco, pid: number, soAsQueBloqueiam: boolean): Promise<Sessao[]> {
  const r = await sql<Sessao>`
    SELECT a.pid, a.usename, a.application_name, a.client_port, a.backend_start, a.xact_start, a.state, a.wait_event_type, a.wait_event,
      left(a.query, 300) AS consulta,
      (SELECT array_agg(l.mode ORDER BY l.mode) FROM pg_locks l WHERE l.pid = a.pid AND l.relation = 'aviso'::regclass AND l.granted) AS travas_em_aviso
    FROM pg_stat_activity a
    WHERE a.datname = current_database() AND a.pid <> ${pid} AND a.pid <> pg_backend_pid()
      AND (CASE WHEN ${soAsQueBloqueiam}::boolean THEN a.pid = ANY(pg_blocking_pids(${pid}::int))
           ELSE EXISTS (SELECT 1 FROM pg_locks l WHERE l.pid = a.pid AND l.relation = 'aviso'::regclass AND l.granted) END)
    ORDER BY a.xact_start NULLS LAST`.execute(olhar);
  return r.rows;
}

/** `ALTER TABLE aviso DISABLE TRIGGER aviso_so_insercao` na transação `trx`, com teto de espera e o diagnóstico (acima). */
export async function desligarGatilhoDoAviso(trx: Banco): Promise<void> {
  const pid = (await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(trx)).rows[0]!.pid;
  await sql`SELECT set_config('lock_timeout', ${ESPERA_MAXIMA}, true)`.execute(trx);
  const olhar = bancoDeTeste();
  const foto: { tirada: Promise<Sessao[] | string> | null } = { tirada: null };
  const relogio = setTimeout(() => {
    foto.tirada = sessoes(olhar, pid, true).catch((e: unknown) => `(a foto falhou: ${String(e)})`);
  }, FOTO_DEPOIS_DE_MS);
  try {
    await sql`ALTER TABLE aviso DISABLE TRIGGER aviso_so_insercao`.execute(trx);
  } catch (e) {
    if ((e as { code?: string }).code !== "55P03") throw e;
    const durante = foto.tirada ? await foto.tirada : "(sem foto)";
    const agora = await sessoes(olhar, pid, false).catch((x: unknown) => `(falhou: ${String(x)})`);
    throw new Error(
      `ALTER TABLE aviso esperou mais de ${ESPERA_MAXIMA} pela trava da tabela (normal: uns 0,2 s). ` +
        `Quem bloqueava durante a espera: ${JSON.stringify(durante)}. Quem segura trava em aviso agora: ${JSON.stringify(agora)}.`,
      { cause: e },
    );
  } finally {
    clearTimeout(relogio);
    if (foto.tirada) await foto.tirada;
    await olhar.destroy();
  }
}

/** Religa o gatilho (a trava já é desta transação: não espera ninguém). */
export async function religarGatilhoDoAviso(trx: Banco): Promise<void> {
  await sql`ALTER TABLE aviso ENABLE TRIGGER aviso_so_insercao`.execute(trx);
}
