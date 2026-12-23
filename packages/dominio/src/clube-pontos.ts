/**
 * Pontos do Clube E-MOTION (S12, RC-21; parte 3 da decisão 0072; migração 0094). Pontos são dinheiro: o extrato é só de
 * inserção e quem grava cada movimento é o BANCO (gatilhos e funções conferidas), na mesma transação do que os causa:
 *   - no "Pagar", o pedido online grava quantos pontos vai dar e a versão das regras (`pontosDoClubeNoPedido`, aqui; o
 *     gatilho confere a conta);
 *   - o ganho entra uma vez, quando a cobrança online passa a "pago" (o aviso do provedor, a consulta do worker ou a
 *     confirmação do cartão; aviso repetido não grava de novo);
 *   - o cancelamento (ou a devolução) do pedido pago tira o que ele deu e ainda não venceu, mesmo que já usado (o saldo
 *     pode ficar negativo, H17 "A");
 *   - o vencimento por lote: o worker, de hora em hora, e a conta da pessoa ao abrir;
 *   - apagar a conta zera o saldo.
 * Desligados até um sócio definir (H13 a H15): só com o Clube ligado, pontos por real acima de 0 e a validade escolhida.
 */
import { sql, type Banco } from "@erp/banco";
import { pontosDoPagamento } from "./clube-comum";
import { MOVIMENTOS_NO_EXTRATO, regrasDosPontos, type MovimentoDePontos, type PontosDaConta, type TipoDeMovimentoDePontos } from "./clube-pontos-comum";

export * from "./clube-pontos-comum";

type RegrasDosPontos = { versaoId: number; pontosPorReal: number; validadeMeses: number };

/** As regras dos pontos que valem agora, ou nulo com os pontos desligados (Clube desligado, 0 por real ou sem validade). */
export async function regrasDosPontosAgora(db: Banco): Promise<RegrasDosPontos | null> {
  const v = (
    await sql<{ id: number; ligado: boolean; pontos_por_real: number; pontos_validade_meses: number | null }>`
      SELECT v.id, v.ligado, v.pontos_por_real, v.pontos_validade_meses FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()`.execute(db)
  ).rows[0];
  if (!v || !v.ligado || v.pontos_por_real <= 0 || v.pontos_validade_meses === null) return null;
  return { versaoId: v.id, pontosPorReal: v.pontos_por_real, validadeMeses: v.pontos_validade_meses };
}

/**
 * Os pontos que este pedido online vai dar à conta (membro ativo), pela versão que vale agora: os reais inteiros do que a
 * pessoa paga online em produtos (o que paga, menos a taxa de entrega; a parte da empresa do convênio nunca conta) vezes os
 * pontos por real. Nulo: a conta não é membro ou os pontos estão desligados. O "Pagar" chama dentro da transação, sob a
 * trava das regras; o banco confere o mesmo número no pedido.
 */
export async function pontosDoClubeNoPedido(
  db: Banco,
  contaId: number,
  valores: { aPagarCentavos: number; taxaEntregaCentavos: number },
): Promise<{ pontos: number; versaoId: number } | null> {
  const membro = (await sql<{ id: number | null }>`SELECT clube_membro_ativo(${contaId}) AS id`.execute(db)).rows[0]?.id ?? null;
  if (membro === null) return null;
  const r = await regrasDosPontosAgora(db);
  if (!r) return null;
  const base = Math.max(0, valores.aPagarCentavos - valores.taxaEntregaCentavos);
  return { pontos: pontosDoPagamento({ ligado: true, pontosPorReal: r.pontosPorReal }, base), versaoId: r.versaoId };
}

/** O saldo de pontos da conta (soma do extrato; pode ser negativo, H17). */
export async function saldoDePontos(db: Banco, contaId: number): Promise<number> {
  return (await sql<{ s: number }>`SELECT coalesce(sum(pontos), 0)::int AS s FROM clube_ponto_movimento WHERE conta_id = ${contaId}`.execute(db)).rows[0]!.s;
}

/**
 * A MESMA checagem da função do banco `clube_pontos_algum_vencido` (migração 0095, item 5b): algum lote (ganho ou presente)
 * da conta, não estornado, já venceu? Copiada aqui porque a loja (papel `erp_loja`) não tem EXECUTE nessa função e chama
 * `saldoParaTrocar`. Mudou uma, mude a outra: o teste "a cópia da checagem de lote vencido" (clube-pontos-vencido.teste.ts)
 * compara as duas em vários cenários.
 */
export function algumLoteVencido(contaId: number) {
  return sql<boolean>`EXISTS (SELECT 1 FROM clube_ponto_movimento x
    WHERE x.conta_id = ${contaId} AND x.tipo IN ('ganho', 'presente') AND x.expira_em <= clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento e WHERE e.lote_id = x.id AND e.tipo = 'estorno'))`;
}

/**
 * O saldo que dá para trocar AGORA (parte 4): o do extrato menos o que já venceu e o banco ainda não gravou (a troca grava
 * o vencimento devido antes de tirar os pontos). Só lê: a revisão do carrinho não grava nada.
 */
export async function saldoParaTrocar(db: Banco, contaId: number): Promise<number> {
  // Sem lote vencido (o caso da conta nova), nem refaz os lotes (revisão 2 do PR 385, item B): a mesma conta rápida do banco.
  const vencido = (
    await sql<{ v: number }>`SELECT CASE WHEN ${algumLoteVencido(contaId)}
                              THEN (SELECT coalesce(sum(l.restante), 0)::int FROM clube_pontos_lotes(${contaId}) l
                                    WHERE l.expira_em <= clock_timestamp() AND l.restante > 0)
                              ELSE 0 END AS v`.execute(db)
  ).rows[0]!.v;
  return (await saldoDePontos(db, contaId)) - vencido;
}

/**
 * Os pontos da conta como a própria pessoa vê: antes, o vencimento devido da conta (o banco grava só o que já venceu, e
 * nada se a conta foi apagada). Nulo: a conta nunca teve pontos e não é membro (nada a mostrar).
 */
export async function pontosDaConta(db: Banco, contaId: number, membro: boolean): Promise<PontosDaConta | null> {
  await sql`SELECT clube_pontos_vencer(${contaId})`.execute(db);
  const fuso = (await sql<{ f: string }>`SELECT fuso_horario AS f FROM site_unidade`.execute(db)).rows[0]?.f ?? "America/Sao_Paulo";
  const movimentos = (
    await sql<{ tipo: TipoDeMovimentoDePontos; pontos: number; em: string; pedido_id: number | null; vence_em: string | null; presente: MovimentoDePontos["presente"] }>`
      SELECT m.tipo, m.pontos, to_char(m.em AT TIME ZONE ${fuso}, 'DD/MM/YYYY') AS em, o.pedido_id,
        CASE WHEN m.tipo IN ('ganho', 'presente') THEN to_char(m.expira_em AT TIME ZONE ${fuso}, 'DD/MM/YYYY') END AS vence_em, m.presente
      FROM clube_ponto_movimento m LEFT JOIN loja_pedido o ON o.id = m.loja_pedido_id
      WHERE m.conta_id = ${contaId} ORDER BY m.id DESC LIMIT ${MOVIMENTOS_NO_EXTRATO + 1}`.execute(db)
  ).rows;
  if (!membro && movimentos.length === 0) return null;
  const regras = await regrasDosPontosAgora(db);
  const proximo = (
    await sql<{ restante: number; em: string }>`
      SELECT l.restante, to_char(l.expira_em AT TIME ZONE ${fuso}, 'DD/MM/YYYY') AS em
      FROM clube_pontos_lotes(${contaId}) l WHERE l.restante > 0 ORDER BY l.expira_em, l.lote_id LIMIT 1`.execute(db)
  ).rows[0];
  const extrato: MovimentoDePontos[] = movimentos.slice(0, MOVIMENTOS_NO_EXTRATO).map((m) => ({
    tipo: m.tipo,
    pontos: m.pontos,
    em: m.em,
    pedidoId: m.pedido_id,
    venceEm: m.vence_em,
    presente: m.presente ?? null,
  }));
  return {
    ligados: regras !== null,
    regras: regrasDosPontos(regras),
    saldo: await saldoDePontos(db, contaId),
    proximoVencimento: proximo ? { pontos: proximo.restante, em: proximo.em } : null,
    extrato,
    extratoCortado: movimentos.length > MOVIMENTOS_NO_EXTRATO,
  };
}

/** Contas por volta do worker. */
export const CONTAS_POR_VOLTA_DO_VENCIMENTO = 500;

/**
 * O vencimento dos pontos (worker, de hora em hora e ao subir): cada conta com lote vencido que AINDA TEM pontos (o que
 * sobra dele, pelos lotes na ordem de uso) ganha o movimento de vencimento (o banco confere e grava, uma conta por
 * transação). A conta cujo lote vencido já foi todo usado ou estornado não entra (revisão do PR 381, item 1: ela não
 * gravaria nada e voltaria toda hora, e com `limite` delas as outras contas nunca chegariam a vencer). Devolve quantas
 * contas e quantos pontos venceram.
 */
export async function vencerPontosDoClube(db: Banco, limite = CONTAS_POR_VOLTA_DO_VENCIMENTO): Promise<{ contas: number; pontos: number }> {
  const contas = (
    await sql<{ conta_id: number }>`
      SELECT c.conta_id FROM (
        SELECT DISTINCT g.conta_id FROM clube_ponto_movimento g
        WHERE g.tipo IN ('ganho', 'presente') AND g.expira_em <= clock_timestamp()
          AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento x WHERE x.lote_id = g.id AND x.tipo = 'estorno')
          -- Já vencido: só volta se uma troca desfeita depois do último vencimento devolveu pontos à conta (parte 4).
          AND (NOT EXISTS (SELECT 1 FROM clube_ponto_movimento x WHERE x.lote_id = g.id AND x.tipo = 'vencimento')
               OR EXISTS (SELECT 1 FROM clube_ponto_movimento d WHERE d.conta_id = g.conta_id AND d.tipo = 'resgate_desfeito'
                          AND d.id > (SELECT max(x.id) FROM clube_ponto_movimento x WHERE x.lote_id = g.id AND x.tipo = 'vencimento')))
          AND NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = g.conta_id)
      ) c
      WHERE EXISTS (SELECT 1 FROM clube_pontos_lotes(c.conta_id) l WHERE l.expira_em <= clock_timestamp() AND l.restante > 0)
      ORDER BY c.conta_id LIMIT ${limite}`.execute(db)
  ).rows;
  let pontos = 0;
  let n = 0;
  for (const c of contas) {
    const v = (await sql<{ v: number }>`SELECT clube_pontos_vencer(${c.conta_id}) AS v`.execute(db)).rows[0]!.v;
    if (v > 0) n++;
    pontos += v;
  }
  return { contas: n, pontos };
}
