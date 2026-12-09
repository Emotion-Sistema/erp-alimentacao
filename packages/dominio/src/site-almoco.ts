/**
 * "Hoje no almoço" (S2, E25.5, decisão 0054; migração 0071). O gerente escolhe os pratos do almoço de cada dia entre os
 * produtos do cadastro (confirmado em 19/11/2026: sem escala fixa; cada prato com a foto e o preço do cadastro). Dá para
 * montar a semana de uma vez (até 13 dias à frente). O site mostra "Hoje no almoço" no Início e no cardápio durante o
 * turno do almoço e o cardápio da semana na página do almoço corporativo (P11); "acabou" vem sozinho da vitrine (RC-09).
 *
 * É a rotina do dia: vale na hora, sem passar pela publicação do painel. Cada escolha é uma linha nova com autor e hora
 * (RC-17); vale a última de cada dia. Quem escolhe: `almoco.escolher` (hipótese: quem muda os cadastros).
 */
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { pode } from "./permissoes";
import { dataValida } from "./site-cms-comum";
import { exigir, type Ator } from "./sessao";

/** Até quantos dias à frente dá para escolher (hoje + 13: duas semanas). */
export const ALMOCO_DIAS_A_FRENTE = 13;
/** Pratos por dia. */
export const ALMOCO_PRATOS_MAXIMO = 12;

export type PratoDoAlmoco = { produtoId: number; nome: string; categoria: string };
export type DiaDoAlmoco = { data: string; pratos: PratoDoAlmoco[]; mudou: { por: string; em: string } | null };
export type AlmocoDaSemana = {
  hoje: string;
  /** Hoje e os próximos 13 dias. */
  dias: DiaDoAlmoco[];
  /** Os produtos ativos que podem ser escolhidos, por categoria. */
  produtos: PratoDoAlmoco[];
  podeEscolher: boolean;
};

const ALVO = { tipo: "site_almoco_dia" } as const;

async function unidadeEHoje(db: Banco): Promise<{ id: number; hoje: string }> {
  const r = await sql<{ id: number; hoje: string }>`
    SELECT u.id, to_char((now() AT TIME ZONE u.fuso_horario)::date, 'YYYY-MM-DD') AS hoje FROM site_unidade u`.execute(db);
  const u = r.rows[0];
  if (!u) throw new ErroDeRegra("nao_encontrado", "Unidade não encontrada.");
  return u;
}

/** A semana do almoço (hoje e os próximos 13 dias) e os produtos que dá para escolher. */
export async function verAlmocoDaSemana(db: Banco, ator: Ator | null): Promise<AlmocoDaSemana> {
  const quem = await exigir(db, ator, "almoco.escolher", ALVO);
  const u = await unidadeEHoje(db);
  const dias = await sql<{ data: string; pratos: PratoDoAlmoco[] | null; por: string | null; em: Date | null }>`
    SELECT to_char(d.dia, 'YYYY-MM-DD') AS data,
      (SELECT json_agg(json_build_object('produtoId', p.id, 'nome', p.nome, 'categoria', c.nome) ORDER BY x.ordem)
       FROM unnest(e.produtos) WITH ORDINALITY x (produto_id, ordem)
       JOIN produto p ON p.id = x.produto_id JOIN categoria c ON c.id = p.categoria_id) AS pratos,
      us.nome AS por, e.em
    FROM generate_series(${u.hoje}::date, ${u.hoje}::date + ${ALMOCO_DIAS_A_FRENTE}, interval '1 day') d (dia)
    LEFT JOIN LATERAL (
      SELECT a.produtos, a.por, a.em FROM site_almoco_dia a WHERE a.unidade_id = ${u.id} AND a.data = d.dia::date ORDER BY a.id DESC LIMIT 1
    ) e ON true
    LEFT JOIN usuario us ON us.id = e.por
    ORDER BY d.dia`.execute(db);
  const produtos = await sql<PratoDoAlmoco>`
    SELECT p.id AS "produtoId", p.nome, c.nome AS categoria
    FROM produto p JOIN categoria c ON c.id = p.categoria_id
    WHERE p.ativo AND c.ativo ORDER BY c.ordem, c.nome, p.ordem, p.nome`.execute(db);
  return {
    hoje: u.hoje,
    dias: dias.rows.map((d) => ({ data: d.data, pratos: d.pratos ?? [], mudou: d.por && d.em ? { por: d.por, em: new Date(d.em).toISOString() } : null })),
    produtos: produtos.rows,
    podeEscolher: pode(quem.cargoAtivo, "almoco.escolher"),
  };
}

/** Escolhe os pratos de um dia (lista vazia = nenhum prato do dia). Igual ao que já está: não grava nada. */
export async function escolherAlmocoDoDia(db: Banco, ator: Ator | null, dados: unknown): Promise<AlmocoDaSemana> {
  const quem = await exigir(db, ator, "almoco.escolher", ALVO);
  const d = (dados && typeof dados === "object" && !Array.isArray(dados) ? dados : {}) as Record<string, unknown>;
  const data = typeof d.data === "string" && dataValida(d.data) ? d.data : "";
  if (!data) throw new ErroDeRegra("dados_invalidos", "Diga o dia.");
  const lista = d.produtos;
  if (!Array.isArray(lista) || lista.some((x) => typeof x !== "number" || !Number.isInteger(x) || x < 1 || x > 2_147_483_647))
    throw new ErroDeRegra("dados_invalidos", "Escolha os pratos da lista.");
  const produtos = [...new Set(lista as number[])];
  if (produtos.length > ALMOCO_PRATOS_MAXIMO) throw new ErroDeRegra("dados_invalidos", `No máximo ${ALMOCO_PRATOS_MAXIMO} pratos por dia.`);
  const u = await unidadeEHoje(db);
  await db.transaction().execute(async (trx) => {
    const dentro = (await sql<{ ok: boolean }>`SELECT ${data}::date BETWEEN ${u.hoje}::date AND ${u.hoje}::date + ${ALMOCO_DIAS_A_FRENTE} AS ok`.execute(trx)).rows[0]!.ok;
    if (!dentro) throw new ErroDeRegra("dados_invalidos", `Escolha um dia de hoje até ${ALMOCO_DIAS_A_FRENTE} dias à frente.`);
    // Um dia por vez: duas pessoas escolhendo o mesmo dia ficam em fila (vale a última, as duas no histórico).
    await sql`SELECT pg_advisory_xact_lock(hashtext('site_almoco_dia'), hashtext(${data}))`.execute(trx);
    if (produtos.length) {
      const ativos = (await sql<{ id: number }>`
        SELECT p.id FROM produto p JOIN categoria c ON c.id = p.categoria_id
        WHERE p.id = ANY(${sql.val(produtos)}::int[]) AND p.ativo AND c.ativo`.execute(trx)).rows.length;
      if (ativos !== produtos.length) throw new ErroDeRegra("dados_invalidos", "Um dos pratos não está mais ativo no cadastro. Abra a semana de novo.");
    }
    const antes = (await sql<{ produtos: number[] }>`
      SELECT produtos FROM site_almoco_dia WHERE unidade_id = ${u.id} AND data = ${data}::date ORDER BY id DESC LIMIT 1`.execute(trx)).rows[0]?.produtos ?? [];
    if (JSON.stringify(antes) === JSON.stringify(produtos)) return;
    await sql`INSERT INTO site_almoco_dia (unidade_id, data, produtos, por) VALUES (${u.id}, ${data}::date, ${sql.val(produtos)}::int[], ${quem.usuarioId})`.execute(trx);
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "almoco.escolher", resultado: "permitido", alvoTipo: ALVO.tipo, alvoId: data, detalhes: { antes, depois: produtos }, ip: quem.ip });
  });
  return verAlmocoDaSemana(db, quem);
}
