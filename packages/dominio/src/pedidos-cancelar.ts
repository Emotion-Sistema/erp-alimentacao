/**
 * Cancelar item já enviado para a produção (E11 parte 3b; decisão 0031; RC-01 "cancelamento antes e
 * depois do preparo" e "mudança depois de confirmado").
 *
 * Nada do pedido se apaga (RC-17): o cancelamento é um registro novo (`pedido_item_cancelamento`), de
 * parte ou de todo o item. Quem cancela diz se o material ainda serve:
 * - serve (antes do preparo, ou o que foi separado volta): o que a venda baixou daquele item volta ao
 *   estoque num movimento `devolucao`, no lote e na área de onde saiu (o último tirado volta primeiro),
 *   com o valor com que saiu. O que a venda não tirou (falta liberada) não volta.
 * - não serve (já preparado, caiu): o estoque fica como está. É perda física; o estorno do dinheiro é
 *   outro registro, do caixa (E15/E17).
 * Alterar um item enviado = cancelar e lançar o novo na próxima rodada (hipótese da decisão 0031).
 * O supervisor recebe aviso (decisão 0011: atendente altera pedido, avisa supervisores) e a produção
 * recebe o evento `pedido.item_cancelado` pela outbox (a tela mostra na E14).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAviso } from "./avisos";
import { type AreaEstoque } from "./cadastros";
import { ErroDeRegra } from "./erros";
import { motorDoEstoque } from "./estoque";
import { q4DaFracao, q4DoBanco } from "./estoque-comum";
import { Fracao } from "./fichas-comum";
import { exigir, type Ator } from "./sessao";

const MAIOR_ID = 2_147_483_647;
const id = (msg: string) => z.number({ error: msg }).int(msg).positive(msg).max(MAIOR_ID, msg);
const semControle = (v: string) => !/\p{Cc}/u.test(v);

const esquemaCancelar = z
  .object(
    {
      pedidoId: id("Pedido não encontrado."),
      pedidoItemId: id("Item não encontrado."),
      /** Quantas unidades cancelar (sem: todas as que restam). */
      quantidade: z.number({ error: "Quantidade inválida." }).int("Quantidade inválida.").min(1, "Quantidade inválida.").max(99, "Quantidade inválida.").optional(),
      materialServe: z.boolean({ error: "Diga se o material ainda serve (volta ao estoque) ou não (vira perda)." }),
      motivo: z.string({ error: "Escreva o motivo do cancelamento." }).trim().min(3, "Escreva o motivo do cancelamento.").max(200, "Motivo com no máximo 200 letras.").refine(semControle, "Motivo com caractere inválido."),
      chave: z.string({ error: "Chave do cancelamento inválida." }).min(8, "Chave do cancelamento inválida.").max(100, "Chave do cancelamento inválida.").refine(semControle, "Chave do cancelamento inválida."),
    },
    { error: "Cancelamento em formato inválido." },
  )
  .strict();

export type ResultadoDoCancelamento = {
  cancelamentoId: number;
  pedidoItemId: number;
  quantidade: number;
  materialServe: boolean;
  /** Movimento de devolução ao estoque (nulo: não serve, ou não havia o que devolver). */
  movimentoId: string | null;
  repetido: boolean;
};

export async function cancelarItemEnviado(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDoCancelamento> {
  const quem = await exigir(db, ator, "pedidos.alterar", { tipo: "pedido_item" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const p = esquemaCancelar.safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", [...new Set(p.error.issues.map((i) => i.message))].join(" "));
  const d = p.data;
  const unidadeId = quem.unidadeId;
  return db.transaction().execute(async (trx) => {
    // 1. Trava o pedido (da unidade): um cancelamento por vez no pedido, e o envio espera.
    const ped = (
      await sql<{ id: number }>`SELECT id FROM pedido WHERE id = ${d.pedidoId} AND unidade_id = ${unidadeId} FOR UPDATE`.execute(trx)
    ).rows[0];
    if (!ped) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
    // 2. A mesma chave de novo devolve o que foi gravado (dois toques, reenvio do aparelho).
    const ja = await gravado(trx, d.chave);
    if (ja) {
      if (ja.pedidoItemId !== d.pedidoItemId) throw new ErroDeRegra("conflito", "Esta chave já foi usada em outro cancelamento.");
      return { ...ja, repetido: true };
    }
    const item = (
      await sql<{ id: number; quantidade: number; rodada_id: number; estado: string; movimento_id: string | null; produto: string; cancelado: number }>`
        SELECT i.id, i.quantidade, i.rodada_id, r.estado, r.movimento_id::text AS movimento_id, pr.nome AS produto,
          (SELECT coalesce(sum(c.quantidade), 0)::int FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id) AS cancelado
        FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto pr ON pr.id = i.produto_id
        WHERE i.id = ${d.pedidoItemId} AND r.pedido_id = ${ped.id} AND i.removido_em IS NULL`.execute(trx)
    ).rows[0];
    if (!item) throw new ErroDeRegra("nao_encontrado", "Item não encontrado.");
    if (item.estado !== "enviada") throw new ErroDeRegra("conflito", "Este item ainda não foi para a produção: tire-o da rodada.");
    const resta = item.quantidade - item.cancelado;
    if (resta <= 0) throw new ErroDeRegra("conflito", "Este item já foi cancelado.");
    const q = d.quantidade ?? resta;
    if (q > resta) throw new ErroDeRegra("conflito", `Só ${resta === 1 ? "resta 1 unidade" : `restam ${resta} unidades`} deste item para cancelar.`);

    // 3. Devolução ao estoque (só se o material serve e a venda baixou algo).
    const movimentoId = d.materialServe && item.movimento_id ? await devolver(trx, quem.usuarioId, ped.id, item, q, d.motivo, d.chave) : null;

    const c = (
      await sql<{ id: number }>`
        INSERT INTO pedido_item_cancelamento (pedido_item_id, quantidade, material_serve, motivo, movimento_id, chave, por)
        VALUES (${item.id}, ${q}, ${d.materialServe}, ${d.motivo}, ${movimentoId}::bigint, ${d.chave}, ${quem.usuarioId}) RETURNING id`.execute(trx)
    ).rows[0]!;
    await sql`
      INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados)
      VALUES ('pedido.item_cancelado', 'pedido_item_cancelamento', ${String(c.id)},
              ${JSON.stringify({ cancelamentoId: c.id, pedidoId: ped.id, rodadaId: item.rodada_id, pedidoItemId: item.id, quantidade: q, materialServe: d.materialServe })}::jsonb)`.execute(trx);
    await criarAviso(trx, {
      unidadeId,
      paraCargos: ["supervisor"],
      tipo: "pedido.item_cancelado",
      texto: `${quem.nome} cancelou ${q}x ${item.produto} do pedido ${ped.id} depois de enviado (${d.materialServe ? "material voltou ao estoque" : "virou perda"}): ${d.motivo}`,
      dados: { pedidoId: ped.id, pedidoItemId: item.id, cancelamentoId: c.id },
    });
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "pedidos.alterar",
      resultado: "permitido",
      alvoTipo: "pedido_item",
      alvoId: item.id,
      detalhes: { operacao: "cancelar_enviado", pedidoId: ped.id, cancelamentoId: c.id, quantidade: q, materialServe: d.materialServe, movimentoId, motivo: d.motivo },
      ip: quem.ip,
    });
    return { cancelamentoId: c.id, pedidoItemId: item.id, quantidade: q, materialServe: d.materialServe, movimentoId, repetido: false };
  });
}

async function gravado(trx: Banco, chave: string): Promise<Omit<ResultadoDoCancelamento, "repetido"> | null> {
  const r = await sql<{ id: number; pedido_item_id: number; quantidade: number; material_serve: boolean; movimento_id: string | null }>`
    SELECT id, pedido_item_id, quantidade, material_serve, movimento_id::text AS movimento_id FROM pedido_item_cancelamento WHERE chave = ${chave}`.execute(trx);
  const x = r.rows[0];
  return x ? { cancelamentoId: x.id, pedidoItemId: x.pedido_item_id, quantidade: x.quantidade, materialServe: x.material_serve, movimentoId: x.movimento_id } : null;
}

/**
 * Devolve ao estoque a parte do consumo do item (q de quantas unidades pedidas), pela ficha gravada no
 * envio (`pedido_item_consumo`, fração exata). Cada item do estoque volta para os lotes de onde a
 * rodada tirou (do em uso, sem a passagem automática), o último tirado primeiro, e nunca mais do que
 * a rodada tirou menos o que outros cancelamentos dela já devolveram. Valor: a parte proporcional do
 * que a rodada tirou daquele item. Devolve o id do movimento, ou nulo se não havia o que devolver.
 */
async function devolver(
  trx: Banco,
  autorId: number,
  pedidoId: number,
  item: { id: number; quantidade: number; rodada_id: number; movimento_id: string | null },
  q: number,
  motivo: string,
  chave: string,
): Promise<string | null> {
  const m = motorDoEstoque;
  const consumo = await sql<{ ingrediente_id: number | null; preparo_id: number | null; area: AreaEstoque; exata: string }>`
    SELECT ingrediente_id, preparo_id, area, exata FROM pedido_item_consumo
    WHERE pedido_item_id = ${item.id} AND sem_baixa IS NULL AND exata IS NOT NULL ORDER BY id`.execute(trx);
  if (consumo.rows.length === 0) return null;
  // Parte do item: q de item.quantidade, em fração exata; soma por item do estoque e área.
  const parte = new Fracao(BigInt(q), BigInt(item.quantidade));
  const refs = consumo.rows.map((c) => (c.ingrediente_id !== null ? { ingredienteId: c.ingrediente_id } : { preparoId: c.preparo_id! }));
  const ids = await m.garantirItens(trx, refs);
  const somas = new Map<string, { itemId: number; area: AreaEstoque; f: Fracao }>();
  consumo.rows.forEach((c, k) => {
    const [n, dd] = c.exata.split("/");
    const f = new Fracao(BigInt(n!), BigInt(dd!)).vezes(parte);
    const ch = `${ids[k]}:${c.area}`;
    const atual = somas.get(ch);
    if (atual) atual.f = atual.f.mais(f);
    else somas.set(ch, { itemId: ids[k]!, area: c.area, f });
  });
  const itens = await m.travarItens(trx, ids);
  // Por item e área: o que voltar a cada lote.
  const planos: { itemId: number; area: AreaEstoque; lotes: { loteId: number; q: bigint }[]; total: bigint }[] = [];
  for (const s of [...somas.values()].sort((a, b) => a.itemId - b.itemId || a.area.localeCompare(b.area))) {
    let falta = q4DaFracao(s.f);
    if (falta <= 0n) continue;
    const tirado = await sql<{ lote_id: number; q: string }>`
      SELECT l.lote_id, (-sum(l.quantidade))::text AS q FROM estoque_movimento_linha l
      WHERE l.movimento_id = ${item.movimento_id}::bigint AND l.item_id = ${s.itemId} AND l.area = ${s.area}
        AND l.local = 'em_uso' AND NOT l.bloqueado AND NOT l.automatica AND l.quantidade < 0
      GROUP BY l.lote_id ORDER BY max(l.id) DESC`.execute(trx);
    const devolvido = await sql<{ lote_id: number; q: string }>`
      SELECT l.lote_id, sum(l.quantidade)::text AS q FROM estoque_movimento_linha l
      JOIN pedido_item_cancelamento c ON c.movimento_id = l.movimento_id JOIN pedido_item i ON i.id = c.pedido_item_id
      WHERE i.rodada_id = ${item.rodada_id} AND l.item_id = ${s.itemId} AND l.area = ${s.area}
      GROUP BY l.lote_id`.execute(trx);
    const jaVoltou = new Map(devolvido.rows.map((x) => [x.lote_id, q4DoBanco(x.q)]));
    const lotes: { loteId: number; q: bigint }[] = [];
    for (const t of tirado.rows) {
      if (falta <= 0n) break;
      const livre = q4DoBanco(t.q) - (jaVoltou.get(t.lote_id) ?? 0n);
      if (livre <= 0n) continue;
      const x = livre < falta ? livre : falta;
      lotes.push({ loteId: t.lote_id, q: x });
      falta -= x;
    }
    const total = lotes.reduce((a, b) => a + b.q, 0n);
    if (total > 0n) planos.push({ itemId: s.itemId, area: s.area, lotes, total });
  }
  if (planos.length === 0) return null;
  const mov = await m.novoMovimento(trx, {
    tipo: "devolucao",
    autorId,
    motivo: "cancelamento",
    observacao: motivo,
    chave: `devolucao:${chave}`.slice(0, 200),
    assinatura: m.assinar("devolucao", { pedidoItemId: item.id, q, chave }),
    origemTipo: "pedido",
    origemId: String(pedidoId),
  });
  const l = new m.Lancamento(trx, mov, itens);
  // Valor: a parte proporcional do que a rodada tirou do item (todas as áreas).
  const porItem = new Map<number, bigint>();
  for (const p of planos) {
    for (const x of p.lotes) await l.mexer(p.itemId, x.loteId, p.area, "em_uso", false, x.q);
    porItem.set(p.itemId, (porItem.get(p.itemId) ?? 0n) + p.total);
  }
  for (const [itemId, voltou] of porItem) {
    const r = (
      await sql<{ q: string; v: string }>`
        SELECT quantidade::text AS q, valor_centavos::text AS v FROM estoque_movimento_item
        WHERE movimento_id = ${item.movimento_id}::bigint AND item_id = ${itemId}`.execute(trx)
    ).rows[0];
    const qSaiu = r ? -q4DoBanco(r.q) : 0n;
    const vSaiu = r ? -BigInt(r.v) : 0n;
    const valor = qSaiu > 0n ? new Fracao(vSaiu * voltou, qSaiu).arredondado() : 0n;
    l.desfazer(itemId, voltou, valor);
  }
  await l.fechar();
  return mov;
}
