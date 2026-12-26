/**
 * Entregas (E29 partes 1 e 2, decisão 0073; RC-14): a expedição no caixa, o aplicativo do motoboy e o código de confirmação.
 * Sem dinheiro (a prestação de contas é a parte 3).
 *
 * - O pedido de entrega (loja online, "receber: entrega") pronto vai ao caixa pelo atendente ("Levei ao caixa", o Entregue
 *   do aviso de pronto). Na fila do caixa ele fica "Para sair"; quem tem `motoboys.organizar` monta a saída (1 a 6
 *   pedidos) e escolhe um motoboy no turno.
 * - O motoboy (`entregas.proprias`) vê só as próprias saídas: aceita, toca Saí (a saída inteira) e, em cada pedido,
 *   Cheguei, Entregue ou Não entregue (com o motivo). O Entregue fecha o pedido (Pago, que já veio online, e Entregue).
 * - Tudo só de inserção, com quem e quando (RC-17). Cada passo uma vez só por entrega (chave única): repetir devolve o
 *   mesmo resultado. Os gatilhos do banco (migração 0099) conferem de novo a ordem dos passos e o pedido.
 * - Parte 2 (código): no Saí cada entrega ganha um código de 4 números (entregas-codigo.ts; o banco guarda só o sal e o
 *   resumo). O Entregue do motoboy exige o código, conferido pelo banco (entrega_codigo_tentar, migração 0104); 3 erros
 *   seguidos travam a entrega e avisam o caixa e o supervisor; o caixa (`entregas.liberar_codigo`) dá mais 3 tentativas ou
 *   libera a entrega sem o código depois de falar com o cliente, com o motivo. Cada toque do Entregue tem a chave sorteada
 *   pelo aparelho: o toque guardado sem sinal e reenviado conta uma vez só, com a hora do aparelho registrada.
 * - Nada aqui baixa estoque, cria ticket ou mexe no pagamento (RC-01; só o caixa marca Pago).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta, criarAviso } from "./avisos";
import { fecharPedidoNaTransacao } from "./caixa-conta";
import { criarCodigos, FORMATO_DO_CODIGO_DA_ENTREGA, resumoDoDigitado } from "./entregas-codigo";
import {
  ENTREGA_EXIGE_CODIGO,
  LIBERACOES_DO_CODIGO,
  LIMITE_POR_SAIDA,
  MOTIVOS_NAO_ENTREGUE,
  NOME_DO_MOTIVO,
  PODE_SAIR,
  TENTATIVAS_DO_CODIGO,
  TERMINOU,
  type ConfirmacaoDaEntrega,
  type EntregaDoMotoboy,
  type Expedicao,
  type ItemDaEntrega,
  type MinhasEntregas,
  type MotivoNaoEntregue,
  type MotoboyNoTurno,
  type PedidoNaExpedicao,
  type SaidaDoMotoboy,
  type SituacaoDaEntrega,
  type SituacaoNaExpedicao,
} from "./entregas-comum";
import { ErroDeRegra } from "./erros";
import { primeiroNome } from "./loja-acompanhar-comum";
import { pedidoNoTextoGravado } from "./producao-telas";
import { preverSaida, temposDosBairros } from "./entregas-rota";
import { entregasDoPedido } from "./retiradas";
import { AVISADOS_DO_OUTRO_MOTIVO, conferirRecebimento, esquemaRecebimento, gravarRecebimento, pagarNaEntregaDosPedidos, recebimentosDasEntregas } from "./entregas-na-entrega";
import { exigir, type Ator } from "./sessao";

export * from "./entregas-comum";

/** O tipo do aviso de saída nova ao motoboy (parte 4): vai também ao celular dele (Web Push), se ele ligou. */
export const AVISO_DE_SAIDA_NOVA = "entrega.saida_nova";

const MAIOR_ID = 2_147_483_647;
/** O motoboy vê as saídas em andamento e as terminadas nas últimas 12 h. */
const JANELA_DO_MOTOBOY_H = 12;
/** Os passos que encerram uma entrega. */
type Final = "entregue" | "nao_entregue" | "tirada";

function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const r = esquema.safeParse(dados);
  if (!r.success) throw new ErroDeRegra("dados_invalidos", [...new Set(r.error.issues.map((i) => i.message))].join(" "));
  return r.data;
}

async function daUnidade(db: Banco, ator: Ator | null, acao: "motoboys.organizar" | "entregas.proprias" | "entregas.liberar_codigo") {
  const quem = await exigir(db, ator, acao, { tipo: "entrega" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

/**
 * O gatilho do banco recusou (migração 0099), ou o banco desfez a transação por impasse de travas (40P01): vira um aviso
 * claro, sem detalhe técnico. O impasse não deve acontecer (todas as travas seguem a mesma ordem: pedido, saída, entrega;
 * revisão do PR 399, 2ª rodada); isto é só a rede de segurança.
 */
async function noBanco<T>(fn: () => Promise<T>, mensagem: string): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const codigo = (e as { code?: string }).code;
    if (codigo === "40P01") throw new ErroDeRegra("conflito", "Esta entrega mudou agora mesmo. Atualize a tela.");
    if ((codigo === "23505" || codigo === "23514") && /entrega/.test(String((e as Error).message))) throw new ErroDeRegra("conflito", mensagem);
    throw e;
  }
}

/**
 * Trava os pedidos ANTES de qualquer entrega ou saída (a ordem única de travas: pedido, saída, entrega; a mesma do gatilho
 * `entrega_evento_confere`). Em ordem de id, sem impasse entre duas saídas.
 */
async function travarPedidos(trx: Banco, pedidoIds: number[]): Promise<void> {
  if (pedidoIds.length) await sql`SELECT id FROM pedido WHERE id = ANY(${pedidoIds}::int[]) ORDER BY id FOR UPDATE`.execute(trx);
}

// ---------------------------------------------------------------- leitura comum

type LinhaDaEntrega = {
  id: number;
  saida_id: number;
  pedido_id: number;
  ordem: number;
  tentativa: number;
  motoboy_id: number;
  motoboy: string;
  criada_em: Date;
  aceita: Date | null;
  saiu: Date | null;
  cheguei: Date | null;
  fim_tipo: Final | null;
  fim_em: Date | null;
  motivo: MotivoNaoEntregue | null;
  observacao: string | null;
  pedido_fim: "fechado" | "cancelado" | null;
};

const LER_ENTREGA = sql`
  SELECT e.id, e.saida_id, e.pedido_id, e.ordem, e.tentativa, s.motoboy_id, u.nome AS motoboy, e.criada_em,
    (SELECT x.em FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo = 'aceita') AS aceita,
    (SELECT x.em FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo = 'saiu') AS saiu,
    (SELECT x.em FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo = 'cheguei') AS cheguei,
    f.tipo AS fim_tipo, f.em AS fim_em, f.motivo, f.observacao,
    (SELECT pf.situacao FROM pedido_fim pf WHERE pf.pedido_id = e.pedido_id) AS pedido_fim
  FROM entrega e
  JOIN entrega_saida s ON s.id = e.saida_id
  JOIN usuario u ON u.id = s.motoboy_id
  LEFT JOIN LATERAL (SELECT x.tipo, x.em, x.motivo, x.observacao FROM entrega_evento x
                     WHERE x.entrega_id = e.id AND x.tipo IN ('entregue', 'nao_entregue', 'tirada') LIMIT 1) f ON true`;

function situacaoDaEntrega(l: LinhaDaEntrega): SituacaoDaEntrega {
  if (l.fim_tipo) return l.fim_tipo;
  if (l.pedido_fim === "cancelado") return "cancelada";
  if (l.cheguei) return "cheguei";
  if (l.saiu) return "saiu";
  if (l.aceita) return "aceita";
  return "recebida";
}
const emAndamento = (l: LinhaDaEntrega) => !TERMINOU.includes(situacaoDaEntrega(l));
const textoDoMotivo = (l: Pick<LinhaDaEntrega, "motivo" | "observacao">) =>
  l.motivo ? (l.motivo === "outro" && l.observacao ? l.observacao : NOME_DO_MOTIVO[l.motivo]) : null;

/**
 * A confirmação pelo código de cada entrega (na rua): se tem código, os erros seguidos e se o caixa liberou sem código.
 * Nunca o código nem o resumo (a gestão não lê o resumo; o sal só para conferir o que o motoboy digitou).
 */
async function confirmacoesDas(db: Banco, entregaIds: number[]): Promise<Map<number, ConfirmacaoDaEntrega>> {
  const saida = new Map<number, ConfirmacaoDaEntrega>();
  if (!entregaIds.length) return saida;
  const r = await sql<{ id: number; tem: boolean; erros: number; sem_codigo: boolean }>`
    SELECT e.id, EXISTS (SELECT 1 FROM entrega_codigo c WHERE c.entrega_id = e.id) AS tem, entrega_codigo_erros_seguidos(e.id) AS erros,
      EXISTS (SELECT 1 FROM entrega_codigo_liberacao l WHERE l.entrega_id = e.id AND l.tipo = 'sem_codigo') AS sem_codigo
    FROM entrega e WHERE e.id = ANY(${entregaIds}::int[])`.execute(db);
  for (const x of r.rows) {
    const restam = Math.max(0, TENTATIVAS_DO_CODIGO - x.erros);
    const situacao: ConfirmacaoDaEntrega["situacao"] = x.sem_codigo ? "sem_codigo" : !x.tem ? "indisponivel" : restam === 0 ? "travado" : "pedir";
    saida.set(x.id, { situacao, restam });
  }
  return saida;
}

/** Os itens de cada pedido (o que vale: tirado do pedido não aparece), para conferir a sacola. */
async function itensDosPedidos(db: Banco, pedidoIds: number[]): Promise<Map<number, ItemDaEntrega[]>> {
  const saida = new Map<number, ItemDaEntrega[]>();
  if (!pedidoIds.length) return saida;
  const r = await sql<{ pedido_id: number; nome: string; quantidade: number }>`
    SELECT r.pedido_id, pr.nome,
      (i.quantidade - coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0))::int AS quantidade
    FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto pr ON pr.id = i.produto_id
    WHERE r.pedido_id = ANY(${pedidoIds}::int[]) AND r.estado = 'enviada' AND i.removido_em IS NULL
    ORDER BY i.id`.execute(db);
  for (const l of r.rows) if (l.quantidade > 0) saida.set(l.pedido_id, [...(saida.get(l.pedido_id) ?? []), { descricao: l.nome, quantidade: l.quantidade }]);
  return saida;
}

type PedidoDeEntrega = { id: number; nome: string | null; feito_em: Date; bairro: string; bairro_id: number | null };

/**
 * Os pedidos de entrega da unidade já confirmados (algo foi para a cozinha) e não terminados, de qualquer dia: o que voltou
 * ou nunca saiu não some da fila com o tempo (revisão do PR 399, B2). Termina com o fechamento ou o cancelamento.
 */
async function pedidosDeEntrega(db: Banco, unidadeId: number, pedidoIds?: number[]): Promise<PedidoDeEntrega[]> {
  const r = await sql<PedidoDeEntrega>`
    SELECT p.id, p.nome, o.criado_em AS feito_em, o.bairro_id,
      coalesce((SELECT v.nome FROM loja_online_bairro_versao v WHERE v.bairro_id = o.bairro_id AND v.em <= o.criado_em ORDER BY v.id DESC LIMIT 1),
               (SELECT v.nome FROM loja_online_bairro_versao v WHERE v.bairro_id = o.bairro_id ORDER BY v.id DESC LIMIT 1)) AS bairro
    ${
      // Sem ids (a fila, que pergunta a cada 5 s): só a lista dos abertos, mantida pelo banco (B2 da 2ª rodada), pelo índice da
      // unidade. Com ids (montar a saída): direto pelos ids.
      pedidoIds
        ? sql`FROM loja_pedido o JOIN pedido p ON p.id = o.pedido_id WHERE p.id = ANY(${pedidoIds}::int[])`
        : sql`FROM entrega_pedido_aberto a JOIN loja_pedido o ON o.pedido_id = a.pedido_id JOIN pedido p ON p.id = a.pedido_id WHERE a.unidade_id = ${unidadeId}`
    }
      AND o.receber = 'entrega' AND p.unidade_id = ${unidadeId}
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)
      AND EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = p.id AND r.estado = 'enviada')
    ORDER BY o.criado_em, p.id`.execute(db);
  return r.rows;
}

/**
 * Onde está a sacola de cada pedido (sem motoboy): `para_sair` quando cada rodada com item foi trazida ao caixa (o
 * Entregue do atendente) ou não passa pela produção (bebida da geladeira); `pronto_para_buscar` com um aviso de pronto
 * valendo que ninguém trouxe; senão, `na_cozinha`.
 */
async function ondeEstaASacola(db: Banco, pedidoIds: number[]): Promise<Map<number, { situacao: SituacaoNaExpedicao; desde: Date | null }>> {
  const saida = new Map<number, { situacao: SituacaoNaExpedicao; desde: Date | null }>();
  if (!pedidoIds.length) return saida;
  const rodadas = await sql<{ pedido_id: number; rodada_id: number; producao: boolean }>`
    SELECT r.pedido_id, r.id AS rodada_id,
      EXISTS (SELECT 1 FROM producao_ticket t JOIN producao_ticket_item ti ON ti.ticket_id = t.id JOIN pedido_item pi ON pi.id = ti.pedido_item_id
              WHERE t.rodada_id = r.id
                AND coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = pi.id), 0) < pi.quantidade) AS producao
    FROM pedido_rodada r
    WHERE r.pedido_id = ANY(${pedidoIds}::int[]) AND r.estado = 'enviada'
      AND EXISTS (SELECT 1 FROM pedido_item i WHERE i.rodada_id = r.id AND i.unitario_centavos IS NOT NULL
                    AND i.quantidade > coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0))`.execute(db);
  const avisos = await sql<{ pedido_id: number; criada_em: Date }>`
    SELECT rt.pedido_id, min(rt.criada_em) AS criada_em FROM retirada rt
    WHERE rt.pedido_id = ANY(${pedidoIds}::int[])
      AND NOT EXISTS (SELECT 1 FROM retirada_evento d WHERE d.retirada_id = rt.id AND d.tipo IN ('desfeito', 'entregue'))
    GROUP BY rt.pedido_id`.execute(db);
  const avisoDe = new Map(avisos.rows.map((a) => [a.pedido_id, a.criada_em]));
  for (const id of pedidoIds) {
    const minhas = rodadas.rows.filter((r) => r.pedido_id === id);
    const entregas = await entregasDoPedido(db, id);
    const naoTrazidas = minhas.filter((r) => r.producao && !entregas.get(r.rodada_id)?.entregue);
    if (!naoTrazidas.length) {
      const ultima = minhas.map((r) => entregas.get(r.rodada_id)?.entregueEm).filter((x): x is string => !!x).sort().at(-1);
      saida.set(id, { situacao: "para_sair", desde: ultima ? new Date(ultima) : null });
    } else if (avisoDe.has(id)) saida.set(id, { situacao: "pronto_para_buscar", desde: avisoDe.get(id)! });
    else saida.set(id, { situacao: "na_cozinha", desde: null });
  }
  return saida;
}

/** As entregas dos pedidos, a mais nova (maior tentativa) de cada um. */
async function ultimaEntregaDe(db: Banco, pedidoIds: number[]): Promise<Map<number, LinhaDaEntrega & { tentativas: number }>> {
  const saida = new Map<number, LinhaDaEntrega & { tentativas: number }>();
  if (!pedidoIds.length) return saida;
  const r = await sql<LinhaDaEntrega>`${LER_ENTREGA} WHERE e.pedido_id = ANY(${pedidoIds}::int[]) ORDER BY e.tentativa DESC`.execute(db);
  // Tentativas: as vezes que o pedido saiu para a rua (a tirada antes do Saí não conta).
  for (const l of r.rows) if (!saida.has(l.pedido_id)) saida.set(l.pedido_id, { ...l, tentativas: r.rows.filter((x) => x.pedido_id === l.pedido_id && x.saiu).length });
  return saida;
}

/** A situação de cada pedido na expedição. */
async function situacaoDosPedidos(db: Banco, pedidos: PedidoDeEntrega[]) {
  const ids = pedidos.map((p) => p.id);
  const [entregas, sacolas] = await Promise.all([ultimaEntregaDe(db, ids), ondeEstaASacola(db, ids)]);
  return new Map(
    pedidos.map((p) => {
      const e = entregas.get(p.id);
      const sacola = sacolas.get(p.id)!;
      let situacao: SituacaoNaExpedicao = sacola.situacao;
      let desde: Date = sacola.desde ?? p.feito_em;
      if (e && emAndamento(e)) {
        situacao = e.saiu ? "na_rua" : "com_motoboy";
        desde = e.saiu ?? e.criada_em;
      } else if (e && e.fim_tipo === "entregue") {
        // Entregue e ainda aberto: a conta não está quitada (M2). Não sai de novo.
        situacao = "entregue_falta_fechar";
        desde = e.fim_em!;
      } else if (e && e.fim_tipo === "nao_entregue") {
        situacao = "voltou";
        desde = e.fim_em!;
      } else if (e && e.fim_tipo === "tirada") {
        // Tirada antes do Saí: a sacola continua no caixa.
        situacao = sacola.situacao === "na_cozinha" ? "para_sair" : sacola.situacao;
        if (situacao === "para_sair") desde = e.fim_em!;
      }
      return [p.id, { situacao, desde, entrega: e ?? null }] as const;
    }),
  );
}

// ---------------------------------------------------------------- o caixa: a fila e os motoboys

/** Os motoboys da unidade no turno agora: entraram com o cargo Motoboy (sessão valendo) e estão dentro do turno. */
async function motoboysNoTurno(db: Banco, unidadeId: number, usuarioId?: number): Promise<{ id: number; nome: string }[]> {
  const r = await sql<{ id: number; nome: string }>`
    SELECT u.id, u.nome FROM usuario u
    WHERE u.ativo
      ${usuarioId !== undefined ? sql`AND u.id = ${usuarioId}` : sql``}
      AND EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.perfil_codigo = 'motoboy' AND p.unidade_id = ${unidadeId} AND p.removido_em IS NULL)
      AND EXISTS (SELECT 1 FROM sessao s WHERE s.usuario_id = u.id AND s.revogada_em IS NULL AND s.expira_em > now()
                    AND s.cargo_ativo = 'motoboy' AND pessoa_no_turno(${unidadeId}, s.criada_em, s.turno_ate, now()))
    ORDER BY u.nome, u.id`.execute(db);
  return r.rows;
}

/** Por quanto tempo depois do Saí a última saída de um motoboy ainda conta para a volta estimada. */
const VOLTA_OLHA_H = 6;

/**
 * A volta estimada de cada motoboy (parte 4; RC-14, sugestão 2): a última saída dele que já saiu (nas últimas `VOLTA_OLHA_H`
 * horas), pela conta das paradas (entregas-rota-comum.ts). Só entra quem está na rua ou voltando (a volta ainda não passou);
 * `voltaEm` nulo: um bairro da saída está sem tempo.
 */
async function voltasDosMotoboys(db: Banco, unidadeId: number, motoboyIds: number[], agora: Date): Promise<Map<number, { voltaEm: Date | null }>> {
  const saida = new Map<number, { voltaEm: Date | null }>();
  if (!motoboyIds.length) return saida;
  const ultimas = (
    await sql<{ motoboy_id: number; saida_id: number }>`
      SELECT DISTINCT ON (s.motoboy_id) s.motoboy_id, s.id AS saida_id
      FROM entrega_saida s
      WHERE s.unidade_id = ${unidadeId} AND s.motoboy_id = ANY(${motoboyIds}::int[]) AND s.criada_em > now() - make_interval(hours => ${VOLTA_OLHA_H})
        AND EXISTS (SELECT 1 FROM entrega e JOIN entrega_evento x ON x.entrega_id = e.id AND x.tipo = 'saiu' WHERE e.saida_id = s.id)
      ORDER BY s.motoboy_id, s.id DESC`.execute(db)
  ).rows;
  for (const u of ultimas) {
    const conta = await preverSaida(db, unidadeId, u.saida_id, agora);
    const andando = conta.linhas.some((l) => l.saiu && !l.fim && !l.cancelado);
    if (!andando && (conta.voltaEm === null || conta.voltaEm <= agora.getTime())) continue;
    saida.set(u.motoboy_id, { voltaEm: conta.voltaEm !== null ? new Date(conta.voltaEm) : null });
  }
  return saida;
}

/** A tela Motoboys do caixa: a fila de expedição e os motoboys no turno. */
export async function verExpedicao(db: Banco, ator: Ator | null): Promise<Expedicao> {
  const quem = await daUnidade(db, ator, "motoboys.organizar");
  const agora = (await sql<{ agora: Date }>`SELECT now() AS agora`.execute(db)).rows[0]!.agora;
  const pedidos = await pedidosDeEntrega(db, quem.unidadeId);
  const [situacoes, itens, motoboys, naEntrega] = await Promise.all([
    situacaoDosPedidos(db, pedidos),
    itensDosPedidos(db, pedidos.map((p) => p.id)),
    motoboysNoTurno(db, quem.unidadeId),
    pagarNaEntregaDosPedidos(db, pedidos.map((p) => p.id)),
  ]);
  const naRua = [...situacoes.values()].filter((x) => x.situacao === "na_rua" && x.entrega).map((x) => x.entrega!.id);
  const [confirmacoes, tempos, voltas] = await Promise.all([
    confirmacoesDas(db, naRua),
    // Parte 4 (ideia nº 23): o tempo de cada bairro (real ou cadastrado) e a volta estimada de cada motoboy.
    temposDosBairros(db, quem.unidadeId, pedidos.map((p) => p.bairro_id)),
    voltasDosMotoboys(db, quem.unidadeId, motoboys.map((m) => m.id), agora),
  ]);
  const lista: PedidoNaExpedicao[] = pedidos.map((p) => {
    const s = situacoes.get(p.id)!;
    const e = s.entrega;
    const ativa = e && emAndamento(e) ? e : null;
    return {
      pedidoId: p.id,
      rotulo: `Entrega: ${primeiroNome(p.nome) ?? p.id}`,
      bairro: p.bairro,
      bairroId: p.bairro_id,
      tempo: p.bairro_id !== null ? (tempos.get(p.bairro_id) ?? null) : null,
      itens: itens.get(p.id) ?? [],
      situacao: s.situacao,
      desde: s.desde.toISOString(),
      feitoEm: p.feito_em.toISOString(),
      motoboy: ativa?.motoboy ?? (s.situacao === "voltou" || s.situacao === "entregue_falta_fechar" ? (e?.motoboy ?? null) : null),
      entregaId: ativa?.id ?? null,
      motivo: s.situacao === "voltou" && e ? textoDoMotivo(e) : null,
      tentativas: e?.tentativas ?? 0,
      confirmacao: s.situacao === "na_rua" && e ? (confirmacoes.get(e.id) ?? null) : null,
      naEntrega: naEntrega.get(p.id) ?? null,
    };
  });
  // Os que estão com cada motoboy agora (atribuídos ou na rua) e desde quando ele está na rua: das entregas em andamento dos
  // pedidos abertos, já lidas acima (uma entrega em andamento é sempre de um pedido aberto; B2 da 2ª rodada).
  const comEles: { motoboy_id: number; com_ele: number; na_rua_desde: Date | null }[] = [];
  for (const { entrega: e } of situacoes.values()) {
    if (!e || !emAndamento(e)) continue;
    const c = comEles.find((x) => x.motoboy_id === e.motoboy_id) ?? comEles[comEles.push({ motoboy_id: e.motoboy_id, com_ele: 0, na_rua_desde: null }) - 1]!;
    c.com_ele++;
    if (e.saiu && (!c.na_rua_desde || e.saiu < c.na_rua_desde)) c.na_rua_desde = e.saiu;
  }
  const deles = new Map(comEles.map((c) => [c.motoboy_id, c]));
  const noTurno: MotoboyNoTurno[] = motoboys.map((m) => {
    const v = voltas.get(m.id);
    return {
      usuarioId: m.id,
      nome: m.nome,
      comEle: deles.get(m.id)?.com_ele ?? 0,
      naRuaDesde: deles.get(m.id)?.na_rua_desde?.toISOString() ?? null,
      voltaEm: v?.voltaEm ? v.voltaEm.toISOString() : null,
      voltaSemPrevisao: v ? v.voltaEm === null : false,
    };
  });
  return { agora: agora.toISOString(), pedidos: lista, motoboys: noTurno, limitePorSaida: LIMITE_POR_SAIDA };
}

const esquemaSaida = z
  .object({
    motoboyId: z.number({ error: "Escolha o motoboy." }).int().positive().max(MAIOR_ID),
    pedidoIds: z
      .array(z.number({ error: "Pedido inválido." }).int().positive().max(MAIOR_ID), { error: "Escolha os pedidos." })
      .min(1, "Escolha ao menos um pedido.")
      .max(LIMITE_POR_SAIDA, `No máximo ${LIMITE_POR_SAIDA} pedidos numa saída.`)
      .refine((l) => new Set(l).size === l.length, "O mesmo pedido apareceu duas vezes."),
  })
  .strict();

/**
 * Montar a saída: os pedidos (na ordem escolhida) para um motoboy no turno. Só pedidos "Para sair" ou que voltaram. Dois
 * caixas ao mesmo tempo com o mesmo pedido: as linhas dos pedidos ficam travadas (na ordem do id, sem impasse) e o segundo
 * ouve com quem o pedido já está; nada dele é gravado.
 */
export async function montarSaida(db: Banco, ator: Ator | null, dados: unknown): Promise<{ saidaId: number }> {
  const quem = await daUnidade(db, ator, "motoboys.organizar");
  const d = validar(esquemaSaida, dados);
  return noBanco(() => db.transaction().execute(async (trx) => {
    // Dentro da transação (revisão do PR 399, B5): a conferência e a gravação na mesma leitura do banco.
    if (!(await motoboysNoTurno(trx, quem.unidadeId, d.motoboyId)).length)
      throw new ErroDeRegra("conflito", "Este motoboy não está no turno: ele precisa entrar no aplicativo com o cargo Motoboy.");
    const travados = (await sql<{ id: number; unidade_id: number }>`SELECT id, unidade_id FROM pedido WHERE id = ANY(${d.pedidoIds}::int[]) ORDER BY id FOR UPDATE`.execute(trx)).rows;
    if (travados.length !== d.pedidoIds.length || travados.some((p) => p.unidade_id !== quem.unidadeId)) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
    const pedidos = await pedidosDeEntrega(trx, quem.unidadeId, d.pedidoIds);
    if (pedidos.length !== d.pedidoIds.length) throw new ErroDeRegra("conflito", "Um dos pedidos não é de entrega ou já terminou.");
    const situacoes = await situacaoDosPedidos(trx, pedidos);
    for (const p of pedidos) {
      const s = situacoes.get(p.id)!;
      const rotulo = primeiroNome(p.nome) ?? `pedido ${p.id}`;
      if (s.situacao === "entregue_falta_fechar") throw new ErroDeRegra("conflito", `O pedido de ${rotulo} já foi entregue por ${s.entrega?.motoboy ?? "um motoboy"}: falta o caixa marcar Pago.`);
      if (s.situacao === "com_motoboy" || s.situacao === "na_rua") throw new ErroDeRegra("conflito", `O pedido de ${rotulo} já está com ${s.entrega?.motoboy ?? "outro motoboy"}.`);
      if (!PODE_SAIR.includes(s.situacao)) throw new ErroDeRegra("conflito", `O pedido de ${rotulo} ainda não chegou ao caixa.`);
    }
    return noBanco(async () => {
      const saidaId = (
        await sql<{ id: number }>`INSERT INTO entrega_saida (unidade_id, motoboy_id, criada_por) VALUES (${quem.unidadeId}, ${d.motoboyId}, ${quem.usuarioId}) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      for (const [i, pedidoId] of d.pedidoIds.entries()) {
        const anteriores = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega WHERE pedido_id = ${pedidoId}`.execute(trx)).rows[0]!.n;
        await sql`INSERT INTO entrega (saida_id, pedido_id, ordem, tentativa) VALUES (${saidaId}, ${pedidoId}, ${i + 1}, ${anteriores + 1})`.execute(trx);
      }
      // Parte 4 (RC-18, "entrega atribuída"): o aviso ao motoboy na central e no celular dele, mesmo com a tela apagada (o
      // worker manda pelo Web Push a quem ligou "Avisar neste celular"; equipe-avisos-envio.ts). Na mesma transação: sem
      // saída, sem aviso; uma saída, um aviso. Sem nome de cliente nem endereço (aparece na tela bloqueada).
      const n = d.pedidoIds.length;
      await criarAviso(trx, {
        unidadeId: quem.unidadeId,
        paraCargos: ["motoboy"],
        paraUsuarioId: d.motoboyId,
        tipo: AVISO_DE_SAIDA_NOVA,
        prioridade: "urgente",
        texto: `Saída nova: ${n} ${n === 1 ? "entrega" : "entregas"}. Abra Minhas entregas e toque em Aceitar a saída.`,
        dados: { saidaId },
      });
      return { saidaId };
    }, "Um dos pedidos já está com outro motoboy. Atualize a tela.");
  }), "Um dos pedidos já está com outro motoboy. Atualize a tela.");
}

const esquemaEntrega = z.object({ entregaId: z.number({ error: "Entrega inválida." }).int().positive().max(MAIOR_ID) }).strict();

/** Tirar do motoboy (o caixa), só antes do Saí: o pedido volta para "Para sair". Repetir não muda nada. */
export async function tirarDoMotoboy(db: Banco, ator: Ator | null, dados: unknown): Promise<{ entregaId: number }> {
  const quem = await daUnidade(db, ator, "motoboys.organizar");
  const d = validar(esquemaEntrega, dados);
  return noBanco(() => db.transaction().execute(async (trx) => {
    // O pedido antes da entrega (a ordem única de travas; revisão do PR 399, 2ª rodada).
    const dono = (await sql<{ pedido_id: number }>`
      SELECT e.pedido_id FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id WHERE e.id = ${d.entregaId} AND s.unidade_id = ${quem.unidadeId}`.execute(trx)).rows[0];
    if (!dono) throw new ErroDeRegra("nao_encontrado", "Entrega não encontrada.");
    await travarPedidos(trx, [dono.pedido_id]);
    const e = await travarEntrega(trx, d.entregaId, { unidadeId: quem.unidadeId });
    if (e.fim_tipo === "tirada") return { entregaId: e.id };
    if (e.fim_tipo || e.pedido_fim) throw new ErroDeRegra("conflito", "Esta entrega já terminou.");
    if (e.saiu) throw new ErroDeRegra("conflito", `${e.motoboy} já saiu com este pedido: só ele encerra a entrega.`);
    await noBanco(() => sql`INSERT INTO entrega_evento (entrega_id, tipo, por) VALUES (${e.id}, 'tirada', ${quem.usuarioId})`.execute(trx), "Esta entrega mudou. Atualize a tela.");
    return { entregaId: e.id };
  }), "Esta entrega mudou. Atualize a tela.");
}

/** Trava a entrega (a mesma trava do gatilho do banco) e a lê. De outra unidade ou de outro motoboy: "não encontrada". */
async function travarEntrega(trx: Banco, entregaId: number, dono: { unidadeId: number; motoboyId?: number }): Promise<LinhaDaEntrega> {
  const ok = (await sql<{ id: number }>`
    SELECT e.id FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id
    WHERE e.id = ${entregaId} AND s.unidade_id = ${dono.unidadeId} ${dono.motoboyId !== undefined ? sql`AND s.motoboy_id = ${dono.motoboyId}` : sql``}
    FOR UPDATE OF e`.execute(trx)).rows[0];
  if (!ok) throw new ErroDeRegra("nao_encontrado", "Entrega não encontrada.");
  return (await sql<LinhaDaEntrega>`${LER_ENTREGA} WHERE e.id = ${entregaId}`.execute(trx)).rows[0]!;
}

// ---------------------------------------------------------------- o motoboy

/** Minhas entregas: só as saídas deste motoboy (em andamento e as terminadas nas últimas 12 h). */
export async function minhasEntregas(db: Banco, ator: Ator | null): Promise<MinhasEntregas> {
  const quem = await daUnidade(db, ator, "entregas.proprias");
  const agora = (await sql<{ agora: Date }>`SELECT now() AS agora`.execute(db)).rows[0]!.agora;
  // Primeiro a escolha pelos índices (as saídas criadas nas últimas 12 h e o que está na lista dos pedidos de entrega
  // abertos), depois a montagem: sem ela, a tela (que pergunta a cada 5 s) montava todas as entregas que a pessoa já fez. A
  // escolha só tira da frente o que o filtro de baixo tiraria: quem decide o que aparece continua sendo ele.
  const linhas = (
    await sql<LinhaDaEntrega & { saida_criada_em: Date }>`
      SELECT q.*, s2.criada_em AS saida_criada_em FROM (${LER_ENTREGA} WHERE s.motoboy_id = ${quem.usuarioId} AND s.unidade_id = ${quem.unidadeId}
        AND e.id IN (
          SELECT n.id FROM entrega_saida sn JOIN entrega n ON n.saida_id = sn.id
          WHERE sn.motoboy_id = ${quem.usuarioId} AND sn.criada_em > now() - make_interval(hours => ${JANELA_DO_MOTOBOY_H})
          UNION
          SELECT n.id FROM entrega_pedido_aberto a JOIN entrega n ON n.pedido_id = a.pedido_id
        )) q
      JOIN entrega_saida s2 ON s2.id = q.saida_id
      WHERE s2.criada_em > now() - make_interval(hours => ${JANELA_DO_MOTOBOY_H})
         OR (q.fim_tipo IS NULL AND q.pedido_fim IS NULL)
      ORDER BY q.saida_id DESC, q.ordem`.execute(db)
  ).rows;
  const ids = [...new Set(linhas.map((l) => l.pedido_id))];
  const durantes = linhas.filter((l) => ["saiu", "cheguei"].includes(situacaoDaEntrega(l))).map((l) => l.id);
  const [itens, contatos, confirmacoes, naEntrega, recebidos] = await Promise.all([
    itensDosPedidos(db, ids),
    ids.length
      ? sql<{ pedido_id: number; nome: string; telefone: string | null; endereco: Record<string, string | undefined> | null; bairro: string }>`
          SELECT o.pedido_id, c.nome, c.telefone, c.endereco,
            coalesce((SELECT v.nome FROM loja_online_bairro_versao v WHERE v.bairro_id = o.bairro_id AND v.em <= o.criado_em ORDER BY v.id DESC LIMIT 1),
                     (SELECT v.nome FROM loja_online_bairro_versao v WHERE v.bairro_id = o.bairro_id ORDER BY v.id DESC LIMIT 1)) AS bairro
          FROM loja_pedido o JOIN loja_pedido_contato c ON c.loja_pedido_id = o.id
          WHERE o.pedido_id = ANY(${ids}::int[])`.execute(db)
      : Promise.resolve({ rows: [] }),
    confirmacoesDas(db, durantes),
    pagarNaEntregaDosPedidos(db, ids),
    recebimentosDasEntregas(db, linhas.map((l) => l.id)),
  ]);
  const contatoDe = new Map(contatos.rows.map((c) => [c.pedido_id, c]));
  const porSaida = new Map<number, SaidaDoMotoboy>();
  for (const l of linhas) {
    const situacao = situacaoDaEntrega(l);
    const c = contatoDe.get(l.pedido_id);
    const durante = situacao === "saiu" || situacao === "cheguei";
    // Depois do fim, o mínimo: sem endereço completo nem telefone (o motoboy não precisa mais).
    const terminada = TERMINOU.includes(situacao);
    const entrega: EntregaDoMotoboy = {
      entregaId: l.id,
      ordem: l.ordem,
      situacao,
      cliente: primeiroNome(c?.nome ?? null) ?? "Cliente",
      itens: itens.get(l.pedido_id) ?? [],
      endereco: {
        rua: terminada ? "" : (c?.endereco?.rua ?? ""),
        numero: terminada ? "" : (c?.endereco?.numero ?? ""),
        complemento: terminada ? null : (c?.endereco?.complemento ?? null),
        referencia: terminada ? null : (c?.endereco?.referencia ?? null),
        bairro: c?.bairro ?? "",
      },
      aReceberCentavos: naEntrega.get(l.pedido_id)?.valorCentavos ?? 0,
      naEntrega: naEntrega.get(l.pedido_id) ?? null,
      recebido: recebidos.get(l.id) ?? null,
      telefone: durante ? (c?.telefone ?? null) : null,
      motivo: textoDoMotivo(l),
      confirmacao: durante ? (confirmacoes.get(l.id) ?? null) : null,
      em: { aceita: l.aceita?.toISOString() ?? null, saiu: l.saiu?.toISOString() ?? null, cheguei: l.cheguei?.toISOString() ?? null, fim: l.fim_em?.toISOString() ?? null },
      previstaEm: null,
    };
    const s = porSaida.get(l.saida_id) ?? { saidaId: l.saida_id, criadaEm: l.saida_criada_em.toISOString(), situacao: "terminada" as SaidaDoMotoboy["situacao"], entregas: [], voltaEm: null };
    s.entregas.push(entrega);
    porSaida.set(l.saida_id, s);
  }
  for (const s of porSaida.values()) {
    const andando = s.entregas.filter((e) => !TERMINOU.includes(e.situacao));
    s.situacao = !andando.length ? "terminada" : andando.some((e) => e.situacao === "saiu" || e.situacao === "cheguei") ? "na_rua" : andando.every((e) => e.situacao === "aceita") ? "aceita" : "recebida";
    // Parte 4 (ideia nº 23): a previsão de cada parada e a volta, pela hora do servidor (antes do Saí, a conta conta de agora).
    if (s.situacao === "terminada") continue;
    const conta = await preverSaida(db, quem.unidadeId, s.saidaId, agora);
    const porEntrega = new Map(conta.paradas.map((p) => [p.id, p]));
    for (const e of s.entregas) {
      const p = porEntrega.get(e.entregaId);
      e.previstaEm = p && !p.terminou && p.previstaEm !== null ? new Date(p.previstaEm).toISOString() : null;
    }
    s.voltaEm = conta.voltaEm !== null ? new Date(conta.voltaEm).toISOString() : null;
  }
  // As em andamento primeiro (a mais antiga em cima); as terminadas depois (a mais nova em cima).
  const saidas = [...porSaida.values()].sort((a, b) => (a.situacao === "terminada" ? 1 : 0) - (b.situacao === "terminada" ? 1 : 0) || (a.situacao === "terminada" ? b.saidaId - a.saidaId : a.saidaId - b.saidaId));
  return { agora: agora.toISOString(), usuarioId: quem.usuarioId, saidas };
}

const esquemaSaidaDoMotoboy = z.object({ saidaId: z.number({ error: "Saída inválida." }).int().positive().max(MAIOR_ID) }).strict();

/** As entregas em andamento da saída, travadas. De outro motoboy: "não encontrada". */
async function travarSaida(trx: Banco, saidaId: number, quem: { unidadeId: number; usuarioId: number }): Promise<LinhaDaEntrega[]> {
  // A ordem única de travas (revisão do PR 399, 2ª rodada): os pedidos da saída, depois a saída, depois as entregas. Os
  // pedidos de uma saída não mudam depois de montada (só inserção).
  const pedidos = (await sql<{ pedido_id: number }>`
    SELECT e.pedido_id FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id
    WHERE e.saida_id = ${saidaId} AND s.unidade_id = ${quem.unidadeId} AND s.motoboy_id = ${quem.usuarioId}`.execute(trx)).rows.map((x) => x.pedido_id);
  if (!pedidos.length) throw new ErroDeRegra("nao_encontrado", "Saída não encontrada.");
  await travarPedidos(trx, pedidos);
  const s = (await sql<{ id: number }>`SELECT id FROM entrega_saida WHERE id = ${saidaId} AND unidade_id = ${quem.unidadeId} AND motoboy_id = ${quem.usuarioId} FOR UPDATE`.execute(trx)).rows[0];
  if (!s) throw new ErroDeRegra("nao_encontrado", "Saída não encontrada.");
  await sql`SELECT id FROM entrega WHERE saida_id = ${saidaId} ORDER BY id FOR UPDATE`.execute(trx);
  return (await sql<LinhaDaEntrega>`${LER_ENTREGA} WHERE e.saida_id = ${saidaId} ORDER BY e.ordem`.execute(trx)).rows;
}

/** Aceitar a saída inteira (um toque). Repetir não muda nada. */
export async function aceitarSaida(db: Banco, ator: Ator | null, dados: unknown): Promise<{ saidaId: number }> {
  const quem = await daUnidade(db, ator, "entregas.proprias");
  const d = validar(esquemaSaidaDoMotoboy, dados);
  return noBanco(() => db.transaction().execute(async (trx) => {
    const andando = (await travarSaida(trx, d.saidaId, quem)).filter(emAndamento);
    if (!andando.length) throw new ErroDeRegra("conflito", "Esta saída já terminou.");
    for (const e of andando.filter((x) => !x.aceita))
      await noBanco(() => sql`INSERT INTO entrega_evento (entrega_id, tipo, por) VALUES (${e.id}, 'aceita', ${quem.usuarioId})`.execute(trx), "Esta saída mudou. Atualize a tela.");
    return { saidaId: d.saidaId };
  }), "Esta saída mudou. Atualize a tela.");
}

/** "Saí": a saída inteira vai para a rua (o cliente vê "Saiu para entrega"). Precisa ter aceitado. Repetir não muda nada. */
export async function sairComASaida(db: Banco, ator: Ator | null, dados: unknown): Promise<{ saidaId: number }> {
  const quem = await daUnidade(db, ator, "entregas.proprias");
  const d = validar(esquemaSaidaDoMotoboy, dados);
  return noBanco(() => db.transaction().execute(async (trx) => {
    const andando = (await travarSaida(trx, d.saidaId, quem)).filter(emAndamento);
    if (!andando.length) throw new ErroDeRegra("conflito", "Esta saída já terminou.");
    if (andando.some((e) => !e.aceita)) throw new ErroDeRegra("conflito", "Toque em Aceitar antes de sair.");
    const saindo = andando.filter((x) => !x.saiu);
    for (const e of saindo)
      await noBanco(() => sql`INSERT INTO entrega_evento (entrega_id, tipo, por) VALUES (${e.id}, 'saiu', ${quem.usuarioId})`.execute(trx), "Esta saída mudou. Atualize a tela.");
    // O código de cada entrega nasce no mesmo toque (parte 2): o cliente o vê na página do pedido junto do "Saiu".
    await criarCodigos(trx, saindo.map((e) => e.id));
    return { saidaId: d.saidaId };
  }), "Esta saída mudou. Atualize a tela.");
}

export const PASSOS_DO_MOTOBOY = ["cheguei", "entregue", "nao_entregue"] as const;
export type PassoDoMotoboy = (typeof PASSOS_DO_MOTOBOY)[number];

const esquemaPasso = z
  .object({
    entregaId: z.number({ error: "Entrega inválida." }).int().positive().max(MAIOR_ID),
    passo: z.enum(PASSOS_DO_MOTOBOY, { error: "Passo inválido." }),
    motivo: z.enum(MOTIVOS_NAO_ENTREGUE, { error: "Escolha o motivo." }).optional(),
    observacao: z
      .string({ error: "Texto inválido." })
      .trim()
      .max(200, "No máximo 200 letras.")
      .regex(/^[^\p{Cc}]*$/u, "Texto com caractere inválido.")
      .optional()
      .transform((v) => (v ? v : undefined)),
    // Parte 2: o código que o cliente mostrou (4 números), a chave sorteada pelo aparelho a cada toque (o reenvio sem sinal
    // conta uma vez) e a hora do toque no aparelho.
    codigo: z.string({ error: "Digite os 4 números do código." }).regex(FORMATO_DO_CODIGO_DA_ENTREGA, "Digite os 4 números do código.").optional(),
    chave: z.uuid({ error: "Toque inválido. Atualize a tela." }).optional(),
    tocadoEm: z.iso.datetime({ offset: true, error: "Hora do toque inválida." }).optional(),
    // Parte 5 (pagar na entrega): no Entregue, o que o motoboy recebeu (a forma e, no dinheiro, quanto o cliente deu).
    recebimento: esquemaRecebimento.optional(),
  })
  .strict()
  .superRefine((d, c) => {
    if (d.passo === "nao_entregue" && !d.motivo) c.addIssue({ code: "custom", message: "Escolha o motivo." });
    if (d.passo !== "nao_entregue" && (d.motivo || d.observacao)) c.addIssue({ code: "custom", message: "Motivo só no Não entregue." });
    if (d.motivo === "outro" && !d.observacao) c.addIssue({ code: "custom", message: "Escreva o motivo." });
    if (d.observacao && d.motivo !== "outro") c.addIssue({ code: "custom", message: "O texto é só para o motivo Outro." });
    if (d.passo !== "entregue" && d.codigo) c.addIssue({ code: "custom", message: "O código é só no Entregue." });
    if (d.passo === "entregue" && !d.chave) c.addIssue({ code: "custom", message: "Toque inválido. Atualize a tela." });
    if (d.passo !== "entregue" && d.recebimento) c.addIssue({ code: "custom", message: "O que recebeu é só no Entregue." });
  });

export const CODIGO_TRAVADO = "Código travado: 3 erros seguidos. Ligue para o caixa: ele fala com o cliente e libera.";
const SEM_CODIGO = "Esta entrega saiu sem código. Ligue para o caixa: ele fala com o cliente e libera a entrega.";
const textoDoErrado = (restam: number) =>
  restam === 0 ? CODIGO_TRAVADO : `Código errado. ${restam === 1 ? "Resta 1 tentativa" : `Restam ${restam} tentativas`} antes de travar. Confira com o cliente.`;

type ResultadoDoPasso =
  | { tipo: "feito"; entregaId: number; situacao: SituacaoDaEntrega }
  | { tipo: "errado"; restam: number };

/** O código que o motoboy digitou, pelo banco (entrega_codigo_tentar): certo, errado (com os erros seguidos) ou travado. */
async function tentarCodigo(trx: Banco, e: LinhaDaEntrega, d: { codigo?: string; chave?: string; tocadoEm?: string }, quem: { usuarioId: number; unidadeId: number }) {
  if (!d.codigo) throw new ErroDeRegra("dados_invalidos", "Digite os 4 números do código que o cliente vê na página do pedido.");
  const resumo = await resumoDoDigitado(trx, e.id, d.codigo);
  if (!resumo) throw new ErroDeRegra("conflito", SEM_CODIGO);
  let t: { acertou: boolean; erros_seguidos: number; repetida: boolean };
  try {
    t = (
      await sql<{ acertou: boolean; erros_seguidos: number; repetida: boolean }>`
        SELECT * FROM entrega_codigo_tentar(${e.id}, ${resumo}, ${d.chave}::uuid, ${quem.usuarioId}, ${d.tocadoEm ?? null}::timestamptz)`.execute(trx)
    ).rows[0]!;
  } catch (x) {
    const msg = String((x as Error).message);
    if ((x as { code?: string }).code === "23514" && /código travado/.test(msg)) throw new ErroDeRegra("bloqueado", CODIGO_TRAVADO, { codigo: "travado", restam: 0 });
    if (/entrega/.test(msg) && ["23505", "23514"].includes(String((x as { code?: string }).code))) throw new ErroDeRegra("conflito", "Esta entrega mudou. Atualize a tela.");
    throw x;
  }
  // O 3º erro seguido (não o reenvio dele): avisa o caixa e o supervisor, uma vez.
  if (!t.acertou && !t.repetida && t.erros_seguidos === TENTATIVAS_DO_CODIGO) {
    // O aviso fica gravado: o pedido, nunca o nome de quem pediu online (LGPD; revisão do PR 493, 2ª rodada).
    const pedido = await pedidoNoTextoGravado(trx, e.pedido_id, (await sql<{ nome: string | null }>`SELECT nome FROM pedido WHERE id = ${e.pedido_id}`.execute(trx)).rows[0]?.nome ?? null);
    await criarAviso(trx, {
      unidadeId: quem.unidadeId,
      paraCargos: ["caixa", "supervisor"],
      tipo: "entrega.codigo_travado",
      prioridade: "urgente",
      texto: `Entrega do ${pedido} com ${e.motoboy}: 3 códigos errados seguidos, a entrega travou. Ligue para o cliente e libere em Motoboys.`,
      dados: { pedidoId: e.pedido_id, entregaId: e.id },
    });
  }
  return t;
}

/**
 * Cheguei, Entregue ou Não entregue, num pedido da saída. Repetir o mesmo passo devolve o mesmo resultado (sem evento
 * novo). O Entregue (parte 2) exige o código certo, conferido pelo banco, ou a liberação "sem código" do caixa; o código
 * errado fica gravado (conta para a trava) e a resposta é um erro com quantas tentativas restam. O mesmo toque (a chave)
 * reenviado devolve a mesma resposta, sem contar de novo. O Entregue fecha o pedido (Pago e Entregue); o Não entregue
 * devolve o pedido à fila do caixa com o motivo.
 */
export async function passoNaEntrega(db: Banco, ator: Ator | null, dados: unknown): Promise<{ entregaId: number; situacao: SituacaoDaEntrega }> {
  const quem = await daUnidade(db, ator, "entregas.proprias");
  const d = validar(esquemaPasso, dados);
  const r = await noBanco(() => db.transaction().execute(async (trx): Promise<ResultadoDoPasso> => {
    // O pedido travado ANTES do passo (revisão do PR 399, M1): o cancelamento do pedido online (que trava a cobrança e depois o
    // pedido) não entra entre o Entregue e o fechamento. A ordem pedido -> entrega é a mesma do gatilho do banco.
    const dono = (await sql<{ pedido_id: number }>`
      SELECT e.pedido_id FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id
      WHERE e.id = ${d.entregaId} AND s.unidade_id = ${quem.unidadeId} AND s.motoboy_id = ${quem.usuarioId}`.execute(trx)).rows[0];
    if (!dono) throw new ErroDeRegra("nao_encontrado", "Entrega não encontrada.");
    await sql`SELECT id FROM pedido WHERE id = ${dono.pedido_id} FOR UPDATE`.execute(trx);
    const e = await travarEntrega(trx, d.entregaId, { unidadeId: quem.unidadeId, motoboyId: quem.usuarioId });
    const situacao = situacaoDaEntrega(e);
    // O mesmo toque já respondido com "código errado" (reenvio sem sinal, resposta perdida): a mesma resposta.
    if (d.passo === "entregue" && d.chave) {
      const feita = (await sql<{ entrega_id: number; acertou: boolean }>`SELECT entrega_id, acertou FROM entrega_codigo_tentativa WHERE chave = ${d.chave}::uuid`.execute(trx)).rows[0];
      if (feita && feita.entrega_id !== e.id) throw new ErroDeRegra("conflito", "Toque inválido. Atualize a tela.");
      if (feita && !feita.acertou) {
        const restam = Math.max(0, TENTATIVAS_DO_CODIGO - (await sql<{ n: number }>`SELECT entrega_codigo_erros_seguidos(${e.id}) AS n`.execute(trx)).rows[0]!.n);
        return { tipo: "errado", restam };
      }
    }
    // O mesmo passo de novo (toque duplo, reenvio): nada muda. No Entregue repetido, tenta fechar de novo (se a conta ainda não
    // estava quitada no primeiro, fecha agora; repetir não fecha duas vezes).
    if (situacao === d.passo || (d.passo === "cheguei" && e.cheguei)) {
      if (situacao === "entregue") await fecharPedidoNaTransacao(trx, e.pedido_id, quem.usuarioId, "pedidos.marcar_entregue");
      return { tipo: "feito", entregaId: e.id, situacao };
    }
    if (situacao === "cancelada") throw new ErroDeRegra("conflito", "A loja cancelou este pedido: traga de volta.");
    if (TERMINOU.includes(situacao)) throw new ErroDeRegra("conflito", "Esta entrega já terminou.");
    if (!e.saiu) throw new ErroDeRegra("conflito", "Toque em Saí antes.");
    // Pagar na entrega (parte 5): o que o motoboy recebeu é conferido ANTES do código (um recebimento errado não gasta
    // tentativa). Só o registro: NÃO marca Pago (só o caixa marca, na volta).
    const recebimento = d.passo === "entregue" ? conferirRecebimento((await pagarNaEntregaDosPedidos(trx, [e.pedido_id])).get(e.pedido_id), d.recebimento) : null;
    // A conferência do código (parte 2), dentro da transação do Entregue: errado grava só a tentativa (sem o Entregue); 3 erros
    // seguidos travam. O gatilho do banco recusa o Entregue sem tentativa certa nem liberação, de qualquer jeito.
    if (d.passo === "entregue" && ENTREGA_EXIGE_CODIGO) {
      const semCodigo = (await sql`SELECT 1 FROM entrega_codigo_liberacao WHERE entrega_id = ${e.id} AND tipo = 'sem_codigo'`.execute(trx)).rows.length > 0;
      if (!semCodigo) {
        const t = await tentarCodigo(trx, e, d, quem);
        if (!t.acertou) return { tipo: "errado", restam: Math.max(0, TENTATIVAS_DO_CODIGO - t.erros_seguidos) };
      }
    }
    await noBanco(
      () =>
        sql`INSERT INTO entrega_evento (entrega_id, tipo, motivo, observacao, por)
            VALUES (${e.id}, ${d.passo}, ${d.motivo ?? null}, ${d.observacao ?? null}, ${quem.usuarioId})`.execute(trx),
      "Esta entrega mudou. Atualize a tela.",
    );
    // Pagar na entrega (E29 parte 5, H79): o Não entregue com "Outro motivo" não suspende sozinho; avisa a gerência, e os sócios
    // decidem na Loja online se suspendem a conta e o telefone.
    if (d.passo === "nao_entregue" && d.motivo === "outro" && (await pagarNaEntregaDosPedidos(trx, [e.pedido_id])).has(e.pedido_id)) {
      // O alerta fica gravado: o pedido, nunca o nome de quem pediu online (LGPD; revisão do PR 493, 2ª rodada).
      const pedido = await pedidoNoTextoGravado(trx, e.pedido_id, (await sql<{ nome: string | null }>`SELECT nome FROM pedido WHERE id = ${e.pedido_id}`.execute(trx)).rows[0]?.nome ?? null);
      await criarAlerta(trx, {
        unidadeId: quem.unidadeId,
        paraCargos: AVISADOS_DO_OUTRO_MOTIVO,
        tipo: "entrega.na_entrega_outro_motivo",
        texto: `O ${pedido}, para pagar na entrega, não foi entregue por ${e.motoboy}: "${d.observacao ?? "outro motivo"}". Os sócios decidem em Configurações, Loja online, se suspendem o pagar na entrega desta conta.`,
        dados: { pedidoId: e.pedido_id, entregaId: e.id },
      });
    }
    if (recebimento) {
      const pne = (await pagarNaEntregaDosPedidos(trx, [e.pedido_id])).get(e.pedido_id)!;
      await noBanco(() => gravarRecebimento(trx, { entregaId: e.id, pedidoId: e.pedido_id, pne, recebimento, por: quem.usuarioId }), "Esta entrega mudou. Atualize a tela.");
    }
    // Pago e Entregue: o pedido fecha NA MESMA transação do Entregue e da conferência do código (M1). Sem a conta quitada
    // (pagar na entrega, parte 5), o pedido fica "Entregue, falta o Pago" e fecha quando o caixa receber e marcar Pago.
    if (d.passo === "entregue") await fecharPedidoNaTransacao(trx, e.pedido_id, quem.usuarioId, "pedidos.marcar_entregue");
    return { tipo: "feito", entregaId: e.id, situacao: d.passo as SituacaoDaEntrega };
  }), "Esta entrega mudou. Atualize a tela.");
  // O código errado ficou gravado (a transação terminou, sem o Entregue): agora a resposta de erro, com o que resta.
  if (r.tipo === "errado") throw new ErroDeRegra(r.restam === 0 ? "bloqueado" : "conflito", textoDoErrado(r.restam), { codigo: r.restam === 0 ? "travado" : "errado", restam: r.restam });
  return { entregaId: r.entregaId, situacao: r.situacao };
}

// ---------------------------------------------------------------- o caixa: liberar o código

export const PROPRIA_ENTREGA = "Quem está com a entrega não pode liberar o próprio código. Peça a outra pessoa do caixa.";

const esquemaLiberacao = z
  .object({
    entregaId: z.number({ error: "Entrega inválida." }).int().positive().max(MAIOR_ID),
    tipo: z.enum(LIBERACOES_DO_CODIGO, { error: "Escolha o que fazer." }),
    motivo: z
      .string({ error: "Escreva o que o cliente disse." })
      .trim()
      .min(3, "Escreva o que o cliente disse (ao menos 3 letras).")
      .max(200, "No máximo 200 letras.")
      .regex(/^[^\p{Cc}]*$/u, "Texto com caractere inválido."),
  })
  .strict();

/**
 * Liberar o código de uma entrega na rua (o caixa, `entregas.liberar_codigo`, depois de falar com o cliente; H23 e H26 da
 * 0073), com o motivo, quem e quando:
 * - `nova_chance`: só com a entrega travada (3 erros seguidos): mais 3 tentativas;
 * - `sem_codigo`: o cliente confirmou por telefone (está sem o celular, quem recebe é outra pessoa, a entrega saiu sem
 *   código): o motoboy toca Entregue sem o código. O Entregue continua sendo do motoboy.
 * Repetir não grava de novo (o mesmo pedido de dois toques): devolve o mesmo resultado.
 */
export async function liberarCodigo(db: Banco, ator: Ator | null, dados: unknown): Promise<{ entregaId: number; tipo: (typeof LIBERACOES_DO_CODIGO)[number] }> {
  const quem = await daUnidade(db, ator, "entregas.liberar_codigo");
  const d = validar(esquemaLiberacao, dados);
  // Quem está com a entrega não libera o próprio código (revisão do PR 403): a pessoa com os cargos Motoboy e Caixa (ou
  // gerente) trocaria o cargo ativo, liberaria "sem o código" e tocaria Entregue sem prova. O motoboy da saída nunca muda
  // (a saída é só de inserção), então conferir antes da transação não deixa brecha; o gatilho do banco confere de novo.
  const daSaida = (await sql<{ motoboy_id: number }>`
    SELECT s.motoboy_id FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id WHERE e.id = ${d.entregaId} AND s.unidade_id = ${quem.unidadeId}`.execute(db)).rows[0];
  if (daSaida && daSaida.motoboy_id === quem.usuarioId) {
    await auditar(db, { usuarioId: quem.usuarioId, acao: "entregas.liberar_codigo", resultado: "recusado", alvoTipo: "entrega", alvoId: d.entregaId, detalhes: { motivo: "propria_entrega", cargoAtivo: quem.cargoAtivo }, ip: quem.ip });
    throw new ErroDeRegra("sem_permissao", PROPRIA_ENTREGA);
  }
  return noBanco(() => db.transaction().execute(async (trx) => {
    // Uma ordem só de travas (2ª revisão do PR 399): o pedido antes da entrega, como no Entregue do motoboy. Assim a liberação e
    // o Entregue com código ao mesmo tempo esperam um pelo outro, sem impasse.
    const dono = (await sql<{ pedido_id: number }>`
      SELECT e.pedido_id FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id WHERE e.id = ${d.entregaId} AND s.unidade_id = ${quem.unidadeId}`.execute(trx)).rows[0];
    if (!dono) throw new ErroDeRegra("nao_encontrado", "Entrega não encontrada.");
    await sql`SELECT id FROM pedido WHERE id = ${dono.pedido_id} FOR UPDATE`.execute(trx);
    const e = await travarEntrega(trx, d.entregaId, { unidadeId: quem.unidadeId });
    const situacao = situacaoDaEntrega(e);
    if (situacao === "cancelada" || TERMINOU.includes(situacao)) throw new ErroDeRegra("conflito", "Esta entrega já terminou.");
    if (!e.saiu) throw new ErroDeRegra("conflito", "A entrega ainda não saiu: o código nasce no Saí.");
    const c = (await confirmacoesDas(trx, [e.id])).get(e.id)!;
    if (c.situacao === "sem_codigo") return { entregaId: e.id, tipo: d.tipo };
    if (d.tipo === "nova_chance") {
      if (c.situacao === "indisponivel") throw new ErroDeRegra("conflito", "Esta entrega saiu sem código: use Entregar sem o código.");
      // O segundo toque do caixa (já liberou, nenhum erro depois): o mesmo resultado.
      if (c.situacao !== "travado") {
        const liberada = (
          await sql<{ n: number }>`
            SELECT count(*)::int AS n FROM entrega_codigo_liberacao l WHERE l.entrega_id = ${e.id} AND l.tipo = 'nova_chance'
              AND NOT EXISTS (SELECT 1 FROM entrega_codigo_tentativa t WHERE t.entrega_id = l.entrega_id AND t.recebido_em > l.em)`.execute(trx)
        ).rows[0]!.n;
        if (liberada > 0) return { entregaId: e.id, tipo: d.tipo };
        throw new ErroDeRegra("conflito", "O código não está travado: o motoboy ainda pode tentar.");
      }
    }
    await noBanco(
      () => sql`INSERT INTO entrega_codigo_liberacao (entrega_id, tipo, motivo, por) VALUES (${e.id}, ${d.tipo}, ${d.motivo}, ${quem.usuarioId})`.execute(trx),
      "Esta entrega mudou. Atualize a tela.",
    );
    return { entregaId: e.id, tipo: d.tipo };
  }), "Esta entrega mudou. Atualize a tela.");
}

// ---------------------------------------------------------------- para o fechamento e a página do pedido

/**
 * Para a página do pedido e os avisos (só leitura; a loja lê só o pedido, a tentativa, o passo e a hora): a entrega mais
 * nova do pedido saiu e não terminou (`saiuEm`), ou foi entregue (`entregueEm`). `saidas`: quantas vezes o pedido saiu
 * para a rua (a 2ª saída, depois de um Não entregue, avisa o cliente de novo; E29 parte 4, nota B4 da revisão do PR 399).
 */
export async function entregaParaOCliente(db: Banco, pedidoId: number): Promise<{ saiuEm: Date | null; entregueEm: Date | null; saidas: number }> {
  const r = await sql<{ saiu: Date | null; fim_tipo: string | null; fim_em: Date | null; saidas: number }>`
    SELECT (SELECT x.em FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo = 'saiu') AS saiu,
      f.tipo AS fim_tipo, f.em AS fim_em,
      (SELECT count(*)::int FROM entrega y WHERE y.pedido_id = e.pedido_id
         AND EXISTS (SELECT 1 FROM entrega_evento z WHERE z.entrega_id = y.id AND z.tipo = 'saiu')) AS saidas
    FROM entrega e
    LEFT JOIN LATERAL (SELECT x.tipo, x.em FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo IN ('entregue', 'nao_entregue', 'tirada') LIMIT 1) f ON true
    WHERE e.pedido_id = ${pedidoId} ORDER BY e.tentativa DESC LIMIT 1`.execute(db);
  const x = r.rows[0];
  if (!x) return { saiuEm: null, entregueEm: null, saidas: 0 };
  if (x.fim_tipo === "entregue") return { saiuEm: x.saiu, entregueEm: x.fim_em, saidas: x.saidas };
  if (x.fim_tipo === null && x.saiu) return { saiuEm: x.saiu, entregueEm: null, saidas: x.saidas };
  return { saiuEm: null, entregueEm: null, saidas: x.saidas };
}
