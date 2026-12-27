/**
 * Desligar a maquininha de um totem, numa transação já aberta (Totem T5-2b; decisão 0066, H294 e H296). Usado ao desligar pela
 * gestão, ao trocar por outra e ao revogar o totem. Sem permissão própria: quem chama já conferiu `totens.gerenciar`.
 *
 * Ordem: a linha da ligação travada (FOR UPDATE) e DEPOIS a conferência do pagamento aberto. O "Pagar" do cartão trava a mesma
 * linha antes de gravar a ordem para a maquininha (gatilho da 0161), então um "Pagar" ao mesmo tempo espera: ou ele entra antes
 * (e aqui o pagamento aparece, recusado com a frase certa), ou depois (e a maquininha já está desligada; o banco recusa a ordem).
 * O gatilho da 0161 continua de defesa (recusa desligar com pagamento esperando), mas a frase não depende da mensagem dele.
 */
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";

export const MAQUININHA_COM_PAGAMENTO = "A maquininha tem um pagamento aberto agora (o cliente pode estar pagando): espere terminar e tente de novo.";

/** Desliga a maquininha do totem e devolve o número dela; nula: o totem não tinha maquininha. Recusa com pagamento aberto. */
export async function desligarMaquininhaNaTrx(
  trx: Banco,
  e: { totemId: number; por: number; ip: string | null; motivo: "desligada" | "trocada" | "totem_revogado" },
): Promise<string | null> {
  const atual = (await sql<{ id: number; terminal: string }>`SELECT id, terminal FROM totem_terminal WHERE totem_id = ${e.totemId} AND desligado_em IS NULL FOR UPDATE`.execute(trx))
    .rows[0];
  if (!atual) return null;
  const aberto = (
    await sql`SELECT 1 FROM totem_cartao_cobranca c JOIN loja_pagamento lp ON lp.id = c.loja_pagamento_id
      WHERE c.terminal_id = ${atual.id} AND lp.estado IN ('criando', 'aguardando') LIMIT 1`.execute(trx)
  ).rows.length;
  if (aberto) throw new ErroDeRegra("conflito", MAQUININHA_COM_PAGAMENTO);
  await sql`UPDATE totem_terminal SET desligado_por = ${e.por} WHERE id = ${atual.id}`.execute(trx);
  await auditar(trx, {
    usuarioId: e.por,
    acao: "totens.gerenciar",
    resultado: "permitido",
    alvoTipo: "totem",
    alvoId: e.totemId,
    detalhes: { operacao: "desligar_maquininha", terminal: atual.terminal, motivo: e.motivo },
    ip: e.ip,
  });
  return atual.terminal;
}
