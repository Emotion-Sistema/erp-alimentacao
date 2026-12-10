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
import { NOME_DO_MOTIVO, TIPOS_DE_MOTIVO } from "./pedidos-comum";
import { pode } from "./permissoes";
import { pedidoFechado, contaQuitada, recusarPedidoOnline } from "./pedidos";
import { calcularConta, conferirFaturaDaConta } from "./caixa-conta";
import { pagouAMais, reais } from "./caixa-comum";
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
      /** Por que mudou (decisão 0011): obrigatório, para o gerente separar o erro da troca. */
      motivoTipo: z.enum(TIPOS_DE_MOTIVO, { error: "Diga o motivo: lançado errado, cliente trocou ou outro." }),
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

const PEDIDO_DE_OUTRO = "Só dá para alterar pedido que você abriu ou item que você lançou. Chame o supervisor.";

export async function cancelarItemEnviado(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDoCancelamento> {
  const quem = await exigir(db, ator, "pedidos.alterar", { tipo: "pedido_item" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const p = esquemaCancelar.safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", [...new Set(p.error.issues.map((i) => i.message))].join(" "));
  const d = p.data;
  try {
    return await cancelar(db, quem, quem.unidadeId, d);
  } catch (e) {
    // Se a auditoria falhar, a pessoa ainda vê o motivo da recusa.
    if (e instanceof ErroDeRegra && (e as ErroDeRegra & { pedidoDeOutro?: boolean }).pedidoDeOutro)
      await auditar(db, {
        usuarioId: quem.usuarioId,
        acao: "pedidos.alterar",
        resultado: "recusado",
        alvoTipo: "pedido_item",
        alvoId: d.pedidoItemId,
        detalhes: { motivo: "pedido_de_outro", pedidoId: d.pedidoId },
        ip: quem.ip,
      }).catch(() => undefined);
    // A mesma chave ao mesmo tempo em dois pedidos (travas diferentes): quem chegou depois esbarra no
    // UNIQUE da chave; responde como a repetição (ou o conflito) em vez do erro do banco.
    if ((e as { code?: string }).code === "23505") {
      const ja = await gravado(db, d.chave);
      if (ja) return repeticao(ja, d);
    }
    throw e;
  }
}

type Dados = z.infer<typeof esquemaCancelar>;

/** A mesma chave só vale para o mesmo pedido de cancelamento (item, quantidade, material). */
function repeticao(ja: Omit<ResultadoDoCancelamento, "repetido">, d: Dados): ResultadoDoCancelamento {
  if (ja.pedidoItemId !== d.pedidoItemId || ja.materialServe !== d.materialServe || (d.quantidade !== undefined && d.quantidade !== ja.quantidade))
    throw new ErroDeRegra("conflito", "Esta chave já foi usada em outro cancelamento.");
  return { ...ja, repetido: true };
}

async function cancelar(db: Banco, quem: Ator, unidadeId: number, d: Dados): Promise<ResultadoDoCancelamento> {
  return db.transaction().execute(async (trx) => {
    // 1. Trava o pedido (da unidade): um cancelamento por vez no pedido, e o envio espera.
    const ped = (
      await sql<{ id: number; aberto_por: number }>`
        SELECT p.id, p.aberto_por FROM pedido p WHERE p.id = ${d.pedidoId} AND p.unidade_id = ${unidadeId} FOR UPDATE`.execute(trx)
    ).rows[0];
    if (!ped) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
    // Pedido da loja online: cancelar devolveria o estoque sem devolver o dinheiro (o estorno é da E27 parte 2).
    await recusarPedidoOnline(trx, ped.id);
    // Fechado conferido depois da trava, em outra consulta (vê o que quem segurava a trava gravou).
    const fechado = await pedidoFechado(trx, ped.id);
    // 2. A mesma chave de novo devolve o que foi gravado (dois toques, reenvio do aparelho).
    const ja = await gravado(trx, d.chave);
    if (ja) return repeticao(ja, d);
    // Pedido fechado (pago e entregue, ou cancelado) não muda mais.
    if (fechado) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
    if (await contaQuitada(trx, ped.id)) throw new ErroDeRegra("conflito", "A conta deste pedido já foi paga: para mudar, o caixa estorna o pagamento antes.");
    const item = (
      await sql<{ id: number; quantidade: number; rodada_id: number; estado: string; movimento_id: string | null; produto: string; cancelado: number; devolvido: number; lancado_por: number }>`
        SELECT i.id, i.quantidade, i.rodada_id, r.estado, i.lancado_por, r.movimento_id::text AS movimento_id, pr.nome AS produto,
          (SELECT coalesce(sum(c.quantidade), 0)::int FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id) AS cancelado,
          (SELECT coalesce(sum(c.quantidade), 0)::int FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id AND c.material_serve) AS devolvido
        FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto pr ON pr.id = i.produto_id
        WHERE i.id = ${d.pedidoItemId} AND r.pedido_id = ${ped.id} AND i.removido_em IS NULL`.execute(trx)
    ).rows[0];
    if (!item) throw new ErroDeRegra("nao_encontrado", "Item não encontrado.");
    if (item.estado !== "enviada") throw new ErroDeRegra("conflito", "Este item ainda não foi para a produção: tire-o da rodada.");
    // Atendente só altera pedido próprio (decisão 0011): o que abriu ou o item que lançou. Quem vê
    // todos os pedidos (supervisor, gerente) altera qualquer um.
    // A recusa vai para a auditoria fora desta transação (que é desfeita), em cancelarItemEnviado.
    if (!pode(quem.cargoAtivo, "pedidos.ver_todos") && ped.aberto_por !== quem.usuarioId && item.lancado_por !== quem.usuarioId)
      throw Object.assign(new ErroDeRegra("sem_permissao", PEDIDO_DE_OUTRO), { pedidoDeOutro: true });
    const resta = item.quantidade - item.cancelado;
    if (resta <= 0) throw new ErroDeRegra("conflito", "Este item já foi cancelado.");
    const q = d.quantidade ?? resta;
    if (q > resta) throw new ErroDeRegra("conflito", `Só ${resta === 1 ? "resta 1 unidade" : `restam ${resta} unidades`} deste item para cancelar.`);

    // 3. Devolução ao estoque, o registro, a cozinha e o supervisor avisados, a auditoria.
    const c = await cancelarItemNaTrx(trx, quem, unidadeId, ped.id, item, q, d, "pedidos.alterar");
    const movimentoId = c.movimentoId;
    // Já foi pago parte da conta: o novo total não pode ficar abaixo do pago (E17; o caixa estorna antes).
    const conta = await calcularConta(trx, ped.id);
    // Convênio (decisão 0047): a fatura da empresa não pode ficar pagando mais do que a compra da pessoa (item dela tirado).
    conferirFaturaDaConta(conta, "cancelar este item");
    if (conta.saldoCentavos < 0)
      throw new ErroDeRegra("conflito", `Já foram pagos ${reais(conta.pagoCentavos)} desta conta: o caixa precisa estornar um pagamento antes de tirar este item.`);
    // Conta dividida: quem já pagou a parte dele não pode ficar com parte menor do que pagou.
    const aMais = pagouAMais(conta.pagadores);
    if (aMais) throw new ErroDeRegra("conflito", `${aMais.pagador} já pagou ${reais(aMais.pagoCentavos)}: o caixa precisa estornar o pagamento dele antes de tirar este item.`);
    return { cancelamentoId: c.cancelamentoId, pedidoItemId: item.id, quantidade: q, materialServe: d.materialServe, movimentoId, repetido: false };
  });
}

/** O item enviado, como o cancelamento precisa dele. */
export type ItemParaCancelar = { id: number; quantidade: number; rodada_id: number; movimento_id: string | null; produto: string; devolvido: number };

/**
 * O cancelamento de `q` unidades de um item enviado, já conferido e com o pedido travado (o caminho de sempre e o
 * cancelamento do pedido online pago pela gerência, decisão 0058): a devolução ao estoque (só se o material serve e a
 * venda baixou algo: o movimento compensatório), o registro, o evento para a cozinha, o aviso aos supervisores e a
 * auditoria. Nada de conta aqui: quem chama confere.
 */
export async function cancelarItemNaTrx(
  trx: Banco,
  quem: Ator,
  unidadeId: number,
  pedidoId: number,
  item: ItemParaCancelar,
  q: number,
  d: { materialServe: boolean; motivo: string; motivoTipo: (typeof TIPOS_DE_MOTIVO)[number]; chave: string },
  acao: "pedidos.alterar" | "pagamento_online.devolver",
): Promise<{ cancelamentoId: number; movimentoId: string | null }> {
  const movimentoId = d.materialServe && item.movimento_id ? await devolver(trx, quem.usuarioId, pedidoId, item, q, d.motivo, d.chave) : null;
  const c = (
    await sql<{ id: number }>`
      INSERT INTO pedido_item_cancelamento (pedido_item_id, quantidade, material_serve, motivo, motivo_tipo, movimento_id, chave, por)
      VALUES (${item.id}, ${q}, ${d.materialServe}, ${d.motivo}, ${d.motivoTipo}, ${movimentoId}::bigint, ${d.chave}, ${quem.usuarioId}) RETURNING id`.execute(trx)
  ).rows[0]!;
  await sql`
    INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados)
    VALUES ('pedido.item_cancelado', 'pedido_item_cancelamento', ${String(c.id)},
            ${JSON.stringify({ cancelamentoId: c.id, pedidoId, rodadaId: item.rodada_id, pedidoItemId: item.id, quantidade: q, materialServe: d.materialServe })}::jsonb)`.execute(trx);
  await criarAviso(trx, {
    unidadeId,
    paraCargos: ["supervisor"],
    tipo: "pedido.item_cancelado",
    texto: `${quem.nome} alterou o pedido ${pedidoId}: tirou ${q}x ${item.produto} depois de enviado (${d.materialServe ? "material voltou ao estoque" : "virou perda"}). ${NOME_DO_MOTIVO[d.motivoTipo]}: ${d.motivo}`.slice(0, 500),
    dados: { pedidoId, pedidoItemId: item.id, cancelamentoId: c.id },
  });
  await auditar(trx, {
    usuarioId: quem.usuarioId,
    acao,
    resultado: "permitido",
    alvoTipo: "pedido_item",
    alvoId: item.id,
    detalhes: { operacao: "cancelar_enviado", pedidoId, cancelamentoId: c.id, quantidade: q, materialServe: d.materialServe, movimentoId, motivo: d.motivo, motivoTipo: d.motivoTipo },
    ip: quem.ip,
  });
  return { cancelamentoId: c.id, movimentoId };
}

async function gravado(trx: Banco, chave: string): Promise<Omit<ResultadoDoCancelamento, "repetido"> | null> {
  const r = await sql<{ id: number; pedido_item_id: number; quantidade: number; material_serve: boolean; movimento_id: string | null }>`
    SELECT id, pedido_item_id, quantidade, material_serve, movimento_id::text AS movimento_id FROM pedido_item_cancelamento WHERE chave = ${chave}`.execute(trx);
  const x = r.rows[0];
  return x ? { cancelamentoId: x.id, pedidoItemId: x.pedido_item_id, quantidade: x.quantidade, materialServe: x.material_serve, movimentoId: x.movimento_id } : null;
}

const fracao = (exata: string) => {
  const [n, d] = exata.split("/");
  return new Fracao(BigInt(n!), BigInt(d!));
};

/**
 * Devolve ao estoque a parte do consumo do item, pela ficha gravada no envio (`pedido_item_consumo`,
 * fração exata). Regras (decisão 0031 item 21):
 * - A parte do item: o que a ficha pediu para as unidades canceladas, vezes a fração que a rodada de
 *   fato tirou daquele ingrediente (na venda liberada sem saldo, a falta se reparte entre todos os
 *   itens da rodada: cada unidade que fica continua com a sua parte da baixa).
 * - A conta é acumulada por item (tudo o que já foi cancelado dele menos o que já voltou), para os
 *   arredondamentos não sobrarem nem passarem: cancelar tudo devolve exatamente o que saiu.
 * - Volta para os lotes de onde a rodada tirou (em uso, sem a passagem automática), o último tirado
 *   primeiro, nunca mais do que a rodada tirou menos o que já voltou. Lote com algo bloqueado na área
 *   recebe a devolução como bloqueada (recolhimento, quarentena: não volta a ficar à venda).
 * - Valor: também acumulado por rodada, a parte do valor que saiu na proporção do que já voltou.
 */
async function devolver(
  trx: Banco,
  autorId: number,
  pedidoId: number,
  item: { id: number; quantidade: number; rodada_id: number; movimento_id: string | null; devolvido: number },
  q: number,
  motivo: string,
  chave: string,
): Promise<string | null> {
  const m = motorDoEstoque;
  // Consumo gravado de todos os itens da rodada (para a fração que a rodada de fato tirou).
  const consumo = await sql<{ pedido_item_id: number; ingrediente_id: number | null; preparo_id: number | null; area: AreaEstoque; exata: string }>`
    SELECT c.pedido_item_id, c.ingrediente_id, c.preparo_id, c.area, c.exata FROM pedido_item_consumo c
    JOIN pedido_item i ON i.id = c.pedido_item_id
    WHERE i.rodada_id = ${item.rodada_id} AND c.sem_baixa IS NULL AND c.exata IS NOT NULL ORDER BY c.id`.execute(trx);
  if (!consumo.rows.some((c) => c.pedido_item_id === item.id)) return null;
  const refs = consumo.rows.map((c) => (c.ingrediente_id !== null ? { ingredienteId: c.ingrediente_id } : { preparoId: c.preparo_id! }));
  const ids = await m.garantirItens(trx, refs);
  // Por item do estoque e área: quanto a rodada pediu (todos os itens) e quanto este item pediu.
  const pares = new Map<string, { itemId: number; area: AreaEstoque; rodada: Fracao; doItem: Fracao }>();
  consumo.rows.forEach((c, k) => {
    const ch = `${ids[k]}:${c.area}`;
    const f = fracao(c.exata);
    const x = pares.get(ch) ?? { itemId: ids[k]!, area: c.area, rodada: Fracao.ZERO, doItem: Fracao.ZERO };
    x.rodada = x.rodada.mais(f);
    if (c.pedido_item_id === item.id) x.doItem = x.doItem.mais(f);
    pares.set(ch, x);
  });
  const usados = [...pares.values()].filter((x) => x.doItem.n > 0n);
  const itens = await m.travarItens(trx, [...new Set(usados.map((x) => x.itemId))]);
  // O que a rodada tirou, por lote, e o que cancelamentos da rodada já devolveram (por lote e deste item).
  const tirado = await sql<{ item_id: number; area: AreaEstoque; lote_id: number; q: string }>`
    SELECT l.item_id, l.area, l.lote_id, (-sum(l.quantidade))::text AS q FROM estoque_movimento_linha l
    WHERE l.movimento_id = ${item.movimento_id}::bigint AND l.local = 'em_uso' AND NOT l.bloqueado AND NOT l.automatica AND l.quantidade < 0
    GROUP BY l.item_id, l.area, l.lote_id ORDER BY max(l.id) DESC`.execute(trx);
  const voltou = await sql<{ item_id: number; area: AreaEstoque; lote_id: number; pedido_item_id: number; q: string }>`
    SELECT l.item_id, l.area, l.lote_id, c.pedido_item_id, sum(l.quantidade)::text AS q FROM estoque_movimento_linha l
    JOIN pedido_item_cancelamento c ON c.movimento_id = l.movimento_id JOIN pedido_item i ON i.id = c.pedido_item_id
    WHERE i.rodada_id = ${item.rodada_id}
    GROUP BY l.item_id, l.area, l.lote_id, c.pedido_item_id`.execute(trx);
  // Só as unidades que voltaram (material serve): a que virou perda não volta depois por tabela.
  const parte = new Fracao(BigInt(item.devolvido + q), BigInt(item.quantidade));
  const planos: { itemId: number; area: AreaEstoque; loteId: number; q: bigint }[] = [];
  for (const s of usados.sort((a, b) => a.itemId - b.itemId || a.area.localeCompare(b.area))) {
    const doPar = <T extends { item_id: number; area: AreaEstoque }>(x: T) => x.item_id === s.itemId && x.area === s.area;
    const lotes = tirado.rows.filter(doPar);
    const saiu = lotes.reduce((a, b) => a + q4DoBanco(b.q), 0n);
    if (saiu <= 0n) continue;
    // Alvo acumulado deste item: a parte cancelada do que ele pediu, na fração que a rodada tirou.
    const alvo = q4DaFracao(s.doItem.vezes(parte).vezes(new Fracao(saiu, 1n)).dividido(s.rodada.vezes(Fracao.inteiro(10_000))));
    const jaDoItem = voltou.rows.filter((x) => doPar(x) && x.pedido_item_id === item.id).reduce((a, b) => a + q4DoBanco(b.q), 0n);
    let falta = alvo - jaDoItem;
    for (const t of lotes) {
      if (falta <= 0n) break;
      const jaNoLote = voltou.rows.filter((x) => doPar(x) && x.lote_id === t.lote_id).reduce((a, b) => a + q4DoBanco(b.q), 0n);
      const livre = q4DoBanco(t.q) - jaNoLote;
      if (livre <= 0n) continue;
      const x = livre < falta ? livre : falta;
      planos.push({ itemId: s.itemId, area: s.area, loteId: t.lote_id, q: x });
      falta -= x;
    }
  }
  if (planos.length === 0) return null;
  const mov = await m.novoMovimento(trx, {
    tipo: "devolucao",
    autorId,
    motivo: "cancelamento",
    observacao: motivo,
    chave: `devolucao:${chave}`,
    assinatura: m.assinar("devolucao", { pedidoItemId: item.id, q, chave }),
    origemTipo: "pedido",
    origemId: String(pedidoId),
  });
  const l = new m.Lancamento(trx, mov, itens);
  const porItem = new Map<number, bigint>();
  for (const p of planos) {
    const bloq = await sql<{ b: boolean }>`
      SELECT EXISTS (SELECT 1 FROM estoque_saldo WHERE lote_id = ${p.loteId} AND area = ${p.area} AND bloqueado AND quantidade > 0) AS b`.execute(trx);
    await l.mexer(p.itemId, p.loteId, p.area, "em_uso", bloq.rows[0]!.b, p.q);
    porItem.set(p.itemId, (porItem.get(p.itemId) ?? 0n) + p.q);
  }
  // Valor acumulado na rodada: (tudo o que já voltou + agora) / o que saiu, vezes o valor que saiu,
  // menos o valor que já voltou. Cancelar tudo devolve exatamente o valor que saiu.
  for (const [itemId, agora] of porItem) {
    const r = (
      await sql<{ q: string; v: string; qv: string; vv: string }>`
        SELECT mi.quantidade::text AS q, mi.valor_centavos::text AS v,
          coalesce((SELECT sum(d.quantidade) FROM estoque_movimento_item d JOIN pedido_item_cancelamento c ON c.movimento_id = d.movimento_id
            JOIN pedido_item i ON i.id = c.pedido_item_id WHERE i.rodada_id = ${item.rodada_id} AND d.item_id = ${itemId}), 0)::text AS qv,
          coalesce((SELECT sum(d.valor_centavos) FROM estoque_movimento_item d JOIN pedido_item_cancelamento c ON c.movimento_id = d.movimento_id
            JOIN pedido_item i ON i.id = c.pedido_item_id WHERE i.rodada_id = ${item.rodada_id} AND d.item_id = ${itemId}), 0)::text AS vv
        FROM estoque_movimento_item mi WHERE mi.movimento_id = ${item.movimento_id}::bigint AND mi.item_id = ${itemId}`.execute(trx)
    ).rows[0];
    const qSaiu = r ? -q4DoBanco(r.q) : 0n;
    const vSaiu = r ? -BigInt(r.v) : 0n;
    let valor = 0n;
    if (qSaiu > 0n && vSaiu > 0n) {
      const qTotal = q4DoBanco(r!.qv) + agora;
      const alvo = qTotal >= qSaiu ? vSaiu : new Fracao(vSaiu * qTotal, qSaiu).arredondado();
      valor = alvo - BigInt(r!.vv);
      if (valor < 0n) valor = 0n;
    }
    l.desfazer(itemId, agora, valor);
  }
  await l.fechar();
  return mov;
}
