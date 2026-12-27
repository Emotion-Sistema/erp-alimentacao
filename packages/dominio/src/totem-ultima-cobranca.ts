/**
 * A última cobrança do totem, para o aparelho que abriu sem nada guardado (lista "Para o T3a, da faxina", item 1; decisão 0066,
 * H275). O modo quiosque pode apagar o armazenamento do navegador ao reiniciar: o totem perde o número da cobrança que estava na
 * tela. Ao abrir, ele pergunta aqui e retoma o Pix aberto, ou mostra a senha de quem acabou de pagar.
 *
 * Só lê, e só do próprio totem (o do token, conferido por exigirTotem; a cobrança é lida de novo por `totem_cobranca`, que
 * confere o resumo do token, como a situação do pagamento). Devolve só o número da cobrança, comer aqui ou levar e o vencimento
 * do Pix: nada da pessoa (nome, conta, itens) nem o valor (a tela lê o valor da própria cobrança, que é o total que a pessoa viu).
 * Nunca gera cobrança: o Pix só nasce no "Pagar" (porta única, fonte/porta-do-pagar.ts).
 *
 * SÓ O PIX (H275): o cartão presencial (motor da T5-2a, totem-cartao.ts) ainda não tem tela no totem (T5-2c), e a fonte retoma pelas
 * rotas do Pix (situação com o QR, cancelar perguntando ao Pix). Uma cobrança de cartão retomada como Pix seria cancelada sem
 * perguntar à maquininha, com o cliente talvez pagando nela. A T5-2c, que liga o cartão na tela, estende esta regra (a forma na
 * resposta e a retomada pelas rotas do cartão).
 *
 * Qual é "a última":
 *   1. a cobrança aberta mais recente deste totem (criando ou esperando o Pix), se houver;
 *   2. senão, a MAIS RECENTE de todas, só se acabou com pagamento há pouco: paga há no máximo 30 minutos, ou devolvida (paga dentro
 *      do prazo do Pix e sem ter sido cancelada no totem) com o Pix vencido há no máximo 30 minutos (a mesma janela da tela,
 *      FIM_VALE_MS em fonte/retomada.ts). Uma cobrança depois dela
 *      (mesmo cancelada) quer dizer que o totem já seguiu para outro cliente: o fim dela já foi resolvido na tela (a porta do
 *      Pagar não gera outra com um fim que ninguém viu), e ela não volta (H276).
 */
import { sql, type Banco } from "@erp/banco";
import type { TotemNoServidor } from "./totem-pedido";

/** O mesmo tempo da tela (FIM_VALE_MS, fonte/retomada.ts): depois disso, quem pagou já foi. */
export const JANELA_DO_FIM_MINUTOS = 30;

export type UltimaCobrancaDoTotem = { cobrancaId: number; modo: "aqui" | "levar"; venceEm: string | null } | { cobrancaId: null; modo: null; venceEm: null };

/** Os motivos da devolução de uma cobrança que já tinha saído da tela (loja-pagamento.ts, tratarPagamentoOnlineNaTrx). */
const SAIU_DA_TELA = new Set(["cobranca_encerrada", "confirmado_apos_encerrar", "cobrado_apos_conferencia"]);

const NENHUMA: UltimaCobrancaDoTotem = { cobrancaId: null, modo: null, venceEm: null };

/**
 * `agora`: a hora do servidor do totem (a mesma que vai em `agora` nas respostas e com que a tela confere a janela do fim); os
 * testes a adiantam.
 */
export async function ultimaCobrancaDoTotem(db: Banco, totem: TotemNoServidor, { agora = new Date() }: { agora?: Date } = {}): Promise<UltimaCobrancaDoTotem> {
  // As duas horas limitam a busca (o Pix vale 15 minutos; o fim, mais 30): nada mais antigo pode voltar.
  const candidata = (
    await sql<{ id: number; tipo: string }>`
      SELECT lp.id, p.tipo FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id JOIN pedido p ON p.id = o.pedido_id
      -- O totem pelo resumo do token também aqui (revisão do PR 645, L4), não só pelo número: o papel do totem não lê a tabela totem.
      JOIN totem_do_token(${totem.tokenResumo}) t ON t.id = o.totem_id
      WHERE o.totem_id = ${totem.id} AND o.ponto_de_venda = 'totem' AND lp.forma = 'pix' AND o.criado_em > ${agora}::timestamptz - interval '2 hours'
      ORDER BY (lp.estado IN ('criando', 'aguardando')) DESC, lp.id DESC LIMIT 1`.execute(db)
  ).rows[0];
  if (!candidata) return NENHUMA;
  const c = (
    await sql<{ estado: string; motivo: string | null; expira_em: Date | null; pago_em: Date | null; recente: boolean }>`
      SELECT estado, motivo, expira_em, pago_em,
        coalesce(CASE WHEN estado = 'pago' THEN pago_em ELSE expira_em END > ${agora}::timestamptz - make_interval(mins => ${JANELA_DO_FIM_MINUTOS}), false) AS recente
      FROM totem_cobranca(${totem.tokenResumo}, ${candidata.id})`.execute(db)
  ).rows[0];
  if (!c) return NENHUMA;
  const aberta = c.estado === "criando" || c.estado === "aguardando";
  // A devolução só volta se a cobrança foi paga DENTRO do prazo, com o Pix ainda na tela (revisão do PR 645, L5): o Pix pago depois
  // de vencer, o que só confirmou depois de o sistema encerrar e o QR cancelado que alguém pagou já tinham saído da tela (a tela
  // mostrou "vencido" ou voltou ao início); a devolução corre sozinha e a gerência é avisada.
  const devolvidaNaTela =
    (c.estado === "estorno_pendente" || c.estado === "estornado") && !!c.pago_em && !!c.expira_em && c.pago_em <= c.expira_em && !SAIU_DA_TELA.has(c.motivo ?? "");
  const comPagamento = c.estado === "pago" || devolvidaNaTela;
  if (!aberta && !(comPagamento && c.recente)) return NENHUMA;
  return { cobrancaId: candidata.id, modo: candidata.tipo === "retirada" ? "levar" : "aqui", venceEm: c.expira_em ? new Date(c.expira_em).toISOString() : null };
}
