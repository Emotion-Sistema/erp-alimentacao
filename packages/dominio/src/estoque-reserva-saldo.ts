/**
 * Reservado ativo (R do RC-01): soma das reservas que não terminaram e cujo prazo não passou, por item
 * do estoque e área. `exceto`: a reserva da própria rodada (na conversão, ela não disputa com ela
 * mesma). E a leitura única para a conta de venda (`fotoParaVenda`). Sem import do motor do estoque, para o motor poder usar.
 */
import { sql, type Banco } from "@erp/banco";
import { type AreaEstoque } from "./cadastros";
import { q4DoBanco } from "./estoque-comum";

/**
 * O reservado ativo, como trecho de SQL (o mesmo em `reservadoAtivo` e na leitura única `fotoParaVenda`).
 * Começa pelas reservas dentro do prazo, e não pelo histórico todo do item (a conta roda sob a trava do item a cada
 * venda). `now()` (início da transação) é o que deixa o índice do prazo ser usado; `clock_timestamp()` é o corte exato
 * (muda a cada chamada, o índice não o usa).
 */
const sqlDoReservado = (itemId: number, area: AreaEstoque, exceto: number | null) => sql`
    SELECT coalesce(sum(l.quantidade), 0)
    FROM estoque_reserva r JOIN estoque_reserva_linha l ON l.reserva_id = r.id AND l.item_id = ${itemId} AND l.area = ${area}
    WHERE r.expira_em > now() AND r.expira_em > clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id)
      AND (${exceto}::int IS NULL OR r.id <> ${exceto}::int)`;

/** O que os pedidos da loja online esperando o pagamento reservam, como trecho de SQL. */
const sqlDoReservadoOnline = (itemId: number, area: AreaEstoque) => sql`
    SELECT coalesce(sum(l.quantidade), 0)
    FROM estoque_reserva r JOIN estoque_reserva_linha l ON l.reserva_id = r.id AND l.item_id = ${itemId} AND l.area = ${area}
    JOIN pedido_rodada d ON d.id = r.rodada_id JOIN loja_pedido o ON o.pedido_id = d.pedido_id
    WHERE r.expira_em > now() AND r.expira_em > clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id)`;

export async function reservadoAtivo(trx: Banco, itemId: number, area: AreaEstoque, exceto: number | null = null): Promise<bigint> {
  const r = await sql<{ q: string }>`SELECT (${sqlDoReservado(itemId, area, exceto)})::text AS q`.execute(trx);
  return q4DoBanco(r.rows[0]!.q);
}

/**
 * O que os pedidos da loja online esperando o pagamento reservam agora deste item (E27 parte 3, decisão 0059: o teto
 * geral). Conta só as reservas ativas das rodadas de pedidos online (a do pagamento confirmado já virou consumo).
 */
export async function reservadoPelaLojaOnline(trx: Banco, itemId: number, area: AreaEstoque): Promise<bigint> {
  const r = await sql<{ q: string }>`SELECT (${sqlDoReservadoOnline(itemId, area)})::text AS q`.execute(trx);
  return q4DoBanco(r.rows[0]!.q);
}

/** O retrato do item numa área para a conta de venda: tudo lido no MESMO instante (uma instrução só). */
export type FotoParaVenda = {
  /** Livre físico: em uso + guardado, sem bloqueio nem vencido. */
  livre: bigint;
  /** Reservado ativo, fora a reserva `exceto`. */
  reservado: bigint;
  /** A margem do delivery (a última definida; zero se nunca). Só com `margem: true`. */
  margem: bigint;
  /** O que os pedidos da loja online esperando o pagamento reservam. Só com `online: true`. */
  reservadoOnline: bigint;
};

/**
 * Só para os testes de corrida: uma pausa no MEIO da leitura única, para uma gravação de outra conexão acontecer durante
 * ela, e avisos de começo e fim. Só vale com NODE_ENV=test e só na leitura cedo (`cedo: true`) do item escolhido; fora
 * dos testes, nunca é lida.
 */
export const pausaDeTesteNaLeituraCedo: { itemId?: number; ms?: number; aoComecar?: () => void; aoTerminar?: () => void } = {};

/**
 * Livre, reservado, margem e reservado online do item numa área, num ÚNICO SELECT (decisão 0027, "recusa cedo do
 * estoque"). No READ COMMITTED cada instrução enxerga um retrato só do banco: uma gravação de outra conexão (um Pix
 * confirmado, uma transferência do guardado para o em uso) aparece inteira ou não aparece, nunca metade. Leituras
 * separadas podiam juntar um "antes" com um "depois" e recusar uma venda que cabe.
 */
export async function fotoParaVenda(
  trx: Banco,
  itemId: number,
  area: AreaEstoque,
  o: { exceto?: number | null; margem?: boolean; online?: boolean; cedo?: boolean } = {},
): Promise<FotoParaVenda> {
  const t = pausaDeTesteNaLeituraCedo;
  const teste = o.cedo === true && process.env.NODE_ENV === "test" && t.itemId === itemId ? t : null;
  teste?.aoComecar?.();
  const r = await sql<{ livre: string; reservado: string; margem: string; online: string }>`
    SELECT (${sqlDoReservado(itemId, area, o.exceto ?? null)})::text AS reservado,
      ${o.margem ? sql`coalesce((SELECT quantidade FROM estoque_margem_online WHERE item_id = ${itemId} ORDER BY id DESC LIMIT 1), 0)::text` : sql`'0'`} AS margem,
      ${o.online ? sql`(${sqlDoReservadoOnline(itemId, area)})::text` : sql`'0'`} AS online,
      ${teste?.ms ? sql`(SELECT 1 FROM pg_sleep(${teste.ms / 1000}))` : sql`1`} AS pausa,
      (SELECT coalesce(sum(s.quantidade), 0) FROM estoque_saldo s JOIN estoque_lote l ON l.id = s.lote_id
        WHERE s.item_id = ${itemId} AND s.area = ${area} AND s.local IN ('em_uso', 'guardado') AND NOT s.bloqueado AND s.quantidade > 0
          AND NOT coalesce(l.validade < hoje_na_loja(), false))::text AS livre`.execute(trx);
  teste?.aoTerminar?.();
  const x = r.rows[0]!;
  return { livre: q4DoBanco(x.livre), reservado: q4DoBanco(x.reservado), margem: q4DoBanco(x.margem), reservadoOnline: q4DoBanco(x.online) };
}
