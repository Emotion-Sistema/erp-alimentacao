/**
 * O evento da fila interna (outbox) que deu erro, igual nas filas que desistem (produção, financeiro e fiscal): anota a falha
 * e, na última tentativa permitida, tira o evento da fila (`outbox_tratado` "falhou") e avisa. Tudo na mesma transação: se o
 * aviso não gravar, a tentativa inteira volta. O que muda em cada fila fica com ela: a espera entre as tentativas (na consulta),
 * o texto do erro (no fiscal, sem segredos) e quem é avisado.
 */
import { sql, type Banco } from "@erp/banco";

export async function anotarFalhaDoEvento(
  db: Banco,
  falha: {
    consumidor: string;
    eventoId: string;
    /** O texto do erro, já sem o que não pode ficar gravado. São guardadas as primeiras 500 letras. */
    erro: string;
    /** Na tentativa de número `maximo`, desiste. */
    maximo: number;
    /** A hora da volta (só os testes da produção mandam); sem ela, a do banco. */
    agora?: string | null;
  },
  avisar: (trx: Banco) => Promise<unknown>,
): Promise<boolean> {
  const { consumidor, eventoId, maximo } = falha;
  const em = sql`coalesce(${falha.agora ?? null}::timestamptz, clock_timestamp())`;
  return db.transaction().execute(async (trx) => {
    await sql`INSERT INTO outbox_falha (consumidor, evento_id, em, erro) VALUES (${consumidor}, ${eventoId}::bigint, ${em}, ${falha.erro.slice(0, 500)})`.execute(trx);
    const n = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM outbox_falha WHERE consumidor = ${consumidor} AND evento_id = ${eventoId}::bigint`.execute(trx)).rows[0]!.n;
    if (n < maximo) return false;
    // Outro worker desistiu do mesmo evento agora: quem gravou primeiro já avisou.
    const desistiu = await sql`INSERT INTO outbox_tratado (consumidor, evento_id, em, resultado) VALUES (${consumidor}, ${eventoId}::bigint, ${em}, 'falhou')
      ON CONFLICT (consumidor, evento_id) DO NOTHING RETURNING evento_id`.execute(trx);
    if (desistiu.rows.length === 0) return false;
    await avisar(trx);
    return true;
  });
}

/** O texto de um erro qualquer. */
export const textoDoErro = (erro: unknown) => (erro instanceof Error ? erro.message : String(erro));
