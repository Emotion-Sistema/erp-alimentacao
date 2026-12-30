/**
 * Acompanhamento do pedido online (E28 parte 1, decisão 0068; RC-08 itens 6 e 7 e critério 6; RC-10 §8).
 *
 * - O link é o mesmo da E27 (`/pedido/<segredo>`): 32 bytes sorteados; no banco, só o resumo SHA-256 (`loja_pedido_link`).
 *   O id do pedido nunca abre nada.
 * - O link vale enquanto o pedido anda e mais 24 h depois do fim (fechado ou cancelado); enquanto há dinheiro a devolver e
 *   até 24 h depois da devolução (o cartão sem confirmação também conta como pendente); nunca mais que 7 dias depois do
 *   "Pagar"; e deixa de valer na hora em que a conta do
 *   cliente é apagada a pedido (LGPD). Tudo num trecho SQL só (`linkVale`): o link vencido responde igual ao inexistente.
 * - A etapa, a situação de cada item, a posição na fila e a previsão são CALCULADAS do que já existe: a produção
 *   (`producao_item_evento`, pela mesma leitura das telas), as retiradas (Peguei e Entregue), o Saí e o Entregue do motoboy
 *   (E29, decisão 0073), o código da entrega com o pedido na rua (E29 parte 2), o fim do pedido e a
 *   estimativa da cozinha (a capacidade por quem entrou nos tablets, decisão 0065). Nenhum estado novo; nada aqui mexe em
 *   estoque, ticket, pagamento ou entrega (RC-01).
 * - O que sai daqui é o mínimo: nomes dos produtos, quantidades, etapas, posição e previsão. Nunca nome de funcionário,
 *   telefone, endereço, outro pedido ou id interno.
 * - Conta do cliente: a lista dos pedidos dela e um link NOVO sob pedido (o banco não guarda o segredo puro, então não dá
 *   para devolver o antigo), com o mesmo teto de links por pedido do "Pagar".
 */
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { ErroDeRegra } from "./erros";
import { estimarRodadaNoCenario, lerCenario, prometidosDoPedido, type Cenario, type Estimativa } from "./estimativa";
import {
  CARRINHOS_POR_PERGUNTA,
  etapaDoPedido,
  etapasDe,
  LINK_VALE_DIAS_NO_MAXIMO,
  LINK_VALE_HORAS_DEPOIS_DO_FIM,
  previsaoParaOCliente,
  situacaoDoItemOnline,
  type AcompanhamentoDoPedido,
  type EtapaDoPedido,
  type PedidoDaConta,
  type SituacaoDoItemOnline,
} from "./loja-acompanhar-comum";
import type { SituacaoDoPedidoOnline } from "./loja-pagamento-comum";
import { previsaoNaTela } from "./pedidos-consulta";
import { itensDaUnidade, quantasValem } from "./producao-telas";
import { entregaParaOCliente } from "./entregas";
import { previsaoDaParadaDoCliente } from "./entregas-rota";
import { codigoParaOCliente } from "./entregas-codigo";
import { entregasDoPedido } from "./retiradas";

export * from "./loja-acompanhar-comum";

/** O resumo do segredo do link (só ele fica no banco). */
export const resumoDoSegredo = (s: string) => createHash("sha256").update(`loja-acompanhar:${s}`, "utf8").digest();
/** O segredo: 32 bytes sorteados em base64url (43 letras). Fora disso, nem consulta o banco. */
export const FORMATO_DO_SEGREDO = /^[A-Za-z0-9_-]{43}$/;
export const segredoNovo = () => randomBytes(32).toString("base64url");
/** Teto de links por pedido (o "Pagar" repetido e o "Acompanhar" da conta não enchem a tabela). */
export const LINKS_POR_PEDIDO = 20;

/**
 * O link do pedido `o` (loja_pedido) ainda vale (decisão 0068, H6 e H7). `agora` só nos testes (nulo: a hora do banco).
 * - até 7 dias depois do "Pagar";
 * - nunca depois que a conta do cliente foi apagada a pedido (LGPD);
 * - depois do fim do pedido (fechado ou cancelado), por 24 h; e, se ficou dinheiro a devolver (ou o cartão ficou sem
 *   confirmação, `incerto`: pode ter sido cobrado), enquanto não se resolve e até 24 h depois da devolução (revisão do PR
 *   344, B4: antes, o link do `incerto` vencia e voltava a valer quando ele virava "a devolver").
 */
export function linkVale(agora: Date | null = null) {
  const hoje = sql`coalesce(${agora}::timestamptz, now())`;
  return sql`(
    o.criado_em > ${hoje} - make_interval(days => ${LINK_VALE_DIAS_NO_MAXIMO})
    AND NOT EXISTS (SELECT 1 FROM cliente_conta_fim cf WHERE cf.conta_id = o.conta_id)
    AND NOT EXISTS (
      SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id AND f.em <= ${hoje} - make_interval(hours => ${LINK_VALE_HORAS_DEPOIS_DO_FIM})
        -- Dinheiro a devolver, ou cartão sem confirmação (pode ter sido cobrado; o worker ainda consulta): vale até resolver.
        AND NOT EXISTS (SELECT 1 FROM loja_pagamento x WHERE x.loja_pedido_id = o.id AND x.estado IN ('estorno_pendente', 'incerto'))
        AND NOT EXISTS (
          SELECT 1 FROM loja_pagamento x JOIN loja_estorno e ON e.loja_pagamento_id = x.id
          WHERE x.loja_pedido_id = o.id AND e.estornado_em > ${hoje} - make_interval(hours => ${LINK_VALE_HORAS_DEPOIS_DO_FIM}))))`;
}

const esquemaDosCarrinhos = z.object({ carrinhos: z.array(z.string().regex(/^[A-Za-z0-9_-]{43}$/)).min(1).max(CARRINHOS_POR_PERGUNTA) }).strict();
/**
 * "Este pedido é o de um destes carrinhos?" (faxina, defeito 3). O aparelho manda os RESUMOS das chaves dos carrinhos que ele
 * levou ao "Pagar" e recebe de volta o que virou este pedido (nulo: nenhum). Serve para o carrinho comprado sair do aparelho por
 * qualquer link do pedido, mesmo quando a resposta do "Pagar" se perdeu. Quem só tem o link não aprende nada: o resumo não sai
 * daqui, só volta para quem já o tinha. Link que não vale: nulo (404, como todo "não achei").
 */
export async function pedidoEDoCarrinho(db: Banco, segredo: unknown, dados: unknown): Promise<{ carrinho: string | null } | null> {
  if (typeof segredo !== "string" || !FORMATO_DO_SEGREDO.test(segredo)) return null;
  const d = esquemaDosCarrinhos.safeParse(dados);
  if (!d.success) throw new ErroDeRegra("dados_invalidos", "Dados inválidos.");
  const o = (
    await sql<{ chave: string }>`SELECT o.chave FROM loja_pedido_link l JOIN loja_pedido o ON o.id = l.loja_pedido_id
      WHERE l.resumo = ${resumoDoSegredo(segredo)} AND ${linkVale()}`.execute(db)
  ).rows[0];
  return o ? { carrinho: d.data.carrinhos.includes(o.chave) ? o.chave : null } : null;
}

// ---------------------------------------------------------------- situação do pagamento (a mesma do link e da conta)

export type EstadoDoPagamentoOnline = "criando" | "aguardando" | "pago" | "expirado" | "falhou" | "incerto" | "estorno_pendente" | "estornado";

const SITUACAO_DO_ESTADO: Record<EstadoDoPagamentoOnline, SituacaoDoPedidoOnline> = {
  criando: "gerando",
  aguardando: "aguardando_pagamento",
  pago: "pago",
  expirado: "expirado",
  falhou: "falhou",
  incerto: "sem_confirmacao",
  estorno_pendente: "a_devolver",
  estornado: "devolvido",
};

/** A situação para o cliente. Sem cobrança online (a empresa do convênio paga tudo; decisão 0059): na fatura ou cancelado. */
export function situacaoDoPedidoOnline(estado: EstadoDoPagamentoOnline | null, motivo: string | null, cancelado: boolean): SituacaoDoPedidoOnline {
  if (estado === null) return cancelado ? "cancelado" : "na_fatura";
  if (estado === "falhou" && motivo === "cartao_recusado") return "recusado";
  if (estado === "falhou" && motivo === "sem_confirmacao") return "sem_confirmacao";
  return SITUACAO_DO_ESTADO[estado];
}

// ---------------------------------------------------------------- acompanhamento

/** Quem fornece a fila da unidade (a loja guarda alguns segundos; `fresco`: lê de novo agora). */
export type FornecedorDeCenario = (unidadeId: number, fresco: boolean) => Promise<Cenario>;

const ETAPAS_DA_PRODUCAO: EtapaDoPedido[] = ["recebido", "na_fila", "em_preparo"];

/**
 * A etapa de um pedido online JÁ CONFIRMADO (pago, ou na fatura), pelo que já está gravado: a mesma conta da página do
 * link e dos avisos no celular (E28 parte 3, decisão 0071). Só leitura.
 */
export async function lerEtapaDoPedido(
  db: Banco,
  p: { pedidoId: number; unidadeId: number; receber: "entrega" | "retirada"; fechado: boolean },
): Promise<{ etapa: EtapaDoPedido; itens: AcompanhamentoDoPedido["itens"]; agora: Date; rodadas: number[]; saidaEm: number | null; saidas: number }> {
  const [base, entregas, itensDoPedido, motoboy] = await Promise.all([
    sql<{ agora: Date; rodadas: number[] | null; peguei: boolean }>`
      SELECT now() AS agora,
        (SELECT array_agg(r.id ORDER BY r.id) FROM pedido_rodada r WHERE r.pedido_id = ${p.pedidoId} AND r.estado = 'enviada') AS rodadas,
        EXISTS (SELECT 1 FROM retirada rt JOIN retirada_evento e ON e.retirada_id = rt.id AND e.tipo = 'peguei'
                WHERE rt.pedido_id = ${p.pedidoId}
                  AND NOT EXISTS (SELECT 1 FROM retirada_evento d WHERE d.retirada_id = rt.id AND d.tipo = 'desfeito')) AS peguei`.execute(db),
    entregasDoPedido(db, p.pedidoId),
    // Os itens enviados que valem (o que foi tirado do pedido não aparece), e se passam pela produção.
    sql<{ id: number; nome: string; quantidade: number; producao: boolean }>`
      SELECT i.id, pr.nome,
        i.quantidade - coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0)::int AS quantidade,
        EXISTS (SELECT 1 FROM producao_ticket_item ti WHERE ti.pedido_item_id = i.id) AS producao
      FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto pr ON pr.id = i.produto_id
      WHERE r.pedido_id = ${p.pedidoId} AND r.estado = 'enviada' AND i.removido_em IS NULL ORDER BY i.id`.execute(db),
    // Na entrega (E29, decisão 0073): o Saí e o Entregue do motoboy.
    p.receber === "entrega" ? entregaParaOCliente(db, p.pedidoId) : null,
  ]);
  const { agora, peguei } = base.rows[0]!;
  const rodadas = base.rows[0]!.rodadas ?? [];
  // A casa marcou Entregue em todas as rodadas: na retirada, o cliente levou; na entrega, o atendente levou ao caixa.
  const naCasa = rodadas.length > 0 && rodadas.every((r) => entregas.get(r)?.entregue);
  // Na entrega, "Saiu" e "Entregue" são do motoboy (antes da E29, o Entregue da casa virava "Saiu"; H4 da 0068 revista).
  // Fechado também conta como entregue (Pago e Entregue).
  const entregue = p.fechado || (motoboy ? motoboy.entregueEm !== null : naCasa);
  const saiu = motoboy?.saiuEm != null;
  const saidaEm = motoboy?.saiuEm ? motoboy.saiuEm.getTime() : null;

  // A situação de cada parte na produção: a mesma leitura das telas (o último toque que vale), só deste pedido. Pedido
  // fechado, entregue, na rua ou já com a casa não precisa (e sai das telas): tudo pronto.
  const tudoPronto = entregue || saiu || naCasa;
  const linhas = tudoPronto ? [] : await itensDaUnidade(db, p.unidadeId, { pedidoId: p.pedidoId });
  const itens: AcompanhamentoDoPedido["itens"] = [];
  // Só o que passa pela cozinha decide a etapa (a bebida da geladeira, sempre pronta, não adianta o pedido).
  const producao: SituacaoDoItemOnline[] = [];
  for (const i of itensDoPedido.rows) {
    if (i.quantidade <= 0) continue;
    const partes = linhas.filter((l) => l.pedido_item_id === i.id && quantasValem(l) > 0);
    // Sem produção (bebida da geladeira), entregue, ou ticket de mais de 12 h (fora das telas): pronto.
    if (!i.producao || tudoPronto || !partes.length) {
      itens.push({ nome: i.nome, quantidade: i.quantidade, situacao: "pronto" });
      continue;
    }
    // Cada parte do combo no seu tipo; o nome é o da parte (sem adicionais nem observação).
    for (const l of partes) {
      const situacao = situacaoDoItemOnline(l.situacao ?? "novo");
      itens.push({ nome: l.descricao.split(" · ")[0]!, quantidade: quantasValem(l), situacao });
      producao.push(situacao);
    }
  }
  return { etapa: etapaDoPedido({ receber: p.receber, producao, peguei, entregue, saiu }), itens, agora, rodadas, saidaEm, saidas: motoboy?.saidas ?? 0 };
}

/**
 * A posição na fila e a previsão de um pedido que está na cozinha: a rodada enviada que fica pronta por último (pela
 * estimativa da cozinha, com a capacidade por quem entrou nos tablets, decisão 0065), os pedidos à frente dela nas mesmas
 * filas (por tipo de produção) e o horário de pronto mais `segundosAMais` (o prazo a mais da casa e, na entrega, o tempo do
 * bairro). `mudou`: a cozinha passou do prometido no envio além do limite da casa. Nulo: tudo pronto (ou fora da fila).
 * A MESMA conta serve o link do pedido online (abaixo) e o "Acompanhe" público sem conta (acompanhe.ts, decisão 0076).
 */
export async function filaDoPedidoNaCozinha(
  db: Banco,
  p: { pedidoId: number; unidadeId: number; rodadas: number[]; segundosAMais: number },
  cenario: FornecedorDeCenario,
): Promise<{ previsao: { texto: string; previstoPara: string; mudou: boolean }; pedidosAFrente: number } | null> {
  let c = await cenario(p.unidadeId, false);
  // A fila guardada é de antes deste pedido entrar na cozinha (ou de antes de um toque): lê de novo.
  const faltaNoCenario = (x: Cenario) => !x.ativos.some((a) => a.pedidoId === p.pedidoId);
  if (faltaNoCenario(c)) c = await cenario(p.unidadeId, true);
  let pior: { e: Estimativa; rodadaId: number } | null = null;
  for (const r of p.rodadas) {
    const e = estimarRodadaNoCenario(c, r, true);
    if (e && !e.pronta && (!pior || e.prontoS > pior.e.prontoS)) pior = { e, rodadaId: r };
  }
  if (!pior) return null;
  const prometido = (await prometidosDoPedido(db, p.pedidoId))[pior.rodadaId] ?? null;
  return {
    previsao: { ...previsaoParaOCliente(c.agora.getTime(), pior.e.prontoS + p.segundosAMais), mudou: previsaoNaTela(pior.e, prometido, c.config.pioraS).piorou },
    pedidosAFrente: pior.e.pedidosAFrente,
  };
}

/**
 * O acompanhamento de um pedido online JÁ CONFIRMADO (pago, ou na fatura). Quem chama já achou o pedido pelo segredo do
 * link (e conferiu que o link vale).
 */
export async function acompanhamentoDoPedido(
  db: Banco,
  p: { pedidoId: number; unidadeId: number; receber: "entrega" | "retirada"; fechado: boolean; minutosDeEntrega: number; prazoExtraMin: number },
  cenario: FornecedorDeCenario = (u) => lerCenario(db, u),
): Promise<AcompanhamentoDoPedido> {
  const { etapa, itens, agora, rodadas, saidaEm } = await lerEtapaDoPedido(db, p);

  let previsao: AcompanhamentoDoPedido["previsao"] = null;
  let pedidosAFrente: number | null = null;
  const entregaSegundos = p.receber === "entrega" ? p.minutosDeEntrega * 60 : 0;
  if (ETAPAS_DA_PRODUCAO.includes(etapa)) {
    // Como na loja antes de pagar: o preparo pela fila real, mais o prazo a mais da casa e, na entrega, o tempo do bairro.
    const f = await filaDoPedidoNaCozinha(db, { pedidoId: p.pedidoId, unidadeId: p.unidadeId, rodadas, segundosAMais: p.prazoExtraMin * 60 + entregaSegundos }, cenario);
    if (f) {
      previsao = f.previsao;
      pedidosAFrente = f.pedidosAFrente;
    }
  } else if (etapa === "pronto" && p.receber === "entrega") {
    const c = await cenario(p.unidadeId, false);
    previsao = { ...previsaoParaOCliente(c.agora.getTime(), c.config.embalagemS + entregaSegundos), mudou: false };
  } else if (etapa === "saiu_para_entrega" && saidaEm !== null) {
    // Saiu (E29 parte 4, ideia nº 23): a previsão da PARADA deste pedido na saída, somando as paradas antes dela (o tempo de
    // cada bairro: o real pelo histórico ou o cadastrado; entregas-rota-comum.ts). Passou dela: "a qualquer momento". Bairro
    // sem tempo (nesta parada ou numa antes): sem previsão.
    const parada = await previsaoDaParadaDoCliente(db, p.pedidoId, agora);
    if (parada) {
      const falta = (parada.getTime() - agora.getTime()) / 1000;
      previsao = falta > 0 ? { ...previsaoParaOCliente(agora.getTime(), falta), mudou: false } : { texto: "a qualquer momento", previstoPara: null, mudou: false };
    }
  }
  // O código da entrega (E29 parte 2): só com o pedido na rua, só nesta página (nunca nos avisos no celular).
  const codigoDeEntrega = etapa === "saiu_para_entrega" ? await codigoParaOCliente(db, p.pedidoId) : null;
  return { etapa, etapas: etapasDe(p.receber), itens, pedidosAFrente, previsao, codigoDeEntrega, calculadoEm: agora.toISOString() };
}

// ---------------------------------------------------------------- conta do cliente

const TEXTO_NA_CONTA: Record<SituacaoDoPedidoOnline, string> = {
  gerando: "Aguardando o pagamento",
  aguardando_pagamento: "Aguardando o pagamento",
  pago: "Em andamento",
  na_fatura: "Em andamento",
  expirado: "Não foi pago",
  falhou: "Não foi pago",
  recusado: "Não foi pago",
  sem_confirmacao: "Pagamento não confirmado",
  a_devolver: "Pagamento a devolver",
  devolvido: "Pagamento devolvido",
  cancelado: "Cancelado",
};

/** Os pedidos online da conta cujo link ainda vale (os 10 mais novos). Só a própria conta chama (pelo cookie). */
export async function pedidosDaConta(db: Banco, contaId: number, agora: Date | null = null): Promise<PedidoDaConta[]> {
  const r = await sql<{ id: number; criado_em: Date; receber: "entrega" | "retirada"; total: number; estado: EstadoDoPagamentoOnline | null; motivo: string | null; fim: string | null; totem: boolean }>`
    SELECT o.id, o.criado_em, o.receber, o.total_centavos AS total, lp.estado, lp.motivo, f.situacao AS fim, o.ponto_de_venda = 'totem' AS totem
    FROM loja_pedido o LEFT JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id LEFT JOIN pedido_fim f ON f.pedido_id = o.pedido_id
    WHERE o.conta_id = ${contaId} AND ${linkVale(agora)}
    ORDER BY o.id DESC LIMIT 10`.execute(db);
  return r.rows.map((x) => {
    const s = situacaoDoPedidoOnline(x.estado, x.motivo, x.fim === "cancelado");
    return {
      ref: x.id,
      em: x.criado_em.toISOString(),
      receber: x.receber,
      totalCentavos: x.total,
      texto: (s === "pago" || s === "na_fatura") && x.fim === "fechado" ? "Concluído" : TEXTO_NA_CONTA[s],
      doTotem: x.totem,
    };
  });
}

const esquemaDoLinkDaConta = z.object({ ref: z.number({ error: "Pedido inválido." }).int().positive().max(2_147_483_647) }, { error: "Pedido inválido." }).strict();

/**
 * Um link novo para um pedido DA CONTA (o "Acompanhar" da lista). Pedido de outra conta, de convidado, vencido ou com a
 * conta apagada: "não encontrado", igual a inexistente. Mesmo teto de links do "Pagar", sob a mesma trava (o resumo da
 * chave do carrinho, que é o que fica em loja_pedido.chave desde a 0132). Quem chama já conferiu a sessão da conta.
 */
export async function novoLinkDoPedidoDaConta(
  db: Banco,
  contaId: number,
  dados: unknown,
  /** O segredo da sessão da conta (migração 0215): só com ele a loja cria o link de um pedido da conta. */
  segredoDaSessao: string,
): Promise<{ acompanhar: string }> {
  const v = esquemaDoLinkDaConta.safeParse(dados);
  if (!v.success) throw new ErroDeRegra("dados_invalidos", "Pedido inválido.");
  const segredo = segredoNovo();
  await db.transaction().execute(async (trx) => {
    const o = (await sql<{ id: number; chave: string }>`SELECT o.id, o.chave FROM loja_pedido o WHERE o.id = ${v.data.ref} AND o.conta_id = ${contaId} AND ${linkVale()}`.execute(trx)).rows[0];
    if (!o) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`loja_pedido:${o.chave}`}))`.execute(trx);
    const links = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido_link WHERE loja_pedido_id = ${o.id}`.execute(trx)).rows[0]!.n;
    if (links >= LINKS_POR_PEDIDO) throw new ErroDeRegra("conflito", "Este pedido já tem muitos links. Abra um link que você já recebeu.");
    await sql`SELECT set_config('erp.loja_sessao', ${segredoDaSessao}, true)`.execute(trx);
    await sql`INSERT INTO loja_pedido_link (resumo, loja_pedido_id) VALUES (${resumoDoSegredo(segredo)}, ${o.id})`.execute(trx);
  });
  return { acompanhar: segredo };
}
