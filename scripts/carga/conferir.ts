/**
 * A CONSISTÊNCIA depois de cada cenário (o que mais importa no Portão 3), conferida no banco de carga:
 * - a conferência de integridade do estoque (`conferirEstoque`) limpa;
 * - a baixa de cada insumo é exatamente a soma das fichas dos itens enviados (uma baixa por rodada, nenhuma baixa órfã);
 * - um ticket por tipo de produção em cada rodada enviada, com os itens certos; a outbox inteira entregue pelo worker;
 * - um Pago por pagamento (caixa e provedor), um "quitada" por pedido, pontos do Clube uma vez por conta;
 * - nada negativo, nenhuma venda sem saldo, nenhum deadlock (40P01) no banco.
 * E as medidas do banco e do worker: conexões por papel, atraso da outbox e do Pix.
 */
import { sql, type Banco } from "../../packages/banco/src/index";
import { conferirEstoque } from "../../packages/dominio/src/estoque";
import type { Estado } from "./preparar";

export type Verificacao = { nome: string; ok: boolean; detalhe: string };

const n = (x: unknown) => Number(x ?? 0);

export async function conferirConsistencia(db: Banco, estado: Estado, desde: Date): Promise<{ verificacoes: Verificacao[]; numeros: Record<string, number> }> {
  const v: Verificacao[] = [];
  const ok = (nome: string, cond: boolean, detalhe: string) => v.push({ nome, ok: cond, detalhe });

  const problemas = await conferirEstoque(db);
  ok("conferirEstoque limpo", problemas.length === 0, problemas.length ? problemas.slice(0, 5).join("; ") : "nenhuma diferença");

  // Baixa por ficha: o que saiu de cada insumo = soma (quantidade enviada x ficha), em todo o banco de carga.
  const fichas = Object.entries(estado.fichas).flatMap(([produtoId, itens]) => itens.map((i) => ({ produtoId: Number(produtoId), ...i })));
  const valores = sql.join(fichas.map((f) => sql`(${f.produtoId}::int, ${f.ingredienteId}::int, ${f.quantidade}::numeric)`));
  const baixa = await sql<{ ingrediente_id: number; esperado: string; baixado: string }>`
    WITH ficha (produto_id, ingrediente_id, q) AS (VALUES ${valores}),
    enviado AS (
      SELECT i.produto_id, sum(i.quantidade) AS q FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
      WHERE r.estado = 'enviada' AND i.removido_em IS NULL GROUP BY 1),
    esperado AS (SELECT f.ingrediente_id, sum(f.q * e.q) AS q FROM ficha f JOIN enviado e ON e.produto_id = f.produto_id GROUP BY 1),
    baixado AS (
      SELECT ei.ingrediente_id, -sum(mi.quantidade) AS q FROM estoque_movimento m JOIN estoque_movimento_item mi ON mi.movimento_id = m.id
      JOIN estoque_item ei ON ei.id = mi.item_id WHERE m.tipo = 'consumo' GROUP BY 1)
    SELECT coalesce(e.ingrediente_id, b.ingrediente_id) AS ingrediente_id, coalesce(e.q, 0)::text AS esperado, coalesce(b.q, 0)::text AS baixado
    FROM esperado e FULL JOIN baixado b ON b.ingrediente_id = e.ingrediente_id`.execute(db);
  const diferentes = baixa.rows.filter((r) => Number(r.esperado) !== Number(r.baixado));
  ok(
    "baixa = soma das fichas dos itens enviados (cada insumo)",
    diferentes.length === 0,
    diferentes.length ? diferentes.map((r) => `insumo ${r.ingrediente_id}: esperado ${r.esperado}, baixado ${r.baixado}`).join("; ") : `${baixa.rows.length} insumos conferidos`,
  );

  // Uma baixa por rodada: cada consumo pertence a uma rodada enviada (nenhuma baixa órfã ou dupla) e toda rodada enviada
  // com item de ficha tem a sua baixa.
  const orfas = await sql<{ n: number }>`
    SELECT count(*)::int AS n FROM estoque_movimento m WHERE m.tipo = 'consumo'
      AND NOT EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.movimento_id = m.id)`.execute(db);
  // Todos os produtos da carga têm ficha: toda rodada enviada com item tem de ter a baixa.
  const semBaixa = await sql<{ n: number }>`
    SELECT count(*)::int AS n FROM pedido_rodada r WHERE r.estado = 'enviada' AND r.movimento_id IS NULL
      AND EXISTS (SELECT 1 FROM pedido_item i WHERE i.rodada_id = r.id AND i.removido_em IS NULL)`.execute(db);
  ok("uma baixa por rodada enviada (nenhuma órfã, nenhuma faltando)", n(orfas.rows[0]?.n) === 0 && n(semBaixa.rows[0]?.n) === 0, `órfãs ${n(orfas.rows[0]?.n)}, rodadas sem baixa ${n(semBaixa.rows[0]?.n)}`);

  const faltou = await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_movimento_item mi JOIN estoque_movimento m ON m.id = mi.movimento_id WHERE m.tipo = 'consumo' AND mi.faltou > 0`.execute(db);
  const negativo = await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_saldo WHERE quantidade < 0 AND local IN ('em_uso', 'guardado')`.execute(db);
  ok("nada negativo, nenhuma venda sem saldo", n(faltou.rows[0]?.n) === 0 && n(negativo.rows[0]?.n) === 0, `consumos com falta ${n(faltou.rows[0]?.n)}, saldos negativos ${n(negativo.rows[0]?.n)}`);

  // Tickets: um por tipo de produção da rodada, cada item enviado no seu ticket uma vez só.
  const tickets = await sql<{ faltando: number; sobrando: number; itens_dif: number }>`
    WITH esperado AS (
      SELECT DISTINCT i.rodada_id, p.tipo_producao_id FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto p ON p.id = i.produto_id
      WHERE r.estado = 'enviada' AND i.removido_em IS NULL AND p.tipo_producao_id IS NOT NULL),
    feito AS (SELECT rodada_id, tipo_producao_id FROM producao_ticket)
    SELECT (SELECT count(*) FROM esperado e WHERE NOT EXISTS (SELECT 1 FROM feito f WHERE f.rodada_id = e.rodada_id AND f.tipo_producao_id = e.tipo_producao_id))::int AS faltando,
           (SELECT count(*) FROM feito f WHERE NOT EXISTS (SELECT 1 FROM esperado e WHERE f.rodada_id = e.rodada_id AND f.tipo_producao_id = e.tipo_producao_id))::int AS sobrando,
           (SELECT count(*) FROM (SELECT ti.pedido_item_id FROM producao_ticket_item ti GROUP BY 1 HAVING count(*) > 1) x)::int AS itens_dif`.execute(db);
  const t = tickets.rows[0]!;
  ok("um ticket por tipo em cada rodada; cada item num ticket só", t.faltando === 0 && t.sobrando === 0 && t.itens_dif === 0, `faltando ${t.faltando}, sobrando ${t.sobrando}, itens em 2 tickets ${t.itens_dif}`);

  // Outbox: todo ticket criado foi entregue às telas pelo worker (nada parado).
  const outbox = await sql<{ pendentes: number; desde: number }>`
    SELECT count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM outbox_tratado t WHERE t.evento_id = e.id))::int AS pendentes,
           count(*) FILTER (WHERE e.criado_em >= ${desde})::int AS desde
    FROM outbox_evento e WHERE e.tipo = 'producao.ticket_criado'`.execute(db);
  ok("outbox: todo ticket entregue pelo worker", n(outbox.rows[0]?.pendentes) === 0, `${n(outbox.rows[0]?.pendentes)} pendentes de ${n(outbox.rows[0]?.desde)} criados no cenário`);

  // Pago: um pagamento do provedor por cobrança paga; um "quitada" por pedido (nenhum estorno no teste).
  const pago = await sql<{ pagos: number; sem_um: number; quitada_dupla: number; caixa_duplo: number }>`
    SELECT (SELECT count(*) FROM loja_pagamento WHERE estado = 'pago')::int AS pagos,
           (SELECT count(*) FROM loja_pagamento lp WHERE lp.estado = 'pago' AND (SELECT count(*) FROM pedido_pagamento p WHERE p.loja_pagamento_id = lp.id) <> 1)::int AS sem_um,
           (SELECT count(*) FROM (SELECT pedido_id FROM pedido_conta_evento WHERE tipo = 'quitada' GROUP BY 1 HAVING count(*) > 1) x)::int AS quitada_dupla,
           (SELECT count(*) FROM (SELECT p.pedido_id FROM pedido_pagamento p GROUP BY 1
               HAVING sum(p.valor_centavos) > (SELECT max(e.total_centavos) FROM pedido_conta_evento e WHERE e.pedido_id = p.pedido_id AND e.tipo = 'quitada')) x)::int AS caixa_duplo`.execute(db);
  const pg = pago.rows[0]!;
  ok("um Pago por pagamento (nada pago duas vezes)", pg.sem_um === 0 && pg.quitada_dupla === 0 && pg.caixa_duplo === 0, `cobranças pagas ${pg.pagos}; sem exatamente 1 pagamento ${pg.sem_um}; pedidos com 2 "quitada" ${pg.quitada_dupla}; pedidos pagos acima do total ${pg.caixa_duplo}`);

  const devolver = await sql<{ motivo: string; n: number }>`SELECT coalesce(motivo, estado) AS motivo, count(*)::int AS n FROM loja_pagamento WHERE estado IN ('estorno_pendente', 'estornado') GROUP BY 1`.execute(db);
  ok(
    "nenhum Pix pago a devolver (pago e não feito)",
    devolver.rows.length === 0,
    devolver.rows.length ? devolver.rows.map((r) => `${r.motivo}: ${r.n}`).join(", ") : "nenhum",
  );

  const pontos = await sql<{ n: number }>`
    SELECT count(*)::int AS n FROM (SELECT conta_id, coalesce(conta_evento_id::text, 'l' || loja_pedido_id) FROM clube_ponto_movimento WHERE tipo = 'ganho' GROUP BY 1, 2 HAVING count(*) > 1) x`.execute(db);
  ok("pontos do Clube: um ganho por conta e por pedido", n(pontos.rows[0]?.n) === 0, `${n(pontos.rows[0]?.n)} repetidos`);

  // Pedido concluído só com Pago e Entregue.
  const fechadoSem = await sql<{ n: number }>`
    SELECT count(*)::int AS n FROM pedido_fim f JOIN pedido p ON p.id = f.pedido_id WHERE f.situacao = 'fechado' AND p.canal = 'loja'
      AND (NOT EXISTS (SELECT 1 FROM pedido_conta_evento e WHERE e.pedido_id = f.pedido_id AND e.tipo = 'quitada')
        OR EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = f.pedido_id AND r.estado = 'enviada' AND NOT EXISTS (SELECT 1 FROM pedido_rodada_entregue x WHERE x.rodada_id = r.id)))`.execute(db);
  ok("pedido fechado só com Pago e Entregue", n(fechadoSem.rows[0]?.n) === 0, `${n(fechadoSem.rows[0]?.n)} fechados sem um dos dois`);

  // A senha do dia (migração 0123): todo pedido pago do totem tem a sua, nenhuma repetida no dia, e o contador do dia bate com
  // as senhas dadas (nenhum número pulado nem dado duas vezes).
  const senha = await sql<{ sem: number; repetidas: number; contador_diferente: number }>`
    SELECT (SELECT count(*) FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
              WHERE o.ponto_de_venda = 'totem' AND lp.estado = 'pago' AND NOT EXISTS (SELECT 1 FROM pedido_senha s WHERE s.pedido_id = o.pedido_id))::int AS sem,
           (SELECT count(*) FROM (SELECT 1 FROM pedido_senha GROUP BY unidade_id, dia, numero HAVING count(*) > 1) x)::int AS repetidas,
           (SELECT count(*) FROM pedido_senha_dia c
              WHERE c.ultima <> (SELECT count(*) FROM pedido_senha s WHERE s.unidade_id = c.unidade_id AND s.dia = c.dia)
                 OR c.ultima <> (SELECT coalesce(max(numero), 0) FROM pedido_senha s WHERE s.unidade_id = c.unidade_id AND s.dia = c.dia))::int AS contador_diferente`.execute(db);
  const sn = senha.rows[0]!;
  ok(
    "senha do dia: uma por pedido pago do totem, nenhuma repetida, contador sem buraco",
    sn.sem === 0 && sn.repetidas === 0 && sn.contador_diferente === 0,
    `pagos do totem sem senha ${sn.sem}; senhas repetidas ${sn.repetidas}; dias com o contador diferente das senhas ${sn.contador_diferente}`,
  );

  const d = await sql<{ deadlocks: string; rollbacks: string; commits: string; temp: string }>`
    SELECT deadlocks::text, xact_rollback::text AS rollbacks, xact_commit::text AS commits, temp_files::text AS temp FROM pg_stat_database WHERE datname = current_database()`.execute(db);
  const numeros: Record<string, number> = {
    deadlocksTotal: n(d.rows[0]?.deadlocks),
    rollbacksTotal: n(d.rows[0]?.rollbacks),
    commitsTotal: n(d.rows[0]?.commits),
    tempFiles: n(d.rows[0]?.temp),
    cobrancasPagas: pg.pagos,
  };
  return { verificacoes: v, numeros };
}

/** Atraso do worker no cenário: da criação do ticket até a entrega às telas (outbox) e do Pix pago ao confirmado. */
export async function medirWorker(db: Banco, desde: Date): Promise<Record<string, number>> {
  const o = await sql<{ n: number; p50: number | null; p95: number | null; max: number | null }>`
    SELECT count(*)::int AS n,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM t.em - e.criado_em) * 1000) AS p50,
      percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM t.em - e.criado_em) * 1000) AS p95,
      max(extract(epoch FROM t.em - e.criado_em) * 1000) AS max
    FROM outbox_evento e JOIN outbox_tratado t ON t.evento_id = e.id
    WHERE e.tipo = 'producao.ticket_criado' AND e.criado_em >= ${desde}`.execute(db);
  // Pix: do pagamento no "banco" (pix_simulador_pagamento.pago_em) até o sistema dar como pago (loja_pagamento.encerrado_em).
  const p = await sql<{ n: number; p50: number | null; p95: number | null; max: number | null; pelo_worker: number }>`
    SELECT count(*)::int AS n,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM lp.encerrado_em - s.pago_em) * 1000) AS p50,
      percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM lp.encerrado_em - s.pago_em) * 1000) AS p95,
      max(extract(epoch FROM lp.encerrado_em - s.pago_em) * 1000) AS max,
      count(*) FILTER (WHERE lp.encerrado_em - s.pago_em > interval '5 seconds')::int AS pelo_worker
    FROM loja_pagamento lp JOIN pix_simulador_pagamento s ON s.txid = lp.txid
    WHERE lp.estado = 'pago' AND lp.criado_em >= ${desde}`.execute(db);
  const r = (x: number | null | undefined) => Math.round(Number(x ?? 0));
  return {
    outboxEntregues: n(o.rows[0]?.n),
    outboxAtrasoP50ms: r(o.rows[0]?.p50),
    outboxAtrasoP95ms: r(o.rows[0]?.p95),
    outboxAtrasoMaxMs: r(o.rows[0]?.max),
    pixConfirmados: n(p.rows[0]?.n),
    pixAtrasoP50ms: r(p.rows[0]?.p50),
    pixAtrasoP95ms: r(p.rows[0]?.p95),
    pixAtrasoMaxMs: r(p.rows[0]?.max),
    pixConfirmadosPeloWorker: n(p.rows[0]?.pelo_worker),
  };
}

export type AmostraDoBanco = { em: number; porPapel: Record<string, { total: number; ativas: number; esperandoTrava: number }> };

/** Amostra as conexões do banco de carga a cada segundo (por papel: erp = gestão + worker; erp_loja; erp_site...). */
export function amostrarConexoes(db: Banco, parar: () => boolean): { amostras: AmostraDoBanco[]; fim: Promise<void> } {
  const amostras: AmostraDoBanco[] = [];
  const fim = (async () => {
    while (!parar()) {
      try {
        const r = await sql<{ papel: string; total: number; ativas: number; travadas: number }>`
          SELECT usename AS papel, count(*)::int AS total, count(*) FILTER (WHERE state = 'active')::int AS ativas,
                 count(*) FILTER (WHERE wait_event_type = 'Lock')::int AS travadas
          FROM pg_stat_activity WHERE datname = current_database() AND usename IS NOT NULL AND pid <> pg_backend_pid() GROUP BY 1`.execute(db);
        amostras.push({ em: Date.now(), porPapel: Object.fromEntries(r.rows.map((x) => [x.papel, { total: x.total, ativas: x.ativas, esperandoTrava: x.travadas }])) });
      } catch {
        /* amostra perdida não para o teste */
      }
      await new Promise((ok) => setTimeout(ok, 1000));
    }
  })();
  return { amostras, fim };
}

/** Resumo das amostras: máximo e média de conexões (e ativas, e esperando trava) por papel. */
export function resumirConexoes(amostras: AmostraDoBanco[]): Record<string, { maxTotal: number; maxAtivas: number; mediaAtivas: number; maxEsperandoTrava: number }> {
  const papeis = new Set(amostras.flatMap((a) => Object.keys(a.porPapel)));
  const r: Record<string, { maxTotal: number; maxAtivas: number; mediaAtivas: number; maxEsperandoTrava: number }> = {};
  for (const p of papeis) {
    const xs = amostras.map((a) => a.porPapel[p] ?? { total: 0, ativas: 0, esperandoTrava: 0 });
    r[p] = {
      maxTotal: Math.max(...xs.map((x) => x.total)),
      maxAtivas: Math.max(...xs.map((x) => x.ativas)),
      mediaAtivas: Math.round((xs.reduce((s, x) => s + x.ativas, 0) / Math.max(1, xs.length)) * 10) / 10,
      maxEsperandoTrava: Math.max(...xs.map((x) => x.esperandoTrava)),
    };
  }
  return r;
}

/** As consultas mais lentas no período (pg_stat_statements, se estiver ligada no servidor; senão, nada). */
export async function consultasLentas(db: Banco): Promise<{ consulta: string; chamadas: number; mediaMs: number; totalMs: number }[]> {
  try {
    const r = await sql<{ query: string; calls: string; mean: number; total: number }>`
      SELECT left(regexp_replace(query, '\\s+', ' ', 'g'), 220) AS query, calls::text, mean_exec_time AS mean, total_exec_time AS total
      FROM pg_stat_statements s JOIN pg_database d ON d.oid = s.dbid WHERE d.datname = current_database()
      ORDER BY total_exec_time DESC LIMIT 12`.execute(db);
    return r.rows.map((x) => ({ consulta: x.query, chamadas: Number(x.calls), mediaMs: Math.round(x.mean * 10) / 10, totalMs: Math.round(x.total) }));
  } catch {
    return [];
  }
}
