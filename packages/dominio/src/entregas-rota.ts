/**
 * Tempo de rota grátis (E29 parte 4, decisão 0073; ideia nº 23): as leituras do banco para a conta de
 * `entregas-rota-comum.ts`. Só leitura, pela hora do servidor (`entrega_evento.em`, a hora em que o toque chegou), nunca
 * pela hora do aparelho (`tocado_em`, 0073 §2b item 9).
 *
 * Roda na gestão (caixa e motoboy) e na loja (a página do pedido, papel `erp_loja`): só usa o que a loja também lê (a
 * entrega com a saída e a ordem, os passos com a hora, o bairro do pedido online e o cadastro dos bairros); nunca quem é o
 * motoboy nem quem montou a saída.
 */
import { sql, type Banco } from "@erp/banco";
import { DIAS_DO_HISTORICO, MINUTOS_MAXIMOS, preverParadas, tempoQueVale, type ParadaParaAConta, type TempoDoBairro } from "./entregas-rota-comum";

export * from "./entregas-rota-comum";

/**
 * O tempo real (a mediana do histórico) muda devagar e a consulta lê o histórico da unidade inteira: fica guardado por unidade
 * neste processo por `CACHE_DOS_TEMPOS_MS` (a página do cliente pergunta a cada 20 s e a tela do caixa a cada 5 s; revisão do
 * PR 415, B6). O cadastro não fica guardado (mudou na Loja online, vale na hora). Nos testes o guardado começa desligado (cada
 * teste vê o banco de agora); `guardarTemposDosBairros` liga com outro prazo.
 */
let CACHE_DOS_TEMPOS_MS = process.env.NODE_ENV === "test" ? 0 : 60_000;
const historicoGuardado = new Map<number, { ate: number; porBairro: Map<number, { minutos: number; amostras: number }> }>();
export function guardarTemposDosBairros(ms: number): void {
  CACHE_DOS_TEMPOS_MS = ms;
  historicoGuardado.clear();
}

async function historicoDaUnidade(db: Banco, unidadeId: number): Promise<Map<number, { minutos: number; amostras: number }>> {
  const guardado = historicoGuardado.get(unidadeId);
  if (guardado && guardado.ate > Date.now()) return guardado.porBairro;
  const historico = await sql<{ bairro_id: number; minutos: number; amostras: number }>`
      WITH paradas AS (
        SELECT e.pedido_id, s.em AS saiu, f.em AS fim, f.tipo,
          row_number() OVER (PARTITION BY e.saida_id ORDER BY f.em, e.id) AS n
        FROM entrega e
        JOIN entrega_evento s ON s.entrega_id = e.id AND s.tipo = 'saiu'
        JOIN entrega_evento f ON f.entrega_id = e.id AND f.tipo IN ('entregue', 'nao_entregue')
        WHERE s.em > now() - make_interval(days => ${DIAS_DO_HISTORICO})
      )
      SELECT o.bairro_id,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM x.fim - x.saiu) / 60)::float8 AS minutos,
        count(*)::int AS amostras
      FROM paradas x JOIN loja_pedido o ON o.pedido_id = x.pedido_id JOIN pedido p ON p.id = x.pedido_id
      WHERE x.n = 1 AND x.tipo = 'entregue' AND p.unidade_id = ${unidadeId} AND o.bairro_id IS NOT NULL
        AND x.fim - x.saiu BETWEEN interval '0' AND make_interval(mins => ${MINUTOS_MAXIMOS})
      GROUP BY o.bairro_id`.execute(db);
  const porBairro = new Map(historico.rows.map((h) => [h.bairro_id, { minutos: h.minutos, amostras: h.amostras }]));
  if (CACHE_DOS_TEMPOS_MS > 0) historicoGuardado.set(unidadeId, { ate: Date.now() + CACHE_DOS_TEMPOS_MS, porBairro });
  return porBairro;
}

/**
 * O tempo de cada bairro (H51): o cadastrado (a versão de agora do bairro) e o real pelo histórico da unidade (o do meio do
 * tempo do Saí ao Entregue da PRIMEIRA parada terminada de cada saída, nos últimos `DIAS_DO_HISTORICO` dias, até
 * `MINUTOS_MAXIMOS`).
 */
export async function temposDosBairros(db: Banco, unidadeId: number, bairroIds: readonly (number | null)[]): Promise<Map<number, TempoDoBairro>> {
  const ids = [...new Set(bairroIds.filter((b): b is number => b !== null))];
  const saida = new Map<number, TempoDoBairro>();
  if (!ids.length) return saida;
  const [cadastro, his] = await Promise.all([
    sql<{ bairro_id: number; minutos: number }>`
      SELECT DISTINCT ON (v.bairro_id) v.bairro_id, v.minutos_entrega AS minutos
      FROM loja_online_bairro_versao v WHERE v.bairro_id = ANY(${ids}::int[]) ORDER BY v.bairro_id, v.id DESC`.execute(db),
    historicoDaUnidade(db, unidadeId),
  ]);
  const cad = new Map(cadastro.rows.map((c) => [c.bairro_id, c.minutos]));
  for (const id of ids) saida.set(id, tempoQueVale(cad.get(id) ?? null, his.get(id) ?? null));
  return saida;
}

type LinhaDaParada = {
  entrega_id: number;
  pedido_id: number;
  ordem: number;
  bairro_id: number | null;
  saiu: Date | null;
  cheguei: Date | null;
  fim: Date | null;
  fim_tipo: string | null;
  cancelado: boolean;
};

/** As paradas de uma saída, na ordem, com os passos e o bairro de cada pedido. */
export async function paradasDaSaida(db: Banco, saidaId: number): Promise<LinhaDaParada[]> {
  return (
    await sql<LinhaDaParada>`
      SELECT e.id AS entrega_id, e.pedido_id, e.ordem, o.bairro_id,
        (SELECT x.em FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo = 'saiu') AS saiu,
        (SELECT x.em FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo = 'cheguei') AS cheguei,
        f.em AS fim, f.tipo AS fim_tipo,
        EXISTS (SELECT 1 FROM pedido_fim pf WHERE pf.pedido_id = e.pedido_id AND pf.situacao = 'cancelado') AS cancelado
      FROM entrega e
      JOIN loja_pedido o ON o.pedido_id = e.pedido_id
      LEFT JOIN LATERAL (SELECT x.tipo, x.em FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo IN ('entregue', 'nao_entregue', 'tirada') LIMIT 1) f ON true
      WHERE e.saida_id = ${saidaId}
      ORDER BY e.ordem`.execute(db)
  ).rows;
}

/** As paradas lidas, prontas para a conta (a tirada pelo caixa e o pedido cancelado não têm caminho). */
export function paraAConta(linhas: readonly LinhaDaParada[], tempos: Map<number, TempoDoBairro>): ParadaParaAConta[] {
  return linhas.map((l) => ({
    id: l.entrega_id,
    bairroId: l.bairro_id,
    minutos: l.bairro_id !== null ? (tempos.get(l.bairro_id)?.minutos ?? null) : null,
    terminouEm: l.fim && l.fim_tipo !== "tirada" ? l.fim.getTime() : null,
    chegueiEm: l.cheguei?.getTime() ?? null,
    fora: l.fim_tipo === "tirada" || (l.cancelado && !l.fim),
  }));
}

/** A conta inteira de uma saída: a previsão de cada parada (pela entrega) e a volta. */
export async function preverSaida(db: Banco, unidadeId: number, saidaId: number, agora: Date) {
  const linhas = await paradasDaSaida(db, saidaId);
  const tempos = await temposDosBairros(db, unidadeId, linhas.map((l) => l.bairro_id));
  const saiu = linhas.map((l) => l.saiu?.getTime()).filter((x): x is number => x !== undefined).sort((a, b) => a - b)[0] ?? null;
  return { linhas, saiu, ...preverParadas(paraAConta(linhas, tempos), saiu, agora.getTime()) };
}

/**
 * Para a página do pedido (a loja): a hora prevista da parada deste pedido, com ele na rua (a entrega mais nova saiu e não
 * terminou). Nulo: não está na rua, ou a parada (ou uma antes dela) é de bairro sem tempo.
 */
export async function previsaoDaParadaDoCliente(db: Banco, pedidoId: number, agora: Date): Promise<Date | null> {
  const e = (
    await sql<{ saida_id: number; id: number; unidade_id: number }>`
      SELECT e.saida_id, e.id, p.unidade_id FROM entrega e JOIN pedido p ON p.id = e.pedido_id
      WHERE e.pedido_id = ${pedidoId}
        AND EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo = 'saiu')
        AND NOT EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo IN ('entregue', 'nao_entregue', 'tirada'))
      ORDER BY e.tentativa DESC LIMIT 1`.execute(db)
  ).rows[0];
  if (!e) return null;
  const conta = await preverSaida(db, e.unidade_id, e.saida_id, agora);
  const minha = conta.paradas.find((p) => p.id === e.id);
  return minha?.previstaEm != null ? new Date(minha.previstaEm) : null;
}
