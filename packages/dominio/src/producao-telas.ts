/**
 * Telas da produção (E14; RC-10; decisão 0035).
 *
 * - Cada tablet (estação) mostra uma tela: "tudo" (ainda não escolhida), "geral" (todos os tipos da
 *   cozinha), "tipos" (os tipos escolhidos: Hambúrgueres, Pratos, a Cafeteria) ou "elevador" (os pedidos
 *   da cozinha por mesa, com o botão Enviar). Quem escolhe é quem cuida das estações.
 * - Cada item do ticket anda: Novo → Na fila → Em preparo → Pronto (→ Enviado, no elevador). Pular a
 *   fila vale; "Pronto" direto também (atalho "tudo pronto"). Toque numa situação que já passou (toque
 *   duplo, outro tablet) não muda nada. Desfazer: o último toque do item, do mesmo tablet, em até 30 s.
 * - Cada toque fica com quem está ativo no tablet (login por código, RC-12), o tablet e a hora do banco. Na tela da
 *   cafeteria operam também o atendente, o supervisor e os gerentes (`producao.cafeteria`, decisão 0064).
 *   O relógio do preparo usa a hora gravada e o prazo gravado no início: tablet que desliga e volta
 *   mostra o relógio certo (critério 10).
 * - Nada aqui mexe no estoque nem gera ticket: a baixa é uma só, no envio (RC-01).
 * - Item tirado do pedido depois do envio (E13 parte 2) aparece com a quantidade nova e destaque;
 *   tirado por inteiro, fica "Cancelado" e não aceita toque.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAviso } from "./avisos";
import { textoDoAlertaDeAlergia } from "./clube-membro-comum";
import { ErroDeRegra } from "./erros";
import { acaoDeOperar, aindaOpera, atorDaEstacao, erroDaReleitura, exigirEstacao, tirarQuemNaoOpera } from "./estacao";
import type { Acao } from "./permissoes";
import { travarListaParaLer } from "./posicao";
import { aplicarNumeros, nomeDaMesa } from "./mesas";
import { numerosGravados } from "./mesas-numeros";
import { primeiroNome } from "./loja-acompanhar-comum";
import { textoDaSenha } from "./pedidos-comum";
import { JANELA_HORAS } from "./producao-entrega";
import {
  DESFAZER_S,
  ORDEM_DA_SITUACAO,
  resumoDaProducao,
  TELAS,
  type CartaoNaTela,
  type FilaDaTela,
  type Situacao,
  type SituacaoNaProducao,
  type TelaDaEstacao,
  type Toque,
} from "./producao-comum";
import { exigir, type Ator } from "./sessao";
import { naoDesfeito } from "./toque-que-vale";
import { validar } from "./validar";

const MAIOR_ID = 2_147_483_647;
/** Pronto (ou enviado) continua na tela por 2 minutos: dá para ver e desfazer. */
const FICA_NA_TELA_S = 120;
/** Itens por toque ("tudo pronto" num cartão grande). */
const ITENS_POR_TOQUE = 50;
/** Item em Novo há mais que isso: destaque na Geral e aviso ao supervisor (hipótese da decisão 0035). */
export const PARADO_DEPOIS_S = 5 * 60;
export const PRAZO_PADRAO_S = 600;

// ---------------------------------------------------------------- configuração da tela

type ConfigDaTela = { tela: TelaDaEstacao; tipos: number[] };

async function configDaEstacao(db: Banco, estacaoId: number): Promise<ConfigDaTela> {
  const r = await sql<{ tela: TelaDaEstacao; tipos: number[] }>`
    SELECT tela, tipos FROM estacao_tela WHERE estacao_id = ${estacaoId} ORDER BY id DESC LIMIT 1`.execute(db);
  return r.rows[0] ?? { tela: "tudo", tipos: [] };
}

const esquemaDaTela = z
  .object({
    estacaoId: z.number({ error: "Estação inválida." }).int().positive().max(MAIOR_ID),
    tela: z.enum(TELAS, { error: "Escolha a tela." }),
    tipos: z.array(z.number().int().positive().max(MAIOR_ID)).max(50).default([]),
  })
  .strict()
  .refine((d) => (d.tela === "tipos") === d.tipos.length > 0, { message: "Na tela por tipo, escolha pelo menos um tipo (e só nela)." });

/**
 * Quem cuida das estações escolhe a tela de cada tablet (fica registrado; a última vale). Quem está no tablet e não opera
 * a tela nova sai dele na mesma hora (decisão 0064): o atendente que estava na cafeteria não fica preso num tablet que
 * virou da cozinha. A saída fica na presença (hora e motivo) e na auditoria, em nome da pessoa; nada é apagado.
 */
export async function escolherTelaDaEstacao(db: Banco, ator: Ator | null, dados: unknown): Promise<ConfigDaTela> {
  const quem = await exigir(db, ator, "estacoes.gerenciar", { tipo: "estacao" });
  const d = validar(esquemaDaTela, dados);
  const tipos = [...new Set(d.tipos)].sort((a, b) => a - b);
  return db.transaction().execute(async (trx) => {
    // 1ª trava: a lista de tipos, compartilhada. Quem muda a área de um tipo (`salvarTipoDeProducao`) pega a mesma trava,
    // exclusiva: esta troca nunca lê a área antiga de um tipo que está mudando (senão o atendente ficaria preso num tablet
    // que virou da cozinha). Depois, a estação. A ordem é a mesma da gravação do tipo: lista de tipos, depois estações.
    await travarListaParaLer(trx, "tipo_producao");
    const e = (await sql<{ id: number }>`SELECT id FROM estacao WHERE id = ${d.estacaoId} AND unidade_id = ${quem.unidadeId} AND revogada_em IS NULL FOR UPDATE`.execute(trx)).rows[0];
    if (!e) throw new ErroDeRegra("nao_encontrado", "Estação não encontrada.");
    if (tipos.length) {
      const ok = await sql<{ n: number }>`SELECT count(*)::int AS n FROM tipo_producao WHERE id = ANY(${tipos}::int[]) AND ativo`.execute(trx);
      if (ok.rows[0]!.n !== tipos.length) throw new ErroDeRegra("dados_invalidos", "Tipo de produção não encontrado.");
    }
    const atual = await configDaEstacao(trx, e.id);
    if (atual.tela === d.tela && atual.tipos.join() === tipos.join()) return atual;
    await sql`INSERT INTO estacao_tela (estacao_id, tela, tipos, por) VALUES (${e.id}, ${d.tela}, ${tipos}::int[], ${quem.usuarioId})`.execute(trx);
    // Quem não opera a tela nova (a mesma regra de cada toque: `acaoDeOperar`) sai agora. A estação já está travada (FOR
    // UPDATE acima): ninguém entra, sai nem toca nela até esta transação terminar.
    const sairam = await tirarQuemNaoOpera(trx, e.id, { por: quem.usuarioId, motivo: "tela_trocada" });
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "estacoes.gerenciar",
      resultado: "permitido",
      alvoTipo: "estacao",
      alvoId: e.id,
      detalhes: { operacao: "tela", tela: d.tela, tipos, sairam },
      ip: quem.ip,
    });
    return { tela: d.tela, tipos };
  });
}

/** A tela de cada estação da unidade (para a página Estações). */
export async function telasDasEstacoes(db: Banco, ator: Ator | null): Promise<{ estacaoId: number; tela: TelaDaEstacao; tipos: number[] }[]> {
  const quem = await exigir(db, ator, "estacoes.ver", { tipo: "estacao" });
  const r = await sql<{ estacao_id: number; tela: TelaDaEstacao | null; tipos: number[] | null }>`
    SELECT e.id AS estacao_id, t.tela, t.tipos FROM estacao e
    LEFT JOIN LATERAL (SELECT tela, tipos FROM estacao_tela x WHERE x.estacao_id = e.id ORDER BY x.id DESC LIMIT 1) t ON true
    WHERE e.unidade_id = ${quem.unidadeId} AND e.revogada_em IS NULL ORDER BY e.id`.execute(db);
  return r.rows.map((x) => ({ estacaoId: x.estacao_id, tela: x.tela ?? "tudo", tipos: x.tipos ?? [] }));
}

// ---------------------------------------------------------------- leitura: a fila da tela

export type LinhaDoItem = {
  item_id: string;
  ticket_id: number;
  rodada_id: number;
  produto_id: number;
  /** Prioridade manual do pedido ligada (tela Geral; E16): desde quando. */
  prioridade_em: Date | null;
  pedido_item_id: number;
  descricao: string;
  quantidade: number;
  pedido_qtd: number;
  tiradas_pedido: number;
  tipo_producao_id: number;
  tipo_producao: string;
  area: "cozinha" | "cafeteria";
  criado_em: Date;
  pedido_id: number;
  tipo_pedido: "mesa" | "balcao" | "retirada";
  mesa: string | null;
  nome: string | null;
  tempo_s: number | null;
  situacao: Situacao | null;
  situacao_em: Date | null;
  prazo_s: number | null;
  ultimo_id: string | null;
  ultimo_estacao: number | null;
  ultimo_em: Date | null;
};

/**
 * Os itens dos tickets recentes da unidade, com a situação de agora (o último toque não desfeito) e o
 * último toque (para Desfazer). `tipos` nulo: todos. Também serve a gestão e o atendente.
 */
export async function itensDaUnidade(
  db: Banco,
  unidadeId: number,
  /** `semTextos`: sem a descrição do item nem o nome do pedido (a previsão da fila não usa; o papel do totem não lê). */
  filtro: { tipos?: number[] | null; area?: "cozinha" | null; pedidoId?: number; ticketItemIds?: number[]; semTextos?: boolean },
): Promise<LinhaDoItem[]> {
  // Uma busca por item, direto no índice (ticket_item_id, id DESC): o último toque que vale (não é
  // "desfeito" nem foi desfeito). Não varre o histórico inteiro, que só cresce (RC-17).
  const r = await sql<LinhaDoItem>`
    SELECT i.id::text AS item_id, i.ticket_id, t.rodada_id, i.produto_id, pp.ligada_em AS prioridade_em, i.pedido_item_id,
      ${filtro.semTextos ? sql`''::text` : sql`i.descricao`} AS descricao, i.quantidade,
      pi.quantidade AS pedido_qtd,
      coalesce((SELECT sum(c.quantidade)::int FROM pedido_item_cancelamento c WHERE c.pedido_item_id = pi.id), 0) AS tiradas_pedido,
      t.tipo_producao_id, tp.nome AS tipo_producao, tp.area, t.criado_em,
      p.id AS pedido_id, p.tipo AS tipo_pedido, p.mesa, ${filtro.semTextos ? sql`NULL::text` : sql`p.nome`} AS nome,
      pr.tempo_preparo_min * 60 AS tempo_s,
      v.situacao, v.em AS situacao_em, v.prazo_s,
      v.id::text AS ultimo_id, v.estacao_id AS ultimo_estacao, v.em AS ultimo_em
    FROM producao_ticket_item i
    JOIN producao_ticket t ON t.id = i.ticket_id
    JOIN tipo_producao tp ON tp.id = t.tipo_producao_id
    JOIN pedido_item pi ON pi.id = i.pedido_item_id
    JOIN pedido_rodada ro ON ro.id = t.rodada_id
    JOIN pedido p ON p.id = ro.pedido_id
    JOIN produto pr ON pr.id = i.produto_id
    LEFT JOIN LATERAL (
      SELECT x.id, x.situacao, x.em, x.prazo_s, x.estacao_id FROM producao_item_evento x
      WHERE x.ticket_item_id = i.id AND x.situacao <> 'desfeito'
        AND ${naoDesfeito("x")}
      ORDER BY x.id DESC LIMIT 1) v ON true
    LEFT JOIN LATERAL (
      SELECT CASE WHEN x.ligada THEN x.em END AS ligada_em FROM pedido_prioridade x WHERE x.pedido_id = p.id ORDER BY x.id DESC LIMIT 1) pp ON true
    WHERE p.unidade_id = ${unidadeId}
      -- Só ticket de rodada ENVIADA (defesa extra da sondagem de 29/12/2026, A4; migração 0182): o ticket nasce no envio, na
      -- mesma transação; um ticket gravado fora do envio (rodada ainda aberta) nunca aparece nas telas.
      AND ro.estado = 'enviada'
      AND t.criado_em > now() - make_interval(hours => ${JANELA_HORAS})
      -- Pedido encerrado (entregue e pago, ou cancelado inteiro) sai das telas.
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)
      ${filtro.tipos ? sql`AND t.tipo_producao_id = ANY(${filtro.tipos}::int[])` : sql``}
      ${filtro.area ? sql`AND tp.area = ${filtro.area}` : sql``}
      ${filtro.pedidoId !== undefined ? sql`AND p.id = ${filtro.pedidoId}` : sql``}
      ${filtro.ticketItemIds ? sql`AND i.id = ANY(${filtro.ticketItemIds}::bigint[])` : sql``}
    ORDER BY t.id, i.id`.execute(db);
  return r.rows;
}

/** Quantas unidades do item do ticket ainda valem depois do que foi tirado do pedido. */
export function quantasValem(l: Pick<LinhaDoItem, "quantidade" | "pedido_qtd" | "tiradas_pedido">): number {
  if (l.tiradas_pedido <= 0) return l.quantidade;
  const resta = Math.max(0, l.pedido_qtd - l.tiradas_pedido);
  // Arredonda para cima: nunca mostra "Cancelado" enquanto ainda vale alguma parte.
  return Math.ceil((l.quantidade * resta) / l.pedido_qtd);
}

export function rotuloDoPedido(l: Pick<LinhaDoItem, "tipo_pedido" | "mesa" | "nome" | "pedido_id">, mesas: Map<string, string>): string {
  if (l.tipo_pedido === "mesa") return (l.mesa && mesas.get(l.mesa)) || "Mesa";
  const tipo = l.tipo_pedido === "balcao" ? "Balcão" : "Retirada";
  return l.nome ? `${tipo}: ${l.nome}` : `${tipo} ${l.pedido_id}`;
}

/**
 * O nome do pedido nos textos que ficam GRAVADOS (avisos e alertas: a tabela `aviso` só aceita inserção; revisão do PR 493,
 * M1). Nos pedidos online (a loja online e o totem: os que têm `loja_pedido`) o nome é de quem pediu e sai depois (LGPD,
 * migração 0137): no texto vai a senha do dia ("senha 012"), quando houver, ou nada (o rótulo fica com o número do pedido).
 * Os outros pedidos (salão, balcão, mesa) ficam com o nome de sempre. Devolve o nome a usar de cada pedido.
 */
export async function nomesParaTextoGravado(db: Banco, pedidos: readonly { pedido_id: number; nome: string | null }[]): Promise<Map<number, string | null>> {
  const ids = [...new Set(pedidos.map((p) => p.pedido_id))];
  const online = new Map<number, number | null>();
  if (ids.length)
    for (const x of (
      await sql<{ pedido_id: number; senha: number | null }>`
        SELECT o.pedido_id, (SELECT s.numero FROM pedido_senha s WHERE s.pedido_id = o.pedido_id) AS senha
        FROM loja_pedido o WHERE o.pedido_id = ANY(${ids}::int[])`.execute(db)
    ).rows)
      online.set(x.pedido_id, x.senha);
  return new Map(pedidos.map((p) => [p.pedido_id, online.has(p.pedido_id) ? (online.get(p.pedido_id) != null ? `senha ${textoDaSenha(online.get(p.pedido_id)!)}` : null) : p.nome]));
}

/**
 * O pedido nos textos GRAVADOS das entregas (avisos e alertas; revisão do PR 493, 2ª rodada): o pedido online vira "pedido 123"
 * (ou "pedido da senha 012"), nunca o nome de quem pediu; outro pedido (não online), "pedido de Ana" (o primeiro nome).
 */
export async function pedidoNoTextoGravado(db: Banco, pedidoId: number, nome: string | null): Promise<string> {
  const n = (await nomesParaTextoGravado(db, [{ pedido_id: pedidoId, nome }])).get(pedidoId) ?? null;
  if (n !== null && n === nome) return `pedido de ${primeiroNome(nome) ?? pedidoId}`;
  return n ? `pedido da ${n}` : `pedido ${pedidoId}`;
}

export async function nomesDasMesas(db: Banco, unidadeId: number): Promise<Map<string, string>> {
  return new Map(aplicarNumeros(await numerosGravados(db, unidadeId)).map((m) => [m.codigo, nomeDaMesa(m)]));
}

/** Monta os cartões (um por ticket) e tira os que já saíram da tela. */
/**
 * A senha do dia dos pedidos dos cartões (migrações 0123 e 0147: os do totem e os do app para retirar). Lida à parte, e só pela gestão e pela
 * estação: o `itensDaUnidade` também serve a loja (o papel `erp_loja` não lê as senhas).
 */
async function senhasDosPedidos(db: Banco, linhas: LinhaDoItem[]): Promise<Map<number, string>> {
  const ids = [...new Set(linhas.map((l) => l.pedido_id))];
  if (!ids.length) return new Map();
  const r = await sql<{ pedido_id: number; numero: number }>`SELECT pedido_id, numero FROM pedido_senha WHERE pedido_id = ANY(${ids}::int[])`.execute(db);
  return new Map(r.rows.map((x) => [x.pedido_id, textoDaSenha(x.numero)]));
}

function montarCartoes(
  linhas: LinhaDoItem[],
  mesas: Map<string, string>,
  agora: Date,
  ctx: { estacaoId: number | null; tela: TelaDaEstacao },
  senhas: Map<number, string>,
): CartaoNaTela[] {
  const porTicket = new Map<number, CartaoNaTela & { _ativo: boolean }>();
  const agoraMs = agora.getTime();
  for (const l of linhas) {
    const situacao: Situacao = l.situacao ?? "novo";
    const quantidade = quantasValem(l);
    const cancelado = quantidade === 0;
    const desde = (l.situacao_em ?? l.criado_em).toISOString();
    const recente = l.situacao_em ? agoraMs - l.situacao_em.getTime() < FICA_NA_TELA_S * 1000 : false;
    // Fica na tela: o que falta fazer; o pronto/enviado só por 2 minutos, salvo na Geral (pronto da
    // cozinha espera o elevador) e no Elevador (o pronto espera o Enviar).
    const esperaElevador = situacao === "pronto" && l.area === "cozinha" && (ctx.tela === "geral" || ctx.tela === "tudo" || ctx.tela === "elevador");
    const ativo = !cancelado && (ORDEM_DA_SITUACAO[situacao] < ORDEM_DA_SITUACAO.pronto || esperaElevador || recente);
    const podeDesfazer =
      ctx.estacaoId !== null && l.ultimo_id !== null && l.ultimo_estacao === ctx.estacaoId && l.ultimo_em !== null && agoraMs - l.ultimo_em.getTime() < DESFAZER_S * 1000;
    const c =
      porTicket.get(l.ticket_id) ??
      ({
        ticketId: l.ticket_id,
        pedidoId: l.pedido_id,
        rotulo: rotuloDoPedido(l, mesas),
        senha: senhas.get(l.pedido_id) ?? null,
        tipoPedido: l.tipo_pedido,
        tipoProducaoId: l.tipo_producao_id,
        tipoProducao: l.tipo_producao,
        area: l.area,
        criadoEm: l.criado_em.toISOString(),
        prioridade: l.prioridade_em !== null,
        itens: [],
        _ativo: false,
      } as CartaoNaTela & { _ativo: boolean });
    c.itens.push({
      id: Number(l.item_id),
      pedidoItemId: l.pedido_item_id,
      descricao: l.descricao,
      quantidade,
      tiradas: l.quantidade - quantidade,
      cancelado,
      situacao,
      desde,
      prazoS: situacao === "preparo" ? l.prazo_s : (l.tempo_s ?? PRAZO_PADRAO_S),
      alerta: null,
      desfazer: podeDesfazer ? { eventoId: Number(l.ultimo_id), ate: new Date(l.ultimo_em!.getTime() + DESFAZER_S * 1000).toISOString() } : null,
    });
    c._ativo ||= ativo;
    porTicket.set(l.ticket_id, c);
  }
  return [...porTicket.values()].filter((c) => c._ativo).map(({ _ativo, ...c }) => c);
}

function filtroDaTela(cfg: ConfigDaTela): { tipos: number[] | null; area: "cozinha" | null } {
  if (cfg.tela === "tipos") return { tipos: cfg.tipos, area: null };
  if (cfg.tela === "geral" || cfg.tela === "elevador") return { tipos: null, area: "cozinha" };
  return { tipos: null, area: null };
}

async function nomesDosTipos(db: Banco, ids: number[]): Promise<{ id: number; nome: string }[]> {
  if (!ids.length) return [];
  return (await sql<{ id: number; nome: string }>`SELECT id, nome FROM tipo_producao WHERE id = ANY(${ids}::int[]) ORDER BY ordem, nome`.execute(db)).rows;
}

/**
 * O alerta de alergia de cada item dos cartões (Clube, parte 5 da 0072, H33): pela função estreita do banco, que só responde
 * para tickets em andamento, de membro do Clube com alergia, nos itens do titular (nunca nos "para outra pessoa"). Só os
 * nomes das alergias; o ticket não muda (RC-01: nenhum ticket novo, nenhuma baixa).
 */
export const ALERTAS_INDISPONIVEIS = "Alertas de alergia indisponíveis: pergunte ao cliente";
async function comAlertasDeAlergia(db: Banco, cartoes: CartaoNaTela[]): Promise<CartaoNaTela[]> {
  const ids = cartoes.flatMap((c) => c.itens.map((i) => i.id));
  if (!ids.length) return cartoes;
  const alertas = new Map<number, string>();
  try {
    for (let i = 0; i < ids.length; i += 2000) {
      const r = await sql<{ ticket_item_id: string; nomes: string[]; outra: boolean }>`
        SELECT ticket_item_id::text, nomes, outra FROM producao_alertas_de_alergia(${ids.slice(i, i + 2000)}::bigint[])`.execute(db);
      for (const x of r.rows) alertas.set(Number(x.ticket_item_id), textoDoAlertaDeAlergia(x.nomes, x.outra));
    }
  } catch (erro) {
    // A tela da cozinha nunca cai por causa do alerta (revisão do PR 404, item 5): sem a resposta do banco, todo item diz para
    // perguntar ao cliente, e o erro fica no registro (sem dado pessoal).
    console.error(JSON.stringify({ nivel: "erro", mensagem: "alertas de alergia indisponíveis na produção", erro: erro instanceof Error ? erro.message : String(erro) }));
    return cartoes.map((c) => ({ ...c, itens: c.itens.map((i) => ({ ...i, alerta: ALERTAS_INDISPONIVEIS })) }));
  }
  if (!alertas.size) return cartoes;
  return cartoes.map((c) => ({ ...c, itens: c.itens.map((i) => ({ ...i, alerta: alertas.get(i.id) ?? null })) }));
}

/** A fila da tela e o que foi lido para montá-la (quem faz o gargalo usa as mesmas linhas, sem ler a fila de novo). */
export type FilaLida = { fila: FilaDaTela; unidadeId: number; agora: Date; linhas: LinhaDoItem[] };

/** Confere o aparelho e lê a fila da tela dele, uma vez. */
export async function lerFilaDaTela(db: Banco, token: string | null | undefined): Promise<FilaLida> {
  const e = await exigirEstacao(db, token);
  const cfg = await configDaEstacao(db, e.id);
  const agora = (await sql<{ agora: Date }>`SELECT now() AS agora`.execute(db)).rows[0]!.agora;
  const linhas = await itensDaUnidade(db, e.unidade_id, filtroDaTela(cfg));
  const fila: FilaDaTela = {
    agora: agora.toISOString(),
    tela: cfg.tela,
    tipos: await nomesDosTipos(db, cfg.tipos),
    cartoes: await comAlertasDeAlergia(db, montarCartoes(linhas, await nomesDasMesas(db, e.unidade_id), agora, { estacaoId: e.id, tela: cfg.tela }, await senhasDosPedidos(db, linhas))),
  };
  return { fila, unidadeId: e.unidade_id, agora, linhas };
}

/** O que o tablet mostra (pelo token da estação; não precisa de pessoa ativa para ver). */
export async function filaDaTela(db: Banco, token: string | null | undefined): Promise<FilaDaTela> {
  return (await lerFilaDaTela(db, token)).fila;
}

/** A visão da gestão (supervisor, gerente): tudo da unidade, só para ver (não muda situação). */
export async function painelDaProducao(db: Banco, ator: Ator | null): Promise<FilaDaTela> {
  const quem = await exigir(db, ator, "producao.ver", { tipo: "producao" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const agora = (await sql<{ agora: Date }>`SELECT now() AS agora`.execute(db)).rows[0]!.agora;
  const linhas = await itensDaUnidade(db, quem.unidadeId, { tipos: null, area: null });
  const cartoes = montarCartoes(linhas, await nomesDasMesas(db, quem.unidadeId), agora, { estacaoId: null, tela: "tudo" }, await senhasDosPedidos(db, linhas));
  return { agora: agora.toISOString(), tela: "tudo", tipos: [], cartoes: await comAlertasDeAlergia(db, cartoes) };
}

/** Situação de cada item do pedido na produção (para a comanda do atendente e a página da mesa). */
export async function situacoesDoPedido(db: Banco, unidadeId: number, pedidoId: number): Promise<Map<number, SituacaoNaProducao>> {
  const linhas = await itensDaUnidade(db, unidadeId, { pedidoId });
  const porItem = new Map<number, Situacao[]>();
  for (const l of linhas) if (quantasValem(l) > 0) porItem.set(l.pedido_item_id, [...(porItem.get(l.pedido_item_id) ?? []), l.situacao ?? "novo"]);
  const r = new Map<number, SituacaoNaProducao>();
  for (const [id, partes] of porItem) r.set(id, resumoDaProducao(partes)!);
  return r;
}

// ---------------------------------------------------------------- toques

type QuemOpera = { e: Awaited<ReturnType<typeof exigirEstacao>>; quem: Ator; acao: Acao };

/**
 * 1ª leitura, fora da transação: quem está ativo e se opera esta tela (recusa cedo, com registro). Fecha as presenças
 * vencidas aqui, antes de qualquer trava (fechar trava a estação para gravar).
 */
async function quemOpera(db: Banco, token: string | null | undefined, ip: string | null): Promise<QuemOpera> {
  const e = await exigirEstacao(db, token);
  const ator = await atorDaEstacao(db, token, { ip });
  if (!ator) throw new ErroDeRegra("nao_autenticado", "Ninguém ativo nesta tela. Toque na sua foto e digite seu código.");
  // Na tela da cafeteria basta producao.cafeteria (cozinha, atendente, supervisor e gerentes; decisão 0064); nas outras,
  // producao.operar.
  const acao = await acaoDeOperar(db, await configDaEstacao(db, e.id));
  const quem = await exigir(db, ator, acao, { tipo: "estacao", id: e.id });
  return { e, quem, acao };
}

/**
 * O toque, numa transação que começa travando a estação com FOR SHARE: a troca de tela (FOR UPDATE) espera o toque acabar,
 * e o toque que chega depois da troca espera a troca acabar. Com a trava, relê quem está ativo e a tela: o toque só é
 * gravado em nome de quem ainda está ativo e ainda opera a tela que vale agora; senão é recusado (e registrado). A
 * permissão e os itens que a tela mostra saem da mesma leitura da configuração (`cfg`), feita depois da trava.
 * Ordem das travas: estação (FOR SHARE), depois os itens (FOR UPDATE, em ordem de id). Ninguém trava itens e depois a
 * estação, então não há impasse.
 */
async function naTelaTravada<T>(db: Banco, op: QuemOpera, fazer: (trx: Banco, cfg: ConfigDaTela) => Promise<T>): Promise<T> {
  const r = await db.transaction().execute(async (trx) => {
    await sql`SELECT id FROM estacao WHERE id = ${op.e.id} FOR SHARE`.execute(trx);
    const releitura = await aindaOpera(trx, op.e, op.quem);
    if (releitura !== "ok") return { recusa: releitura };
    return { recusa: null, valor: await fazer(trx, await configDaEstacao(trx, op.e.id)) };
  });
  if (r.recusa !== null) {
    // Registrado fora da transação, para a recusa não se perder. Motivo `turno_acabou` quando o turno de quem tocou
    // acabou no meio do toque; `ativo_mudou` quando a pessoa saiu ou a tela mudou.
    await auditar(db, { usuarioId: op.quem.usuarioId, acao: op.acao, resultado: "recusado", alvoTipo: "estacao", alvoId: op.e.id, detalhes: { motivo: r.recusa }, ip: op.quem.ip });
    throw erroDaReleitura(r.recusa);
  }
  return r.valor;
}

/** Trava os itens (em ordem de id: dois tablets ao mesmo tempo não se travam um ao outro). */
async function travarItens(trx: Banco, ids: number[]) {
  await sql`SELECT id FROM producao_ticket_item WHERE id = ANY(${ids}::bigint[]) ORDER BY id FOR UPDATE`.execute(trx);
}

const esquemaDoToque = z
  .object({
    ticketItemIds: z.array(z.number().int().positive().max(Number.MAX_SAFE_INTEGER), { error: "Itens inválidos." }).min(1, "Itens inválidos.").max(ITENS_POR_TOQUE, "Itens inválidos."),
    para: z.enum(["fila", "preparo", "pronto"], { error: "Situação inválida." }),
  })
  .strict();

/**
 * Fila, Iniciar ou Pronto em um ou mais itens (o atalho "tudo pronto" manda todos os do cartão).
 * Só itens que esta tela mostra. O que já passou dessa situação fica como está (sem erro: toque duplo
 * ou outro tablet foi antes). Devolve os toques gravados.
 */
export async function tocarItens(db: Banco, token: string | null | undefined, dados: unknown, ctx: { ip?: string | null } = {}): Promise<{ mudados: number[]; iguais: number[] }> {
  const d = validar(esquemaDoToque, dados);
  const op = await quemOpera(db, token, ctx.ip ?? null);
  const { e, quem } = op;
  const ids = [...new Set(d.ticketItemIds)].sort((a, b) => a - b);
  return naTelaTravada(db, op, async (trx, cfg) => {
    if (cfg.tela === "elevador") throw new ErroDeRegra("conflito", "Na tela do Elevador só se envia o que está pronto.");
    await travarItens(trx, ids);
    const linhas = await itensDaUnidade(trx, e.unidade_id, { ...filtroDaTela(cfg), ticketItemIds: ids });
    if (linhas.length !== ids.length) throw new ErroDeRegra("nao_encontrado", "Item não encontrado nesta tela.");
    const mudados: number[] = [];
    const iguais: number[] = [];
    for (const l of linhas) {
      const id = Number(l.item_id);
      const agora: Situacao = l.situacao ?? "novo";
      if (ORDEM_DA_SITUACAO[agora] >= ORDEM_DA_SITUACAO[d.para]) {
        iguais.push(id);
        continue;
      }
      if (quantasValem(l) === 0) throw new ErroDeRegra("conflito", "Este item foi tirado do pedido.");
      const prazo = d.para === "preparo" ? Math.min(10_800, Math.max(60, l.tempo_s ?? PRAZO_PADRAO_S)) : null;
      await sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, prazo_s, por, estacao_id) VALUES (${id}, ${d.para as Toque}, ${prazo}, ${quem.usuarioId}, ${e.id})`.execute(trx);
      mudados.push(id);
    }
    return { mudados, iguais };
  });
}

const esquemaDoEnvio = z.object({ pedidoId: z.number({ error: "Pedido inválido." }).int().positive().max(MAIOR_ID) }).strict();

/**
 * Elevador: Enviar os itens prontos da cozinha deste pedido (o que ainda não está pronto fica). Repetir
 * não muda nada (devolve vazio).
 */
export async function enviarPeloElevador(db: Banco, token: string | null | undefined, dados: unknown, ctx: { ip?: string | null } = {}): Promise<{ enviados: number[] }> {
  const d = validar(esquemaDoEnvio, dados);
  const op = await quemOpera(db, token, ctx.ip ?? null);
  const { e, quem } = op;
  return naTelaTravada(db, op, async (trx, cfg) => {
    if (cfg.tela !== "elevador") throw new ErroDeRegra("conflito", "Enviar é na tela do Elevador.");
    const todos = await itensDaUnidade(trx, e.unidade_id, { area: "cozinha", pedidoId: d.pedidoId });
    if (!todos.length) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado na cozinha.");
    await travarItens(
      trx,
      todos.map((l) => Number(l.item_id)),
    );
    // Relê depois da trava: outro tablet pode ter mudado no meio.
    const linhas = await itensDaUnidade(trx, e.unidade_id, { area: "cozinha", pedidoId: d.pedidoId });
    const prontos = linhas.filter((l) => l.situacao === "pronto" && quantasValem(l) > 0).map((l) => Number(l.item_id));
    for (const id of prontos) await sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, por, estacao_id) VALUES (${id}, 'enviado', ${quem.usuarioId}, ${e.id})`.execute(trx);
    return { enviados: prontos };
  });
}

const esquemaDoDesfazer = z.object({ eventoId: z.number({ error: "Toque inválido." }).int().positive().max(Number.MAX_SAFE_INTEGER) }).strict();

/** Desfaz o último toque do item: só deste tablet, em até 30 s, e só se nada veio depois. */
export async function desfazerToque(db: Banco, token: string | null | undefined, dados: unknown, ctx: { ip?: string | null } = {}): Promise<{ desfeito: number }> {
  const d = validar(esquemaDoDesfazer, dados);
  const op = await quemOpera(db, token, ctx.ip ?? null);
  const { e, quem } = op;
  return naTelaTravada(db, op, async (trx) => {
    const ev = (
      await sql<{ id: string; ticket_item_id: string; estacao_id: number; vencido: boolean; unidade_id: number }>`
        SELECT x.id::text AS id, x.ticket_item_id::text AS ticket_item_id, x.estacao_id, x.em < now() - make_interval(secs => ${DESFAZER_S}) AS vencido, p.unidade_id
        FROM producao_item_evento x
        JOIN producao_ticket_item i ON i.id = x.ticket_item_id JOIN producao_ticket t ON t.id = i.ticket_id
        JOIN pedido_rodada ro ON ro.id = t.rodada_id JOIN pedido p ON p.id = ro.pedido_id
        WHERE x.id = ${d.eventoId} AND x.situacao <> 'desfeito'`.execute(trx)
    ).rows[0];
    if (!ev || ev.unidade_id !== e.unidade_id) throw new ErroDeRegra("nao_encontrado", "Toque não encontrado.");
    await travarItens(trx, [Number(ev.ticket_item_id)]);
    const ja = await sql`SELECT 1 FROM producao_item_evento WHERE desfaz = ${d.eventoId}`.execute(trx);
    if (ja.rows.length) return { desfeito: d.eventoId };
    if (ev.estacao_id !== e.id) throw new ErroDeRegra("conflito", "Só dá para desfazer no tablet em que foi tocado.");
    if (ev.vencido) throw new ErroDeRegra("conflito", "Passou o tempo de desfazer.");
    const ultimo = (
      await sql<{ id: string }>`
        SELECT x.id::text AS id FROM producao_item_evento x
        WHERE x.ticket_item_id = ${ev.ticket_item_id} AND x.situacao <> 'desfeito'
          AND ${naoDesfeito("x")}
        ORDER BY x.id DESC LIMIT 1`.execute(trx)
    ).rows[0];
    if (ultimo?.id !== ev.id) throw new ErroDeRegra("conflito", "Outro toque veio depois; não dá para desfazer este.");
    await sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, desfaz, por, estacao_id) VALUES (${ev.ticket_item_id}::bigint, 'desfeito', ${d.eventoId}, ${quem.usuarioId}, ${e.id})`.execute(trx);
    return { desfeito: d.eventoId };
  });
}

// ---------------------------------------------------------------- pedido parado (worker)

/**
 * Ticket com item em Novo há mais de 5 minutos (ninguém tocou Fila nem Iniciar): avisa o supervisor,
 * uma vez por ticket (um aviso por unidade em cada volta).
 */
export async function avisarParados(db: Banco, opcoes: { agora?: Date } = {}): Promise<{ avisados: number }> {
  // Sem `agora` (o worker): a hora do banco, a mesma do criado_em dos tickets.
  const agora = opcoes.agora ?? null;
  return db.transaction().execute(async (trx) => {
    // Um worker por vez (dois não avisam o mesmo ticket duas vezes; a chave primária garante também).
    await sql`SELECT pg_advisory_xact_lock(hashtext('producao_parados'))`.execute(trx);
    const r = await sql<{ ticket_id: number; unidade_id: number; rotulo: string; tipo: string; mesa: string | null; tipo_pedido: string; nome: string | null; pedido_id: number }>`
      SELECT DISTINCT t.id AS ticket_id, p.unidade_id, tp.nome AS tipo, p.mesa, p.tipo AS tipo_pedido, p.nome, p.id AS pedido_id, '' AS rotulo
      FROM producao_ticket t
      JOIN tipo_producao tp ON tp.id = t.tipo_producao_id
      JOIN pedido_rodada ro ON ro.id = t.rodada_id JOIN pedido p ON p.id = ro.pedido_id
      JOIN producao_ticket_item i ON i.ticket_id = t.id
      JOIN pedido_item pi ON pi.id = i.pedido_item_id
      WHERE t.criado_em > coalesce(${agora}::timestamptz, now()) - make_interval(hours => ${JANELA_HORAS})
        AND t.criado_em < coalesce(${agora}::timestamptz, now()) - make_interval(secs => ${PARADO_DEPOIS_S})
        AND NOT EXISTS (SELECT 1 FROM producao_ticket_parado x WHERE x.ticket_id = t.id)
        AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)
        AND coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = pi.id), 0) < pi.quantidade
        AND NOT EXISTS (
          SELECT 1 FROM producao_item_evento e WHERE e.ticket_item_id = i.id AND e.situacao <> 'desfeito'
            AND ${naoDesfeito("e")})
      ORDER BY t.id LIMIT 200`.execute(trx);
    if (!r.rows.length) return { avisados: 0 };
    const porUnidade = new Map<number, typeof r.rows>();
    for (const x of r.rows) porUnidade.set(x.unidade_id, [...(porUnidade.get(x.unidade_id) ?? []), x]);
    for (const [unidadeId, lista] of porUnidade) {
      const mesas = await nomesDasMesas(trx, unidadeId);
      // O texto fica gravado: sem o nome de quem pediu online (LGPD; revisão do PR 493, M1).
      const nomeNoTexto = await nomesParaTextoGravado(trx, lista);
      const nomes = [...new Set(lista.map((x) => `${rotuloDoPedido({ tipo_pedido: x.tipo_pedido as LinhaDoItem["tipo_pedido"], mesa: x.mesa, nome: nomeNoTexto.get(x.pedido_id) ?? null, pedido_id: x.pedido_id }, mesas)} (${x.tipo})`))];
      const avisoId = await criarAviso(trx, {
        unidadeId,
        paraCargos: ["supervisor"],
        tipo: "producao.pedido_parado",
        prioridade: "urgente",
        texto: `Pedido parado há mais de ${PARADO_DEPOIS_S / 60} minutos sem ninguém tocar Fila ou Iniciar: ${nomes.slice(0, 5).join("; ")}${nomes.length > 5 ? ` e mais ${nomes.length - 5}` : ""}.`,
        dados: { ticketIds: lista.map((x) => x.ticket_id) },
      });
      for (const x of lista) await sql`INSERT INTO producao_ticket_parado (ticket_id, aviso_id) VALUES (${x.ticket_id}, ${avisoId}::bigint) ON CONFLICT DO NOTHING`.execute(trx);
    }
    return { avisados: r.rows.length };
  });
}
