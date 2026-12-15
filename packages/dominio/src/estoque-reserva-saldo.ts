/**
 * Reservado ativo (R do RC-01): soma das reservas que não terminaram e cujo prazo não passou, por item
 * do estoque e área. `exceto`: a reserva da própria rodada (na conversão, ela não disputa com ela
 * mesma). Sem import do motor do estoque, para o motor poder usar.
 */
import { sql, type Banco } from "@erp/banco";
import { type AreaEstoque } from "./cadastros";
import { q4DoBanco } from "./estoque-comum";

export async function reservadoAtivo(trx: Banco, itemId: number, area: AreaEstoque, exceto: number | null = null): Promise<bigint> {
  // Começa pelas reservas dentro do prazo, e não pelo histórico todo do item (a conta roda sob a trava
  // do item a cada venda). `now()` (início da transação) é o que deixa o índice do prazo ser usado;
  // `clock_timestamp()` é o corte exato (muda a cada chamada, o índice não o usa).
  const r = await sql<{ q: string }>`
    SELECT coalesce(sum(l.quantidade), 0)::text AS q
    FROM estoque_reserva r JOIN estoque_reserva_linha l ON l.reserva_id = r.id AND l.item_id = ${itemId} AND l.area = ${area}
    WHERE r.expira_em > now() AND r.expira_em > clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id)
      AND (${exceto}::int IS NULL OR r.id <> ${exceto}::int)`.execute(trx);
  return q4DoBanco(r.rows[0]!.q);
}

/**
 * O que os pedidos da loja online esperando o pagamento reservam agora deste item (E27 parte 3, decisão 0059: o teto
 * geral). Conta só as reservas ativas das rodadas de pedidos online (a do pagamento confirmado já virou consumo).
 */
export async function reservadoPelaLojaOnline(trx: Banco, itemId: number, area: AreaEstoque): Promise<bigint> {
  const r = await sql<{ q: string }>`
    SELECT coalesce(sum(l.quantidade), 0)::text AS q
    FROM estoque_reserva r JOIN estoque_reserva_linha l ON l.reserva_id = r.id AND l.item_id = ${itemId} AND l.area = ${area}
    JOIN pedido_rodada d ON d.id = r.rodada_id JOIN loja_pedido o ON o.pedido_id = d.pedido_id
    WHERE r.expira_em > now() AND r.expira_em > clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id)`.execute(trx);
  return q4DoBanco(r.rows[0]!.q);
}
