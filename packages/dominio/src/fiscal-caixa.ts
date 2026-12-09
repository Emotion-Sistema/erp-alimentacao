/**
 * A nota fiscal na conta do caixa (E20 parte 1; RC-06 "Caixa: situação da emissão, motivo da rejeição"; decisão 0048).
 * Só a situação e o motivo, nada do financeiro: o caixa vê pela própria tela da conta (caixa.operar), sem lista de notas.
 * Arquivo à parte para a conta (caixa-conta.ts) não depender do núcleo fiscal.
 */
import { sql, type Banco } from "@erp/banco";
import { textoDaSituacaoDaNota, type NotaNoCaixa, type SituacaoDaNota } from "./fiscal-comum";

/** A nota do pedido como o caixa vê. Nulo: nenhuma nota pedida. */
export async function notaDoPedidoNoCaixa(db: Banco, pedidoId: number): Promise<NotaNoCaixa | null> {
  const x = (
    await sql<{ situacao: SituacaoDaNota; motivo: string | null }>`
      SELECT s.situacao, CASE WHEN s.situacao IN ('rejeitada', 'cancelamento_recusado') THEN e.motivo END AS motivo
      FROM fiscal_documento d JOIN fiscal_documento_situacao s ON s.documento_id = d.id JOIN fiscal_documento_evento e ON e.id = s.evento_id
      WHERE d.pedido_id = ${pedidoId} ORDER BY d.sequencia DESC LIMIT 1`.execute(db)
  ).rows[0];
  return x ? { situacao: x.situacao, texto: textoDaSituacaoDaNota(x.situacao), motivo: x.motivo } : null;
}
