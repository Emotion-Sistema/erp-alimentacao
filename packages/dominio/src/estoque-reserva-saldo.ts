/**
 * Reservado ativo (R do RC-01): soma das reservas que não terminaram e cujo prazo não passou, por item
 * do estoque e área. `exceto`: a reserva da própria rodada (na conversão, ela não disputa com ela
 * mesma). Sem import do motor do estoque, para o motor poder usar.
 */
import { sql, type Banco } from "@erp/banco";
import { type AreaEstoque } from "./cadastros";
import { q4DoBanco } from "./estoque-comum";

export async function reservadoAtivo(trx: Banco, itemId: number, area: AreaEstoque, exceto: number | null = null): Promise<bigint> {
  const r = await sql<{ q: string }>`
    SELECT coalesce(sum(l.quantidade), 0)::text AS q
    FROM estoque_reserva_linha l JOIN estoque_reserva r ON r.id = l.reserva_id
    WHERE l.item_id = ${itemId} AND l.area = ${area} AND r.expira_em > clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id)
      AND (${exceto}::int IS NULL OR r.id <> ${exceto}::int)`.execute(trx);
  return q4DoBanco(r.rows[0]!.q);
}
