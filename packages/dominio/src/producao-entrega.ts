/**
 * Entrega dos tickets às telas da produção (E11 parte 2; decisão 0031; RC-01 "entrega confiável ao
 * setor", critério 5).
 *
 * O envio da rodada (pedidos.ts) grava o ticket e o evento `producao.ticket_criado` na outbox, na mesma
 * transação da baixa. Daqui para a frente nada mexe no estoque:
 * - `entregarOutbox` (worker): trata cada evento uma vez; para o ticket, registra a 1ª oferta e avisa
 *   as telas em tempo real (`pg_notify('producao_ticket', ...)`). Se o worker cai antes, o evento
 *   continua sem tratamento e é entregue quando ele volta (recuperação).
 * - `repetirEAlertar` (worker): ticket que nenhuma tela confirmou é oferecido de novo, com o MESMO
 *   identificador, em intervalos crescentes; passado o prazo, avisa o supervisor e o gerente (um aviso
 *   por vez, com todos os tickets atrasados; cada ticket alerta uma vez só).
 * - `confirmarTicketsRecebidos` (tela, pelo token da estação): "entregue ao terminal". Confirmar de novo
 *   (a tela recebeu a repetição) não muda nada.
 * - `filaDaEstacao` (tela): o que ela ainda não confirmou; é o que a tela busca ao voltar a conectar.
 *
 * Hipótese (reversível, decisão 0031): enquanto a E14 não define quais tipos cada tela mostra, toda
 * estação da unidade recebe todos os tickets da unidade e a confirmação de qualquer uma vale.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { criarAviso } from "./avisos";
import { ErroDeRegra } from "./erros";
import { exigirEstacao } from "./estacao";

/** Primeira repetição depois de 10 s; depois dobra, até 5 minutos entre uma e outra. */
export const REPETIR_DEPOIS_S = 10;
export const REPETIR_NO_MAXIMO_A_CADA_S = 300;
/** Sem confirmação de nenhuma tela 30 s depois da 1ª oferta: alerta (RC-01 meta: chegar em 3 s). */
export const ALERTAR_DEPOIS_S = 30;
/** Ticket mais velho que isso não é mais repetido nem entra na fila da tela (o turno já acabou). */
export const JANELA_HORAS = 12;
/** Canal do aviso em tempo real às telas (a E14 escuta). */
export const CANAL_DAS_TELAS = "producao_ticket";

const LOTE = 200;
const CARGOS_DO_ALERTA = ["supervisor", "gerente_geral"] as const;
export const TIPO_DO_ALERTA = "producao.ticket_nao_recebido";

const quando = (agora: Date | undefined) => agora?.toISOString() ?? null;

/**
 * Trata os eventos da outbox ainda não tratados, do mais antigo para o mais novo, um por transação
 * (um evento com problema não segura os outros; ele volta na próxima vez).
 */
export async function entregarOutbox(
  db: Banco,
  opcoes: { agora?: Date; limite?: number } = {},
): Promise<{ entregues: number; semDestino: number; falhas: number }> {
  const agora = quando(opcoes.agora);
  const limite = Math.min(opcoes.limite ?? LOTE, LOTE);
  const r = { entregues: 0, semDestino: 0, falhas: 0 };
  const pular: string[] = [];
  for (let i = 0; i < limite; i++) {
    let achou = false as boolean;
    let eventoId = null as string | null;
    try {
      await db.transaction().execute(async (trx) => {
        const e = await sql<{ id: string; tipo: string; agregado_id: string }>`
          SELECT e.id::text AS id, e.tipo, e.agregado_id FROM outbox_evento e
          WHERE NOT EXISTS (SELECT 1 FROM outbox_tratado t WHERE t.evento_id = e.id)
            AND NOT (e.id = ANY(${pular}::bigint[]))
          ORDER BY e.id LIMIT 1
          FOR UPDATE OF e SKIP LOCKED`.execute(trx);
        const ev = e.rows[0];
        if (!ev) return;
        achou = true;
        eventoId = ev.id;
        const destino = ev.tipo === "producao.ticket_criado" ? "entregue" : "sem_destino";
        // Reserva o evento: se outro worker já o tratou (entre a leitura e a trava), não faz nada.
        const reservado = await sql`
          INSERT INTO outbox_tratado (evento_id, em, resultado)
          VALUES (${ev.id}::bigint, coalesce(${agora}::timestamptz, clock_timestamp()), ${destino})
          ON CONFLICT (evento_id) DO NOTHING RETURNING evento_id`.execute(trx);
        if (reservado.rows.length === 0) return;
        if (destino === "sem_destino") {
          r.semDestino++;
          return;
        }
        await oferecer(trx, Number(ev.agregado_id), agora);
        r.entregues++;
      });
    } catch (erro) {
      // Fica sem tratamento e volta na próxima execução; nesta, segue para os outros.
      r.falhas++;
      if (eventoId !== null) pular.push(eventoId);
      else throw erro;
      continue;
    }
    if (!achou) break;
  }
  return r;
}

/** Registra mais uma oferta do ticket às telas e avisa em tempo real (o aviso sai no commit). */
async function oferecer(trx: Banco, ticketId: number, agora: string | null): Promise<void> {
  const t = await sql<{ unidade_id: number; tentativa: number }>`
    SELECT p.unidade_id,
      coalesce((SELECT max(tentativa) FROM producao_ticket_envio WHERE ticket_id = t.id), 0) + 1 AS tentativa
    FROM producao_ticket t
    JOIN pedido_rodada r ON r.id = t.rodada_id
    JOIN pedido p ON p.id = r.pedido_id
    WHERE t.id = ${ticketId}`.execute(trx);
  const linha = t.rows[0];
  if (!linha) throw new Error(`Ticket ${ticketId} não existe.`);
  await sql`
    INSERT INTO producao_ticket_envio (ticket_id, tentativa, em)
    VALUES (${ticketId}, ${linha.tentativa}, coalesce(${agora}::timestamptz, clock_timestamp()))`.execute(trx);
  await sql`SELECT pg_notify(${CANAL_DAS_TELAS}, ${JSON.stringify({ unidadeId: linha.unidade_id, ticketId, tentativa: linha.tentativa })})`.execute(trx);
}

type Pendente = { id: number; unidade_id: number; tentativas: number; ultima: Date; primeira: Date; alertado: boolean; rotulo: string; tipo: string };

/**
 * Tickets oferecidos que nenhuma tela confirmou: repete os que já esperaram o intervalo e alerta os
 * que passaram do prazo. Uma execução por vez (trava); duas juntas não repetem nem alertam em dobro.
 */
export async function repetirEAlertar(db: Banco, opcoes: { agora?: Date } = {}): Promise<{ repetidos: number; alertados: number }> {
  const agora = quando(opcoes.agora);
  return db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('producao:repetir_entregas'))`.execute(trx);
    const r = await sql<Pendente>`
      SELECT t.id, p.unidade_id, max(e.tentativa)::int AS tentativas, max(e.em) AS ultima, min(e.em) AS primeira,
        EXISTS (SELECT 1 FROM producao_ticket_alerta a WHERE a.ticket_id = t.id) AS alertado,
        CASE p.tipo WHEN 'mesa' THEN 'Mesa ' || p.mesa WHEN 'balcao' THEN 'Balcão' ELSE 'Retirada' END
          || ' (pedido ' || p.id || ')' AS rotulo,
        tp.nome AS tipo
      FROM producao_ticket t
      JOIN producao_ticket_envio e ON e.ticket_id = t.id
      JOIN pedido_rodada ro ON ro.id = t.rodada_id
      JOIN pedido p ON p.id = ro.pedido_id
      JOIN tipo_producao tp ON tp.id = t.tipo_producao_id
      WHERE t.criado_em > coalesce(${agora}::timestamptz, clock_timestamp()) - make_interval(hours => ${JANELA_HORAS})
        AND NOT EXISTS (SELECT 1 FROM producao_ticket_recebido rc WHERE rc.ticket_id = t.id)
      GROUP BY t.id, p.id, tp.nome
      ORDER BY t.id
      LIMIT ${LOTE}`.execute(trx);
    const agoraMs = opcoes.agora?.getTime() ?? (await agoraDoBanco(trx));
    let repetidos = 0;
    for (const p of r.rows) {
      const intervalo = Math.min(REPETIR_DEPOIS_S * 2 ** (p.tentativas - 1), REPETIR_NO_MAXIMO_A_CADA_S) * 1000;
      if (agoraMs - new Date(p.ultima).getTime() >= intervalo) {
        await oferecer(trx, p.id, agora);
        repetidos++;
      }
    }
    const atrasados = r.rows.filter((p) => !p.alertado && agoraMs - new Date(p.primeira).getTime() >= ALERTAR_DEPOIS_S * 1000);
    const porUnidade = new Map<number, Pendente[]>();
    for (const p of atrasados) porUnidade.set(p.unidade_id, [...(porUnidade.get(p.unidade_id) ?? []), p]);
    for (const [unidadeId, lista] of porUnidade) {
      const nomes = lista.slice(0, 5).map((p) => `${p.rotulo}, ${p.tipo}`);
      const resto = lista.length > 5 ? ` e mais ${lista.length - 5}` : "";
      const avisoId = await criarAviso(trx, {
        unidadeId,
        paraCargos: CARGOS_DO_ALERTA,
        tipo: TIPO_DO_ALERTA,
        prioridade: "urgente",
        texto:
          `${lista.length === 1 ? "Um pedido não chegou" : `${lista.length} pedidos não chegaram`} à tela da produção em ${ALERTAR_DEPOIS_S} segundos: ` +
          `${nomes.join("; ")}${resto}. Confira se o tablet está ligado e conectado; o sistema continua tentando.`,
        dados: { ticketIds: lista.map((p) => p.id) },
      });
      for (const p of lista)
        await sql`INSERT INTO producao_ticket_alerta (ticket_id, aviso_id, em)
          VALUES (${p.id}, ${avisoId}::bigint, coalesce(${agora}::timestamptz, clock_timestamp()))`.execute(trx);
    }
    return { repetidos, alertados: atrasados.length };
  });
}

async function agoraDoBanco(trx: Banco): Promise<number> {
  const r = await sql<{ agora: Date }>`SELECT clock_timestamp() AS agora`.execute(trx);
  return new Date(r.rows[0]!.agora).getTime();
}

const MAIOR_ID = 2_147_483_647;
const esquemaDoRecebimento = z.object({
  ticketIds: z
    .array(z.number().int().positive().max(MAIOR_ID), { error: "Lista de tickets inválida." })
    .min(1, "Lista de tickets inválida.")
    .max(LOTE, "Lista de tickets inválida."),
});

/**
 * A tela confirma que recebeu (pelo token da estação). Só vale para tickets da unidade dela; confirmar
 * de novo não muda nada. Devolve os que ficaram confirmados por esta estação.
 */
export async function confirmarTicketsRecebidos(db: Banco, token: string | null | undefined, dados: unknown): Promise<{ confirmados: number[] }> {
  const e = await exigirEstacao(db, token);
  const p = esquemaDoRecebimento.safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", "Lista de tickets inválida.");
  const ids = [...new Set(p.data.ticketIds)];
  const r = await sql<{ id: number }>`
    WITH daqui AS (
      SELECT t.id FROM producao_ticket t
      JOIN pedido_rodada r ON r.id = t.rodada_id
      JOIN pedido p ON p.id = r.pedido_id
      WHERE t.id = ANY(${ids}::int[]) AND p.unidade_id = ${e.unidade_id}
    ), novos AS (
      INSERT INTO producao_ticket_recebido (ticket_id, estacao_id)
      SELECT id, ${e.id} FROM daqui
      ON CONFLICT (ticket_id, estacao_id) DO NOTHING
    )
    SELECT id FROM daqui ORDER BY id`.execute(db);
  return { confirmados: r.rows.map((x) => x.id) };
}

export type TicketDaFila = {
  id: number;
  pedidoId: number;
  rotulo: string;
  tipoProducaoId: number;
  tipoProducao: string;
  criadoEm: Date;
  itens: { produtoId: number; quantidade: number; descricao: string }[];
};

/**
 * O que a tela ainda não confirmou, dos tickets recentes da unidade, do mais antigo para o mais novo.
 * É o que a tela busca ao abrir e ao voltar a conectar (a fila completa, com estados, é da E14).
 */
export async function filaDaEstacao(db: Banco, token: string | null | undefined): Promise<TicketDaFila[]> {
  const e = await exigirEstacao(db, token);
  const r = await sql<{
    id: number;
    pedido_id: number;
    rotulo: string;
    tipo_producao_id: number;
    tipo_producao: string;
    criado_em: Date;
    itens: { produtoId: number; quantidade: number; descricao: string }[];
  }>`
    SELECT t.id, p.id AS pedido_id, t.tipo_producao_id, tp.nome AS tipo_producao, t.criado_em,
      CASE p.tipo WHEN 'mesa' THEN 'Mesa ' || p.mesa WHEN 'balcao' THEN 'Balcão' ELSE 'Retirada' END AS rotulo,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('produtoId', i.produto_id, 'quantidade', i.quantidade, 'descricao', i.descricao) ORDER BY i.id), '[]')
         FROM producao_ticket_item i WHERE i.ticket_id = t.id) AS itens
    FROM producao_ticket t
    JOIN pedido_rodada ro ON ro.id = t.rodada_id
    JOIN pedido p ON p.id = ro.pedido_id
    JOIN tipo_producao tp ON tp.id = t.tipo_producao_id
    WHERE p.unidade_id = ${e.unidade_id}
      AND t.criado_em > clock_timestamp() - make_interval(hours => ${JANELA_HORAS})
      AND NOT EXISTS (SELECT 1 FROM producao_ticket_recebido rc WHERE rc.ticket_id = t.id AND rc.estacao_id = ${e.id})
    ORDER BY t.id
    LIMIT ${LOTE}`.execute(db);
  return r.rows.map((t) => ({
    id: t.id,
    pedidoId: t.pedido_id,
    rotulo: t.rotulo,
    tipoProducaoId: t.tipo_producao_id,
    tipoProducao: t.tipo_producao,
    criadoEm: t.criado_em,
    itens: t.itens,
  }));
}
