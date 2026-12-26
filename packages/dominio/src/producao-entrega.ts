/**
 * Entrega dos tickets às telas da produção (E11 parte 2; decisão 0031; RC-01 "entrega confiável ao
 * setor", critério 5).
 *
 * O envio da rodada (pedidos.ts) grava o ticket e o evento `producao.ticket_criado` na outbox, na mesma
 * transação da baixa. Daqui para a frente nada mexe no estoque:
 * - `entregarOutbox` (worker): o consumidor "producao" trata cada evento uma vez; registra a 1ª oferta
 *   do ticket e avisa as telas em tempo real (`pg_notify('producao_ticket', ...)`). Se o worker cai
 *   antes, o evento continua sem tratamento e é entregue quando ele volta (recuperação). Evento que dá
 *   erro volta depois de 2, 4, 8, 16 s; no 5º erro, desiste e avisa o supervisor.
 * - `repetirEAlertar` (worker): ticket que nenhuma tela confirmou é oferecido de novo, com o MESMO
 *   identificador, em intervalos crescentes, até 8 ofertas (depois a tela o acha na fila gravada ao
 *   voltar). Ticket sem confirmação 30 s depois de criado alerta supervisor e gerente: no máximo um
 *   aviso por unidade a cada 5 minutos; cada ticket alerta uma vez só.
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
import { aplicarNumeros, nomeDaMesa } from "./mesas";
import { numerosGravados } from "./mesas-numeros";

/** Primeira repetição 10 s depois da oferta; depois dobra, até 5 minutos entre uma e outra. */
export const REPETIR_DEPOIS_S = 10;
export const REPETIR_NO_MAXIMO_A_CADA_S = 300;
/** Ofertas por ticket, contando a primeira (10+20+40+80+160+300+300 s: uns 15 minutos). */
export const OFERTAS_NO_MAXIMO = 8;
/** Sem confirmação de nenhuma tela 30 s depois de criado: alerta (RC-01 meta: chegar em 3 s). */
export const ALERTAR_DEPOIS_S = 30;
/** No máximo um alerta novo por unidade nesse intervalo; os atrasados de depois entram nele. */
export const ALERTA_NO_MAXIMO_A_CADA_MIN = 5;
/** Ticket ou evento mais velho que isso não é mais entregue, repetido nem mostrado (o turno acabou). */
export const JANELA_HORAS = 12;
/** Erros seguidos de um evento antes de desistir e avisar. */
export const FALHAS_NO_MAXIMO = 5;
/** Canal do aviso em tempo real às telas (a E14 escuta). */
export const CANAL_DAS_TELAS = "producao_ticket";

const CONSUMIDOR = "producao";
/** O consumidor da outbox que leva os tickets às telas (a saúde da operação procura o mesmo; operacao.ts). */
export const CONSUMIDOR_DA_PRODUCAO = CONSUMIDOR;
const LOTE = 200;
const CARGOS_DO_ALERTA = ["supervisor", "gerente_geral", "gerente"] as const;
export const TIPO_DO_ALERTA = "producao.ticket_nao_recebido";
export const TIPO_DA_DESISTENCIA = "producao.entrega_falhou";

const quando = (agora: Date | undefined) => agora?.toISOString() ?? null;

/**
 * Trata os eventos de ticket ainda não tratados (das últimas 12 horas), do mais antigo para o mais novo,
 * um por transação: um evento com problema não segura os outros.
 */
export async function entregarOutbox(
  db: Banco,
  opcoes: { agora?: Date; limite?: number } = {},
): Promise<{ entregues: number; falhas: number; desistidos: number }> {
  const agora = quando(opcoes.agora);
  const limite = Math.min(opcoes.limite ?? LOTE, LOTE);
  const r = { entregues: 0, falhas: 0, desistidos: 0 };
  const pular: string[] = [];
  for (let i = 0; i < limite; i++) {
    let achou = false as boolean;
    let evento = null as { id: string; pedidoId: number | null } | null;
    try {
      await db.transaction().execute(async (trx) => {
        const e = await sql<{ id: string; agregado_id: string; pedido_id: string | null }>`
          SELECT e.id::text AS id, e.agregado_id, e.dados->>'pedidoId' AS pedido_id FROM outbox_evento e
          WHERE e.tipo = 'producao.ticket_criado'
            AND e.criado_em > coalesce(${agora}::timestamptz, now()) - make_interval(hours => ${JANELA_HORAS})
            -- Subconsulta por linha (e não NOT EXISTS): o banco usa os índices em vez de ler toda a
            -- outbox_tratado, que só cresce (medido: 5 ms com 200 mil eventos antigos e 3 mil do dia).
            AND (SELECT 1 FROM outbox_tratado t WHERE t.consumidor = ${CONSUMIDOR} AND t.evento_id = e.id LIMIT 1) IS NULL
            AND NOT (e.id = ANY(${pular}::bigint[]))
            -- Depois de um erro, espera 2, 4, 8, 16 s antes de tentar de novo (erro passageiro passa).
            AND coalesce((SELECT max(f.em) + make_interval(secs => 2 ^ count(*)) FROM outbox_falha f
                          WHERE f.consumidor = ${CONSUMIDOR} AND f.evento_id = e.id), '-infinity')
                <= coalesce(${agora}::timestamptz, now())
          ORDER BY e.criado_em, e.id LIMIT 1
          FOR UPDATE OF e SKIP LOCKED`.execute(trx);
        const ev = e.rows[0];
        if (!ev) return;
        achou = true;
        evento = { id: ev.id, pedidoId: ev.pedido_id && /^\d{1,9}$/.test(ev.pedido_id) ? Number(ev.pedido_id) : null };
        // Reserva o evento: se outro worker já o tratou (entre a leitura e a trava), não faz nada.
        const reservado = await sql`
          INSERT INTO outbox_tratado (consumidor, evento_id, em, resultado)
          VALUES (${CONSUMIDOR}, ${ev.id}::bigint, coalesce(${agora}::timestamptz, clock_timestamp()), 'entregue')
          ON CONFLICT (consumidor, evento_id) DO NOTHING RETURNING evento_id`.execute(trx);
        if (reservado.rows.length === 0) return;
        await oferecer(trx, Number(ev.agregado_id), agora);
        r.entregues++;
      });
    } catch (erro) {
      if (evento === null) throw erro; // nem achou o evento (banco fora?): o worker registra e tenta de novo
      r.falhas++;
      pular.push(evento.id);
      if (await registrarFalha(db, evento, erro, agora)) r.desistidos++;
      continue;
    }
    if (!achou) break;
  }
  return r;
}

/** Guarda o erro; no 5º, desiste do evento e avisa o supervisor. Devolve se desistiu agora. */
async function registrarFalha(db: Banco, evento: { id: string; pedidoId: number | null }, erro: unknown, agora: string | null): Promise<boolean> {
  const texto = (erro instanceof Error ? erro.message : String(erro)).slice(0, 500);
  return db.transaction().execute(async (trx) => {
    await sql`INSERT INTO outbox_falha (consumidor, evento_id, em, erro)
      VALUES (${CONSUMIDOR}, ${evento.id}::bigint, coalesce(${agora}::timestamptz, clock_timestamp()), ${texto})`.execute(trx);
    const n = await sql<{ n: number }>`SELECT count(*)::int AS n FROM outbox_falha WHERE consumidor = ${CONSUMIDOR} AND evento_id = ${evento.id}::bigint`.execute(trx);
    if (n.rows[0]!.n < FALHAS_NO_MAXIMO) return false;
    const desistiu = await sql`
      INSERT INTO outbox_tratado (consumidor, evento_id, em, resultado)
      VALUES (${CONSUMIDOR}, ${evento.id}::bigint, coalesce(${agora}::timestamptz, clock_timestamp()), 'falhou')
      ON CONFLICT (consumidor, evento_id) DO NOTHING RETURNING evento_id`.execute(trx);
    if (desistiu.rows.length === 0) return false;
    const u = evento.pedidoId === null ? undefined : await sql<{ unidade_id: number }>`SELECT unidade_id FROM pedido WHERE id = ${evento.pedidoId}`.execute(trx);
    const unidadeId = u?.rows[0]?.unidade_id;
    if (unidadeId !== undefined)
      await criarAviso(trx, {
        unidadeId,
        paraCargos: CARGOS_DO_ALERTA,
        tipo: TIPO_DA_DESISTENCIA,
        prioridade: "urgente",
        texto: `O pedido ${evento.pedidoId} não pôde ser mandado à tela da produção (${FALHAS_NO_MAXIMO} tentativas com erro). Avise a cozinha de viva voz e chame o suporte.`,
        dados: { eventoId: evento.id, pedidoId: evento.pedidoId },
      });
    return true;
  });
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

type PedidoDoTicket = { tipo_pedido: string; mesa: string | null };
type Vencido = PedidoDoTicket & { id: number; unidade_id: number; pedido_id: number; repetir: boolean; alertar: boolean; tipo: string };

/** O nome da mesa como na comanda e na produção (com o número escolhido pela casa), nunca o código guardado ("m7"). */
async function rotulador(db: Banco, unidadeId: number): Promise<(p: PedidoDoTicket) => string> {
  const mesas = new Map(aplicarNumeros(await numerosGravados(db, unidadeId)).map((m) => [m.codigo, nomeDaMesa(m)]));
  return (p) => (p.tipo_pedido === "mesa" ? (mesas.get(p.mesa ?? "") ?? "Mesa") : p.tipo_pedido === "balcao" ? "Balcão" : "Retirada");
}

/**
 * Tickets recentes que nenhuma tela confirmou: repete os que já esperaram o intervalo e alerta os que
 * passaram do prazo. A consulta já traz só os vencidos (de todas as unidades), em lotes até acabar.
 * Uma execução por vez (trava); duas juntas não repetem nem alertam em dobro.
 */
export async function repetirEAlertar(db: Banco, opcoes: { agora?: Date } = {}): Promise<{ repetidos: number; alertados: number }> {
  const agora = quando(opcoes.agora);
  const total = { repetidos: 0, alertados: 0 };
  for (let volta = 0; volta < 20; volta++) {
    const lote = await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext('producao:repetir_entregas'))`.execute(trx);
      const r = await sql<Vencido>`
        WITH agora AS (SELECT coalesce(${agora}::timestamptz, now()) AS t),
        pendentes AS (
          SELECT t.id, p.unidade_id, t.criado_em,
            (SELECT max(e.tentativa) FROM producao_ticket_envio e WHERE e.ticket_id = t.id) AS ofertas,
            (SELECT max(e.em) FROM producao_ticket_envio e WHERE e.ticket_id = t.id) AS ultima,
            EXISTS (SELECT 1 FROM producao_ticket_alerta a WHERE a.ticket_id = t.id) AS alertado,
            p.id AS pedido_id, p.tipo AS tipo_pedido, p.mesa,
            tp.nome AS tipo
          FROM producao_ticket t
          JOIN pedido_rodada ro ON ro.id = t.rodada_id
          JOIN pedido p ON p.id = ro.pedido_id
          JOIN tipo_producao tp ON tp.id = t.tipo_producao_id
          WHERE t.criado_em > (SELECT t FROM agora) - make_interval(hours => ${JANELA_HORAS})
            AND NOT EXISTS (SELECT 1 FROM producao_ticket_recebido rc WHERE rc.ticket_id = t.id)
        ), marcados AS (
          SELECT *,
            (ofertas IS NOT NULL AND ofertas < ${OFERTAS_NO_MAXIMO}
              AND ultima + make_interval(secs => least(${REPETIR_DEPOIS_S} * 2 ^ (ofertas - 1), ${REPETIR_NO_MAXIMO_A_CADA_S})) <= (SELECT t FROM agora)) AS repetir,
            (NOT alertado AND criado_em <= (SELECT t FROM agora) - make_interval(secs => ${ALERTAR_DEPOIS_S})) AS alertar
          FROM pendentes
        )
        SELECT id, unidade_id, repetir, alertar, pedido_id, tipo_pedido, mesa, tipo FROM marcados WHERE repetir OR alertar
        ORDER BY id LIMIT ${LOTE}`.execute(trx);
      let repetidos = 0;
      for (const p of r.rows)
        if (p.repetir) {
          await oferecer(trx, p.id, agora);
          repetidos++;
        }
      const atrasados = r.rows.filter((p) => p.alertar);
      const porUnidade = new Map<number, Vencido[]>();
      for (const p of atrasados) porUnidade.set(p.unidade_id, [...(porUnidade.get(p.unidade_id) ?? []), p]);
      for (const [unidadeId, lista] of porUnidade) {
        const avisoId = (await alertaRecente(trx, unidadeId, agora)) ?? (await novoAlerta(trx, unidadeId, lista));
        for (const p of lista)
          await sql`INSERT INTO producao_ticket_alerta (ticket_id, aviso_id, em)
            VALUES (${p.id}, ${avisoId}::bigint, coalesce(${agora}::timestamptz, clock_timestamp()))`.execute(trx);
      }
      return { repetidos, alertados: atrasados.length, cheio: r.rows.length === LOTE };
    });
    total.repetidos += lote.repetidos;
    total.alertados += lote.alertados;
    if (!lote.cheio) break;
  }
  return total;
}

/** Alerta da unidade criado nos últimos 5 minutos e ainda não visto: os atrasados novos entram nele. */
async function alertaRecente(trx: Banco, unidadeId: number, agora: string | null): Promise<string | null> {
  const r = await sql<{ id: string }>`
    SELECT a.id::text AS id FROM aviso a
    WHERE a.unidade_id = ${unidadeId} AND a.tipo = ${TIPO_DO_ALERTA} AND a.natureza = 'operacional'
      -- Já visto por alguém: o problema novo merece aviso novo.
      AND NOT EXISTS (SELECT 1 FROM aviso_destino d WHERE d.aviso_id = a.id AND d.visto_em IS NOT NULL)
      AND a.criado_em > coalesce(${agora}::timestamptz, now()) - make_interval(mins => ${ALERTA_NO_MAXIMO_A_CADA_MIN})
    ORDER BY a.id DESC LIMIT 1`.execute(trx);
  return r.rows[0]?.id ?? null;
}

async function novoAlerta(trx: Banco, unidadeId: number, lista: Vencido[]): Promise<string> {
  const rotulo = await rotulador(trx, unidadeId);
  const nomes = lista.slice(0, 5).map((p) => `${rotulo(p)} (pedido ${p.pedido_id}), ${p.tipo}`);
  const resto = lista.length > 5 ? ` e mais ${lista.length - 5}` : "";
  return criarAviso(trx, {
    unidadeId,
    paraCargos: CARGOS_DO_ALERTA,
    tipo: TIPO_DO_ALERTA,
    prioridade: "urgente",
    texto:
      `${lista.length === 1 ? "Um pedido não chegou" : `${lista.length} pedidos não chegaram`} à tela da produção em ${ALERTAR_DEPOIS_S} segundos: ` +
      `${nomes.join("; ")}${resto}. Confira se o tablet está ligado e conectado; o sistema continua tentando.`,
    dados: { ticketIds: lista.map((p) => p.id) },
  });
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
  const rotulo = await rotulador(db, e.unidade_id);
  const r = await sql<PedidoDoTicket & {
    id: number;
    pedido_id: number;
    tipo_producao_id: number;
    tipo_producao: string;
    criado_em: Date;
    itens: { produtoId: number; quantidade: number; descricao: string }[];
  }>`
    SELECT t.id, p.id AS pedido_id, t.tipo_producao_id, tp.nome AS tipo_producao, t.criado_em,
      p.tipo AS tipo_pedido, p.mesa,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('produtoId', i.produto_id, 'quantidade', i.quantidade, 'descricao', i.descricao) ORDER BY i.id), '[]')
         FROM producao_ticket_item i WHERE i.ticket_id = t.id) AS itens
    FROM producao_ticket t
    JOIN pedido_rodada ro ON ro.id = t.rodada_id
    JOIN pedido p ON p.id = ro.pedido_id
    JOIN tipo_producao tp ON tp.id = t.tipo_producao_id
    WHERE p.unidade_id = ${e.unidade_id}
      AND t.criado_em > now() - make_interval(hours => ${JANELA_HORAS})
      AND NOT EXISTS (SELECT 1 FROM producao_ticket_recebido rc WHERE rc.ticket_id = t.id AND rc.estacao_id = ${e.id})
    ORDER BY t.id
    LIMIT ${LOTE}`.execute(db);
  return r.rows.map((t) => ({
    id: t.id,
    pedidoId: t.pedido_id,
    rotulo: rotulo(t),
    tipoProducaoId: t.tipo_producao_id,
    tipoProducao: t.tipo_producao,
    criadoEm: t.criado_em,
    itens: t.itens,
  }));
}
