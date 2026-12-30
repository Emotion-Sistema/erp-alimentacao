/**
 * Venda perdida (E33 PR 4, decisão 0081 seção 7; H3 do plano): a ronda do worker, de 5 em 5 minutos, grava quando cada
 * produto fica sem venda em cada canal e quando volta. Guarda só o começo e o fim de cada período (não uma linha por ronda).
 *
 * - "Sem venda" é o que a disponibilidade (RC-09, `calcularDisponibilidade`) diz agora, no horário de venda: esgotado pelo
 *   estoque ou "acabou" pela produção. Fora do horário o produto não está à venda de propósito: não conta (H22).
 * - Os dois canais da disponibilidade: a loja (balcão, mesa, retirada e totem) e o delivery (loja online). A conta é a
 *   interna, a mesma da lista de produtos da gestão: as últimas porções que a "regra das 3" guarda para o balcão não são
 *   venda perdida no delivery, são escolha da casa.
 * - Fora da transação do pedido: não mexe no RC-01 nem na baixa; um erro aqui não atrapalha a venda.
 * - Um buraco entre duas rondas (o worker parado por mais de 15 minutos) fecha os períodos abertos na última ronda antes do
 *   buraco: o tempo sem conferir não conta como "sem venda". Erro máximo de 5 minutos em cada ponta.
 * - A unidade fica travada (trava de transação) do começo ao fim da ronda: duas rondas juntas não abrem o mesmo período duas
 *   vezes (o gatilho da migração 0204 também recusa).
 */
import { sql, type Banco } from "@erp/banco";
import { calcularDisponibilidade } from "./disponibilidade";
import { CANAIS, type Canal } from "./horarios-comum";

/** De quantos em quantos minutos a ronda roda (o agendamento do worker). */
export const MINUTOS_DA_RONDA_DO_SEM_VENDA = 5;
/** Acima disto entre duas rondas, os períodos abertos fecham na última ronda antes do buraco. */
export const MINUTOS_SEM_RONDA = 15;

export type ResultadoDaRonda = { unidades: number; abertos: number; fechados: number; semRonda: number };

/**
 * Uma ronda em todas as unidades (o worker), ou só nas dadas (os testes: o banco de teste tem dezenas de lojas e milhares de
 * produtos dos outros arquivos, e a ronda de todas passava do tempo do teste).
 */
export async function registrarSemVenda(db: Banco, opcoes: { unidadeIds?: number[] } = {}): Promise<ResultadoDaRonda> {
  const unidades = opcoes.unidadeIds ?? (await sql<{ id: number }>`SELECT id FROM unidade ORDER BY id`.execute(db)).rows.map((u) => u.id);
  const total: ResultadoDaRonda = { unidades: 0, abertos: 0, fechados: 0, semRonda: 0 };
  for (const unidadeId of unidades) {
    const r = await rondaDaUnidade(db, unidadeId);
    total.unidades += 1;
    total.abertos += r.abertos;
    total.fechados += r.fechados;
    total.semRonda += r.semRonda;
  }
  return total;
}

async function rondaDaUnidade(db: Banco, unidadeId: number): Promise<{ abertos: number; fechados: number; semRonda: number }> {
  return db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('produto_sem_venda'), ${unidadeId}::int)`.execute(trx);
    // As horas ficam no banco (microssegundos): o JavaScript (milissegundos) não as copia de volta.
    const anterior = (await sql<{ id: string }>`SELECT id::text FROM produto_sem_venda_ronda WHERE unidade_id = ${unidadeId} ORDER BY em DESC, id DESC LIMIT 1`.execute(trx)).rows[0];
    const ronda = (
      await sql<{ id: string; buraco: boolean }>`
        INSERT INTO produto_sem_venda_ronda (unidade_id) VALUES (${unidadeId})
        RETURNING id::text, coalesce(em - (SELECT a.em FROM produto_sem_venda_ronda a WHERE a.id = ${anterior?.id ?? null}::bigint) > make_interval(mins => ${MINUTOS_SEM_RONDA}), false) AS buraco`.execute(trx)
    ).rows[0]!;

    // O buraco: fecha o que estava aberto na última ronda antes dele.
    let semRonda = 0;
    if (ronda.buraco && anterior) {
      const f = await sql`
        INSERT INTO produto_sem_venda_fim (sem_venda_id, motivo, ronda_id, em)
        SELECT s.id, 'sem_ronda', ${anterior.id}::bigint, (SELECT em FROM produto_sem_venda_ronda WHERE id = ${anterior.id}::bigint) FROM produto_sem_venda s
        WHERE s.unidade_id = ${unidadeId} AND NOT EXISTS (SELECT 1 FROM produto_sem_venda_fim f WHERE f.sem_venda_id = s.id)`.execute(trx);
      semRonda = Number(f.numAffectedRows ?? 0);
    }

    // O que está sem venda agora, em cada canal (no horário de venda).
    const agora = new Map<string, "esgotado" | "acabou">();
    for (const canal of CANAIS) {
      const disp = await calcularDisponibilidade(trx, { unidadeId, canal });
      for (const d of disp.values())
        if (d.horario === null && (d.situacao === "esgotado" || d.situacao === "acabou")) agora.set(`${d.produtoId}:${canal}`, d.situacao);
    }

    const abertos = (
      await sql<{ id: string; produto_id: number; canal: Canal; motivo: "esgotado" | "acabou" }>`
        SELECT s.id::text, s.produto_id, s.canal, s.motivo FROM produto_sem_venda s
        WHERE s.unidade_id = ${unidadeId} AND NOT EXISTS (SELECT 1 FROM produto_sem_venda_fim f WHERE f.sem_venda_id = s.id)`.execute(trx)
    ).rows;
    // Voltou (ou mudou o motivo: fecha um e abre o outro).
    const fechar = abertos.filter((a) => agora.get(`${a.produto_id}:${a.canal}`) !== a.motivo);
    if (fechar.length)
      await sql`
        INSERT INTO produto_sem_venda_fim (sem_venda_id, motivo, ronda_id, em)
        SELECT x::bigint, 'voltou', ${ronda.id}::bigint, (SELECT em FROM produto_sem_venda_ronda WHERE id = ${ronda.id}::bigint) FROM unnest(${fechar.map((a) => a.id)}::text[]) x`.execute(trx);
    const seguem = new Set(abertos.filter((a) => !fechar.includes(a)).map((a) => `${a.produto_id}:${a.canal}`));
    const abrir = [...agora].filter(([k]) => !seguem.has(k));
    if (abrir.length)
      await sql`
        INSERT INTO produto_sem_venda (unidade_id, produto_id, canal, motivo, ronda_id, inicio)
        SELECT ${unidadeId}, split_part(x.k, ':', 1)::int, split_part(x.k, ':', 2), x.motivo, ${ronda.id}::bigint, (SELECT em FROM produto_sem_venda_ronda WHERE id = ${ronda.id}::bigint)
        FROM unnest(${abrir.map(([k]) => k)}::text[], ${abrir.map(([, m]) => m)}::text[]) AS x(k, motivo)`.execute(trx);
    return { abertos: abrir.length, fechados: fechar.length, semRonda };
  });
}
