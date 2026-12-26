/**
 * Histórico de pedidos: busca e linha do tempo (E15 parte 2; RC-17; decisão 0036).
 *
 * - Só leitura: monta tudo dos registros que já existem (pedido, itens, envios, tickets, toques da
 *   produção, alterações, avisos de pronto, Peguei, Entregue, fechamento). Nada aqui grava.
 * - Quem vê (RC-17, privacidade): quem vê todos os pedidos (pedidos.ver_todos: supervisor, caixa,
 *   gerente, dono) vê os da unidade; o atendente (pedidos.ver_proprios) só os que abriu, em que lançou
 *   item ou que enviou. Pedido de fora disso responde "não encontrado".
 * - Pago, caixa e forma de pagamento entram com o caixa (E17); motoboy, com o delivery.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { ErroDeRegra } from "./erros";
import { AUTOR_DO_PROVEDOR_PIX } from "./pix-comum";
import { aplicarNumeros, nomeDaMesa } from "./mesas";
import { numerosGravados } from "./mesas-numeros";
import {
  CANAIS_DO_HISTORICO,
  SITUACOES_DO_HISTORICO,
  NOME_DO_MOTIVO,
  textoDaSenha,
  NOME_DO_CHAMADO,
  rotuloDoCliente,
  type MotivoDoChamado,
  type CanalDoHistorico,
  type EventoDaLinhaDoTempo,
  type LinhaDoTempo,
  type OpcoesDaBusca,
  type PedidoDoHistorico,
  type ResultadoDaBusca,
  type SituacaoDoHistorico,
  type TempoDaEtapa,
  type TipoDeMotivo,
} from "./pedidos-comum";
import { ORIGEM_DO_PEDIDO, SENHA_DO_PEDIDO } from "./pedido-origem";
import { pode, type Acao } from "./permissoes";
import { NOME_DO_LOCAL_DE_RETIRADA, type LocalDeRetirada } from "./producao-comum";
import { NOME_DO_MOTIVO as NOME_DO_MOTIVO_DA_ENTREGA, NOME_DO_PROBLEMA, type MotivoDoProblema, type MotivoNaoEntregue } from "./entregas-comum";
import { exigir, type Ator } from "./sessao";

const MAIOR_ID = 2_147_483_647;
const POR_PAGINA = 50;
/** Atrasos em destaque (hipóteses ajustáveis): a cozinha ver o pedido e alguém pegar o pronto. */
export const ATRASO_COZINHA_VER_S = 120;
export const ATRASO_PEGAR_S = 60;

async function quemVe(db: Banco, ator: Ator | null): Promise<Ator & { unidadeId: number; todos: boolean; soSalao: boolean }> {
  const acoes: Acao[] = ["pedidos.ver_todos", "pedidos.ver_proprios"];
  const acao = acoes.find((a) => pode(ator?.cargoAtivo, a)) ?? acoes[0]!;
  const quem = await exigir(db, ator, acao, { tipo: "pedido" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  // RC-17: o supervisor vê os pedidos do salão (canal loja); gerente, dono e caixa, todos.
  return { ...quem, unidadeId: quem.unidadeId, todos: acao === "pedidos.ver_todos", soSalao: ator?.cargoAtivo === "supervisor" };
}

const doAlcance = (quem: { todos: boolean; soSalao: boolean; usuarioId: number }) =>
  sql`${quem.todos ? sql`true` : meus(quem.usuarioId)} AND ${quem.soSalao ? sql`p.canal = 'loja'` : sql`true`}`;

/** O atendente vê só os pedidos em que trabalhou (abriu, lançou item, enviou, pegou ou entregou). */
const meus = (usuarioId: number) => sql`(p.aberto_por = ${usuarioId}
  OR EXISTS (SELECT 1 FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = p.id AND i.lancado_por = ${usuarioId})
  OR EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = p.id AND r.enviada_por = ${usuarioId})
  OR EXISTS (SELECT 1 FROM retirada rt JOIN retirada_evento ev ON ev.retirada_id = rt.id WHERE rt.pedido_id = p.id AND ev.por = ${usuarioId}))`;

/** Item que ainda vale (não tirado antes do envio nem cancelado por inteiro depois). */
const ITEM_VALE = sql`(i.removido_em IS NULL AND i.quantidade > coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0))`;

/**
 * A rodada `ro` foi entregue: marcada na comanda, ou a retirada "tudo" entregue, ou (pode trazer)
 * toda área com item valendo tem a sua retirada entregue. Mesma regra de entregasDoPedido.
 */
const RODADA_ENTREGUE = sql`(
  EXISTS (SELECT 1 FROM pedido_rodada_entregue e WHERE e.rodada_id = ro.id)
  OR EXISTS (SELECT 1 FROM retirada rt JOIN retirada_evento ev ON ev.retirada_id = rt.id AND ev.tipo = 'entregue' WHERE rt.rodada_id = ro.id AND rt.parte = 'tudo')
  OR (coalesce((SELECT m.modo FROM pedido_rodada_receber m WHERE m.rodada_id = ro.id ORDER BY m.id DESC LIMIT 1), 'junto') = 'partes'
      AND EXISTS (SELECT 1 FROM retirada rt JOIN retirada_evento ev ON ev.retirada_id = rt.id AND ev.tipo = 'entregue' WHERE rt.rodada_id = ro.id)
      AND NOT EXISTS (
        SELECT 1 FROM producao_ticket t JOIN tipo_producao tp ON tp.id = t.tipo_producao_id
        JOIN producao_ticket_item ti ON ti.ticket_id = t.id JOIN pedido_item i ON i.id = ti.pedido_item_id
        WHERE t.rodada_id = ro.id AND ${ITEM_VALE}
          AND NOT EXISTS (SELECT 1 FROM retirada rt JOIN retirada_evento ev ON ev.retirada_id = rt.id AND ev.tipo = 'entregue'
                          WHERE rt.rodada_id = ro.id AND rt.parte = tp.area))))`;

/** Situação do atendimento do pedido `p`. */
const SITUACAO = sql`CASE
  WHEN f.situacao IS NOT NULL THEN f.situacao
  WHEN EXISTS (SELECT 1 FROM pedido_rodada ro WHERE ro.pedido_id = p.id AND ro.estado = 'enviada'
               AND EXISTS (SELECT 1 FROM pedido_item i WHERE i.rodada_id = ro.id AND ${ITEM_VALE}))
   AND NOT EXISTS (SELECT 1 FROM pedido_rodada ro WHERE ro.pedido_id = p.id AND ro.estado = 'enviada'
                   AND EXISTS (SELECT 1 FROM pedido_item i WHERE i.rodada_id = ro.id AND ${ITEM_VALE})
                   AND NOT ${RODADA_ENTREGUE}) THEN 'entregue'
  ELSE 'aberto' END`;

/** Valor do que foi enviado (preço aplicado no envio, menos o que saiu). */
const TOTAL = sql`coalesce((SELECT sum(i.unitario_centavos * (i.quantidade - coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0)))
  FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
  WHERE r.pedido_id = p.id AND r.estado = 'enviada' AND i.removido_em IS NULL), 0)::int`;
const ITENS = sql`coalesce((SELECT sum(i.quantidade - coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0))
  FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
  WHERE r.pedido_id = p.id AND r.estado = 'enviada' AND i.removido_em IS NULL), 0)::int`;

const texto = (max: number) => z.string({ error: "Texto inválido." }).trim().min(1).max(max, "Texto longo demais.").optional();
const id = z.number({ error: "Número inválido." }).int().positive().max(MAIOR_ID).optional();
const diaExiste = (t: string) => {
  const [a, m, d] = t.split("-").map(Number) as [number, number, number];
  const x = new Date(Date.UTC(a, m - 1, d));
  return a >= 2000 && a <= 2100 && x.getUTCFullYear() === a && x.getUTCMonth() === m - 1 && x.getUTCDate() === d;
};
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.").refine(diaExiste, "Data inválida.").optional();
/** Sem o número do pedido, a busca olha no máximo um ano (a consulta usa o índice da data). */
const MAX_DIAS = 366;
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Hora inválida.").optional();
const centavos = z.number({ error: "Valor inválido." }).int().min(0).max(99_999_999).optional();

const esquemaBusca = z
  .object({
    numero: id,
    mesa: z.number({ error: "Mesa inválida." }).int().min(1).max(999).optional(),
    de: dia,
    ate: dia,
    horaDe: hora,
    horaAte: hora,
    atendente: id,
    cozinha: id,
    cliente: texto(40),
    produto: texto(60),
    canal: z.enum(CANAIS_DO_HISTORICO, { error: "Canal inválido." }).optional(),
    situacao: z.enum(SITUACOES_DO_HISTORICO, { error: "Situação inválida." }).optional(),
    valorDe: centavos,
    valorAte: centavos,
    pagina: z.number().int().min(0).max(1000).optional(),
  })
  .strict();
export type FiltrosDaBusca = z.input<typeof esquemaBusca>;

const semCuringa = (t: string) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

async function mesasPorCodigo(db: Banco, unidadeId: number) {
  const mesas = aplicarNumeros(await numerosGravados(db, unidadeId));
  return new Map(mesas.map((m) => [m.codigo, { numero: m.numero, nome: nomeDaMesa(m) }]));
}

function rotulo(p: { id: number; tipo: string; origem: CanalDoHistorico; mesa: string | null; nome: string | null; senha: number | null }, mesas: Map<string, { nome: string }>): string {
  if (p.origem === "delivery") return `Delivery ${p.id}`;
  if (p.origem === "totem") return p.nome ? `Totem: ${p.nome}` : p.senha !== null ? `Totem, senha ${textoDaSenha(p.senha)}` : `Totem ${p.id}`;
  if (p.tipo === "mesa" && p.mesa) return mesas.get(p.mesa)?.nome ?? "Mesa";
  if (p.tipo === "retirada") return `Retirada: ${p.nome ?? p.id}`;
  return p.nome ? `Balcão: ${p.nome}` : `Balcão ${p.id}`;
}
type LinhaDoPedido = {
  id: number;
  tipo: string;
  canal: string;
  /** A origem (os canais da busca: o totem separado do balcão; pedido-origem.ts). */
  origem: CanalDoHistorico;
  senha: number | null;
  mesa: string | null;
  nome: string | null;
  aberto_em: Date;
  aberto_por: string;
  itens: number;
  total: number;
  situacao: SituacaoDoHistorico;
};

/** Busca por número, mesa, data e hora, atendente, cozinha, cliente, produto, canal, situação e valor. */
export async function buscarPedidos(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDaBusca> {
  const quem = await quemVe(db, ator);
  const r = esquemaBusca.safeParse(dados ?? {});
  if (!r.success) throw new ErroDeRegra("dados_invalidos", [...new Set(r.error.issues.map((i) => i.message))].join(" "));
  const f = r.data;
  const fuso = (await sql<{ fuso: string; hoje: string }>`
    SELECT fuso_horario AS fuso, to_char(now() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS hoje FROM unidade WHERE id = ${quem.unidadeId}`.execute(db)).rows[0]!;
  // Sem número: sem data nenhuma, hoje; só "de", até hoje; só "até", aquele dia.
  const periodo = f.numero !== undefined && !f.de && !f.ate ? null : { de: f.de ?? f.ate ?? fuso.hoje, ate: f.ate ?? fuso.hoje };
  if (periodo && periodo.de > periodo.ate) throw new ErroDeRegra("dados_invalidos", "A data inicial é depois da data final (ou depois de hoje).");
  if (periodo && (Date.parse(periodo.ate) - Date.parse(periodo.de)) / 86_400_000 > MAX_DIAS)
    throw new ErroDeRegra("dados_invalidos", "Escolha um período de até um ano.");
  const local = sql`(p.aberto_em AT TIME ZONE ${fuso.fuso})`;
  const mesas = await mesasPorCodigo(db, quem.unidadeId);
  let codigoDaMesa: string | null = null;
  if (f.mesa !== undefined) {
    codigoDaMesa = [...mesas.entries()].find(([, m]) => m.numero === f.mesa)?.[0] ?? null;
    if (!codigoDaMesa) return { pedidos: [], temMais: false, periodo, fuso: fuso.fuso };
  }
  const condicoes = [
    sql`p.unidade_id = ${quem.unidadeId}`,
    doAlcance(quem),
    f.numero !== undefined ? sql`p.id = ${f.numero}` : null,
    codigoDaMesa ? sql`p.mesa = ${codigoDaMesa}` : null,
    periodo ? sql`p.aberto_em >= (${periodo.de}::date::timestamp AT TIME ZONE ${fuso.fuso})` : null,
    periodo ? sql`p.aberto_em < ((${periodo.ate}::date + 1)::timestamp AT TIME ZONE ${fuso.fuso})` : null,
    f.horaDe ? sql`${local}::time >= ${f.horaDe}::time` : null,
    // "Até 10:30" inclui o minuto inteiro (10:30:59): compara só até o minuto.
    f.horaAte ? sql`date_trunc('minute', ${local})::time <= ${f.horaAte}::time` : null,
    f.atendente !== undefined ? meus(f.atendente) : null,
    f.cozinha !== undefined
      ? sql`EXISTS (SELECT 1 FROM producao_item_evento e JOIN producao_ticket_item ti ON ti.id = e.ticket_item_id JOIN producao_ticket t ON t.id = ti.ticket_id
                    JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = p.id AND e.por = ${f.cozinha})`
      : null,
    f.cliente
      ? sql`(p.nome ILIKE ${semCuringa(f.cliente)} OR EXISTS (SELECT 1 FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = p.id AND i.cliente ILIKE ${semCuringa(f.cliente)}))`
      : null,
    f.produto
      ? sql`EXISTS (SELECT 1 FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto pr ON pr.id = i.produto_id
                    WHERE r.pedido_id = p.id AND pr.nome ILIKE ${semCuringa(f.produto)})`
      : null,
    f.canal ? sql`${ORIGEM_DO_PEDIDO} = ${f.canal}` : null,
  ].filter((c): c is NonNullable<typeof c> => c !== null);
  const depois = [
    f.situacao ? sql`b.situacao = ${f.situacao}` : null,
    f.valorDe !== undefined ? sql`b.total >= ${f.valorDe}` : null,
    f.valorAte !== undefined ? sql`b.total <= ${f.valorAte}` : null,
  ].filter((c): c is NonNullable<typeof c> => c !== null);
  const pagina = f.pagina ?? 0;
  const linhas = (
    await sql<LinhaDoPedido>`
      SELECT b.* FROM (
        SELECT p.id, p.tipo, p.canal, ${ORIGEM_DO_PEDIDO} AS origem, ${SENHA_DO_PEDIDO} AS senha, p.mesa, p.nome, p.aberto_em, u.nome AS aberto_por,
          ${ITENS} AS itens, ${TOTAL} AS total, ${SITUACAO} AS situacao
        FROM pedido p JOIN usuario u ON u.id = p.aberto_por
        LEFT JOIN pedido_fim f ON f.pedido_id = p.id
        WHERE ${sql.join(condicoes, sql` AND `)}
      ) b
      WHERE ${depois.length ? sql.join(depois, sql` AND `) : sql`true`}
      ORDER BY b.id DESC
      LIMIT ${POR_PAGINA + 1} OFFSET ${pagina * POR_PAGINA}`.execute(db)
  ).rows;
  return {
    pedidos: linhas.slice(0, POR_PAGINA).map(
      (l): PedidoDoHistorico => ({
        id: l.id,
        rotulo: rotulo(l, mesas),
        canal: l.origem,
        senha: l.senha === null ? null : textoDaSenha(l.senha),
        abertoEm: l.aberto_em.toISOString(),
        abertoPor: l.aberto_por,
        itens: l.itens,
        totalCentavos: l.total,
        situacao: l.situacao,
      }),
    ),
    temMais: linhas.length > POR_PAGINA,
    periodo,
    fuso: fuso.fuso,
  };
}

/** As pessoas da unidade para os filtros de atendente e de cozinha (só para quem vê todos). */
export async function opcoesDaBusca(db: Banco, ator: Ator | null): Promise<OpcoesDaBusca> {
  const quem = await quemVe(db, ator);
  if (!quem.todos) return { verTodos: false, atendentes: [], cozinha: [] };
  const pessoas = (
    await sql<{ id: number; nome: string; perfil: string }>`
      SELECT DISTINCT u.id, u.nome, up.perfil_codigo AS perfil FROM usuario u JOIN usuario_perfil up ON up.usuario_id = u.id
      WHERE up.unidade_id = ${quem.unidadeId} AND up.perfil_codigo IN ('atendente', 'supervisor', 'cozinheira', 'auxiliar_cozinha')
      ORDER BY u.nome`.execute(db)
  ).rows;
  const de = (perfis: string[]) => [...new Map(pessoas.filter((p) => perfis.includes(p.perfil)).map((p) => [p.id, { id: p.id, nome: p.nome }])).values()];
  return { verTodos: true, atendentes: de(["atendente", "supervisor"]), cozinha: de(["cozinheira", "auxiliar_cozinha"]) };
}

// ---------------------------------------------------------------- linha do tempo

type Ev = Omit<EventoDaLinhaDoTempo, "desdeAnteriorS" | "em"> & { em: Date; ordem: number };

const NOME_DA_SITUACAO_NA_PRODUCAO: Record<string, string> = {
  fila: "Na fila",
  preparo: "Iniciou o preparo",
  pronto: "Pronto",
  enviado: "Enviado pelo elevador",
  desfeito: "Desfez o último toque",
};

/** Cada evento do pedido, de cima para baixo, com autor, lugar, hora e o tempo entre etapas. */
export async function linhaDoTempo(db: Banco, ator: Ator | null, pedidoId: unknown): Promise<LinhaDoTempo> {
  const quem = await quemVe(db, ator);
  const pid = z.number().int().positive().max(MAIOR_ID).safeParse(pedidoId);
  if (!pid.success) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  const p = (
    await sql<LinhaDoPedido & { aberto_por_id: number; fuso: string }>`
      SELECT (SELECT fuso_horario FROM unidade WHERE id = p.unidade_id) AS fuso, p.id, p.tipo, p.canal, ${ORIGEM_DO_PEDIDO} AS origem, ${SENHA_DO_PEDIDO} AS senha, p.mesa, p.nome, p.aberto_em, u.nome AS aberto_por, p.aberto_por AS aberto_por_id, ${ITENS} AS itens, ${TOTAL} AS total, ${SITUACAO} AS situacao
      FROM pedido p JOIN usuario u ON u.id = p.aberto_por LEFT JOIN pedido_fim f ON f.pedido_id = p.id
      WHERE p.id = ${pid.data} AND p.unidade_id = ${quem.unidadeId} AND ${doAlcance(quem)}`.execute(db)
  ).rows[0];
  if (!p) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  const mesas = await mesasPorCodigo(db, quem.unidadeId);
  const ev: Ev[] = [];
  let ordem = 0;
  const add = (e: Omit<Ev, "ordem">) => ev.push({ ...e, ordem: ordem++ });

  add({ id: `pedido-${p.id}`, em: p.aberto_em, tipo: "pedido", texto: `Pedido ${p.id} aberto: ${rotulo(p, mesas)}`, quem: p.aberto_por, onde: null, parte: null, atraso: false });

  const itens = (
    await sql<{ id: number; quantidade: number; produto: string; origem: string; cliente: string | null; lancado: string | null; lancado_em: Date; removido_em: Date | null; removido: string | null; parte: number }>`
      SELECT i.id, i.quantidade, pr.nome AS produto, i.origem, i.cliente, lu.nome AS lancado, i.lancado_em, i.removido_em, ru.nome AS removido, ro.numero AS parte
      FROM pedido_item i JOIN pedido_rodada ro ON ro.id = i.rodada_id JOIN produto pr ON pr.id = i.produto_id
      LEFT JOIN usuario lu ON lu.id = i.lancado_por LEFT JOIN usuario ru ON ru.id = i.removido_por
      WHERE ro.pedido_id = ${p.id} ORDER BY i.id`.execute(db)
  ).rows;
  for (const i of itens) {
    const doCliente = i.origem === "cliente" && !i.lancado;
    add({
      id: `item-${i.id}`,
      em: i.lancado_em,
      tipo: "item",
      texto: `Lançou ${i.quantidade}x ${i.produto}${doCliente ? " pelo celular da mesa" : ""}`,
      quem: i.lancado ?? (i.cliente ? `Cliente ${i.cliente}` : "Cliente"),
      onde: null,
      parte: i.parte,
      atraso: false,
    });
    if (i.removido_em)
      add({ id: `item-tirado-${i.id}`, em: i.removido_em, tipo: "item", texto: `Tirou ${i.quantidade}x ${i.produto} antes de enviar`, quem: i.removido ?? "Cliente", onde: null, parte: i.parte, atraso: false });
  }

  const receber = (
    await sql<{ id: number; modo: string; por: string; em: Date; parte: number }>`
      SELECT m.id, m.modo, u.nome AS por, m.em, ro.numero AS parte FROM pedido_rodada_receber m JOIN pedido_rodada ro ON ro.id = m.rodada_id JOIN usuario u ON u.id = m.por
      WHERE ro.pedido_id = ${p.id} ORDER BY m.id`.execute(db)
  ).rows;
  for (const m of receber)
    add({ id: `receber-${m.id}`, em: m.em, tipo: "receber", texto: `Como receber: ${m.modo === "partes" ? "o que ficar pronto, pode trazer" : "tudo junto"}`, quem: m.por, onde: null, parte: m.parte, atraso: false });

  const rodadas = (
    await sql<{ id: number; numero: number; enviada_em: Date; enviada: string; movimento_id: string | null; liberou: string | null; liberou_em: Date | null; qtd: number }>`
      SELECT ro.id, ro.numero, ro.enviada_em, u.nome AS enviada, ro.movimento_id::text AS movimento_id, lu.nome AS liberou, l.em AS liberou_em,
        (SELECT coalesce(sum(i.quantidade), 0)::int FROM pedido_item i WHERE i.rodada_id = ro.id AND i.removido_em IS NULL) AS qtd
      FROM pedido_rodada ro JOIN usuario u ON u.id = ro.enviada_por
      LEFT JOIN pedido_rodada_liberacao l ON l.rodada_id = ro.id LEFT JOIN usuario lu ON lu.id = l.autorizado_por
      WHERE ro.pedido_id = ${p.id} AND ro.estado = 'enviada' ORDER BY ro.numero`.execute(db)
  ).rows;
  for (const r of rodadas) {
    if (r.liberou && r.liberou_em)
      add({ id: `liberacao-${r.id}`, em: r.liberou_em, tipo: "envio", texto: "Liberou a venda sem saldo no estoque", quem: r.liberou, onde: null, parte: r.numero, atraso: false });
    add({ id: `envio-${r.id}`, em: r.enviada_em, tipo: "envio", texto: `Enviou para a produção (${r.qtd} ${r.qtd === 1 ? "item" : "itens"})`, quem: r.enviada, onde: null, parte: r.numero, atraso: false });
    if (r.movimento_id) add({ id: `estoque-${r.id}`, em: r.enviada_em, tipo: "estoque", texto: "Baixa do estoque pela ficha técnica (uma vez)", quem: null, onde: null, parte: r.numero, atraso: false });
  }
  // A senha do dia (migrações 0123 e 0145: o totem e o app para retirar): dada pelo banco na confirmação do pagamento, uma vez só.
  const senha = (
    await sql<{ numero: number; em: Date; parte: number }>`
      SELECT s.numero, s.em, ro.numero AS parte FROM pedido_senha s JOIN pedido_rodada ro ON ro.id = s.rodada_id WHERE s.pedido_id = ${p.id}`.execute(db)
  ).rows[0];
  if (senha) add({ id: `senha-${p.id}`, em: senha.em, tipo: "envio", texto: `Senha do dia: ${textoDaSenha(senha.numero)}`, quem: null, onde: null, parte: senha.parte, atraso: false });

  const tickets = (
    await sql<{ id: number; tipo: string; criado_em: Date; parte: number; recebido_em: Date | null; estacao: string | null; enviada_em: Date }>`
      SELECT t.id, tp.nome AS tipo, t.criado_em, ro.numero AS parte, rc.em AS recebido_em, es.nome AS estacao, ro.enviada_em
      FROM producao_ticket t JOIN tipo_producao tp ON tp.id = t.tipo_producao_id JOIN pedido_rodada ro ON ro.id = t.rodada_id
      LEFT JOIN LATERAL (SELECT x.em, x.estacao_id FROM producao_ticket_recebido x WHERE x.ticket_id = t.id ORDER BY x.em LIMIT 1) rc ON true
      LEFT JOIN estacao es ON es.id = rc.estacao_id
      WHERE ro.pedido_id = ${p.id} ORDER BY t.id`.execute(db)
  ).rows;
  for (const t of tickets)
    if (t.recebido_em) {
      const s = (t.recebido_em.getTime() - t.enviada_em.getTime()) / 1000;
      add({ id: `cozinha-${t.id}`, em: t.recebido_em, tipo: "cozinha", texto: `A tela recebeu o pedido (${t.tipo})`, quem: null, onde: t.estacao, parte: t.parte, atraso: s > ATRASO_COZINHA_VER_S });
    }

  const toques = (
    await sql<{ id: string; item: string; descricao: string; quantidade: number; situacao: string; prazo_s: number | null; desfaz: string | null; por: string; estacao: string | null; em: Date; parte: number; criado_em: Date }>`
      SELECT e.id::text AS id, ti.id::text AS item, ti.descricao, ti.quantidade, e.situacao, e.prazo_s, e.desfaz::text AS desfaz, u.nome AS por, es.nome AS estacao, e.em, ro.numero AS parte, t.criado_em
      FROM producao_item_evento e JOIN producao_ticket_item ti ON ti.id = e.ticket_item_id JOIN producao_ticket t ON t.id = ti.ticket_id
      JOIN pedido_rodada ro ON ro.id = t.rodada_id JOIN usuario u ON u.id = e.por LEFT JOIN estacao es ON es.id = e.estacao_id
      WHERE ro.pedido_id = ${p.id} ORDER BY e.id`.execute(db)
  ).rows;
  const desfeitos = new Set(toques.filter((t) => t.situacao === "desfeito" && t.desfaz).map((t) => t.desfaz!));
  const efetivos = toques.filter((t) => t.situacao !== "desfeito" && !desfeitos.has(t.id));
  const ultimo = (item: string, situacao: string) => efetivos.filter((t) => t.item === item && t.situacao === situacao).at(-1);
  for (const t of toques) {
    let atraso = false;
    let detalhe = "";
    if (t.situacao === "pronto" && !desfeitos.has(t.id)) {
      const inicio = efetivos.filter((x) => x.item === t.item && x.situacao === "preparo" && x.em <= t.em).at(-1);
      if (inicio?.prazo_s) {
        const s = (t.em.getTime() - inicio.em.getTime()) / 1000;
        atraso = s > inicio.prazo_s;
        detalhe = ` (padrão ${Math.round(inicio.prazo_s / 60)} min)`;
      }
    }
    add({
      id: `producao-${t.id}`,
      em: t.em,
      tipo: "producao",
      texto: `${NOME_DA_SITUACAO_NA_PRODUCAO[t.situacao] ?? t.situacao}: ${t.quantidade}x ${t.descricao}${desfeitos.has(t.id) ? " (desfeito)" : ""}${detalhe}`,
      quem: t.por,
      onde: t.estacao,
      parte: t.parte,
      atraso,
    });
  }

  const alteracoes = (
    await sql<{ id: number; quantidade: number; produto: string; motivo: string; motivo_tipo: TipoDeMotivo | null; material_serve: boolean; por: string; em: Date; parte: number }>`
      SELECT c.id, c.quantidade, pr.nome AS produto, c.motivo, c.motivo_tipo, c.material_serve, u.nome AS por, c.em, ro.numero AS parte
      FROM pedido_item_cancelamento c JOIN pedido_item i ON i.id = c.pedido_item_id JOIN produto pr ON pr.id = i.produto_id
      JOIN pedido_rodada ro ON ro.id = i.rodada_id JOIN usuario u ON u.id = c.por
      WHERE ro.pedido_id = ${p.id} ORDER BY c.id`.execute(db)
  ).rows;
  for (const c of alteracoes)
    add({
      id: `alteracao-${c.id}`,
      em: c.em,
      tipo: "alteracao",
      texto: `Tirou ${c.quantidade}x ${c.produto} depois do envio. ${c.motivo_tipo ? `${NOME_DO_MOTIVO[c.motivo_tipo]}: ` : ""}${c.motivo}. ${c.material_serve ? "Material voltou ao estoque" : "Material virou perda"}`,
      quem: c.por,
      onde: null,
      parte: c.parte,
      atraso: false,
    });

  const avisos = (
    await sql<{ id: number; parte_ret: string; locais: LocalDeRetirada[]; criada_em: Date; para: string; numero: number; eventos: { tipo: string; por: string | null; em: string; id: number }[] }>`
      SELECT r.id, r.parte AS parte_ret, r.locais, r.criada_em, u.nome AS para, ro.numero,
        coalesce((SELECT json_agg(json_build_object('id', e.id, 'tipo', e.tipo, 'por', eu.nome, 'em', e.em) ORDER BY e.id)
                  FROM retirada_evento e LEFT JOIN usuario eu ON eu.id = e.por WHERE e.retirada_id = r.id), '[]') AS eventos
      FROM retirada r JOIN pedido_rodada ro ON ro.id = r.rodada_id JOIN usuario u ON u.id = r.para_usuario
      WHERE r.pedido_id = ${p.id} ORDER BY r.id`.execute(db)
  ).rows;
  // A mesma parte pode ter mais de um aviso (a produção desfez o Pronto e ficou pronto de novo).
  const vezes = new Map<string, number>();
  for (const a of avisos) {
    const chave = `${a.numero}-${a.parte_ret}`;
    const vez = (vezes.get(chave) ?? 0) + 1;
    vezes.set(chave, vez);
    const detalhes = [a.parte_ret === "tudo" ? null : `parte da ${a.parte_ret}`, vez > 1 ? `${vez}ª vez` : null].filter(Boolean);
    const parteTxt = detalhes.length ? ` (${detalhes.join(", ")})` : "";
    const onde = a.locais.map((l) => NOME_DO_LOCAL_DE_RETIRADA[l]).join(" e ");
    add({ id: `aviso-${a.id}`, em: a.criada_em, tipo: "aviso", texto: `Pronto para buscar${parteTxt}: aviso para ${a.para}`, quem: null, onde, parte: a.numero, atraso: false });
    for (const e of a.eventos) {
      const em = new Date(e.em);
      if (e.tipo === "subiu") {
        // Gravado junto com o aviso quando quem enviou não pode pegar (fora do turno, outro cargo): não é
        // atraso. O worker só sobe depois de 60 s, então "logo" (menos de 5 s) só pode ser o nascimento.
        const logo = (em.getTime() - a.criada_em.getTime()) / 1000 < 5;
        add({
          id: `aviso-subiu-${e.id}`,
          em,
          tipo: "aviso",
          texto: logo ? `O aviso foi direto para todos${parteTxt}: quem enviou não estava disponível para pegar` : `Ninguém pegou em 1 minuto${parteTxt}: o aviso foi para todos`,
          quem: null,
          onde: null,
          parte: a.numero,
          atraso: !logo,
        });
      }
      if (e.tipo === "desfeito") add({ id: `aviso-desfeito-${e.id}`, em, tipo: "aviso", texto: `A produção desfez o Pronto: aviso cancelado${parteTxt}`, quem: null, onde: null, parte: a.numero, atraso: false });
      if (e.tipo === "peguei") {
        const s = (em.getTime() - a.criada_em.getTime()) / 1000;
        add({ id: `aviso-peguei-${e.id}`, em, tipo: "aviso", texto: `Peguei${parteTxt}`, quem: e.por, onde, parte: a.numero, atraso: s > ATRASO_PEGAR_S });
      }
      if (e.tipo === "entregue") add({ id: `entrega-${e.id}`, em, tipo: "entrega", texto: `Entregue${parteTxt}`, quem: e.por, onde: null, parte: a.numero, atraso: false });
    }
  }

  const sessoes = (
    await sql<{ id: number; numero: number; nome: string | null; criada_em: Date; eventos: { id: number; tipo: string; motivo: MotivoDoChamado | null; por: string | null; em: string }[] }>`
      SELECT s.id, s.numero, s.nome, s.criada_em,
        coalesce((SELECT json_agg(json_build_object('id', e.id, 'tipo', e.tipo, 'motivo', e.motivo, 'por', u.nome, 'em', e.em) ORDER BY e.id)
                  FROM mesa_sessao_evento e LEFT JOIN usuario u ON u.id = e.por WHERE e.sessao_id = s.id), '[]') AS eventos
      FROM mesa_sessao s WHERE s.pedido_id = ${p.id} ORDER BY s.id`.execute(db)
  ).rows;
  const TEXTO_DO_QR: Record<string, (c: string, m: MotivoDoChamado | null) => string> = {
    encerrou: (c) => `${c} terminou de marcar pelo celular`,
    voltou: (c) => `Reabriu o celular de ${c} para marcar mais`,
    enviado: (c) => `Conferiu e enviou o que ${c} marcou`,
    chamou: (c, m) => `${c} chamou o atendente${m ? ` (${NOME_DO_CHAMADO[m].toLocaleLowerCase("pt-BR")})` : ""}`,
    atendido: (c) => `Atendeu o chamado de ${c}`,
    removida: (c) => `Tirou o celular de ${c} da comanda`,
  };
  for (const c of sessoes) {
    const cliente = rotuloDoCliente(c);
    add({ id: `qr-${c.id}`, em: c.criada_em, tipo: "qr", texto: `${cliente} entrou pelo QR da mesa`, quem: null, onde: null, parte: null, atraso: false });
    for (const e of c.eventos)
      add({ id: `qr-ev-${e.id}`, em: new Date(e.em), tipo: "qr", texto: (TEXTO_DO_QR[e.tipo] ?? ((x: string) => `${x}: ${e.tipo}`))(cliente, e.motivo), quem: e.por ?? (e.tipo === "encerrou" || e.tipo === "chamou" ? cliente : null), onde: null, parte: null, atraso: false });
  }

  const alertas = (
    await sql<{ ticket_id: number; tipo: string; em: Date; parte: number; parado: boolean }>`
      SELECT a.ticket_id, tp.nome AS tipo, a.em, ro.numero AS parte, false AS parado FROM producao_ticket_alerta a
        JOIN producao_ticket t ON t.id = a.ticket_id JOIN tipo_producao tp ON tp.id = t.tipo_producao_id JOIN pedido_rodada ro ON ro.id = t.rodada_id WHERE ro.pedido_id = ${p.id}
      UNION ALL
      SELECT a.ticket_id, tp.nome, a.em, ro.numero, true FROM producao_ticket_parado a
        JOIN producao_ticket t ON t.id = a.ticket_id JOIN tipo_producao tp ON tp.id = t.tipo_producao_id JOIN pedido_rodada ro ON ro.id = t.rodada_id WHERE ro.pedido_id = ${p.id}`.execute(db)
  ).rows;
  for (const a of alertas)
    add({
      id: `${a.parado ? "parado" : "alerta"}-${a.ticket_id}`,
      em: a.em,
      tipo: "alerta",
      texto: a.parado ? `Aviso ao supervisor: o pedido ficou parado em Novo (${a.tipo})` : `Aviso ao supervisor: a tela não confirmou que recebeu o pedido (${a.tipo})`,
      quem: null,
      onde: null,
      parte: a.parte,
      atraso: true,
    });

  const marcadas = (
    await sql<{ rodada_id: number; numero: number; por: string; em: Date }>`
      SELECT e.rodada_id, ro.numero, u.nome AS por, e.em FROM pedido_rodada_entregue e JOIN pedido_rodada ro ON ro.id = e.rodada_id JOIN usuario u ON u.id = e.por
      WHERE ro.pedido_id = ${p.id}`.execute(db)
  ).rows;
  for (const m of marcadas) add({ id: `entregue-${m.rodada_id}`, em: m.em, tipo: "entrega", texto: "Marcou entregue na comanda", quem: m.por, onde: null, parte: m.numero, atraso: false });

  // A saída e a entrega do motoboy (E29, decisão 0073; parte 4): montar a saída, cada passo do motoboy, o problema avisado,
  // o código errado e a liberação do caixa, cada um com quem e quando (hora do servidor). Nunca o código.
  const saidas = (
    await sql<{ entrega_id: number; tentativa: number; ordem: number; criada_em: Date; montou: string; motoboy: string; paradas: number }>`
      SELECT e.id AS entrega_id, e.tentativa, e.ordem, e.criada_em, um.nome AS montou, uo.nome AS motoboy,
        (SELECT count(*)::int FROM entrega x WHERE x.saida_id = e.saida_id) AS paradas
      FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id JOIN usuario um ON um.id = s.criada_por JOIN usuario uo ON uo.id = s.motoboy_id
      WHERE e.pedido_id = ${p.id} ORDER BY e.tentativa`.execute(db)
  ).rows;
  if (saidas.length) {
    const ids = saidas.map((x) => x.entrega_id);
    const deQual = new Map(saidas.map((x) => [x.entrega_id, x]));
    const [passos, problemas, erros, liberacoes] = await Promise.all([
      sql<{ id: number; entrega_id: number; tipo: string; motivo: string | null; observacao: string | null; por: string; em: Date }>`
        SELECT x.id, x.entrega_id, x.tipo, x.motivo, x.observacao, u.nome AS por, x.em FROM entrega_evento x JOIN usuario u ON u.id = x.por
        WHERE x.entrega_id = ANY(${ids}::int[]) ORDER BY x.id`.execute(db),
      sql<{ id: number; entrega_id: number; motivo: MotivoDoProblema; observacao: string | null; por: string; em: Date }>`
        SELECT x.id, x.entrega_id, x.motivo, x.observacao, u.nome AS por, x.em FROM entrega_problema x JOIN usuario u ON u.id = x.por
        WHERE x.entrega_id = ANY(${ids}::int[]) ORDER BY x.id`.execute(db),
      sql<{ id: number; entrega_id: number; por: string; em: Date }>`
        SELECT x.id, x.entrega_id, u.nome AS por, x.recebido_em AS em FROM entrega_codigo_tentativa x JOIN usuario u ON u.id = x.por
        WHERE x.entrega_id = ANY(${ids}::int[]) AND NOT x.acertou ORDER BY x.id`.execute(db),
      sql<{ id: number; entrega_id: number; tipo: string; motivo: string; por: string; em: Date }>`
        SELECT x.id, x.entrega_id, x.tipo, x.motivo, u.nome AS por, x.em FROM entrega_codigo_liberacao x JOIN usuario u ON u.id = x.por
        WHERE x.entrega_id = ANY(${ids}::int[]) ORDER BY x.id`.execute(db),
    ]);
    for (const x of saidas)
      add({
        id: `saida-${x.entrega_id}`,
        em: x.criada_em,
        tipo: "entrega",
        texto: `Saída montada para ${x.motoboy}${x.tentativa > 1 ? ` (${x.tentativa}ª tentativa)` : ""}: ${x.ordem}ª de ${x.paradas} ${x.paradas === 1 ? "parada" : "paradas"}`,
        quem: x.montou,
        onde: null,
        parte: null,
        atraso: false,
      });
    const TEXTO_DO_PASSO: Record<string, string> = {
      aceita: "O motoboy aceitou a saída",
      saiu: "Saiu para entrega",
      cheguei: "O motoboy chegou ao endereço",
      entregue: "Entregue pelo motoboy",
      tirada: "Tirado do motoboy pelo caixa (antes de sair)",
    };
    for (const x of passos.rows) {
      const motivo = x.motivo ? (x.motivo === "outro" && x.observacao ? x.observacao : (NOME_DO_MOTIVO_DA_ENTREGA[x.motivo as MotivoNaoEntregue] ?? x.motivo)) : "";
      const texto = x.tipo === "nao_entregue" ? `Não entregue: ${motivo}` : (TEXTO_DO_PASSO[x.tipo] ?? x.tipo);
      const t = deQual.get(x.entrega_id)!.tentativa;
      add({ id: `entrega-passo-${x.id}`, em: x.em, tipo: "entrega", texto: t > 1 ? `${texto} (${t}ª tentativa)` : texto, quem: x.por, onde: null, parte: null, atraso: x.tipo === "nao_entregue" });
    }
    for (const x of problemas.rows)
      add({
        id: `entrega-problema-${x.id}`,
        em: x.em,
        tipo: "alerta",
        texto: `Problema na entrega: ${x.motivo === "outro" && x.observacao ? x.observacao : NOME_DO_PROBLEMA[x.motivo]} (aviso ao caixa e ao supervisor)`,
        quem: x.por,
        onde: null,
        parte: null,
        atraso: true,
      });
    for (const x of erros.rows) add({ id: `entrega-codigo-${x.id}`, em: x.em, tipo: "alerta", texto: "Código da entrega errado", quem: x.por, onde: null, parte: null, atraso: true });
    for (const x of liberacoes.rows)
      add({
        id: `entrega-liberacao-${x.id}`,
        em: x.em,
        tipo: "entrega",
        texto: `${x.tipo === "sem_codigo" ? "Liberou a entrega sem o código" : "Deu mais 3 tentativas para o código"}: ${x.motivo}`,
        quem: x.por,
        onde: null,
        parte: null,
        atraso: false,
      });
  }

  const fim = (await sql<{ situacao: string; por: string; em: Date }>`SELECT f.situacao, coalesce(u.nome, ${AUTOR_DO_PROVEDOR_PIX}) AS por, f.em FROM pedido_fim f LEFT JOIN usuario u ON u.id = f.por WHERE f.pedido_id = ${p.id}`.execute(db)).rows[0];
  if (fim) add({ id: `fim-${p.id}`, em: fim.em, tipo: "fim", texto: fim.situacao === "cancelado" ? "Pedido cancelado" : "Pedido fechado", quem: fim.por, onde: null, parte: null, atraso: false });

  ev.sort((a, b) => a.em.getTime() - b.em.getTime() || a.ordem - b.ordem);
  const eventos: EventoDaLinhaDoTempo[] = ev.map((e, i) => ({
    id: e.id,
    em: e.em.toISOString(),
    tipo: e.tipo,
    texto: e.texto,
    quem: e.quem,
    onde: e.onde,
    parte: e.parte,
    desdeAnteriorS: i === 0 ? null : Math.round((e.em.getTime() - ev[i - 1]!.em.getTime()) / 1000),
    atraso: e.atraso,
  }));

  // Tempos de cada parte enviada.
  const s = (a: Date, b: Date) => Math.max(0, (b.getTime() - a.getTime()) / 1000);
  const tempos = rodadas.map((r) => {
    const etapas: TempoDaEtapa[] = [];
    const vistos = tickets.filter((t) => t.parte === r.numero && t.recebido_em).map((t) => t.recebido_em!);
    if (vistos.length) {
      const seg = s(r.enviada_em, new Date(Math.max(...vistos.map((v) => v.getTime()))));
      etapas.push({ rotulo: "Até a cozinha ver", segundos: seg, padraoS: null, atraso: seg > ATRASO_COZINHA_VER_S });
    }
    const itensDaParte = [...new Map(toques.filter((t) => t.parte === r.numero).map((t) => [t.item, t])).values()];
    const repetidos = new Map<string, number>();
    for (const it0 of itensDaParte) {
      const n = (repetidos.get(it0.descricao) ?? 0) + 1;
      repetidos.set(it0.descricao, n);
      const it = n > 1 ? { ...it0, descricao: `${it0.descricao} (${n}º)` } : it0;
      const inicio = ultimo(it.item, "preparo");
      const pronto = ultimo(it.item, "pronto");
      const enviado = ultimo(it.item, "enviado");
      if (inicio) etapas.push({ rotulo: `${it.descricao}: espera até iniciar`, segundos: s(it.criado_em, inicio.em), padraoS: null, atraso: false });
      if (inicio && pronto && pronto.em >= inicio.em) {
        const seg = s(inicio.em, pronto.em);
        etapas.push({ rotulo: `${it.descricao}: preparo`, segundos: seg, padraoS: inicio.prazo_s, atraso: inicio.prazo_s !== null && seg > inicio.prazo_s });
      }
      if (pronto && enviado && enviado.em >= pronto.em) etapas.push({ rotulo: `${it.descricao}: no elevador`, segundos: s(pronto.em, enviado.em), padraoS: null, atraso: false });
    }
    for (const a of avisos.filter((x) => x.numero === r.numero && !x.eventos.some((e) => e.tipo === "desfeito"))) {
      const nome = a.parte_ret === "tudo" ? "" : ` (${a.parte_ret})`;
      const peguei = a.eventos.find((e) => e.tipo === "peguei");
      const entregue = a.eventos.find((e) => e.tipo === "entregue");
      if (peguei) {
        const seg = s(a.criada_em, new Date(peguei.em));
        etapas.push({ rotulo: `Até pegar${nome}`, segundos: seg, padraoS: ATRASO_PEGAR_S, atraso: seg > ATRASO_PEGAR_S });
      }
      if (peguei && entregue) etapas.push({ rotulo: `Até entregar${nome}`, segundos: s(new Date(peguei.em), new Date(entregue.em)), padraoS: null, atraso: false });
    }
    const fimDaEntrega = [
      ...marcadas.filter((m) => m.numero === r.numero).map((m) => m.em),
      ...avisos.filter((a) => a.numero === r.numero).flatMap((a) => a.eventos.filter((e) => e.tipo === "entregue").map((e) => new Date(e.em))),
    ];
    if (fimDaEntrega.length) etapas.push({ rotulo: "Do envio até a entrega", segundos: s(r.enviada_em, new Date(Math.max(...fimDaEntrega.map((d) => d.getTime())))), padraoS: null, atraso: false });
    return { parte: r.numero, etapas };
  });

  return {
    id: p.id,
    rotulo: rotulo(p, mesas),
    canal: p.origem,
    senha: p.senha === null ? null : textoDaSenha(p.senha),
    situacao: p.situacao,
    abertoEm: p.aberto_em.toISOString(),
    abertoPor: p.aberto_por,
    totalCentavos: p.total,
    fuso: p.fuso,
    eventos,
    tempos,
  };
}
