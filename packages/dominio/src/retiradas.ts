/**
 * Aviso ao atendente, "Peguei" e "Entregue" (E15; RC-10 §5 e §6; RC-17; decisão 0036).
 *
 * - Cada rodada enviada vira uma ou mais RETIRADAS quando a produção termina: no modo "junto" (o
 *   padrão), uma só quando todas as áreas acabam ("Mesa 7 completa: elevador + cafeteria"); no modo
 *   "partes" ("o que ficar pronto, pode trazer"), uma por área. A cozinha conta quando o Elevador
 *   envia (sem tela de Elevador na unidade, quando fica pronta); a cafeteria, quando fica pronta.
 * - O aviso vai primeiro para quem enviou a rodada. Sem "Peguei" em 60 s, ou se essa pessoa não está
 *   no turno (ou o cargo dela não pega, como o supervisor), sobe para todos os atendentes e o supervisor.
 * - A produção desfez o Pronto: o aviso ganha "desfeito" e sai da faixa; quando ficar pronto de novo,
 *   nasce outro (a vez seguinte).
 * - Uma retirada por rodada e parte, e cada "subiu", "Peguei" e "Entregue" uma vez só (chaves únicas
 *   no banco): toque duplo, dois tablets e o worker repetido não avisam em dobro (critério 6).
 * - "Entregue" encerra o atendimento, não a conta: só o caixa (ou o programador, 19/12/2026) marca Pago (E17).
 * - Nada aqui mexe no estoque nem cria ticket (RC-01).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { fecharPedidoNaTransacao } from "./caixa-conta";
import { ErroDeRegra } from "./erros";
import { ItensComErro } from "./itens-com-erro";
import { CARGOS, pode } from "./permissoes";
import type { LocalDeRetirada, MinhasRetiradas, ParteDaRetirada, RetiradaNaTela } from "./producao-comum";
import { recusarPedidoOnline } from "./pedidos";
import { JANELA_HORAS } from "./producao-entrega";
import { nomesDasMesas, rotuloDoPedido } from "./producao-telas";
import { exigir, type Ator } from "./sessao";

const MAIOR_ID = 2_147_483_647;
/** Cargos que tocam Peguei e Entregue (ação exclusiva da matriz: atendente e motoboy). */
const CARGOS_QUE_PEGAM = CARGOS.filter((c) => pode(c, "pedidos.marcar_entregue"));
/** A retirada `rt` está valendo (não foi desfeita). */
const VALENDO = sql`NOT EXISTS (SELECT 1 FROM retirada_evento d WHERE d.retirada_id = rt.id AND d.tipo = 'desfeito')`;
/** Sem "Peguei" neste tempo, o aviso sobe para todos (RC-10 §6; ajustável depois). */
export const SUBIR_DEPOIS_S = 60;

export const MODOS_DE_RECEBER = ["junto", "partes"] as const;
export type ModoDeReceber = (typeof MODOS_DE_RECEBER)[number];

function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const r = esquema.safeParse(dados);
  if (!r.success) throw new ErroDeRegra("dados_invalidos", [...new Set(r.error.issues.map((i) => i.message))].join(" "));
  return r.data;
}

async function daUnidade(db: Banco, ator: Ator | null, acao: "pedidos.lancar" | "pedidos.marcar_entregue") {
  const quem = await exigir(db, ator, acao, { tipo: "pedido" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

// ---------------------------------------------------------------- como receber

const esquemaReceber = z
  .object({
    pedidoId: z.number({ error: "Pedido inválido." }).int().positive().max(MAIOR_ID),
    rodadaId: z.number({ error: "Rodada inválida." }).int().positive().max(MAIOR_ID),
    modo: z.enum(MODOS_DE_RECEBER, { error: "Escolha: tudo junto ou o que ficar pronto." }),
  })
  .strict();

/** Como o cliente quer receber a rodada (antes do envio; vale a última escolha). */
export async function escolherComoReceber(db: Banco, ator: Ator | null, dados: unknown): Promise<{ modo: ModoDeReceber }> {
  const quem = await daUnidade(db, ator, "pedidos.lancar");
  const d = validar(esquemaReceber, dados);
  return db.transaction().execute(async (trx) => {
    // Mesma ordem de trava do envio (pedido, depois rodada): a escolha não cruza com o envio.
    const p = (await sql<{ unidade_id: number }>`SELECT unidade_id FROM pedido WHERE id = ${d.pedidoId} FOR UPDATE`.execute(trx)).rows[0];
    if (!p || p.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
    // Pedido da loja online: só o fluxo do pagamento mexe nele (decisão 0057).
    await recusarPedidoOnline(trx, d.pedidoId, quem.usuarioId);
    if ((await sql`SELECT 1 FROM pedido_fim WHERE pedido_id = ${d.pedidoId}`.execute(trx)).rows.length) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
    const r = (await sql<{ estado: string }>`SELECT estado FROM pedido_rodada WHERE id = ${d.rodadaId} AND pedido_id = ${d.pedidoId} FOR UPDATE`.execute(trx)).rows[0];
    if (!r) throw new ErroDeRegra("nao_encontrado", "Rodada não encontrada.");
    if (r.estado === "enviada") throw new ErroDeRegra("conflito", "Já foi para a cozinha: como receber não muda mais.");
    if ((await modoDaRodada(trx, d.rodadaId)) === d.modo) return { modo: d.modo };
    await sql`INSERT INTO pedido_rodada_receber (rodada_id, modo, por) VALUES (${d.rodadaId}, ${d.modo}, ${quem.usuarioId})`.execute(trx);
    return { modo: d.modo };
  });
}

export async function modoDaRodada(db: Banco, rodadaId: number): Promise<ModoDeReceber> {
  const r = await sql<{ modo: ModoDeReceber }>`SELECT modo FROM pedido_rodada_receber WHERE rodada_id = ${rodadaId} ORDER BY id DESC LIMIT 1`.execute(db);
  return r.rows[0]?.modo ?? "junto";
}

// ---------------------------------------------------------------- abrir retiradas (produção terminou)

type AreaDaRodada = { rodada_id: number; pedido_id: number; unidade_id: number; enviada_por: number; area: "cozinha" | "cafeteria"; pronta: boolean; modo: ModoDeReceber; elevador: boolean };

/**
 * O que está pronto em cada área de cada rodada recente (itens tirados por inteiro não contam; item que
 * ninguém tocou conta como não pronto). `comRetirada`: inclui as áreas que já têm aviso valendo (para
 * conferir se continuam prontas depois de um Desfazer).
 */
async function areasDasRodadas(db: Banco, filtro: { pedidoIds?: number[]; comRetirada?: boolean }): Promise<AreaDaRodada[]> {
  const r = await sql<AreaDaRodada>`
    WITH itens AS (
      SELECT ro.id AS rodada_id, p.id AS pedido_id, p.unidade_id, ro.enviada_por, tp.area,
        v.situacao,
        EXISTS (
          SELECT 1 FROM estacao e
          JOIN LATERAL (SELECT tela FROM estacao_tela x WHERE x.estacao_id = e.id ORDER BY x.id DESC LIMIT 1) t ON true
          WHERE e.unidade_id = p.unidade_id AND e.revogada_em IS NULL AND t.tela = 'elevador') AS elevador
      FROM producao_ticket t
      JOIN tipo_producao tp ON tp.id = t.tipo_producao_id
      JOIN pedido_rodada ro ON ro.id = t.rodada_id
      JOIN pedido p ON p.id = ro.pedido_id
      JOIN producao_ticket_item i ON i.ticket_id = t.id
      JOIN pedido_item pi ON pi.id = i.pedido_item_id
      LEFT JOIN LATERAL (
        SELECT x.situacao FROM producao_item_evento x
        WHERE x.ticket_item_id = i.id AND x.situacao <> 'desfeito'
          AND NOT EXISTS (SELECT 1 FROM producao_item_evento d WHERE d.desfaz = x.id)
        ORDER BY x.id DESC LIMIT 1) v ON true
      WHERE t.criado_em > now() - make_interval(hours => ${JANELA_HORAS})
        AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM pedido_rodada_entregue e WHERE e.rodada_id = ro.id)
        ${filtro.comRetirada ? sql`` : sql`AND NOT EXISTS (SELECT 1 FROM retirada rt WHERE rt.rodada_id = ro.id AND rt.parte IN ('tudo', tp.area) AND ${VALENDO})`}
        AND coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = pi.id), 0) < pi.quantidade
        ${filtro.pedidoIds !== undefined ? sql`AND p.id = ANY(${filtro.pedidoIds}::int[])` : sql``}
    )
    SELECT rodada_id, pedido_id, unidade_id, enviada_por, area, bool_or(elevador) AS elevador,
      bool_and(coalesce(CASE WHEN area = 'cozinha' THEN situacao = 'enviado' OR (situacao = 'pronto' AND NOT elevador)
                             ELSE situacao IN ('pronto', 'enviado') END, false)) AS pronta,
      coalesce((SELECT m.modo FROM pedido_rodada_receber m WHERE m.rodada_id = itens.rodada_id ORDER BY m.id DESC LIMIT 1), 'junto') AS modo
    FROM itens
    GROUP BY rodada_id, pedido_id, unidade_id, enviada_por, area
    ORDER BY rodada_id, area`.execute(db);
  return r.rows.map((x) => ({ ...x, pronta: x.pronta === true }));
}

const localDaArea = (a: AreaDaRodada): LocalDeRetirada => (a.area === "cafeteria" ? "cafeteria" : a.elevador ? "elevador" : "cozinha");

/**
 * Cria as retiradas que ficaram prontas (o worker chama a cada segundo; tocar e enviar também chamam,
 * para o aviso sair na hora). Repetir não cria de novo. Quem enviou não está no turno: já sobe. O erro de um aviso não
 * segura os seguintes: sobe no fim, e a próxima volta tenta de novo.
 */
export async function abrirRetiradas(db: Banco, filtro: { pedidoIds?: number[] } = {}): Promise<{ abertas: number }> {
  if (filtro.pedidoIds?.length === 0) return { abertas: 0 };
  const areas = await areasDasRodadas(db, filtro);
  const porRodada = new Map<number, AreaDaRodada[]>();
  for (const a of areas) porRodada.set(a.rodada_id, [...(porRodada.get(a.rodada_id) ?? []), a]);
  let abertas = 0;
  const erros = new ItensComErro();
  for (const lista of porRodada.values()) {
    const r = lista[0]!;
    const novas: { parte: ParteDaRetirada; locais: LocalDeRetirada[] }[] = [];
    if (r.modo === "junto") {
      if (lista.every((a) => a.pronta)) novas.push({ parte: "tudo", locais: lista.map(localDaArea) });
    } else for (const a of lista.filter((x) => x.pronta)) novas.push({ parte: a.area, locais: [localDaArea(a)] });
    const abrirUma = async (n: (typeof novas)[number]) => {
      const criada = await db.transaction().execute(async (trx) => {
        const id = (
          await sql<{ id: number }>`
            INSERT INTO retirada (rodada_id, pedido_id, unidade_id, parte, locais, para_usuario, vez)
            VALUES (${r.rodada_id}, ${r.pedido_id}, ${r.unidade_id}, ${n.parte}, ${n.locais}::text[], ${r.enviada_por},
              1 + (SELECT count(*) FROM retirada rt JOIN retirada_evento d ON d.retirada_id = rt.id AND d.tipo = 'desfeito'
                   WHERE rt.rodada_id = ${r.rodada_id} AND rt.parte = ${n.parte}))
            ON CONFLICT (rodada_id, parte, vez) DO NOTHING RETURNING id`.execute(trx)
        ).rows[0]?.id;
        if (id === undefined) return false;
        // Quem enviou não está no turno (saiu, turno acabou) ou não pega (supervisor, gerente): já nasce para todos.
        if (!(await podeReceber(trx, r.enviada_por, r.unidade_id))) await sql`INSERT INTO retirada_evento (retirada_id, tipo) VALUES (${id}, 'subiu') ON CONFLICT DO NOTHING`.execute(trx);
        return true;
      });
      if (criada) abertas++;
    };
    for (const n of novas) await erros.tentar(`rodada ${r.rodada_id}`, () => abrirUma(n));
  }
  erros.conferir();
  return { abertas };
}

/** Quem enviou está no turno, com um cargo que toca Peguei (atendente ou motoboy). */
async function podeReceber(db: Banco, usuarioId: number, unidadeId: number): Promise<boolean> {
  const r = await sql<{ ok: boolean }>`
    SELECT EXISTS (
      SELECT 1 FROM sessao s WHERE s.usuario_id = ${usuarioId} AND s.revogada_em IS NULL AND s.expira_em > now()
        AND s.cargo_ativo = ANY(${CARGOS_QUE_PEGAM}::text[])
        AND pessoa_no_turno(${unidadeId}, s.criada_em, s.turno_ate, now())) AS ok`.execute(db);
  return r.rows[0]!.ok;
}

/** Os pedidos de itens da produção ou de toques (para avisar só sobre eles, logo depois do toque). */
export async function pedidosDosToques(db: Banco, de: { ticketItemIds?: number[]; eventoIds?: number[] }): Promise<number[]> {
  const itens = de.ticketItemIds ?? [];
  const eventos = de.eventoIds ?? [];
  if (!itens.length && !eventos.length) return [];
  const r = await sql<{ id: number }>`
    SELECT DISTINCT ro.pedido_id AS id FROM producao_ticket_item ti JOIN producao_ticket t ON t.id = ti.ticket_id JOIN pedido_rodada ro ON ro.id = t.rodada_id
    WHERE ti.id = ANY(${itens}::bigint[]) OR ti.id IN (SELECT e.ticket_item_id FROM producao_item_evento e WHERE e.id = ANY(${eventos}::bigint[]))`.execute(db);
  return r.rows.map((x) => x.id);
}

/**
 * Depois de um Desfazer na produção: o aviso que deixou de estar pronto (e que ninguém entregou) ganha
 * "desfeito" e sai da faixa. Quando ficar pronto de novo, abrirRetiradas cria a vez seguinte (para quem
 * enviou, mesmo que alguém já tivesse pegado: o aviso é outro). Só olha avisos cuja rodada teve um
 * Desfazer depois do aviso: ligar um Elevador ou o ticket passar de 12 h não desfaz nada. O erro de um aviso não segura os
 * seguintes: sobe no fim, e a próxima volta tenta de novo.
 */
export async function revisarRetiradas(db: Banco, filtro: { pedidoIds?: number[] } = {}): Promise<{ desfeitas: number }> {
  if (filtro.pedidoIds?.length === 0) return { desfeitas: 0 };
  const valendo = (
    await sql<{ id: number; rodada_id: number; pedido_id: number; parte: ParteDaRetirada }>`
      SELECT rt.id, rt.rodada_id, rt.pedido_id, rt.parte FROM retirada rt
      WHERE rt.criada_em > now() - make_interval(hours => ${JANELA_HORAS}) AND ${VALENDO}
        AND NOT EXISTS (SELECT 1 FROM retirada_evento e WHERE e.retirada_id = rt.id AND e.tipo = 'entregue')
        AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = rt.pedido_id)
        AND NOT EXISTS (SELECT 1 FROM pedido_rodada_entregue e WHERE e.rodada_id = rt.rodada_id)
        AND EXISTS (SELECT 1 FROM producao_ticket t JOIN producao_ticket_item ti ON ti.ticket_id = t.id
                    JOIN producao_item_evento x ON x.ticket_item_id = ti.id
                    WHERE t.rodada_id = rt.rodada_id AND x.situacao = 'desfeito' AND x.em >= rt.criada_em - interval '2 seconds')
        ${filtro.pedidoIds !== undefined ? sql`AND rt.pedido_id = ANY(${filtro.pedidoIds}::int[])` : sql``}`.execute(db)
  ).rows;
  if (!valendo.length) return { desfeitas: 0 };
  const pronta = (areas: AreaDaRodada[], v: (typeof valendo)[number]) => {
    const daRodada = areas.filter((a) => a.rodada_id === v.rodada_id);
    return v.parte === "tudo" ? daRodada.length > 0 && daRodada.every((a) => a.pronta) : daRodada.some((a) => a.area === v.parte && a.pronta);
  };
  const areas = await areasDasRodadas(db, { pedidoIds: [...new Set(valendo.map((v) => v.pedido_id))], comRetirada: true });
  let desfeitas = 0;
  const erros = new ItensComErro();
  const revisarUma = async (v: (typeof valendo)[number]) => {
    if (pronta(areas, v)) return;
    const feito = await db.transaction().execute(async (trx) => {
      // Mesma trava do Peguei e do Entregue: não cruza com quem está marcando.
      await sql`SELECT id FROM retirada WHERE id = ${v.id} FOR UPDATE`.execute(trx);
      const entregue = (await sql`SELECT 1 FROM retirada_evento WHERE retirada_id = ${v.id} AND tipo = 'entregue'`.execute(trx)).rows.length > 0;
      if (entregue) return false;
      // Confere de novo, já com a trava: pode ter ficado pronto outra vez no meio do caminho.
      if (pronta(await areasDasRodadas(trx, { pedidoIds: [v.pedido_id], comRetirada: true }), v)) return false;
      const r = await sql`INSERT INTO retirada_evento (retirada_id, tipo) VALUES (${v.id}, 'desfeito') ON CONFLICT DO NOTHING RETURNING id`.execute(trx);
      return r.rows.length > 0;
    });
    if (feito) desfeitas++;
  };
  for (const v of valendo) await erros.tentar(`retirada ${v.id}`, () => revisarUma(v));
  erros.conferir();
  return { desfeitas };
}

/** Worker: sem "Peguei" em 60 s, o aviso sobe para todos os atendentes e o supervisor (uma vez). */
export async function subirRetiradas(db: Banco, opcoes: { agora?: Date } = {}): Promise<{ subiram: number }> {
  const agora = opcoes.agora ?? null;
  const r = await sql<{ id: number }>`
    INSERT INTO retirada_evento (retirada_id, tipo)
    SELECT r.id, 'subiu' FROM retirada r
    WHERE r.criada_em > coalesce(${agora}::timestamptz, now()) - make_interval(hours => ${JANELA_HORAS})
      AND r.criada_em < coalesce(${agora}::timestamptz, now()) - make_interval(secs => ${SUBIR_DEPOIS_S})
      AND NOT EXISTS (SELECT 1 FROM retirada_evento e WHERE e.retirada_id = r.id AND e.tipo IN ('subiu', 'peguei', 'entregue', 'desfeito'))
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = r.pedido_id)
      AND NOT EXISTS (SELECT 1 FROM pedido_rodada_entregue e WHERE e.rodada_id = r.rodada_id)
    ON CONFLICT (retirada_id, tipo) DO NOTHING
    RETURNING retirada_id AS id`.execute(db);
  return { subiram: r.rows.length };
}

// ---------------------------------------------------------------- o que o atendente vê

/** Para a faixa e a tela cheia do aparelho do atendente (e para o supervisor ver). */
export async function minhasRetiradas(db: Banco, ator: Ator | null): Promise<MinhasRetiradas> {
  const quem = await daUnidade(db, ator, "pedidos.lancar");
  const agora = (await sql<{ agora: Date }>`SELECT now() AS agora`.execute(db)).rows[0]!.agora;
  const linhas = (
    await sql<{
      id: number;
      pedido_id: number;
      rodada_id: number;
      parte: ParteDaRetirada;
      locais: LocalDeRetirada[];
      criada_em: Date;
      para_usuario: number;
      para_nome: string;
      subiu: boolean;
      pegou_por: number | null;
      pegou_nome: string | null;
      pegou_em: Date | null;
      tipo_pedido: "mesa" | "balcao" | "retirada";
      mesa: string | null;
      nome: string | null;
      entrega: boolean;
    }>`
      SELECT r.id, r.pedido_id, r.rodada_id, r.parte, r.locais, r.criada_em, r.para_usuario, u.nome AS para_nome,
        EXISTS (SELECT 1 FROM retirada_evento e WHERE e.retirada_id = r.id AND e.tipo = 'subiu') AS subiu,
        EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = r.pedido_id AND o.receber = 'entrega') AS entrega,
        pg.por AS pegou_por, pu.nome AS pegou_nome, pg.em AS pegou_em,
        p.tipo AS tipo_pedido, p.mesa, p.nome
      FROM retirada r
      JOIN usuario u ON u.id = r.para_usuario
      JOIN pedido p ON p.id = r.pedido_id
      LEFT JOIN retirada_evento pg ON pg.retirada_id = r.id AND pg.tipo = 'peguei'
      LEFT JOIN usuario pu ON pu.id = pg.por
      WHERE r.unidade_id = ${quem.unidadeId}
        AND r.criada_em > now() - make_interval(hours => ${JANELA_HORAS})
        AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = r.pedido_id)
        AND NOT EXISTS (SELECT 1 FROM pedido_rodada_entregue e WHERE e.rodada_id = r.rodada_id)
        AND NOT EXISTS (SELECT 1 FROM retirada_evento e WHERE e.retirada_id = r.id AND e.tipo IN ('entregue', 'desfeito'))
        AND (pg.id IS NULL OR pg.por = ${quem.usuarioId})
      ORDER BY r.id`.execute(db)
  ).rows;
  const mesas = await nomesDasMesas(db, quem.unidadeId);
  const itens = await itensDasRetiradas(db, linhas.map((l) => ({ id: l.id, rodadaId: l.rodada_id, parte: l.parte })));
  const montar = (l: (typeof linhas)[number]): RetiradaNaTela => ({
    id: l.id,
    pedidoId: l.pedido_id,
    rodadaId: l.rodada_id,
    // O pedido de entrega da loja online (E29): "Entrega: Ana" (o pedido online é gravado como retirada pelo nome).
    rotulo: l.entrega ? `Entrega: ${l.nome ?? l.pedido_id}` : rotuloDoPedido({ tipo_pedido: l.tipo_pedido, mesa: l.mesa, nome: l.nome, pedido_id: l.pedido_id }, mesas),
    parte: l.parte,
    locais: l.locais,
    itens: itens.get(l.id) ?? [],
    criadaEm: l.criada_em.toISOString(),
    paraMim: l.para_usuario === quem.usuarioId || l.subiu,
    subiu: l.subiu,
    paraQuem: l.para_nome,
    pegouQuem: l.pegou_nome,
    pegouEm: l.pegou_em?.toISOString() ?? null,
    entrega: l.entrega,
  });
  return {
    agora: agora.toISOString(),
    // O supervisor vê o que subiu (para chamar alguém); o atendente vê o dele e o que subiu.
    aguardando: linhas.filter((l) => l.pegou_por === null && (l.para_usuario === quem.usuarioId || l.subiu)).map(montar),
    aEntregar: linhas.filter((l) => l.pegou_por === quem.usuarioId).map(montar),
    podePegar: pode(quem.cargoAtivo, "pedidos.marcar_entregue"),
  };
}

/** Os itens de cada retirada (os da parte; tirados do pedido não aparecem). */
async function itensDasRetiradas(db: Banco, lista: { id: number; rodadaId: number; parte: ParteDaRetirada }[]): Promise<Map<number, { descricao: string; quantidade: number }[]>> {
  const saida = new Map<number, { descricao: string; quantidade: number }[]>();
  if (!lista.length) return saida;
  const r = await sql<{ rodada_id: number; area: string; descricao: string; quantidade: number; pedido_qtd: number; tiradas: number }>`
    SELECT t.rodada_id, tp.area, i.descricao, i.quantidade, pi.quantidade AS pedido_qtd,
      coalesce((SELECT sum(c.quantidade)::int FROM pedido_item_cancelamento c WHERE c.pedido_item_id = pi.id), 0) AS tiradas
    FROM producao_ticket t JOIN tipo_producao tp ON tp.id = t.tipo_producao_id
    JOIN producao_ticket_item i ON i.ticket_id = t.id JOIN pedido_item pi ON pi.id = i.pedido_item_id
    WHERE t.rodada_id = ANY(${[...new Set(lista.map((x) => x.rodadaId))]}::int[])
    ORDER BY t.id, i.id`.execute(db);
  for (const x of lista)
    saida.set(
      x.id,
      r.rows
        .filter((l) => l.rodada_id === x.rodadaId && (x.parte === "tudo" || l.area === x.parte))
        .map((l) => ({ descricao: l.descricao, quantidade: Math.ceil((l.quantidade * Math.max(0, l.pedido_qtd - l.tiradas)) / l.pedido_qtd) }))
        .filter((l) => l.quantidade > 0),
    );
  return saida;
}

// ---------------------------------------------------------------- Peguei e Entregue

const esquemaRetirada = z.object({ retiradaId: z.number({ error: "Aviso inválido." }).int().positive().max(MAIOR_ID) }).strict();

/**
 * O impasse de travas (40P01) vira um aviso claro, sem detalhe técnico. Não deve acontecer (todo caminho trava na mesma
 * ordem: pedido, depois retirada ou rodada; depois a conta e a sessão do caixa): é só a rede de segurança.
 */
async function semImpasse<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if ((e as { code?: string }).code === "40P01") throw new ErroDeRegra("conflito", "Este pedido mudou agora mesmo. Atualize a tela.");
    throw e;
  }
}

/**
 * Trava o pedido do aviso ANTES do aviso (a ordem única do projeto: pedido, depois retirada; a mesma do cancelamento, que
 * trava a cobrança e depois o pedido). O dono do aviso nunca muda (a retirada é só de inserção): ler antes não deixa brecha.
 */
async function travarPedidoDaRetirada(trx: Banco, unidadeId: number, retiradaId: number): Promise<void> {
  const dono = (await sql<{ pedido_id: number }>`SELECT pedido_id FROM retirada WHERE id = ${retiradaId} AND unidade_id = ${unidadeId}`.execute(trx)).rows[0];
  if (!dono) throw new ErroDeRegra("nao_encontrado", "Aviso não encontrado.");
  await sql`SELECT id FROM pedido WHERE id = ${dono.pedido_id} FOR UPDATE`.execute(trx);
}

/** O Entregue repetido num pedido que foi cancelado depois da primeira marca. */
export const PEDIDO_CANCELADO = "Este pedido foi cancelado: não há o que entregar. Se tiver dúvida, fale com a gerência.";

async function travarRetirada(trx: Banco, unidadeId: number, retiradaId: number) {
  const r = (
    await sql<{ id: number; para_usuario: number; pedido_id: number; rodada_id: number }>`
      SELECT id, para_usuario, pedido_id, rodada_id FROM retirada WHERE id = ${retiradaId} AND unidade_id = ${unidadeId} FOR UPDATE`.execute(trx)
  ).rows[0];
  if (!r) throw new ErroDeRegra("nao_encontrado", "Aviso não encontrado.");
  const fim = (await sql<{ situacao: string }>`SELECT situacao FROM pedido_fim WHERE pedido_id = ${r.pedido_id}`.execute(trx)).rows[0]?.situacao ?? null;
  const fechado = fim !== null;
  const rodadaEntregue = (await sql`SELECT 1 FROM pedido_rodada_entregue WHERE rodada_id = ${r.rodada_id}`.execute(trx)).rows.length > 0;
  const ev = (await sql<{ tipo: string; por: number | null; nome: string | null }>`
    SELECT e.tipo, e.por, u.nome FROM retirada_evento e LEFT JOIN usuario u ON u.id = e.por WHERE e.retirada_id = ${r.id}`.execute(trx)).rows;
  if (ev.some((e) => e.tipo === "desfeito")) throw new ErroDeRegra("conflito", "A produção desfez o Pronto: espere o novo aviso.");
  return { ...r, fechado, cancelado: fim === "cancelado", rodadaEntregue, subiu: ev.some((e) => e.tipo === "subiu"), peguei: ev.find((e) => e.tipo === "peguei") ?? null, entregue: ev.find((e) => e.tipo === "entregue") ?? null };
}

/** "Peguei": eu vou buscar. Repetir não muda nada; se outra pessoa pegou antes, avisa quem. */
export async function pegarRetirada(db: Banco, ator: Ator | null, dados: unknown): Promise<{ retiradaId: number }> {
  const quem = await daUnidade(db, ator, "pedidos.marcar_entregue");
  const d = validar(esquemaRetirada, dados);
  return db.transaction().execute(async (trx) => {
    const r = await travarRetirada(trx, quem.unidadeId, d.retiradaId);
    if (r.fechado) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
    if (r.rodadaEntregue && !r.peguei) throw new ErroDeRegra("conflito", "Já foi entregue.");
    if (r.peguei) {
      if (r.peguei.por === quem.usuarioId) return { retiradaId: r.id };
      throw new ErroDeRegra("conflito", `${r.peguei.nome ?? "Outra pessoa"} já pegou.`);
    }
    if (r.para_usuario !== quem.usuarioId && !r.subiu) throw new ErroDeRegra("conflito", "Este aviso ainda é de quem enviou o pedido. Se ninguém pegar em 1 minuto, ele vem para todos.");
    await sql`INSERT INTO retirada_evento (retirada_id, tipo, por) VALUES (${r.id}, 'peguei', ${quem.usuarioId})`.execute(trx);
    return { retiradaId: r.id };
  });
}

/**
 * "Entregue" na mesa, no balcão ou na retirada (a parte que eu peguei). No pedido de entrega da loja online (E29, decisão
 * 0073) é o "Levei ao caixa": o pedido entra na fila da expedição e não fecha (quem fecha é o Entregue do motoboy).
 *
 * O mesmo desenho do Entregue do motoboy (revisão do PR 399, M1): o PEDIDO é travado antes de gravar, e o Entregue e o
 * fechamento (Pago e Entregue, E17) vão na MESMA transação. Assim o cancelamento do pedido online (que trava a cobrança e
 * depois o pedido) nunca entra no meio: ou ele veio antes (e o Entregue é recusado, "já foi fechado"), ou vem depois e
 * encontra o pedido entregue (e é recusado, "fale com o financeiro"). Sem a conta quitada, o pedido fica "entregue, falta
 * o Pago" e fecha quando o caixa marcar Pago. Repetir não grava de novo; com a conta quitada, fecha (uma vez só).
 */
export async function entregarRetirada(db: Banco, ator: Ator | null, dados: unknown): Promise<{ retiradaId: number }> {
  const quem = await daUnidade(db, ator, "pedidos.marcar_entregue");
  const d = validar(esquemaRetirada, dados);
  return semImpasse(() =>
    db.transaction().execute(async (trx) => {
      await travarPedidoDaRetirada(trx, quem.unidadeId, d.retiradaId);
      const r = await travarRetirada(trx, quem.unidadeId, d.retiradaId);
      // O mesmo toque de novo (toque duplo, reenvio): nada novo; se a conta ficou quitada, fecha agora.
      if (r.entregue || r.rodadaEntregue) {
        // O pedido foi cancelado depois (ex.: o "Levei ao caixa" do pedido de entrega e a gerência cancelou antes do Saí):
        // o toque de novo não responde "feito".
        if (r.cancelado) throw new ErroDeRegra("conflito", PEDIDO_CANCELADO);
        await fecharPedidoNaTransacao(trx, r.pedido_id, quem.usuarioId, "pedidos.marcar_entregue");
        return { retiradaId: r.id };
      }
      if (r.fechado) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
      if (!r.peguei) throw new ErroDeRegra("conflito", "Toque em Peguei antes de entregar.");
      if (r.peguei.por !== quem.usuarioId) throw new ErroDeRegra("conflito", `Quem pegou foi ${r.peguei.nome ?? "outra pessoa"}: ela marca Entregue.`);
      await sql`INSERT INTO retirada_evento (retirada_id, tipo, por) VALUES (${r.id}, 'entregue', ${quem.usuarioId})`.execute(trx);
      // Pago e Entregue: o pedido fecha NA MESMA transação do Entregue (E17; M1).
      await fecharPedidoNaTransacao(trx, r.pedido_id, quem.usuarioId, "pedidos.marcar_entregue");
      return { retiradaId: r.id };
    }),
  );
}

const esquemaRodadaEntregue = z
  .object({
    pedidoId: z.number({ error: "Pedido inválido." }).int().positive().max(MAIOR_ID),
    rodadaId: z.number({ error: "Rodada inválida." }).int().positive().max(MAIOR_ID),
  })
  .strict();

/**
 * "Entregue" da rodada inteira, na comanda (ex.: só bebida da geladeira). Repetir não muda nada. Como o Entregue do aviso:
 * o pedido travado antes da rodada, e o fechamento na mesma transação.
 */
export async function marcarRodadaEntregue(db: Banco, ator: Ator | null, dados: unknown): Promise<{ rodadaId: number }> {
  const quem = await daUnidade(db, ator, "pedidos.marcar_entregue");
  const d = validar(esquemaRodadaEntregue, dados);
  return semImpasse(() =>
    db.transaction().execute(async (trx) => {
      // A ordem de sempre: o pedido, depois a rodada.
      const p = (await sql<{ unidade_id: number }>`SELECT unidade_id FROM pedido WHERE id = ${d.pedidoId} FOR UPDATE`.execute(trx)).rows[0];
      if (!p || p.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
      const r = (await sql<{ estado: string }>`SELECT estado FROM pedido_rodada WHERE id = ${d.rodadaId} AND pedido_id = ${d.pedidoId} FOR UPDATE`.execute(trx)).rows[0];
      if (!r) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
      const jaMarcada = (await sql`SELECT 1 FROM pedido_rodada_entregue WHERE rodada_id = ${d.rodadaId}`.execute(trx)).rows.length > 0;
      const fim = (await sql<{ situacao: string }>`SELECT situacao FROM pedido_fim WHERE pedido_id = ${d.pedidoId}`.execute(trx)).rows[0]?.situacao ?? null;
      // Cancelado depois da marca: o toque de novo não responde "feito".
      if (jaMarcada && fim === "cancelado") throw new ErroDeRegra("conflito", PEDIDO_CANCELADO);
      if (!jaMarcada) {
        if (fim !== null) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
        if (r.estado !== "enviada") throw new ErroDeRegra("conflito", "Esta parte ainda não foi enviada.");
        await sql`INSERT INTO pedido_rodada_entregue (rodada_id, por) VALUES (${d.rodadaId}, ${quem.usuarioId})`.execute(trx);
      }
      // Pago e Entregue: o pedido fecha NA MESMA transação (E17; M1). Repetir não fecha duas vezes.
      await fecharPedidoNaTransacao(trx, d.pedidoId, quem.usuarioId, "pedidos.marcar_entregue");
      return { rodadaId: d.rodadaId };
    }),
  );
}

/**
 * O atendente já entregou o pedido ao cliente (no todo ou em parte): um aviso marcado Entregue ou uma rodada marcada na
 * comanda. No pedido de entrega da loja online, o Entregue do atendente é o "Levei ao caixa" (a comida não saiu da loja):
 * não conta aqui. Para o cancelamento do pedido online recusar (o pedido travado por quem chama).
 */
export async function entreguePeloAtendente(db: Banco, pedidoId: number): Promise<boolean> {
  const r = await sql<{ sim: boolean }>`
    SELECT NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = ${pedidoId} AND o.receber = 'entrega')
      AND (EXISTS (SELECT 1 FROM retirada rt JOIN retirada_evento e ON e.retirada_id = rt.id AND e.tipo = 'entregue' WHERE rt.pedido_id = ${pedidoId})
        OR EXISTS (SELECT 1 FROM pedido_rodada ro JOIN pedido_rodada_entregue e ON e.rodada_id = ro.id WHERE ro.pedido_id = ${pedidoId})) AS sim`.execute(db);
  return r.rows[0]!.sim === true;
}

// ---------------------------------------------------------------- para a comanda

export type EntregaDaRodada = { modo: ModoDeReceber; entregue: boolean; entregueEm: string | null; entreguePor: string | null };

/**
 * Como receber e se cada rodada do pedido já foi entregue: marcada inteira na comanda, ou todas as
 * retiradas esperadas (as partes com item valendo) marcadas Entregue.
 */
export async function entregasDoPedido(db: Banco, pedidoId: number): Promise<Map<number, EntregaDaRodada>> {
  return (await entregasDasRodadas(db, sql`ro.pedido_id = ${pedidoId}`)).get(pedidoId) ?? new Map();
}

/** O mesmo de `entregasDoPedido` para vários pedidos numa consulta só (o painel do caixa, G4): pedido -> rodada -> entrega. */
export async function entregasDosPedidos(db: Banco, pedidoIds: readonly number[]): Promise<Map<number, Map<number, EntregaDaRodada>>> {
  if (pedidoIds.length === 0) return new Map();
  return entregasDasRodadas(db, sql`ro.pedido_id = ANY(${[...pedidoIds]}::int[])`);
}

/** A consulta e a regra das entregas, uma só para um pedido e para vários (só o filtro dos pedidos muda). */
async function entregasDasRodadas(db: Banco, filtro: ReturnType<typeof sql>): Promise<Map<number, Map<number, EntregaDaRodada>>> {
  const r = await sql<{ pedido_id: number; id: number; modo: ModoDeReceber | null; marcada_em: Date | null; marcada_por: string | null; areas: string[] | null; partes: string[] | null; entregues: string[] | null; ultima_em: Date | null; ultima_por: string | null }>`
    SELECT ro.pedido_id, ro.id,
      (SELECT m.modo FROM pedido_rodada_receber m WHERE m.rodada_id = ro.id ORDER BY m.id DESC LIMIT 1) AS modo,
      pe.em AS marcada_em, pu.nome AS marcada_por,
      (SELECT array_agg(DISTINCT tp.area) FROM producao_ticket t JOIN tipo_producao tp ON tp.id = t.tipo_producao_id
         JOIN producao_ticket_item i ON i.ticket_id = t.id JOIN pedido_item pi ON pi.id = i.pedido_item_id
         WHERE t.rodada_id = ro.id
           AND coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = pi.id), 0) < pi.quantidade) AS areas,
      (SELECT array_agg(rt.parte) FROM retirada rt WHERE rt.rodada_id = ro.id) AS partes,
      (SELECT array_agg(rt.parte) FROM retirada rt JOIN retirada_evento e ON e.retirada_id = rt.id AND e.tipo = 'entregue' WHERE rt.rodada_id = ro.id) AS entregues,
      ue.em AS ultima_em, uu.nome AS ultima_por
    FROM pedido_rodada ro
    LEFT JOIN pedido_rodada_entregue pe ON pe.rodada_id = ro.id
    LEFT JOIN usuario pu ON pu.id = pe.por
    LEFT JOIN LATERAL (SELECT e.em, e.por FROM retirada rt JOIN retirada_evento e ON e.retirada_id = rt.id AND e.tipo = 'entregue'
                       WHERE rt.rodada_id = ro.id ORDER BY e.id DESC LIMIT 1) ue ON true
    LEFT JOIN usuario uu ON uu.id = ue.por
    WHERE ${filtro} AND ro.estado = 'enviada'`.execute(db);
  const saida = new Map<number, Map<number, EntregaDaRodada>>();
  for (const x of r.rows) {
    const modo = x.modo ?? "junto";
    const areas = x.areas ?? [];
    const entregues = new Set(x.entregues ?? []);
    const pelasRetiradas = areas.length > 0 && (entregues.has("tudo") || (modo === "partes" && areas.every((a) => entregues.has(a))));
    const entregue = x.marcada_em !== null || pelasRetiradas;
    let doPedido = saida.get(x.pedido_id);
    if (!doPedido) saida.set(x.pedido_id, (doPedido = new Map()));
    doPedido.set(x.id, {
      modo,
      entregue,
      entregueEm: (x.marcada_em ?? (pelasRetiradas ? x.ultima_em : null))?.toISOString() ?? null,
      entreguePor: x.marcada_em ? x.marcada_por : pelasRetiradas ? x.ultima_por : null,
    });
  }
  return saida;
}
