/**
 * "Vendas" (decisão 0042, parte 2), uma definição só para a tela Hoje e o Relatório de vendas (parte 10):
 * os itens enviados para a produção no intervalo, pelo preço aplicado no envio (as mesmas linhas que a
 * conta do caixa soma), já sem as unidades canceladas; sem a taxa de serviço e antes de descontos. Pedido
 * cancelado não conta. A hora da venda é a do envio.
 *
 * Devolve um pedaço de SQL (para usar num `JOIN LATERAL`) com uma linha por item vendido: o pedido, o canal,
 * o tipo e a origem dele (pedido-origem.ts: o totem separado do balcão), a hora do envio, o produto, quem lançou o item (o
 * atendente dos Painéis, decisão 0081), a quantidade que ficou e o valor em centavos (bigint).
 * `de` e `ate` são expressões SQL de instante (timestamptz); `ate` não entra.
 */
import { sql } from "@erp/banco";
import { ORIGEM_DO_PEDIDO } from "./pedido-origem";

/** Um pedaço de SQL (o que `sql`...`` devolve). */
type TrechoSql = ReturnType<typeof sql.raw>;

export function itensVendidos(unidadeId: number, de: TrechoSql, ate: TrechoSql, opcoes: { cancelamentosAte?: TrechoSql } = {}) {
  // Painéis (decisão 0081): com `cancelamentosAte`, só contam os cancelamentos (de item e de pedido) feitos até aquele
  // instante: a lista que forma um número, lida depois, mostra o que valia quando o número foi calculado. Sem ele, todos.
  const ate_ = opcoes.cancelamentosAte;
  return sql`
    SELECT r.pedido_id, p.canal, p.tipo, ${ORIGEM_DO_PEDIDO} AS origem, r.enviada_em, it.produto_id, it.lancado_por,
      (it.quantidade - c.cancelado)::int AS quantidade,
      it.unitario_centavos::bigint * (it.quantidade - c.cancelado) AS valor
    FROM pedido_rodada r
    JOIN pedido p ON p.id = r.pedido_id
    JOIN pedido_item it ON it.rodada_id = r.id
    CROSS JOIN LATERAL (SELECT coalesce(sum(k.quantidade), 0) AS cancelado FROM pedido_item_cancelamento k
      WHERE k.pedido_item_id = it.id ${ate_ ? sql`AND k.em <= ${ate_}` : sql``}) c
    WHERE r.estado = 'enviada' AND r.enviada_em >= ${de} AND r.enviada_em < ${ate} AND p.unidade_id = ${unidadeId}
      AND it.unitario_centavos IS NOT NULL AND it.quantidade > c.cancelado
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id AND f.situacao = 'cancelado' ${ate_ ? sql`AND f.em <= ${ate_}` : sql``})`;
}
