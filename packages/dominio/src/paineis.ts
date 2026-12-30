/**
 * Painéis (E33, decisão 0081): os indicadores do RC-16, e cada número abre a lista que o forma.
 *
 * - "Vendas" é a mesma definição da tela Hoje e do Relatório de vendas (`itensVendidos`): os itens enviados para a produção,
 *   pelo preço aplicado no envio, sem as unidades canceladas, sem a taxa de serviço e antes dos descontos; pedido cancelado
 *   não conta. Hoje, Ontem, 7 dias e Mês usam os mesmos limites (`intervalosDoPainel`): o número é o mesmo nas três telas.
 * - O número e a origem vêm da MESMA consulta das linhas vendidas, com o MESMO filtro (período, canal, salão do supervisor)
 *   e o MESMO instante: o painel devolve o instante em que foi calculado (`agora`) e a gaveta o manda à origem, que lê as
 *   vendas e os cancelamentos até ele. Assim a lista soma o número mesmo com a loja vendendo (o teste confere cada um). O
 *   servidor só aceita um instante que não é futuro e que é do mesmo dia da loja de agora; fora disso, "desatualizado".
 * - Permissão sempre no servidor, antes de ler (recusa na auditoria, `exigir`): a área pede `paineis.ver`; dentro dela, cada
 *   número pede a ação que já protege aquele dado (`paineis-comum.ts`). O que o cargo não vê não é somado (a consulta põe
 *   zero no lugar) nem enviado, e nem serve de desempate na ordem dos mais vendidos.
 * - Sem dado pessoal de cliente (H9): a lista mostra o número do pedido, a hora, o canal, as unidades e o valor; o pedido
 *   abre no Histórico, com a regra do Histórico para quem está olhando.
 * - Só leitura, com tempo máximo: um período pesado não segura o banco (vira o aviso "tente um período menor").
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { intervalosDoPainel, type IntervalosDoPainel } from "./painel-hoje";
import { ticketMedio, type NumeroComparado } from "./painel-hoje-comum";
import { pode } from "./permissoes";
import { LOGINS_TECNICOS } from "./usuarios-tecnicos";
import { participacaoEmDecimos } from "./relatorio-vendas-comum";
import {
  ACAO_DA_EQUIPE_DOS_PAINEIS,
  ACAO_DOS_PAINEIS,
  ACAO_DOS_PERIODOS_LIVRES,
  ACOES_DO_MOTIVO_DO_CONVENIO,
  ALVOS_DA_ORIGEM,
  MOTIVOS_DE_CANCELAMENTO,
  SITUACOES_DO_PRAZO,
  ehAlvoDosTempos,
  type PaineisDeTempos,
  type PaineisDeVendaPerdida,
  type PaineisDeEstoque,
  type PaineisDoSalao,
  type HoraDoSalao,
  type MesaDoPainel,
  type ItemDoGiro,
  type SobraDoPreparo,
  DIAS_PARA_ACABAR,
  type ProdutoSemVenda,
  type DiaSemVenda,
  NOME_DO_CANAL_DO_SEM_VENDA,
  NOME_DO_MOTIVO_DO_SEM_VENDA,
  SEMANAS_DA_ESTIMATIVA,
  type PrazoDoPainel,
  type PreparoDoPainel,
  type SituacaoDoPrazo,
  NOME_DO_DIA_DA_SEMANA,
  NOME_DO_MOTIVO_DE_CANCELAMENTO,
  NOME_DO_TIPO_DE_DESCONTO,
  TIPOS_DE_DESCONTO_DOS_PAINEIS,
  type AtendenteDoPainel,
  type CancelamentosDoPainel,
  type CanalDoPainel,
  type DescontosDoPainel,
  type DiaDaSemanaDoPainel,
  type GrupoDoPainel,
  type MotivoDeCancelamento,
  type TipoDeDescontoDoPainel,
  LINHAS_DA_ORIGEM_POR_PAGINA,
  MAIS_VENDIDOS_DOS_PAINEIS,
  NOME_DO_CANAL_DOS_PAINEIS,
  acoesDoAlvo,
  periodoLivre,
  textoDaHora,
  vistaDosPaineis,
  type AlvoDaOrigem,
  type FiltroDosPaineis,
  type HoraDoPainel,
  type LinhaDaListaDeOrigem,
  type MaisVendidoDoPainel,
  type ListaDeOrigem,
  type PaineisDeVendas,
  type SerieDaOrigem,
  type VistaDosPaineis,
} from "./paineis-comum";
import { intervalosPersonalizados } from "./relatorio-vendas";
import { CANAIS_DO_RELATORIO, DATA_MINIMA_DO_RELATORIO, DIAS_MAXIMOS_DO_RELATORIO, PERIODOS_DO_RELATORIO, diaLongo, type CanalDoRelatorio } from "./relatorio-vendas-comum";
import { exigir, type Ator } from "./sessao";
import { AREAS_ESTOQUE, NOME_DA_AREA, type AreaEstoque } from "./cadastros";
import { acaoDaArea } from "./estoque-comum";
import { areasDoAtor } from "./estoque";
import { itensVendidos } from "./vendas-itens";
import { MINUTOS_SEM_RONDA } from "./venda-perdida";
import { DIAS_DA_SUGESTAO } from "./estoque-reposicao";
import { MESAS_DA_LOJA, aplicarNumeros, nomeDaMesa } from "./mesas";
import { numerosGravados } from "./mesas-numeros";
import { ORIGEM_DO_PEDIDO } from "./pedido-origem";

export * from "./paineis-comum";

/** Um pedaço de SQL (o que `sql`...`` devolve). */
type TrechoSql = ReturnType<typeof sql.raw>;

const DIAS_DA_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"] as const;
const diaPassado = (dow: number) => `${DIAS_DA_SEMANA[dow]} ${dow === 0 || dow === 6 ? "passado" : "passada"}`;

/** Tempo máximo das consultas dos painéis (15 s), como no Relatório de vendas. */
const TEMPO_MAXIMO_MS = 15_000;

const data = z.iso.date({ error: "Data em formato inválido (use AAAA-MM-DD)." });
const camposDoFiltro = {
  periodo: z.enum(PERIODOS_DO_RELATORIO, { error: "Período inválido." }).optional(),
  de: data.optional(),
  ate: data.optional(),
  canal: z.enum(CANAIS_DO_RELATORIO, { error: "Canal inválido." }).optional(),
  atendenteId: z.int({ error: "Atendente inválido." }).positive({ error: "Atendente inválido." }).max(2_147_483_647, { error: "Atendente inválido." }).optional(),
  categoriaId: z.int({ error: "Categoria inválida." }).positive({ error: "Categoria inválida." }).max(2_147_483_647, { error: "Categoria inválida." }).optional(),
};
type DadosDoFiltro = { periodo?: (typeof PERIODOS_DO_RELATORIO)[number]; de?: string; ate?: string };
function conferirPeriodo(d: DadosDoFiltro, ctx: z.RefinementCtx) {
  if (d.periodo !== "personalizado") {
    if (d.de !== undefined || d.ate !== undefined) ctx.addIssue({ code: "custom", message: "Datas só no período personalizado." });
    return;
  }
  if (!d.de || !d.ate) return ctx.addIssue({ code: "custom", message: "Escolha a data inicial e a final." });
  if (d.de < DATA_MINIMA_DO_RELATORIO) return ctx.addIssue({ code: "custom", message: `A data inicial não pode ser antes de ${diaLongo(DATA_MINIMA_DO_RELATORIO)}.` });
  if (d.de > d.ate) return ctx.addIssue({ code: "custom", message: "A data inicial vem antes da final." });
  const dias = (Date.parse(d.ate) - Date.parse(d.de)) / 86_400_000 + 1;
  if (dias > DIAS_MAXIMOS_DO_RELATORIO) ctx.addIssue({ code: "custom", message: `Período de no máximo ${DIAS_MAXIMOS_DO_RELATORIO} dias.` });
}
const esquemaDoPainel = z.strictObject(camposDoFiltro, { error: "Filtro inválido." }).superRefine(conferirPeriodo);
const esquemaDaOrigem = z
  .strictObject(
    {
      ...camposDoFiltro,
      alvo: z.enum(ALVOS_DA_ORIGEM, { error: "Número inválido." }),
      serie: z.enum(["atual", "anterior"], { error: "Série inválida." }).optional(),
      hora: z.int({ error: "Hora inválida." }).min(0, { error: "Hora inválida." }).max(23, { error: "Hora inválida." }).optional(),
      produtoId: z.int({ error: "Produto inválido." }).positive({ error: "Produto inválido." }).max(2_147_483_647, { error: "Produto inválido." }).optional(),
      pagina: z.int({ error: "Página inválida." }).min(1, { error: "Página inválida." }).max(100_000, { error: "Página inválida." }).optional(),
      diaDaSemana: z.int({ error: "Dia da semana inválido." }).min(0, { error: "Dia da semana inválido." }).max(6, { error: "Dia da semana inválido." }).optional(),
      motivo: z.enum([...MOTIVOS_DE_CANCELAMENTO, ...TIPOS_DE_DESCONTO_DOS_PAINEIS], { error: "Motivo inválido." }).optional(),
      pessoaId: z.int({ error: "Pessoa inválida." }).positive({ error: "Pessoa inválida." }).max(2_147_483_647, { error: "Pessoa inválida." }).optional(),
      situacao: z.enum(SITUACOES_DO_PRAZO, { error: "Situação inválida." }).optional(),
      estacaoId: z.int({ error: "Estação inválida." }).positive({ error: "Estação inválida." }).max(2_147_483_647, { error: "Estação inválida." }).optional(),
      turnoId: z.int({ error: "Turno inválido." }).positive({ error: "Turno inválido." }).max(2_147_483_647, { error: "Turno inválido." }).optional(),
      dia: data.optional(),
      area: z.enum(AREAS_ESTOQUE, { error: "Área de estoque inválida." }).optional(),
      itemId: z.int({ error: "Item inválido." }).positive({ error: "Item inválido." }).max(2_147_483_647, { error: "Item inválido." }).optional(),
      acabando: z.boolean({ error: "Filtro inválido." }).optional(),
      mesa: z.string({ error: "Mesa inválida." }).regex(/^[a-z0-9_]{1,20}$/, { error: "Mesa inválida." }).optional(),
      fechadas: z.boolean({ error: "Filtro inválido." }).optional(),
      instante: z.iso.datetime({ error: "Instante inválido." }).optional(),
    },
    { error: "Pedido inválido." },
  )
  .superRefine((d, ctx) => {
    conferirPeriodo(d, ctx);
    if (d.alvo === "hora" && d.hora === undefined) ctx.addIssue({ code: "custom", message: "Escolha a hora." });
    if (d.alvo !== "hora" && d.alvo !== "ocupacoes" && d.hora !== undefined) ctx.addIssue({ code: "custom", message: "Hora só no número da hora." });
    // Salão (PR 7): só o período; a hora e a mesa como recorte.
    if (d.alvo === "ocupacoes" && (d.canal !== undefined || d.atendenteId !== undefined || d.categoriaId !== undefined)) ctx.addIssue({ code: "custom", message: "O salão tem só o filtro de período." });
    if (d.alvo !== "ocupacoes" && d.mesa !== undefined) ctx.addIssue({ code: "custom", message: "Mesa só no salão." });
    if (d.alvo !== "ocupacoes" && d.fechadas !== undefined) ctx.addIssue({ code: "custom", message: "Filtro inválido." });
    if (d.alvo === "produto" && d.produtoId === undefined) ctx.addIssue({ code: "custom", message: "Escolha o produto." });
    if (d.alvo === "diaDaSemana" && d.diaDaSemana === undefined) ctx.addIssue({ code: "custom", message: "Escolha o dia da semana." });
    if (d.alvo !== "diaDaSemana" && d.diaDaSemana !== undefined) ctx.addIssue({ code: "custom", message: "Dia da semana só no número do dia." });
    const eventos = d.alvo === "cancelamentos" || d.alvo === "descontos";
    if (!eventos && (d.motivo !== undefined || d.pessoaId !== undefined)) ctx.addIssue({ code: "custom", message: "Motivo e pessoa só nos cancelamentos e descontos." });
    if (d.alvo === "cancelamentos" && d.motivo !== undefined && !(MOTIVOS_DE_CANCELAMENTO as readonly string[]).includes(d.motivo)) ctx.addIssue({ code: "custom", message: "Motivo inválido." });
    if (d.alvo === "descontos" && d.motivo !== undefined && !(TIPOS_DE_DESCONTO_DOS_PAINEIS as readonly string[]).includes(d.motivo)) ctx.addIssue({ code: "custom", message: "Motivo inválido." });
    if (d.alvo === "descontos" && d.categoriaId !== undefined) ctx.addIssue({ code: "custom", message: "O desconto é do pedido inteiro: sem o filtro de categoria." });
    // Tempos (PR 3): só período e canal; a situação nas rodadas e entregas; produto, estação e turno no preparo.
    const tempos = ehAlvoDosTempos(d.alvo);
    if (tempos && (d.atendenteId !== undefined || d.categoriaId !== undefined)) ctx.addIssue({ code: "custom", message: "Os tempos têm só o filtro de período e de canal." });
    // Venda perdida (PR 4): só período e canal; o produto e o dia como recorte.
    if (d.alvo === "semVenda" && (d.atendenteId !== undefined || d.categoriaId !== undefined)) ctx.addIssue({ code: "custom", message: "A venda perdida tem só o filtro de período e de canal." });
    if (d.dia !== undefined && d.alvo !== "semVenda") ctx.addIssue({ code: "custom", message: "Dia só na venda perdida." });
    // Estoque (PR 6): só período e área; o item nos movimentos; "acabando" na lista dos itens.
    const estoque = d.alvo === "estoqueItens" || d.alvo === "estoqueConsumo" || d.alvo === "estoqueSobra";
    if (estoque && (d.canal !== undefined || d.atendenteId !== undefined || d.categoriaId !== undefined)) ctx.addIssue({ code: "custom", message: "O estoque tem só o filtro de período e de área." });
    if (!estoque && (d.area !== undefined || d.itemId !== undefined)) ctx.addIssue({ code: "custom", message: "Área e item só no estoque." });
    if ((d.alvo === "estoqueConsumo" || d.alvo === "estoqueSobra") && d.itemId === undefined) ctx.addIssue({ code: "custom", message: "Escolha o item." });
    if (d.alvo !== "estoqueItens" && d.acabando !== undefined) ctx.addIssue({ code: "custom", message: "Filtro inválido." });
    if (d.situacao !== undefined && d.alvo !== "rodadas" && d.alvo !== "entregas") ctx.addIssue({ code: "custom", message: "Situação só nas rodadas e entregas." });
    if (d.situacao === "pendentes" && d.alvo !== "rodadas") ctx.addIssue({ code: "custom", message: "Situação inválida." });
    if ((d.estacaoId !== undefined || d.turnoId !== undefined) && d.alvo !== "preparos") ctx.addIssue({ code: "custom", message: "Estação e turno só no preparo." });
    if (d.alvo !== "produto" && d.alvo !== "preparos" && d.alvo !== "semVenda" && d.produtoId !== undefined) ctx.addIssue({ code: "custom", message: "Produto só no número do produto." });
  });

const lerDados = <T>(esquema: z.ZodType<T>, dados: unknown): T => {
  const d = esquema.safeParse(dados ?? {});
  if (!d.success) throw new ErroDeRegra("dados_invalidos", [...new Set(d.error.issues.map((x) => x.message))].join(" "));
  return d.data;
};

type Quem = Ator & { unidadeId: number };

/**
 * Confere quem pede, antes de ler qualquer número (todas as recusas vão para a auditoria): a área, o período livre (Mês e
 * Personalizado), o canal (o supervisor só vê o salão) e o atendente (o desempenho de uma pessoa da equipe pede
 * `usuarios.gerenciar`, H2).
 */
async function conferirFiltro(
  db: Banco,
  ator: Ator | null,
  f: { periodo?: FiltroDosPaineis["periodo"]; canal?: CanalDoRelatorio; atendenteId?: number; pessoaId?: number },
): Promise<{ quem: Quem; vista: VistaDosPaineis }> {
  const quem = await exigir(db, ator, ACAO_DOS_PAINEIS, { tipo: "paineis" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const vista = vistaDosPaineis(quem.cargoAtivo)!;
  if (periodoLivre(f.periodo ?? "hoje")) await exigir(db, quem, ACAO_DOS_PERIODOS_LIVRES, { tipo: "paineis" });
  if (f.canal && !vista.canais.includes(f.canal)) {
    await auditar(db, {
      usuarioId: quem.usuarioId,
      acao: ACAO_DOS_PAINEIS,
      resultado: "recusado",
      alvoTipo: "paineis",
      detalhes: { motivo: "canal_fora_do_salao", canal: f.canal, cargoAtivo: quem.cargoAtivo },
      ip: quem.ip ?? null,
    });
    throw new ErroDeRegra("sem_permissao", "Seu cargo vê só os pedidos do salão.");
  }
  if (f.atendenteId !== undefined || f.pessoaId !== undefined) await exigir(db, quem, ACAO_DA_EQUIPE_DOS_PAINEIS, { tipo: "paineis", id: "equipe" });
  // O atendente do filtro (vem do endereço): uma pessoa da equipe desta unidade (algum cargo nela, mesmo já tirado), nunca o
  // autor técnico da loja online ou do totem.
  if (f.atendenteId !== undefined) {
    const ok = (
      await sql<{ ok: boolean }>`SELECT EXISTS (SELECT 1 FROM usuario u JOIN usuario_perfil up ON up.usuario_id = u.id
        WHERE u.id = ${f.atendenteId} AND up.unidade_id = ${quem.unidadeId} AND ${SEM_TECNICOS}) AS ok`.execute(db)
    ).rows[0]!.ok;
    if (!ok) throw new ErroDeRegra("dados_invalidos", "Atendente não encontrado nesta unidade.");
  }
  return { quem: { ...quem, unidadeId: quem.unidadeId }, vista };
}

/** Só leitura, com tempo máximo; o tempo esgotado vira o aviso "tente um período menor". */
async function soLeitura<T>(db: Banco, tempoMaximoMs: number | undefined, fazer: (trx: Banco) => Promise<T>): Promise<T> {
  const tempo = Math.max(1, Math.floor(tempoMaximoMs ?? TEMPO_MAXIMO_MS));
  try {
    return await db.transaction().execute(async (trx) => {
      await sql`SET TRANSACTION READ ONLY`.execute(trx);
      await sql.raw(`SET LOCAL statement_timeout = ${tempo}`).execute(trx);
      return fazer(trx);
    });
  } catch (e) {
    if ((e as { code?: string })?.code === "57014") throw new ErroDeRegra("dados_invalidos", "O período é grande demais para ler agora. Tente um período menor.");
    throw e;
  }
}

/** Os limites do período (e do anterior) e o dia de hoje, no fuso da loja. */
async function intervalos(db: Banco, unidadeId: number, f: FiltroDosPaineis, agora: Date): Promise<{ i: IntervalosDoPainel; hoje: string; agora: Date }> {
  if (f.periodo === "personalizado") {
    const p = await intervalosPersonalizados(db, unidadeId, f.de!, f.ate!, agora);
    if (p.diaAte > p.hoje) throw new ErroDeRegra("dados_invalidos", "A data final não pode passar de hoje.");
    // O personalizado que acaba hoje vai até o instante do cálculo (não até a meia-noite): o que entrar depois não muda o número.
    return { i: { ...p, ate: p.ate > agora ? agora : p.ate }, hoje: p.hoje, agora };
  }
  const i = await intervalosDoPainel(db, unidadeId, f.periodo, agora);
  const hoje = f.periodo === "ontem" ? (await intervalosDoPainel(db, unidadeId, "hoje", agora)).diaAte : i.diaAte;
  return { i, hoje, agora };
}

/** Com o que se compara ("sábado passado", "7 dias antes", "mês passado", "os 8 dias antes"). */
function comparacaoDo(filtro: FiltroDosPaineis, i: IntervalosDoPainel): string {
  if (filtro.periodo === "hoje" || filtro.periodo === "ontem") return diaPassado(i.dowAnterior);
  if (filtro.periodo === "7dias") return "7 dias antes";
  if (filtro.periodo === "mes") return "mês passado";
  return i.dias === 1 ? "o dia antes" : `os ${i.dias} dias antes`;
}

/** O relógio do banco (ou o do teste). */
async function relogio(db: Banco, agoraDoTeste: Date | undefined): Promise<Date> {
  return agoraDoTeste ?? (await sql<{ agora: Date }>`SELECT now() AS agora`.execute(db)).rows[0]!.agora;
}

/**
 * O filtro das linhas (`x`, de `itensVendidos` ou de `linhasCanceladas`, com as mesmas colunas): o canal escolhido, o salão
 * do supervisor, o atendente (quem lançou o item) e a categoria do produto.
 */
function filtroDasLinhas(f: FiltroDosPaineis, vista: VistaDosPaineis): TrechoSql {
  return sql`${f.canal ? sql`x.origem = ${f.canal}` : sql`true`} AND ${vista.soSalao ? sql`x.canal = 'loja'` : sql`true`}
    AND ${f.atendenteId ? sql`x.lancado_por = ${f.atendenteId}` : sql`true`}
    AND ${f.categoriaId ? sql`EXISTS (SELECT 1 FROM produto pr WHERE pr.id = x.produto_id AND pr.categoria_id = ${f.categoriaId})` : sql`true`}`;
}

/**
 * O filtro dos pedidos dos descontos (`x`: pedido_id, origem, canal): o canal, o salão e o atendente. O desconto conta para o
 * atendente se ele tem no pedido um item que valeu no instante: enviado até ele, não tirado e não cancelado por inteiro até ele.
 */
function filtroDosPedidos(f: FiltroDosPaineis, vista: VistaDosPaineis, instante: TrechoSql): TrechoSql {
  return sql`${f.canal ? sql`x.origem = ${f.canal}` : sql`true`} AND ${vista.soSalao ? sql`x.canal = 'loja'` : sql`true`}
    AND ${
      f.atendenteId
        ? sql`EXISTS (SELECT 1 FROM pedido_item it JOIN pedido_rodada r ON r.id = it.rodada_id
            WHERE r.pedido_id = x.pedido_id AND it.lancado_por = ${f.atendenteId} AND r.estado = 'enviada' AND r.enviada_em <= ${instante} AND it.removido_em IS NULL
              AND coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = it.id AND c.em <= ${instante}), 0) < it.quantidade)`
        : sql`true`
    }`;
}

/**
 * Os cancelamentos feitos em [`de`, `ate`) até o `instante`, item por item, com as mesmas colunas das linhas vendidas (para o
 * mesmo filtro). `evento`: um por cancelamento de item ("i" + id) ou um por pedido inteiro cancelado ("p" + id do pedido).
 * - Cancelamento de item (o tipo do motivo; registros antigos sem tipo).
 * - Pedido inteiro cancelado (B2 da revisão do PR 730): o único caminho que hoje cancela um pedido já enviado é o cancelamento
 *   do pedido online pago (`cancelarPedidoOnlinePago`): ele cancela cada item, na MESMA transação, com a chave
 *   `loja-online-<pedido online>-<item>`, e depois grava o fim "cancelado". Esses cancelamentos de item formam UM cancelamento
 *   "Pedido inteiro cancelado", na hora do fim, por quem cancelou, com o motivo escrito no cancelamento online. A chave é o
 *   que liga os itens ao pedido inteiro (a hora não serve: cada linha grava a do relógio; o número da transação muda num
 *   restauro de cópia de segurança). Se aquela chave mudar, este trecho muda junto (o teste usa a função real).
 * - Defesa: um fim "cancelado" com itens enviados que ainda valiam (outro caminho, que hoje não existe) entra no mesmo evento,
 *   com o que ainda valia de cada item (o que já estava cancelado não conta de novo).
 */
function linhasCanceladas(unidadeId: number, de: TrechoSql, ate: TrechoSql, instante: TrechoSql) {
  const textoDoCancelamentoOnline = sql`(SELECT lc.motivo FROM loja_pedido_cancelamento lc WHERE lc.loja_pedido_id = o.id)`;
  const doPedidoInteiro = sql`(o.id IS NOT NULL AND k.chave = 'loja-online-' || o.id || '-' || it.id
    AND EXISTS (SELECT 1 FROM pedido_fim f2 WHERE f2.pedido_id = p.id AND f2.situacao = 'cancelado' AND f2.em <= ${instante}))`;
  return sql`
    SELECT 'i' || k.id AS evento, p.id AS pedido_id, k.em, k.por, coalesce(k.motivo_tipo, 'sem_tipo') AS motivo, k.motivo AS texto,
      it.produto_id, it.lancado_por, p.canal, ${ORIGEM_DO_PEDIDO} AS origem, k.quantidade::int AS quantidade,
      it.unitario_centavos::bigint * k.quantidade AS valor
    FROM pedido_item_cancelamento k
    JOIN pedido_item it ON it.id = k.pedido_item_id
    JOIN pedido_rodada r ON r.id = it.rodada_id
    JOIN pedido p ON p.id = r.pedido_id
    LEFT JOIN loja_pedido o ON o.pedido_id = p.id
    WHERE p.unidade_id = ${unidadeId} AND k.em >= ${de} AND k.em < ${ate} AND k.em <= ${instante} AND it.unitario_centavos IS NOT NULL
      AND NOT ${doPedidoInteiro}
    UNION ALL
    SELECT 'p' || p.id, p.id, f.em, f.por, 'pedido_cancelado', ${textoDoCancelamentoOnline}, it.produto_id, it.lancado_por, p.canal, ${ORIGEM_DO_PEDIDO},
      k.quantidade::int, it.unitario_centavos::bigint * k.quantidade
    FROM pedido_item_cancelamento k
    JOIN pedido_item it ON it.id = k.pedido_item_id
    JOIN pedido_rodada r ON r.id = it.rodada_id
    JOIN pedido p ON p.id = r.pedido_id
    JOIN loja_pedido o ON o.pedido_id = p.id
    JOIN pedido_fim f ON f.pedido_id = p.id AND f.situacao = 'cancelado'
    WHERE p.unidade_id = ${unidadeId} AND f.em >= ${de} AND f.em < ${ate} AND f.em <= ${instante} AND k.em <= ${instante}
      AND it.unitario_centavos IS NOT NULL AND ${doPedidoInteiro}
    UNION ALL
    SELECT 'p' || p.id, p.id, f.em, f.por, 'pedido_cancelado', ${textoDoCancelamentoOnline}, it.produto_id, it.lancado_por, p.canal, ${ORIGEM_DO_PEDIDO},
      (it.quantidade - c.cancelado)::int, it.unitario_centavos::bigint * (it.quantidade - c.cancelado)
    FROM pedido_fim f
    JOIN pedido p ON p.id = f.pedido_id
    LEFT JOIN loja_pedido o ON o.pedido_id = p.id
    JOIN pedido_rodada r ON r.pedido_id = p.id AND r.estado = 'enviada'
    JOIN pedido_item it ON it.rodada_id = r.id
    CROSS JOIN LATERAL (SELECT coalesce(sum(k.quantidade), 0) AS cancelado FROM pedido_item_cancelamento k WHERE k.pedido_item_id = it.id AND k.em <= f.em) c
    WHERE f.situacao = 'cancelado' AND p.unidade_id = ${unidadeId} AND f.em >= ${de} AND f.em < ${ate} AND f.em <= ${instante}
      AND it.unitario_centavos IS NOT NULL AND it.quantidade > c.cancelado`;
}

/** Os descontos lançados em [`de`, `ate`) até o `instante` (os mesmos tipos que os Fechamentos do caixa contam). */
function descontosLancados(unidadeId: number, de: TrechoSql, ate: TrechoSql, instante: TrechoSql) {
  return sql`
    SELECT d.id, d.pedido_id, d.em, d.tipo, d.motivo, p.canal, ${ORIGEM_DO_PEDIDO} AS origem,
      -- Quem de fato autorizou (L2 da revisão do PR 730): o desconto de funcionário grava o próprio beneficiado (não é
      -- autorização de outra pessoa) e o autor técnico da loja online ou do totem não é pessoa.
      CASE WHEN d.tipo = 'funcionario' OR d.autorizado_por = d.funcionario_id THEN 'sem'
           WHEN au.login IN (${sql.join(LOGINS_TECNICOS.map((l) => sql`${l}`))}) THEN 'sistema'
           ELSE d.autorizado_por::text END AS autorizou,
      CASE WHEN d.tipo = 'funcionario' OR d.autorizado_por = d.funcionario_id OR au.login IN (${sql.join(LOGINS_TECNICOS.map((l) => sql`${l}`))}) THEN NULL
           ELSE d.autorizado_por END AS autorizou_id
    FROM pedido_desconto d JOIN pedido p ON p.id = d.pedido_id JOIN usuario au ON au.id = d.autorizado_por
    WHERE p.unidade_id = ${unidadeId} AND d.tipo IN (${sql.join(TIPOS_DE_DESCONTO_DOS_PAINEIS.map((t) => sql`${t}`))})
      AND d.em >= ${de} AND d.em < ${ate} AND d.em <= ${instante}`;
}

/** Quem "autorizou" o desconto de funcionário (o próprio beneficiado) e o do autor técnico (L2 da revisão do PR 730). */
const SEM_AUTORIZACAO = "Sem autorização de outra pessoa";
const AUTOR_SISTEMA = "Sistema (loja online ou totem)";

/** Os logins técnicos (totem e loja online) não são atendentes. */
const SEM_TECNICOS = sql`u.login NOT IN (${sql.join(LOGINS_TECNICOS.map((l) => sql`${l}`))})`;

type LinhaDoPainel = {
  tipo: "total" | "hora" | "produto" | "canal" | "dia" | "categoria" | "atendente";
  serie: SerieDaOrigem;
  chave: string | null;
  centavos: string;
  pedidos: number;
  quantidade: number;
};

/**
 * Monta os painéis de vendas: os números do período com a comparação (vendas, pedidos, tíquete médio), por hora do dia e os
 * mais vendidos. `dados`: `{ periodo?, de?, ate?, canal? }`. `opcoes.agora` só para testes.
 */
export async function paineisDeVendas(db: Banco, ator: Ator | null, dados: unknown = {}, opcoes: { agora?: Date; tempoMaximoMs?: number } = {}): Promise<PaineisDeVendas> {
  // A área antes de tudo: quem não abre os painéis é recusado (e auditado) mesmo com o filtro malformado.
  const quem0 = await exigir(db, ator, ACAO_DOS_PAINEIS, { tipo: "paineis" });
  const d = lerDados(esquemaDoPainel, dados);
  const { quem, vista } = await conferirFiltro(db, quem0, d);
  const filtro = filtroDe(d);
  return soLeitura(db, opcoes.tempoMaximoMs, async (trx) => {
    const { i, hoje, agora } = await intervalos(trx, quem.unidadeId, filtro, await relogio(trx, opcoes.agora));
    // O que o cargo não vê não é somado: zero no lugar (R$ sem o dinheiro; contagem de pedidos sem os pedidos).
    const valor = (t: TrechoSql) => (vista.dinheiro ? sql`coalesce(sum(${t}.valor), 0)::text` : sql`'0'`);
    const contagem = (t: TrechoSql) => (vista.pedidos ? sql`count(DISTINCT ${t}.pedido_id)::int` : sql`0`);
    const r = await sql<LinhaDoPainel>`
      WITH v AS MATERIALIZED (
        SELECT s.serie, s.ate, x.pedido_id, x.enviada_em, x.produto_id, x.quantidade, x.valor, x.origem, x.lancado_por,
          extract(hour FROM x.enviada_em AT TIME ZONE ${i.fuso})::int AS hora, extract(dow FROM x.enviada_em AT TIME ZONE ${i.fuso})::int AS dow
        FROM (VALUES ('atual', ${i.de}::timestamptz, ${i.ate}::timestamptz, ${i.ate}::timestamptz),
                     ('anterior', ${i.antDe}::timestamptz, ${i.antAte}::timestamptz, ${i.antAteGrafico}::timestamptz)) AS s(serie, de, ate, ate_g)
        JOIN LATERAL (${itensVendidos(quem.unidadeId, sql`s.de`, sql`s.ate_g`, { cancelamentosAte: sql`${agora}::timestamptz` })}) x ON true
        WHERE ${filtroDasLinhas(filtro, vista)}
      ), n AS (SELECT * FROM v WHERE v.enviada_em < v.ate)
      SELECT 'total' AS tipo, t.serie, NULL::text AS chave, ${valor(sql`n`)} AS centavos,
        ${contagem(sql`n`)} AS pedidos, coalesce(sum(n.quantidade), 0)::int AS quantidade
      FROM (VALUES ('atual'), ('anterior')) AS t(serie) LEFT JOIN n ON n.serie = t.serie
      GROUP BY t.serie
      UNION ALL
      SELECT 'hora', v.serie, v.hora::text, ${valor(sql`v`)}, ${contagem(sql`v`)}, 0 FROM v GROUP BY 2, 3
      ${vista.pedidos ? sql`UNION ALL
      SELECT 'produto', n.serie, n.produto_id::text, ${valor(sql`n`)}, 0, sum(n.quantidade)::int FROM n GROUP BY 2, 3` : sql``}
      UNION ALL
      SELECT 'canal', n.serie, n.origem, ${valor(sql`n`)}, ${contagem(sql`n`)}, 0 FROM n WHERE n.serie = 'atual' GROUP BY 2, 3
      UNION ALL
      SELECT 'dia', n.serie, n.dow::text, ${valor(sql`n`)}, ${contagem(sql`n`)}, 0 FROM n GROUP BY 2, 3

      ${vista.equipe ? sql`UNION ALL
      SELECT 'atendente', n.serie, n.lancado_por::text, ${valor(sql`n`)}, ${contagem(sql`n`)}, 0
      FROM n JOIN usuario u ON u.id = n.lancado_por WHERE n.serie = 'atual' AND ${SEM_TECNICOS} GROUP BY 2, 3` : sql``}`.execute(trx);
    const linhas = r.rows;
    const total = (serie: SerieDaOrigem) => linhas.find((x) => x.tipo === "total" && x.serie === serie)!;
    const a = total("atual");
    const b = total("anterior");
    const vendas: NumeroComparado = { atual: Number(a.centavos), anterior: Number(b.centavos) };
    const pedidos: NumeroComparado = { atual: a.pedidos, anterior: b.pedidos };

    // Por hora do dia: as horas com venda (no período ou no anterior); sem venda, nada (a tela mostra o vazio). Em Hoje, a
    // hora que ainda não chegou fica nula ("ainda não chegou"), como no Relatório de vendas.
    const porHoraEm = vista.dinheiro ? "centavos" : "pedidos";
    const daHora = (x: LinhaDoPainel) => (porHoraEm === "centavos" ? Number(x.centavos) : x.pedidos);
    const horas = [...new Set(linhas.filter((x) => x.tipo === "hora").map((x) => Number(x.chave)))].sort((p, q) => p - q);
    const porHora: HoraDoPainel[] = horas.map((h) => {
      const de = (serie: SerieDaOrigem) => linhas.find((x) => x.tipo === "hora" && x.serie === serie && Number(x.chave) === h);
      const at = de("atual");
      const an = de("anterior");
      const futura = filtro.periodo === "hoje" && h > i.horaAgora;
      return { hora: h, atual: futura ? null : at ? daHora(at) : 0, anterior: an ? daHora(an) : 0 };
    });

    let maisVendidos: MaisVendidoDoPainel[] | null = null;
    if (vista.pedidos) {
      const doProduto = (serie: SerieDaOrigem) => new Map(linhas.filter((x) => x.tipo === "produto" && x.serie === serie).map((x) => [Number(x.chave), x]));
      const atual = doProduto("atual");
      const anterior = doProduto("anterior");
      const primeiros = [...atual.values()]
        .map((x) => ({ produtoId: Number(x.chave), quantidade: x.quantidade, centavos: Number(x.centavos) }))
        // Desempate pelo valor só para quem vê o dinheiro (para os outros a consulta nem soma: zero); depois, pelo produto.
        .sort((p, q) => q.quantidade - p.quantidade || (vista.dinheiro ? q.centavos - p.centavos : 0) || p.produtoId - q.produtoId)
        .slice(0, MAIS_VENDIDOS_DOS_PAINEIS);
      const nomes = await nomesDosProdutos(trx, primeiros.map((p) => p.produtoId));
      maisVendidos = primeiros.map((p) => ({
        produtoId: p.produtoId,
        nome: nomes.get(p.produtoId)?.nome ?? "Produto",
        categoria: nomes.get(p.produtoId)?.categoria ?? "",
        quantidade: p.quantidade,
        anterior: anterior.get(p.produtoId)?.quantidade ?? 0,
        valorCentavos: vista.dinheiro ? p.centavos : null,
      }));
    }

    // Por canal (só os canais com venda, na ordem do catálogo).
    const doCanal = new Map(linhas.filter((x) => x.tipo === "canal").map((x) => [x.chave as CanalDoRelatorio, x]));
    const porCanal: CanalDoPainel[] = CANAIS_DO_RELATORIO.filter((c) => doCanal.has(c)).map((c) => {
      const x = doCanal.get(c)!;
      const v = Number(x.centavos);
      return {
        canal: c,
        nome: NOME_DO_CANAL_DOS_PAINEIS[c],
        valorCentavos: vista.dinheiro ? v : null,
        pedidos: vista.pedidos ? x.pedidos : null,
        ticketCentavos: vista.dinheiro && vista.pedidos ? ticketMedio(v, x.pedidos) : null,
        participacaoDecimos: vista.dinheiro ? participacaoEmDecimos(v, vendas.atual) : null,
      };
    });

    // Por dia da semana (na medida do "por hora"), só os dias com venda no período ou no anterior.
    const daLinha = (x: LinhaDoPainel | undefined) => (x ? (porHoraEm === "centavos" ? Number(x.centavos) : x.pedidos) : 0);
    const dias = [...new Set(linhas.filter((x) => x.tipo === "dia").map((x) => Number(x.chave)))].sort((p, q) => p - q);
    const porDiaDaSemana: DiaDaSemanaDoPainel[] = dias.map((dia) => {
      const de = (serie: SerieDaOrigem) => linhas.find((x) => x.tipo === "dia" && x.serie === serie && Number(x.chave) === dia);
      return { dia, nome: NOME_DO_DIA_DA_SEMANA[dia]!, atual: daLinha(de("atual")), anterior: daLinha(de("anterior")) };
    });

    const extras = await cancelamentosEDescontos(trx, quem.unidadeId, filtro, vista, i, agora);

    // Por atendente: quem lançou os itens (sem o totem e a loja online), com o que se cancelou dos itens dele.
    let porAtendente: AtendenteDoPainel[] | null = null;
    if (vista.equipe) {
      const vendasDe = new Map(linhas.filter((x) => x.tipo === "atendente").map((x) => [Number(x.chave), x]));
      const ids = [...new Set([...vendasDe.keys(), ...extras.canceladoPorAtendente.keys()])];
      const nomes = await nomesDasPessoas(trx, ids);
      porAtendente = ids
        .map((id) => {
          const v = vendasDe.get(id);
          const c = extras.canceladoPorAtendente.get(id);
          const centavos = Number(v?.centavos ?? 0);
          return {
            usuarioId: id,
            nome: nomes.get(id) ?? "Pessoa",
            valorCentavos: centavos,
            pedidos: v?.pedidos ?? 0,
            ticketCentavos: ticketMedio(centavos, v?.pedidos ?? 0),
            cancelamentos: c?.eventos ?? 0,
            unidadesCanceladas: c?.unidades ?? 0,
            canceladoCentavos: c?.centavos ?? 0,
          };
        })
        .sort((p, q) => q.valorCentavos - p.valorCentavos || q.pedidos - p.pedidos || p.nome.localeCompare(q.nome, "pt-BR") || p.usuarioId - q.usuarioId);
    }

    // As opções dos filtros (L6 da revisão do PR 730): as categorias e os atendentes com venda OU cancelamento no período, com
    // o canal e o salão, mas SEM os filtros de atendente e de categoria (com um deles ligado, as outras opções continuam).
    // Consulta leve (sem a conta de cada item): os itens enviados no período e os cancelados nele (desempenho, 0081).
    const doPedido = sql`${filtro.canal ? sql`${ORIGEM_DO_PEDIDO} = ${filtro.canal}` : sql`true`} AND ${vista.soSalao ? sql`p.canal = 'loja'` : sql`true`}`;
    const de = sql`${i.de}::timestamptz`;
    const ate = sql`${i.ate}::timestamptz`;
    const op = await sql<{ tipo: "categoria" | "atendente"; id: number }>`
      WITH x AS MATERIALIZED (
        SELECT it.produto_id, it.lancado_por FROM pedido_rodada r JOIN pedido p ON p.id = r.pedido_id JOIN pedido_item it ON it.rodada_id = r.id
        WHERE p.unidade_id = ${quem.unidadeId} AND r.estado = 'enviada' AND r.enviada_em >= ${de} AND r.enviada_em < ${ate} AND ${doPedido}
        UNION
        SELECT it.produto_id, it.lancado_por FROM pedido_item_cancelamento k JOIN pedido_item it ON it.id = k.pedido_item_id
        JOIN pedido_rodada r ON r.id = it.rodada_id JOIN pedido p ON p.id = r.pedido_id
        WHERE p.unidade_id = ${quem.unidadeId} AND k.em >= ${de} AND k.em < ${ate} AND ${doPedido}
      )
      SELECT DISTINCT 'categoria' AS tipo, pr.categoria_id AS id FROM x JOIN produto pr ON pr.id = x.produto_id
      ${vista.equipe ? sql`UNION SELECT DISTINCT 'atendente', x.lancado_por FROM x JOIN usuario u ON u.id = x.lancado_por WHERE ${SEM_TECNICOS}` : sql``}`.execute(trx);
    const idsDasCategorias = [...new Set([...op.rows.filter((x) => x.tipo === "categoria").map((x) => x.id), ...(filtro.categoriaId ? [filtro.categoriaId] : [])])];
    const nomesDasCategoriasDe = await nomesDasCategorias(trx, idsDasCategorias);
    const categorias = idsDasCategorias
      .filter((id) => nomesDasCategoriasDe.has(id))
      .map((id) => ({ id, nome: nomesDasCategoriasDe.get(id)! }))
      .sort((p, q) => p.nome.localeCompare(q.nome, "pt-BR") || p.id - q.id);
    let atendentes: { id: number; nome: string }[] | null = null;
    const nomesDoFiltro: PaineisDeVendas["nomesDoFiltro"] = {};
    if (vista.equipe) {
      const ids = op.rows.filter((x) => x.tipo === "atendente").map((x) => x.id);
      const nomesDasOpcoes = await nomesDasPessoas(trx, ids);
      atendentes = ids.map((id) => ({ id, nome: nomesDasOpcoes.get(id) ?? "Pessoa" }));
      if (filtro.atendenteId) {
        const nome = (await nomesDasPessoas(trx, [filtro.atendenteId])).get(filtro.atendenteId);
        if (nome) {
          nomesDoFiltro.atendente = nome;
          if (!atendentes.some((a) => a.id === filtro.atendenteId)) atendentes.push({ id: filtro.atendenteId, nome });
        }
      }
      atendentes.sort((p, q) => p.nome.localeCompare(q.nome, "pt-BR") || p.id - q.id);
    }
    if (filtro.categoriaId && nomesDasCategoriasDe.has(filtro.categoriaId)) nomesDoFiltro.categoria = nomesDasCategoriasDe.get(filtro.categoriaId);

    const comparacao = comparacaoDo(filtro, i);

    return {
      filtro,
      vista,
      de: i.diaDe,
      ate: i.diaAte,
      anteriorDe: i.antDiaDe,
      anteriorAte: i.antDiaAte,
      comparacao,
      agora: agora.toISOString(),
      fuso: i.fuso,
      hoje,
      vendasCentavos: vista.dinheiro ? vendas : null,
      pedidos: vista.pedidos ? pedidos : null,
      ticketCentavos: vista.dinheiro && vista.pedidos ? { atual: ticketMedio(vendas.atual, pedidos.atual), anterior: ticketMedio(vendas.anterior, pedidos.anterior) } : null,
      porHoraEm,
      porHora,
      maisVendidos,
      porCanal,
      porDiaDaSemana,
      porAtendente,
      cancelamentos: extras.cancelamentos,
      descontos: extras.descontos,
      opcoes: { categorias, atendentes },
      nomesDoFiltro,
    };
  });
}

/** O filtro do pedido validado, sem as chaves vazias. */
function filtroDe(d: { periodo?: FiltroDosPaineis["periodo"]; de?: string; ate?: string; canal?: CanalDoRelatorio; atendenteId?: number; categoriaId?: number }): FiltroDosPaineis {
  return {
    periodo: d.periodo ?? "hoje",
    ...(d.de ? { de: d.de } : {}),
    ...(d.ate ? { ate: d.ate } : {}),
    ...(d.canal ? { canal: d.canal } : {}),
    ...(d.atendenteId ? { atendenteId: d.atendenteId } : {}),
    ...(d.categoriaId ? { categoriaId: d.categoriaId } : {}),
  };
}

async function nomesDasPessoas(db: Banco, ids: number[]): Promise<Map<number, string>> {
  if (!ids.length) return new Map();
  const r = await sql<{ id: number; nome: string }>`SELECT id, nome FROM usuario WHERE id = ANY(${ids}::int[])`.execute(db);
  return new Map(r.rows.map((x) => [x.id, x.nome]));
}

async function nomesDasCategorias(db: Banco, ids: number[]): Promise<Map<number, string>> {
  if (!ids.length) return new Map();
  const r = await sql<{ id: number; nome: string }>`SELECT id, nome FROM categoria WHERE id = ANY(${ids}::int[])`.execute(db);
  return new Map(r.rows.map((x) => [x.id, x.nome]));
}

type LinhaDeEvento = { tipo: "total" | "motivo" | "pessoa" | "atendente"; serie: SerieDaOrigem; chave: string | null; eventos: number; unidades: number; centavos: string };

/**
 * Cancelamentos e descontos do período e do anterior, no mesmo instante e com o mesmo filtro do painel. Só para quem vê os
 * pedidos; o R$ só com o dinheiro (zero no lugar, na consulta); a pessoa e o atendente só com a equipe. Os descontos somem
 * com o filtro de categoria (o desconto é do pedido inteiro).
 */
async function cancelamentosEDescontos(
  db: Banco,
  unidadeId: number,
  filtro: FiltroDosPaineis,
  vista: VistaDosPaineis,
  i: IntervalosDoPainel,
  agora: Date,
): Promise<{ cancelamentos: CancelamentosDoPainel | null; descontos: DescontosDoPainel | null; canceladoPorAtendente: Map<number, { eventos: number; unidades: number; centavos: number }> }> {
  const canceladoPorAtendente = new Map<number, { eventos: number; unidades: number; centavos: number }>();
  if (!vista.pedidos) return { cancelamentos: null, descontos: null, canceladoPorAtendente };
  const instante = sql`${agora}::timestamptz`;
  const series = sql`(VALUES ('atual', ${i.de}::timestamptz, ${i.ate}::timestamptz), ('anterior', ${i.antDe}::timestamptz, ${i.antAte}::timestamptz)) AS s(serie, de, ate)`;
  const valor = vista.dinheiro ? sql`coalesce(sum(c.valor), 0)::text` : sql`'0'`;

  const rc = await sql<LinhaDeEvento>`
    WITH c AS MATERIALIZED (
      SELECT s.serie, x.* FROM ${series} JOIN LATERAL (${linhasCanceladas(unidadeId, sql`s.de`, sql`s.ate`, instante)}) x ON true
      WHERE ${filtroDasLinhas(filtro, vista)}
    )
    SELECT 'total' AS tipo, t.serie, NULL::text AS chave, count(DISTINCT c.evento)::int AS eventos, coalesce(sum(c.quantidade), 0)::int AS unidades, ${valor} AS centavos
    FROM (VALUES ('atual'), ('anterior')) AS t(serie) LEFT JOIN c ON c.serie = t.serie GROUP BY t.serie
    UNION ALL
    SELECT 'motivo', c.serie, c.motivo, count(DISTINCT c.evento)::int, sum(c.quantidade)::int, ${valor} FROM c WHERE c.serie = 'atual' GROUP BY 2, 3
    ${vista.equipe ? sql`UNION ALL
    SELECT 'pessoa', c.serie, coalesce(c.por::text, ''), count(DISTINCT c.evento)::int, sum(c.quantidade)::int, ${valor} FROM c WHERE c.serie = 'atual' GROUP BY 2, 3
    UNION ALL
    SELECT 'atendente', c.serie, c.lancado_por::text, count(DISTINCT c.evento)::int, sum(c.quantidade)::int, ${valor}
    FROM c JOIN usuario u ON u.id = c.lancado_por WHERE c.serie = 'atual' AND ${SEM_TECNICOS} GROUP BY 2, 3` : sql``}`.execute(db);
  const total = (serie: SerieDaOrigem) => rc.rows.find((x) => x.tipo === "total" && x.serie === serie)!;
  const ordem = (p: GrupoDoPainel, q: GrupoDoPainel) => (vista.dinheiro ? (q.centavos ?? 0) - (p.centavos ?? 0) : 0) || q.eventos - p.eventos || p.nome.localeCompare(q.nome, "pt-BR");
  const grupo = (x: LinhaDeEvento, nome: string, pessoaId?: number | null): GrupoDoPainel => ({
    chave: x.chave ?? "",
    nome,
    eventos: x.eventos,
    unidades: x.unidades,
    centavos: vista.dinheiro ? Number(x.centavos) : null,
    ...(pessoaId !== undefined ? { pessoaId } : {}),
  });
  const pessoas = rc.rows.filter((x) => x.tipo === "pessoa");
  const nomes = await nomesDasPessoas(db, pessoas.filter((x) => x.chave).map((x) => Number(x.chave)));
  for (const x of rc.rows.filter((y) => y.tipo === "atendente")) canceladoPorAtendente.set(Number(x.chave), { eventos: x.eventos, unidades: x.unidades, centavos: Number(x.centavos) });
  const cancelamentos: CancelamentosDoPainel = {
    eventos: { atual: total("atual").eventos, anterior: total("anterior").eventos },
    unidades: { atual: total("atual").unidades, anterior: total("anterior").unidades },
    centavos: vista.dinheiro ? { atual: Number(total("atual").centavos), anterior: Number(total("anterior").centavos) } : null,
    porMotivo: rc.rows
      .filter((x) => x.tipo === "motivo")
      .map((x) => grupo(x, NOME_DO_MOTIVO_DE_CANCELAMENTO[x.chave as MotivoDeCancelamento] ?? x.chave ?? ""))
      .sort(ordem),
    porPessoa: vista.equipe ? pessoas.map((x) => grupo(x, x.chave ? (nomes.get(Number(x.chave)) ?? "Pessoa") : "Sistema (sem pessoa)", x.chave ? Number(x.chave) : null)).sort(ordem) : null,
  };

  if (filtro.categoriaId) return { cancelamentos, descontos: null, canceladoPorAtendente };
  const rd = await sql<LinhaDeEvento>`
    WITH c AS MATERIALIZED (
      SELECT s.serie, x.* FROM ${series} JOIN LATERAL (${descontosLancados(unidadeId, sql`s.de`, sql`s.ate`, instante)}) x ON true
      WHERE ${filtroDosPedidos(filtro, vista, instante)}
    )
    SELECT 'total' AS tipo, t.serie, NULL::text AS chave, count(c.id)::int AS eventos, 0 AS unidades, '0' AS centavos
    FROM (VALUES ('atual'), ('anterior')) AS t(serie) LEFT JOIN c ON c.serie = t.serie GROUP BY t.serie
    UNION ALL
    SELECT 'motivo', c.serie, c.tipo, count(*)::int, 0, '0' FROM c WHERE c.serie = 'atual' GROUP BY 2, 3
    ${vista.equipe ? sql`UNION ALL
    SELECT 'pessoa', c.serie, c.autorizou, count(*)::int, 0, '0' FROM c WHERE c.serie = 'atual' GROUP BY 2, 3` : sql``}`.execute(db);
  const totalD = (serie: SerieDaOrigem) => rd.rows.find((x) => x.tipo === "total" && x.serie === serie)!;
  const pessoasD = rd.rows.filter((x) => x.tipo === "pessoa");
  const nomesD = await nomesDasPessoas(db, pessoasD.filter((x) => /^\d+$/.test(x.chave ?? "")).map((x) => Number(x.chave)));
  const grupoD = (x: LinhaDeEvento, nome: string, pessoaId?: number | null): GrupoDoPainel => ({ chave: x.chave ?? "", nome, eventos: x.eventos, unidades: null, centavos: null, ...(pessoaId !== undefined ? { pessoaId } : {}) });
  const ordemD = (p: GrupoDoPainel, q: GrupoDoPainel) => q.eventos - p.eventos || p.nome.localeCompare(q.nome, "pt-BR");
  const descontos: DescontosDoPainel = {
    eventos: { atual: totalD("atual").eventos, anterior: totalD("anterior").eventos },
    porTipo: rd.rows
      .filter((x) => x.tipo === "motivo")
      .map((x) => grupoD(x, NOME_DO_TIPO_DE_DESCONTO[x.chave as TipoDeDescontoDoPainel] ?? x.chave ?? ""))
      .sort(ordemD),
    porPessoa: vista.equipe
      ? pessoasD
          .map((x) => (x.chave === "sem" ? grupoD(x, SEM_AUTORIZACAO, null) : x.chave === "sistema" ? grupoD(x, AUTOR_SISTEMA, null) : grupoD(x, nomesD.get(Number(x.chave)) ?? "Pessoa", Number(x.chave))))
          .sort(ordemD)
      : null,
  };
  return { cancelamentos, descontos, canceladoPorAtendente };
}

async function nomesDosProdutos(db: Banco, ids: number[]): Promise<Map<number, { nome: string; categoria: string }>> {
  if (!ids.length) return new Map();
  const r = await sql<{ id: number; nome: string; categoria: string }>`
    SELECT p.id, p.nome, c.nome AS categoria FROM produto p JOIN categoria c ON c.id = p.categoria_id WHERE p.id = ANY(${ids}::int[])`.execute(db);
  return new Map(r.rows.map((x) => [x.id, { nome: x.nome, categoria: x.categoria }]));
}

const NOME_DO_ALVO: Readonly<Record<"vendas" | "pedidos" | "ticket", string>> = { vendas: "Vendas", pedidos: "Pedidos", ticket: "Tíquete médio" };

/**
 * A lista que forma um número dos painéis (o número "abre a origem"). `dados`: o filtro do painel mais `alvo` (vendas,
 * pedidos, ticket, hora com `hora`, produto com `produtoId`), `serie` ("anterior" para a lista do período comparado) e
 * `pagina`. Pede a mesma permissão do número; quem vê os pedidos recebe os pedidos, quem vê só o dinheiro (o financeiro)
 * recebe a soma por dia. A `soma` é da lista inteira (todas as páginas) e é igual ao número do painel.
 *
 * `instante`: o `agora` do painel (ISO). A lista é a do painel naquele instante (vendas enviadas e cancelamentos feitos até
 * ele). Só vale do mesmo dia da loja de agora e nunca do futuro: fora disso, `desatualizado` (a tela recalcula o painel). Não
 * é recusa de cargo (não vai para a auditoria): sem essa conferência, um instante antigo faria um dia velho passar por "Hoje"
 * e furaria o `faturamento.ver` do Mês e do Personalizado. Sem `instante`, o de agora.
 */
export async function origemDoNumero(db: Banco, ator: Ator | null, dados: unknown, opcoes: { agora?: Date; tempoMaximoMs?: number } = {}): Promise<ListaDeOrigem> {
  // A área antes de tudo: quem não abre os painéis é recusado mesmo com o pedido malformado.
  const quem0 = await exigir(db, ator, ACAO_DOS_PAINEIS, { tipo: "paineis" });
  const d = lerDados(esquemaDaOrigem, dados);
  const { quem, vista } = await conferirFiltro(db, quem0, d);
  // A permissão do número (a mesma do painel); a recusa fica na auditoria.
  const acoes = acoesDoAlvo(d.alvo);
  for (const a of acoes.todas) await exigir(db, quem, a, { tipo: "paineis", id: d.alvo });
  if (acoes.umaDelas && !acoes.umaDelas.some((a) => pode(quem.cargoAtivo, a))) await exigir(db, quem, acoes.umaDelas[0]!, { tipo: "paineis", id: d.alvo });

  const filtro = filtroDe(d);
  const serie: SerieDaOrigem = d.serie ?? "atual";
  const pagina = d.pagina ?? 1;
  const eventos = d.alvo === "cancelamentos" || d.alvo === "descontos";
  const forma: ListaDeOrigem["forma"] =
    d.alvo === "cancelamentos" || d.alvo === "descontos" || d.alvo === "rodadas" || d.alvo === "entregas" || d.alvo === "preparos" || d.alvo === "semVenda"
      ? d.alvo
      : d.alvo === "ocupacoes"
        ? "ocupacoes"
        : d.alvo === "estoqueItens"
        ? "estoqueItens"
        : d.alvo === "estoqueConsumo" || d.alvo === "estoqueSobra"
          ? "estoqueMovimentos"
          : vista.pedidos
        ? "pedidos"
        : "dias";

  // Estoque: as áreas do cargo, conferidas fora da transação só de leitura (a recusa vai para a auditoria).
  const areasDoEstoque = d.alvo === "estoqueItens" || d.alvo === "estoqueConsumo" || d.alvo === "estoqueSobra" ? await areasDaListaDoEstoque(db, quem, d.area, d.itemId) : null;

  return soLeitura(db, opcoes.tempoMaximoMs, async (trx) => {
    const agora = await relogio(trx, opcoes.agora);
    let instante = agora;
    if (d.instante) {
      instante = new Date(d.instante);
      const c = (
        await sql<{ ok: boolean }>`
          SELECT (${instante}::timestamptz <= ${agora}::timestamptz
            AND (${instante}::timestamptz AT TIME ZONE u.fuso_horario)::date = (${agora}::timestamptz AT TIME ZONE u.fuso_horario)::date) AS ok
          FROM unidade u WHERE u.id = ${quem.unidadeId}`.execute(trx)
      ).rows[0];
      if (!c?.ok) throw new ErroDeRegra("desatualizado", "O painel ficou desatualizado. Atualize a tela.", { motivo: "painel_desatualizado" });
    }
    const { i } = await intervalos(trx, quem.unidadeId, filtro, instante);
    // Os mesmos limites do número: o período (ou o anterior); "por hora" no anterior de Hoje vai até o fim do dia comparado.
    const de = serie === "atual" ? i.de : i.antDe;
    const ate = serie === "atual" ? i.ate : d.alvo === "hora" ? i.antAteGrafico : i.antAte;
    const base = { alvo: d.alvo, serie, instante: instante.toISOString(), de: serie === "atual" ? i.diaDe : i.antDiaDe, ate: serie === "atual" ? i.diaAte : i.antDiaAte, forma, pagina };
    if (eventos) return listaDeEventos(trx, quem, vista, filtro, d, { de, ate, instante, fuso: i.fuso }, base);
    if (ehAlvoDosTempos(d.alvo)) return listaDosTempos(trx, quem, vista, filtro, d, { de, ate, instante, fuso: i.fuso }, base);
    if (d.alvo === "semVenda") return listaDaVendaPerdida(trx, quem, vista, filtro, d, { de, ate, instante, fuso: i.fuso }, base);
    if (d.alvo === "ocupacoes") return listaDoSalao(trx, quem, d, { de, ate, corte: corteDoSalao(serie, i, sql`${instante}::timestamptz`), fuso: i.fuso }, base);
    if (areasDoEstoque) return listaDoEstoque(trx, areasDoEstoque, !pode(quem.cargoAtivo, "estoque.desfazer"), d, { de, ate, instante, fuso: i.fuso }, base);
    const doAlvo =
      d.alvo === "hora"
        ? sql`extract(hour FROM x.enviada_em AT TIME ZONE ${i.fuso})::int = ${d.hora!}`
        : d.alvo === "produto"
          ? sql`x.produto_id = ${d.produtoId!}`
          : d.alvo === "diaDaSemana"
            ? sql`extract(dow FROM x.enviada_em AT TIME ZONE ${i.fuso})::int = ${d.diaDaSemana!}`
            : sql`true`;
    const linhasVendidas = sql`SELECT x.* FROM (${itensVendidos(quem.unidadeId, sql`${de}::timestamptz`, sql`${ate}::timestamptz`, { cancelamentosAte: sql`${instante}::timestamptz` })}) x
      WHERE ${filtroDasLinhas(filtro, vista)} AND ${doAlvo}`;
    // O que o cargo não vê não é somado nem contado (zero no lugar): o valor sem o dinheiro; a contagem de pedidos e as unidades
    // sem os pedidos (o financeiro: a lista dele é por dia, e as páginas contam os dias).
    const valor = vista.dinheiro ? sql`coalesce(sum(v.valor), 0)::text` : sql`'0'`;
    const contagem = vista.pedidos ? sql`count(DISTINCT v.pedido_id)::int` : sql`0`;
    const unidades = vista.pedidos ? sql`coalesce(sum(v.quantidade), 0)::int` : sql`0`;

    const s = (
      await sql<{ centavos: string; pedidos: number; quantidade: number; dias: number; ate_as: string }>`
        SELECT ${valor} AS centavos, ${contagem} AS pedidos, ${unidades} AS quantidade,
          count(DISTINCT (v.enviada_em AT TIME ZONE ${i.fuso})::date)::int AS dias,
          to_char(${ate}::timestamptz AT TIME ZONE ${i.fuso}, 'HH24:MI') AS ate_as
        FROM (${linhasVendidas}) v`.execute(trx)
    ).rows[0]!;
    const quantasLinhas = forma === "pedidos" ? s.pedidos : s.dias;
    const paginas = Math.max(1, Math.ceil(quantasLinhas / LINHAS_DA_ORIGEM_POR_PAGINA));
    const pular = (pagina - 1) * LINHAS_DA_ORIGEM_POR_PAGINA;

    let linhas: LinhaDaListaDeOrigem[];
    if (forma === "pedidos") {
      const r = await sql<{ pedido_id: number; quando: Date; origem: CanalDoRelatorio; quantidade: number; centavos: string }>`
        SELECT v.pedido_id, min(v.enviada_em) AS quando, v.origem, sum(v.quantidade)::int AS quantidade, ${valor} AS centavos
        FROM (${linhasVendidas}) v
        GROUP BY v.pedido_id, v.origem
        ORDER BY min(v.enviada_em), v.pedido_id
        LIMIT ${LINHAS_DA_ORIGEM_POR_PAGINA} OFFSET ${pular}`.execute(trx);
      linhas = r.rows.map((x) => ({
        tipo: "pedido" as const,
        pedidoId: x.pedido_id,
        quando: x.quando.toISOString(),
        canal: x.origem,
        nomeDoCanal: NOME_DO_CANAL_DOS_PAINEIS[x.origem] ?? x.origem,
        quantidade: x.quantidade,
        valorCentavos: vista.dinheiro ? Number(x.centavos) : null,
      }));
    } else {
      const r = await sql<{ dia: string; centavos: string }>`
        SELECT to_char((v.enviada_em AT TIME ZONE ${i.fuso})::date, 'YYYY-MM-DD') AS dia, sum(v.valor)::text AS centavos
        FROM (${linhasVendidas}) v
        GROUP BY 1 ORDER BY 1
        LIMIT ${LINHAS_DA_ORIGEM_POR_PAGINA} OFFSET ${pular}`.execute(trx);
      linhas = r.rows.map((x) => ({ tipo: "dia" as const, dia: x.dia, valorCentavos: Number(x.centavos) }));
    }

    const titulo =
      d.alvo === "hora"
        ? `Às ${textoDaHora(d.hora!)}`
        : d.alvo === "produto"
          ? ((await nomesDosProdutos(trx, [d.produtoId!])).get(d.produtoId!)?.nome ?? "Produto")
          : d.alvo === "diaDaSemana"
            ? NOME_DO_DIA_DA_SEMANA[d.diaDaSemana!]!
            : NOME_DO_ALVO[d.alvo as keyof typeof NOME_DO_ALVO];

    return {
      alvo: d.alvo,
      serie,
      titulo,
      instante: instante.toISOString(),
      // Até que hora do último dia a lista vai (Hoje: agora; a comparação de Hoje: a mesma hora da semana passada); nulo no dia inteiro.
      ateAs: s.ate_as === "00:00" ? null : s.ate_as,
      de: serie === "atual" ? i.diaDe : i.antDiaDe,
      ate: serie === "atual" ? i.diaAte : i.antDiaAte,
      forma,
      soma: {
        centavos: vista.dinheiro ? Number(s.centavos) : null,
        pedidos: vista.pedidos ? s.pedidos : null,
        quantidade: vista.pedidos ? s.quantidade : null,
        eventos: null,
      },
      pagina,
      paginas,
      linhas,
    };
  });
}

/**
 * A lista dos cancelamentos ou dos descontos que formam um número (o total, um motivo ou tipo, uma pessoa), com o mesmo
 * filtro, o mesmo período e o mesmo instante do painel. Uma linha por cancelamento (de item ou de pedido inteiro) ou por
 * desconto. Quem cancelou ou autorizou só com a equipe; o R$ só com o dinheiro; o motivo do convênio só para o financeiro
 * e quem cuida dos convênios (como nos Fechamentos do caixa).
 */
async function listaDeEventos(
  db: Banco,
  quem: Quem,
  vista: VistaDosPaineis,
  filtro: FiltroDosPaineis,
  d: { alvo: AlvoDaOrigem; motivo?: string; pessoaId?: number },
  limites: { de: Date; ate: Date; instante: Date; fuso: string },
  base: Omit<ListaDeOrigem, "titulo" | "ateAs" | "soma" | "paginas" | "linhas">,
): Promise<ListaDeOrigem> {
  const de = sql`${limites.de}::timestamptz`;
  const ate = sql`${limites.ate}::timestamptz`;
  const instante = sql`${limites.instante}::timestamptz`;
  const pular = (base.pagina - 1) * LINHAS_DA_ORIGEM_POR_PAGINA;
  const ateAs = (await sql<{ h: string }>`SELECT to_char(${ate} AT TIME ZONE ${limites.fuso}, 'HH24:MI') AS h`.execute(db)).rows[0]!.h;
  const nomeDaPessoa = d.pessoaId ? ((await nomesDasPessoas(db, [d.pessoaId])).get(d.pessoaId) ?? "Pessoa") : null;

  if (d.alvo === "cancelamentos") {
    const recorte = sql`${d.motivo ? sql`x.motivo = ${d.motivo}` : sql`true`} AND ${d.pessoaId ? sql`x.por = ${d.pessoaId}` : sql`true`}`;
    const c = sql`SELECT x.* FROM (${linhasCanceladas(quem.unidadeId, de, ate, instante)}) x WHERE ${filtroDasLinhas(filtro, vista)} AND ${recorte}`;
    const valor = vista.dinheiro ? sql`coalesce(sum(c.valor), 0)::text` : sql`'0'`;
    const s = (await sql<{ eventos: number; unidades: number; centavos: string }>`
      SELECT count(DISTINCT c.evento)::int AS eventos, coalesce(sum(c.quantidade), 0)::int AS unidades, ${valor} AS centavos FROM (${c}) c`.execute(db)).rows[0]!;
    // B1 da revisão do PR 730: o texto livre do motivo (pode citar uma pessoa ou um valor) só vai para quem gerencia a equipe;
    // para os outros, nem sai do banco: vale o motivo padronizado.
    const texto = vista.equipe ? sql`c.texto` : sql`NULL::text`;
    const r = await sql<{ pedido_id: number; em: Date; origem: CanalDoRelatorio; motivo: MotivoDeCancelamento; texto: string | null; por: number | null; quantidade: number; centavos: string }>`
      SELECT c.pedido_id, c.em, c.origem, c.motivo, ${texto} AS texto, c.por, sum(c.quantidade)::int AS quantidade, ${valor} AS centavos
      FROM (${c}) c GROUP BY c.evento, c.pedido_id, c.em, c.origem, c.motivo, 5, c.por
      ORDER BY c.em, c.evento LIMIT ${LINHAS_DA_ORIGEM_POR_PAGINA} OFFSET ${pular}`.execute(db);
    const nomes = vista.equipe ? await nomesDasPessoas(db, r.rows.filter((x) => x.por !== null).map((x) => x.por!)) : new Map<number, string>();
    const titulo = [d.motivo ? NOME_DO_MOTIVO_DE_CANCELAMENTO[d.motivo as MotivoDeCancelamento] : "Cancelamentos", nomeDaPessoa].filter(Boolean).join(": ");
    return {
      ...base,
      titulo,
      ateAs: ateAs === "00:00" ? null : ateAs,
      soma: { centavos: vista.dinheiro ? Number(s.centavos) : null, pedidos: null, quantidade: s.unidades, eventos: s.eventos },
      paginas: Math.max(1, Math.ceil(s.eventos / LINHAS_DA_ORIGEM_POR_PAGINA)),
      linhas: r.rows.map((x) => ({
        tipo: "cancelamento" as const,
        pedidoId: x.pedido_id,
        quando: x.em.toISOString(),
        canal: x.origem,
        nomeDoCanal: NOME_DO_CANAL_DOS_PAINEIS[x.origem] ?? x.origem,
        motivo: NOME_DO_MOTIVO_DE_CANCELAMENTO[x.motivo] ?? x.motivo,
        texto: vista.equipe ? x.texto : null,
        pessoa: vista.equipe ? (x.por === null ? "Sistema (sem pessoa)" : (nomes.get(x.por) ?? "Pessoa")) : null,
        quantidade: x.quantidade,
        valorCentavos: vista.dinheiro ? Number(x.centavos) : null,
      })),
    };
  }

  const recorte = sql`${d.motivo ? sql`x.tipo = ${d.motivo}` : sql`true`} AND ${d.pessoaId ? sql`x.autorizou_id = ${d.pessoaId}` : sql`true`}`;
  const c = sql`SELECT x.* FROM (${descontosLancados(quem.unidadeId, de, ate, instante)}) x WHERE ${filtroDosPedidos(filtro, vista, instante)} AND ${recorte}`;
  const s = (await sql<{ eventos: number }>`SELECT count(*)::int AS eventos FROM (${c}) c`.execute(db)).rows[0]!;
  // B1: o motivo escrito (o de funcionário grava "Funcionário NOME, 15%" e, ao trocar, um valor em R$) só para quem gerencia
  // a equipe; para os outros, nem sai do banco (vale o tipo do desconto). Quem autorizou, também só para a equipe.
  const r = await sql<{ id: number; pedido_id: number; em: Date; origem: CanalDoRelatorio; tipo: TipoDeDescontoDoPainel; motivo: string | null; autorizou: string | null; autorizou_id: number | null }>`
    SELECT c.id, c.pedido_id, c.em, c.origem, c.tipo, ${vista.equipe ? sql`c.motivo` : sql`NULL::text`} AS motivo,
      ${vista.equipe ? sql`c.autorizou` : sql`NULL::text`} AS autorizou, ${vista.equipe ? sql`c.autorizou_id` : sql`NULL::int`} AS autorizou_id
    FROM (${c}) c ORDER BY c.em, c.id
    LIMIT ${LINHAS_DA_ORIGEM_POR_PAGINA} OFFSET ${pular}`.execute(db);
  const nomes = vista.equipe ? await nomesDasPessoas(db, r.rows.filter((x) => x.autorizou_id !== null).map((x) => x.autorizou_id!)) : new Map<number, string>();
  // O motivo do convênio (empresa e pessoa) é do financeiro e de quem cuida dos convênios (decisão 0047).
  const veConvenio = ACOES_DO_MOTIVO_DO_CONVENIO.some((a) => pode(quem.cargoAtivo, a));
  const titulo = [d.motivo ? NOME_DO_TIPO_DE_DESCONTO[d.motivo as TipoDeDescontoDoPainel] : "Descontos", nomeDaPessoa].filter(Boolean).join(": ");
  return {
    ...base,
    titulo,
    ateAs: ateAs === "00:00" ? null : ateAs,
    soma: { centavos: null, pedidos: null, quantidade: null, eventos: s.eventos },
    paginas: Math.max(1, Math.ceil(s.eventos / LINHAS_DA_ORIGEM_POR_PAGINA)),
    linhas: r.rows.map((x) => ({
      tipo: "desconto" as const,
      pedidoId: x.pedido_id,
      quando: x.em.toISOString(),
      canal: x.origem,
      nomeDoCanal: NOME_DO_CANAL_DOS_PAINEIS[x.origem] ?? x.origem,
      tipoDoDesconto: NOME_DO_TIPO_DE_DESCONTO[x.tipo] ?? x.tipo,
      motivo: !vista.equipe || x.motivo === null ? (NOME_DO_TIPO_DE_DESCONTO[x.tipo] ?? x.tipo) : x.tipo === "convenio" && !veConvenio ? "Convênio de empresa" : x.motivo,
      pessoa: !vista.equipe ? null : x.autorizou === "sem" ? SEM_AUTORIZACAO : x.autorizou === "sistema" ? AUTOR_SISTEMA : (nomes.get(x.autorizou_id!) ?? "Pessoa"),
    })),
  };
}

// ---------------------------------------------------------------- Tempos (PR 3 da E33)
//
// Prometido x realizado da cozinha (o "prometido" é o que a estimativa gravou no envio da rodada, decisão 0037) e da
// entrega (H18: o prometido ao cliente refeito das partes gravadas), e o tempo real de preparo por produto, estação e turno.
// Tudo no instante do painel: os toques da cozinha, os "desfeitos", os cancelamentos e os passos da entrega depois dele não
// contam. Só período e canal; quem vê: os pedidos (H19). Sem R$ e sem nomes de pessoas.

const esquemaDosTempos = z
  .strictObject({ periodo: camposDoFiltro.periodo, de: camposDoFiltro.de, ate: camposDoFiltro.ate, canal: camposDoFiltro.canal }, { error: "Filtro inválido." })
  .superRefine(conferirPeriodo);

/** O toque `x` (de `producao_item_evento`) vale no instante: feito até ele e não desfeito até ele. */
const toqueValeEm = (x: string, instante: TrechoSql) =>
  sql`${sql.ref(`${x}.em`)} <= ${instante} AND NOT EXISTS (SELECT 1 FROM producao_item_evento dz WHERE dz.desfaz = ${sql.ref(`${x}.id`)} AND dz.em <= ${instante})`;
/** O item do pedido `pi` ainda vale no instante (não cancelado por inteiro até ele). */
const itemValeEm = (instante: TrechoSql) =>
  sql`coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = pi.id AND c.em <= ${instante}), 0) < pi.quantidade`;
/** O pedido `p` não estava cancelado no instante. */
const pedidoValeEm = (instante: TrechoSql) => sql`NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id AND f.situacao = 'cancelado' AND f.em <= ${instante})`;
/** O filtro dos tempos sobre o pedido `p`: o canal e o salão do supervisor. */
const filtroDosTempos = (f: FiltroDosPaineis, vista: VistaDosPaineis) =>
  sql`${f.canal ? sql`${ORIGEM_DO_PEDIDO} = ${f.canal}` : sql`true`} AND ${vista.soSalao ? sql`p.canal = 'loja'` : sql`true`}`;
/** O primeiro "Pronto" que vale do item `ti` (de `producao_ticket_item`) no instante. */
const prontoDoItem = (instante: TrechoSql) =>
  sql`(SELECT min(y.em) FROM producao_item_evento y WHERE y.ticket_item_id = ti.id AND y.situacao = 'pronto' AND ${toqueValeEm("y", instante)})`;

/** As rodadas enviadas em [de, ate) com o prometido do envio, e quando ficaram prontas (nulo: ainda não, no instante). */
function rodadasComPrometido(unidadeId: number, de: TrechoSql, ate: TrechoSql, instante: TrechoSql, filtro: TrechoSql) {
  return sql`
    SELECT ro.id AS rodada_id, p.id AS pedido_id, ${ORIGEM_DO_PEDIDO} AS origem, ro.enviada_em, e.previsto_para,
      max(it.pronto_em) AS pronta_em, count(*) FILTER (WHERE it.pronto_em IS NULL)::int AS faltam,
      -- O atraso de cada rodada, em segundos inteiros (para cima), calculado UMA vez aqui: a linha da lista, o total da lista
      -- e o do painel somam este mesmo número (L5 da revisão do PR 742). Nulo: ainda na produção.
      CASE WHEN count(*) FILTER (WHERE it.pronto_em IS NULL) = 0 THEN greatest(0, ceil(extract(epoch FROM max(it.pronto_em) - e.previsto_para)))::int END AS atraso_s
    FROM pedido_rodada ro
    JOIN pedido p ON p.id = ro.pedido_id
    JOIN rodada_estimativa e ON e.rodada_id = ro.id AND e.motivo = 'envio' AND e.em <= ${instante}
    JOIN LATERAL (
      SELECT ${prontoDoItem(instante)} AS pronto_em
      FROM producao_ticket t JOIN producao_ticket_item ti ON ti.ticket_id = t.id JOIN pedido_item pi ON pi.id = ti.pedido_item_id
      WHERE t.rodada_id = ro.id AND ${itemValeEm(instante)}
    ) it ON true
    WHERE p.unidade_id = ${unidadeId} AND ro.estado = 'enviada' AND ro.enviada_em >= ${de} AND ro.enviada_em < ${ate} AND ro.enviada_em <= ${instante}
      AND ${pedidoValeEm(instante)} AND ${filtro}
    GROUP BY ro.id, p.id, ro.enviada_em, e.previsto_para`;
}

/**
 * Os pedidos da loja online entregues em [de, ate) (o "Entregue" do motoboy), com o prometido ao cliente (H18): o prometido
 * da cozinha (o maior das rodadas), mais o prazo a mais da casa e o tempo do bairro como estavam no "Pagar", arredondado para
 * cima de 5 em 5 minutos (como a tela do cliente mostra). Pedido sem o prometido da cozinha fica de fora.
 */
function entregasComPrometido(unidadeId: number, de: TrechoSql, ate: TrechoSql, instante: TrechoSql, filtro: TrechoSql, semPrevisao = false) {
  return sql`
    WITH ent AS (
      SELECT DISTINCT ON (en.pedido_id) en.pedido_id, ev.em AS entregue_em,
        (SELECT s.em FROM entrega_evento s WHERE s.entrega_id = en.id AND s.tipo = 'saiu' AND s.em <= ${instante}) AS saiu_em
      FROM entrega en JOIN entrega_evento ev ON ev.entrega_id = en.id AND ev.tipo = 'entregue'
      JOIN pedido p ON p.id = en.pedido_id
      WHERE p.unidade_id = ${unidadeId} AND ev.em >= ${de} AND ev.em < ${ate} AND ev.em <= ${instante} AND ${filtro}
      ORDER BY en.pedido_id, ev.em
    ), partes AS (
      SELECT ent.*,
        -- O pronto que a cozinha estimou no envio (a hora do envio mais os segundos da estimativa, sem arredondar), da rodada que
        -- fica pronta por último (B2 da revisão do PR 742).
        (SELECT max(e.em + make_interval(secs => e.pronto_s)) FROM rodada_estimativa e JOIN pedido_rodada r ON r.id = e.rodada_id
          WHERE r.pedido_id = ent.pedido_id AND e.motivo = 'envio' AND e.em <= ${instante}) AS cozinha_para,
        (SELECT c.prazo_extra_min FROM loja_online_config c WHERE c.unidade_id = ${unidadeId} AND c.em <= o.criado_em ORDER BY c.id DESC LIMIT 1) AS extra_min,
        (SELECT v.minutos_entrega FROM loja_online_bairro_versao v WHERE v.bairro_id = o.bairro_id AND v.em <= o.criado_em ORDER BY v.id DESC LIMIT 1) AS bairro_min,
        (SELECT CASE WHEN count(*) FILTER (WHERE x.pronto_em IS NULL) > 0 THEN NULL ELSE max(x.pronto_em) END FROM (
          SELECT ${prontoDoItem(instante)} AS pronto_em
          FROM pedido_rodada ro JOIN producao_ticket t ON t.rodada_id = ro.id JOIN producao_ticket_item ti ON ti.ticket_id = t.id
          JOIN pedido_item pi ON pi.id = ti.pedido_item_id
          WHERE ro.pedido_id = ent.pedido_id AND ${itemValeEm(instante)}) x) AS pronto_em
      FROM ent JOIN loja_pedido o ON o.pedido_id = ent.pedido_id AND o.receber = 'entrega'
    )
    SELECT y.*,
      greatest(0, ceil(extract(epoch FROM y.entregue_em - y.prometido)))::int AS atraso_s,
      CASE WHEN y.pronto_em IS NULL THEN 0 ELSE greatest(0, ceil(extract(epoch FROM y.pronto_em - y.cozinha_para)))::int END AS cozinha_s,
      CASE WHEN y.saiu_em IS NULL THEN 0 ELSE greatest(0, ceil(extract(epoch FROM y.entregue_em - y.saiu_em))::int - coalesce(y.bairro_min, 0) * 60) END AS rua_s
    FROM (
      -- Arredondado UMA vez, para cima de 5 em 5 minutos no relógio, como a página de acompanhamento mostra ao cliente
      -- (previsaoParaOCliente: o pronto estimado mais o prazo a mais da casa e o tempo do bairro).
      SELECT partes.*,
        to_timestamp(ceil(extract(epoch FROM partes.cozinha_para + make_interval(mins => coalesce(partes.extra_min, 0) + coalesce(partes.bairro_min, 0))) / 300) * 300) AS prometido
      -- \`semPrevisao\`: só as que ficaram fora da conta (sem a estimativa do envio gravada; L2 da 2ª revisão do PR 742).
      FROM partes WHERE partes.cozinha_para IS ${semPrevisao ? sql`NULL` : sql`NOT NULL`}
    ) y`;
}

/** Medidas de tempo de preparo válidas: de 20 s até 3 vezes o cadastro (no máximo 3 h), como a estimativa (decisão 0037). */
const MEDIDA_DE_PREPARO = sql`m.s >= 20 AND m.s <= least(10800, coalesce(m.cadastro_min * 60 * 3, 10800))`;

/**
 * Os preparos medidos com o "Pronto" em [de, ate): do último "Em preparo" que vale ao primeiro "Pronto" que vale, de itens
 * de 1 unidade (um lote não é o tempo de um), com a estação do "Pronto" e o turno do início.
 */
function preparosMedidos(unidadeId: number, de: TrechoSql, ate: TrechoSql, instante: TrechoSql, filtro: TrechoSql) {
  return sql`
    WITH pr AS (
      SELECT ti.id AS ticket_item_id, p.id AS pedido_id, ti.produto_id, x.id AS pronto_id, x.em AS pronto_em, x.estacao_id
      FROM producao_item_evento x
      JOIN producao_ticket_item ti ON ti.id = x.ticket_item_id JOIN producao_ticket t ON t.id = ti.ticket_id
      JOIN pedido_rodada ro ON ro.id = t.rodada_id JOIN pedido p ON p.id = ro.pedido_id JOIN pedido_item pi ON pi.id = ti.pedido_item_id
      WHERE p.unidade_id = ${unidadeId} AND x.situacao = 'pronto' AND x.em >= ${de} AND x.em < ${ate} AND ti.quantidade = 1
        AND ${toqueValeEm("x", instante)} AND ${itemValeEm(instante)} AND ${filtro}
        AND x.id = (SELECT min(y.id) FROM producao_item_evento y WHERE y.ticket_item_id = ti.id AND y.situacao = 'pronto' AND ${toqueValeEm("y", instante)})
    )
    SELECT m.* FROM (
      SELECT pr.*, ini.em AS inicio_em, ceil(extract(epoch FROM pr.pronto_em - ini.em))::int AS s, prod.tempo_preparo_min AS cadastro_min,
        (SELECT tu.turno_id FROM turno_em(${unidadeId}, ini.em) tu) AS turno_id
      FROM pr
      JOIN LATERAL (SELECT z.em FROM producao_item_evento z WHERE z.ticket_item_id = pr.ticket_item_id AND z.situacao = 'preparo' AND z.id < pr.pronto_id
        AND ${toqueValeEm("z", instante)} ORDER BY z.id DESC LIMIT 1) ini ON true
      JOIN produto prod ON prod.id = pr.produto_id
    ) m WHERE ${MEDIDA_DE_PREPARO}`;
}

const media = (soma: number, n: number) => (n > 0 ? Math.round(soma / n) : 0);
const situacaoDaRodada = (s: SituacaoDoPrazo) =>
  s === "no_prazo" ? sql`r.faltam = 0 AND r.pronta_em <= r.previsto_para` : s === "atrasadas" ? sql`r.faltam = 0 AND r.pronta_em > r.previsto_para` : s === "pendentes" ? sql`r.faltam > 0` : sql`true`;
const situacaoDaEntrega = (s: SituacaoDoPrazo) =>
  s === "no_prazo" ? sql`r.entregue_em <= r.prometido` : s === "atrasadas" ? sql`r.entregue_em > r.prometido` : sql`true`;

/**
 * O painel de Tempos: prometido x realizado da cozinha e da entrega (no período e no anterior) e o tempo real de preparo por
 * produto, estação e turno. `dados`: `{ periodo?, de?, ate?, canal? }`. `opcoes.agora` só para testes.
 */
export async function paineisDeTempos(db: Banco, ator: Ator | null, dados: unknown = {}, opcoes: { agora?: Date; tempoMaximoMs?: number } = {}): Promise<PaineisDeTempos> {
  const quem0 = await exigir(db, ator, ACAO_DOS_PAINEIS, { tipo: "paineis" });
  const d = lerDados(esquemaDosTempos, dados);
  const { quem, vista } = await conferirFiltro(db, quem0, d);
  const filtro = filtroDe(d);
  return soLeitura(db, opcoes.tempoMaximoMs, async (trx) => {
    const { i, hoje, agora } = await intervalos(trx, quem.unidadeId, filtro, await relogio(trx, opcoes.agora));
    const instante = sql`${agora}::timestamptz`;
    const series = sql`(VALUES ('atual', ${i.de}::timestamptz, ${i.ate}::timestamptz), ('anterior', ${i.antDe}::timestamptz, ${i.antAte}::timestamptz)) AS s(serie, de, ate)`;
    const fx = filtroDosTempos(filtro, vista);
    type Prazo = { serie: SerieDaOrigem; total: number; no_prazo: number; atrasadas: number; pendentes: number; atraso_s: string };
    const prazo = (ls: Prazo[]): PrazoDoPainel => {
      const de = (serie: SerieDaOrigem) => ls.find((x) => x.serie === serie) ?? { total: 0, no_prazo: 0, atrasadas: 0, atraso_s: "0" };
      const a = de("atual");
      const b = de("anterior");
      return {
        total: { atual: a.total, anterior: b.total },
        noPrazo: { atual: a.no_prazo, anterior: b.no_prazo },
        atrasadas: { atual: a.atrasadas, anterior: b.atrasadas },
        atrasoMedioS: { atual: media(Number(a.atraso_s), a.atrasadas), anterior: media(Number(b.atraso_s), b.atrasadas) },
      };
    };

    let cozinha: PaineisDeTempos["cozinha"] = null;
    let entregas: PaineisDeTempos["entregas"] = null;
    let preparo: PaineisDeTempos["preparo"] = null;
    if (vista.pedidos) {
      const rc = await sql<Prazo>`
        SELECT s.serie, count(r.rodada_id)::int AS total,
          count(*) FILTER (WHERE r.faltam = 0 AND r.pronta_em <= r.previsto_para)::int AS no_prazo,
          count(*) FILTER (WHERE r.faltam = 0 AND r.pronta_em > r.previsto_para)::int AS atrasadas,
          count(*) FILTER (WHERE r.faltam > 0)::int AS pendentes,
          coalesce(sum(r.atraso_s) FILTER (WHERE r.faltam = 0 AND r.pronta_em > r.previsto_para), 0)::text AS atraso_s
        FROM ${series} LEFT JOIN LATERAL (${rodadasComPrometido(quem.unidadeId, sql`s.de`, sql`s.ate`, instante, fx)}) r ON true
        GROUP BY s.serie`.execute(trx);
      cozinha = { ...prazo(rc.rows), pendentes: rc.rows.find((x) => x.serie === "atual")?.pendentes ?? 0 };

      // A entrega é do delivery (loja online): o salão do supervisor e um canal que não é o delivery não têm.
      if (!vista.soSalao && (!filtro.canal || filtro.canal === "delivery")) {
        const re = await sql<Prazo & { cozinha_s: string; rua_s: string }>`
          SELECT s.serie, count(r.pedido_id)::int AS total,
            count(*) FILTER (WHERE r.entregue_em <= r.prometido)::int AS no_prazo,
            count(*) FILTER (WHERE r.entregue_em > r.prometido)::int AS atrasadas, 0 AS pendentes,
            coalesce(sum(r.atraso_s) FILTER (WHERE r.entregue_em > r.prometido), 0)::text AS atraso_s,
            coalesce(sum(r.cozinha_s) FILTER (WHERE r.entregue_em > r.prometido), 0)::text AS cozinha_s,
            coalesce(sum(r.rua_s) FILTER (WHERE r.entregue_em > r.prometido), 0)::text AS rua_s
          FROM ${series} LEFT JOIN LATERAL (${entregasComPrometido(quem.unidadeId, sql`s.de`, sql`s.ate`, instante, fx)}) r ON true
          GROUP BY s.serie`.execute(trx);
        const a = re.rows.find((x) => x.serie === "atual");
        const semPrevisao = (
          await sql<{ n: number }>`SELECT count(*)::int AS n FROM (${entregasComPrometido(quem.unidadeId, sql`${i.de}::timestamptz`, sql`${i.ate}::timestamptz`, instante, fx, true)}) r`.execute(trx)
        ).rows[0]!.n;
        entregas = {
          ...prazo(re.rows),
          cozinhaMedioS: media(Number(a?.cozinha_s ?? 0), a?.atrasadas ?? 0),
          ruaMedioS: media(Number(a?.rua_s ?? 0), a?.atrasadas ?? 0),
          semPrevisao,
        };
      }

      const rp = await sql<{ tipo: "total" | "produto" | "estacao" | "turno"; chave: number | null; nome: string | null; amostras: number; soma: string; cadastro_min: number | null }>`
        WITH m AS MATERIALIZED (${preparosMedidos(quem.unidadeId, sql`${i.de}::timestamptz`, sql`${i.ate}::timestamptz`, instante, fx)})
        SELECT 'total' AS tipo, NULL::int AS chave, NULL::text AS nome, count(*)::int AS amostras, coalesce(sum(m.s), 0)::text AS soma, NULL::int AS cadastro_min FROM m
        UNION ALL
        SELECT 'produto', m.produto_id, pr.nome, count(*)::int, sum(m.s)::text, pr.tempo_preparo_min FROM m JOIN produto pr ON pr.id = m.produto_id GROUP BY m.produto_id, pr.nome, pr.tempo_preparo_min
        UNION ALL
        SELECT 'estacao', m.estacao_id, es.nome, count(*)::int, sum(m.s)::text, NULL FROM m JOIN estacao es ON es.id = m.estacao_id GROUP BY m.estacao_id, es.nome
        UNION ALL
        SELECT 'turno', m.turno_id, tu.nome, count(*)::int, sum(m.s)::text, NULL FROM m LEFT JOIN turno tu ON tu.id = m.turno_id GROUP BY m.turno_id, tu.nome`.execute(trx);
      const grupo = (x: (typeof rp.rows)[number]): PreparoDoPainel => ({
        chave: x.chave,
        nome: x.nome ?? (x.tipo === "turno" ? "Fora dos turnos" : "Sem nome"),
        amostras: x.amostras,
        mediaS: media(Number(x.soma), x.amostras),
        ...(x.tipo === "produto" ? { cadastroS: x.cadastro_min === null ? null : x.cadastro_min * 60 } : {}),
      });
      const ordem = (p: PreparoDoPainel, q: PreparoDoPainel) => q.amostras - p.amostras || p.nome.localeCompare(q.nome, "pt-BR") || (p.chave ?? 0) - (q.chave ?? 0);
      const total = rp.rows.find((x) => x.tipo === "total")!;
      preparo = {
        amostras: total.amostras,
        mediaS: media(Number(total.soma), total.amostras),
        porProduto: rp.rows.filter((x) => x.tipo === "produto").map(grupo).sort(ordem).slice(0, PRODUTOS_NO_PREPARO),
        porEstacao: rp.rows.filter((x) => x.tipo === "estacao").map(grupo).sort(ordem),
        porTurno: rp.rows.filter((x) => x.tipo === "turno").map(grupo).sort(ordem),
      };
    }

    return {
      filtro,
      vista,
      de: i.diaDe,
      ate: i.diaAte,
      anteriorDe: i.antDiaDe,
      anteriorAte: i.antDiaAte,
      comparacao: comparacaoDo(filtro, i),
      agora: agora.toISOString(),
      fuso: i.fuso,
      hoje,
      cozinha,
      entregas,
      preparo,
    };
  });
}

/** Quantos produtos o tempo de preparo mostra (os com mais medidas). */
const PRODUTOS_NO_PREPARO = 20;

/** A lista de rodadas, entregas ou preparos que forma um número de Tempos, no mesmo instante e filtro do painel. */
async function listaDosTempos(
  db: Banco,
  quem: Quem,
  vista: VistaDosPaineis,
  filtro: FiltroDosPaineis,
  d: { alvo: AlvoDaOrigem; situacao?: SituacaoDoPrazo; produtoId?: number; estacaoId?: number; turnoId?: number },
  limites: { de: Date; ate: Date; instante: Date; fuso: string },
  base: Omit<ListaDeOrigem, "titulo" | "ateAs" | "soma" | "paginas" | "linhas">,
): Promise<ListaDeOrigem> {
  const de = sql`${limites.de}::timestamptz`;
  const ate = sql`${limites.ate}::timestamptz`;
  const instante = sql`${limites.instante}::timestamptz`;
  const fx = filtroDosTempos(filtro, vista);
  const pular = (base.pagina - 1) * LINHAS_DA_ORIGEM_POR_PAGINA;
  const ateAs = (await sql<{ h: string }>`SELECT to_char(${ate} AT TIME ZONE ${limites.fuso}, 'HH24:MI') AS h`.execute(db)).rows[0]!.h;
  const comum = { ...base, ateAs: ateAs === "00:00" ? null : ateAs };
  const situacao = d.situacao ?? "todas";
  const NOME_DA_SITUACAO: Record<SituacaoDoPrazo, string> = { todas: "", no_prazo: ": no prazo", atrasadas: ": atrasadas", pendentes: ": ainda na produção" };

  if (d.alvo === "rodadas") {
    const r = sql`SELECT r.* FROM (${rodadasComPrometido(quem.unidadeId, de, ate, instante, fx)}) r WHERE ${situacaoDaRodada(situacao)}`;
    const s = (await sql<{ n: number; atraso: string; atrasadas: number }>`
      SELECT count(*)::int AS n, coalesce(sum(r.atraso_s) FILTER (WHERE r.faltam = 0 AND r.pronta_em > r.previsto_para), 0)::text AS atraso,
        count(*) FILTER (WHERE r.faltam = 0 AND r.pronta_em > r.previsto_para)::int AS atrasadas FROM (${r}) r`.execute(db)).rows[0]!;
    const linhas = await sql<{ pedido_id: number; origem: CanalDoRelatorio; enviada_em: Date; previsto_para: Date; pronta_em: Date | null; faltam: number; atraso_s: number | null }>`
      SELECT r.pedido_id, r.origem, r.enviada_em, r.previsto_para, r.pronta_em, r.faltam, r.atraso_s FROM (${r}) r ORDER BY r.enviada_em, r.rodada_id
      LIMIT ${LINHAS_DA_ORIGEM_POR_PAGINA} OFFSET ${pular}`.execute(db);
    return {
      ...comum,
      titulo: `Rodadas da cozinha${NOME_DA_SITUACAO[situacao]}`,
      soma: { centavos: null, pedidos: null, quantidade: null, eventos: s.n, segundos: Number(s.atraso), atrasadas: s.atrasadas },
      paginas: Math.max(1, Math.ceil(s.n / LINHAS_DA_ORIGEM_POR_PAGINA)),
      linhas: linhas.rows.map((x) => ({
        tipo: "rodada" as const,
        pedidoId: x.pedido_id,
        canal: x.origem,
        nomeDoCanal: NOME_DO_CANAL_DOS_PAINEIS[x.origem] ?? x.origem,
        enviadaEm: x.enviada_em.toISOString(),
        prometidoPara: x.previsto_para.toISOString(),
        prontaEm: x.faltam === 0 && x.pronta_em ? x.pronta_em.toISOString() : null,
        atrasoS: x.faltam === 0 && x.pronta_em ? x.atraso_s : null,
      })),
    };
  }

  if (d.alvo === "entregas") {
    if (vista.soSalao || (filtro.canal && filtro.canal !== "delivery")) throw new ErroDeRegra("dados_invalidos", "A entrega é do delivery.");
    const r = sql`SELECT r.* FROM (${entregasComPrometido(quem.unidadeId, de, ate, instante, fx)}) r WHERE ${situacaoDaEntrega(situacao)}`;
    const s = (await sql<{ n: number; atraso: string; atrasadas: number }>`
      SELECT count(*)::int AS n, coalesce(sum(r.atraso_s) FILTER (WHERE r.entregue_em > r.prometido), 0)::text AS atraso,
        count(*) FILTER (WHERE r.entregue_em > r.prometido)::int AS atrasadas FROM (${r}) r`.execute(db)).rows[0]!;
    const linhas = await sql<{ pedido_id: number; prometido: Date; pronto_em: Date | null; saiu_em: Date | null; entregue_em: Date; atraso_s: number; cozinha_s: number; rua_s: number }>`
      SELECT r.pedido_id, r.prometido, r.pronto_em, r.saiu_em, r.entregue_em, r.atraso_s, r.cozinha_s, r.rua_s FROM (${r}) r ORDER BY r.entregue_em, r.pedido_id
      LIMIT ${LINHAS_DA_ORIGEM_POR_PAGINA} OFFSET ${pular}`.execute(db);
    return {
      ...comum,
      titulo: `Entregas${NOME_DA_SITUACAO[situacao]}`,
      soma: { centavos: null, pedidos: null, quantidade: null, eventos: s.n, segundos: Number(s.atraso), atrasadas: s.atrasadas },
      paginas: Math.max(1, Math.ceil(s.n / LINHAS_DA_ORIGEM_POR_PAGINA)),
      linhas: linhas.rows.map((x) => ({
        tipo: "entrega" as const,
        pedidoId: x.pedido_id,
        prometidoPara: x.prometido.toISOString(),
        prontoEm: x.pronto_em?.toISOString() ?? null,
        saiuEm: x.saiu_em?.toISOString() ?? null,
        entregueEm: x.entregue_em.toISOString(),
        atrasoS: x.atraso_s,
        cozinhaS: x.cozinha_s,
        ruaS: x.rua_s,
      })),
    };
  }

  const recorte = sql`${d.produtoId ? sql`m.produto_id = ${d.produtoId}` : sql`true`} AND ${d.estacaoId ? sql`m.estacao_id = ${d.estacaoId}` : sql`true`}
    AND ${d.turnoId ? sql`m.turno_id = ${d.turnoId}` : sql`true`}`;
  // Uma consulta só (a medida é cara: lida uma vez, materializada, para a soma e para a página; desempenho, 0081 seção 6).
  const r = await sql<{ n: number; soma: string; pedido_id: number | null; produto: string | null; estacao: string | null; inicio_em: Date | null; pronto_em: Date | null; s: number | null }>`
    WITH m AS MATERIALIZED (SELECT m.* FROM (${preparosMedidos(quem.unidadeId, de, ate, instante, fx)}) m WHERE ${recorte}),
      t AS (SELECT count(*)::int AS n, coalesce(sum(m.s), 0)::text AS soma FROM m)
    SELECT t.n, t.soma, l.* FROM t LEFT JOIN LATERAL (
      SELECT m.pedido_id, pr.nome AS produto, es.nome AS estacao, m.inicio_em, m.pronto_em, m.s
      FROM m JOIN produto pr ON pr.id = m.produto_id JOIN estacao es ON es.id = m.estacao_id
      ORDER BY m.pronto_em, m.ticket_item_id LIMIT ${LINHAS_DA_ORIGEM_POR_PAGINA} OFFSET ${pular}
    ) l ON true`.execute(db);
  const s = r.rows[0]!;
  const linhas = { rows: r.rows.filter((x): x is typeof x & { pedido_id: number; produto: string; estacao: string; inicio_em: Date; pronto_em: Date; s: number } => x.pedido_id !== null) };
  const nomes = [
    d.produtoId ? (await nomesDosProdutos(db, [d.produtoId])).get(d.produtoId)?.nome : null,
    d.estacaoId ? (await sql<{ nome: string }>`SELECT nome FROM estacao WHERE id = ${d.estacaoId} AND unidade_id = ${quem.unidadeId}`.execute(db)).rows[0]?.nome : null,
    d.turnoId ? (await sql<{ nome: string }>`SELECT nome FROM turno WHERE id = ${d.turnoId} AND unidade_id = ${quem.unidadeId}`.execute(db)).rows[0]?.nome : null,
  ].filter(Boolean);
  return {
    ...comum,
    titulo: ["Tempo de preparo", ...nomes].join(": "),
    soma: { centavos: null, pedidos: null, quantidade: null, eventos: s.n, segundos: Number(s.soma) },
    paginas: Math.max(1, Math.ceil(s.n / LINHAS_DA_ORIGEM_POR_PAGINA)),
    linhas: linhas.rows.map((x) => ({ tipo: "preparo" as const, pedidoId: x.pedido_id, produto: x.produto, estacao: x.estacao, inicioEm: x.inicio_em.toISOString(), prontoEm: x.pronto_em.toISOString(), segundos: x.s })),
  };
}

// ---------------------------------------------------------------- Venda perdida (PR 4 da E33)
// Quanto tempo cada produto ficou sem venda (os períodos que a ronda do worker grava, migração 0204) e a estimativa do que
// se deixou de vender (H4): a média do que o produto vendeu nas 4 semanas anteriores, no mesmo dia da semana e na mesma hora,
// vezes o tempo sem venda, pelo preço de hoje do cardápio no canal. Sempre com a palavra "estimativa" e a conta à mostra.
// Produto cadastrado há menos de 4 semanas fica "sem base" (fora da estimativa). Só período e canal; sem pedido nem pessoa.

/** O canal do filtro no "sem venda" (o delivery é o delivery; mesa, balcão, retirada e totem são a loja) e nas vendas da base. */
function filtroDoSemVenda(f: FiltroDosPaineis, vista: VistaDosPaineis): { periodo: TrechoSql; venda: TrechoSql } {
  const canal = f.canal ? (f.canal === "delivery" ? "delivery" : "loja") : vista.soSalao ? "loja" : null;
  return { periodo: canal ? sql`s.canal = ${canal}` : sql`true`, venda: f.canal ? sql`x.origem = ${f.canal}` : sql`true` };
}

/**
 * Os períodos sem venda dentro de [de, ate), cortados no período e no instante (o que ainda está aberto vai até o instante),
 * com a estimativa de cada um. A estimativa é arredondada por período (décimos de unidade e centavos): o painel e a lista
 * somam os mesmos números. Sem o dinheiro, o R$ nem é calculado.
 */
function periodosSemVenda(unidadeId: number, de: TrechoSql, ate: TrechoSql, instante: TrechoSql, fuso: string, fx: { periodo: TrechoSql; venda: TrechoSql }, dinheiro: boolean) {
  return sql`
    SELECT q.id, q.produto_id, q.canal, q.motivo, q.ini, q.fim, q.aberto, q.segundos, q.sem_base,
      CASE WHEN q.sem_base THEN NULL ELSE round(e.unidades * 10)::int END AS decimos,
      CASE WHEN q.sem_base OR NOT ${dinheiro} THEN NULL ELSE round(e.unidades * q.preco)::bigint END AS centavos
    FROM (
      SELECT s.id, s.produto_id, s.canal, s.motivo, g.ini, g.fim, f.em IS NULL AND NOT g.parado AS aberto,
        floor(extract(epoch FROM g.fim - g.ini))::int AS segundos,
        pr.criado_em > g.ini - make_interval(days => ${7 * SEMANAS_DA_ESTIMATIVA}) AS sem_base,
        CASE WHEN s.canal = 'delivery' THEN coalesce(pr.preco_delivery_centavos, pr.preco_centavos) ELSE pr.preco_centavos END AS preco
      FROM produto_sem_venda s
      JOIN produto pr ON pr.id = s.produto_id
      LEFT JOIN produto_sem_venda_fim f ON f.sem_venda_id = s.id AND f.em <= ${instante}
      -- O aberto vai até o instante, salvo com o worker parado (B2 da revisão do PR 749; H26): se a última ronda até o
      -- instante tem mais de 15 minutos, ele termina nela, como a ronda seguinte vai gravar ("sem_ronda").
      CROSS JOIN LATERAL (
        SELECT greatest(s.inicio, ${de}) AS ini,
          least(coalesce(f.em, CASE WHEN u.em < ${instante} - make_interval(mins => ${MINUTOS_SEM_RONDA}) THEN u.em ELSE ${instante} END), ${ate}, ${instante}) AS fim,
          f.em IS NULL AND u.em < ${instante} - make_interval(mins => ${MINUTOS_SEM_RONDA}) AS parado
        FROM (SELECT max(r.em) AS em FROM produto_sem_venda_ronda r WHERE r.unidade_id = s.unidade_id AND r.em <= ${instante}) u
      ) g
      WHERE s.unidade_id = ${unidadeId} AND s.inicio < ${ate} AND s.inicio <= ${instante} AND g.fim > g.ini AND ${fx.periodo}
    ) q
    CROSS JOIN LATERAL (
      -- Hora a hora do período (no fuso da loja): a média das vendas das 4 semanas antes, naquela hora, vezes a parte da hora
      -- que ficou sem venda.
      SELECT coalesce(sum(t.taxa * extract(epoch FROM least(q.fim, h.b) - greatest(q.ini, h.a)) / 3600), 0) AS unidades
      FROM generate_series(date_trunc('hour', q.ini AT TIME ZONE ${fuso}), q.fim AT TIME ZONE ${fuso}, interval '1 hour') AS hl(h)
      CROSS JOIN LATERAL (SELECT hl.h AT TIME ZONE ${fuso} AS a, (hl.h + interval '1 hour') AT TIME ZONE ${fuso} AS b) h
      CROSS JOIN LATERAL (
        SELECT coalesce(sum(x.quantidade), 0)::numeric / ${SEMANAS_DA_ESTIMATIVA} AS taxa
        FROM generate_series(1, ${SEMANAS_DA_ESTIMATIVA}) AS sem(n)
        CROSS JOIN LATERAL (${itensVendidos(
          unidadeId,
          sql`(hl.h - make_interval(days => 7 * sem.n)) AT TIME ZONE ${fuso}`,
          sql`(hl.h - make_interval(days => 7 * sem.n) + interval '1 hour') AT TIME ZONE ${fuso}`,
          { cancelamentosAte: instante },
        )}) x
        WHERE x.produto_id = q.produto_id AND x.canal = q.canal AND ${fx.venda}
      ) t
      WHERE NOT q.sem_base AND least(q.fim, h.b) > greatest(q.ini, h.a)
    ) e`;
}

/**
 * O tempo sem venda por produto, juntando os canais (B1 da revisão do PR 749; decisão do coordenador): os períodos do mesmo
 * produto que se sobrepõem (ou se encostam) entre a loja e o delivery viram um só ("ilha"), com a união dos horários. A
 * estimativa da ilha é a soma das estimativas dos períodos dela (as vendas de cada canal são diferentes). Cada período é
 * comparado com o fim mais tarde de TODOS os anteriores (não só o do anterior), para o encaixado não abrir outra ilha. Sem o
 * filtro de canal cada ilha pode juntar os dois canais; com ele, cada ilha junta os períodos encostados daquele canal (na troca
 * de motivo, de esgotado para "acabou", os dois períodos se encostam e viram uma linha só).
 */
function ilhasSemVenda(...a: Parameters<typeof periodosSemVenda>) {
  return sql`
    SELECT j.produto_id, min(j.ini) AS ini, max(j.fim) AS fim, bool_or(j.aberto) AS aberto,
      floor(extract(epoch FROM max(j.fim) - min(j.ini)))::int AS segundos, bool_and(j.sem_base) AS sem_base,
      array_agg(DISTINCT j.canal ORDER BY j.canal DESC) AS canais, array_agg(DISTINCT j.motivo ORDER BY j.motivo DESC) AS motivos,
      sum(j.decimos)::int AS decimos, sum(j.centavos)::bigint AS centavos, min(j.id) AS id
    FROM (
      SELECT k.*, sum(k.comeca) OVER (PARTITION BY k.produto_id ORDER BY k.ini, k.fim, k.id) AS ilha
      FROM (
        SELECT q.*, CASE WHEN max(q.fim) OVER (PARTITION BY q.produto_id ORDER BY q.ini, q.fim, q.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) >= q.ini THEN 0 ELSE 1 END AS comeca
        FROM (${periodosSemVenda(...a)}) q
      ) k
    ) j
    GROUP BY j.produto_id, j.ilha`;
}

export async function paineisDeVendaPerdida(db: Banco, ator: Ator | null, dados: unknown = {}, opcoes: { agora?: Date; tempoMaximoMs?: number } = {}): Promise<PaineisDeVendaPerdida> {
  const quem0 = await exigir(db, ator, ACAO_DOS_PAINEIS, { tipo: "paineis" });
  const d = lerDados(esquemaDosTempos, dados);
  const { quem, vista } = await conferirFiltro(db, quem0, d);
  const filtro = filtroDe(d);
  return soLeitura(db, opcoes.tempoMaximoMs, async (trx) => {
    const { i, hoje, agora } = await intervalos(trx, quem.unidadeId, filtro, await relogio(trx, opcoes.agora));
    const instante = sql`${agora}::timestamptz`;
    const fx = filtroDoSemVenda(filtro, vista);
    const de = sql`${i.de}::timestamptz`;
    const ate = sql`${i.ate}::timestamptz`;
    type Total = { serie: SerieDaOrigem; vezes: number; produtos: number; segundos: string; decimos: string; centavos: string; sem_base: number };
    const totais = await sql<Total>`
      SELECT 'atual' AS serie, count(*)::int AS vezes, count(DISTINCT q.produto_id)::int AS produtos, coalesce(sum(q.segundos), 0)::text AS segundos,
        coalesce(sum(q.decimos), 0)::text AS decimos, coalesce(sum(q.centavos), 0)::text AS centavos, count(*) FILTER (WHERE q.sem_base)::int AS sem_base
      FROM (${ilhasSemVenda(quem.unidadeId, de, ate, instante, i.fuso, fx, vista.dinheiro)}) q
      UNION ALL
      SELECT 'anterior', count(*)::int, count(DISTINCT q.produto_id)::int, coalesce(sum(q.segundos), 0)::text, coalesce(sum(q.decimos), 0)::text,
        coalesce(sum(q.centavos), 0)::text, count(*) FILTER (WHERE q.sem_base)::int
      FROM (${ilhasSemVenda(quem.unidadeId, sql`${i.antDe}::timestamptz`, sql`${i.antAte}::timestamptz`, instante, i.fuso, fx, vista.dinheiro)}) q`.execute(trx);
    const a = totais.rows.find((x) => x.serie === "atual")!;
    const b = totais.rows.find((x) => x.serie === "anterior")!;
    const par = (k: "segundos" | "decimos" | "centavos") => ({ atual: Number(a[k]), anterior: Number(b[k]) });

    const grupos = await sql<{ tipo: "produto" | "dia"; chave: string; nome: string | null; vezes: number; produtos: number; segundos: string; decimos: string; centavos: string; sem_base: number }>`
      WITH q AS MATERIALIZED (${ilhasSemVenda(quem.unidadeId, de, ate, instante, i.fuso, fx, vista.dinheiro)})
      SELECT 'produto' AS tipo, q.produto_id::text AS chave, pr.nome, count(*)::int AS vezes, 1 AS produtos, sum(q.segundos)::text AS segundos,
        coalesce(sum(q.decimos), 0)::text AS decimos, coalesce(sum(q.centavos), 0)::text AS centavos, count(*) FILTER (WHERE q.sem_base)::int AS sem_base
      FROM q JOIN produto pr ON pr.id = q.produto_id GROUP BY q.produto_id, pr.nome
      UNION ALL
      SELECT 'dia', to_char(q.ini AT TIME ZONE ${i.fuso}, 'YYYY-MM-DD'), NULL, count(*)::int, count(DISTINCT q.produto_id)::int, sum(q.segundos)::text, '0', '0', 0
      FROM q GROUP BY 2`.execute(trx);
    const porProduto: ProdutoSemVenda[] = grupos.rows
      .filter((x) => x.tipo === "produto")
      .map((x) => ({
        produtoId: Number(x.chave),
        nome: x.nome ?? "",
        segundos: Number(x.segundos),
        vezes: x.vezes,
        semBase: x.sem_base,
        decimos: vista.pedidos ? Number(x.decimos) : null,
        centavos: vista.dinheiro ? Number(x.centavos) : null,
      }))
      .sort((p, q) => q.segundos - p.segundos || p.nome.localeCompare(q.nome, "pt-BR") || p.produtoId - q.produtoId)
      .slice(0, PRODUTOS_NA_VENDA_PERDIDA);
    const porDia: DiaSemVenda[] = grupos.rows
      .filter((x) => x.tipo === "dia")
      .map((x) => ({ dia: x.chave, produtos: x.produtos, vezes: x.vezes, segundos: Number(x.segundos) }))
      .sort((p, q) => p.dia.localeCompare(q.dia));

    return {
      filtro,
      vista,
      de: i.diaDe,
      ate: i.diaAte,
      anteriorDe: i.antDiaDe,
      anteriorAte: i.antDiaAte,
      comparacao: comparacaoDo(filtro, i),
      agora: agora.toISOString(),
      fuso: i.fuso,
      hoje,
      segundos: par("segundos"),
      vezes: { atual: a.vezes, anterior: b.vezes },
      produtos: { atual: a.produtos, anterior: b.produtos },
      decimos: vista.pedidos ? par("decimos") : null,
      centavos: vista.dinheiro ? par("centavos") : null,
      semBase: a.sem_base,
      porProduto,
      porDia,
    };
  });
}

/** Quantos produtos a venda perdida mostra (os que ficaram mais tempo sem venda). */
const PRODUTOS_NA_VENDA_PERDIDA = 20;

/** A lista dos períodos sem venda que forma um número da venda perdida, no mesmo instante e filtro do painel. */
async function listaDaVendaPerdida(
  db: Banco,
  quem: Quem,
  vista: VistaDosPaineis,
  filtro: FiltroDosPaineis,
  d: { produtoId?: number; dia?: string },
  limites: { de: Date; ate: Date; instante: Date; fuso: string },
  base: Omit<ListaDeOrigem, "titulo" | "ateAs" | "soma" | "paginas" | "linhas">,
): Promise<ListaDeOrigem> {
  const fx = filtroDoSemVenda(filtro, vista);
  const pular = (base.pagina - 1) * LINHAS_DA_ORIGEM_POR_PAGINA;
  const ateAs = (await sql<{ h: string }>`SELECT to_char(${limites.ate}::timestamptz AT TIME ZONE ${limites.fuso}, 'HH24:MI') AS h`.execute(db)).rows[0]!.h;
  const recorte = sql`${d.produtoId ? sql`q.produto_id = ${d.produtoId}` : sql`true`} AND ${d.dia ? sql`to_char(q.ini AT TIME ZONE ${limites.fuso}, 'YYYY-MM-DD') = ${d.dia}` : sql`true`}`;
  const r = await sql<{
    n: number;
    segundos: string;
    decimos: string;
    centavos: string;
    id: string | null;
    produto_id: number | null;
    produto: string | null;
    canais: ("loja" | "delivery")[] | null;
    motivos: ("esgotado" | "acabou")[] | null;
    sem_base: boolean | null;
    ini: Date | null;
    fim: Date | null;
    aberto: boolean | null;
    s: number | null;
    l_decimos: number | null;
    l_centavos: string | null;
  }>`
    WITH q AS MATERIALIZED (
      SELECT q.* FROM (${ilhasSemVenda(quem.unidadeId, sql`${limites.de}::timestamptz`, sql`${limites.ate}::timestamptz`, sql`${limites.instante}::timestamptz`, limites.fuso, fx, vista.dinheiro)}) q
      WHERE ${recorte}),
      t AS (SELECT count(*)::int AS n, coalesce(sum(q.segundos), 0)::text AS segundos, coalesce(sum(q.decimos), 0)::text AS decimos, coalesce(sum(q.centavos), 0)::text AS centavos FROM q)
    SELECT t.*, l.* FROM t LEFT JOIN LATERAL (
      SELECT q.id::text, q.produto_id, pr.nome AS produto, q.canais, q.motivos, q.sem_base, q.ini, q.fim, q.aberto, q.segundos AS s, q.decimos AS l_decimos, q.centavos::text AS l_centavos
      FROM q JOIN produto pr ON pr.id = q.produto_id
      ORDER BY q.ini, q.id LIMIT ${LINHAS_DA_ORIGEM_POR_PAGINA} OFFSET ${pular}
    ) l ON true`.execute(db);
  const s = r.rows[0]!;
  const nome = d.produtoId ? (await nomesDosProdutos(db, [d.produtoId])).get(d.produtoId)?.nome : null;
  return {
    ...base,
    ateAs: ateAs === "00:00" ? null : ateAs,
    titulo: ["Venda perdida", nome, d.dia ? diaLongo(d.dia) : null].filter(Boolean).join(": "),
    soma: { centavos: vista.dinheiro ? Number(s.centavos) : null, pedidos: null, quantidade: null, eventos: s.n, segundos: Number(s.segundos), decimos: vista.pedidos ? Number(s.decimos) : null },
    paginas: Math.max(1, Math.ceil(s.n / LINHAS_DA_ORIGEM_POR_PAGINA)),
    linhas: r.rows
      .filter((x) => x.id !== null)
      .map((x) => ({
        tipo: "sem_venda" as const,
        produtoId: x.produto_id!,
        produto: x.produto!,
        canais: x.canais!,
        nomeDoCanal: x.canais!.map((c) => NOME_DO_CANAL_DO_SEM_VENDA[c]).join(" e "),
        motivo: x.motivos!.map((m) => NOME_DO_MOTIVO_DO_SEM_VENDA[m]).join(" e "),
        semBase: x.sem_base === true,
        inicio: x.ini!.toISOString(),
        fim: x.aberto ? null : x.fim!.toISOString(),
        segundos: x.s!,
        decimos: vista.pedidos && x.sem_base !== true ? (x.l_decimos ?? 0) : null,
        centavos: vista.dinheiro && x.sem_base !== true && x.l_centavos !== null ? Number(x.l_centavos) : null,
      })),
  };
}

// ---------------------------------------------------------------- Estoque (PR 6 da E33)
// Giro e dias de estoque por item e área (H7 do plano) e a sobra de produção x produzido dos preparos (D6). Leitura do estoque
// como ele é: os movimentos (`estoque_movimento`, `estoque_movimento_linha`) e o saldo de agora (`estoque_saldo`). Tudo no
// instante do painel: o movimento e o desfazer depois dele não contam. Cada um vê as áreas do estoque que cuida (ou todas,
// com `custos.ver_estoque`); o R$ da sobra só com `custos.ver` e todas as áreas, como o relatório de perdas.

const esquemaDoEstoque = z
  .strictObject(
    { periodo: camposDoFiltro.periodo, de: camposDoFiltro.de, ate: camposDoFiltro.ate, area: z.enum(AREAS_ESTOQUE, { error: "Área de estoque inválida." }).optional() },
    { error: "Filtro inválido." },
  )
  .superRefine(conferirPeriodo);

/** As áreas do estoque que o cargo vê nos Painéis: as que cuida, ou todas com `custos.ver_estoque` (decisão 0064). */
const areasDoEstoqueNoPainel = (quem: Ator): AreaEstoque[] => (pode(quem.cargoAtivo, "custos.ver_estoque") ? [...AREAS_ESTOQUE] : areasDoAtor(quem));

/** A área pedida tem de ser uma das do cargo (a recusa vai para a auditoria). */
async function areasPedidas(db: Banco, quem: Ator, area: AreaEstoque | undefined): Promise<AreaEstoque[]> {
  const areas = areasDoEstoqueNoPainel(quem);
  if (area && !areas.includes(area)) await exigir(db, quem, acaoDaArea(area), { tipo: "estoque", id: area });
  return area ? [area] : areas;
}

/**
 * O que cada movimento fez em cada item e área (a soma das linhas), no período e até o instante, sem os desfeitos até ele. A
 * passagem automática do guardado para o em uso (no consumo) se anula na soma: conta só o que saiu da área.
 */
function liquidosDoEstoque(de: TrechoSql, ate: TrechoSql, instante: TrechoSql, areas: AreaEstoque[]) {
  return sql`
    SELECT m.id AS movimento_id, m.tipo, m.motivo, m.criado_em, l.item_id, l.area, sum(l.quantidade) AS net
    FROM estoque_movimento m JOIN estoque_movimento_linha l ON l.movimento_id = m.id
    WHERE m.criado_em >= ${de} AND m.criado_em < ${ate} AND m.criado_em <= ${instante} AND l.area = ANY(${areas}::text[])
      AND m.tipo IN ('consumo', 'devolucao', 'producao', 'perda')
      AND NOT EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = m.id AND x.criado_em <= ${instante})
    GROUP BY m.id, m.tipo, m.motivo, m.criado_em, l.item_id, l.area`;
}
/** O consumo de uma linha de `liquidosDoEstoque` (v): a venda e o uso interno, menos a devolução, mais o que a produção gastou. */
const CONSUMO_DO_LIQUIDO = sql`CASE WHEN v.tipo IN ('consumo', 'devolucao') THEN -v.net WHEN v.tipo = 'producao' AND v.net < 0 THEN -v.net ELSE 0 END`;
const Q4 = (x: TrechoSql) => sql`round((${x}) * 10000)::bigint`;

/** Quantos dias de consumo a conta dos dias de estoque usa, qualquer que seja o filtro (L2 da revisão do PR 761; a reposição). */
const DIAS_DO_CONSUMO_DOS_DIAS = DIAS_DA_SUGESTAO;

/**
 * Os itens com consumo no período, por área: o consumo, o estoque médio (a média do saldo no fim de cada dia do período, até
 * o instante, com tudo: em uso, guardado, bloqueado e vencido), o giro (consumo ÷ médio), o livre no instante (em uso e
 * guardado, sem bloqueado e sem vencido, como a reposição) e os dias de estoque (o livre ÷ o consumo por dia dos últimos 28
 * dias, como a reposição; B2 e L2 da revisão do PR 761). `cego`: quem não tem `estoque.desfazer`; com contagem aberta do item
 * na área, não vê o médio, o giro, o livre nem os dias (contagem cega; B1). `comAgora`: só o período atual tem o livre e os
 * dias (o anterior não tem "agora"; L3).
 */
function giroDoEstoque(de: TrechoSql, ate: TrechoSql, instante: TrechoSql, areas: AreaEstoque[], fuso: string, o: { cego: boolean; comAgora: boolean }) {
  const fim = sql`least(${ate}, ${instante})`;
  const dia = sql`(${instante} AT TIME ZONE ${fuso})::date`;
  const inicio28 = sql`((${dia} - ${DIAS_DO_CONSUMO_DOS_DIAS - 1}::int)::timestamp AT TIME ZONE ${fuso})`;
  return sql`
    WITH c AS (
      SELECT v.item_id, v.area, sum(${CONSUMO_DO_LIQUIDO}) AS consumo FROM (${liquidosDoEstoque(de, ate, instante, areas)}) v
      GROUP BY v.item_id, v.area HAVING sum(${CONSUMO_DO_LIQUIDO}) > 0
    ), c28 AS (
      -- O consumo dos últimos 28 dias e o primeiro dia com consumo dentro deles (L2 da 2ª revisão do PR 761).
      SELECT v.item_id, v.area, sum(${CONSUMO_DO_LIQUIDO}) AS consumo,
        min((v.criado_em AT TIME ZONE ${fuso})::date) FILTER (WHERE ${CONSUMO_DO_LIQUIDO} > 0) AS primeiro
      FROM (${liquidosDoEstoque(inicio28, sql`${instante} + interval '1 microsecond'`, instante, areas)}) v
      JOIN c ON c.item_id = v.item_id AND c.area = v.area GROUP BY v.item_id, v.area
    ), agora AS (
      -- O que está na loja (em uso e guardado, com o bloqueado e o vencido); o "a receber" ainda não chegou.
      SELECT s.item_id, s.area, sum(s.quantidade) AS q,
        coalesce(sum(s.quantidade) FILTER (WHERE NOT s.bloqueado AND coalesce(lo.validade >= ${dia}, true)), 0) AS livre
      FROM estoque_saldo s JOIN estoque_lote lo ON lo.id = s.lote_id JOIN c ON c.item_id = s.item_id AND c.area = s.area
      WHERE s.local IN ('em_uso', 'guardado') GROUP BY s.item_id, s.area
    ), linhas AS (
      -- Tudo o que mexeu no saldo destes itens depois do começo do período (para voltar o saldo de agora a cada dia).
      SELECT l.item_id, l.area, m.criado_em, l.quantidade, NOT l.bloqueado AND coalesce(lo.validade >= ${dia}, true) AS livre
      FROM estoque_movimento m JOIN estoque_movimento_linha l ON l.movimento_id = m.id JOIN estoque_lote lo ON lo.id = l.lote_id
      JOIN c ON c.item_id = l.item_id AND c.area = l.area WHERE m.criado_em >= ${de} AND l.local IN ('em_uso', 'guardado')
    ), pontas AS (
      SELECT c.item_id, c.area, c.consumo, coalesce(c28.consumo, 0) AS consumo28,
        -- Os dias de movimento (L2 da 2ª revisão do PR 761): desde o primeiro consumo do item, até no máximo 28. Com consumo
        -- antes da janela, são 28; a loja recém-aberta divide pelos dias que já teve.
        -- Pela linha da área (o consumo de outra área não conta) e sem o desfeito até o instante (L1 da revisão do PR 766).
        CASE WHEN EXISTS (
            SELECT 1 FROM estoque_movimento_item mi JOIN estoque_movimento m ON m.id = mi.movimento_id
            WHERE mi.item_id = c.item_id AND m.tipo IN ('consumo', 'producao') AND m.criado_em < ${inicio28}
              AND NOT EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = m.id AND x.criado_em <= ${instante})
              AND (SELECT sum(l.quantidade) FROM estoque_movimento_linha l WHERE l.movimento_id = m.id AND l.item_id = c.item_id AND l.area = c.area) < 0)
          THEN ${DIAS_DO_CONSUMO_DOS_DIAS}
          ELSE least(${DIAS_DO_CONSUMO_DOS_DIAS}, greatest(1, ${dia} - coalesce(c28.primeiro, ${dia}) + 1)) END AS dias_de_movimento,
        coalesce(a.livre, 0) - coalesce((SELECT sum(x.quantidade) FROM linhas x WHERE x.item_id = c.item_id AND x.area = c.area AND x.criado_em > ${instante} AND x.livre), 0) AS livre,
        coalesce(a.q, 0) - coalesce((SELECT sum(x.quantidade) FROM linhas x WHERE x.item_id = c.item_id AND x.area = c.area AND x.criado_em > ${fim}), 0) AS no_fim,
        ${o.cego} AND EXISTS (
          SELECT 1 FROM estoque_contagem ct JOIN estoque_contagem_item ci ON ci.contagem_id = ct.id
          WHERE ci.item_id = c.item_id AND ct.area = c.area AND NOT EXISTS (SELECT 1 FROM estoque_contagem_fim fim WHERE fim.contagem_id = ct.id)) AS em_contagem
      FROM c LEFT JOIN agora a ON a.item_id = c.item_id AND a.area = c.area LEFT JOIN c28 ON c28.item_id = c.item_id AND c28.area = c.area
    ), dias AS (
      SELECT g::date AS dia FROM generate_series((${de} AT TIME ZONE ${fuso})::date, ((${fim} - interval '1 microsecond') AT TIME ZONE ${fuso})::date, interval '1 day') g
    ), por_dia AS (
      SELECT x.item_id, x.area, (x.criado_em AT TIME ZONE ${fuso})::date AS dia, sum(x.quantidade) AS q FROM linhas x WHERE x.criado_em <= ${fim} GROUP BY 1, 2, 3
    ), saldos AS (
      -- O saldo no fim de cada dia: o do fim do período menos o que entrou (e mais o que saiu) nos dias depois dele.
      SELECT p.item_id, p.area, d.dia,
        p.no_fim - coalesce(sum(coalesce(pd.q, 0)) OVER (PARTITION BY p.item_id, p.area ORDER BY d.dia DESC ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS saldo
      FROM pontas p CROSS JOIN dias d LEFT JOIN por_dia pd ON pd.item_id = p.item_id AND pd.area = p.area AND pd.dia = d.dia
    ), medio AS (SELECT s.item_id, s.area, avg(s.saldo) AS medio FROM saldos s GROUP BY s.item_id, s.area)
    SELECT p.item_id, p.area, coalesce(i.nome, f.nome) AS nome, coalesce(i.unidade_base, f.unidade_rendimento) AS unidade, p.em_contagem,
      ${Q4(sql`p.consumo`)} AS consumo_q4,
      CASE WHEN NOT p.em_contagem THEN ${Q4(sql`greatest(md.medio, 0)`)} END AS medio_q4,
      CASE WHEN NOT p.em_contagem AND ${o.comAgora} THEN ${Q4(sql`greatest(p.livre, 0)`)} END AS hoje_q4,
      CASE WHEN NOT p.em_contagem AND md.medio > 0 THEN round(p.consumo / md.medio, 2) END AS giro,
      CASE WHEN NOT p.em_contagem AND ${o.comAgora} AND p.consumo28 > 0 THEN round(greatest(p.livre, 0) / (p.consumo28 / p.dias_de_movimento), 1) END AS dias,
      CASE WHEN ${o.comAgora} THEN p.dias_de_movimento END AS dias_de_movimento
    FROM pontas p JOIN medio md ON md.item_id = p.item_id AND md.area = p.area
    JOIN estoque_item e ON e.id = p.item_id LEFT JOIN ingrediente i ON i.id = e.ingrediente_id LEFT JOIN ficha f ON f.id = e.preparo_id`;
}

type LinhaDoGiro = {
  item_id: number;
  area: AreaEstoque;
  nome: string;
  unidade: string;
  em_contagem: boolean;
  consumo_q4: string;
  medio_q4: string | null;
  hoje_q4: string | null;
  giro: string | null;
  dias: string | null;
  dias_de_movimento: number | null;
};
const itemDoGiro = (x: LinhaDoGiro): ItemDoGiro => ({
  itemId: x.item_id,
  area: x.area,
  nomeDaArea: NOME_DA_AREA[x.area],
  nome: x.nome,
  unidade: x.unidade,
  emContagem: x.em_contagem,
  consumoQ4: Number(x.consumo_q4),
  medioQ4: x.medio_q4 === null ? null : Number(x.medio_q4),
  hojeQ4: x.hoje_q4 === null ? null : Number(x.hoje_q4),
  giro: x.giro === null ? null : Number(x.giro).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  dias: x.dias === null ? null : Number(x.dias).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
  diasDeMovimento: x.dias_de_movimento,
});
/** Os que acabam primeiro antes; depois o maior consumo; os em contagem (cega) no fim, sem influir na ordem. */
const ORDEM_DO_GIRO = sql`g.em_contagem, g.dias ASC NULLS LAST, g.consumo_q4 DESC, g.item_id, g.area`;
const ACABANDO = sql`NOT g.em_contagem AND g.dias <= ${DIAS_PARA_ACABAR}`;

/** A sobra de produção x produzido dos preparos da casa, por área (D6). */
function sobraDosPreparos(de: TrechoSql, ate: TrechoSql, instante: TrechoSql, areas: AreaEstoque[], comValor: boolean, cego: boolean) {
  return sql`
    SELECT v.item_id, v.area, f.nome, f.unidade_rendimento AS unidade,
      -- Contagem cega (L2 da revisão do PR 766): com contagem aberta do preparo na área, quem conta vê só "em contagem".
      ${cego} AND EXISTS (SELECT 1 FROM estoque_contagem ct JOIN estoque_contagem_item ci ON ci.contagem_id = ct.id
        WHERE ci.item_id = v.item_id AND ct.area = v.area AND NOT EXISTS (SELECT 1 FROM estoque_contagem_fim fim WHERE fim.contagem_id = ct.id)) AS em_contagem,
      ${Q4(sql`coalesce(sum(v.net) FILTER (WHERE v.tipo = 'producao' AND v.net > 0), 0)`)} AS produzido_q4,
      ${Q4(sql`coalesce(sum(-v.net) FILTER (WHERE v.tipo = 'perda' AND v.motivo = 'sobra_descartada'), 0)`)} AS sobra_q4,
      CASE WHEN ${comValor} THEN coalesce(sum(-mi.valor_centavos) FILTER (WHERE v.tipo = 'perda' AND v.motivo = 'sobra_descartada'), 0) END AS sobra_centavos
    FROM (${liquidosDoEstoque(de, ate, instante, areas)}) v
    JOIN estoque_item e ON e.id = v.item_id AND e.preparo_id IS NOT NULL JOIN ficha f ON f.id = e.preparo_id
    LEFT JOIN estoque_movimento_item mi ON mi.movimento_id = v.movimento_id AND mi.item_id = v.item_id
    GROUP BY v.item_id, v.area, f.nome, f.unidade_rendimento
    HAVING coalesce(sum(v.net) FILTER (WHERE v.tipo = 'producao' AND v.net > 0), 0) > 0
      OR coalesce(sum(-v.net) FILTER (WHERE v.tipo = 'perda' AND v.motivo = 'sobra_descartada'), 0) > 0`;
}
const porcentoDaSobra = (sobra: number, produzido: number) =>
  produzido > 0 ? (Math.round((sobra * 1000) / produzido) / 10).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : null;

export async function paineisDeEstoque(db: Banco, ator: Ator | null, dados: unknown = {}, opcoes: { agora?: Date; tempoMaximoMs?: number } = {}): Promise<PaineisDeEstoque> {
  const quem0 = await exigir(db, ator, ACAO_DOS_PAINEIS, { tipo: "paineis" });
  const d = lerDados(esquemaDoEstoque, dados);
  const { quem, vista } = await conferirFiltro(db, quem0, d);
  const areas = await areasPedidas(db, quem, d.area);
  const filtro = { ...filtroDe(d), ...(d.area ? { area: d.area } : {}) };
  const comValor = pode(quem.cargoAtivo, "custos.ver") && areasDoEstoqueNoPainel(quem).length === AREAS_ESTOQUE.length;
  const cego = !pode(quem.cargoAtivo, "estoque.desfazer");
  return soLeitura(db, opcoes.tempoMaximoMs, async (trx) => {
    const { i, hoje, agora } = await intervalos(trx, quem.unidadeId, filtro, await relogio(trx, opcoes.agora));
    const instante = sql`${agora}::timestamptz`;
    const de = sql`${i.de}::timestamptz`;
    const ate = sql`${i.ate}::timestamptz`;
    const base = { filtro, vista, de: i.diaDe, ate: i.diaAte, comparacao: comparacaoDo(filtro, i), agora: agora.toISOString(), fuso: i.fuso, hoje, areas, diasDoConsumo: DIAS_DO_CONSUMO_DOS_DIAS };
    if (areas.length === 0) return { ...base, itensComConsumo: 0, acabando: 0, giro: [], sobra: [], sobraCentavos: null };
    const g = await sql<LinhaDoGiro & { total: number; acabando: number }>`
      WITH g AS MATERIALIZED (${giroDoEstoque(de, ate, instante, areas, i.fuso, { cego, comAgora: true })})
      SELECT g.*, count(*) OVER ()::int AS total, (count(*) FILTER (WHERE ${ACABANDO}) OVER ())::int AS acabando FROM g ORDER BY ${ORDEM_DO_GIRO}`.execute(trx);
    const s = await sql<{ item_id: number; area: AreaEstoque; nome: string; unidade: string; em_contagem: boolean; produzido_q4: string; sobra_q4: string; sobra_centavos: string | null }>`
      SELECT s.* FROM (${sobraDosPreparos(de, ate, instante, areas, comValor, cego)}) s
      ORDER BY s.em_contagem, s.sobra_q4 DESC, s.produzido_q4 DESC, s.item_id, s.area`.execute(trx);
    const sobra: SobraDoPreparo[] = s.rows.map((x) => ({
      itemId: x.item_id,
      area: x.area,
      nomeDaArea: NOME_DA_AREA[x.area],
      nome: x.nome,
      unidade: x.unidade,
      emContagem: x.em_contagem,
      produzidoQ4: x.em_contagem ? null : Number(x.produzido_q4),
      sobraQ4: x.em_contagem ? null : Number(x.sobra_q4),
      porcento: x.em_contagem ? null : porcentoDaSobra(Number(x.sobra_q4), Number(x.produzido_q4)),
      sobraCentavos: comValor && !x.em_contagem ? Number(x.sobra_centavos ?? 0) : null,
    }));
    return {
      ...base,
      itensComConsumo: g.rows[0]?.total ?? 0,
      acabando: g.rows[0]?.acabando ?? 0,
      giro: g.rows.slice(0, ITENS_NO_GIRO).map(itemDoGiro),
      sobra,
      sobraCentavos: comValor ? sobra.reduce((t, x) => t + (x.sobraCentavos ?? 0), 0) : null,
    };
  });
}

/** Quantos itens o painel do giro mostra (os que acabam primeiro); a lista mostra todos. */
const ITENS_NO_GIRO = 30;
const NOME_DO_MOVIMENTO: Readonly<Record<string, string>> = { consumo: "Venda e uso", devolucao: "Devolução", producao: "Produção de preparo", perda: "Sobra descartada" };

/** As listas do estoque: os itens do giro, os movimentos do consumo de um item e os da sobra de um preparo. */
async function areasDaListaDoEstoque(db: Banco, quem: Ator, area: AreaEstoque | undefined, itemId: number | undefined): Promise<AreaEstoque[]> {
  if (areasDoEstoqueNoPainel(quem).length === 0) await exigir(db, quem, "estoque.cozinha", { tipo: "estoque" });
  const areas = await areasPedidas(db, quem, area);
  // O item tem de ser de uma das áreas do pedido (a do cadastro, ou com saldo ou movimento nela); senão, recusa sem dizer o
  // nome do item (L4 da revisão do PR 761), com a recusa na auditoria.
  if (itemId !== undefined) {
    const ok = (
      await sql<{ ok: boolean }>`
        SELECT EXISTS (
          SELECT 1 FROM estoque_item e LEFT JOIN ingrediente i ON i.id = e.ingrediente_id
          WHERE e.id = ${itemId} AND (coalesce(i.area_estoque, e.area_preparo) = ANY(${areas}::text[])
            OR EXISTS (SELECT 1 FROM estoque_movimento_linha l WHERE l.item_id = e.id AND l.area = ANY(${areas}::text[])))) AS ok`.execute(db)
    ).rows[0]!.ok;
    if (!ok) {
      await auditar(db, { usuarioId: quem.usuarioId, acao: ACAO_DOS_PAINEIS, resultado: "recusado", alvoTipo: "estoque", detalhes: { motivo: "item_de_outra_area", itemId, cargoAtivo: quem.cargoAtivo }, ip: quem.ip ?? null });
      throw new ErroDeRegra("sem_permissao", "Seu cargo não cuida da área deste item.");
    }
  }
  return areas;
}

async function listaDoEstoque(
  db: Banco,
  areas: AreaEstoque[],
  cego: boolean,
  d: { alvo: AlvoDaOrigem; area?: AreaEstoque; itemId?: number; acabando?: boolean },
  limites: { de: Date; ate: Date; instante: Date; fuso: string },
  base: Omit<ListaDeOrigem, "titulo" | "ateAs" | "soma" | "paginas" | "linhas">,
): Promise<ListaDeOrigem> {
  const de = sql`${limites.de}::timestamptz`;
  const ate = sql`${limites.ate}::timestamptz`;
  const instante = sql`${limites.instante}::timestamptz`;
  const pular = (base.pagina - 1) * LINHAS_DA_ORIGEM_POR_PAGINA;
  const ateAs = (await sql<{ h: string }>`SELECT to_char(${ate} AT TIME ZONE ${limites.fuso}, 'HH24:MI') AS h`.execute(db)).rows[0]!.h;
  const comum = { ...base, ateAs: ateAs === "00:00" ? null : ateAs };
  const vazia = { centavos: null, pedidos: null, quantidade: null };

  if (d.alvo === "estoqueItens") {
    const r = await sql<LinhaDoGiro & { total: number }>`
      WITH g AS MATERIALIZED (${giroDoEstoque(de, ate, instante, areas, limites.fuso, { cego, comAgora: base.serie === "atual" })})
      SELECT g.*, count(*) OVER ()::int AS total FROM g WHERE ${d.acabando ? ACABANDO : sql`true`}
      ORDER BY ${ORDEM_DO_GIRO} LIMIT ${LINHAS_DA_ORIGEM_POR_PAGINA} OFFSET ${pular}`.execute(db);
    const n = r.rows[0]?.total ?? (pular > 0 ? (await sql<{ n: number }>`SELECT count(*)::int AS n FROM (${giroDoEstoque(de, ate, instante, areas, limites.fuso, { cego, comAgora: base.serie === "atual" })}) g WHERE ${d.acabando ? ACABANDO : sql`true`}`.execute(db)).rows[0]!.n : 0);
    return {
      ...comum,
      titulo: d.acabando ? `Itens que acabam em até ${DIAS_PARA_ACABAR} dias` : "Itens com consumo",
      soma: { ...vazia, eventos: n },
      paginas: Math.max(1, Math.ceil(n / LINHAS_DA_ORIGEM_POR_PAGINA)),
      linhas: r.rows.map((x) => ({ tipo: "item_do_estoque" as const, ...itemDoGiro(x) })),
    };
  }

  // Os movimentos de um item numa área: o consumo (o que forma o número do giro) ou a produção e a sobra (D6).
  const sobra = d.alvo === "estoqueSobra";
  // Contagem cega (L1 da 2ª revisão do PR 761): com contagem aberta do item numa das áreas, quem conta não vê os movimentos
  // nem a sobra (quantos houve e de quanto dão ideia do que tem), como o histórico do estoque. Volta quando a contagem fechar.
  if (cego) {
    const emContagem = (
      await sql<{ ok: boolean }>`
        SELECT EXISTS (SELECT 1 FROM estoque_contagem ct JOIN estoque_contagem_item ci ON ci.contagem_id = ct.id
          WHERE ci.item_id = ${d.itemId!} AND ct.area = ANY(${areas}::text[])
            AND NOT EXISTS (SELECT 1 FROM estoque_contagem_fim fim WHERE fim.contagem_id = ct.id)) AS ok`.execute(db)
    ).rows[0]!.ok;
    if (emContagem)
      return {
        ...comum,
        titulo: sobra ? "Sobra x produzido: em contagem" : "Consumo: em contagem",
        emContagem: true,
        soma: { ...vazia, eventos: null, q4: null, sobraQ4: null },
        paginas: 1,
        linhas: [],
      };
  }
  const parte = sobra
    ? sql`CASE WHEN v.tipo = 'producao' AND v.net > 0 THEN v.net WHEN v.tipo = 'perda' AND v.motivo = 'sobra_descartada' THEN -v.net ELSE 0 END`
    : CONSUMO_DO_LIQUIDO;
  const r = await sql<{ n: number; q4: string; sobra_q4: string; movimento_id: string | null; tipo: string | null; criado_em: Date | null; l_q4: string | null }>`
    WITH v AS MATERIALIZED (
      SELECT v.*, ${Q4(parte)} AS q4 FROM (${liquidosDoEstoque(de, ate, instante, areas)}) v
      WHERE v.item_id = ${d.itemId!} AND ${sobra ? sql`((v.tipo = 'producao' AND v.net > 0) OR (v.tipo = 'perda' AND v.motivo = 'sobra_descartada'))` : sql`v.tipo IN ('consumo', 'devolucao', 'producao')`}),
      v2 AS (SELECT * FROM v WHERE v.q4 <> 0),
      t AS (SELECT count(*)::int AS n, coalesce(sum(v2.q4) FILTER (WHERE v2.tipo <> 'perda'), 0)::text AS q4, coalesce(sum(v2.q4) FILTER (WHERE v2.tipo = 'perda'), 0)::text AS sobra_q4 FROM v2)
    SELECT t.*, l.* FROM t LEFT JOIN LATERAL (
      SELECT v2.movimento_id::text, v2.tipo, v2.criado_em, v2.q4::text AS l_q4 FROM v2 ORDER BY v2.criado_em, v2.movimento_id, v2.area LIMIT ${LINHAS_DA_ORIGEM_POR_PAGINA} OFFSET ${pular}
    ) l ON true`.execute(db);
  const s = r.rows[0]!;
  const item = (
    await sql<{ nome: string }>`SELECT coalesce(i.nome, f.nome) AS nome FROM estoque_item e LEFT JOIN ingrediente i ON i.id = e.ingrediente_id LEFT JOIN ficha f ON f.id = e.preparo_id WHERE e.id = ${d.itemId!}`.execute(db)
  ).rows[0];
  if (!item) throw new ErroDeRegra("nao_encontrado", "Item do estoque não encontrado.");
  return {
    ...comum,
    titulo: `${sobra ? "Sobra x produzido" : "Consumo"}: ${item.nome}${d.area ? ` (${NOME_DA_AREA[d.area]})` : ""}`,
    soma: { ...vazia, eventos: s.n, q4: Number(s.q4), sobraQ4: sobra ? Number(s.sobra_q4) : null },
    paginas: Math.max(1, Math.ceil(s.n / LINHAS_DA_ORIGEM_POR_PAGINA)),
    linhas: r.rows
      .filter((x) => x.movimento_id !== null)
      .map((x) => ({ tipo: "movimento_do_estoque" as const, movimentoId: Number(x.movimento_id), quando: x.criado_em!.toISOString(), oQue: NOME_DO_MOVIMENTO[x.tipo!] ?? x.tipo!, q4: Number(x.l_q4) })),
  };
}

// ---------------------------------------------------------------- Salão (PR 7 da E33)
// Cada vez que uma mesa foi ocupada (um pedido de mesa, do "abrir" até fechar: Pago e Entregue): as ocupações, o tempo médio,
// o giro por horário e as mesas mais usadas. Só o período (H36); quem vê: os pedidos (H37). Sem R$ e sem pessoa.
// B1 da revisão do PR 767: as ocupações e o giro contam pela abertura (com as mesas ainda abertas; sem as canceladas); o tempo
// médio, só as fechadas. Hoje até o instante; o período anterior até a MESMA hora (o corte), para a comparação ser justa.

const esquemaDoSalao = z
  .strictObject({ periodo: camposDoFiltro.periodo, de: camposDoFiltro.de, ate: camposDoFiltro.ate }, { error: "Filtro inválido." })
  .superRefine(conferirPeriodo);

/**
 * O corte de uma série: o atual vai até o instante; o anterior até a mesma distância do fim dele (Hoje às 15h: o sábado
 * passado às 15h). Nunca depois do instante.
 */
function corteDoSalao(serie: SerieDaOrigem, i: { ate: Date; antAte: Date }, instante: TrechoSql) {
  return serie === "atual" ? instante : sql`least(${instante}, ${i.antAte}::timestamptz + (${instante} - ${i.ate}::timestamptz))`;
}

/**
 * As ocupações do salão: os pedidos de mesa abertos em [de, ate) até o corte, sem os cancelados até o corte (H34). `fechado_em`
 * e `s` (segundos inteiros, para cima) só das já fechadas até o corte (H35); as abertas ficam com nulo. O tempo é calculado
 * aqui uma vez: a linha, a lista e o painel somam o mesmo número.
 */
function ocupacoesDoSalao(unidadeId: number, de: TrechoSql, ate: TrechoSql, corte: TrechoSql) {
  return sql`
    SELECT p.id AS pedido_id, p.mesa, p.aberto_em, f.em AS fechado_em, ceil(extract(epoch FROM f.em - p.aberto_em))::int AS s
    FROM pedido p LEFT JOIN pedido_fim f ON f.pedido_id = p.id AND f.situacao = 'fechado' AND f.em <= ${corte}
    WHERE p.unidade_id = ${unidadeId} AND p.tipo = 'mesa' AND p.aberto_em >= ${de} AND p.aberto_em < ${ate} AND p.aberto_em <= ${corte}
      AND NOT EXISTS (SELECT 1 FROM pedido_fim c WHERE c.pedido_id = p.id AND c.situacao = 'cancelado' AND c.em <= ${corte})`;
}

/** "Mesa 9 (Mesão)" pelo código, com os números escolhidos da unidade; mesa fora do mapa: "Mesa (código)". */
async function nomesDasMesas(db: Banco, unidadeId: number): Promise<(codigo: string) => string> {
  const mesas = aplicarNumeros(await numerosGravados(db, unidadeId));
  return (codigo) => {
    const m = mesas.find((x) => x.codigo === codigo);
    return m ? nomeDaMesa(m) : `Mesa (${codigo})`;
  };
}

export async function paineisDoSalao(db: Banco, ator: Ator | null, dados: unknown = {}, opcoes: { agora?: Date; tempoMaximoMs?: number } = {}): Promise<PaineisDoSalao> {
  const quem0 = await exigir(db, ator, ACAO_DOS_PAINEIS, { tipo: "paineis" });
  const d = lerDados(esquemaDoSalao, dados);
  const { quem, vista } = await conferirFiltro(db, quem0, d);
  const filtro = filtroDe(d);
  return soLeitura(db, opcoes.tempoMaximoMs, async (trx) => {
    const { i, hoje, agora } = await intervalos(trx, quem.unidadeId, filtro, await relogio(trx, opcoes.agora));
    const instante = sql`${agora}::timestamptz`;
    const de = sql`${i.de}::timestamptz`;
    const ate = sql`${i.ate}::timestamptz`;
    const base = {
      filtro,
      vista,
      de: i.diaDe,
      ate: i.diaAte,
      anteriorDe: i.antDiaDe,
      anteriorAte: i.antDiaAte,
      comparacao: comparacaoDo(filtro, i),
      agora: agora.toISOString(),
      fuso: i.fuso,
      hoje,
      mesas: MESAS_DA_LOJA.length,
    };
    if (!vista.pedidos) return { ...base, ocupacoes: null, mediaS: null, fechadas: null, emAndamento: null, porHora: null, porMesa: null };
    const t = await sql<{ serie: SerieDaOrigem; n: number; fechadas: number; s: string }>`
      SELECT 'atual' AS serie, count(*)::int AS n, count(o.s)::int AS fechadas, coalesce(sum(o.s), 0)::text AS s
      FROM (${ocupacoesDoSalao(quem.unidadeId, de, ate, corteDoSalao("atual", i, instante))}) o
      UNION ALL
      SELECT 'anterior', count(*)::int, count(o.s)::int, coalesce(sum(o.s), 0)::text
      FROM (${ocupacoesDoSalao(quem.unidadeId, sql`${i.antDe}::timestamptz`, sql`${i.antAte}::timestamptz`, corteDoSalao("anterior", i, instante))}) o`.execute(trx);
    const a = t.rows.find((x) => x.serie === "atual")!;
    const b = t.rows.find((x) => x.serie === "anterior")!;
    const g = await sql<{ tipo: "hora" | "mesa"; chave: string; n: number; fechadas: number; s: string }>`
      WITH o AS MATERIALIZED (${ocupacoesDoSalao(quem.unidadeId, de, ate, instante)})
      SELECT 'hora' AS tipo, extract(hour FROM o.aberto_em AT TIME ZONE ${i.fuso})::int::text AS chave, count(*)::int AS n, count(o.s)::int AS fechadas, coalesce(sum(o.s), 0)::text AS s
      FROM o GROUP BY 2
      UNION ALL
      SELECT 'mesa', o.mesa, count(*)::int, count(o.s)::int, coalesce(sum(o.s), 0)::text FROM o GROUP BY 2`.execute(trx);
    const dias = Math.max(1, i.dias);
    const nome = await nomesDasMesas(trx, quem.unidadeId);
    const porHora: HoraDoSalao[] = g.rows
      .filter((x) => x.tipo === "hora")
      .map((x) => ({ hora: Number(x.chave), ocupacoes: x.n, giro: (Math.round((x.n * 100) / (MESAS_DA_LOJA.length * dias)) / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }))
      .sort((p, q) => p.hora - q.hora);
    const porMesa: MesaDoPainel[] = g.rows
      .filter((x) => x.tipo === "mesa")
      .map((x) => ({ mesa: x.chave, nome: nome(x.chave), ocupacoes: x.n, fechadas: x.fechadas, segundos: Number(x.s), mediaS: x.fechadas > 0 ? media(Number(x.s), x.fechadas) : null }))
      .sort((p, q) => q.ocupacoes - p.ocupacoes || q.segundos - p.segundos || p.nome.localeCompare(q.nome, "pt-BR"));
    return {
      ...base,
      ocupacoes: { atual: a.n, anterior: b.n },
      mediaS: { atual: media(Number(a.s), a.fechadas), anterior: media(Number(b.s), b.fechadas) },
      fechadas: { atual: a.fechadas, anterior: b.fechadas },
      emAndamento: a.n - a.fechadas,
      porHora,
      porMesa,
    };
  });
}

/**
 * A lista das ocupações que forma um número do salão (o total, uma hora ou uma mesa), com o mesmo corte do número. `fechadas`:
 * só as já fechadas (as do tempo médio); a soma traz quantas (`eventos`) e os segundos delas.
 */
async function listaDoSalao(
  db: Banco,
  quem: Quem,
  d: { hora?: number; mesa?: string; fechadas?: boolean },
  limites: { de: Date; ate: Date; corte: TrechoSql; fuso: string },
  base: Omit<ListaDeOrigem, "titulo" | "ateAs" | "soma" | "paginas" | "linhas">,
): Promise<ListaDeOrigem> {
  const pular = (base.pagina - 1) * LINHAS_DA_ORIGEM_POR_PAGINA;
  const ateAs = (await sql<{ h: string }>`SELECT to_char(${limites.ate}::timestamptz AT TIME ZONE ${limites.fuso}, 'HH24:MI') AS h`.execute(db)).rows[0]!.h;
  const recorte = sql`${d.hora !== undefined ? sql`extract(hour FROM o.aberto_em AT TIME ZONE ${limites.fuso})::int = ${d.hora}` : sql`true`} AND ${d.mesa ? sql`o.mesa = ${d.mesa}` : sql`true`} AND ${d.fechadas ? sql`o.s IS NOT NULL` : sql`true`}`;
  const r = await sql<{ n: number; fechadas: number; soma: string; pedido_id: number | null; mesa: string | null; aberto_em: Date | null; fechado_em: Date | null; s: number | null }>`
    WITH o AS MATERIALIZED (
      SELECT o.* FROM (${ocupacoesDoSalao(quem.unidadeId, sql`${limites.de}::timestamptz`, sql`${limites.ate}::timestamptz`, limites.corte)}) o WHERE ${recorte}),
      t AS (SELECT count(*)::int AS n, count(o.s)::int AS fechadas, coalesce(sum(o.s), 0)::text AS soma FROM o)
    SELECT t.n, t.fechadas, t.soma, l.* FROM t LEFT JOIN LATERAL (
      SELECT o.pedido_id, o.mesa, o.aberto_em, o.fechado_em, o.s FROM o ORDER BY o.aberto_em, o.pedido_id LIMIT ${LINHAS_DA_ORIGEM_POR_PAGINA} OFFSET ${pular}
    ) l ON true`.execute(db);
  const s = r.rows[0]!;
  const nome = await nomesDasMesas(db, quem.unidadeId);
  return {
    ...base,
    ateAs: ateAs === "00:00" ? null : ateAs,
    titulo: [d.fechadas ? "Mesas fechadas" : "Mesas ocupadas", d.hora !== undefined ? textoDaHora(d.hora) : null, d.mesa ? nome(d.mesa) : null].filter(Boolean).join(": "),
    soma: { centavos: null, pedidos: null, quantidade: null, eventos: s.n, segundos: Number(s.soma), fechadas: s.fechadas },
    paginas: Math.max(1, Math.ceil(s.n / LINHAS_DA_ORIGEM_POR_PAGINA)),
    linhas: r.rows
      .filter((x) => x.pedido_id !== null)
      .map((x) => ({ tipo: "ocupacao" as const, pedidoId: x.pedido_id!, mesa: nome(x.mesa!), abertaEm: x.aberto_em!.toISOString(), fechadaEm: x.fechado_em ? x.fechado_em.toISOString() : null, segundos: x.s })),
  };
}
