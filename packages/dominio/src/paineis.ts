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
import { itensVendidos } from "./vendas-itens";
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
      instante: z.iso.datetime({ error: "Instante inválido." }).optional(),
    },
    { error: "Pedido inválido." },
  )
  .superRefine((d, ctx) => {
    conferirPeriodo(d, ctx);
    if (d.alvo === "hora" && d.hora === undefined) ctx.addIssue({ code: "custom", message: "Escolha a hora." });
    if (d.alvo !== "hora" && d.hora !== undefined) ctx.addIssue({ code: "custom", message: "Hora só no número da hora." });
    if (d.alvo === "produto" && d.produtoId === undefined) ctx.addIssue({ code: "custom", message: "Escolha o produto." });
    if (d.alvo !== "produto" && d.produtoId !== undefined) ctx.addIssue({ code: "custom", message: "Produto só no número do produto." });
    if (d.alvo === "diaDaSemana" && d.diaDaSemana === undefined) ctx.addIssue({ code: "custom", message: "Escolha o dia da semana." });
    if (d.alvo !== "diaDaSemana" && d.diaDaSemana !== undefined) ctx.addIssue({ code: "custom", message: "Dia da semana só no número do dia." });
    const eventos = d.alvo === "cancelamentos" || d.alvo === "descontos";
    if (!eventos && (d.motivo !== undefined || d.pessoaId !== undefined)) ctx.addIssue({ code: "custom", message: "Motivo e pessoa só nos cancelamentos e descontos." });
    if (d.alvo === "cancelamentos" && d.motivo !== undefined && !(MOTIVOS_DE_CANCELAMENTO as readonly string[]).includes(d.motivo)) ctx.addIssue({ code: "custom", message: "Motivo inválido." });
    if (d.alvo === "descontos" && d.motivo !== undefined && !(TIPOS_DE_DESCONTO_DOS_PAINEIS as readonly string[]).includes(d.motivo)) ctx.addIssue({ code: "custom", message: "Motivo inválido." });
    if (d.alvo === "descontos" && d.categoriaId !== undefined) ctx.addIssue({ code: "custom", message: "O desconto é do pedido inteiro: sem o filtro de categoria." });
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

/** O filtro dos pedidos dos descontos (`x`: pedido_id, origem, canal): o canal, o salão e o atendente (lançou item no pedido). */
function filtroDosPedidos(f: FiltroDosPaineis, vista: VistaDosPaineis): TrechoSql {
  return sql`${f.canal ? sql`x.origem = ${f.canal}` : sql`true`} AND ${vista.soSalao ? sql`x.canal = 'loja'` : sql`true`}
    AND ${f.atendenteId ? sql`EXISTS (SELECT 1 FROM pedido_item it JOIN pedido_rodada r ON r.id = it.rodada_id WHERE r.pedido_id = x.pedido_id AND it.lancado_por = ${f.atendenteId})` : sql`true`}`;
}

/**
 * Os cancelamentos feitos em [`de`, `ate`) até o `instante`, item por item, com as mesmas colunas das linhas vendidas (para o
 * mesmo filtro): o cancelamento de item (o tipo do motivo; registros antigos sem tipo) e o pedido inteiro cancelado depois de
 * enviado (o que ainda valia de cada item). `evento`: um por cancelamento de item ("i" + id) ou por pedido ("p" + id).
 */
function linhasCanceladas(unidadeId: number, de: TrechoSql, ate: TrechoSql, instante: TrechoSql) {
  return sql`
    SELECT 'i' || k.id AS evento, p.id AS pedido_id, k.em, k.por, coalesce(k.motivo_tipo, 'sem_tipo') AS motivo, k.motivo AS texto,
      it.produto_id, it.lancado_por, p.canal, ${ORIGEM_DO_PEDIDO} AS origem, k.quantidade::int AS quantidade,
      it.unitario_centavos::bigint * k.quantidade AS valor
    FROM pedido_item_cancelamento k
    JOIN pedido_item it ON it.id = k.pedido_item_id
    JOIN pedido_rodada r ON r.id = it.rodada_id
    JOIN pedido p ON p.id = r.pedido_id
    WHERE p.unidade_id = ${unidadeId} AND k.em >= ${de} AND k.em < ${ate} AND k.em <= ${instante} AND it.unitario_centavos IS NOT NULL
    UNION ALL
    SELECT 'p' || p.id, p.id, f.em, f.por, 'pedido_cancelado', NULL, it.produto_id, it.lancado_por, p.canal, ${ORIGEM_DO_PEDIDO},
      (it.quantidade - c.cancelado)::int, it.unitario_centavos::bigint * (it.quantidade - c.cancelado)
    FROM pedido_fim f
    JOIN pedido p ON p.id = f.pedido_id
    JOIN pedido_rodada r ON r.pedido_id = p.id AND r.estado = 'enviada'
    JOIN pedido_item it ON it.rodada_id = r.id
    CROSS JOIN LATERAL (SELECT coalesce(sum(k.quantidade), 0) AS cancelado FROM pedido_item_cancelamento k WHERE k.pedido_item_id = it.id AND k.em <= f.em) c
    WHERE f.situacao = 'cancelado' AND p.unidade_id = ${unidadeId} AND f.em >= ${de} AND f.em < ${ate} AND f.em <= ${instante}
      AND it.unitario_centavos IS NOT NULL AND it.quantidade > c.cancelado`;
}

/** Os descontos lançados em [`de`, `ate`) até o `instante` (os mesmos tipos que os Fechamentos do caixa contam). */
function descontosLancados(unidadeId: number, de: TrechoSql, ate: TrechoSql, instante: TrechoSql) {
  return sql`
    SELECT d.id, d.pedido_id, d.em, d.tipo, d.motivo, d.autorizado_por, p.canal, ${ORIGEM_DO_PEDIDO} AS origem
    FROM pedido_desconto d JOIN pedido p ON p.id = d.pedido_id
    WHERE p.unidade_id = ${unidadeId} AND d.tipo IN (${sql.join(TIPOS_DE_DESCONTO_DOS_PAINEIS.map((t) => sql`${t}`))})
      AND d.em >= ${de} AND d.em < ${ate} AND d.em <= ${instante}`;
}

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
      UNION ALL
      SELECT 'categoria', n.serie, pr.categoria_id::text, '0', 0, 0 FROM n JOIN produto pr ON pr.id = n.produto_id WHERE n.serie = 'atual' GROUP BY 2, 3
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

    // As opções dos filtros: as categorias com venda no período e os atendentes do período (mais os escolhidos).
    const idsDasCategorias = [...new Set([...linhas.filter((x) => x.tipo === "categoria").map((x) => Number(x.chave)), ...(filtro.categoriaId ? [filtro.categoriaId] : [])])];
    const nomesDasCategoriasDe = await nomesDasCategorias(trx, idsDasCategorias);
    const categorias = idsDasCategorias
      .filter((id) => nomesDasCategoriasDe.has(id))
      .map((id) => ({ id, nome: nomesDasCategoriasDe.get(id)! }))
      .sort((p, q) => p.nome.localeCompare(q.nome, "pt-BR") || p.id - q.id);
    let atendentes: { id: number; nome: string }[] | null = null;
    const nomesDoFiltro: PaineisDeVendas["nomesDoFiltro"] = {};
    if (vista.equipe) {
      atendentes = (porAtendente ?? []).map((a) => ({ id: a.usuarioId, nome: a.nome }));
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

    const comparacao =
      filtro.periodo === "hoje" || filtro.periodo === "ontem"
        ? diaPassado(i.dowAnterior)
        : filtro.periodo === "7dias"
          ? "7 dias antes"
          : filtro.periodo === "mes"
            ? "mês passado"
            : i.dias === 1
              ? "o dia antes"
              : `os ${i.dias} dias antes`;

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
      WHERE ${filtroDosPedidos(filtro, vista)}
    )
    SELECT 'total' AS tipo, t.serie, NULL::text AS chave, count(c.id)::int AS eventos, 0 AS unidades, '0' AS centavos
    FROM (VALUES ('atual'), ('anterior')) AS t(serie) LEFT JOIN c ON c.serie = t.serie GROUP BY t.serie
    UNION ALL
    SELECT 'motivo', c.serie, c.tipo, count(*)::int, 0, '0' FROM c WHERE c.serie = 'atual' GROUP BY 2, 3
    ${vista.equipe ? sql`UNION ALL
    SELECT 'pessoa', c.serie, c.autorizado_por::text, count(*)::int, 0, '0' FROM c WHERE c.serie = 'atual' GROUP BY 2, 3` : sql``}`.execute(db);
  const totalD = (serie: SerieDaOrigem) => rd.rows.find((x) => x.tipo === "total" && x.serie === serie)!;
  const pessoasD = rd.rows.filter((x) => x.tipo === "pessoa");
  const nomesD = await nomesDasPessoas(db, pessoasD.map((x) => Number(x.chave)));
  const grupoD = (x: LinhaDeEvento, nome: string, pessoaId?: number): GrupoDoPainel => ({ chave: x.chave ?? "", nome, eventos: x.eventos, unidades: null, centavos: null, ...(pessoaId !== undefined ? { pessoaId } : {}) });
  const ordemD = (p: GrupoDoPainel, q: GrupoDoPainel) => q.eventos - p.eventos || p.nome.localeCompare(q.nome, "pt-BR");
  const descontos: DescontosDoPainel = {
    eventos: { atual: totalD("atual").eventos, anterior: totalD("anterior").eventos },
    porTipo: rd.rows
      .filter((x) => x.tipo === "motivo")
      .map((x) => grupoD(x, NOME_DO_TIPO_DE_DESCONTO[x.chave as TipoDeDescontoDoPainel] ?? x.chave ?? ""))
      .sort(ordemD),
    porPessoa: vista.equipe ? pessoasD.map((x) => grupoD(x, nomesD.get(Number(x.chave)) ?? "Pessoa", Number(x.chave))).sort(ordemD) : null,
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
  const forma: ListaDeOrigem["forma"] = d.alvo === "cancelamentos" ? "cancelamentos" : d.alvo === "descontos" ? "descontos" : vista.pedidos ? "pedidos" : "dias";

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
    const r = await sql<{ pedido_id: number; em: Date; origem: CanalDoRelatorio; motivo: MotivoDeCancelamento; texto: string | null; por: number | null; quantidade: number; centavos: string }>`
      SELECT c.pedido_id, c.em, c.origem, c.motivo, c.texto, c.por, sum(c.quantidade)::int AS quantidade, ${valor} AS centavos
      FROM (${c}) c GROUP BY c.evento, c.pedido_id, c.em, c.origem, c.motivo, c.texto, c.por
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
        texto: x.texto,
        pessoa: vista.equipe ? (x.por === null ? "Sistema (sem pessoa)" : (nomes.get(x.por) ?? "Pessoa")) : null,
        quantidade: x.quantidade,
        valorCentavos: vista.dinheiro ? Number(x.centavos) : null,
      })),
    };
  }

  const recorte = sql`${d.motivo ? sql`x.tipo = ${d.motivo}` : sql`true`} AND ${d.pessoaId ? sql`x.autorizado_por = ${d.pessoaId}` : sql`true`}`;
  const c = sql`SELECT x.* FROM (${descontosLancados(quem.unidadeId, de, ate, instante)}) x WHERE ${filtroDosPedidos(filtro, vista)} AND ${recorte}`;
  const s = (await sql<{ eventos: number }>`SELECT count(*)::int AS eventos FROM (${c}) c`.execute(db)).rows[0]!;
  const r = await sql<{ id: number; pedido_id: number; em: Date; origem: CanalDoRelatorio; tipo: TipoDeDescontoDoPainel; motivo: string; autorizado_por: number }>`
    SELECT c.id, c.pedido_id, c.em, c.origem, c.tipo, c.motivo, c.autorizado_por FROM (${c}) c ORDER BY c.em, c.id
    LIMIT ${LINHAS_DA_ORIGEM_POR_PAGINA} OFFSET ${pular}`.execute(db);
  const nomes = vista.equipe ? await nomesDasPessoas(db, r.rows.map((x) => x.autorizado_por)) : new Map<number, string>();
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
      motivo: x.tipo === "convenio" && !veConvenio ? "Convênio de empresa" : x.motivo,
      pessoa: vista.equipe ? (nomes.get(x.autorizado_por) ?? "Pessoa") : null,
    })),
  };
}
