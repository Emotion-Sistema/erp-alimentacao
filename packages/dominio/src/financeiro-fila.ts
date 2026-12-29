/**
 * Qual evento de fechamento conferido o financeiro ainda tem de lançar: o MESMO filtro na fila do worker (financeiro.ts)
 * e na saúde do banco (operacao.ts). O evento é o `e` da consulta (outbox_evento e).
 *
 * Sondagem do papel da loja, B2 (migração 0182): um evento de um caixa que existe e ainda não foi conferido espera a
 * conferência, sem contar tentativa (antes, ele errava 5 vezes, o worker desistia e, quando o fechamento era conferido de
 * verdade, o evento verdadeiro não nascia, porque é um por caixa, e o fechamento nunca entrava no financeiro). Se o worker
 * já desistiu antes de a conferência existir (o número de um caixa que ainda não existia, ou um evento de antes desta
 * regra), o evento volta UMA vez quando a conferência chega depois da desistência; se errar de novo, fica desistido.
 * O número inválido e o caixa que não existe continuam no caminho do erro (contam tentativa e alertam na 5ª).
 */
import { sql } from "@erp/banco";

export const CONSUMIDOR_DO_FINANCEIRO = "financeiro";

/** O número do caixa do evento, ou nulo se não cabe (o CASE não deixa a conversão falhar). */
const sessaoDoEvento = sql`(CASE WHEN e.agregado_id ~ '^[0-9]{1,9}$' THEN e.agregado_id::integer END)`;

export const FECHAMENTO_A_LANCAR = sql`e.tipo = 'caixa.fechamento_conferido' AND e.agregado = 'caixa_sessao'
  AND NOT EXISTS (SELECT 1 FROM fin_lancamento l WHERE l.origem_tipo = 'caixa_fechamento' AND l.origem_id = e.agregado_id)
  AND (NOT EXISTS (SELECT 1 FROM caixa_sessao s WHERE s.id = ${sessaoDoEvento})
       OR EXISTS (SELECT 1 FROM caixa_conferencia c WHERE c.sessao_id = ${sessaoDoEvento}))
  AND NOT EXISTS (SELECT 1 FROM outbox_tratado t WHERE t.consumidor = ${CONSUMIDOR_DO_FINANCEIRO} AND t.evento_id = e.id
       AND NOT (t.resultado = 'falhou' AND EXISTS (
         SELECT 1 FROM caixa_conferencia c WHERE c.sessao_id = ${sessaoDoEvento} AND c.em > t.em
           AND NOT EXISTS (SELECT 1 FROM outbox_falha f WHERE f.consumidor = ${CONSUMIDOR_DO_FINANCEIRO} AND f.evento_id = e.id AND f.em > c.em))))`;
