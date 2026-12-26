/**
 * A fila própria do envio (plano G3, PR 2; decisão 0027, "fila própria do envio").
 *
 * Na disputa pelo mesmo item (o pão do hambúrguer no pico), cada envio espera a trava da linha do estoque segurando uma
 * conexão. Com uma fila só, de 10 conexões, os envios parados ocupavam todas, e o caixa, a cozinha e "Meus pedidos"
 * esperavam junto. Agora a transação que trava o estoque no envio da comanda e no "Pagar" da loja online passa por uma
 * fila pequena e separada (`bancoDoEnvio`, ERP_BANCO_CONEXOES_ENVIO), que espera no máximo 5 s por uma conexão livre.
 *
 * Esperou demais: recusa ANTES de abrir a transação, quando nada foi gravado (nem pedido, nem reserva, nem baixa, nem
 * ticket, nem outbox), com "Muitos pedidos ao mesmo tempo. Toque em ... de novo." O toque de novo é seguro: o envio
 * repetido devolve o já enviado e a chave do carrinho do "Pagar" devolve o mesmo pedido. A conta do estoque, a ordem das
 * travas e a baixa uma vez só (RC-01) não mudam: a transação é a mesma, só a conexão vem de outra fila.
 */
import type { Banco } from "@erp/banco";
import { ErroDeRegra } from "./erros";

/** O motivo da recusa (em `dados`; não vai para a tela, que mostra só o texto). */
export const MOTIVO_FILA_DO_ENVIO = "fila_do_envio";

export const FILA_DO_ENVIO_CHEIA = {
  enviar: "Muitos pedidos ao mesmo tempo. Toque em Enviar de novo.",
  pagar: "Muitos pedidos ao mesmo tempo. Toque em Pagar de novo.",
} as const;

/**
 * Os dois erros do pg-pool quando o tempo de espera (connectionTimeoutMillis) passa: todas as conexões ocupadas, ou a
 * conexão nova não abriu a tempo. Conferidos contra o pg-pool de verdade em fila-do-envio.teste.ts.
 */
const SEM_CONEXAO_A_TEMPO = ["timeout exceeded when trying to connect", "Connection terminated due to connection timeout"];

export function semConexaoATempo(e: unknown): boolean {
  // Os do pg-pool são Error simples, sem código do PostgreSQL; um erro de regra com o mesmo texto não conta.
  return e instanceof Error && !(e instanceof ErroDeRegra) && (e as { code?: unknown }).code === undefined && SEM_CONEXAO_A_TEMPO.includes(e.message);
}

/**
 * Abre a transação em `db` (a fila do envio ou, sem ela, a fila geral) e roda `fn`. Só a falta de conexão a tempo ANTES
 * de `fn` começar vira a recusa "Muitos pedidos ao mesmo tempo"; qualquer outro erro (e qualquer erro depois de `fn`
 * começar) sai como veio.
 */
export async function transacaoNaFilaDoEnvio<T>(db: Banco, onde: keyof typeof FILA_DO_ENVIO_CHEIA, fn: (trx: Banco) => Promise<T>): Promise<T> {
  let comecou = false;
  try {
    return await db.transaction().execute((trx) => {
      comecou = true;
      return fn(trx);
    });
  } catch (e) {
    if (comecou || !semConexaoATempo(e)) throw e;
    console.error(JSON.stringify({ nivel: "aviso", mensagem: "fila do envio cheia: recusado antes de abrir a transação (nada gravado)", onde }));
    throw new ErroDeRegra("conflito", FILA_DO_ENVIO_CHEIA[onde], { motivo: MOTIVO_FILA_DO_ENVIO });
  }
}
