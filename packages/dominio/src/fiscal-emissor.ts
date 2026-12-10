/**
 * A porta do emissor fiscal (E20 parte 1; RC-06; decisão 0048). O provedor fiscal ainda não foi escolhido (o dono e o
 * contador escolhem), então o sistema conversa com ele SÓ por esta interface, com o mínimo que um emissor precisa
 * oferecer: EMITIR uma nota, CONSULTAR a situação de uma nota pela referência e CANCELAR uma nota autorizada.
 * Nenhum nome de campo, endereço, código de rejeição ou formato de provedor aqui: cada adaptador (parte 2) traduz o dele.
 *
 * O que a porta EXIGE de todo adaptador (decisão 0048, seção 1):
 * - a `referencia` é a chave de idempotência: emitir de novo a mesma referência nunca gera outra nota (se o provedor
 *   não garantir isso sozinho, o adaptador consulta antes de emitir);
 * - toda chamada pode ficar sem resposta: o sistema trata qualquer erro ou demora acima do limite como "resposta
 *   desconhecida" e CONSULTA antes de reenviar;
 * - certificado, credenciais e CSC ficam no cofre do servidor (nunca no Git, nos testes ou nos registros).
 *
 * Hoje só existe o emissor de SIMULAÇÃO (fiscal-simulador.ts), para testes e homologação, que nunca liga em produção
 * (a mesma trava do Pix): sem emissor real configurado, as notas pedidas ficam pendentes.
 */
import type { Regime } from "./fiscal-comum";

/** Um item como vai na nota: a venda (preço gravado no pedido) e o cadastro fiscal do produto naquele momento. */
export type ItemParaEmitir = {
  produtoId: number;
  descricao: string;
  quantidade: number;
  unitarioCentavos: number;
  totalCentavos: number;
  ncm: string;
  cfop: string;
  /** CST ou CSOSN, como está no cadastro (qual dos dois vale depende do regime: é do contador). */
  cst: string;
  origem: string;
};

/** O que o sistema manda emitir. Dinheiro em centavos inteiros. Nada do cliente (CPF na nota fica para depois). */
export type NotaParaEmitir = {
  referencia: string;
  ambiente: "homologacao";
  regime: Regime;
  /** Numeração do sistema: série e número já escolhidos; nulo: o emissor numera e devolve. */
  numeracao: { serie: number; numero: number } | null;
  itens: ItemParaEmitir[];
  itensCentavos: number;
  /** Desconto e taxa de serviço: como aparecem na nota é do contador (o adaptador decide com ele). */
  descontoCentavos: number;
  descontoTipo: string | null;
  servicoCentavos: number;
  /** Taxa de entrega do pedido online: como aparece na nota (frete) é do contador (o adaptador decide com ele). */
  entregaCentavos: number;
  totalCentavos: number;
  /** Formas como o sistema registra (dinheiro, pix, debito...): o código fiscal de cada uma é do adaptador. */
  pagamentos: { forma: string; valorCentavos: number }[];
};

/** `autorizadaEm`: a hora da autorização que o emissor informa, se informar (o prazo de cancelamento conta dela). */
export type Autorizacao = { serie: number; numero: number; chave: string; protocolo: string; xml: string | null; autorizadaEm?: Date | null };

/** A resposta de emitir ou consultar. */
export type RespostaDoEmissor =
  | ({ situacao: "autorizada"; /** O emissor já tinha autorizado esta referência (resposta duplicada). */ repetida: boolean } & Autorizacao)
  | { situacao: "rejeitada"; codigo: string; motivo: string }
  | { situacao: "contingencia"; motivo: string }
  | { situacao: "processando" }
  /** Só na consulta: o emissor não conhece a referência (a nota não chegou a ele). */
  | { situacao: "desconhecida" }
  /** Só na consulta: a nota foi cancelada. */
  | { situacao: "cancelada"; protocolo: string };

export type RespostaDoCancelamento = { situacao: "cancelada"; protocolo: string } | { situacao: "recusado"; codigo: string; motivo: string };

export interface EmissorFiscal {
  /** Nome curto do emissor no sistema (vai em cada registro de envio). */
  readonly nome: string;
  /** Verdadeiro só no simulador: as telas avisam que a nota não tem valor fiscal. */
  readonly simulacao: boolean;
  emitir(nota: NotaParaEmitir): Promise<RespostaDoEmissor>;
  consultar(referencia: string): Promise<RespostaDoEmissor>;
  cancelar(e: { referencia: string; motivo: string }): Promise<RespostaDoCancelamento>;
}

/** Ambiente do servidor, pela configuração (nunca pelo que a tela diz). */
export type AmbienteFiscal = Partial<Record<"NODE_ENV" | "ERP_AMBIENTE" | "ERP_FISCAL_PROVEDOR", string>>;

/**
 * O emissor de simulação só liga onde isso foi DECLARADO, como o Pix (decisão 0043): nos testes automáticos
 * (NODE_ENV=test), no `pnpm dev` (ERP_AMBIENTE=desenvolvimento) e na homologação (ERP_AMBIENTE=homologacao). Qualquer
 * outro servidor é tratado como PRODUÇÃO; ERP_AMBIENTE=producao recusa sempre. infra/conferir-sem-simulador.sh confere
 * que a configuração de produção não liga o simulador fiscal.
 */
export function ambientePermiteEmissorSimulado(env: AmbienteFiscal = process.env as AmbienteFiscal): boolean {
  if (env.ERP_AMBIENTE === "producao") return false;
  // Treino (E24, decisão 0050): o simulador é o ÚNICO emissor que liga (emissorFiscalDoAmbiente recusa os outros).
  if (env.ERP_AMBIENTE === "homologacao" || env.ERP_AMBIENTE === "desenvolvimento" || env.ERP_AMBIENTE === "treino") return true;
  return env.NODE_ENV === "test" && env.ERP_AMBIENTE === undefined;
}

/** Qual emissor a configuração pede. Só nos testes automáticos o simulador é o padrão; nos outros, é declarado. */
export function emissorPedido(env: AmbienteFiscal = process.env as AmbienteFiscal): string | null {
  const v = env.ERP_FISCAL_PROVEDOR?.trim();
  if (v) return v;
  // No treino (decisão 0050) o emissor simulado já é o padrão.
  if (env.ERP_AMBIENTE === "treino") return "simulador";
  return env.NODE_ENV === "test" && env.ERP_AMBIENTE === undefined ? "simulador" : null;
}

const CHAVE = /^[A-Za-z0-9-]{1,100}$/;
const TEXTO = (max: number) => (v: unknown) => typeof v === "string" && v.trim().length >= 1 && v.length <= max && !/\p{Cc}/u.test(v);

/** Confere o que o adaptador devolveu (defesa: um adaptador com defeito não grava lixo). Devolve o motivo ou nulo. */
export function respostaInvalida(r: RespostaDoEmissor | RespostaDoCancelamento): string | null {
  switch (r.situacao) {
    case "autorizada":
      if (!Number.isInteger(r.serie) || r.serie < 0 || r.serie > 999999) return "série inválida";
      if (!Number.isInteger(r.numero) || r.numero < 1 || r.numero > 999999999) return "número inválido";
      if (!CHAVE.test(r.chave) || !CHAVE.test(r.protocolo)) return "chave ou protocolo inválido";
      if (r.xml !== null && (typeof r.xml !== "string" || r.xml.length > 1_000_000)) return "XML inválido";
      if (r.autorizadaEm != null && (!(r.autorizadaEm instanceof Date) || Number.isNaN(r.autorizadaEm.getTime()))) return "hora da autorização inválida";
      return null;
    case "rejeitada":
    case "recusado":
      return TEXTO(40)(r.codigo) && TEXTO(1000)(r.motivo) ? null : "código ou motivo inválido";
    case "contingencia":
      return TEXTO(1000)(r.motivo) ? null : "motivo inválido";
    case "cancelada":
      return CHAVE.test(r.protocolo) ? null : "protocolo inválido";
    case "processando":
    case "desconhecida":
      return null;
    default:
      return "situação desconhecida";
  }
}
