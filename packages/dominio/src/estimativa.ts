/**
 * Estimativa de tempo (E16; RC-10 §7; decisão 0037): lê a fila do banco e faz a conta de
 * `estimativa-comum.ts`.
 *
 * - Capacidade de cada tipo (decisão 0065, resposta do responsável em 15/12/2026: "vai de acordo com quem está logado no
 *   momento"): quantas pessoas entraram, com o código, num tablet cuja tela mostra o tipo, no mínimo 1. Quando ninguém
 *   entrou num tablet de nenhum tipo da área (cozinha ou cafeteria), não dá para saber quem está trabalhando nela: vale a
 *   reserva, a capacidade do turno em andamento (se houver ajuste para ele) ou a do tipo.
 * - Tempo de cada produto: o medido pelo lado seguro (9 de cada 10 vezes) no mesmo dia da semana e
 *   turno; senão o medido geral; senão o do cadastro. O worker mede (Iniciar até Pronto) e grava.
 * - Quem está à frente: o que já está Em preparo (ocupa a cozinha) e o que chegou antes; pedido com
 *   prioridade (tela Geral) passa à frente dos sem prioridade.
 * - O prometido no envio fica gravado (`rodada_estimativa`); se a previsão piorar além do limite, o
 *   atendente é avisado com a nova; fila longa avisa o gerente; em "tudo junto", área pronta há muito
 *   tempo esperando a outra avisa o atendente.
 * Nada aqui mexe no estoque nem nos tickets (RC-01).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAviso } from "./avisos";
import { ErroDeRegra } from "./erros";
import { atorDaEstacao, exigirEstacao } from "./estacao";
import {
  ATRASADO_CONTA_S,
  CONFIG_PADRAO,
  contaDoPedido,
  esperaDosTipos,
  faixaDoTempo,
  montarEstimativa,
  previstoPara,
  textoDaFaixa,
  type AreaDaEstimativa,
  type CapacidadesPorTurno,
  type ConfigDaEstimativa,
  type Estimativa,
  type FilaAgora,
  type FilaDoTipo,
  type RelatorioDosTempos,
  type TipoNaConta,
  type UnidadeDoPedido,
} from "./estimativa-comum";
export type { CapacidadesPorTurno, FilaAgora, RelatorioDosTempos } from "./estimativa-comum";
import { pode, type Acao } from "./permissoes";
import type { FilaDaTela } from "./producao-comum";
import { lerFilaDaTela } from "./producao-telas";
import { calcularPrecosDosItens, type PrecoCalculado } from "./preco-do-item";
import { JANELA_HORAS } from "./producao-entrega";
import { itensDaUnidade, nomesDasMesas, nomesParaTextoGravado, PRAZO_PADRAO_S, quantasValem, rotuloDoPedido, type LinhaDoItem } from "./producao-telas";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

export * from "./estimativa-comum";

const MAIOR_ID = 2_147_483_647;
/** Janela das medidas de tempo real (8 semanas) e o mínimo de medidas para valerem (hipóteses). */
export const MEDIR_DIAS = 56;
export const MEDIDAS_MINIMAS = 20;
/** Medida fora disso não conta (toque por engano, Pronto esquecido): de 20 s a 3 vezes o cadastro. */
export const MEDIDA_MINIMA_S = 20;
export const MEDIDA_ATE_VEZES = 3;
/** O worker recalcula os tempos medidos no máximo a cada 6 horas. */
export const RECALCULAR_A_CADA_H = 6;
/** O prometido é gravado só logo depois do envio (até 3 minutos): rodada antiga sem prometido fica sem. */
export const PROMETIDO_ATE_S = 180;
/** Piora: no máximo 3 avisos por rodada (item esquecido não vira aviso a cada 5 minutos). */
export const PIORAS_POR_RODADA = 3;
/** Fila longa: no máximo um aviso por área a cada 30 minutos. */
export const FILA_ALERTA_A_CADA_MIN = 30;

async function exigirUma(db: Banco, ator: Ator | null, acoes: Acao[], alvo: { tipo: string; id?: number }): Promise<Ator & { unidadeId: number }> {
  const acao = acoes.find((a) => pode(ator?.cargoAtivo, a)) ?? acoes[0]!;
  const quem = await exigir(db, ator, acao, alvo);
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

// ---------------------------------------------------------------- leitura do cenário

/**
 * Os tipos (todos: item de tipo desativado ainda na fila conta) com a capacidade de agora (decisão 0065): por quem entrou
 * nos tablets que mostram o tipo, no mínimo 1, ou, sem ninguém nos tablets da área, a reserva (a do turno em andamento ou a
 * do tipo). Quem conta e como a tela do tablet liga a pessoa ao tipo: a função capacidade_por_quem_entrou (migração 0082).
 * Uma consulta só: a entrada ou a saída de alguém ao mesmo tempo conta inteira ou não conta (nunca em dois tablets).
 */
export async function tiposComCapacidade(db: Banco, unidadeId: number): Promise<TipoNaConta[]> {
  return (await capacidadeDeAgora(db, unidadeId)).tipos;
}

/**
 * A capacidade de agora de cada tipo e quantas pessoas estão em cada área ("Agora: 2 na cozinha"), da MESMA leitura da
 * função capacidade_por_quem_entrou: a tela nunca mostra um número de pessoas de um instante e a capacidade de outro.
 */
async function capacidadeDeAgora(db: Banco, unidadeId: number): Promise<{ tipos: TipoNaConta[]; areas: CapacidadesPorTurno["agora"] }> {
  // Quem entrou vem da função estreita capacidade_por_quem_entrou (migração 0082): a loja online, com o papel restrito,
  // faz a mesma previsão sem ler as presenças da equipe (só números voltam). Lida uma vez (a CTE usada duas vezes é
  // calculada uma vez só).
  const r = await sql<{
    id: number;
    nome: string;
    area: AreaDaEstimativa;
    capacidade: number;
    ativo: boolean;
    reserva: number;
    pessoas: number;
    por_quem_entrou: boolean;
    pessoas_na_area: number;
  }>`
    WITH contagem AS MATERIALIZED (SELECT * FROM capacidade_por_quem_entrou(${unidadeId})),
      por_tipo AS (SELECT tipo_id, pessoas FROM contagem WHERE tipo_id IS NOT NULL),
      areas AS (SELECT area, pessoas FROM contagem WHERE tipo_id IS NULL)
    SELECT tp.id, tp.nome, tp.area, tp.ativo,
      coalesce(c.capacidade, tp.capacidade)::int AS reserva,
      coalesce(pt.pessoas, 0) AS pessoas,
      (a.area IS NOT NULL) AS por_quem_entrou,
      coalesce(a.pessoas, 0) AS pessoas_na_area,
      (CASE WHEN a.area IS NULL THEN coalesce(c.capacidade, tp.capacidade) ELSE greatest(1, coalesce(pt.pessoas, 0)) END)::int AS capacidade
    FROM tipo_producao tp
    LEFT JOIN LATERAL (
      SELECT x.capacidade FROM tipo_producao_capacidade_turno x
      WHERE x.tipo_producao_id = tp.id AND x.turno_id = (SELECT turno_id FROM turno_em(${unidadeId}, now()))
      ORDER BY x.id DESC LIMIT 1) c ON true
    LEFT JOIN por_tipo pt ON pt.tipo_id = tp.id
    LEFT JOIN areas a ON a.area = tp.area
    ORDER BY tp.ordem, tp.nome, tp.id`.execute(db);
  const tipos: TipoNaConta[] = r.rows.map((x) => ({
    id: x.id,
    nome: x.nome,
    area: x.area,
    capacidade: x.capacidade,
    ativo: x.ativo,
    fonte: x.por_quem_entrou ? "quem_entrou" : "reserva",
    pessoas: x.pessoas,
    reserva: x.reserva,
  }));
  // A função só conta gente ligada a algum tipo: área sem nenhum tipo cadastrado tem 0 pessoas também lá.
  const areas = (["cozinha", "cafeteria"] as const).map((area) => {
    const n = r.rows.find((x) => x.area === area)?.pessoas_na_area ?? 0;
    return { area, pessoas: n, fonte: n > 0 ? ("quem_entrou" as const) : ("reserva" as const) };
  });
  return { tipos, areas };
}

export async function configDaEstimativa(db: Banco, unidadeId: number): Promise<ConfigDaEstimativa> {
  const r = await sql<{ elevador_s: number; embalagem_s: number; piora_s: number; fila_alerta_s: number; area_atraso_s: number }>`
    SELECT elevador_s, embalagem_s, piora_s, fila_alerta_s, area_atraso_s FROM estimativa_config WHERE unidade_id = ${unidadeId} ORDER BY id DESC LIMIT 1`.execute(db);
  const c = r.rows[0];
  return c ? { elevadorS: c.elevador_s, embalagemS: c.embalagem_s, pioraS: c.piora_s, filaAlertaS: c.fila_alerta_s, areaAtrasoS: c.area_atraso_s } : { ...CONFIG_PADRAO };
}

/** Tempo de cada produto pelo lado seguro: medido no dia e turno, medido geral ou o do cadastro. */
export async function temposSeguros(db: Banco, unidadeId: number, produtoIds: number[]): Promise<Map<number, { segundos: number; fonte: "turno" | "geral" | "cadastro" }>> {
  const ids = [...new Set(produtoIds)];
  if (!ids.length) return new Map();
  const r = await sql<{ id: number; cadastro: number | null; do_turno: number | null; geral: number | null }>`
    WITH agora AS (
      SELECT (SELECT turno_id FROM turno_em(u.id, now())) AS turno_id, extract(dow FROM now() AT TIME ZONE u.fuso_horario)::int AS dia
      FROM unidade u WHERE u.id = ${unidadeId})
    SELECT p.id, p.tempo_preparo_min * 60 AS cadastro,
      (SELECT m.segundos FROM produto_tempo_medido m WHERE m.unidade_id = ${unidadeId} AND m.produto_id = p.id AND m.dia_semana = a.dia AND m.turno_id = a.turno_id ORDER BY m.id DESC LIMIT 1) AS do_turno,
      (SELECT m.segundos FROM produto_tempo_medido m WHERE m.unidade_id = ${unidadeId} AND m.produto_id = p.id AND m.dia_semana IS NULL AND m.turno_id IS NULL ORDER BY m.id DESC LIMIT 1) AS geral
    FROM produto p LEFT JOIN agora a ON true WHERE p.id = ANY(${ids}::int[])`.execute(db);
  const m = new Map<number, { segundos: number; fonte: "turno" | "geral" | "cadastro" }>();
  for (const x of r.rows)
    m.set(x.id, x.do_turno !== null ? { segundos: x.do_turno, fonte: "turno" } : x.geral !== null ? { segundos: x.geral, fonte: "geral" } : { segundos: x.cadastro ?? PRAZO_PADRAO_S, fonte: "cadastro" });
  return m;
}

/** Um item da fila que ainda falta fazer, com quanto falta por unidade. */
type ItemAtivo = {
  ticketId: number;
  rodadaId: number;
  pedidoId: number;
  tipoId: number;
  area: AreaDaEstimativa;
  situacao: "novo" | "fila" | "preparo";
  unidades: number;
  faltaS: number;
  /** Ordem na fila: prioridade primeiro (pela hora em que foi ligada), depois a chegada do ticket. */
  chave: [number, number, number];
};

export type Cenario = {
  agora: Date;
  unidadeId: number;
  tipos: TipoNaConta[];
  config: ConfigDaEstimativa;
  ativos: ItemAtivo[];
  /** Todas as linhas (também as prontas): para saber as áreas de cada rodada. */
  linhas: LinhaDoItem[];
};

function chaveDoTicket(l: Pick<LinhaDoItem, "prioridade_em" | "criado_em" | "ticket_id">): [number, number, number] {
  return l.prioridade_em ? [0, l.prioridade_em.getTime(), l.ticket_id] : [1, l.criado_em.getTime(), l.ticket_id];
}
const antes = (a: [number, number, number], b: [number, number, number]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** Lê a fila inteira da unidade uma vez (serve várias rodadas). */
export async function lerCenario(db: Banco, unidadeId: number): Promise<Cenario> {
  const agora = (await sql<{ agora: Date }>`SELECT now() AS agora`.execute(db)).rows[0]!.agora;
  const [tipos, config, linhas] = await Promise.all([tiposComCapacidade(db, unidadeId), configDaEstimativa(db, unidadeId), itensDaUnidade(db, unidadeId, { semTextos: true })]);
  return { agora, unidadeId, tipos, config, ativos: await itensAtivos(db, unidadeId, linhas, agora), linhas };
}

/** Das linhas já lidas, os itens que ainda faltam fazer e quanto falta em cada um. */
async function itensAtivos(db: Banco, unidadeId: number, linhas: LinhaDoItem[], agora: Date): Promise<ItemAtivo[]> {
  const pendentes = linhas.filter((l) => (l.situacao === null || l.situacao === "fila" || l.situacao === "preparo") && quantasValem(l) > 0);
  const tempos = await temposSeguros(
    db,
    unidadeId,
    pendentes.map((l) => l.produto_id),
  );
  return pendentes.map((l) => {
    const situacao = (l.situacao ?? "novo") as ItemAtivo["situacao"];
    let faltaS: number;
    if (situacao === "preparo") {
      // O que falta: o tempo seguro (medido, se houver; senão o prazo do relógio da tela) menos o que já passou.
      const total = tempos.get(l.produto_id)?.fonte === "cadastro" ? (l.prazo_s ?? PRAZO_PADRAO_S) : (tempos.get(l.produto_id)?.segundos ?? l.prazo_s ?? PRAZO_PADRAO_S);
      const resta = Math.round(total - (agora.getTime() - (l.situacao_em ?? agora).getTime()) / 1000);
      faltaS = resta > 0 ? resta : ATRASADO_CONTA_S;
    } else faltaS = tempos.get(l.produto_id)?.segundos ?? l.tempo_s ?? PRAZO_PADRAO_S;
    return {
      ticketId: l.ticket_id,
      rodadaId: l.rodada_id,
      pedidoId: l.pedido_id,
      tipoId: l.tipo_producao_id,
      area: l.area,
      situacao,
      unidades: quantasValem(l),
      faltaS,
      chave: chaveDoTicket(l),
    };
  });
}

/** O que cada tipo tem à frente de um ticket com `chave` (sem `chave`: tudo, como um pedido novo). */
function filasAFrente(c: Pick<Cenario, "ativos">, deFora: (i: ItemAtivo) => boolean, chavePorTipo: Map<number, [number, number, number]> | null): { filas: FilaDoTipo[]; pedidos: Set<number> } {
  const porTipo = new Map<number, { trabalhoS: number; pedidos: Set<number> }>();
  const todos = new Set<number>();
  for (const i of c.ativos) {
    if (!deFora(i)) continue;
    const minha = chavePorTipo?.get(i.tipoId);
    if (chavePorTipo && !minha) continue; // tipo em que eu não tenho nada
    const aFrente = i.situacao === "preparo" || !minha || antes(i.chave, minha) < 0;
    if (!aFrente) continue;
    const f = porTipo.get(i.tipoId) ?? { trabalhoS: 0, pedidos: new Set<number>() };
    f.trabalhoS += i.unidades * i.faltaS;
    f.pedidos.add(i.pedidoId);
    todos.add(i.pedidoId);
    porTipo.set(i.tipoId, f);
  }
  return { filas: [...porTipo].map(([tipoId, f]) => ({ tipoId, trabalhoS: f.trabalhoS, pedidos: f.pedidos.size })), pedidos: todos };
}

/** Estimativa de uma rodada já enviada, com o cenário lido. Nulo: a rodada não passa pela produção. */
export function estimarRodadaNoCenario(c: Cenario, rodadaId: number, retirada: boolean): Estimativa | null {
  const daRodada = c.linhas.filter((l) => l.rodada_id === rodadaId && quantasValem(l) > 0);
  if (!daRodada.length) return null;
  const minhas = c.ativos.filter((i) => i.rodadaId === rodadaId);
  const pedidoId = daRodada[0]!.pedido_id;
  const chaves = new Map<number, [number, number, number]>();
  for (const i of minhas) chaves.set(i.tipoId, i.chave);
  const { filas, pedidos } = filasAFrente(c, (i) => i.rodadaId !== rodadaId, chaves);
  pedidos.delete(pedidoId);
  const proprios: UnidadeDoPedido[] = minhas.flatMap((i) => Array.from({ length: i.unidades }, () => ({ tipoId: i.tipoId, segundos: i.faltaS })));
  const conta = contaDoPedido(c.tipos, filas, proprios, c.config, retirada);
  const areas = [...new Set(daRodada.map((l) => l.area))];
  const prontas = areas.filter((a) => !minhas.some((i) => i.area === a));
  return montarEstimativa(c.agora, conta, pedidos.size, prontas);
}

/** Estimativa de um pedido novo (ou da rodada ainda aberta) com estas unidades: atrás de tudo o que já está na fila. */
export function preverNoCenario(c: Cenario, proprios: UnidadeDoPedido[], retirada: boolean): Estimativa {
  const tiposMeus = new Set(proprios.map((u) => u.tipoId));
  const { filas, pedidos } = filasAFrente(c, (i) => tiposMeus.has(i.tipoId), null);
  return montarEstimativa(c.agora, contaDoPedido(c.tipos, filas, proprios, c.config, retirada), pedidos.size);
}

/** A fila de agora, por tipo e por área (o atendente informa o cliente antes de lançar; o gerente vê o gargalo). */
export function filaNoCenario(c: Pick<Cenario, "agora" | "tipos" | "ativos">): FilaAgora {
  const { filas } = filasAFrente(c, () => true, null);
  // Os tipos ativos, e o desativado que ainda tem item na fila.
  const tipos = esperaDosTipos(c.tipos, filas).filter((t) => t.pedidos > 0 || c.tipos.find((x) => x.id === t.tipoId)?.ativo !== false);
  const areas = (["cozinha", "cafeteria"] as const).map((area) => {
    const daArea = tipos.filter((t) => t.area === area);
    const esperaS = daArea.length ? Math.max(...daArea.map((t) => t.esperaS)) : 0;
    return { area, esperaS, texto: esperaS < 60 ? "sem fila" : `${Math.ceil(esperaS / 60)} min de fila` };
  });
  return { agora: c.agora.toISOString(), areas, tipos };
}


/** O preço já calculado de cada item da rodada aberta (o erro, no item recusado), pelo id do item. */
type PrecosProntos = ReadonlyMap<number, PrecoCalculado | ErroDeRegra>;

/**
 * As unidades da rodada aberta do pedido (o combo, cada parte no seu tipo). `precos`: os que quem chama já calculou (a
 * comanda); o item que não estiver ali é calculado aqui.
 */
async function unidadesDaRodadaAberta(db: Banco, pedidoId: number, canal: "loja" | "delivery", unidadeId: number, precos: PrecosProntos = new Map()): Promise<UnidadeDoPedido[]> {
  const itens = (
    await sql<{ id: number; produto_id: number; quantidade: number; escolha: Record<string, unknown>; cancelados: number }>`
      SELECT i.id, i.produto_id, i.quantidade, i.escolha,
        coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0)::int AS cancelados
      FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
      WHERE r.pedido_id = ${pedidoId} AND r.estado <> 'enviada' AND i.removido_em IS NULL ORDER BY i.id`.execute(db)
  ).rows;
  const faltam = itens.filter((i) => !precos.has(i.id));
  const calculados = await calcularPrecosDosItens(db, canal, faltam.map((i) => ({ produtoId: i.produto_id, escolha: i.escolha })));
  const todos = new Map([...precos, ...faltam.map((i, k) => [i.id, calculados[k]!] as const)]);
  const partes: { produtoId: number; quantidade: number }[] = [];
  for (const i of itens) {
    const q = i.quantidade - i.cancelados;
    const preco = todos.get(i.id)!;
    // Item que não dá para enviar agora (fora de venda, escolha que mudou): não entra na previsão.
    if (q <= 0 || preco instanceof ErroDeRegra) continue;
    if (preco.combo.length) for (const c of preco.combo) partes.push({ produtoId: c.produtoId, quantidade: q });
    else partes.push({ produtoId: i.produto_id, quantidade: q });
  }
  return unidadesDasPartes(db, unidadeId, partes);
}

/**
 * As unidades de trabalho de uma lista de produtos (já com as partes do combo abertas): cada unidade no tipo de
 * produção do produto, com o tempo seguro. Produto sem tipo não passa pela produção (bebida da geladeira). Usada pela
 * rodada aberta e pela loja online (E26), que estima o carrinho antes de existir pedido.
 */
export async function unidadesDasPartes(db: Banco, unidadeId: number, partes: { produtoId: number; quantidade: number }[]): Promise<UnidadeDoPedido[]> {
  if (!partes.length) return [];
  const tipos = new Map(
    (await sql<{ id: number; tipo: number | null }>`SELECT id, tipo_producao_id AS tipo FROM produto WHERE id = ANY(${partes.map((p) => p.produtoId)}::int[])`.execute(db)).rows.map((x) => [x.id, x.tipo]),
  );
  const tempos = await temposSeguros(db, unidadeId, partes.map((p) => p.produtoId));
  return partes.flatMap((p) => {
    const tipoId = tipos.get(p.produtoId);
    if (!tipoId) return []; // não passa pela produção (bebida da geladeira)
    const s = tempos.get(p.produtoId)?.segundos ?? PRAZO_PADRAO_S;
    return Array.from({ length: p.quantidade }, () => ({ tipoId, segundos: s }));
  });
}

// ---------------------------------------------------------------- para o atendente, a gestão e o cliente

export type EstimativasDoPedido = {
  /** Uma por rodada enviada que passa pela produção (a chave é o id da rodada). */
  rodadas: Record<number, Estimativa>;
  /** Se enviar agora a rodada aberta (nulo: nada nela passa pela produção). */
  seEnviarAgora: Estimativa | null;
  /** O prometido no envio de cada rodada e a última previsão avisada. */
  prometido: Record<number, { previstoPara: string; texto: string; ultimaAvisada: string | null; prontaEm: string }>;
  /** Piora a partir da qual a tela mostra "a previsão mudou" (a mesma do aviso). */
  pioraS: number;
};

/** As estimativas de um pedido. Sem conferir permissão: quem chama já conferiu (comanda, página da mesa). */
export async function estimativasDoPedido(db: Banco, unidadeId: number, pedidoId: number, opcoes: { semAberta?: boolean; precos?: PrecosProntos } = {}): Promise<EstimativasDoPedido> {
  const p = (await sql<{ tipo: string; canal: "loja" | "delivery" }>`SELECT tipo, canal FROM pedido WHERE id = ${pedidoId} AND unidade_id = ${unidadeId}`.execute(db)).rows[0];
  if (!p) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  const c = await lerCenario(db, unidadeId);
  const retirada = p.tipo === "retirada";
  const rodadas: Record<number, Estimativa> = {};
  for (const id of [...new Set(c.linhas.filter((l) => l.pedido_id === pedidoId).map((l) => l.rodada_id))]) {
    const e = estimarRodadaNoCenario(c, id, retirada);
    if (e) rodadas[id] = e;
  }
  // A página da mesa não mostra o "se enviar agora": não calcula.
  const unidades = opcoes.semAberta ? [] : await unidadesDaRodadaAberta(db, pedidoId, p.canal, unidadeId, opcoes.precos);
  const seEnviarAgora = unidades.length ? preverNoCenario(c, unidades, retirada) : null;
  return { rodadas, seEnviarAgora, prometido: await prometidosDoPedido(db, pedidoId), pioraS: c.config.pioraS };
}

/** O prometido no envio de cada rodada do pedido e a última previsão avisada (a comanda, a mesa e o link do pedido online). */
export async function prometidosDoPedido(db: Banco, pedidoId: number): Promise<EstimativasDoPedido["prometido"]> {
  const prometido: EstimativasDoPedido["prometido"] = {};
  const r = await sql<{ rodada_id: number; previsto_para: Date; faixa_de: number; faixa_ate: number; ultima: Date | null; pronta_em: Date }>`
    SELECT e.rodada_id, e.previsto_para, e.faixa_de, e.faixa_ate, e.em + make_interval(secs => e.pronto_s) AS pronta_em,
      (SELECT x.previsto_para FROM rodada_estimativa x WHERE x.rodada_id = e.rodada_id AND x.motivo = 'piora' ORDER BY x.id DESC LIMIT 1) AS ultima
    FROM rodada_estimativa e JOIN pedido_rodada ro ON ro.id = e.rodada_id
    WHERE ro.pedido_id = ${pedidoId} AND e.motivo = 'envio'`.execute(db);
  for (const x of r.rows)
    prometido[x.rodada_id] = { previstoPara: x.previsto_para.toISOString(), texto: textoDaFaixa({ de: x.faixa_de, ate: x.faixa_ate }), ultimaAvisada: x.ultima?.toISOString() ?? null, prontaEm: x.pronta_em.toISOString() };
  return prometido;
}

const esquemaDoPedido = z.object({ pedidoId: z.number({ error: "Pedido inválido." }).int().positive().max(MAIOR_ID) }).strict();

/** Para o atendente (e quem vê os pedidos): a previsão de cada rodada e a de enviar agora. */
export async function verEstimativaDoPedido(db: Banco, ator: Ator | null, dados: unknown): Promise<EstimativasDoPedido> {
  const quem = await exigirUma(db, ator, ["pedidos.lancar", "pedidos.ver_todos"], { tipo: "pedido" });
  const d = validar(esquemaDoPedido, dados);
  const p = (await sql<{ unidade_id: number; fechado: boolean }>`
    SELECT unidade_id, EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id) AS fechado FROM pedido p WHERE p.id = ${d.pedidoId}`.execute(db)).rows[0];
  // Outra unidade, ou fechado para quem só lança: igual a "não existe" (como a comanda).
  if (!p || p.unidade_id !== quem.unidadeId || (p.fechado && !pode(quem.cargoAtivo, "pedidos.ver_todos"))) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  return estimativasDoPedido(db, quem.unidadeId, d.pedidoId);
}

/** A fila de agora (atendente antes de lançar; supervisor e gerente veem o gargalo). */
export async function verFilaAgora(db: Banco, ator: Ator | null): Promise<FilaAgora> {
  const quem = await exigirUma(db, ator, ["pedidos.lancar", "producao.ver", "pedidos.ver_todos"], { tipo: "producao" });
  return filaNoCenario(await lerCenario(db, quem.unidadeId));
}

/**
 * O que o tablet mostra e, na tela Geral (e na Tudo), o gargalo à vista: a fila de cada tipo da cozinha (sem nomes de
 * pessoas). A fila é lida uma vez só, com uma conferência do aparelho. A Geral lê só a cozinha e a Tudo, a unidade inteira;
 * o gargalo é o mesmo nas duas, porque a fila de um tipo depende só dos itens dele e o gargalo só tem tipos da cozinha.
 */
export async function filaDaTelaComGargalo(db: Banco, token: string | null | undefined): Promise<FilaDaTela> {
  const { fila, unidadeId, agora, linhas } = await lerFilaDaTela(db, token);
  if (fila.tela !== "geral" && fila.tela !== "tudo") return fila;
  const [tipos, ativos] = await Promise.all([tiposComCapacidade(db, unidadeId), itensAtivos(db, unidadeId, linhas, agora)]);
  const gargalo = filaNoCenario({ agora, tipos, ativos })
    .tipos.filter((t) => t.area === "cozinha")
    .map(({ tipoId, nome, esperaS, pedidos, capacidade }) => ({ tipoId, nome, esperaS, pedidos, capacidade }));
  return { ...fila, gargalo };
}

// ---------------------------------------------------------------- prioridade (tela Geral)

const esquemaDaPrioridade = z
  .object({ pedidoId: z.number({ error: "Pedido inválido." }).int().positive().max(MAIOR_ID), ligada: z.boolean({ error: "Diga se liga ou tira a prioridade." }) })
  .strict();

/**
 * Liga ou tira a prioridade do pedido (ex.: mesa que já reclamou), na tela Geral da cozinha (ou "Tudo"),
 * por quem está ativo no tablet. Fica registrado com autor. Repetir não grava de novo.
 */
export async function marcarPrioridade(db: Banco, token: string | null | undefined, dados: unknown, ctx: { ip?: string | null } = {}): Promise<{ pedidoId: number; ligada: boolean }> {
  const d = validar(esquemaDaPrioridade, dados);
  const e = await exigirEstacao(db, token);
  const ator = await atorDaEstacao(db, token, { ip: ctx.ip ?? null });
  if (!ator) throw new ErroDeRegra("nao_autenticado", "Ninguém ativo nesta tela. Toque na sua foto e digite seu código.");
  const quem = await exigir(db, ator, "producao.operar", { tipo: "estacao", id: e.id });
  const tela = (await sql<{ tela: string }>`SELECT tela FROM estacao_tela WHERE estacao_id = ${e.id} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]?.tela ?? "tudo";
  if (tela !== "geral" && tela !== "tudo") throw new ErroDeRegra("conflito", "A prioridade é dada na tela Geral da cozinha.");
  return db.transaction().execute(async (trx) => {
    const p = (
      await sql<{ id: number; fechado: boolean; na_producao: boolean }>`
        SELECT p.id, EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id) AS fechado,
          EXISTS (SELECT 1 FROM producao_ticket t JOIN pedido_rodada ro ON ro.id = t.rodada_id
                  WHERE ro.pedido_id = p.id AND t.criado_em > now() - make_interval(hours => ${JANELA_HORAS})) AS na_producao
        FROM pedido p WHERE p.id = ${d.pedidoId} AND p.unidade_id = ${e.unidade_id} FOR UPDATE`.execute(trx)
    ).rows[0];
    if (!p || p.fechado || !p.na_producao) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado na produção.");
    const atual = (await sql<{ ligada: boolean }>`SELECT ligada FROM pedido_prioridade WHERE pedido_id = ${p.id} ORDER BY id DESC LIMIT 1`.execute(trx)).rows[0]?.ligada ?? false;
    if (atual === d.ligada) return { pedidoId: p.id, ligada: atual };
    await sql`INSERT INTO pedido_prioridade (pedido_id, ligada, por, estacao_id) VALUES (${p.id}, ${d.ligada}, ${quem.usuarioId}, ${e.id})`.execute(trx);
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "producao.operar", resultado: "permitido", alvoTipo: "pedido", alvoId: p.id, detalhes: { operacao: "prioridade", ligada: d.ligada, estacaoId: e.id }, ip: quem.ip });
    return { pedidoId: p.id, ligada: d.ligada };
  });
}

// ---------------------------------------------------------------- capacidade por turno e ajustes


export async function verCapacidadesPorTurno(db: Banco, ator: Ator | null): Promise<CapacidadesPorTurno> {
  const quem = await exigir(db, ator, "cadastros.ver", { tipo: "tipo_producao" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const turnos = (
    await sql<{ id: number; nome: string; inicio: string; fim: string }>`
      SELECT id, nome, to_char(inicio, 'HH24:MI') AS inicio, CASE WHEN fim = '24:00' THEN '24:00' ELSE to_char(fim, 'HH24:MI') END AS fim
      FROM turno WHERE unidade_id = ${quem.unidadeId} ORDER BY inicio`.execute(db)
  ).rows;
  const agora = (await sql<{ turno_id: number | null }>`SELECT (SELECT turno_id FROM turno_em(${quem.unidadeId}, now())) AS turno_id`.execute(db)).rows[0]!.turno_id;
  const tipos = (await sql<{ id: number; nome: string; area: AreaDaEstimativa; capacidade: number; ativo: boolean }>`SELECT id, nome, area, capacidade, ativo FROM tipo_producao ORDER BY ativo DESC, ordem, nome, id`.execute(db)).rows;
  const ajustes = (
    await sql<{ tipo_producao_id: number; turno_id: number; capacidade: number | null }>`
      SELECT DISTINCT ON (x.tipo_producao_id, x.turno_id) x.tipo_producao_id, x.turno_id, x.capacidade
      FROM tipo_producao_capacidade_turno x JOIN turno t ON t.id = x.turno_id
      WHERE t.unidade_id = ${quem.unidadeId} ORDER BY x.tipo_producao_id, x.turno_id, x.id DESC`.execute(db)
  ).rows;
  // A capacidade de agora (decisão 0065): por quem entrou nos tablets ou, sem ninguém na área, a reserva.
  // Uma leitura só: as pessoas por área e a capacidade de cada tipo saem do mesmo instante.
  const { tipos: deAgora, areas: porArea } = await capacidadeDeAgora(db, quem.unidadeId);
  return {
    turnos,
    turnoAgora: agora,
    agora: porArea,
    tipos: tipos.map((t) => {
      const x = deAgora.find((d) => d.id === t.id);
      return {
        ...t,
        porTurno: Object.fromEntries(ajustes.filter((a) => a.tipo_producao_id === t.id && a.capacidade !== null).map((a) => [a.turno_id, a.capacidade!])),
        agora: { capacidade: x?.capacidade ?? t.capacidade, fonte: x?.fonte ?? "reserva", pessoas: x?.pessoas ?? 0 },
      };
    }),
  };
}

const esquemaDaCapacidade = z
  .object({
    tipoId: z.number({ error: "Tipo inválido." }).int().positive().max(MAIOR_ID),
    turnoId: z.number({ error: "Turno inválido." }).int().positive().max(MAIOR_ID),
    capacidade: z
      .number({ error: "Capacidade: um número inteiro." })
      .int("Capacidade: um número inteiro.")
      .min(1, "Capacidade de pelo menos 1 item ao mesmo tempo.")
      .max(50, "Capacidade de até 50 itens ao mesmo tempo.")
      .nullable(),
  })
  .strict();

/** Quantos itens o tipo faz ao mesmo tempo naquele turno (nulo: volta a valer a do tipo). Registrado. */
export async function definirCapacidadeDoTurno(db: Banco, ator: Ator | null, dados: unknown): Promise<{ tipoId: number; turnoId: number; capacidade: number | null }> {
  const quem = await exigir(db, ator, "cadastros.gerenciar", { tipo: "tipo_producao" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const d = validar(esquemaDaCapacidade, dados);
  return db.transaction().execute(async (trx) => {
    const t = (await sql<{ id: number }>`SELECT id FROM tipo_producao WHERE id = ${d.tipoId} FOR NO KEY UPDATE`.execute(trx)).rows[0];
    if (!t) throw new ErroDeRegra("nao_encontrado", "Tipo de produção não encontrado.");
    const turno = (await sql<{ id: number }>`SELECT id FROM turno WHERE id = ${d.turnoId} AND unidade_id = ${quem.unidadeId}`.execute(trx)).rows[0];
    if (!turno) throw new ErroDeRegra("nao_encontrado", "Turno não encontrado.");
    const antes = (await sql<{ capacidade: number | null }>`SELECT capacidade FROM tipo_producao_capacidade_turno WHERE tipo_producao_id = ${d.tipoId} AND turno_id = ${d.turnoId} ORDER BY id DESC LIMIT 1`.execute(trx)).rows[0];
    const valia = antes?.capacidade ?? null;
    if (valia === d.capacidade) return d;
    await sql`INSERT INTO tipo_producao_capacidade_turno (tipo_producao_id, turno_id, capacidade, por) VALUES (${d.tipoId}, ${d.turnoId}, ${d.capacidade}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "cadastros.gerenciar", resultado: "permitido", alvoTipo: "tipo_producao", alvoId: d.tipoId, detalhes: { operacao: "capacidade_turno", turnoId: d.turnoId, antes: valia, depois: d.capacidade }, ip: quem.ip });
    return d;
  });
}

export async function verConfigDaEstimativa(db: Banco, ator: Ator | null): Promise<ConfigDaEstimativa> {
  const quem = await exigir(db, ator, "cadastros.ver", { tipo: "estimativa" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return configDaEstimativa(db, quem.unidadeId);
}

const minutos = (rotulo: string, min: number, max: number) =>
  z
    .number({ error: `${rotulo}: um número de minutos.` })
    .int(`${rotulo}: minutos inteiros.`)
    .min(min, `${rotulo}: de ${min} a ${max} minutos.`)
    .max(max, `${rotulo}: de ${min} a ${max} minutos.`);
const esquemaDaConfig = z
  .object({
    elevadorMin: minutos("Conferência e elevador", 0, 60),
    embalagemMin: minutos("Embalagem", 0, 60),
    pioraMin: minutos("Avisar quando a previsão piorar", 1, 120),
    filaAlertaMin: minutos("Avisar o gerente com fila de", 5, 240),
    areaAtrasoMin: minutos("Tudo junto: avisar quando uma parte esperar", 1, 60),
  })
  .strict();

/** Os ajustes da estimativa da unidade (em minutos na tela; gravados em segundos). Registrado. */
export async function salvarConfigDaEstimativa(db: Banco, ator: Ator | null, dados: unknown): Promise<ConfigDaEstimativa> {
  const quem = await exigir(db, ator, "cadastros.gerenciar", { tipo: "estimativa" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const d = validar(esquemaDaConfig, dados);
  const nova: ConfigDaEstimativa = { elevadorS: d.elevadorMin * 60, embalagemS: d.embalagemMin * 60, pioraS: d.pioraMin * 60, filaAlertaS: d.filaAlertaMin * 60, areaAtrasoS: d.areaAtrasoMin * 60 };
  return db.transaction().execute(async (trx) => {
    await sql`SELECT id FROM unidade WHERE id = ${quem.unidadeId} FOR NO KEY UPDATE`.execute(trx);
    const antes = await configDaEstimativa(trx, quem.unidadeId!);
    if (JSON.stringify(antes) === JSON.stringify(nova)) return antes;
    await sql`
      INSERT INTO estimativa_config (unidade_id, elevador_s, embalagem_s, piora_s, fila_alerta_s, area_atraso_s, por)
      VALUES (${quem.unidadeId}, ${nova.elevadorS}, ${nova.embalagemS}, ${nova.pioraS}, ${nova.filaAlertaS}, ${nova.areaAtrasoS}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "cadastros.gerenciar", resultado: "permitido", alvoTipo: "estimativa", alvoId: quem.unidadeId!, detalhes: { operacao: "ajustes", antes, depois: nova }, ip: quem.ip });
    return nova;
  });
}

// ---------------------------------------------------------------- worker: tempos medidos

/**
 * Mede o tempo real de cada produto (do Iniciar ao primeiro Pronto, sem os desfeitos) nas últimas 8
 * semanas e grava, pelo lado seguro (9 de cada 10 vezes), o geral e o de cada dia da semana e turno.
 * Precisa de 20 medidas; com menos, vale o cadastro. Só grava o que mudou. No máximo a cada 6 horas
 * (`forcar` ignora isso; os testes usam).
 */
export async function calcularTemposMedidos(db: Banco, opcoes: { forcar?: boolean } = {}): Promise<{ calculou: boolean; gravados: number }> {
  return db.transaction().execute(async (trx) => {
    // Outro worker já calculando: este não espera (não trava a volta dele).
    const livre = (await sql<{ ok: boolean }>`SELECT pg_try_advisory_xact_lock(hashtext('produto_tempo_medido')) AS ok`.execute(trx)).rows[0]!.ok;
    if (!livre) return { calculou: false, gravados: 0 };
    if (!opcoes.forcar) {
      const recente = await sql`SELECT 1 FROM produto_tempo_calculo WHERE em > now() - make_interval(hours => ${RECALCULAR_A_CADA_H}) LIMIT 1`.execute(trx);
      if (recente.rows.length) return { calculou: false, gravados: 0 };
    }
    const r = await sql<{ n: number }>`
      WITH inicio AS (
        -- O último Iniciar que vale de cada item (um desfeito não conta).
        SELECT DISTINCT ON (e.ticket_item_id) e.ticket_item_id, e.id, e.em, i.produto_id, p.unidade_id, pr.tempo_preparo_min
        FROM producao_item_evento e
        JOIN producao_ticket_item i ON i.id = e.ticket_item_id
        JOIN producao_ticket t ON t.id = i.ticket_id JOIN pedido_rodada ro ON ro.id = t.rodada_id JOIN pedido p ON p.id = ro.pedido_id
        JOIN produto pr ON pr.id = i.produto_id
        -- Só itens de 1 unidade: um lote de 3 tocado de uma vez não é o tempo de um.
        WHERE e.situacao = 'preparo' AND e.em > now() - make_interval(days => ${MEDIR_DIAS}) AND pr.tempo_preparo_min IS NOT NULL AND i.quantidade = 1
          AND NOT EXISTS (SELECT 1 FROM producao_item_evento d WHERE d.desfaz = e.id)
        ORDER BY e.ticket_item_id, e.id DESC
      ), medida AS (
        SELECT x.produto_id, x.unidade_id, x.em,
          extract(epoch FROM (
            SELECT min(f.em) FROM producao_item_evento f WHERE f.ticket_item_id = x.ticket_item_id AND f.situacao = 'pronto' AND f.id > x.id
              AND NOT EXISTS (SELECT 1 FROM producao_item_evento d WHERE d.desfaz = f.id)) - x.em) AS s,
          x.tempo_preparo_min
        FROM inicio x
      ), amostra AS (
        SELECT m.unidade_id, m.produto_id, m.s,
          extract(dow FROM m.em AT TIME ZONE u.fuso_horario)::smallint AS dia,
          (SELECT tu.turno_id FROM turno_em(m.unidade_id, m.em) tu) AS turno_id
        FROM medida m JOIN unidade u ON u.id = m.unidade_id
        WHERE m.s IS NOT NULL AND m.s >= ${MEDIDA_MINIMA_S} AND m.s <= least(10800, m.tempo_preparo_min * 60 * ${MEDIDA_ATE_VEZES})
      ), grupos AS (
        SELECT unidade_id, produto_id, NULL::smallint AS dia, NULL::int AS turno_id, count(*)::int AS amostras, ceil(percentile_cont(0.9) WITHIN GROUP (ORDER BY s))::int AS seg
        FROM amostra GROUP BY unidade_id, produto_id
        UNION ALL
        SELECT unidade_id, produto_id, dia, turno_id, count(*)::int, ceil(percentile_cont(0.9) WITHIN GROUP (ORDER BY s))::int
        FROM amostra WHERE turno_id IS NOT NULL GROUP BY unidade_id, produto_id, dia, turno_id
      ), novos AS (
        SELECT unidade_id, produto_id, dia, turno_id, amostras, CASE WHEN amostras >= ${MEDIDAS_MINIMAS} THEN greatest(20, least(10800, seg)) END AS segundos FROM grupos
      ), ultimos AS (
        SELECT DISTINCT ON (unidade_id, produto_id, dia_semana, turno_id) unidade_id, produto_id, dia_semana AS dia, turno_id, segundos
        FROM produto_tempo_medido ORDER BY unidade_id, produto_id, dia_semana, turno_id, id DESC
      ), mudou AS (
        SELECT coalesce(n.unidade_id, u.unidade_id) AS unidade_id, coalesce(n.produto_id, u.produto_id) AS produto_id, coalesce(n.dia, u.dia) AS dia, coalesce(n.turno_id, u.turno_id) AS turno_id,
          n.segundos, coalesce(n.amostras, 0) AS amostras
        FROM novos n
        FULL JOIN ultimos u ON u.unidade_id = n.unidade_id AND u.produto_id = n.produto_id AND coalesce(u.dia, -1) = coalesce(n.dia, -1) AND coalesce(u.turno_id, -1) = coalesce(n.turno_id, -1)
        WHERE n.segundos IS DISTINCT FROM u.segundos AND NOT (u.produto_id IS NULL AND n.segundos IS NULL)
      ), gravou AS (
        INSERT INTO produto_tempo_medido (unidade_id, produto_id, dia_semana, turno_id, segundos, amostras)
        SELECT unidade_id, produto_id, dia, turno_id, segundos, amostras FROM mudou ORDER BY unidade_id, produto_id, dia NULLS FIRST, turno_id NULLS FIRST
        RETURNING 1
      )
      SELECT count(*)::int AS n FROM gravou`.execute(trx);
    const gravados = r.rows[0]!.n;
    await sql`INSERT INTO produto_tempo_calculo (gravados) VALUES (${gravados})`.execute(trx);
    return { calculou: true, gravados };
  });
}

// ---------------------------------------------------------------- worker: prometido, piora e alertas

type RodadaAcompanhada = { rodada_id: number; pedido_id: number; unidade_id: number; tipo: string; mesa: string | null; nome: string | null; enviada_por: number; recente: boolean; modo: "junto" | "partes" };

/**
 * A cada volta do worker (e logo depois do envio, para o prometido sair na hora):
 * 1. grava o prometido das rodadas enviadas que ainda não têm (uma vez por rodada);
 * 2. previsão pior que a última avisada (ou a prometida) além do limite: grava e avisa quem enviou;
 * 3. "tudo junto" com uma área pronta há mais que o limite e a outra não: avisa quem enviou (uma vez);
 * 4. fila da cozinha ou da cafeteria passou do limite: avisa o gerente e o supervisor (no máximo um a
 *    cada 30 minutos por área).
 * `rodadaIds`: só estas rodadas, sem o passo 4; `soPrometido`: só o passo 1 (logo depois do envio).
 */
export async function acompanharEstimativas(
  db: Banco,
  filtro: { rodadaIds?: number[]; soPrometido?: boolean; /** Só para testes: a janela do prometido. */ prometidoAteS?: number } = {},
): Promise<{ prometidas: number; pioras: number; areasAtrasadas: number; filasLongas: number }> {
  const r = { prometidas: 0, pioras: 0, areasAtrasadas: 0, filasLongas: 0 };
  const so = filtro.rodadaIds ?? null;
  const rodadas = (
    await sql<RodadaAcompanhada>`
      SELECT DISTINCT ro.id AS rodada_id, p.id AS pedido_id, p.unidade_id, p.tipo, p.mesa, p.nome, ro.enviada_por,
        ro.enviada_em > now() - make_interval(secs => ${filtro.prometidoAteS ?? PROMETIDO_ATE_S}) AS recente,
        coalesce((SELECT x.modo FROM pedido_rodada_receber x WHERE x.rodada_id = ro.id ORDER BY x.id DESC LIMIT 1), 'junto') AS modo
      FROM producao_ticket t JOIN pedido_rodada ro ON ro.id = t.rodada_id JOIN pedido p ON p.id = ro.pedido_id
      WHERE t.criado_em > now() - make_interval(hours => ${JANELA_HORAS})
        AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)
        ${so ? sql`AND ro.id = ANY(${so}::int[])` : sql``}
      ORDER BY ro.id`.execute(db)
  ).rows;
  const porUnidade = new Map<number, RodadaAcompanhada[]>();
  for (const x of rodadas) porUnidade.set(x.unidade_id, [...(porUnidade.get(x.unidade_id) ?? []), x]);
  if (!so) for (const u of (await sql<{ id: number }>`SELECT id FROM unidade ORDER BY id`.execute(db)).rows) if (!porUnidade.has(u.id)) porUnidade.set(u.id, []);

  // O último gravado de cada rodada (o prometido ou a última piora): quando ficaria pronta.
  const ids = rodadas.map((x) => x.rodada_id);
  const gravadas = new Map(
    (
      await sql<{ rodada_id: number; pronta_em: Date }>`
        SELECT DISTINCT ON (rodada_id) rodada_id, em + make_interval(secs => pronto_s) AS pronta_em
        FROM rodada_estimativa WHERE rodada_id = ANY(${ids}::int[]) ORDER BY rodada_id, id DESC`.execute(db)
    ).rows.map((x) => [x.rodada_id, x.pronta_em]),
  );

  for (const [unidadeId, lista] of porUnidade) {
    const c = await lerCenario(db, unidadeId);
    const mesas = await nomesDasMesas(db, unidadeId);
    // O rótulo vai para os avisos (gravados): sem o nome de quem pediu online (LGPD; revisão do PR 493, M1).
    const nomeNoTexto = await nomesParaTextoGravado(db, lista);
    for (const ro of lista) {
      const e = estimarRodadaNoCenario(c, ro.rodada_id, ro.tipo === "retirada");
      if (!e) continue;
      const rotulo = rotuloDoPedido({ tipo_pedido: ro.tipo as LinhaDoItem["tipo_pedido"], mesa: ro.mesa, nome: nomeNoTexto.get(ro.pedido_id) ?? null, pedido_id: ro.pedido_id }, mesas);
      const gravada = gravadas.get(ro.rodada_id);
      if (!gravada && ro.recente && !e.pronta) {
        // 1. Prometido no envio (o índice único garante um só, mesmo com dois workers). Só logo depois do
        // envio e se ainda não ficou pronta: rodada antiga sem prometido (worker parado) fica sem.
        const ins = await sql`
          INSERT INTO rodada_estimativa (rodada_id, motivo, pronto_s, previsto_para, faixa_de, faixa_ate)
          VALUES (${ro.rodada_id}, 'envio', ${e.prontoS}, ${e.previstoPara}::timestamptz, ${e.faixa.de}, ${e.faixa.ate})
          ON CONFLICT DO NOTHING`.execute(db);
        if (Number(ins.numAffectedRows ?? 0) > 0) r.prometidas++;
      }
      if (filtro.soPrometido || e.pronta) continue;
      // 2. Piora além do limite (pelo momento em que ficaria pronta, sem o arredondamento da faixa). Sem
      // prometido não há com o que comparar.
      if (gravada && c.agora.getTime() + e.prontoS * 1000 - gravada.getTime() >= c.config.pioraS * 1000) r.pioras += await avisarPiora(db, ro, e, rotulo, c);
      // 3. Tudo junto: uma área pronta há tempo esperando a outra.
      if (ro.modo === "junto") r.areasAtrasadas += await avisarAreaAtrasada(db, ro, e, rotulo, c);
    }
    // 4. Fila longa (só na volta completa do worker).
    if (!so) r.filasLongas += await avisarFilaLonga(db, unidadeId, c);
  }
  return r;
}

const horaNoFuso = (d: Date, fuso: string) => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: fuso });

async function avisarPiora(db: Banco, ro: RodadaAcompanhada, e: Estimativa, rotulo: string, c: Cenario): Promise<number> {
  return db.transaction().execute(async (trx) => {
    // Trava a rodada e confere de novo (dois workers não avisam duas vezes).
    await sql`SELECT id FROM pedido_rodada WHERE id = ${ro.rodada_id} FOR UPDATE`.execute(trx);
    const ultima = (
      await sql<{ previsto_para: Date; pronta_em: Date }>`
        SELECT previsto_para, em + make_interval(secs => pronto_s) AS pronta_em FROM rodada_estimativa WHERE rodada_id = ${ro.rodada_id} ORDER BY id DESC LIMIT 1`.execute(trx)
    ).rows[0];
    if (!ultima || c.agora.getTime() + e.prontoS * 1000 - ultima.pronta_em.getTime() < c.config.pioraS * 1000) return 0;
    const pioras = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM rodada_estimativa WHERE rodada_id = ${ro.rodada_id} AND motivo = 'piora'`.execute(trx)).rows[0]!.n;
    if (pioras >= PIORAS_POR_RODADA) return 0;
    const fuso = (await sql<{ fuso: string }>`SELECT fuso_horario AS fuso FROM unidade WHERE id = ${ro.unidade_id}`.execute(trx)).rows[0]?.fuso ?? "America/Sao_Paulo";
    const avisoId = await criarAviso(trx, {
      unidadeId: ro.unidade_id,
      paraCargos: ["atendente", "supervisor"],
      paraUsuarioId: ro.enviada_por,
      tipo: "estimativa.piorou",
      prioridade: "urgente",
      texto: `${rotulo}: a previsão mudou para ${horaNoFuso(new Date(e.previstoPara), fuso)} (antes ${horaNoFuso(ultima.previsto_para, fuso)}), ${e.texto}. Avise o cliente.`,
      dados: { pedidoId: ro.pedido_id, rodadaId: ro.rodada_id },
    });
    await sql`
      INSERT INTO rodada_estimativa (rodada_id, motivo, pronto_s, previsto_para, faixa_de, faixa_ate, aviso_id)
      VALUES (${ro.rodada_id}, 'piora', ${e.prontoS}, ${e.previstoPara}::timestamptz, ${e.faixa.de}, ${e.faixa.ate}, ${avisoId}::bigint)`.execute(trx);
    return 1;
  });
}

async function avisarAreaAtrasada(db: Banco, ro: RodadaAcompanhada, e: Estimativa, rotulo: string, c: Cenario): Promise<number> {
  const prontas = e.areas.filter((a) => a.pronta).map((a) => a.area);
  const faltam = e.areas.filter((a) => !a.pronta);
  if (!prontas.length || !faltam.length) return 0;
  // Desde quando a área pronta está pronta: o último Pronto dela nesta rodada.
  const desde = (
    await sql<{ em: Date | null }>`
      SELECT max(v.em) AS em FROM producao_ticket t JOIN tipo_producao tp ON tp.id = t.tipo_producao_id
      JOIN producao_ticket_item i ON i.ticket_id = t.id
      JOIN LATERAL (SELECT x.em FROM producao_item_evento x WHERE x.ticket_item_id = i.id AND x.situacao = 'pronto'
                    AND NOT EXISTS (SELECT 1 FROM producao_item_evento d WHERE d.desfaz = x.id) ORDER BY x.id DESC LIMIT 1) v ON true
      WHERE t.rodada_id = ${ro.rodada_id} AND tp.area = ANY(${prontas}::text[])`.execute(db)
  ).rows[0]?.em;
  if (!desde || c.agora.getTime() - desde.getTime() < c.config.areaAtrasoS * 1000) return 0;
  return db.transaction().execute(async (trx) => {
    await sql`SELECT id FROM pedido_rodada WHERE id = ${ro.rodada_id} FOR UPDATE`.execute(trx);
    if ((await sql`SELECT 1 FROM estimativa_alerta WHERE rodada_id = ${ro.rodada_id} AND tipo = 'area_atrasada'`.execute(trx)).rows.length) return 0;
    const nome = (a: AreaDaEstimativa) => (a === "cozinha" ? "cozinha" : "cafeteria");
    const espera = Math.floor((c.agora.getTime() - desde.getTime()) / 60_000);
    const avisoId = await criarAviso(trx, {
      unidadeId: ro.unidade_id,
      paraCargos: ["atendente", "supervisor"],
      paraUsuarioId: ro.enviada_por,
      tipo: "estimativa.parte_esperando",
      prioridade: "urgente",
      texto: `${rotulo}: a ${prontas.map(nome).join(" e ")} está pronta há ${espera} min; a ${faltam.map((a) => `${nome(a.area)} ainda leva ${a.texto}`).join(" e ")}. Pergunte ao cliente se quer a parte pronta agora.`,
      dados: { pedidoId: ro.pedido_id, rodadaId: ro.rodada_id },
    });
    await sql`INSERT INTO estimativa_alerta (unidade_id, tipo, rodada_id, segundos, aviso_id) VALUES (${ro.unidade_id}, 'area_atrasada', ${ro.rodada_id}, ${espera * 60}, ${avisoId}::bigint)`.execute(trx);
    return 1;
  });
}

/** Só o passo 4 numa unidade (o worker faz junto com os outros). */
export async function avisarFilasLongas(db: Banco, unidadeId: number): Promise<number> {
  return avisarFilaLonga(db, unidadeId, await lerCenario(db, unidadeId));
}

async function avisarFilaLonga(db: Banco, unidadeId: number, c: Cenario): Promise<number> {
  const fila = filaNoCenario(c);
  let n = 0;
  for (const a of fila.areas) {
    if (a.esperaS < c.config.filaAlertaS) continue;
    n += await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext('estimativa_fila_longa'), ${unidadeId})`.execute(trx);
      const recente = await sql`
        SELECT 1 FROM estimativa_alerta WHERE unidade_id = ${unidadeId} AND tipo = 'fila_longa' AND area = ${a.area}
          AND em > now() - make_interval(mins => ${FILA_ALERTA_A_CADA_MIN}) LIMIT 1`.execute(trx);
      if (recente.rows.length) return 0;
      const gargalo = fila.tipos.filter((t) => t.area === a.area).sort((x, y) => y.esperaS - x.esperaS)[0];
      const avisoId = await criarAviso(trx, {
        unidadeId,
        paraCargos: ["gerente_geral", "gerente", "supervisor"],
        tipo: "estimativa.fila_longa",
        prioridade: "urgente",
        texto: `Fila da ${a.area === "cozinha" ? "cozinha" : "cafeteria"} em ${Math.ceil(a.esperaS / 60)} min${gargalo ? ` (mais demorado: ${gargalo.nome}, ${gargalo.capacidade} ao mesmo tempo)` : ""}. Veja se dá para pôr mais gente ou avisar os clientes.`,
        dados: { area: a.area, esperaS: a.esperaS },
      });
      await sql`INSERT INTO estimativa_alerta (unidade_id, tipo, area, segundos, aviso_id) VALUES (${unidadeId}, 'fila_longa', ${a.area}, ${a.esperaS}, ${avisoId}::bigint)`.execute(trx);
      return 1;
    });
  }
  return n;
}

/** Faixa e horário de um tempo qualquer (para telas que só têm os segundos). */
export function faixaEHorario(agora: Date, segundos: number) {
  const f = faixaDoTempo(segundos);
  return { faixa: f, texto: textoDaFaixa(f), previstoPara: previstoPara(agora, f).toISOString() };
}

// ---------------------------------------------------------------- relatório: prometido x realizado


const esquemaDoRelatorio = z.object({ dias: z.number({ error: "Período inválido." }).int().min(1, "Período de 1 a 90 dias.").max(90, "Período de 1 a 90 dias.") }).strict();

/** Prometido x realizado (RC-10 §7 e §11 item 5): para calibrar capacidades e tempos. */
export async function relatorioDosTempos(db: Banco, ator: Ator | null, dados: unknown): Promise<RelatorioDosTempos> {
  const quem = await exigir(db, ator, "producao.ver", { tipo: "producao" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const d = validar(esquemaDoRelatorio, dados);
  const linhas = (
    await sql<{ rodada_id: number; pedido_id: number; tipo: string; mesa: string | null; nome: string | null; enviada_em: Date; previsto_para: Date; pronta_em: Date | null; faltam: number }>`
      WITH r AS (
        SELECT e.rodada_id, e.previsto_para, ro.enviada_em, p.id AS pedido_id, p.tipo, p.mesa, p.nome
        FROM rodada_estimativa e JOIN pedido_rodada ro ON ro.id = e.rodada_id JOIN pedido p ON p.id = ro.pedido_id
        WHERE e.motivo = 'envio' AND p.unidade_id = ${quem.unidadeId} AND e.em > now() - make_interval(days => ${d.dias})
      ), itens AS (
        -- Cada item que ainda vale (não tirado por inteiro): quando ficou pronto pela primeira vez (sem desfeito).
        SELECT t.rodada_id,
          (SELECT min(x.em) FROM producao_item_evento x WHERE x.ticket_item_id = i.id AND x.situacao = 'pronto'
             AND NOT EXISTS (SELECT 1 FROM producao_item_evento y WHERE y.desfaz = x.id)) AS pronto_em
        FROM producao_ticket t JOIN producao_ticket_item i ON i.ticket_id = t.id JOIN pedido_item pi ON pi.id = i.pedido_item_id
        WHERE t.rodada_id IN (SELECT rodada_id FROM r)
          AND coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = pi.id), 0) < pi.quantidade
      )
      SELECT r.rodada_id, r.pedido_id, r.tipo, r.mesa, r.nome, r.enviada_em, r.previsto_para,
        max(i.pronto_em) AS pronta_em, count(*) FILTER (WHERE i.pronto_em IS NULL)::int AS faltam
      FROM r JOIN itens i ON i.rodada_id = r.rodada_id
      GROUP BY r.rodada_id, r.pedido_id, r.tipo, r.mesa, r.nome, r.enviada_em, r.previsto_para`.execute(db)
  ).rows;
  const mesas = await nomesDasMesas(db, quem.unidadeId);
  const prontas = linhas.filter((l) => l.faltam === 0 && l.pronta_em);
  const atraso = (l: (typeof linhas)[number]) => Math.max(0, Math.ceil((l.pronta_em!.getTime() - l.previsto_para.getTime()) / 60_000));
  const atrasadas = prontas.filter((l) => l.pronta_em!.getTime() > l.previsto_para.getTime());
  const sugestoes = (
    await sql<{ produto_id: number; produto: string; cadastro_min: number; medido_s: number; amostras: number }>`
      SELECT p.id AS produto_id, p.nome AS produto, p.tempo_preparo_min AS cadastro_min, m.segundos AS medido_s, m.amostras
      FROM produto p
      JOIN LATERAL (SELECT x.segundos, x.amostras FROM produto_tempo_medido x WHERE x.unidade_id = ${quem.unidadeId} AND x.produto_id = p.id AND x.dia_semana IS NULL AND x.turno_id IS NULL ORDER BY x.id DESC LIMIT 1) m ON true
      WHERE p.ativo AND p.tempo_preparo_min IS NOT NULL AND m.segundos IS NOT NULL
        AND abs(m.segundos - p.tempo_preparo_min * 60) >= p.tempo_preparo_min * 60 * 0.2
      ORDER BY abs(m.segundos - p.tempo_preparo_min * 60) DESC, p.nome LIMIT 30`.execute(db)
  ).rows;
  return {
    dias: d.dias,
    total: linhas.length,
    noPrazo: prontas.length - atrasadas.length,
    atrasadas: atrasadas.length,
    pendentes: linhas.length - prontas.length,
    atrasoMedioMin: atrasadas.length ? Math.round(atrasadas.reduce((s, l) => s + atraso(l), 0) / atrasadas.length) : 0,
    maiorAtrasoMin: atrasadas.length ? Math.max(...atrasadas.map(atraso)) : 0,
    piores: atrasadas
      .sort((a, b) => atraso(b) - atraso(a) || b.enviada_em.getTime() - a.enviada_em.getTime())
      .slice(0, 20)
      .map((l) => ({
        pedidoId: l.pedido_id,
        rotulo: rotuloDoPedido({ tipo_pedido: l.tipo as LinhaDoItem["tipo_pedido"], mesa: l.mesa, nome: l.nome, pedido_id: l.pedido_id }, mesas),
        enviadaEm: l.enviada_em.toISOString(),
        prometidoPara: l.previsto_para.toISOString(),
        prontaEm: l.pronta_em!.toISOString(),
        atrasoMin: atraso(l),
      })),
    sugestoes: sugestoes.map((x) => ({ produtoId: x.produto_id, produto: x.produto, cadastroMin: x.cadastro_min, medidoS: x.medido_s, amostras: x.amostras })),
  };
}
