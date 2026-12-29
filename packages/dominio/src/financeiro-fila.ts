/**
 * Qual evento de fechamento conferido o financeiro ainda tem de lançar: o MESMO filtro na fila do worker (financeiro.ts)
 * e na saúde do banco (operacao.ts). O evento é o `e` da consulta (outbox_evento e).
 *
 * Sondagem do papel da loja, B2 (migração 0183): um evento de um caixa que existe e ainda não foi conferido espera a
 * conferência, sem contar tentativa (antes, ele errava 5 vezes, o worker desistia e, quando o fechamento era conferido de
 * verdade, o evento verdadeiro não nascia, porque é um por caixa, e o fechamento nunca entrava no financeiro). Se o worker
 * já desistiu antes de a conferência existir (o número de um caixa que ainda não existia, ou um evento de antes desta
 * regra), o evento VOLTA quando a conferência chega depois da desistência, com as tentativas normais de novo (contadas
 * desde a conferência: a espera de 2, 4, 8, 16 s e, na 5ª, a desistência com o alerta; revisão do PR 715, L2).
 * O número inválido e o caixa que não existe continuam no caminho do erro (contam tentativa e alertam na 5ª).
 */
import { sql } from "@erp/banco";

export const CONSUMIDOR_DO_FINANCEIRO = "financeiro";
/** Na tentativa de número 5 (contadas desde a volta, se houve), desiste e alerta. */
export const FALHAS_DO_FINANCEIRO_NO_MAXIMO = 5;

/** O número do caixa do evento, ou nulo se não cabe (o CASE não deixa a conversão falhar). */
const sessaoDoEvento = sql`(CASE WHEN e.agregado_id ~ '^[0-9]{1,9}$' THEN e.agregado_id::integer END)`;

/**
 * Desde quando contam as tentativas do evento: a hora da conferência que chegou DEPOIS da desistência (a volta), ou nulo
 * (desde sempre).
 */
export const DESDE_DA_VOLTA = sql`(SELECT c.em FROM caixa_conferencia c JOIN outbox_tratado t
    ON t.consumidor = ${CONSUMIDOR_DO_FINANCEIRO} AND t.evento_id = e.id AND t.resultado = 'falhou' AND t.em < c.em
  WHERE c.sessao_id = ${sessaoDoEvento})`;

export const FECHAMENTO_A_LANCAR = sql`e.tipo = 'caixa.fechamento_conferido' AND e.agregado = 'caixa_sessao'
  AND NOT EXISTS (SELECT 1 FROM fin_lancamento l WHERE l.origem_tipo = 'caixa_fechamento' AND l.origem_id = e.agregado_id)
  AND (NOT EXISTS (SELECT 1 FROM caixa_sessao s WHERE s.id = ${sessaoDoEvento})
       OR EXISTS (SELECT 1 FROM caixa_conferencia c WHERE c.sessao_id = ${sessaoDoEvento}))
  AND NOT EXISTS (SELECT 1 FROM outbox_tratado t WHERE t.consumidor = ${CONSUMIDOR_DO_FINANCEIRO} AND t.evento_id = e.id
       AND NOT (t.resultado = 'falhou' AND ${DESDE_DA_VOLTA} IS NOT NULL
                AND (SELECT count(*) FROM outbox_falha f WHERE f.consumidor = ${CONSUMIDOR_DO_FINANCEIRO} AND f.evento_id = e.id
                       AND f.em > ${DESDE_DA_VOLTA}) < ${FALHAS_DO_FINANCEIRO_NO_MAXIMO}))`;
