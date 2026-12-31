/**
 * Pix integrado, parte 1: o núcleo, independente do provedor (E19; RC-13 §3; decisão 0043).
 *
 * - gerarCobrancaPix: só o caixa, com o caixa aberto (as travas do receber de hoje). O valor é o que falta da
 *   conta ou da parte da conta dividida. Uma cobrança aguardando por conta (ou parte) de cada vez: gerar outra
 *   cancela a anterior. Validade padrão de 15 minutos (hipótese; ERP_PIX_VALIDADE_MINUTOS).
 * - tratarAvisoPix: o aviso do provedor (rota pública). Sem autenticidade: recusado e registrado, sem efeito.
 *   Autêntico: cada pagamento é tratado UMA vez pelo identificador do pagamento no provedor (trava + índice
 *   único no banco), também com avisos repetidos ao mesmo tempo. Valor igual: o Pago pelo MESMO caminho do
 *   caixa (gravarPagamentoNaConta), autor = o provedor, na mesma transação da cobrança e do evento na outbox;
 *   a conta fecha com Pago + Entregue, como hoje. Valor diferente, cobrança vencida ou cancelada, conta já
 *   paga, caixa fechado, conta mudada ou txid desconhecido: o dinheiro entrou, então registra e alerta o
 *   gerente (alguém decide devolver ou aceitar). Nunca paga duas vezes.
 * - conferirCobrancasPix: a conferência de segurança do worker (aviso perdido): consulta no provedor as
 *   cobranças aguardando (com limite e intervalo), trata o que achou pago como aviso e expira as vencidas.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { PARA_A_GERENCIA } from "./caixa-cego";
import { reais } from "./caixa-comum";
import { sessaoAbertaDe } from "./caixa";
import { calcularConta, fecharPedidoNaTransacao, gravarPagamentoNaConta, sessaoDoCaixa, tentarFecharPedido, travar } from "./caixa-conta";
import { ErroDeRegra } from "./erros";
import { pagamentoOnlineDoTxid, tratarPagamentoOnlineNaTrx } from "./loja-pagamento";
import { contaQuitada } from "./pedidos";
import { AVISO_SEM_RESPOSTA_DO_BANCO, type CobrancaPix, type EstadoDaCobrancaPix, type MotivoDoFimPix, type PixNoCaixa } from "./pix-comum";
import { comLimite, conferirCobrancaCriada, ESPERA_DO_PROVEDOR_MS, pagamentoValido, validadeDoPixEmMinutos, type AvisoRecebido, type PagamentoDoProvedor, type ProvedorDePagamento, type ProvedorPix } from "./pix-provedor";
import { tratarDevolucoesDoAviso, type ResultadoDaDevolucao } from "./loja-estorno";
import { ProvedorPixSimulado } from "./pix-simulador";
import { marcarPagoVistoNoTotem } from "./totem-pago-sem-confirmacao";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

const MAIOR_ID = 2_147_483_647;
/** Avisos recusados (sem autenticidade) gravados por minuto e por provedor; além disso, só contados (hipótese 9). */
export const RECUSAS_REGISTRADAS_POR_MINUTO = 20;

/** Quantas consultas ao banco ao mesmo tempo (fechamento com vários Pix: não soma 10 s por cobrança). */
const CONSULTAS_JUNTAS = 5;

/**
 * Antes de cancelar ou trocar cobranças aguardando: pergunta ao banco se já foram pagas (o aviso pode estar a
 * caminho), até 5 de cada vez. Paga: trata como pagamento (não cancela). Sem resposta: segue, conta em `semResposta`
 * (a tela pede para perguntar ao cliente) e a conferência do worker continua consultando a cobrança encerrada
 * enquanto o QR pode ser pago: o pagamento achado vira alerta. (Remover a cobrança no banco: parte 2.)
 */
async function pagasNoProvedor(
  db: Banco,
  provedor: ProvedorPix,
  cobrancas: { id: number; txid: string }[],
  espera: number,
): Promise<{ pagas: number[]; semResposta: number }> {
  const consultas: (Awaited<ReturnType<ProvedorPix["consultarCobranca"]>> | "sem_resposta")[] = [];
  for (let i = 0; i < cobrancas.length; i += CONSULTAS_JUNTAS)
    consultas.push(
      ...(await Promise.all(
        cobrancas.slice(i, i + CONSULTAS_JUNTAS).map((c) =>
          comLimite(provedor.consultarCobranca(c.txid), espera).catch((e: unknown) => {
            console.error(JSON.stringify({ nivel: "erro", mensagem: "falha ao consultar a cobrança Pix antes de encerrar", cobrancaId: c.id, erro: (e as Error)?.message }));
            return "sem_resposta" as const;
          }),
        ),
      )),
    );
  const pagas: number[] = [];
  let semResposta = 0;
  for (const [i, c] of cobrancas.entries()) {
    const s = consultas[i];
    if (s === "sem_resposta") {
      semResposta++;
      continue;
    }
    if (s?.situacao !== "paga") continue;
    await tratarPagamentoPix(db, provedor.nome, s.pagamento, "conferencia");
    if ((await lerCobranca(db, c.id))?.estado === "paga") pagas.push(c.id);
  }
  return { pagas, semResposta };
}

export type ResultadoDoPix =
  | "pago"
  | "repetido"
  | "valor_diferente"
  | "cobranca_expirada"
  | "cobranca_cancelada"
  | "conta_ja_paga"
  | "conta_mudou"
  | "caixa_fechado"
  | "txid_desconhecido"
  // Pedido da loja online pago, mas que não pôde ser feito (decisão 0057): o dinheiro volta.
  | "sem_estoque"
  | "loja_fechada";

const id = (rotulo: string) => z.number({ error: `${rotulo} inválido.` }).int(`${rotulo} inválido.`).positive(`${rotulo} inválido.`).max(MAIOR_ID, `${rotulo} inválido.`);
const chave = z.string({ error: "Chave inválida." }).min(8, "Chave inválida.").max(100, "Chave inválida.").regex(/^[\x20-\x7e]+$/, "Chave inválida.");
const pagador = z
  .string()
  .transform((v) => v.trim())
  .pipe(z.string().min(1, "Diga quem paga.").max(40, "Nome de quem paga: no máximo 40 letras."))
  .refine((v) => !/\p{Cc}/u.test(v), "Nome de quem paga inválido.");

async function daUnidade(db: Banco, ator: Ator | null, acao: "caixa.operar" | "pagamento.marcar_pago") {
  const quem = await exigir(db, ator, acao, { tipo: "pix_cobranca" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

type LinhaDaCobranca = {
  id: number;
  unidade_id: number;
  pedido_id: number;
  pagador: string | null;
  sessao_id: number;
  valor_centavos: number;
  provedor: string;
  txid: string;
  copia_e_cola: string;
  estado: EstadoDaCobrancaPix;
  motivo_fim: MotivoDoFimPix | null;
  expira_em: Date;
  gerada_por: number;
  pago_em: Date | null;
  agora: Date;
};

async function lerCobranca(db: Banco, cobrancaId: number, travarLinha = false): Promise<LinhaDaCobranca | undefined> {
  const r = await sql<LinhaDaCobranca>`
    SELECT id, unidade_id, pedido_id, pagador, sessao_id, valor_centavos, provedor, txid, copia_e_cola, estado, motivo_fim, expira_em,
      gerada_por, pago_em, clock_timestamp() AS agora
    FROM pix_cobranca WHERE id = ${cobrancaId} ${travarLinha ? sql`FOR UPDATE` : sql``}`.execute(db);
  return r.rows[0];
}

function paraTela(c: LinhaDaCobranca): CobrancaPix {
  return {
    id: c.id,
    pedidoId: c.pedido_id,
    pagador: c.pagador,
    valorCentavos: c.valor_centavos,
    estado: c.estado,
    motivoFim: c.motivo_fim,
    copiaECola: c.copia_e_cola,
    expiraEm: c.expira_em.toISOString(),
    agora: c.agora.toISOString(),
    pagoEm: c.pago_em?.toISOString() ?? null,
    simulacao: c.provedor === "simulador",
  };
}

// ---------------------------------------------------------------- caixa

/** O Pix integrado está ligado? (A tela mostra "Gerar Pix" só quando está.) */
export async function pixNoCaixa(db: Banco, ator: Ator | null, provedor: ProvedorPix | null): Promise<PixNoCaixa> {
  await daUnidade(db, ator, "caixa.operar");
  return { disponivel: provedor !== null, simulacao: provedor?.simulacao ?? false };
}

// `turno`: o que a tela do caixa mostrava (revisão do PR 784): outro turno aberto agora é recusado (`turno_outro`).
const esquemaGerar = z.object({ pedidoId: id("Pedido"), pagador: pagador.optional(), chave, turno: id("Turno").optional() }).strict();

/**
 * Gera a cobrança Pix do que falta (da conta ou da parte). Uma aguardando por conta ou parte: a anterior é
 * cancelada ("substituída"). Toque duplo e reenvio (mesma chave) devolvem a mesma cobrança.
 * O pedido fica travado enquanto o provedor cria a cobrança (até 10 s): nada muda a conta no meio.
 */
export async function gerarCobrancaPix(
  db: Banco,
  ator: Ator | null,
  dados: unknown,
  provedor: ProvedorPix | null,
  opcoes: { validadeMinutos?: number; esperaDoProvedorMs?: number; exigirTurno?: boolean } = {},
): Promise<CobrancaPix> {
  const quem = await daUnidade(db, ator, "pagamento.marcar_pago");
  const d = validar(esquemaGerar, dados);
  if (!provedor) throw new ErroDeRegra("conflito", "O Pix integrado não está ligado neste sistema: receba pelo Pix manual, conferindo o comprovante.");
  const repetida = async (x: Banco) => {
    const r = (await sql<{ id: number; gerada_por: number; pedido_id: number }>`SELECT id, gerada_por, pedido_id FROM pix_cobranca WHERE chave = ${d.chave}`.execute(x)).rows[0];
    if (r && (r.gerada_por !== quem.usuarioId || r.pedido_id !== d.pedidoId)) throw new ErroDeRegra("conflito", "Chave já usada.");
    return r?.id ?? null;
  };
  const ja = await repetida(db);
  if (ja !== null) return paraTela((await lerCobranca(db, ja))!);
  const sessaoId = await sessaoDoCaixa(db, quem, d.turno, opcoes.exigirTurno);
  const validadeMinutos = opcoes.validadeMinutos ?? validadeDoPixEmMinutos();
  const espera = opcoes.esperaDoProvedorMs ?? ESPERA_DO_PROVEDOR_MS;
  // "Gerar outro": a anterior (da mesma conta ou parte) pode ter sido paga agora. Pergunta ao banco antes de trocar;
  // paga, o Pago entra e a tela recebe a cobrança paga (não gera outra).
  const anteriores0 = (
    await sql<{ id: number; txid: string }>`SELECT id, txid FROM pix_cobranca WHERE pedido_id = ${d.pedidoId} AND estado = 'aguardando'
      AND provedor = ${provedor.nome} AND lower(coalesce(pagador, '')) = lower(${d.pagador ?? ""})`.execute(db)
  ).rows;
  const conferidas = await pagasNoProvedor(db, provedor, anteriores0, espera);
  const jaPaga = conferidas.pagas[0];
  if (jaPaga !== undefined) return paraTela((await lerCobranca(db, jaPaga))!);
  const cobrancaId = await db.transaction().execute(async (trx) => {
    const p = await travar(trx, quem.unidadeId, d.pedidoId);
    const junto = await repetida(trx);
    if (junto !== null) return junto;
    if (p.canal !== "loja") throw new ErroDeRegra("conflito", "Pedido de delivery é pago online: o caixa só acompanha.");
    // O caixa continua aberto até a cobrança ser gravada (o fechamento espera).
    const s = (await sql<{ fechada_em: Date | null }>`SELECT fechada_em FROM caixa_sessao WHERE id = ${sessaoId} FOR SHARE`.execute(trx)).rows[0];
    if (!s || s.fechada_em) throw new ErroDeRegra("conflito", "Abra o caixa antes de receber (Início do turno).");
    const c = await calcularConta(trx, d.pedidoId);
    if (c.fechado) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
    if (c.quitada) throw new ErroDeRegra("conflito", "A conta deste pedido já foi paga.");
    if (c.linhas.length === 0) throw new ErroDeRegra("conflito", "Nada deste pedido para cobrar.");
    if (c.divisao && d.pagador === undefined) throw new ErroDeRegra("dados_invalidos", "A conta está dividida: diga de quem é este Pix.");
    let nome: string | null = null;
    let valor = c.saldoCentavos;
    if (d.pagador !== undefined) {
      const parte = c.pagadores.find((x) => x.pagador.toLowerCase() === d.pagador!.toLowerCase());
      if (!parte) throw new ErroDeRegra("dados_invalidos", `${d.pagador} não está na divisão desta conta.`);
      nome = parte.pagador;
      valor = Math.min(parte.saldoCentavos, c.saldoCentavos);
    }
    if (valor <= 0) throw new ErroDeRegra("conflito", nome ? `${nome} não deve nada nesta conta.` : "Esta conta não tem nada a pagar.");
    if (valor === c.saldoCentavos && c.naoEnviados > 0)
      throw new ErroDeRegra("conflito", `Há ${c.naoEnviados} ${c.naoEnviados === 1 ? "item marcado que não foi" : "itens marcados que não foram"} para a cozinha: envie ou tire antes de fechar a conta.`);
    // Uma por vez: a anterior (da mesma conta ou parte) é cancelada.
    const anteriores = await sql<{ id: number }>`
      UPDATE pix_cobranca SET estado = 'cancelada', motivo_fim = 'substituida', encerrada_em = clock_timestamp(), encerrada_por = ${quem.usuarioId}
      WHERE pedido_id = ${d.pedidoId} AND estado = 'aguardando' AND lower(coalesce(pagador, '')) = lower(${nome ?? ""}) RETURNING id`.execute(trx);
    let criada: { txid: string; copiaECola: string; expiraEm: Date };
    try {
      criada = await comLimite(provedor.criarCobranca({ valorCentavos: valor, validadeSegundos: validadeMinutos * 60, descricao: `${c.rotulo} (pedido ${d.pedidoId})` }), espera);
      conferirCobrancaCriada(criada);
    } catch (e) {
      console.error(JSON.stringify({ nivel: "erro", mensagem: "falha ao gerar a cobrança Pix", provedor: provedor.nome, erro: (e as Error)?.message }));
      throw new ErroDeRegra("conflito", "O banco não respondeu ao gerar o Pix. Tente de novo ou receba de outro jeito.");
    }
    const r = await sql<{ id: number }>`
      INSERT INTO pix_cobranca (unidade_id, pedido_id, pagador, sessao_id, valor_centavos, provedor, txid, copia_e_cola, expira_em, gerada_por, chave)
      VALUES (${quem.unidadeId}, ${d.pedidoId}, ${nome}, ${sessaoId}, ${valor}, ${provedor.nome}, ${criada.txid}, ${criada.copiaECola},
        greatest(${criada.expiraEm}::timestamptz, clock_timestamp() + interval '1 second'), ${quem.usuarioId}, ${d.chave})
      RETURNING id`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "pagamento.marcar_pago",
      resultado: "permitido",
      alvoTipo: "pedido",
      alvoId: d.pedidoId,
      detalhes: { operacao: "gerar_pix", cobrancaId: r.rows[0]!.id, provedor: provedor.nome, valorCentavos: valor, pagador: nome, substituiu: anteriores.rows.map((x) => x.id), sessaoId },
      ip: quem.ip,
    });
    return r.rows[0]!.id;
  });
  const nova = paraTela((await lerCobranca(db, cobrancaId))!);
  return conferidas.semResposta > 0 ? { ...nova, aviso: AVISO_SEM_RESPOSTA_DO_BANCO } : nova;
}

const esquemaCobranca = z.object({ id: id("Cobrança") }).strict();

async function cobrancaDaUnidade(db: Banco, unidadeId: number, cobrancaId: number): Promise<LinhaDaCobranca> {
  const c = await lerCobranca(db, cobrancaId);
  if (!c || c.unidade_id !== unidadeId) throw new ErroDeRegra("nao_encontrado", "Cobrança Pix não encontrada.");
  return c;
}

/** A situação da cobrança (a tela consulta a cada 2 s enquanto espera; vira "Pago" sozinha). */
export async function verCobrancaPix(db: Banco, ator: Ator | null, dados: unknown): Promise<CobrancaPix> {
  const quem = await daUnidade(db, ator, "caixa.operar");
  const d = validar(esquemaCobranca, dados);
  return paraTela(await cobrancaDaUnidade(db, quem.unidadeId, d.id));
}

/**
 * Cancelar e simular: só o operador do caixa em que o Pix foi gerado, com esse caixa aberto (como o receber).
 * Cobrança já encerrada: devolve a situação (repetir não muda nada).
 */
async function doMeuCaixa(db: Banco, quem: Ator & { unidadeId: number }, c: LinhaDaCobranca): Promise<void> {
  const sessaoId = await sessaoDoCaixa(db, quem);
  if (c.sessao_id !== sessaoId) throw new ErroDeRegra("conflito", "Este Pix foi gerado em outro caixa: só quem gerou cancela ou simula (ou gere outro aqui).");
}

/**
 * "Receber de outro jeito": cancela a cobrança aguardando. Antes, pergunta ao banco se ela já foi paga (o aviso
 * pode estar a caminho): paga, o Pago entra e a cobrança continua paga. Repetir não muda nada.
 */
export async function cancelarCobrancaPix(
  db: Banco,
  ator: Ator | null,
  dados: unknown,
  provedor: ProvedorPix | null,
  opcoes: { esperaDoProvedorMs?: number } = {},
): Promise<CobrancaPix> {
  const quem = await daUnidade(db, ator, "pagamento.marcar_pago");
  const d = validar(esquemaCobranca, dados);
  const c0 = await cobrancaDaUnidade(db, quem.unidadeId, d.id);
  if (c0.estado !== "aguardando") return paraTela(c0);
  await doMeuCaixa(db, quem, c0);
  const conferida = provedor && provedor.nome === c0.provedor ? await pagasNoProvedor(db, provedor, [{ id: c0.id, txid: c0.txid }], opcoes.esperaDoProvedorMs ?? ESPERA_DO_PROVEDOR_MS) : null;
  if (conferida?.pagas.length) return paraTela((await lerCobranca(db, d.id))!);
  await db.transaction().execute(async (trx) => {
    await travar(trx, quem.unidadeId, c0.pedido_id);
    const r = await sql`UPDATE pix_cobranca SET estado = 'cancelada', motivo_fim = 'receber_de_outro_jeito', encerrada_em = clock_timestamp(), encerrada_por = ${quem.usuarioId}
      WHERE id = ${d.id} AND estado = 'aguardando' RETURNING id`.execute(trx);
    if (r.rows.length)
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "pagamento.marcar_pago",
        resultado: "permitido",
        alvoTipo: "pedido",
        alvoId: c0.pedido_id,
        detalhes: { operacao: "cancelar_pix", cobrancaId: d.id, bancoSemResposta: (conferida?.semResposta ?? 0) > 0 || conferida === null },
        ip: quem.ip,
      });
  });
  const fim = paraTela((await lerCobranca(db, d.id))!);
  // Sem confirmação do banco (sem resposta, ou o Pix integrado desligado agora): a tela pede para perguntar ao cliente.
  return conferida === null || conferida.semResposta > 0 ? { ...fim, aviso: AVISO_SEM_RESPOSTA_DO_BANCO } : fim;
}

/**
 * Antes de fechar o caixa (a rota de fechar chama, antes de fecharCaixa): pergunta ao banco por cada Pix deste caixa
 * ainda esperando. Pago: o Pago entra agora, neste caixa aberto. O resto o fechamento cancela ("caixa fechado").
 */
export async function conferirPixAntesDeFechar(
  db: Banco,
  ator: Ator | null,
  provedor: ProvedorPix | null,
  opcoes: { esperaDoProvedorMs?: number; turnoDaTela?: unknown } = {},
): Promise<{ pagos: number; esperando: number; semResposta: number }> {
  const quem = await daUnidade(db, ator, "caixa.operar");
  const s = await sessaoAbertaDe(db, quem.usuarioId);
  if (!s || s.unidade_id !== quem.unidadeId) return { pagos: 0, esperando: 0, semResposta: 0 };
  // A tela do fechamento mandou outro turno (aba antiga): não pergunta nada ao banco; o fechamento recusa (`turno_outro`).
  if (opcoes.turnoDaTela !== undefined && opcoes.turnoDaTela !== s.id) return { pagos: 0, esperando: 0, semResposta: 0 };
  const lista = (await sql<{ id: number; txid: string; provedor: string }>`SELECT id, txid, provedor FROM pix_cobranca WHERE sessao_id = ${s.id} AND estado = 'aguardando' ORDER BY id`.execute(db)).rows;
  const doProvedor = provedor ? lista.filter((c) => c.provedor === provedor.nome) : [];
  const r = provedor ? await pagasNoProvedor(db, provedor, doProvedor, opcoes.esperaDoProvedorMs ?? ESPERA_DO_PROVEDOR_MS) : { pagas: [], semResposta: 0 };
  // Sem resposta, ou de um provedor que não está ligado agora: o banco não confirmou.
  return { pagos: r.pagas.length, esperando: lista.length - r.pagas.length, semResposta: r.semResposta + (lista.length - doProvedor.length) };
}

const esquemaSimular = z.object({ id: id("Cobrança"), semAviso: z.boolean().optional() }).strict();

/**
 * "Simular pagamento (teste)": só com o provedor de simulação (homologação e testes). O "banco" simulado
 * recebe o pagamento e manda o aviso assinado, que passa pelo MESMO tratamento da rota pública. `semAviso`
 * simula o aviso perdido (quem acha é a conferência do worker).
 */
export async function simularPagamentoPix(db: Banco, ator: Ator | null, dados: unknown, provedor: ProvedorPix | null): Promise<CobrancaPix> {
  const quem = await daUnidade(db, ator, "pagamento.marcar_pago");
  const d = validar(esquemaSimular, dados);
  if (!(provedor instanceof ProvedorPixSimulado)) throw new ErroDeRegra("nao_encontrado", "Simulação de pagamento só existe no ambiente de testes.");
  const c = await cobrancaDaUnidade(db, quem.unidadeId, d.id);
  if (c.provedor !== provedor.nome) throw new ErroDeRegra("nao_encontrado", "Cobrança Pix não encontrada.");
  if (c.estado !== "aguardando") return paraTela(c);
  await doMeuCaixa(db, quem, c);
  let pago: Awaited<ReturnType<ProvedorPixSimulado["pagar"]>>;
  try {
    pago = await provedor.pagar(c.txid);
  } catch (e) {
    throw new ErroDeRegra("conflito", (e as Error).message);
  }
  await auditar(db, { usuarioId: quem.usuarioId, acao: "pagamento.marcar_pago", resultado: "permitido", alvoTipo: "pedido", alvoId: c.pedido_id, detalhes: { operacao: "simular_pix", cobrancaId: c.id, semAviso: d.semAviso ?? false }, ip: quem.ip });
  if (!d.semAviso) await tratarAvisoPix(db, provedor, pago.aviso);
  return paraTela((await lerCobranca(db, d.id))!);
}

// ---------------------------------------------------------------- aviso do provedor

/**
 * Trata um aviso do provedor (a rota pública chama). Sem autenticidade: registrado como recusado, sem efeito.
 * Autêntico: cada pagamento é tratado à parte (tratarPagamentoPix) e cada devolução também (E27 parte 2, decisão 0058:
 * a devolução confirmada pelo provedor). Serve ao Pix e ao cartão da loja online (a porta comum).
 */
export async function tratarAvisoPix(
  db: Banco,
  provedor: ProvedorDePagamento,
  aviso: AvisoRecebido,
): Promise<{ autentico: boolean; resultados: ResultadoDoPix[]; devolucoes?: ResultadoDaDevolucao[] }> {
  const conferido = await provedor.conferirAviso(aviso);
  if (!conferido.autentico || !conferido.pagamentos.every(pagamentoValido)) {
    const motivo = conferido.autentico ? "dados_invalidos" : /^[a-z_]{3,40}$/.test(conferido.motivo) ? conferido.motivo : "nao_autentico";
    // Recusas: no máximo 20 linhas por minuto e provedor (quem bombardeia a rota não enche a tabela); as outras só
    // contam (limite_publico). As cortadas pelo limite de requisições nem chegam aqui.
    const n = (
      await sql<{ contagem: number }>`INSERT INTO limite_publico (chave, janela, contagem) VALUES (${`pix-recusa:${provedor.nome}`}, date_trunc('minute', now()), 1)
        ON CONFLICT (chave, janela) DO UPDATE SET contagem = limite_publico.contagem + 1 RETURNING contagem`.execute(db)
    ).rows[0]!.contagem;
    if (n <= RECUSAS_REGISTRADAS_POR_MINUTO)
      await sql`INSERT INTO pix_aviso (provedor, origem, autentico, motivo, resultado) VALUES (${provedor.nome}, 'aviso', false, ${motivo}, 'recusado')`.execute(db);
    else if (n === RECUSAS_REGISTRADAS_POR_MINUTO + 1)
      console.error(JSON.stringify({ nivel: "erro", mensagem: "muitos avisos Pix recusados neste minuto; os próximos só são contados", provedor: provedor.nome }));
    return { autentico: false, resultados: [] };
  }
  const resultados: ResultadoDoPix[] = [];
  for (const p of conferido.pagamentos) resultados.push(await tratarPagamentoPix(db, provedor.nome, p, "aviso"));
  if (!conferido.devolucoes?.length) return { autentico: true, resultados };
  return { autentico: true, resultados, devolucoes: await tratarDevolucoesDoAviso(db, provedor.nome, conferido.devolucoes) };
}

type Desfecho = { resultado: ResultadoDoPix; cobranca: LinhaDaCobranca | null; texto?: string; fim?: { estado: "expirada" | "cancelada"; motivo: MotivoDoFimPix } };

/**
 * Um pagamento do provedor (de um aviso autêntico ou achado pela conferência). Idempotente pelo
 * identificador do pagamento: trava pelo identificador e confere se ele já teve um tratamento com efeito
 * (o índice único pix_aviso_um_efeito garante o mesmo no banco). Ordem das travas: pedido, caixa, cobrança
 * (pedido primeiro como o receber; caixa antes da cobrança como o fechamento).
 */
export async function tratarPagamentoPix(db: Banco, provedorNome: string, pg: PagamentoDoProvedor, origem: "aviso" | "conferencia"): Promise<ResultadoDoPix> {
  const tratar = () => db.transaction().execute(async (trx): Promise<{ resultado: ResultadoDoPix; fechar: { pedidoId: number; cobrancaId: number } | null }> => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`pix:${provedorNome}:${pg.idPagamento}`}))`.execute(trx);
    const registrar = (resultado: ResultadoDoPix | "repetido", cobrancaId: number | null, alertaId: string | null, lojaPagamentoId: number | null = null) =>
      sql`INSERT INTO pix_aviso (provedor, origem, autentico, id_pagamento, txid, valor_centavos, pago_em, cobranca_id, loja_pagamento_id, resultado, alerta_id)
        VALUES (${provedorNome}, ${origem}, true, ${pg.idPagamento}, ${pg.txid}, ${pg.valorCentavos}, ${pg.pagoEm}, ${cobrancaId}, ${lojaPagamentoId}, ${resultado}, ${alertaId}::bigint)`.execute(trx);

    // 1. Já tratado (aviso repetido, em sequência ou ao mesmo tempo): nada muda.
    const ja = (
      await sql<{ cobranca_id: number | null; loja_pagamento_id: number | null; resultado: string }>`
        SELECT cobranca_id, loja_pagamento_id, resultado FROM pix_aviso
        WHERE provedor = ${provedorNome} AND id_pagamento = ${pg.idPagamento} AND resultado NOT IN ('repetido', 'recusado') LIMIT 1`.execute(trx)
    ).rows[0];
    if (ja) {
      await registrar("repetido", ja.cobranca_id, null, ja.loja_pagamento_id);
      const pedido = ja.resultado === "pago" && ja.cobranca_id ? (await lerCobranca(trx, ja.cobranca_id))!.pedido_id : null;
      return { resultado: "repetido", fechar: pedido && ja.cobranca_id ? { pedidoId: pedido, cobrancaId: ja.cobranca_id } : null };
    }

    // 2. De qual cobrança?
    const achada = pg.txid
      ? (
          await sql<{ id: number; pedido_id: number; unidade_id: number; sessao_id: number }>`
            SELECT id, pedido_id, unidade_id, sessao_id FROM pix_cobranca WHERE txid = ${pg.txid} AND provedor = ${provedorNome}`.execute(trx)
        ).rows[0]
      : undefined;
    // 2b. Da loja online (E27, decisão 0057): a confirmação libera o pedido para a cozinha (ou o deixa para devolver).
    const online = !achada && pg.txid ? await pagamentoOnlineDoTxid(trx, provedorNome, pg.txid) : null;
    if (online) {
      const r = await tratarPagamentoOnlineNaTrx(trx, online, pg);
      await registrar(r.desfecho, null, r.alertaId, online);
      return { resultado: r.desfecho, fechar: null };
    }
    if (!achada) {
      const texto = `Pix de ${reais(pg.valorCentavos)} recebido sem cobrança do sistema (pagamento ${pg.idPagamento}). Não entrou em nenhuma conta: confira no banco e decida se devolve ou aceita.`;
      // Sem cobrança não há loja: a conta Pix é da empresa, então UM alerta, na primeira loja cadastrada (hipótese 8
      // da decisão 0043; com uma conta Pix por loja, a parte 2 manda para a loja da conta).
      const unidade = (await sql<{ id: number }>`SELECT id FROM unidade ORDER BY id LIMIT 1`.execute(trx)).rows[0]!;
      const alertaId = await criarAlerta(trx, { unidadeId: unidade.id, paraCargos: PARA_A_GERENCIA, tipo: "caixa.pix", texto, dados: { resultado: "txid_desconhecido", idPagamento: pg.idPagamento, valorCentavos: pg.valorCentavos } });
      await registrar("txid_desconhecido", null, alertaId);
      return { resultado: "txid_desconhecido", fechar: null };
    }

    // 3. Trava pedido, caixa e cobrança (nesta ordem: o fechamento do caixa trava o caixa e depois as cobranças), e decide.
    const pedido = (await sql<{ canal: string }>`SELECT canal FROM pedido WHERE id = ${achada.pedido_id} FOR UPDATE`.execute(trx)).rows[0]!;
    const caixaFechado = (await sql<{ fechada_em: Date | null }>`SELECT fechada_em FROM caixa_sessao WHERE id = ${achada.sessao_id} FOR SHARE`.execute(trx)).rows[0]!.fechada_em !== null;
    const c = (await lerCobranca(trx, achada.id, true))!;
    let d: Desfecho;
    if (c.estado === "paga") d = { resultado: "conta_ja_paga", cobranca: c, texto: "esta cobrança já tinha sido paga por outro pagamento" };
    // Vencida aqui, mas paga dentro do prazo (a confirmação do banco atrasou): o alerta diz isso.
    else if (c.estado === "expirada") d = { resultado: "cobranca_expirada", cobranca: c, texto: pg.pagoEm.getTime() <= c.expira_em.getTime() ? "no_prazo" : undefined };
    else if (c.estado === "cancelada") d = { resultado: "cobranca_cancelada", cobranca: c, texto: c.motivo_fim ?? undefined };
    else if (pg.pagoEm.getTime() > c.expira_em.getTime()) d = { resultado: "cobranca_expirada", cobranca: c, fim: { estado: "expirada", motivo: "expirada" } };
    else if (pg.valorCentavos !== c.valor_centavos) d = { resultado: "valor_diferente", cobranca: c, fim: { estado: "cancelada", motivo: "pagamento_para_conferir" } };
    else if (caixaFechado) d = { resultado: "caixa_fechado", cobranca: c, fim: { estado: "cancelada", motivo: "pagamento_para_conferir" } };
    else if (await contaQuitada(trx, c.pedido_id)) d = { resultado: "conta_ja_paga", cobranca: c, fim: { estado: "cancelada", motivo: "pagamento_para_conferir" } };
    else {
      try {
        const g = await gravarPagamentoNaConta(trx, {
          pedidoId: c.pedido_id,
          canal: pedido.canal,
          sessaoId: c.sessao_id,
          forma: "pix",
          valorCentavos: pg.valorCentavos,
          recebidoCentavos: null,
          bandeira: null,
          comprovante: null,
          funcionarioId: null,
          pagador: c.pagador,
          // A idempotência do provedor é pelo identificador do pagamento (e pix_cobranca_id único); a chave
          // é sorteada para nenhum envio do caixa conseguir ocupá-la antes.
          chave: `pix-provedor-${randomUUID()}`,
          autor: { pixCobrancaId: c.id },
        });
        await sql`UPDATE pix_cobranca SET estado = 'paga', motivo_fim = 'paga', id_pagamento = ${pg.idPagamento}, valor_pago_centavos = ${pg.valorCentavos},
          pago_em = ${pg.pagoEm}, encerrada_em = clock_timestamp() WHERE id = ${c.id}`.execute(trx);
        await sql`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados) VALUES ('pagamento.pix_recebido', 'pix_cobranca', ${String(c.id)},
          ${JSON.stringify({ pedidoId: c.pedido_id, pagamentoId: g.pagamentoId, valorCentavos: pg.valorCentavos, quitou: g.quitou, provedor: provedorNome })}::jsonb)`.execute(trx);
        await registrar("pago", c.id, null);
        // Pago + Entregue fecha o pedido na MESMA transação (a tela que vê "paga" já vê o pedido fechado).
        if (g.quitou) await fecharPedidoNaTransacao(trx, c.pedido_id, { pixCobrancaId: c.id }, "pagamento.marcar_pago");
        return { resultado: "pago", fechar: null };
      } catch (e) {
        if (!(e instanceof ErroDeRegra)) throw e;
        // A regra recusou antes de gravar (a conta mudou depois de gerar o Pix): o dinheiro entrou, alerta.
        d = { resultado: "conta_mudou", cobranca: c, texto: e.message, fim: { estado: "cancelada", motivo: "pagamento_para_conferir" } };
      }
    }
    if (d.fim)
      await sql`UPDATE pix_cobranca SET estado = ${d.fim.estado}, motivo_fim = ${d.fim.motivo}, encerrada_em = clock_timestamp() WHERE id = ${c.id} AND estado = 'aguardando'`.execute(trx);
    const rotulo = (await calcularConta(trx, c.pedido_id)).rotulo;
    const alertaId = await criarAlerta(trx, {
      unidadeId: c.unidade_id,
      paraCargos: PARA_A_GERENCIA,
      tipo: "caixa.pix",
      texto: textoDoAlerta(d.resultado, rotulo, pg.valorCentavos, c.valor_centavos, d.texto),
      dados: { resultado: d.resultado, cobrancaId: c.id, pedidoId: c.pedido_id, idPagamento: pg.idPagamento, valorCentavos: pg.valorCentavos },
    });
    await registrar(d.resultado, c.id, alertaId);
    return { resultado: d.resultado, fechar: null };
  });
  let fim: Awaited<ReturnType<typeof tratar>>;
  try {
    if (!pagamentoValido(pg)) throw new Error("Pagamento Pix com dados inválidos.");
    fim = await tratar();
  } catch (e) {
    // O Pix do totem que o provedor disse pago e cuja confirmação falhou (dados do provedor inválidos, ou o erro da transação; vai
    // ser tentada de novo pelo aviso repetido ou pela conferência): o fato fica gravado, fora da transação desfeita, e a equipe é
    // avisada depois de 2 minutos se continuar sem confirmar (decisão 0066, H270 a H274). Só grava; o erro continua o mesmo.
    await marcarPagoVistoNoTotem(db, provedorNome, (pg as Partial<PagamentoDoProvedor> | undefined)?.txid, origem, (pg as Partial<PagamentoDoProvedor> | undefined)?.pagoEm);
    throw e;
  }
  // Aviso repetido de um pagamento já dado: tenta fechar de novo (como o reenvio do receber do caixa).
  if (fim.fechar) await tentarFecharPedido(db, fim.fechar.pedidoId, { pixCobrancaId: fim.fechar.cobrancaId }, "pagamento.marcar_pago");
  return fim.resultado;
}

/** O motivo real do cancelamento, no alerta do pagamento que chegou depois. */
const PORQUE_CANCELOU: Record<string, string> = {
  substituida: "o caixa gerou outro Pix para a mesma conta",
  receber_de_outro_jeito: "o caixa recebeu de outro jeito",
  caixa_fechado: "o caixa de quem gerou foi fechado antes de o banco confirmar",
  pagamento_para_conferir: "já tinha chegado um pagamento para conferir nela",
};

function textoDoAlerta(r: ResultadoDoPix, rotulo: string, pago: number, cobrado: number, extra?: string): string {
  const base = `Pix de ${reais(pago)} recebido para ${rotulo}`;
  const decidir = "Confira no banco e decida se devolve ou aceita.";
  switch (r) {
    case "valor_diferente":
      return `${base}, mas a cobrança era de ${reais(cobrado)}. A conta não foi marcada como paga. ${decidir}`;
    case "cobranca_expirada":
      return extra === "no_prazo"
        ? `${base}, pago dentro do prazo, mas a confirmação do banco chegou depois que o sistema deu a cobrança como vencida. Não entrou na conta. ${decidir}`
        : `${base} numa cobrança que já tinha vencido. Não entrou na conta. ${decidir}`;
    case "cobranca_cancelada":
      return `${base} numa cobrança que tinha sido cancelada (${PORQUE_CANCELOU[extra ?? ""] ?? "o caixa gerou outra ou recebeu de outro jeito"}). Não entrou na conta. ${decidir}`;
    case "conta_ja_paga":
      return `${base}, mas ${extra ?? "a conta já estava paga"}. Não foi cobrado duas vezes. ${decidir}`;
    case "caixa_fechado":
      return `${base} depois que o caixa de quem gerou o Pix fechou. Não entrou na conta. ${decidir}`;
    case "conta_mudou":
      return `${base}, mas a conta mudou depois de gerar o Pix (${extra ?? "o valor não cabe mais"}). Não entrou na conta. ${decidir}`;
    default:
      return `${base}. ${decidir}`;
  }
}

// ---------------------------------------------------------------- conferência de segurança (worker)

/** Limites da conferência (hipóteses da decisão 0043). */
export const CONFERENCIA_PIX = { porVolta: 20, intervaloSegundos: 60, esperaInicialSegundos: 20, margemDeExpiracaoSegundos: 60, encerradasMinutos: 30 } as const;

/**
 * Aviso perdido: consulta no provedor as cobranças aguardando (no máximo 20 por volta, cada uma no máximo a
 * cada 60 s, e só depois de 20 s de vida), trata o pagamento achado como um aviso e expira as vencidas (só
 * depois de consultar: um pagamento do último segundo não se perde).
 * Também as ENCERRADAS sem pagamento (canceladas por qualquer motivo, ou vencidas) até 30 minutos depois da
 * validade: o QR continua pagável no banco até vencer e o aviso pode ter se perdido (ex.: banco fora do ar no
 * fechamento do caixa). Pagamento achado numa encerrada vira o alerta de sempre; nunca Pago, nunca duas vezes.
 * `parar`: o worker está encerrando; para entre uma cobrança e outra (as que faltam vão na próxima volta).
 */
export async function conferirCobrancasPix(
  db: Banco,
  provedor: ProvedorPix,
  opcoes: { porVolta?: number; intervaloSegundos?: number; esperaInicialSegundos?: number; margemDeExpiracaoSegundos?: number; encerradasMinutos?: number; esperaDoProvedorMs?: number; parar?: () => boolean } = {},
): Promise<{ consultadas: number; pagas: number; alertas: number; expiradas: number; falhas: number }> {
  const o = { ...CONFERENCIA_PIX, esperaDoProvedorMs: ESPERA_DO_PROVEDOR_MS, ...opcoes };
  const r = { consultadas: 0, pagas: 0, alertas: 0, expiradas: 0, falhas: 0 };
  const lista = (
    await sql<{ id: number; txid: string; vencida: boolean; aguardando: boolean }>`
      SELECT c.id, c.txid, c.expira_em + make_interval(secs => ${o.margemDeExpiracaoSegundos}) < clock_timestamp() AS vencida, c.estado = 'aguardando' AS aguardando
      FROM pix_cobranca c
      WHERE c.provedor = ${provedor.nome}
        AND (c.estado = 'aguardando'
          OR (c.estado IN ('cancelada', 'expirada') AND c.motivo_fim <> 'pagamento_para_conferir'
            AND c.expira_em + make_interval(mins => ${o.encerradasMinutos}) >= clock_timestamp()
            AND NOT EXISTS (SELECT 1 FROM pix_aviso a WHERE a.cobranca_id = c.id AND a.resultado NOT IN ('repetido', 'recusado'))))
        AND coalesce(c.conferida_em, c.gerada_em) <= clock_timestamp() - make_interval(secs => ${o.intervaloSegundos})
        AND c.gerada_em <= clock_timestamp() - make_interval(secs => ${o.esperaInicialSegundos})
      -- As que esperam pagamento primeiro: as encerradas nunca tiram a vez delas.
      ORDER BY (c.estado <> 'aguardando'), coalesce(c.conferida_em, c.gerada_em), c.id LIMIT ${o.porVolta}`.execute(db)
  ).rows;
  const log = (c: { id: number }, erro: unknown) =>
    console.error(JSON.stringify({ nivel: "erro", mensagem: "falha na conferência do Pix", cobrancaId: c.id, erro: (erro as Error)?.message }));
  for (const c of lista) {
    if (opcoes.parar?.()) break;
    // 1. Consulta, com limite de tempo: um banco mudo conta como falha e a volta segue.
    let s: Awaited<ReturnType<ProvedorPix["consultarCobranca"]>> | undefined;
    try {
      s = await comLimite(provedor.consultarCobranca(c.txid), o.esperaDoProvedorMs);
      r.consultadas++;
    } catch (erro) {
      r.falhas++;
      log(c, erro);
    }
    try {
      if (s?.situacao === "paga") {
        const res = await tratarPagamentoPix(db, provedor.nome, s.pagamento, "conferencia");
        if (res === "pago") {
          r.pagas++;
          continue;
        }
        // Sem efeito nesta cobrança (o pagamento já tinha sido tratado: "repetido") ou alerta: segue para os passos 2 e 3.
        // Revisão das filas (PR 461): antes saía aqui sem mexer na cobrança; a "repetida" continuava aguardando com a mesma
        // hora, era a primeira de toda volta, nunca vencia e, com 20 delas, nenhuma outra cobrança era conferida.
        if (res !== "repetido") r.alertas++;
      }
      // 2. Vencida (com a margem) expira mesmo se a consulta falhou: nunca como paga; um pagamento que o banco
      //    avisar depois vira alerta. O banco dizer "expirada" também expira.
      if (c.aguardando && (c.vencida || s?.situacao === "expirada")) {
        const e = await sql`UPDATE pix_cobranca SET estado = 'expirada', motivo_fim = 'expirada', encerrada_em = clock_timestamp(), conferida_em = clock_timestamp()
          WHERE id = ${c.id} AND estado = 'aguardando' RETURNING id`.execute(db);
        r.expiradas += e.rows.length;
        continue;
      }
    } catch (erro) {
      if (s !== undefined) r.falhas++;
      log(c, erro);
    }
    // 3. Consultada (ou tentada): vai para o fim da fila, com ou sem falha.
    await sql`UPDATE pix_cobranca SET conferida_em = clock_timestamp() WHERE id = ${c.id} AND estado <> 'paga'`.execute(db).catch((erro: unknown) => log(c, erro));
  }
  return r;
}
