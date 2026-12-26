/**
 * A porta do CARTÃO PRESENCIAL (Totem T5, primeira parte; decisão 0066, H10, H33 e H80 a H87): a maquininha (ou pinpad) ao
 * lado do totem, comandada pelo nosso sistema. Nenhuma adquirente foi escolhida (as respostas às perguntas de
 * `cerebro/frentes/totens-pesquisa/perguntas-para-adquirentes.md` ainda não voltaram) e o aparelho não foi testado na loja
 * (RC-04). Por isso o sistema conversa com ela SÓ por esta interface, com o mínimo que pedem as perguntas eliminatórias
 * (as marcadas com ★, de 1 a 6) e mais as 9, 11 e 19, que esta porta também exige:
 *   1. INICIAR uma cobrança num terminal: o valor em centavos e a NOSSA referência, que é a chave de idempotência (a
 *      mesma referência nunca cobra duas vezes; pergunta 9);
 *   2. CONSULTAR a situação pela referência (quando o aviso se perde; perguntas 6 e 12);
 *   3. CANCELAR antes da aprovação (o cliente desistiu; pergunta 11);
 *   4. DEVOLVER o valor inteiro de um pagamento aprovado (pergunta 19; devolução parcial o sistema não faz em lugar
 *      nenhum hoje, então a porta não tem);
 *   5. CONFERIR o aviso autenticado do provedor (servidor a servidor, assinatura conferida; pergunta 5).
 * Os tipos de pagamento e de devolução são os MESMOS do Pix e do cartão online (pix-provedor.ts, decisão 0058): nenhum
 * campo novo, nenhum nome de campo, endereço ou formato de adquirente. Cada adaptador (quando houver) traduz o dele.
 *
 * A REGRA QUE NÃO MUDA: "aprovado" só vale vindo do provedor, por `conferirAviso` (aviso autêntico) ou por
 * `consultarCobranca` (o nosso servidor perguntando ao dele). Nunca pela tela do totem, pelo app do aparelho nem por um
 * resultado que o terminal entregue localmente ao totem: o totem não é confiável para dizer que foi pago.
 *
 * AINDA A CONFIRMAR COM AS ADQUIRENTES (perguntas-para-adquirentes.md; o adaptador real só nasce com as respostas por
 * escrito e o aparelho testado na loja):
 *   - modelo de integração: comandado pela nuvem, TEF com pinpad ou app no aparelho (7). Se o resultado só voltar pelo
 *     aparelho, sem aviso servidor a servidor, a adquirente não serve (5, eliminatória);
 *   - como provar que o aviso veio dela: assinatura, chave ou certificado (5); a tolerância de hora do aviso;
 *   - se a referência nossa é única do lado dela e recusa a repetida (9); o tamanho e os caracteres aceitos;
 *   - os estados que ela tem e como cada um se traduz nos cinco daqui (10); o prazo para o cliente pagar (10);
 *   - se dá para cancelar pelo sistema a cobrança que está no aparelho (11) e o que acontece se o cliente aprova no
 *     mesmo instante do cancelamento;
 *   - queda de internet no meio do pagamento (12) e aprovação sem internet, que queremos DESLIGADA (13);
 *   - se o terminal aceita uma cobrança nova com outra ainda esperando (a porta não supõe nada: o motor cancela antes);
 *   - como identificar cada terminal (número de série, código no painel dela) (15);
 *   - devolução pelo sistema, de crédito, débito e vale, e se ela também chega por aviso e por consulta (19 e 21);
 *   - ambiente de teste (sandbox) com cartões e avisos de teste, para o adaptador passar no MESMO contrato de testes do
 *     simulador (14);
 *   - vale-refeição e alimentação pelo mesmo comando (4) e que dados do cliente ela manda (31: a porta não recebe nenhum).
 *
 * Hoje só existe o provedor de SIMULAÇÃO (cartao-presencial-simulador.ts), que nunca liga em produção. Desde a T5-2a
 * (H240 a H249) a porta está ligada ao "Pagar" do totem pelo motor do cartão (totem-cartao.ts), só com o simulador.
 */
import { ambientePermiteSimulador, pagamentoValido, type Ambiente, type AvisoRecebido, type DevolucaoDoProvedor, type PagamentoDoProvedor, type ProvedorDePagamento } from "./pix-provedor";

/**
 * A situação de uma cobrança no terminal. "aguardando": o valor está no aparelho, o cliente ainda não pagou (até
 * `expiraEm`). "conferir" (Totem T5-2a, H242): o provedor não deu um resultado em que o sistema possa confiar sozinho
 * ("acao_no_terminal": o `action_required` do Mercado Pago Point, o resultado ficou só na tela da maquininha;
 * "resposta_inesperada": o adaptador recebeu uma situação que não sabe traduzir). NUNCA libera nada: a equipe confere, e
 * só a confirmação autenticada que vier depois (consulta) vale; para a regra dos avisos é final (outra final depois dela é
 * "conflito"). As outras são FINAIS: uma cobrança que saiu de "aguardando" nunca muda mais sozinha (H82).
 */
export type SituacaoPresencial =
  /** `noTerminal`: o valor já está na tela da maquininha (o cliente pode estar pagando: o cancelamento pode não valer, H243). */
  | { situacao: "aguardando"; expiraEm: Date; noTerminal?: boolean }
  | { situacao: "conferir"; motivo: "acao_no_terminal" | "resposta_inesperada" }
  | { situacao: "aprovado"; pagamento: PagamentoDoProvedor }
  | { situacao: "recusado" }
  | { situacao: "cancelado" }
  | { situacao: "expirado" };

/**
 * Como cada adaptador traduz as situações da adquirente para as daqui (decisão do responsável de 26/12/2026: a maquininha é a
 * Mercado Pago Point; docs/integracoes/mercado-pago-point-perguntas.md). Situações da ordem no Mercado Pago Point:
 *   - `created`          -> "aguardando" (noTerminal: false): a ordem existe e ainda não chegou ao aparelho;
 *   - `at_terminal`      -> "aguardando" (noTerminal: true): o valor está na tela da maquininha;
 *   - `action_required`  -> "conferir" (motivo "acao_no_terminal"): o resultado ficou só na tela do aparelho; nunca libera
 *                           nada (H242);
 *   - `processed`        -> "aprovado", com o pagamento (o identificador do pagamento, a nossa referência e o valor pago);
 *   - `failed`           -> "recusado" (nada cobrado);
 *   - `canceled`         -> "cancelado" (pela API ou no próprio aparelho);
 *   - `expired`          -> "expirado";
 *   - `refunded`         -> "aprovado", com o MESMO pagamento: a devolução não muda a cobrança; ela é acompanhada pela
 *                           devolução (`devolver` / `consultarDevolucao` e as devoluções do aviso), sempre do valor inteiro.
 * Qualquer outra situação: "conferir" (motivo "resposta_inesperada"); nunca libera nada.
 */
export type SituacaoFinalPresencial = Exclude<SituacaoPresencial, { situacao: "aguardando" }>;

/** Uma cobrança que mudou, como o aviso conta: a referência, a situação final e a hora no provedor. */
export type MudancaPresencial = { referencia: string; em: Date } & SituacaoFinalPresencial;

/**
 * Um aviso autêntico traz cobranças que mudaram e devoluções (uma das duas listas pode vir vazia). O motor usa de cada cobrança
 * SÓ a referência: ele consulta o provedor e decide pela consulta (H240). Um adaptador cujo aviso só traz o identificador da
 * ordem dele (Mercado Pago Point: `data.id`, e a assinatura não cobre o corpo) monta a mudança consultando a ordem.
 */
export type AvisoPresencialConferido =
  | { autentico: true; cobrancas: MudancaPresencial[]; devolucoes: DevolucaoDoProvedor[] }
  | { autentico: false; motivo: string };

/** O que se pede ao iniciar uma cobrança. A `referencia` é a NOSSA chave de idempotência (uma por tentativa de pagar). */
export type InicioPresencial = { terminal: string; referencia: string; valorCentavos: number; validadeSegundos: number; descricao: string };

export interface ProvedorCartaoPresencial extends Pick<ProvedorDePagamento, "nome" | "simulacao" | "devolver" | "consultarDevolucao"> {
  /**
   * Manda o valor ao terminal. A MESMA referência de novo devolve a MESMA cobrança, na situação em que estiver (nunca
   * cobra duas vezes); a mesma referência com outro valor ou outro terminal é recusada com erro. O terminal aceita UMA
   * cobrança esperando por vez (H243; o 409 do Mercado Pago Point): outra referência no mesmo terminal com uma esperando
   * dá o erro `TerminalOcupado` (nada foi cobrado). A idempotência da referência vale por 24 horas (H244): depois disso, a
   * mesma referência é recusada (o sistema usa uma referência nova por tentativa e nunca repete).
   */
  iniciarCobranca(e: InicioPresencial): Promise<SituacaoPresencial>;
  /**
   * A situação agora, perguntada ao provedor (nula: ele não conhece essa referência). É ELA que decide (H240): o aviso só
   * "acorda" o sistema, porque a assinatura do aviso de uma adquirente pode não cobrir o corpo (Mercado Pago Point).
   */
  consultarCobranca(referencia: string): Promise<SituacaoPresencial | null>;
  /**
   * PEDE o cancelamento da cobrança que ainda está esperando. Devolve a situação que ficou: "cancelado"; a final que já
   * existia (se o cliente aprovou antes, devolve "aprovado" e NADA é cancelado: o dinheiro só volta por `devolver`); ou
   * ainda "aguardando" (o 202 do Mercado Pago Point) ou "conferir": o terminal não cancelou agora (o pagamento já estava em andamento e o aparelho o
   * priorizou, H243). Por isso o cancelamento só vale depois de CONFIRMADO pela consulta (o motor consulta logo depois).
   * Nula: o provedor não conhece essa referência.
   */
  cancelarCobranca(referencia: string): Promise<SituacaoPresencial | null>;
  /**
   * Confere a autenticidade do aviso e diz QUAIS referências mudaram. As situações que ele traz não decidem nada no motor
   * (H240): o motor consulta cada referência; e as devoluções do aviso também só acordam: o motor consulta cada uma por
   * `consultarDevolucao` (revisão do PR 633, L3).
   */
  conferirAviso(aviso: AvisoRecebido): Promise<AvisoPresencialConferido>;
}

/** O terminal já tem uma cobrança esperando (H243): nada foi mandado; termine ou cancele a anterior antes. */
export class TerminalOcupado extends Error {
  constructor() {
    super("O terminal já tem uma cobrança esperando.");
    this.name = "TerminalOcupado";
  }
}

/** O prazo que o provedor aceita para a cobrança (H244; Mercado Pago Point: de 30 segundos a 3 horas). */
export const VALIDADE_PRESENCIAL_SEGUNDOS = { minimo: 30, maximo: 3 * 3600 } as const;

/**
 * O erro que um controle de teste (ou um adaptador) pode dar ao tentar aprovar uma cobrança que JÁ terminou (cancelada,
 * recusada, expirada). É o único erro que o contrato de testes aceita nessa hora: qualquer outro (chave duplicada, falha do
 * banco) reprova. O simulador não usa: ele devolve a situação final que já existia.
 */
export class CobrancaPresencialJaTerminada extends Error {
  constructor(readonly situacao: SituacaoFinalPresencial["situacao"]) {
    super(`A cobrança já terminou (${situacao}).`);
    this.name = "CobrancaPresencialJaTerminada";
  }
}

export type AmbienteDoCartaoPresencial = Ambiente & Partial<Record<"ERP_CARTAO_PRESENCIAL_PROVEDOR", string>>;

/**
 * Qual provedor de cartão presencial a configuração pede (ERP_CARTAO_PRESENCIAL_PROVEDOR). Como no Pix e no cartão online:
 * só nos testes automáticos e no treino o simulador é o padrão; nos outros ambientes é declarado. A trava de produção é a
 * mesma (`ambientePermiteSimulador` e infra/conferir-sem-simulador.sh).
 */
export function cartaoPresencialPedido(env: AmbienteDoCartaoPresencial = process.env as AmbienteDoCartaoPresencial): string | null {
  const v = env.ERP_CARTAO_PRESENCIAL_PROVEDOR?.trim();
  if (v) return v;
  if (env.ERP_AMBIENTE === "treino") return "simulador";
  return env.NODE_ENV === "test" && env.ERP_AMBIENTE === undefined ? "simulador" : null;
}

export const ambientePermiteCartaoPresencialSimulado = (env: AmbienteDoCartaoPresencial = process.env as AmbienteDoCartaoPresencial) => ambientePermiteSimulador(env);

const REFERENCIA = /^[A-Za-z0-9]{1,35}$/;
const TERMINAL = /^[A-Za-z0-9_-]{1,64}$/;

/** A referência tem o formato que o sistema usa (o mesmo do txid e da referência do cartão online). */
export const referenciaPresencialValida = (r: string) => typeof r === "string" && REFERENCIA.test(r);
/** O identificador do terminal: opaco para o sistema (o formato real depende da adquirente; pergunta 15). */
export const terminalValido = (t: string) => typeof t === "string" && TERMINAL.test(t);

/** Confere o pedido ANTES de mandar ao provedor (defesa: nada estranho sai do sistema). */
export function conferirInicioPresencial(e: InicioPresencial): void {
  if (!terminalValido(e.terminal)) throw new Error("Cartão presencial: terminal inválido.");
  if (!referenciaPresencialValida(e.referencia)) throw new Error("Cartão presencial: referência inválida.");
  if (!Number.isInteger(e.valorCentavos) || e.valorCentavos < 1 || e.valorCentavos > 100_000_000) throw new Error("Cartão presencial: valor inválido.");
  if (!Number.isInteger(e.validadeSegundos) || e.validadeSegundos < VALIDADE_PRESENCIAL_SEGUNDOS.minimo || e.validadeSegundos > VALIDADE_PRESENCIAL_SEGUNDOS.maximo)
    throw new Error("Cartão presencial: validade inválida.");
  if (typeof e.descricao !== "string" || e.descricao.length > 140 || /\p{Cc}/u.test(e.descricao)) throw new Error("Cartão presencial: descrição inválida.");
}

/**
 * Confere a situação que o adaptador devolveu (defesa: um adaptador com defeito não grava lixo). Um "aprovado" só vale
 * com o pagamento válido E da referência pedida (`txid` = a nossa referência, como no cartão online).
 */
export function situacaoPresencialValida(s: SituacaoPresencial, referencia: string): boolean {
  switch (s?.situacao) {
    case "aguardando":
      return s.expiraEm instanceof Date && !Number.isNaN(s.expiraEm.getTime());
    case "aprovado":
      return pagamentoValido(s.pagamento) && s.pagamento.txid === referencia;
    case "conferir":
      return s.motivo === "acao_no_terminal" || s.motivo === "resposta_inesperada";
    case "recusado":
    case "cancelado":
    case "expirado":
      return true;
    default:
      return false;
  }
}

/**
 * O que fazer quando chega uma situação (de aviso ou de consulta) para uma cobrança que já tem uma gravada (H82). Avisos
 * chegam repetidos e fora de ordem; a regra é a mesma para qualquer adquirente:
 * - "igual": nada muda (aviso repetido; a aprovação repetida não paga duas vezes);
 * - "mudar": a gravada era "aguardando" (ou nada) e a nova é final;
 * - "ignorar": a nova é "aguardando" e a gravada já é final (aviso velho, fora de ordem);
 * - "conflito": duas finais diferentes para a mesma referência (ex.: "cancelado" depois de "aprovado"). Nada muda
 *   sozinho: o motor consulta o provedor e avisa a gerência. Se uma delas é "aprovado", o dinheiro pode ter entrado.
 */
export function combinarSituacaoPresencial(gravada: SituacaoPresencial | null, nova: SituacaoPresencial): "igual" | "mudar" | "ignorar" | "conflito" {
  if (gravada === null || gravada.situacao === "aguardando") return nova.situacao === "aguardando" ? "igual" : "mudar";
  if (nova.situacao === "aguardando") return "ignorar";
  if (gravada.situacao !== nova.situacao) return "conflito";
  if (gravada.situacao === "aprovado" && nova.situacao === "aprovado")
    return gravada.pagamento.idPagamento === nova.pagamento.idPagamento && gravada.pagamento.valorCentavos === nova.pagamento.valorCentavos ? "igual" : "conflito";
  return "igual";
}
