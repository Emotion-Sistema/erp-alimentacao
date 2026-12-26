/**
 * Núcleo fiscal com emissor simulado (E20 parte 1; RC-06; RC-13 §2 "Pago: emite o documento fiscal"; decisão 0048).
 *
 * O caminho de uma nota:
 * 1. **Pago** (a conta quitada, pelo caixa ou pelo Pix do banco): o gatilho do banco põe `fiscal.emissao_pedida` na
 *    outbox, na MESMA transação do Pago, se a emissão estiver ligada na loja (migração 0065). Um evento por Pago.
 * 2. **Worker, `tratarPedidosDeNota`**: lê o evento e cria o documento fiscal (situação "pendente") com a venda como
 *    estava no Pago. Um pedido nunca tem duas notas vivas: a trava do pedido, a conferência da nota que já existe e,
 *    no banco, (pedido, sequência) única e a 2ª só depois de a 1ª ser cancelada. Evento repetido ou dois workers: um
 *    documento só (o evento fica reservado por quem o pegou, SKIP LOCKED e `outbox_tratado`).
 * 3. **Worker, `enviarNotasPendentes`**: confere o cadastro fiscal de cada produto (falta o NCM? rejeição LOCAL, sem
 *    chamar o emissor, e alerta), grava "enviando" e o pedido ao emissor ANTES de chamar, chama com limite de tempo e
 *    grava a resposta. A referência (chave de idempotência) é a mesma em toda tentativa do documento.
 * 4. **Sem resposta** (demora acima do limite, erro, queda no meio): a resposta é desconhecida. O worker NUNCA reenvia
 *    às cegas: `consultarNotasEmAberto` pergunta ao emissor pela referência; autorizada vira autorizada, rejeitada vira
 *    rejeitada, "não conheço" volta a pendente (e vai de novo, com a mesma referência). Contingência: consulta até sair.
 * 5. **Rejeitada**: alerta para quem cuida do fiscal; depois de corrigir (ex.: o NCM do produto), "Reenviar" põe de novo
 *    em pendente (mesma referência). **Cancelar**: dentro do prazo configurado (a definir com o contador); o worker pede
 *    ao emissor (`cancelarNotasPedidas`): cancelada ou cancelamento recusado (alerta).
 * Tudo com autor e horário; nada se apaga (cada mudança é um evento novo). A baixa de estoque (RC-01) não passa por aqui.
 *
 * Permissões (decisão 0048): ver com `fiscal.ver`; reenviar e emitir de novo com `fiscal.emitir` (gerência, supervisor e
 * caixa; H2 respondida em 18/12/2026); pedir o cancelamento e descartar com `fiscal.cancelar` (sócios, administrador e
 * gerente); configuração e cadastro fiscal dos produtos com `fiscal.configurar`. Quem tem `fiscal.emitir` sem `fiscal.ver`
 * (supervisor e caixa) vê só as notas de HOJE da loja e sem valores (`ehRestrito`): sem total, sem a venda e sem as
 * conversas com o emissor. O caixa continua vendo a situação na conta do pedido (caixa.operar).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { calcularConta, descontoDaContaNosItens } from "./caixa-conta";
import { descontoNosItens, reais } from "./caixa-comum";
import { ErroDeRegra } from "./erros";
import {
  CAMPOS_FISCAIS,
  CONFIG_FISCAL_PADRAO,
  FORMATO_FISCAL,
  NOME_DO_CAMPO_FISCAL,
  NUMERACOES,
  REGIMES,
  faltaNoFiscal,
  referenciaDaNota,
  semSegredos,
  textoDoQueFalta,
  vendaParaQuemVe,
  type ConfigFiscal,
  type DetalheDaNota,
  type EnvioDaNota,
  type FiscalDoProduto,
  type ItemDaNota,
  type NotaNaLista,
  type Numeracao,
  type Regime,
  type SituacaoDaNota,
  type TelaDaConfigFiscal,
  type TelaDoFiscalDoProduto,
  type VendaDaNota,
} from "./fiscal-comum";
import { respostaInvalida, type EmissorFiscal, type NotaParaEmitir, type RespostaDoCancelamento, type RespostaDoEmissor } from "./fiscal-emissor";
import { CARGOS, pode, type Cargo } from "./permissoes";
import { nomesDasMesas, nomesParaTextoGravado, rotuloDoPedido } from "./producao-telas";
import { exigir, type Ator } from "./sessao";
import { alertarOperacaoAvulsa } from "./operacao";

export * from "./fiscal-comum";

const MAIOR_ID = 2_147_483_647;
const CONSUMIDOR = "fiscal";
const LOTE = 50;
/**
 * Notas puladas no envio, no máximo, numa volta (revisão das filas, PR 461): a pulada não gasta a vez das que podem sair;
 * este teto só garante que a volta termina (cada nota é pulada no máximo uma vez por volta).
 */
const PULOS_POR_VOLTA_NO_MAXIMO = 1000;
/** Erros seguidos de um evento antes de desistir e alertar (como a entrega e o financeiro). */
export const FALHAS_DO_FISCAL_NO_MAXIMO = 5;
/** Toda chamada ao emissor tem limite: um emissor mudo vira "sem resposta", nunca prende o worker. */
export const LIMITE_DO_EMISSOR_MS = 10_000;
/** Depois de "sem resposta" (ou "processando", ou contingência), espera isto antes de consultar o emissor. */
export const ESPERA_PARA_CONSULTAR_SEGUNDOS = 30;
/** Pedido ao emissor sem resposta gravada há tanto tempo: o worker caiu no meio; consulta antes de reenviar. */
export const ENVIO_PERDIDO_SEGUNDOS = 120;
/** Nota enviando (sem resposta) há tanto tempo: alerta quem cuida do fiscal (uma vez por nota). */
export const SEM_RESPOSTA_ALERTA_MINUTOS = 10;
/** ...ou depois de tantas tentativas de emissão sem resposta definitiva (o que vier primeiro). */
export const SEM_RESPOSTA_ALERTA_TENTATIVAS = 3;
/** O alerta "sem resposta do emissor" se repete a cada tantos minutos enquanto durar. */
export const SEM_RESPOSTA_REPETE_MINUTOS = 60;
/**
 * Uma tentativa de emissão sem resposta só se dá por resolvida com uma consulta que diga "rejeitada" ou "não conheço"
 * feita pelo menos tantos minutos DEPOIS dela (a tentativa perdida pode chegar atrasada ao emissor; hipótese da 0048).
 */
export const CONSULTA_DEFINITIVA_MINUTOS = 30;
/** A nota descartada conferida no portal continua sendo consultada pela referência dela durante tantas horas (hipótese). */
export const DESCARTADA_CONSULTADA_HORAS = 24;
/** ...no máximo a cada tantos minutos. */
export const DESCARTADA_CONSULTA_A_CADA_MINUTOS = 10;
/** O worker só procura pedidos de nota da outbox com até tantos dias (como a entrega à produção, que olha uma janela). */
export const JANELA_DOS_PEDIDOS_DE_NOTA_DIAS = 30;
/** Hora de autorização informada pelo emissor mais à frente do que isto do relógio do servidor: não vale (alerta). */
export const HORA_DO_EMISSOR_A_FRENTE_MS = 5 * 60_000;

/**
 * Quem recebe os alertas do fiscal: quem cancela (fiscal.cancelar: sócios, administrador e gerente). Decisão 0048, H2 e H3
 * (18/12/2026): o sistema avisa a gerência, que cancela; o supervisor e o caixa reenviam, mas não recebem os alertas.
 */
export const CARGOS_DO_FISCAL: readonly Cargo[] = CARGOS.filter((c) => pode(c, "fiscal.cancelar"));

function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const r = esquema.safeParse(dados);
  if (!r.success) throw new ErroDeRegra("dados_invalidos", [...new Set(r.error.issues.map((i) => i.message))].join(" "));
  return r.data;
}
const id = (rotulo: string) => z.coerce.number({ error: `${rotulo} inválido.` }).int(`${rotulo} inválido.`).positive(`${rotulo} inválido.`).max(MAIOR_ID, `${rotulo} inválido.`);
/** Texto para gravar: sem caractere de controle e sem segredo (o que vem do emissor pode trazer token ou credencial). */
const texto = (v: string | null | undefined, max = 1000) => (v ? semSegredos(v.replace(/\p{Cc}+/gu, " ")).trim().slice(0, max) || null : null);

async function daUnidade(db: Banco, ator: Ator | null, acao: "fiscal.ver" | "fiscal.emitir" | "fiscal.cancelar" | "fiscal.configurar", alvo: string, alvoId?: number) {
  const quem = await exigir(db, ator, acao, { tipo: alvo, id: alvoId });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

/**
 * Quem tem fiscal.emitir sem fiscal.ver (supervisor e caixa; decisão 0048, H2 respondida em 18/12/2026) vê as notas de
 * forma restrita: só as de hoje da loja (no fuso da unidade) e sem valores. O supervisor não vê valores de venda (decisão
 * 0042) e o caixa não pode somar o dia (fechamento cego, decisão 0039); a nota não guarda o terminal, e o supervisor
 * cuida de todos os caixas, por isso o recorte é o dia da loja, não o turno. Num turno que passa da meia-noite, as notas
 * de antes da meia-noite somem da tela deles (ficam com a gerência).
 */
const ehRestrito = (quem: Ator) => !pode(quem.cargoAtivo, "fiscal.ver");
/** As notas pedidas hoje, no fuso da unidade da nota (`unidade.fuso_horario`): o recorte de quem vê restrito. */
const deHoje = sql`d.criado_em >= (SELECT ((clock_timestamp() AT TIME ZONE u.fuso_horario)::date)::timestamp AT TIME ZONE u.fuso_horario FROM unidade u WHERE u.id = d.unidade_id)`;

/**
 * Ver as notas: com fiscal.ver, todas da loja; sem ela, com fiscal.emitir, só as de hoje e sem valores (ehRestrito). Quem
 * não tem nenhuma das duas é recusado pela ação de ver (fiscal.ver), e é ela que fica na auditoria.
 */
async function quemVeAsNotas(db: Banco, ator: Ator | null, alvoId?: number) {
  const soEmite = !!ator && !pode(ator.cargoAtivo, "fiscal.ver") && pode(ator.cargoAtivo, "fiscal.emitir");
  return daUnidade(db, ator, soEmite ? "fiscal.emitir" : "fiscal.ver", "fiscal_documento", alvoId);
}

/**
 * O motivo como quem vê restrito recebe (decisão 0048, H2; revisões do PR 350): o texto do emissor pode repetir valores
 * em qualquer formato ("R$ 25,00", "vNF=25.5", "1234,56", "1,234.56"), e o supervisor e o caixa não veem valores. Regra
 * simples: vira "[valor]" o "R$" com o número que vem depois e TODO número com ponto ou vírgula entre dígitos (qualquer
 * quantidade de casas, qualquer separador). Também some o NCM e o CFOP com ponto ("2106.90.90"): eles não precisam disso,
 * e a gerência vê o texto inteiro. Número sem separador (CNPJ, chave de acesso, código da rejeição) continua.
 */
export function motivoSemValores(motivo: string | null): string | null {
  if (!motivo) return motivo;
  return motivo.replace(/R\$\s*-?\d+(?:[.,]\d+)*/g, "[valor]").replace(/\d+(?:[.,]\d+)+/g, "[valor]");
}

/**
 * A nota cancelada ou descartada por uma decisão da gerência (decisão 0048, H12): cancelada (o cancelamento só é pedido
 * por pessoa, com fiscal.cancelar) ou descartada por pessoa ("Descartar" ou "Descartar (conferido no portal)"). A
 * descartada pelo sistema (só acontece quando a conta mudou: estorno ou novo Pago) não é decisão de ninguém. A nota que
 * o emissor nunca recebeu não é descartada: volta a "pendente" e vai de novo.
 */
async function decididaPelaGerencia(trx: Banco, documentoId: number, situacao: SituacaoDaNota): Promise<boolean> {
  if (situacao === "cancelada") return true;
  if (situacao !== "descartada") return false;
  const e = (await sql<{ origem: string }>`SELECT origem FROM fiscal_documento_evento WHERE documento_id = ${documentoId} AND situacao = 'descartada' ORDER BY id DESC LIMIT 1`.execute(trx)).rows[0];
  return e?.origem === "pessoa";
}
/** A recusa de "Emitir de novo" para quem só emite (H12): a mensagem diz quem decidiu. */
const SO_A_GERENCIA_EMITE_DE_NOVO = (situacao: SituacaoDaNota) =>
  `Esta nota foi ${situacao === "cancelada" ? "cancelada" : "descartada"} pela gerência; só a gerência emite de novo.`;

// ---------------------------------------------------------------- configuração da loja

type LinhaDaConfig = {
  emissao_ligada: boolean;
  regime: Regime;
  numeracao: Numeracao;
  serie: number | null;
  ultimo_numero: number | null;
  prazo_cancelamento_minutos: number | null;
  nome: string | null;
  em: Date;
};

/** A configuração de agora (a última linha). Sem linha: emissão desligada e tudo a definir. */
export async function configFiscalDaUnidade(db: Banco, unidadeId: number): Promise<ConfigFiscal> {
  const c = (
    await sql<LinhaDaConfig>`
      SELECT c.emissao_ligada, c.regime, c.numeracao, c.serie, c.ultimo_numero, c.prazo_cancelamento_minutos, u.nome, c.em
      FROM fiscal_config c JOIN usuario u ON u.id = c.por WHERE c.unidade_id = ${unidadeId} ORDER BY c.id DESC LIMIT 1`.execute(db)
  ).rows[0];
  if (!c) return { ...CONFIG_FISCAL_PADRAO };
  return {
    emissaoLigada: c.emissao_ligada,
    ambiente: "homologacao",
    regime: c.regime,
    numeracao: c.numeracao,
    serie: c.serie,
    ultimoNumero: c.ultimo_numero,
    prazoCancelamentoMinutos: c.prazo_cancelamento_minutos,
    por: c.nome,
    em: new Date(c.em).toISOString(),
  };
}

/**
 * Maior número já usado na série (nulo: nenhum): o que o sistema deu E o que o emissor devolveu nas autorizações (um
 * emissor que numerou diferente não faz o sistema repetir um número que ele já usou).
 */
async function maiorNumeroDaSerie(db: Banco, unidadeId: number, serie: number): Promise<number | null> {
  return (
    await sql<{ n: number | null }>`
      SELECT greatest(
        (SELECT max(numero) FROM fiscal_documento WHERE unidade_id = ${unidadeId} AND serie = ${serie}),
        (SELECT max(e.numero) FROM fiscal_documento_evento e JOIN fiscal_documento d ON d.id = e.documento_id
          WHERE d.unidade_id = ${unidadeId} AND e.situacao = 'autorizada' AND e.serie = ${serie})) AS n`.execute(db)
  ).rows[0]!.n;
}

export async function verConfigFiscal(db: Banco, ator: Ator | null, emissor: EmissorFiscal | null): Promise<TelaDaConfigFiscal> {
  const quem = await daUnidade(db, ator, "fiscal.ver", "fiscal_config");
  const config = await configFiscalDaUnidade(db, quem.unidadeId);
  const usado = config.serie === null ? null : await maiorNumeroDaSerie(db, quem.unidadeId, config.serie);
  return {
    config,
    emissor: emissor ? { nome: emissor.nome, simulacao: emissor.simulacao } : null,
    serieUsada: usado !== null,
    proximoNumero: config.numeracao === "sistema" && config.serie !== null ? Math.max(usado ?? 0, config.ultimoNumero ?? 0) + 1 : null,
    podeMudar: pode(quem.cargoAtivo, "fiscal.configurar"),
  };
}

const inteiroOuNulo = (rotulo: string, min: number, max: number) =>
  z
    .number({ error: `${rotulo}: só números.` })
    .int(`${rotulo}: só números inteiros.`)
    .min(min, `${rotulo}: de ${min} a ${max.toLocaleString("pt-BR")}.`)
    .max(max, `${rotulo}: de ${min} a ${max.toLocaleString("pt-BR")}.`)
    .nullable();

const esquemaConfig = z
  .object({
    emissaoLigada: z.boolean({ error: "Diga se a emissão fica ligada." }),
    regime: z.enum(REGIMES, { error: "Escolha o regime (ou deixe a definir)." }),
    numeracao: z.enum(NUMERACOES, { error: "Escolha quem numera a nota." }),
    serie: inteiroOuNulo("Série", 0, 999999),
    ultimoNumero: inteiroOuNulo("Último número", 0, 999999999),
    prazoCancelamentoMinutos: inteiroOuNulo("Prazo de cancelamento", 1, 525600),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.numeracao === "sistema" && (d.serie === null || d.ultimoNumero === null))
      ctx.addIssue({ code: "custom", message: "Para o sistema numerar, informe a série e o último número usado hoje (vêm do dono e do contador)." });
  });

/**
 * Muda a configuração fiscal da loja (uma linha nova; vale a última). O ambiente fica travado em homologação (o banco
 * recusa outro). Com a numeração do sistema, o último número só vale até o sistema numerar a série: depois, mudar
 * criaria buraco ou repetição, então é recusado.
 */
export async function salvarConfigFiscal(db: Banco, ator: Ator | null, dados: unknown, emissor: EmissorFiscal | null): Promise<TelaDaConfigFiscal> {
  const quem = await daUnidade(db, ator, "fiscal.configurar", "fiscal_config");
  const d = validar(esquemaConfig, dados);
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`fiscal_config:${quem.unidadeId}`}))`.execute(trx);
    const antes = await configFiscalDaUnidade(trx, quem.unidadeId);
    if (d.numeracao === "sistema") {
      const usado = await maiorNumeroDaSerie(trx, quem.unidadeId, d.serie!);
      const mesmaSerie = antes.numeracao === "sistema" && antes.serie === d.serie;
      if (usado !== null && !(mesmaSerie && antes.ultimoNumero === d.ultimoNumero))
        throw new ErroDeRegra("conflito", `O sistema já numerou a série ${d.serie} (até o número ${usado}): o último número não muda mais. O próximo é ${Math.max(usado, antes.ultimoNumero ?? 0) + 1}.`);
    }
    const igual =
      antes.por !== null &&
      antes.emissaoLigada === d.emissaoLigada &&
      antes.regime === d.regime &&
      antes.numeracao === d.numeracao &&
      antes.serie === d.serie &&
      antes.ultimoNumero === d.ultimoNumero &&
      antes.prazoCancelamentoMinutos === d.prazoCancelamentoMinutos;
    if (igual) return;
    await sql`INSERT INTO fiscal_config (unidade_id, emissao_ligada, regime, numeracao, serie, ultimo_numero, prazo_cancelamento_minutos, por)
      VALUES (${quem.unidadeId}, ${d.emissaoLigada}, ${d.regime}, ${d.numeracao}, ${d.serie}, ${d.ultimoNumero}, ${d.prazoCancelamentoMinutos}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "fiscal.configurar",
      resultado: "permitido",
      alvoTipo: "fiscal_config",
      alvoId: quem.unidadeId,
      detalhes: { antes: { ...antes, por: undefined, em: undefined }, depois: d },
      ip: quem.ip,
    });
  });
  return verConfigFiscal(db, quem, emissor);
}

// ---------------------------------------------------------------- cadastro fiscal do produto

async function fiscalAtual(db: Banco, produtoId: number): Promise<{ fiscal: FiscalDoProduto; por: string | null; em: string | null } | null> {
  const f = (
    await sql<FiscalDoProduto & { nome: string; em: Date }>`
      SELECT f.ncm, f.cfop, f.cst, f.origem, u.nome, f.em FROM produto_fiscal f JOIN usuario u ON u.id = f.por
      WHERE f.produto_id = ${produtoId} ORDER BY f.id DESC LIMIT 1`.execute(db)
  ).rows[0];
  return f ? { fiscal: { ncm: f.ncm, cfop: f.cfop, cst: f.cst, origem: f.origem }, por: f.nome, em: new Date(f.em).toISOString() } : null;
}

export async function verFiscalDoProduto(db: Banco, ator: Ator | null, dados: unknown): Promise<TelaDoFiscalDoProduto> {
  const quem = await exigir(db, ator, "cadastros.ver", { tipo: "produto_fiscal" });
  const d = validar(z.object({ produtoId: id("Produto") }).strict(), dados);
  if (!(await sql`SELECT 1 FROM produto WHERE id = ${d.produtoId}`.execute(db)).rows.length) throw new ErroDeRegra("nao_encontrado", "Produto não encontrado.");
  const f = await fiscalAtual(db, d.produtoId);
  return { fiscal: f?.fiscal ?? { ncm: null, cfop: null, cst: null, origem: null }, por: f?.por ?? null, em: f?.em ?? null, podeMudar: pode(quem.cargoAtivo, "fiscal.configurar") };
}

/** Campo fiscal: vazio vira nulo; pontos, traços e espaços saem ("0901.21.00" vira "09012100"); só o formato é conferido. */
const campoFiscal = (c: keyof typeof FORMATO_FISCAL) =>
  z
    .string({ error: `${NOME_DO_CAMPO_FISCAL[c]} inválido.` })
    .max(20, `${NOME_DO_CAMPO_FISCAL[c]} inválido.`)
    .nullable()
    .transform((v) => (v === null ? null : v.replace(/[\s.-]/g, "") || null))
    .refine((v) => v === null || FORMATO_FISCAL[c].regex.test(v), `${NOME_DO_CAMPO_FISCAL[c] === "origem" ? "Origem" : NOME_DO_CAMPO_FISCAL[c]}: ${FORMATO_FISCAL[c].texto}.`);

const esquemaFiscalDoProduto = z.object({ produtoId: id("Produto"), ncm: campoFiscal("ncm"), cfop: campoFiscal("cfop"), cst: campoFiscal("cst"), origem: campoFiscal("origem") }).strict();

/** Grava o cadastro fiscal do produto (uma linha nova, com autor e horário; igual ao de agora: nada muda). */
export async function salvarFiscalDoProduto(db: Banco, ator: Ator | null, dados: unknown): Promise<TelaDoFiscalDoProduto> {
  const quem = await exigir(db, ator, "fiscal.configurar", { tipo: "produto_fiscal" });
  const d = validar(esquemaFiscalDoProduto, dados);
  await db.transaction().execute(async (trx) => {
    if (!(await sql`SELECT 1 FROM produto WHERE id = ${d.produtoId} FOR SHARE`.execute(trx)).rows.length) throw new ErroDeRegra("nao_encontrado", "Produto não encontrado.");
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`produto_fiscal:${d.produtoId}`}))`.execute(trx);
    const antes = await fiscalAtual(trx, d.produtoId);
    const novo: FiscalDoProduto = { ncm: d.ncm, cfop: d.cfop, cst: d.cst, origem: d.origem };
    if (CAMPOS_FISCAIS.every((c) => (antes?.fiscal[c] ?? null) === novo[c])) return;
    await sql`INSERT INTO produto_fiscal (produto_id, ncm, cfop, cst, origem, por) VALUES (${d.produtoId}, ${d.ncm}, ${d.cfop}, ${d.cst}, ${d.origem}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "fiscal.configurar", resultado: "permitido", alvoTipo: "produto", alvoId: d.produtoId, detalhes: { operacao: "fiscal_do_produto", antes: antes?.fiscal ?? null, depois: novo }, ip: quem.ip });
  });
  return verFiscalDoProduto(db, quem, { produtoId: d.produtoId });
}

// ---------------------------------------------------------------- worker: o Pago vira documento

/**
 * Uma coisa por vez em cada pedido, SEMPRE nesta ordem: primeiro esta trava (do pedido), depois a linha do documento.
 * Quem cria, envia, grava resposta, reenvia, descarta ou cancela passa por aqui (sem ordem trocada, sem impasse).
 */
async function travarPedido(trx: Banco, pedidoId: number): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`fiscal_pedido:${pedidoId}`}))`.execute(trx);
}
async function tentarTravarPedido(trx: Banco, pedidoId: number): Promise<boolean> {
  return (await sql<{ ok: boolean }>`SELECT pg_try_advisory_xact_lock(hashtext(${`fiscal_pedido:${pedidoId}`})) AS ok`.execute(trx)).rows[0]!.ok;
}

async function codigoDaInstalacao(trx: Banco): Promise<string> {
  return (await sql<{ codigo: string }>`SELECT codigo FROM fiscal_instalacao ORDER BY id DESC LIMIT 1`.execute(trx)).rows[0]!.codigo;
}

async function situacaoAtual(db: Banco, documentoId: number): Promise<SituacaoDaNota | null> {
  return (await sql<{ situacao: SituacaoDaNota }>`SELECT situacao FROM fiscal_documento_situacao WHERE documento_id = ${documentoId}`.execute(db)).rows[0]?.situacao ?? null;
}

/** O último evento da conta (vale ele: quitada = paga; reaberta = estornada). */
async function ultimoDaConta(trx: Banco, pedidoId: number): Promise<{ id: number; tipo: "quitada" | "reaberta"; total: number } | null> {
  return (
    (await sql<{ id: number; tipo: "quitada" | "reaberta"; total: number }>`
      SELECT id, tipo, total_centavos AS total FROM pedido_conta_evento WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1`.execute(trx)).rows[0] ?? null
  );
}

async function evento(
  trx: Banco,
  documentoId: number,
  situacao: SituacaoDaNota,
  e: {
    origem: "sistema" | "pessoa" | "provedor" | "local";
    por?: number | null;
    codigo?: string | null;
    motivo?: string | null;
    autorizacao?: { serie: number; numero: number; chave: string; protocolo: string; xml: string | null; autorizadaEm?: Date | null } | null;
    protocolo?: string | null;
    conferidoNoPortal?: boolean;
  },
) {
  const a = e.autorizacao ?? null;
  await sql`INSERT INTO fiscal_documento_evento (documento_id, situacao, origem, por, codigo, motivo, serie, numero, chave, protocolo, xml, autorizada_em, conferido_no_portal)
    VALUES (${documentoId}, ${situacao}, ${e.origem}, ${e.por ?? null}, ${texto(e.codigo, 40)}, ${texto(e.motivo)}, ${a?.serie ?? null}, ${a?.numero ?? null},
      ${a?.chave ?? null}, ${a?.protocolo ?? e.protocolo ?? null}, ${a?.xml ?? null}, ${a?.autorizadaEm ?? null}, ${e.conferidoNoPortal ?? false})`.execute(trx);
}

/**
 * A venda como está agora (a conta do pedido), em centavos, com o desconto de cada item (contador, 25/12/2026: o desconto
 * vai na nota no item a que pertence; `descontoDaContaNosItens`).
 */
async function vendaDoPedido(trx: Banco, pedidoId: number): Promise<VendaDaNota & { quitada: boolean }> {
  const conta = await calcularConta(trx, pedidoId);
  const nosItens = await descontoDaContaNosItens(trx, pedidoId, conta);
  const itens: ItemDaNota[] = (
    await sql<{ id: number; produto_id: number; produto: string; qtd: number; unitario: number }>`
      SELECT i.id, i.produto_id, pr.nome AS produto, (i.quantidade - coalesce(c.q, 0))::int AS qtd, i.unitario_centavos AS unitario
      FROM pedido_item i
      JOIN pedido_rodada r ON r.id = i.rodada_id AND r.estado = 'enviada'
      JOIN produto pr ON pr.id = i.produto_id
      LEFT JOIN LATERAL (SELECT sum(x.quantidade) AS q FROM pedido_item_cancelamento x WHERE x.pedido_item_id = i.id) c ON true
      WHERE r.pedido_id = ${pedidoId} AND i.unitario_centavos IS NOT NULL AND i.quantidade - coalesce(c.q, 0) > 0
      ORDER BY r.numero, i.id`.execute(trx)
  ).rows.map((l) => ({
    produtoId: l.produto_id,
    produto: l.produto,
    quantidade: l.qtd,
    unitarioCentavos: l.unitario,
    totalCentavos: l.unitario * l.qtd,
    descontoCentavos: nosItens.porItem.get(l.id) ?? 0,
  }));
  const porForma = new Map<string, number>();
  for (const p of conta.pagamentos) if (!p.estorno) porForma.set(p.forma, (porForma.get(p.forma) ?? 0) + p.valorCentavos);
  return {
    itens,
    itensCentavos: conta.itensCentavos,
    descontoCentavos: conta.desconto?.centavos ?? 0,
    descontoTipo: conta.desconto?.tipo ?? null,
    descontoForaDosItensCentavos: nosItens.foraDosItensCentavos,
    servicoCentavos: conta.servicoCentavos,
    entregaCentavos: conta.entregaCentavos,
    totalCentavos: conta.totalCentavos,
    pagamentos: [...porForma].map(([forma, valorCentavos]) => ({ forma, valorCentavos })),
    quitada: conta.quitada,
  };
}
const soAVenda = (v: VendaDaNota): VendaDaNota => ({
  itens: v.itens,
  itensCentavos: v.itensCentavos,
  descontoCentavos: v.descontoCentavos,
  descontoTipo: v.descontoTipo,
  descontoForaDosItensCentavos: v.descontoForaDosItensCentavos ?? 0,
  servicoCentavos: v.servicoCentavos,
  entregaCentavos: v.entregaCentavos ?? 0,
  totalCentavos: v.totalCentavos,
  pagamentos: v.pagamentos,
});

type UltimoDocumento = { id: number; unidade_id: number; sequencia: number; quitada_id: number; total_centavos: number; numeracao: Numeracao; numero: number | null; venda: VendaDaNota; situacao: SituacaoDaNota };

/** O último documento do pedido e a situação dele (nulo: nenhum). */
async function ultimoDocumento(trx: Banco, pedidoId: number): Promise<UltimoDocumento | null> {
  return (
    (
      await sql<UltimoDocumento>`
        SELECT d.id, d.unidade_id, d.sequencia, d.quitada_id, d.total_centavos, d.numeracao, d.numero, d.venda, s.situacao
        FROM fiscal_documento d JOIN fiscal_documento_situacao s ON s.documento_id = d.id
        WHERE d.pedido_id = ${pedidoId} ORDER BY d.sequencia DESC LIMIT 1`.execute(trx)
    ).rows[0] ?? null
  );
}

/**
 * Como o pedido aparece num alerta (que também vai para o gerente): se a venda passou pela conta do funcionário ou pelo
 * convênio, só o número do pedido (o nome do pedido pode ser o do funcionário ou o da pessoa do convênio, que o gerente
 * não sócio não vê; decisões 0044 e 0047).
 */
async function rotuloDe(trx: Banco, pedidoId: number): Promise<string> {
  const p = (
    await sql<{ unidade_id: number; tipo: "mesa" | "balcao" | "retirada"; mesa: string | null; nome: string | null; de_funcionario: boolean }>`
      SELECT unidade_id, tipo, mesa, nome,
        EXISTS (SELECT 1 FROM pedido_pagamento g WHERE g.pedido_id = p.id AND g.forma IN ('conta_funcionario', 'fatura_empresa'))
          OR EXISTS (SELECT 1 FROM pedido_desconto x WHERE x.pedido_id = p.id AND (x.funcionario_id IS NOT NULL OR x.tipo = 'convenio')) AS de_funcionario
      FROM pedido p WHERE id = ${pedidoId}`.execute(trx)
  ).rows[0];
  if (!p || p.de_funcionario) return `Pedido ${pedidoId}`;
  // O alerta fica gravado: sem o nome de quem pediu online (LGPD; revisão do PR 493, M1).
  const nome = (await nomesParaTextoGravado(trx, [{ pedido_id: pedidoId, nome: p.nome }])).get(pedidoId) ?? null;
  return rotuloDoPedido({ tipo_pedido: p.tipo, mesa: p.mesa, nome, pedido_id: pedidoId }, await nomesDasMesas(trx, p.unidade_id));
}

async function alertaDaNota(trx: Banco, documentoId: number, tipo: string, montar: (rotulo: string) => string, dados: Record<string, unknown> = {}) {
  const d = (await sql<{ unidade_id: number; pedido_id: number }>`SELECT unidade_id, pedido_id FROM fiscal_documento WHERE id = ${documentoId}`.execute(trx)).rows[0]!;
  await criarAlerta(trx, { unidadeId: d.unidade_id, paraCargos: CARGOS_DO_FISCAL, tipo, prioridade: "urgente", texto: montar(await rotuloDe(trx, d.pedido_id)), dados: { documentoId, pedidoId: d.pedido_id, ...dados } });
}

/**
 * Cria a nota de um Pago (com o pedido travado). Nunca duas vivas: só quando não há nota ou a última foi cancelada ou
 * descartada (o banco confere de novo). A venda é a de AGORA (a conta precisa estar paga, por este Pago).
 */
async function criarDocumento(trx: Banco, x: { quitadaId: number; pedidoId: number; eventoId: string | null }): Promise<boolean> {
  const p = (await sql<{ unidade_id: number }>`SELECT unidade_id FROM pedido WHERE id = ${x.pedidoId}`.execute(trx)).rows[0];
  if (!p) throw new Error(`Pedido ${x.pedidoId} não encontrado.`);
  const conta = await ultimoDaConta(trx, x.pedidoId);
  if (conta?.id !== x.quitadaId || conta.tipo !== "quitada") return false;
  const config = await configFiscalDaUnidade(trx, p.unidade_id);
  if (!config.emissaoLigada) return false;
  const venda = await vendaDoPedido(trx, x.pedidoId);
  if (!venda.quitada || venda.totalCentavos <= 0) return false;
  const doc = await ultimoDocumento(trx, x.pedidoId);
  if (doc && doc.situacao !== "cancelada" && doc.situacao !== "descartada") return false;
  let numeracao: { serie: number; numero: number } | null = null;
  if (config.numeracao === "sistema") {
    // Sem buraco nem repetição: uma nota numerada por vez na série (trava), o número na MESMA transação do documento
    // (se algo der errado, o número volta junto) e, no banco, (loja, série, número) único.
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`fiscal_numero:${p.unidade_id}:${config.serie}`}))`.execute(trx);
    const usado = await maiorNumeroDaSerie(trx, p.unidade_id, config.serie!);
    numeracao = { serie: config.serie!, numero: Math.max(usado ?? 0, config.ultimoNumero ?? 0) + 1 };
  }
  const sequencia = (doc?.sequencia ?? 0) + 1;
  const novo = (
    await sql<{ id: number }>`
      INSERT INTO fiscal_documento (unidade_id, pedido_id, sequencia, quitada_id, evento_id, referencia, numeracao, serie, numero, total_centavos, venda)
      VALUES (${p.unidade_id}, ${x.pedidoId}, ${sequencia}, ${x.quitadaId}, ${x.eventoId}::bigint, ${referenciaDaNota(await codigoDaInstalacao(trx), p.unidade_id, x.pedidoId, sequencia)},
        ${config.numeracao}, ${numeracao?.serie ?? null}, ${numeracao?.numero ?? null}, ${venda.totalCentavos}, ${JSON.stringify(soAVenda(venda))}::jsonb)
      RETURNING id`.execute(trx)
  ).rows[0]!;
  await evento(trx, novo.id, "pendente", { origem: "sistema" });
  return true;
}

/**
 * Só se descarta a nota que NÃO pode estar autorizada no emissor (revisões S5 e S5b): pendente ou rejeitada e com TODAS
 * as tentativas de emissão resolvidas. Uma tentativa está resolvida quando o próprio emissor a rejeitou (a resposta dela
 * foi "rejeitada"), ou quando uma consulta feita pelo menos 30 minutos depois dela disse "rejeitada" ou "não conheço"
 * (a tentativa perdida não chega mais). Sem tentativa nenhuma (nunca enviada, ou rejeitada aqui pelo cadastro fiscal),
 * pode. Uma tentativa sem resposta e sem essa consulta definitiva deixa a nota presa: ela pode chegar atrasada ao emissor.
 */
async function podeDescartar(trx: Banco, documentoId: number): Promise<boolean> {
  const x = (
    await sql<{ situacao: SituacaoDaNota; resolvida: boolean }>`
      SELECT s.situacao, NOT EXISTS (
        SELECT 1 FROM fiscal_envio e LEFT JOIN fiscal_resposta r ON r.envio_id = e.id
        WHERE e.documento_id = s.documento_id AND e.operacao = 'emitir' AND coalesce(r.resultado, '') <> 'rejeitada'
          AND NOT EXISTS (
            SELECT 1 FROM fiscal_envio c JOIN fiscal_resposta rc ON rc.envio_id = c.id
            WHERE c.documento_id = s.documento_id AND c.operacao = 'consultar' AND rc.resultado IN ('rejeitada', 'desconhecida')
              AND c.em >= e.em + make_interval(mins => ${CONSULTA_DEFINITIVA_MINUTOS}))
      ) AS resolvida
      FROM fiscal_documento_situacao s WHERE s.documento_id = ${documentoId}`.execute(trx)
  ).rows[0];
  return !!x && (x.situacao === "pendente" || x.situacao === "rejeitada") && x.resolvida;
}

/**
 * Minutos que faltam para poder descartar conferindo no portal (revisão Q3a): a última tentativa de emissão sem resposta
 * (nenhuma, "sem resposta" ou "processando") e com menos de 30 minutos ainda pode chegar ao emissor. 0: pode.
 */
async function minutosParaConferir(trx: Banco, documentoId: number): Promise<number> {
  const x = (
    await sql<{ faltam: number | null }>`
      SELECT ceil(extract(epoch FROM (e.em + make_interval(mins => ${CONSULTA_DEFINITIVA_MINUTOS})) - clock_timestamp()) / 60)::int AS faltam
      FROM fiscal_envio e LEFT JOIN fiscal_resposta r ON r.envio_id = e.id
      WHERE e.documento_id = ${documentoId} AND e.operacao = 'emitir' AND coalesce(r.resultado, 'sem_resposta') IN ('sem_resposta', 'processando')
        AND e.id = (SELECT max(id) FROM fiscal_envio WHERE documento_id = ${documentoId} AND operacao = 'emitir')`.execute(trx)
  ).rows[0];
  return Math.max(0, x?.faltam ?? 0);
}

/** Descarta uma nota nunca autorizada. Numeração do sistema: o número fica a inutilizar (a definir com o contador). */
async function descartar(trx: Banco, doc: Pick<UltimoDocumento, "id" | "numeracao" | "numero">, motivo: string, por: number | null): Promise<void> {
  await evento(trx, doc.id, "descartada", { origem: por === null ? "sistema" : "pessoa", por, motivo });
  if (doc.numeracao === "sistema" && doc.numero !== null && por === null)
    await alertaDaNota(trx, doc.id, "fiscal.descartada", (r) => `${r}: a nota número ${doc.numero} foi descartada sem ser autorizada (${motivo}). O número fica a inutilizar: a definir com o contador.`);
}

/**
 * Põe a nota do pedido de acordo com a conta de agora (com o pedido travado):
 * 1. nota que não pode estar autorizada no emissor (nunca enviada, ou rejeitada; `podeDescartar`) cujo Pago não é mais o
 *    último evento da conta (estorno, ou estorno e novo Pago): DESCARTADA, com o motivo; não vai ao emissor com valores
 *    velhos. A já enviada sem resposta definitiva fica: vai de novo com a mesma referência (e, autorizada, é cancelada);
 * 2. sem nota viva (nenhuma, cancelada ou descartada) e a conta paga por um Pago que ainda não tem nota: nasce a próxima
 *    nota, com a venda de agora.
 * Nota autorizada, enviando ou em contingência não muda sozinha (quem cuida do fiscal é avisado e cancela se precisar).
 */
async function conciliar(trx: Banco, pedidoId: number, eventoId: string | null = null): Promise<{ criado: boolean; descartado: boolean }> {
  const conta = await ultimoDaConta(trx, pedidoId);
  let doc = await ultimoDocumento(trx, pedidoId);
  let descartado = false;
  if (doc && (doc.situacao === "pendente" || doc.situacao === "rejeitada") && conta?.id !== doc.quitada_id && (await podeDescartar(trx, doc.id))) {
    await descartar(trx, doc, conta?.tipo === "reaberta" ? "A conta foi reaberta (estorno) antes de a nota ser autorizada." : "A conta foi paga de novo depois desta nota: vale o Pago de agora.", null);
    doc = { ...doc, situacao: "descartada" };
    descartado = true;
  }
  let criado = false;
  if (conta?.tipo === "quitada" && (!doc || ((doc.situacao === "cancelada" || doc.situacao === "descartada") && doc.quitada_id !== conta.id)))
    criado = await criarDocumento(trx, { quitadaId: conta.id, pedidoId, eventoId });
  return { criado, descartado };
}

/**
 * A mesma venda? (forma canônica: o jsonb guardado não mantém a ordem das chaves). O desconto de cada item só entra quando a
 * nota guardada o tem (as de antes do desconto por item não têm: compará-lo daria "outra venda" sem a venda mudar).
 */
const canonica = (v: VendaDaNota, porItem: boolean) =>
  JSON.stringify([
    v.itens.map((i) => [i.produtoId, i.quantidade, i.unitarioCentavos, i.totalCentavos, ...(porItem ? [i.descontoCentavos ?? 0] : [])]),
    v.descontoCentavos,
    porItem ? (v.descontoForaDosItensCentavos ?? 0) : null,
    v.descontoTipo,
    v.servicoCentavos,
    v.entregaCentavos ?? 0,
    v.totalCentavos,
    [...v.pagamentos].map((p) => [p.forma, p.valorCentavos]).sort(),
  ]);
const mesmaVenda = (agora: VendaDaNota, guardada: VendaDaNota) => {
  const porItem = guardada.itens.every((i) => i.descontoCentavos !== undefined);
  return canonica(agora, porItem) === canonica(guardada, porItem);
};

/**
 * Worker: trata os pedidos de nota da outbox (e as contas reabertas) dos últimos 30 dias, do mais antigo ao mais novo, um
 * por transação. Dois workers juntos: cada evento fica travado por quem o pegou (SKIP LOCKED) e reservado em
 * `outbox_tratado` na mesma transação; o pedido fica travado enquanto a nota é conciliada. Erro: tenta de novo depois de
 * 2, 4, 8, 16 s; no 5º, desiste e alerta. O evento com dados inválidos também conta tentativa: não fica para sempre na
 * frente da fila, segurando as outras notas.
 */
export async function tratarPedidosDeNota(db: Banco, opcoes: { limite?: number } = {}): Promise<{ criados: number; semEfeito: number; falhas: number; desistidos: number }> {
  const limite = Math.min(opcoes.limite ?? LOTE, LOTE);
  const r = { criados: 0, semEfeito: 0, falhas: 0, desistidos: 0 };
  const pular: string[] = [];
  for (let i = 0; i < limite; i++) {
    let ev = null as { id: string; tipo: string; contaEventoId: number; pedidoId: number; unidadeId: number } | null;
    let pego = null as EventoPego | null;
    let achou = false as boolean;
    try {
      await db.transaction().execute(async (trx) => {
        const e = (
          await sql<{ id: string; tipo: string; agregado_id: string; pedido_id: string | null; unidade_id: string | null }>`
            SELECT e.id::text AS id, e.tipo, e.agregado_id, e.dados ->> 'pedidoId' AS pedido_id, e.dados ->> 'unidadeId' AS unidade_id FROM outbox_evento e
            WHERE e.tipo IN ('fiscal.emissao_pedida', 'fiscal.conta_reaberta') AND e.agregado = 'pedido_conta_evento'
              AND e.criado_em > clock_timestamp() - make_interval(days => ${JANELA_DOS_PEDIDOS_DE_NOTA_DIAS})
              AND (SELECT 1 FROM outbox_tratado t WHERE t.consumidor = ${CONSUMIDOR} AND t.evento_id = e.id LIMIT 1) IS NULL
              AND NOT (e.id = ANY(${pular}::bigint[]))
              AND coalesce((SELECT max(f.em) + make_interval(secs => 2 ^ count(*)) FROM outbox_falha f
                            WHERE f.consumidor = ${CONSUMIDOR} AND f.evento_id = e.id), '-infinity') <= clock_timestamp()
            ORDER BY e.criado_em, e.id LIMIT 1
            FOR UPDATE OF e SKIP LOCKED`.execute(trx)
        ).rows[0];
        if (!e) return;
        achou = true;
        pego = { id: e.id, pedidoId: e.pedido_id, unidadeId: e.unidade_id };
        if (!/^\d{1,10}$/.test(e.agregado_id) || !/^\d{1,10}$/.test(e.pedido_id ?? "") || !/^\d{1,10}$/.test(e.unidade_id ?? "")) throw new Error(`Evento ${e.id} com dados inválidos.`);
        ev = { id: e.id, tipo: e.tipo, contaEventoId: Number(e.agregado_id), pedidoId: Number(e.pedido_id), unidadeId: Number(e.unidade_id) };
        // Reserva o evento: se outro worker já o tratou (entre a leitura e a trava), não faz nada.
        const reservado = await sql`INSERT INTO outbox_tratado (consumidor, evento_id, resultado) VALUES (${CONSUMIDOR}, ${e.id}::bigint, 'entregue')
          ON CONFLICT (consumidor, evento_id) DO NOTHING RETURNING evento_id`.execute(trx);
        if (reservado.rows.length === 0) return;
        await travarPedido(trx, ev.pedidoId);
        const doc = await ultimoDocumento(trx, ev.pedidoId);
        // Nota que não muda sozinha (enviando, autorizada, em contingência, cancelamento): avisa quem cuida do fiscal.
        const firme = doc && ["enviando", "autorizada", "contingencia", "cancelamento_pedido", "cancelamento_recusado"].includes(doc.situacao);
        // Pendente já enviada (ou rejeitada sem poder descartar): espera a resposta definitiva do emissor.
        const presa = !!doc && (doc.situacao === "pendente" || doc.situacao === "rejeitada") && !(await podeDescartar(trx, doc.id));
        if (doc && presa && doc.quitada_id !== ev.contaEventoId)
          await alertaDaNota(
            trx,
            doc.id,
            "fiscal.conta_mudou",
            (rot) =>
              `${rot}: a conta mudou (${ev!.tipo === "fiscal.conta_reaberta" ? "estorno" : "novo Pago"}) enquanto a nota anterior espera a resposta do emissor. Ela vai de novo com a mesma referência; se for autorizada, cancele. A nota do Pago de agora sai depois.`,
            { contaEventoId: ev.contaEventoId },
          );
        else if (ev.tipo === "fiscal.conta_reaberta") {
          if (doc && firme)
            await alertaDaNota(trx, doc.id, "fiscal.conta_reaberta", (rot) => `${rot}: a conta foi reaberta (estorno) depois de a nota ser pedida (situação: ${doc.situacao}). Se o pagamento não voltar igual, confira se a nota precisa ser cancelada.`);
        } else if (doc && firme && doc.quitada_id !== ev.contaEventoId) {
          const agora = await vendaDoPedido(trx, ev.pedidoId);
          if (agora.quitada && !mesmaVenda(agora, doc.venda))
            await alertaDaNota(
              trx,
              doc.id,
              "fiscal.conta_mudou",
              (rot) => `${rot}: a conta foi paga de novo com outra venda (${reais(agora.totalCentavos)}) e a nota pedida é de ${reais(doc.total_centavos)}. Cancele a nota: a certa sai sozinha do Pago de agora.`,
              { quitadaId: ev.contaEventoId },
            );
        }
        const c = await conciliar(trx, ev.pedidoId, ev.tipo === "fiscal.emissao_pedida" ? e.id : null);
        if (c.criado) r.criados++;
        else r.semEfeito++;
      });
    } catch (erro) {
      if (pego === null) throw erro; // nem achou o evento (banco fora?): o worker registra e tenta de novo
      r.falhas++;
      pular.push((pego as EventoPego).id);
      if (await registrarFalha(db, pego, erro)) r.desistidos++;
      continue;
    }
    if (!achou) break;
  }
  return r;
}

/** O evento como veio (o pedido e a unidade podem ser inválidos: só o texto). */
type EventoPego = { id: string; pedidoId: string | null; unidadeId: string | null };

async function registrarFalha(db: Banco, ev: EventoPego, erro: unknown): Promise<boolean> {
  const t = semSegredos(erro instanceof Error ? erro.message : String(erro)).slice(0, 500);
  return db.transaction().execute(async (trx) => {
    await sql`INSERT INTO outbox_falha (consumidor, evento_id, erro) VALUES (${CONSUMIDOR}, ${ev.id}::bigint, ${t})`.execute(trx);
    const n = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM outbox_falha WHERE consumidor = ${CONSUMIDOR} AND evento_id = ${ev.id}::bigint`.execute(trx)).rows[0]!.n;
    if (n < FALHAS_DO_FISCAL_NO_MAXIMO) return false;
    const desistiu = await sql`INSERT INTO outbox_tratado (consumidor, evento_id, resultado) VALUES (${CONSUMIDOR}, ${ev.id}::bigint, 'falhou')
      ON CONFLICT (consumidor, evento_id) DO NOTHING RETURNING evento_id`.execute(trx);
    if (desistiu.rows.length === 0) return false;
    // Só com o pedido e a unidade de verdade o alerta vai a quem cuida do fiscal na loja; senão, à operação.
    const p = (await sql<{ pedido: number; unidade: number }>`SELECT id AS pedido, unidade_id AS unidade FROM pedido WHERE id::text = ${ev.pedidoId} AND unidade_id::text = ${ev.unidadeId}`.execute(trx)).rows[0];
    if (!p) {
      await alertarOperacaoAvulsa(trx, {
        tipo: "operacao.evento_invalido",
        prioridade: "urgente",
        texto: `Uma nota fiscal não foi criada: o registro interno ${ev.id} veio com dados inválidos. Chame o suporte.`,
        dados: { eventoId: ev.id },
      });
      return true;
    }
    await criarAlerta(trx, {
      unidadeId: p.unidade,
      paraCargos: CARGOS_DO_FISCAL,
      tipo: "fiscal.falhou",
      prioridade: "urgente",
      texto: `A nota do pedido ${p.pedido} não foi criada (${FALHAS_DO_FISCAL_NO_MAXIMO} tentativas com erro). Chame o suporte.`,
      dados: { eventoId: ev.id, pedidoId: p.pedido },
    });
    return true;
  });
}

// ---------------------------------------------------------------- worker: conversar com o emissor

/** Uma chamada do worker ao emissor (para quem troca o relógio do limite saber de qual se trata). */
export type ChamadaAoEmissor = { operacao: "emitir" | "consultar" | "cancelar"; referencia: string };
type Opcoes = {
  limite?: number;
  limiteMs?: number;
  /**
   * Só para testes: no lugar do relógio, o limite da chamada estoura quando esta promessa termina. Assim o resultado não
   * depende da velocidade da máquina (o relógio de verdade, numa máquina carregada, estoura antes de o emissor responder).
   * Sem isto (o worker de sempre): o relógio, com `limiteMs` (padrão LIMITE_DO_EMISSOR_MS).
   * Em servidor é IGNORADO e vale o relógio (limitePorSinalPermitido): nem por engano o worker de produção usa isto.
   */
  limiteEsgotado?: (chamada: ChamadaAoEmissor) => Promise<unknown>;
  esperaSegundos?: number;
  perdidoSegundos?: number;
  /** O worker está encerrando: a volta para entre uma nota e outra, antes de pegar a seguinte (ela fica como está). */
  parar?: () => boolean;
};
type Chamada<T> = { ok: true; valor: T; ms: number } | { ok: false; erro: string; ms: number };

/**
 * O limite por sinal (`limiteEsgotado`, só de testes) vale aqui? Não em servidor nenhum: ERP_AMBIENTE=producao (que a
 * produção é obrigada a declarar, infra/conferir-sem-simulador.sh) ou NODE_ENV=production (o padrão da imagem do
 * servidor, infra/homologacao/Dockerfile: produção, homologação e treino). Lá ele é ignorado, sem erro, e o worker segue
 * com o relógio de sempre (LIMITE_DO_EMISSOR_MS). Nos testes (vitest: NODE_ENV=test; tela: tsx, sem nenhum dos dois) vale.
 */
export function limitePorSinalPermitido(env: Partial<Record<"NODE_ENV" | "ERP_AMBIENTE", string>> = process.env): boolean {
  return env.ERP_AMBIENTE !== "producao" && env.NODE_ENV !== "production";
}

/** Chama o emissor com limite de tempo. Erro, demora ou resposta inválida: "sem resposta" (desconhecida). */
async function comLimite<T extends RespostaDoEmissor | RespostaDoCancelamento>(fazer: () => Promise<T>, opcoes: Opcoes, chamada: ChamadaAoEmissor): Promise<Chamada<T>> {
  const ms = opcoes.limiteMs ?? LIMITE_DO_EMISSOR_MS;
  const sinal = opcoes.limiteEsgotado && limitePorSinalPermitido() ? opcoes.limiteEsgotado : undefined;
  const inicio = Date.now();
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const p = Promise.resolve().then(fazer);
  p.catch(() => undefined); // a chamada que passou do limite pode terminar depois: sem erro solto
  const naoRespondeu = () => new Error(`O emissor não respondeu em ${ms / 1000} s.`);
  const limite = sinal
    ? sinal(chamada).then(() => Promise.reject(naoRespondeu()))
    : new Promise<never>((_, nao) => (relogio = setTimeout(() => nao(naoRespondeu()), ms)));
  limite.catch(() => undefined); // o limite que estoura depois da resposta: sem erro solto
  try {
    const valor = await Promise.race([p, limite]);
    const ruim = respostaInvalida(valor);
    if (ruim) return { ok: false, erro: `Resposta inválida do emissor: ${ruim}.`, ms: Date.now() - inicio };
    return { ok: true, valor, ms: Date.now() - inicio };
  } catch (e) {
    return { ok: false, erro: semSegredos(e instanceof Error ? e.message : String(e)).slice(0, 300), ms: Date.now() - inicio };
  } finally {
    clearTimeout(relogio);
  }
}

/** A resposta do emissor, gravada SEM segredo (o detalhe pode trazer endereço com token, cabeçalho ou credencial). */
async function resposta(trx: Banco, envioId: string, resultado: string, detalhe: string | null, ms: number) {
  await sql`INSERT INTO fiscal_resposta (envio_id, resultado, detalhe, duracao_ms) VALUES (${envioId}::bigint, ${resultado}, ${texto(detalhe)}, ${Math.max(0, Math.round(ms))})`.execute(trx);
}

type Contagem = { autorizadas: number; rejeitadas: number; contingencia: number; semResposta: number; repetidas: number; voltaram: number; canceladas: number; recusados: number; descartadas: number };
const contagemVazia = (): Contagem => ({ autorizadas: 0, rejeitadas: 0, contingencia: 0, semResposta: 0, repetidas: 0, voltaram: 0, canceladas: 0, recusados: 0, descartadas: 0 });

/** Trava o pedido do documento e depois a linha do documento (a ordem de sempre). */
async function travarDocumento(trx: Banco, documentoId: number): Promise<{ pedido_id: number; quitada_id: number; numeracao: Numeracao; serie: number | null; numero: number | null }> {
  const d = (await sql<{ pedido_id: number }>`SELECT pedido_id FROM fiscal_documento WHERE id = ${documentoId}`.execute(trx)).rows[0]!;
  await travarPedido(trx, d.pedido_id);
  return (
    await sql<{ pedido_id: number; quitada_id: number; numeracao: Numeracao; serie: number | null; numero: number | null }>`
      SELECT pedido_id, quitada_id, numeracao, serie, numero FROM fiscal_documento WHERE id = ${documentoId} FOR UPDATE`.execute(trx)
  ).rows[0]!;
}

/** Grava a resposta de emitir ou consultar, com o pedido e o documento travados, conferindo a situação de agora. */
async function registrarEmissao(db: Banco, documentoId: number, envioId: string, ch: Chamada<RespostaDoEmissor>, c: Contagem, deConsulta = false): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const d = await travarDocumento(trx, documentoId);
    const agora = await situacaoAtual(trx, documentoId);
    if (!ch.ok) {
      await resposta(trx, envioId, "sem_resposta", ch.erro, ch.ms);
      c.semResposta++;
      return;
    }
    const v = ch.valor;
    // Vale o que o emissor diz para a nota que espera resposta; na consulta, também para a pendente ou rejeitada já
    // enviada (a tentativa antiga pode ter chegado atrasada).
    const aberta = agora === "enviando" || agora === "contingencia" || (deConsulta && (agora === "pendente" || agora === "rejeitada"));
    const conta = await ultimoDaConta(trx, d.pedido_id);
    switch (v.situacao) {
      case "autorizada": {
        if (!aberta) {
          // Resposta duplicada: a nota já foi tratada (autorizada uma vez só; o banco também garante).
          await resposta(trx, envioId, "repetida", `A nota já estava ${agora}.`, ch.ms);
          c.repetidas++;
          // Descartada aqui (conferida no portal) e autorizada lá: alerta próprio, uma vez por nota.
          if (agora === "descartada" && !(await sql`SELECT 1 FROM aviso WHERE tipo = 'fiscal.descartada_autorizada' AND dados ->> 'documentoId' = ${String(documentoId)} LIMIT 1`.execute(trx)).rows.length) {
            const ref = (await sql<{ referencia: string }>`SELECT referencia FROM fiscal_documento WHERE id = ${documentoId}`.execute(trx)).rows[0]!.referencia;
            await alertaDaNota(
              trx,
              documentoId,
              "fiscal.descartada_autorizada",
              (r) => `${r}: a nota descartada ${ref} (número ${v.numero}, série ${v.serie}) foi autorizada pelo emissor. Cancele uma das duas notas do pedido (no portal do emissor ou aqui).`,
            );
          }
          return;
        }
        // A nota existe no emissor: a autorização é gravada como ele devolveu. Numeração do sistema com outro número ou
        // outra série: nada em silêncio (alerta e o detalhe na resposta), porque a sequência pode ter buraco ou repetição.
        const diferente = d.numeracao === "sistema" && (v.numero !== d.numero || v.serie !== d.serie);
        // Hora da autorização muito à frente do relógio do servidor: não vale (o prazo contaria errado); vale a gravada.
        const noFuturo = !!v.autorizadaEm && v.autorizadaEm.getTime() > Date.now() + HORA_DO_EMISSOR_A_FRENTE_MS;
        await evento(trx, documentoId, "autorizada", { origem: "provedor", autorizacao: { ...v, autorizadaEm: noFuturo ? null : (v.autorizadaEm ?? null) } });
        if (noFuturo)
          await alertaDaNota(
            trx,
            documentoId,
            "fiscal.hora_do_emissor",
            (r) => `${r}: o emissor informou a autorização para ${v.autorizadaEm!.toISOString()}, à frente do relógio do servidor. O prazo de cancelamento conta da hora gravada aqui. Confira o relógio com o emissor.`,
          );
        if (conta?.id !== d.quitada_id)
          await alertaDaNota(trx, documentoId, "fiscal.conta_mudou", (r) =>
            conta?.tipo === "reaberta"
              ? `${r}: nota autorizada de conta estornada. Cancele no portal do emissor ou aqui (Notas fiscais).`
              : `${r}: a nota foi autorizada, mas a conta mudou depois dela (novo Pago). Cancele no portal do emissor ou aqui: a certa sai sozinha do Pago de agora.`,
          );
        await resposta(trx, envioId, v.repetida ? "repetida" : "autorizada", diferente ? `O emissor autorizou com a série ${v.serie} e o número ${v.numero}; o sistema deu a série ${d.serie} e o número ${d.numero}.` : null, ch.ms);
        if (diferente)
          await alertaDaNota(
            trx,
            documentoId,
            "fiscal.numero_diferente",
            (r) => `${r}: o emissor autorizou a nota com o número ${v.numero} (série ${v.serie}), mas o sistema deu o número ${d.numero} (série ${d.serie}). Pode haver números a inutilizar: confira a numeração com o emissor e o contador.`,
          );
        c.autorizadas++;
        return;
      }
      case "rejeitada":
        await resposta(trx, envioId, "rejeitada", `${v.codigo}: ${v.motivo}`, ch.ms);
        if (!aberta) return;
        if (agora === "rejeitada") {
          // A consulta confirmou a rejeição: com a conta mudada, a nota pode sair (se todas as tentativas resolveram).
          if ((await conciliar(trx, d.pedido_id)).descartado) c.descartadas++;
          return;
        }
        await evento(trx, documentoId, "rejeitada", { origem: "provedor", codigo: v.codigo, motivo: v.motivo });
        c.rejeitadas++;
        // A conta mudou enquanto a nota ia (estorno, novo Pago): descarta e, se a conta está paga, nasce a certa.
        if ((await conciliar(trx, d.pedido_id)).descartado) {
          c.descartadas++;
          return;
        }
        await alertaDaNota(trx, documentoId, "fiscal.rejeitada", (r) => `${r}: a nota foi rejeitada (${texto(v.codigo, 40)}: ${texto(v.motivo, 300)}). Corrija e reenvie em Notas fiscais.`);
        return;
      case "contingencia":
        await resposta(trx, envioId, "contingencia", v.motivo, ch.ms);
        if (aberta && agora !== "contingencia") await evento(trx, documentoId, "contingencia", { origem: "provedor", motivo: v.motivo });
        c.contingencia++;
        return;
      case "processando":
        await resposta(trx, envioId, "processando", null, ch.ms);
        c.semResposta++;
        return;
      case "desconhecida":
        await resposta(trx, envioId, "desconhecida", null, ch.ms);
        // O emissor não recebeu: volta a pendente e vai de novo, com a MESMA referência (o envio confere a conta antes).
        if (agora === "enviando") {
          await evento(trx, documentoId, "pendente", { origem: "sistema", motivo: "O emissor não tinha recebido a nota: ela vai de novo, com a mesma referência." });
          c.voltaram++;
        }
        // Conta mudada: "não conheço" 30 minutos depois da última tentativa resolve a nota (ela é descartada).
        if (conta?.id !== d.quitada_id && (await conciliar(trx, d.pedido_id)).descartado) c.descartadas++;
        return;
      case "cancelada":
        await resposta(trx, envioId, "cancelada", null, ch.ms);
        if (agora === "cancelamento_pedido") {
          await evento(trx, documentoId, "cancelada", { origem: "provedor", protocolo: v.protocolo });
          await conciliar(trx, d.pedido_id);
          c.canceladas++;
        }
        return;
    }
  });
}

function nomeDoEmissor(emissor: EmissorFiscal): string {
  return /^[a-z][a-z0-9_]{1,29}$/.test(emissor.nome) ? emissor.nome : "desconhecido";
}

/** Monta a nota para emitir: a venda guardada e o cadastro fiscal de cada produto AGORA (o que falta vira rejeição local). */
async function montarNota(trx: Banco, documentoId: number): Promise<{ nota: NotaParaEmitir } | { falta: string[] }> {
  const d = (
    await sql<{ unidade_id: number; referencia: string; serie: number | null; numero: number | null; venda: VendaDaNota }>`
      SELECT unidade_id, referencia, serie, numero, venda FROM fiscal_documento WHERE id = ${documentoId}`.execute(trx)
  ).rows[0]!;
  const config = await configFiscalDaUnidade(trx, d.unidade_id);
  const ids = [...new Set(d.venda.itens.map((i) => i.produtoId))];
  const fiscais = new Map(
    (
      await sql<FiscalDoProduto & { produto_id: number }>`
        SELECT DISTINCT ON (produto_id) produto_id, ncm, cfop, cst, origem FROM produto_fiscal WHERE produto_id = ANY(${ids}::int[]) ORDER BY produto_id, id DESC`.execute(trx)
    ).rows.map((f) => [f.produto_id, f] as const),
  );
  const falta: string[] = [];
  for (const i of d.venda.itens) {
    const f = faltaNoFiscal(fiscais.get(i.produtoId) ?? null);
    const frase = textoDoQueFalta(i.produto, f);
    if (f.length > 0 && !falta.includes(frase)) falta.push(frase);
  }
  if (falta.length > 0) return { falta };
  // A nota guardada antes do desconto por item (sem `descontoCentavos` nos itens): o desconto dela repartido pela conta
  // inteira, na mesma regra (centavos inteiros; o resto nos primeiros itens). As de agora levam o de cada item, do Pago.
  const antiga = d.venda.itens.some((i) => i.descontoCentavos === undefined);
  const repartido = antiga
    ? descontoNosItens(
        d.venda.itens.map((i, k) => ({ itemId: k + 1, totalCentavos: i.totalCentavos })),
        [{ centavos: d.venda.descontoCentavos, itens: null }],
      )
    : null;
  return {
    nota: {
      referencia: d.referencia,
      ambiente: "homologacao",
      regime: config.regime,
      numeracao: d.serie !== null && d.numero !== null ? { serie: d.serie, numero: d.numero } : null,
      itens: d.venda.itens.map((i, k) => {
        const f = fiscais.get(i.produtoId)!;
        return {
          produtoId: i.produtoId,
          descricao: i.produto,
          quantidade: i.quantidade,
          unitarioCentavos: i.unitarioCentavos,
          totalCentavos: i.totalCentavos,
          descontoCentavos: repartido ? repartido.porItem.get(k + 1)! : i.descontoCentavos!,
          ncm: f.ncm!,
          cfop: f.cfop!,
          cst: f.cst!,
          origem: f.origem!,
        };
      }),
      itensCentavos: d.venda.itensCentavos,
      descontoCentavos: d.venda.descontoCentavos,
      descontoTipo: d.venda.descontoTipo,
      descontoForaDosItensCentavos: repartido ? repartido.foraDosItensCentavos : (d.venda.descontoForaDosItensCentavos ?? 0),
      servicoCentavos: d.venda.servicoCentavos,
      entregaCentavos: d.venda.entregaCentavos ?? 0,
      totalCentavos: d.venda.totalCentavos,
      pagamentos: d.venda.pagamentos,
    },
  };
}

/**
 * Worker: envia as notas pendentes. Para cada uma, numa transação curta, com o pedido e o documento travados (dois
 * workers: um só pega), confere a situação de novo e confere que **o Pago da nota ainda é o último evento da conta**
 * (estornada ou paga de novo: a nota é descartada e, se a conta está paga, nasce a certa; valores velhos nunca vão ao
 * emissor). Monta a nota (cadastro fiscal faltando: rejeição local, sem chamar o emissor) e grava "enviando" e o pedido
 * ao emissor. Depois chama o emissor FORA da transação, com limite de tempo, e grava a resposta.
 */
export async function enviarNotasPendentes(db: Banco, emissor: EmissorFiscal, opcoes: Opcoes = {}): Promise<Contagem> {
  const c = contagemVazia();
  const limite = Math.min(opcoes.limite ?? LOTE, LOTE);
  const provedor = nomeDoEmissor(emissor);
  const pular: number[] = [];
  // Revisão das filas (PR 461): a nota pulada (a conta mudou e ela já foi enviada sem resposta definitiva: só a consulta a
  // resolve, o que pode levar 30 minutos ou mais; ou outro worker com o pedido) NÃO gasta a vez de uma nota que pode sair.
  // Antes cada pulo contava no `limite`: com `limite` notas assim, as mais antigas, nenhuma nota nova era enviada. O pulo
  // tem o seu próprio teto (cada nota é pulada no máximo uma vez por volta, então a volta sempre termina).
  for (let i = 0, pulos = 0; i < limite && pulos < PULOS_POR_VOLTA_NO_MAXIMO; ) {
    if (opcoes.parar?.()) break;
    const pego = await db.transaction().execute(async (trx) => {
      const cand = (
        await sql<{ id: number; pedido_id: number }>`
          SELECT d.id, d.pedido_id FROM fiscal_documento d JOIN fiscal_documento_situacao s ON s.documento_id = d.id
          WHERE s.situacao = 'pendente' AND NOT (d.id = ANY(${pular}::int[]))
          ORDER BY d.id LIMIT 1`.execute(trx)
      ).rows[0];
      if (!cand) return null;
      // Outro worker com este pedido: pula (sem esperar).
      if (!(await tentarTravarPedido(trx, cand.pedido_id))) return { tipo: "pular" as const, documentoId: cand.id };
      const d = (await sql<{ quitada_id: number }>`SELECT quitada_id FROM fiscal_documento WHERE id = ${cand.id} FOR UPDATE`.execute(trx)).rows[0]!;
      // Confere de novo depois da trava (outro worker pode ter acabado de pegar).
      if ((await situacaoAtual(trx, cand.id)) !== "pendente") return { tipo: "pular" as const, documentoId: cand.id };
      if ((await ultimoDaConta(trx, cand.pedido_id))?.id !== d.quitada_id && (await podeDescartar(trx, cand.id))) {
        await conciliar(trx, cand.pedido_id);
        return { tipo: "descartada" as const, documentoId: cand.id };
      }
      // A conta mudou (estorno ou novo Pago) e a nota já foi enviada sem resposta definitiva: NÃO emite de novo (seria a
      // nota de uma conta que não está mais paga assim). Só a consulta (consultarNotasEmAberto) até a resposta definitiva.
      if ((await ultimoDaConta(trx, cand.pedido_id))?.id !== d.quitada_id) return { tipo: "pular" as const, documentoId: cand.id };
      const m = await montarNota(trx, cand.id);
      if ("falta" in m) {
        const motivo = m.falta.join(" ");
        await evento(trx, cand.id, "rejeitada", { origem: "local", codigo: "cadastro_fiscal", motivo });
        await alertaDaNota(trx, cand.id, "fiscal.rejeitada", (r) => `${r}: a nota não foi enviada. ${motivo} Corrija no cadastro do produto e reenvie em Notas fiscais.`);
        return { tipo: "local" as const, documentoId: cand.id };
      }
      await evento(trx, cand.id, "enviando", { origem: "sistema" });
      const envio = (
        await sql<{ id: string }>`INSERT INTO fiscal_envio (documento_id, operacao, provedor, conteudo) VALUES (${cand.id}, 'emitir', ${provedor}, ${JSON.stringify(m.nota)}::jsonb) RETURNING id::text AS id`.execute(trx)
      ).rows[0]!;
      return { tipo: "enviar" as const, documentoId: cand.id, envioId: envio.id, nota: m.nota };
    });
    if (pego === null) break;
    if (pego.tipo === "pular") {
      pular.push(pego.documentoId);
      pulos++;
      continue;
    }
    i++;
    if (pego.tipo === "descartada") {
      c.descartadas++;
      continue;
    }
    if (pego.tipo === "local") {
      c.rejeitadas++;
      continue;
    }
    const ch = await comLimite(() => emissor.emitir(pego.nota), opcoes, { operacao: "emitir", referencia: pego.nota.referencia });
    await registrarEmissao(db, pego.documentoId, pego.envioId, ch, c);
  }
  return c;
}

/**
 * Worker: consulta o emissor sobre as notas com resposta desconhecida (sem resposta, processando, queda no meio) e as
 * em contingência. Nunca reenvia às cegas: a consulta diz se a nota foi autorizada, rejeitada ou se o emissor nem a
 * recebeu (aí volta a pendente e vai de novo, com a mesma referência). Cada nota no máximo a cada `esperaSegundos`.
 */
export async function consultarNotasEmAberto(db: Banco, emissor: EmissorFiscal, opcoes: Opcoes = {}): Promise<Contagem> {
  const c = contagemVazia();
  const limite = Math.min(opcoes.limite ?? LOTE, LOTE);
  const espera = opcoes.esperaSegundos ?? ESPERA_PARA_CONSULTAR_SEGUNDOS;
  const perdido = opcoes.perdidoSegundos ?? ENVIO_PERDIDO_SEGUNDOS;
  const provedor = nomeDoEmissor(emissor);
  const pular: number[] = [];
  // Enviando ou em contingência; a pendente ou rejeitada JÁ ENVIADA cuja conta mudou (estorno ou novo Pago): essa não
  // é emitida de novo, só consultada até a resposta definitiva (revisão S5c); e a DESCARTADA conferida no portal, por
  // 24 horas, a cada 10 minutos, até o emissor dizer que a autorizou (alerta fiscal.descartada_autorizada; revisão Q3b).
  const precisa = (trx: Banco, docId: number | null) => sql<{ id: number; pedido_id: number; referencia: string; situacao: SituacaoDaNota }>`
    SELECT d.id, d.pedido_id, d.referencia, s.situacao FROM fiscal_documento d JOIN fiscal_documento_situacao s ON s.documento_id = d.id
    CROSS JOIN LATERAL (SELECT e.em, r.em AS respondido_em FROM fiscal_envio e LEFT JOIN fiscal_resposta r ON r.envio_id = e.id
                        WHERE e.documento_id = d.id ORDER BY e.id DESC LIMIT 1) u
    JOIN fiscal_documento_evento ult ON ult.id = s.evento_id
    WHERE (((s.situacao IN ('enviando', 'contingencia')
             OR (s.situacao IN ('pendente', 'rejeitada')
                 AND (SELECT x.id FROM pedido_conta_evento x WHERE x.pedido_id = d.pedido_id ORDER BY x.id DESC LIMIT 1) IS DISTINCT FROM d.quitada_id
                 AND EXISTS (SELECT 1 FROM fiscal_envio t WHERE t.documento_id = d.id AND t.operacao = 'emitir')))
            AND ((u.respondido_em IS NULL AND u.em <= clock_timestamp() - make_interval(secs => ${perdido}))
                 OR u.respondido_em <= clock_timestamp() - make_interval(secs => ${espera})))
        OR (s.situacao = 'descartada' AND ult.conferido_no_portal
            AND ult.em > clock_timestamp() - make_interval(hours => ${DESCARTADA_CONSULTADA_HORAS})
            AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'fiscal.descartada_autorizada' AND a.dados ->> 'documentoId' = d.id::text)
            AND coalesce(u.respondido_em, u.em) <= clock_timestamp() - make_interval(mins => ${DESCARTADA_CONSULTA_A_CADA_MINUTOS})))
      AND ${docId === null ? sql`NOT (d.id = ANY(${pular}::int[]))` : sql`d.id = ${docId}`}
    -- A conversa com o emissor mais antiga primeiro (revisão das filas, PR 461): a nota consultada agora vai para o fim da
    -- fila. Antes era a de menor número: com o emissor lento ou falhando, as primeiras do lote voltavam toda volta e as
    -- outras (inclusive a contingência que já foi transmitida) nunca eram consultadas.
    ORDER BY coalesce(u.respondido_em, u.em), d.id LIMIT 1`.execute(trx);
  for (let i = 0; i < limite; i++) {
    if (opcoes.parar?.()) break;
    const pego = await db.transaction().execute(async (trx) => {
      const cand = (await precisa(trx, null)).rows[0];
      if (!cand) return null;
      if (!(await tentarTravarPedido(trx, cand.pedido_id))) return { tipo: "pular" as const, documentoId: cand.id };
      await sql`SELECT 1 FROM fiscal_documento WHERE id = ${cand.id} FOR UPDATE`.execute(trx);
      // Confere de novo depois da trava.
      if (!(await precisa(trx, cand.id)).rows[0]) return { tipo: "pular" as const, documentoId: cand.id };
      // Todas as tentativas já resolvidas: a nota sai (descartada) sem perguntar de novo.
      if ((cand.situacao === "pendente" || cand.situacao === "rejeitada") && (await podeDescartar(trx, cand.id))) {
        await conciliar(trx, cand.pedido_id);
        return { tipo: "conciliada" as const, documentoId: cand.id };
      }
      const envio = (await sql<{ id: string }>`INSERT INTO fiscal_envio (documento_id, operacao, provedor) VALUES (${cand.id}, 'consultar', ${provedor}) RETURNING id::text AS id`.execute(trx)).rows[0]!;
      return { tipo: "consultar" as const, documentoId: cand.id, envioId: envio.id, referencia: cand.referencia };
    });
    if (pego === null) break;
    if (pego.tipo === "pular" || pego.tipo === "conciliada") {
      if (pego.tipo === "conciliada") c.descartadas++;
      pular.push(pego.documentoId);
      continue;
    }
    pular.push(pego.documentoId);
    const ch = await comLimite(() => emissor.consultar(pego.referencia), opcoes, { operacao: "consultar", referencia: pego.referencia });
    await registrarEmissao(db, pego.documentoId, pego.envioId, ch, c, true);
  }
  return c;
}

/**
 * Worker: nota pendente ou enviando com tentativas de emissão SEM resposta definitiva (as rejeitadas pelo emissor não
 * contam) cuja primeira foi há mais de 10 minutos, ou com 3 ou mais delas: alerta "sem resposta do emissor" para quem
 * cuida do fiscal, repetido a cada hora enquanto durar (o ciclo "não conheço / vai de novo" não zera a conta: ela vem da
 * primeira tentativa). As notas já avisadas na última hora saem da busca: com mais notas presas que o lote, todas acabam
 * avisadas nas voltas seguintes. Hipótese da 0048.
 */
export async function alertarNotasSemResposta(db: Banco, opcoes: { limite?: number } = {}): Promise<number> {
  const docs = (
    await sql<{ id: number; tentativas: number; minutos: number }>`
      SELECT d.id, count(e.id)::int AS tentativas, floor(extract(epoch FROM clock_timestamp() - min(e.em)) / 60)::int AS minutos
      FROM fiscal_documento d JOIN fiscal_documento_situacao s ON s.documento_id = d.id
      JOIN fiscal_envio e ON e.documento_id = d.id AND e.operacao = 'emitir'
      LEFT JOIN fiscal_resposta r ON r.envio_id = e.id
      WHERE s.situacao IN ('pendente', 'enviando') AND coalesce(r.resultado, '') <> 'rejeitada'
        AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'fiscal.sem_resposta' AND a.dados ->> 'documentoId' = d.id::text
                          AND a.criado_em > now() - make_interval(mins => ${SEM_RESPOSTA_REPETE_MINUTOS}))
      GROUP BY d.id
      HAVING min(e.em) <= clock_timestamp() - make_interval(mins => ${SEM_RESPOSTA_ALERTA_MINUTOS}) OR count(e.id) >= ${SEM_RESPOSTA_ALERTA_TENTATIVAS}
      ORDER BY d.id LIMIT ${Math.min(opcoes.limite ?? LOTE, LOTE)}`.execute(db)
  ).rows;
  let n = 0;
  for (const x of docs)
    await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`fiscal_sem_resposta:${x.id}`}))`.execute(trx);
      const recente = await sql`SELECT 1 FROM aviso WHERE tipo = 'fiscal.sem_resposta' AND dados ->> 'documentoId' = ${String(x.id)}
        AND criado_em > now() - make_interval(mins => ${SEM_RESPOSTA_REPETE_MINUTOS}) LIMIT 1`.execute(trx);
      if (recente.rows.length) return;
      await alertaDaNota(
        trx,
        x.id,
        "fiscal.sem_resposta",
        (r) =>
          `${r}: sem resposta definitiva do emissor há ${x.minutos} minutos (${x.tentativas} ${x.tentativas === 1 ? "tentativa" : "tentativas"} sem resposta). O sistema continua tentando. Se demorar, confira no portal do emissor; os sócios podem descartar a nota depois de conferir lá.`,
      );
      n++;
    });
  return n;
}

/**
 * Worker: pede ao emissor o cancelamento das notas com "cancelamento pedido". A porta exige que cancelar de novo a
 * mesma referência devolva o mesmo cancelamento, então sem resposta é seguro tentar de novo (depois da espera). Nota
 * cancelada com a conta paga de novo: a nota certa nasce do Pago de agora (conciliar).
 */
export async function cancelarNotasPedidas(db: Banco, emissor: EmissorFiscal, opcoes: Opcoes = {}): Promise<Contagem> {
  const c = contagemVazia();
  const limite = Math.min(opcoes.limite ?? LOTE, LOTE);
  const espera = opcoes.esperaSegundos ?? ESPERA_PARA_CONSULTAR_SEGUNDOS;
  const perdido = opcoes.perdidoSegundos ?? ENVIO_PERDIDO_SEGUNDOS;
  const provedor = nomeDoEmissor(emissor);
  const pular: number[] = [];
  const precisa = (trx: Banco, docId: number | null) => sql<{ id: number; pedido_id: number; motivo: string; referencia: string }>`
    SELECT d.id, d.pedido_id, ev.motivo, d.referencia FROM fiscal_documento d JOIN fiscal_documento_situacao s ON s.documento_id = d.id
    JOIN fiscal_documento_evento ev ON ev.id = s.evento_id
    LEFT JOIN LATERAL (SELECT e.em, r.em AS respondido_em FROM fiscal_envio e LEFT JOIN fiscal_resposta r ON r.envio_id = e.id
                       WHERE e.documento_id = d.id ORDER BY e.id DESC LIMIT 1) u ON true
    WHERE s.situacao = 'cancelamento_pedido'
      AND (u.em IS NULL OR u.em < s.desde
           OR (u.respondido_em IS NULL AND u.em <= clock_timestamp() - make_interval(secs => ${perdido}))
           OR u.respondido_em <= clock_timestamp() - make_interval(secs => ${espera}))
      AND ${docId === null ? sql`NOT (d.id = ANY(${pular}::int[]))` : sql`d.id = ${docId}`}
    -- O pedido de cancelamento novo primeiro (nunca enviado, ou enviado antes deste pedido); depois, a conversa com o emissor
    -- mais antiga (revisão das filas, PR 461): o cancelamento sem resposta vai para o fim da fila e não segura os outros.
    ORDER BY CASE WHEN u.em IS NULL OR u.em < s.desde THEN 0 ELSE 1 END, coalesce(u.respondido_em, u.em), d.id LIMIT 1`.execute(trx);
  for (let i = 0; i < limite; i++) {
    if (opcoes.parar?.()) break;
    const pego = await db.transaction().execute(async (trx) => {
      const cand = (await precisa(trx, null)).rows[0];
      if (!cand) return null;
      if (!(await tentarTravarPedido(trx, cand.pedido_id))) return { tipo: "pular" as const, documentoId: cand.id };
      await sql`SELECT 1 FROM fiscal_documento WHERE id = ${cand.id} FOR UPDATE`.execute(trx);
      const agora = (await precisa(trx, cand.id)).rows[0];
      if (!agora) return { tipo: "pular" as const, documentoId: cand.id };
      const envio = (await sql<{ id: string }>`INSERT INTO fiscal_envio (documento_id, operacao, provedor) VALUES (${agora.id}, 'cancelar', ${provedor}) RETURNING id::text AS id`.execute(trx)).rows[0]!;
      return { tipo: "cancelar" as const, documentoId: agora.id, envioId: envio.id, referencia: agora.referencia, motivo: agora.motivo };
    });
    if (pego === null) break;
    if (pego.tipo === "pular") {
      pular.push(pego.documentoId);
      continue;
    }
    pular.push(pego.documentoId);
    const ch = await comLimite(() => emissor.cancelar({ referencia: pego.referencia, motivo: pego.motivo }), opcoes, { operacao: "cancelar", referencia: pego.referencia });
    await db.transaction().execute(async (trx) => {
      const d = await travarDocumento(trx, pego.documentoId);
      const agora = await situacaoAtual(trx, pego.documentoId);
      if (!ch.ok) {
        await resposta(trx, pego.envioId, "sem_resposta", ch.erro, ch.ms);
        c.semResposta++;
        return;
      }
      const v = ch.valor;
      if (v.situacao === "cancelada") {
        await resposta(trx, pego.envioId, "cancelada", null, ch.ms);
        if (agora === "cancelamento_pedido") {
          await evento(trx, pego.documentoId, "cancelada", { origem: "provedor", protocolo: v.protocolo });
          await conciliar(trx, d.pedido_id);
          c.canceladas++;
        } else c.repetidas++;
        return;
      }
      await resposta(trx, pego.envioId, "cancelamento_recusado", `${v.codigo}: ${v.motivo}`, ch.ms);
      if (agora !== "cancelamento_pedido") return;
      await evento(trx, pego.documentoId, "cancelamento_recusado", { origem: "provedor", codigo: v.codigo, motivo: v.motivo });
      await alertaDaNota(trx, pego.documentoId, "fiscal.cancelamento_recusado", (r) => `${r}: o emissor recusou o cancelamento da nota (${texto(v.codigo, 40)}: ${texto(v.motivo, 300)}). A nota continua valendo.`);
      c.recusados++;
    });
  }
  return c;
}

/** Uma volta do worker: pedidos de nota da outbox, envio, consulta e cancelamento. Sem emissor: só cria os documentos. */
export async function rodarFiscal(db: Banco, emissor: EmissorFiscal | null, opcoes: Opcoes = {}) {
  const pedidos = await tratarPedidosDeNota(db);
  if (!emissor) return { pedidos, envio: contagemVazia(), consulta: contagemVazia(), cancelamento: contagemVazia(), semResposta: 0 };
  const envio = await enviarNotasPendentes(db, emissor, opcoes);
  const consulta = await consultarNotasEmAberto(db, emissor, opcoes);
  const cancelamento = await cancelarNotasPedidas(db, emissor, opcoes);
  const semResposta = await alertarNotasSemResposta(db);
  return { pedidos, envio, consulta, cancelamento, semResposta };
}

// ---------------------------------------------------------------- telas: lista, gaveta e ações

type LinhaDaNota = {
  id: number;
  pedido_id: number;
  tipo: "mesa" | "balcao" | "retirada";
  mesa: string | null;
  nome: string | null;
  situacao: SituacaoDaNota;
  numeracao: Numeracao;
  serie_doc: number | null;
  numero_doc: number | null;
  serie_aut: number | null;
  numero_aut: number | null;
  total_centavos: number;
  criado_em: Date;
  desde: Date;
  motivo: string | null;
  de_funcionario: boolean;
  de_convenio: boolean;
};

const selectDaNota = (extra = sql``) => sql`
  SELECT d.id, d.pedido_id, p.tipo, p.mesa, p.nome, s.situacao, d.numeracao, d.serie AS serie_doc, d.numero AS numero_doc, a.serie AS serie_aut, a.numero AS numero_aut,
    d.total_centavos, d.criado_em, s.desde,
    CASE WHEN s.situacao IN ('rejeitada', 'cancelamento_recusado', 'descartada') THEN ult.motivo END AS motivo,
    (d.venda ->> 'descontoTipo' = 'funcionario' OR d.venda -> 'pagamentos' @> '[{"forma": "conta_funcionario"}]'::jsonb) AS de_funcionario,
    (d.venda ->> 'descontoTipo' = 'convenio' OR d.venda -> 'pagamentos' @> '[{"forma": "fatura_empresa"}]'::jsonb) AS de_convenio ${extra}
  FROM fiscal_documento d
  JOIN fiscal_documento_situacao s ON s.documento_id = d.id
  JOIN fiscal_documento_evento ult ON ult.id = s.evento_id
  JOIN pedido p ON p.id = d.pedido_id
  LEFT JOIN fiscal_documento_evento a ON a.documento_id = d.id AND a.situacao = 'autorizada'`;

/**
 * A linha como a pessoa pode ver: venda na conta do funcionário, para quem não vê a conta dele (funcionarios.consumo),
 * e venda de convênio, para quem não vê o convênio (financeiro.ver ou convenios.gerenciar), aparecem só com o número do
 * pedido (o nome do pedido pode ser o do funcionário ou o da pessoa do convênio; decisões 0044 e 0047).
 */
const naLista = (x: LinhaDaNota, mesas: Map<string, string>, ve: { funcionario: boolean; convenio: boolean; valores: boolean }): NotaNaLista => ({
  id: x.id,
  pedidoId: x.pedido_id,
  rotulo: (x.de_funcionario && !ve.funcionario) || (x.de_convenio && !ve.convenio) ? `Pedido ${x.pedido_id}` : rotuloDoPedido({ tipo_pedido: x.tipo, mesa: x.mesa, nome: x.nome, pedido_id: x.pedido_id }, mesas),
  situacao: x.situacao,
  serie: x.serie_aut ?? x.serie_doc,
  numero: x.numero_aut ?? x.numero_doc,
  totalCentavos: ve.valores ? x.total_centavos : null,
  criadaEm: new Date(x.criado_em).toISOString(),
  atualizadaEm: new Date(x.desde).toISOString(),
  motivo: ve.valores ? x.motivo : motivoSemValores(x.motivo),
  aInutilizar: x.numeracao === "sistema" && x.situacao === "descartada",
});

const esquemaDaLista = z
  .object({
    situacao: z
      .enum(["todas", "pendente", "enviando", "autorizada", "rejeitada", "contingencia", "cancelamento_pedido", "cancelada", "cancelamento_recusado", "descartada"], { error: "Situação inválida." })
      .default("todas"),
  })
  .strict();

/**
 * As notas da loja, da mais nova para a mais antiga (até 500), com a situação de agora. Quem tem só fiscal.emitir
 * (supervisor e caixa): só as de hoje, sem o valor (ehRestrito).
 */
export async function listarNotas(db: Banco, ator: Ator | null, filtro: unknown = {}): Promise<NotaNaLista[]> {
  const quem = await quemVeAsNotas(db, ator);
  const restrito = ehRestrito(quem);
  const { situacao } = validar(esquemaDaLista, filtro ?? {});
  const r = await sql<LinhaDaNota>`${selectDaNota()}
    WHERE d.unidade_id = ${quem.unidadeId} ${situacao === "todas" ? sql`` : sql`AND s.situacao = ${situacao}`} ${restrito ? sql`AND ${deHoje}` : sql``}
    ORDER BY d.id DESC LIMIT 500`.execute(db);
  const mesas = await nomesDasMesas(db, quem.unidadeId);
  const ve = {
    funcionario: pode(quem.cargoAtivo, "funcionarios.consumo"),
    convenio: pode(quem.cargoAtivo, "financeiro.ver") || pode(quem.cargoAtivo, "convenios.gerenciar"),
    valores: !restrito,
  };
  return r.rows.map((x) => naLista(x, mesas, ve));
}

/**
 * O detalhe da nota. Só fiscal.emitir (supervisor e caixa): sem o valor, sem a venda e sem as conversas com o emissor, e só
 * a nota de hoje, menos logo depois de uma ação dele (`depoisDaAcao`): a nota que ele acabou de tocar volta sempre, mesmo
 * se a meia-noite passou entre a ação e a leitura (a ação já conferiu o recorte).
 */
async function lerDetalhe(
  db: Banco,
  quem: Ator & { unidadeId: number },
  documentoId: number,
  emissor: EmissorFiscal | null,
  depoisDaAcao = false,
): Promise<DetalheDaNota> {
  const restrito = ehRestrito(quem);
  const x = (
    await sql<
      LinhaDaNota & {
        referencia: string;
        quitada_id: number;
        sequencia: number;
        venda: VendaDaNota;
        chave: string | null;
        protocolo: string | null;
        autorizada_em: Date | null;
        hora_do_emissor: Date | null;
        agora: Date;
        ultima_sequencia: number;
      }
    >`
      ${selectDaNota(sql`, d.referencia, d.quitada_id, d.sequencia, d.venda, a.chave, a.protocolo, a.em AS autorizada_em, a.autorizada_em AS hora_do_emissor,
        clock_timestamp() AS agora, (SELECT max(sequencia) FROM fiscal_documento o WHERE o.pedido_id = d.pedido_id) AS ultima_sequencia`)}
      WHERE d.id = ${documentoId} AND d.unidade_id = ${quem.unidadeId} ${restrito && !depoisDaAcao ? sql`AND ${deHoje}` : sql``}`.execute(db)
  ).rows[0];
  if (!x) throw new ErroDeRegra("nao_encontrado", "Nota não encontrada.");
  const historico = (
    await sql<{ situacao: SituacaoDaNota; nome: string | null; origem: string; em: Date; codigo: string | null; motivo: string | null }>`
      SELECT e.situacao, u.nome, e.origem, e.em, e.codigo, e.motivo FROM fiscal_documento_evento e LEFT JOIN usuario u ON u.id = e.por
      WHERE e.documento_id = ${documentoId} ORDER BY e.id`.execute(db)
  ).rows.map((h) => ({
    situacao: h.situacao,
    por: h.nome ?? (h.origem === "provedor" ? "o emissor" : h.origem === "local" ? "a conferência do cadastro" : "o sistema"),
    em: new Date(h.em).toISOString(),
    codigo: h.codigo,
    motivo: restrito ? motivoSemValores(h.motivo) : h.motivo,
  }));
  const envios: EnvioDaNota[] = restrito
    ? []
    : (
    await sql<{ operacao: EnvioDaNota["operacao"]; em: Date; resultado: string | null; detalhe: string | null }>`
      SELECT e.operacao, e.em, r.resultado, r.detalhe FROM fiscal_envio e LEFT JOIN fiscal_resposta r ON r.envio_id = e.id
      WHERE e.documento_id = ${documentoId} ORDER BY e.id DESC LIMIT 50`.execute(db)
  ).rows.map((e) => ({ operacao: e.operacao, em: new Date(e.em).toISOString(), resultado: e.resultado, detalhe: e.detalhe }));
  const config = await configFiscalDaUnidade(db, quem.unidadeId);
  // O prazo conta da hora que o emissor informou; sem ela, da hora em que o sistema gravou a autorização.
  const base = x.hora_do_emissor ?? x.autorizada_em;
  const ate = base && config.prazoCancelamentoMinutos ? new Date(new Date(base).getTime() + config.prazoCancelamentoMinutos * 60_000) : null;
  const emite = pode(quem.cargoAtivo, "fiscal.emitir");
  const cancela = pode(quem.cargoAtivo, "fiscal.cancelar");
  const conta = await ultimoDaConta(db, x.pedido_id);
  const contaMudou = conta?.id !== x.quitada_id;
  const viva = x.situacao !== "cancelada" && x.situacao !== "descartada";
  const mesas = await nomesDasMesas(db, quem.unidadeId);
  const veFuncionario = pode(quem.cargoAtivo, "funcionarios.consumo");
  const veConvenio = pode(quem.cargoAtivo, "financeiro.ver") || pode(quem.cargoAtivo, "convenios.gerenciar");
  const descartavel = await podeDescartar(db, documentoId);
  return {
    ...naLista(x, mesas, { funcionario: veFuncionario, convenio: veConvenio, valores: !restrito }),
    referencia: x.referencia,
    numeracao: x.numeracao,
    chave: x.chave,
    protocolo: x.protocolo,
    venda: restrito ? null : vendaParaQuemVe(x.venda, { funcionario: veFuncionario, convenio: veConvenio }),
    historico,
    envios,
    autorizadaEm: base ? new Date(base).toISOString() : null,
    cancelarAte: ate?.toISOString() ?? null,
    prazoDefinido: config.prazoCancelamentoMinutos !== null,
    podeReenviar: emite && x.situacao === "rejeitada" && !contaMudou,
    podeCancelar: cancela && (x.situacao === "autorizada" || x.situacao === "cancelamento_recusado") && ate !== null && new Date(x.agora) <= ate,
    podeDescartar: cancela && descartavel,
    podeDescartarConferido:
      pode(quem.cargoAtivo, "fiscal.configurar") && !descartavel && (x.situacao === "pendente" || x.situacao === "enviando" || x.situacao === "rejeitada") && (await minutosParaConferir(db, documentoId)) === 0,
    // H12: a nota cancelada ou descartada pela gerência só a gerência (fiscal.cancelar) emite de novo.
    podeEmitirDeNovo:
      emite &&
      !viva &&
      x.sequencia === x.ultima_sequencia &&
      conta?.tipo === "quitada" &&
      conta.total > 0 &&
      config.emissaoLigada &&
      (cancela || !(await decididaPelaGerencia(db, documentoId, x.situacao))),
    avisoDaConta: viva && contaMudou ? "A conta deste pedido mudou depois desta nota (estorno ou novo Pago): ela não vale para a conta de agora." : null,
    simulacao: emissor?.simulacao ?? false,
  };
}

export async function verNota(db: Banco, ator: Ator | null, dados: unknown, emissor: EmissorFiscal | null): Promise<DetalheDaNota> {
  const quem = await quemVeAsNotas(db, ator);
  const d = validar(z.object({ id: id("Nota") }).strict(), dados);
  return lerDetalhe(db, quem, d.id, emissor);
}

/**
 * Trava o pedido e o documento da loja de quem pede (ação de pessoa). `soDeHoje` (quem vê restrito, só fiscal.emitir): só
 * alcança as notas de hoje; as outras são "não encontrada", como na lista.
 */
async function documentoDaLoja(trx: Banco, documentoId: number, unidadeId: number, soDeHoje: boolean) {
  const d = (
    await sql<{ pedido_id: number }>`
      SELECT pedido_id FROM fiscal_documento d WHERE d.id = ${documentoId} AND d.unidade_id = ${unidadeId} ${soDeHoje ? sql`AND ${deHoje}` : sql``}`.execute(trx)
  ).rows[0];
  if (!d) throw new ErroDeRegra("nao_encontrado", "Nota não encontrada.");
  return travarDocumento(trx, documentoId);
}

/**
 * Reenviar depois de corrigir (ex.: o NCM do produto): a nota rejeitada volta a pendente, com a MESMA referência (o
 * emissor nunca faz outra nota). Só se o Pago da nota ainda é o último evento da conta (estornada ou paga de novo: a nota
 * não vale mais; ela é descartada e a certa sai do Pago de agora). Tocar duas vezes não faz nada a mais.
 */
export async function reenviarNota(db: Banco, ator: Ator | null, dados: unknown, emissor: EmissorFiscal | null): Promise<DetalheDaNota> {
  const quem = await daUnidade(db, ator, "fiscal.emitir", "fiscal_documento");
  const d = validar(z.object({ id: id("Nota") }).strict(), dados);
  await db.transaction().execute(async (trx) => {
    const doc = await documentoDaLoja(trx, d.id, quem.unidadeId, ehRestrito(quem));
    const agora = await situacaoAtual(trx, d.id);
    if (agora === "pendente" || agora === "enviando") return; // já vai (toque duplo)
    if (agora !== "rejeitada") throw new ErroDeRegra("conflito", "Só uma nota rejeitada pode ser reenviada.");
    // A conta mudou: a nota não é emitida de novo (seria a de uma conta que não está mais paga assim).
    if ((await ultimoDaConta(trx, doc.pedido_id))?.id !== doc.quitada_id)
      throw new ErroDeRegra(
        "conflito",
        (await podeDescartar(trx, d.id))
          ? "A conta deste pedido mudou depois desta nota (estorno ou novo Pago): ela não vale mais. Descarte-a; a nota certa sai do Pago de agora."
          : "A conta deste pedido mudou depois desta nota e ela já foi enviada sem resposta definitiva: o sistema só consulta o emissor até ter a resposta (não emite de novo).",
      );
    await evento(trx, d.id, "pendente", { origem: "pessoa", por: quem.usuarioId, motivo: "Reenviada depois de corrigir." });
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "fiscal.emitir", resultado: "permitido", alvoTipo: "fiscal_documento", alvoId: d.id, detalhes: { operacao: "reenviar" }, ip: quem.ip });
  });
  return lerDetalhe(db, quem, d.id, emissor, true);
}

const motivoDaPessoa = (rotulo: string) =>
  z
    .string({ error: `Escreva o motivo ${rotulo}.` })
    .transform((s) => s.trim())
    .pipe(z.string().min(3, "Motivo: escreva pelo menos 3 letras.").max(255, "Motivo: no máximo 255 letras."))
    .refine((v) => !/\p{Cc}/u.test(v), "Motivo com caractere inválido.");

/**
 * Descartar uma nota que nunca foi autorizada (pendente ou rejeitada), com motivo: a saída de uma nota rejeitada que não
 * vai mais (ex.: a conta mudou). Fica no histórico com o nome de quem descartou. Se a conta foi paga de novo depois
 * dela, a nota certa nasce na hora; senão, "Emitir de novo" cria a próxima do Pago de agora. Numeração do sistema: o
 * número fica a inutilizar (a definir com o contador).
 */
export async function descartarNota(db: Banco, ator: Ator | null, dados: unknown, emissor: EmissorFiscal | null): Promise<DetalheDaNota> {
  const quem = await daUnidade(db, ator, "fiscal.cancelar", "fiscal_documento");
  const d = validar(z.object({ id: id("Nota"), motivo: motivoDaPessoa("do descarte") }).strict(), dados);
  await db.transaction().execute(async (trx) => {
    const doc = await documentoDaLoja(trx, d.id, quem.unidadeId, ehRestrito(quem));
    const agora = await situacaoAtual(trx, d.id);
    if (agora === "descartada") return; // toque duplo
    if (agora !== "pendente" && agora !== "rejeitada") throw new ErroDeRegra("conflito", "Só uma nota que nunca foi autorizada (pendente ou rejeitada) pode ser descartada. Nota autorizada se cancela.");
    if (!(await podeDescartar(trx, d.id)))
      throw new ErroDeRegra(
        "conflito",
        "Esta nota já foi enviada ao emissor sem resposta definitiva: ela pode estar autorizada lá. O sistema a envia de novo com a mesma referência até o emissor responder; se for autorizada, cancele.",
      );
    await descartar(trx, { id: d.id, numeracao: doc.numeracao, numero: doc.numero }, d.motivo, quem.usuarioId);
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "fiscal.cancelar", resultado: "permitido", alvoTipo: "fiscal_documento", alvoId: d.id, detalhes: { operacao: "descartar", motivo: d.motivo }, ip: quem.ip });
    await conciliar(trx, doc.pedido_id);
  });
  return lerDetalhe(db, quem, d.id, emissor);
}

/**
 * Descartar depois de conferir no portal do emissor (revisão, travamento): a saída manual da nota que ficou sem resposta
 * definitiva (pendente, enviando ou rejeitada com tentativa sem resposta). Só sócios e administrador (`fiscal.configurar`:
 * quem configura o fiscal). Exige motivo e a marcação de que o portal foi consultado e a nota não está autorizada lá; fica
 * no histórico com autor e horário. O sistema não substitui os portais oficiais (RC-06): a palavra é de quem conferiu.
 * Recusado enquanto a última tentativa de emissão está sem resposta e tem menos de 30 minutos (ela ainda pode chegar ao
 * emissor; a mensagem diz quanto falta). Depois do descarte, o worker continua consultando o emissor pela referência da
 * nota durante 24 horas, a cada 10 minutos; se ele responder "autorizada", alerta fiscal.descartada_autorizada para quem
 * cuida do fiscal cancelar uma das duas notas.
 */
export async function descartarConferidoNoPortal(db: Banco, ator: Ator | null, dados: unknown, emissor: EmissorFiscal | null): Promise<DetalheDaNota> {
  const quem = await daUnidade(db, ator, "fiscal.configurar", "fiscal_documento");
  const d = validar(
    z
      .object({
        id: id("Nota"),
        motivo: motivoDaPessoa("do descarte"),
        portalConsultado: z.literal(true, { error: "Marque que consultou o portal do emissor e a nota não está autorizada lá." }),
      })
      .strict(),
    dados,
  );
  await db.transaction().execute(async (trx) => {
    const doc = await documentoDaLoja(trx, d.id, quem.unidadeId, ehRestrito(quem));
    const agora = await situacaoAtual(trx, d.id);
    if (agora === "descartada") return; // toque duplo
    if (agora !== "pendente" && agora !== "enviando" && agora !== "rejeitada") throw new ErroDeRegra("conflito", "Só uma nota que nunca foi autorizada pode ser descartada. Nota autorizada se cancela.");
    const faltam = await minutosParaConferir(trx, d.id);
    if (faltam > 0)
      throw new ErroDeRegra("conflito", `A última tentativa de envio ainda pode chegar ao emissor: espere mais ${faltam} ${faltam === 1 ? "minuto" : "minutos"} e confira no portal de novo antes de descartar.`);
    await evento(trx, d.id, "descartada", { origem: "pessoa", por: quem.usuarioId, motivo: `Conferido no portal do emissor: ${d.motivo}`, conferidoNoPortal: true });
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "fiscal.configurar", resultado: "permitido", alvoTipo: "fiscal_documento", alvoId: d.id, detalhes: { operacao: "descartar_conferido_no_portal", motivo: d.motivo, situacaoAntes: agora }, ip: quem.ip });
    await conciliar(trx, doc.pedido_id);
  });
  return lerDetalhe(db, quem, d.id, emissor);
}

/**
 * Emitir de novo: a última nota do pedido foi cancelada ou descartada e a conta continua paga; a próxima nota nasce do
 * Pago de agora (com a venda de agora). Sempre uma nota viva por vez (o banco confere). Devolve a nota nova.
 * H12 da 0048 (revisão do PR 350): a nota cancelada, ou descartada por pessoa, foi uma decisão da gerência; só quem
 * cancela (fiscal.cancelar) emite de novo. O supervisor e o caixa (só fiscal.emitir) emitem de novo só a descartada pelo
 * sistema (só quando a conta mudou: estorno ou novo Pago); a recusa fica na auditoria (fiscal.cancelar, recusado).
 */
export async function emitirNotaDeNovo(db: Banco, ator: Ator | null, dados: unknown, emissor: EmissorFiscal | null): Promise<DetalheDaNota> {
  const quem = await daUnidade(db, ator, "fiscal.emitir", "fiscal_documento");
  const d = validar(z.object({ id: id("Nota") }).strict(), dados);
  const cancela = pode(quem.cargoAtivo, "fiscal.cancelar");
  const r = await db.transaction().execute(async (trx): Promise<{ novoId: number } | { recusa: SituacaoDaNota }> => {
    const doc = await documentoDaLoja(trx, d.id, quem.unidadeId, ehRestrito(quem));
    const ultimo = (await ultimoDocumento(trx, doc.pedido_id))!;
    if (ultimo.id !== d.id) return { novoId: ultimo.id }; // já há uma nota mais nova (toque duplo)
    if (ultimo.situacao !== "cancelada" && ultimo.situacao !== "descartada") throw new ErroDeRegra("conflito", "Esta nota ainda vale: emitir de novo só depois de cancelada ou descartada.");
    if (!cancela && (await decididaPelaGerencia(trx, d.id, ultimo.situacao))) return { recusa: ultimo.situacao };
    const conta = await ultimoDaConta(trx, doc.pedido_id);
    if (conta?.tipo !== "quitada" || conta.total <= 0) throw new ErroDeRegra("conflito", "A conta deste pedido não está paga: a nota sai no próximo Pago.");
    if (!(await configFiscalDaUnidade(trx, quem.unidadeId)).emissaoLigada) throw new ErroDeRegra("conflito", "A emissão de notas está desligada (Configurações, Nota fiscal).");
    if (!(await criarDocumento(trx, { quitadaId: conta.id, pedidoId: doc.pedido_id, eventoId: null }))) throw new ErroDeRegra("conflito", "Não deu para criar a nota: confira a conta do pedido.");
    const novo = (await ultimoDocumento(trx, doc.pedido_id))!;
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "fiscal.emitir", resultado: "permitido", alvoTipo: "fiscal_documento", alvoId: novo.id, detalhes: { operacao: "emitir_de_novo", anterior: d.id }, ip: quem.ip });
    return { novoId: novo.id };
  });
  if ("recusa" in r) {
    // Fora da transação (que não gravou nada), para a recusa ficar registrada.
    await auditar(db, {
      usuarioId: quem.usuarioId,
      acao: "fiscal.cancelar",
      resultado: "recusado",
      alvoTipo: "fiscal_documento",
      alvoId: d.id,
      detalhes: { operacao: "emitir_de_novo", motivo: "decisao_da_gerencia", situacao: r.recusa },
      ip: quem.ip,
    });
    throw new ErroDeRegra("sem_permissao", SO_A_GERENCIA_EMITE_DE_NOVO(r.recusa));
  }
  return lerDetalhe(db, quem, r.novoId, emissor, true);
}

/**
 * Pedir o cancelamento de uma nota autorizada, dentro do prazo configurado (a definir com o contador; sem prazo, o
 * sistema não cancela). O prazo conta da hora da autorização que o emissor informou; sem ela, da hora em que o sistema
 * gravou a autorização. O worker pede ao emissor. Tocar duas vezes não pede de novo.
 */
export async function pedirCancelamentoDaNota(db: Banco, ator: Ator | null, dados: unknown, emissor: EmissorFiscal | null): Promise<DetalheDaNota> {
  const quem = await daUnidade(db, ator, "fiscal.cancelar", "fiscal_documento");
  const d = validar(z.object({ id: id("Nota"), motivo: motivoDaPessoa("do cancelamento") }).strict(), dados);
  await db.transaction().execute(async (trx) => {
    await documentoDaLoja(trx, d.id, quem.unidadeId, ehRestrito(quem));
    const agora = await situacaoAtual(trx, d.id);
    if (agora === "cancelamento_pedido" || agora === "cancelada") return; // toque duplo
    if (agora !== "autorizada" && agora !== "cancelamento_recusado")
      throw new ErroDeRegra("conflito", agora === "contingencia" || agora === "enviando" ? "A nota ainda não foi autorizada pelo emissor: espere a autorização para cancelar." : "Só uma nota autorizada pode ser cancelada.");
    const config = await configFiscalDaUnidade(trx, quem.unidadeId);
    if (config.prazoCancelamentoMinutos === null)
      throw new ErroDeRegra("conflito", "O prazo de cancelamento ainda não foi definido (a definir com o contador). Configure em Configurações, Nota fiscal.");
    const a = (
      await sql<{ dentro: boolean }>`
        SELECT coalesce(autorizada_em, em) + make_interval(mins => ${config.prazoCancelamentoMinutos}) >= clock_timestamp() AS dentro
        FROM fiscal_documento_evento WHERE documento_id = ${d.id} AND situacao = 'autorizada'`.execute(trx)
    ).rows[0]!;
    if (!a.dentro) throw new ErroDeRegra("conflito", `Passou do prazo de cancelamento (${config.prazoCancelamentoMinutos} minutos depois da autorização). Fale com o contador.`);
    await evento(trx, d.id, "cancelamento_pedido", { origem: "pessoa", por: quem.usuarioId, motivo: d.motivo });
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "fiscal.cancelar", resultado: "permitido", alvoTipo: "fiscal_documento", alvoId: d.id, detalhes: { operacao: "cancelar", motivo: d.motivo }, ip: quem.ip });
  });
  return lerDetalhe(db, quem, d.id, emissor);
}
