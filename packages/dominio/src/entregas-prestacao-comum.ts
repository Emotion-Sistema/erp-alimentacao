/**
 * Prestação de contas do motoboy e a regra de quanto ele recebe (E29 parte 3, decisão 0073; RC-14). O que as telas recebem
 * do servidor e a conta do valor de cada entrega (a mesma do banco, `entrega_valor_pela_regra`). Sem banco: pode ir para o
 * navegador. Dinheiro sempre em centavos inteiros.
 *
 * A regra (H19, respondida em 24/12/2026: os sócios decidem na gestão): Nasce "a definir" e só os sócios cadastram. Os formatos são
 * só opções de cadastro; nenhum valor vem preenchido.
 */
import { reais } from "./caixa-comum";

export const FORMATOS_DA_REGRA = ["a_definir", "por_entrega", "por_bairro", "diaria"] as const;
export type FormatoDaRegra = (typeof FORMATOS_DA_REGRA)[number];
export const NOME_DO_FORMATO: Readonly<Record<FormatoDaRegra, string>> = {
  a_definir: "A definir",
  por_entrega: "Valor fixo por entrega",
  por_bairro: "Valor por bairro",
  diaria: "Diária (por dia trabalhado)",
};

/** Limites do cadastro (os mesmos do banco): até R$ 1.000,00 por entrega e R$ 10.000,00 por dia. */
export const MAXIMO_POR_ENTREGA_CENTAVOS = 100_000;
export const MAXIMO_DA_DIARIA_CENTAVOS = 1_000_000;
/** A diferença combinada na conferência: até R$ 10.000,00 para mais ou para menos. */
export const MAXIMO_DA_DIFERENCA_CENTAVOS = 1_000_000;
/** Justificativa da diferença: de 10 a 300 letras. */
export const JUSTIFICATIVA_MINIMA = 10;
export const JUSTIFICATIVA_MAXIMA = 300;
/** A prestação olha as saídas dos últimos 30 dias (o que ficou para trás aparece até lá). */
export const DIAS_PARA_PRESTAR = 30;
/** No máximo 200 entregas numa prestação. */
export const ENTREGAS_POR_PRESTACAO = 200;

export type BairroDaRegra = { bairroId: number; nome: string; valorCentavos: number };

export type RegraDoMotoboy = {
  /** Nulo: nenhuma regra cadastrada ainda ("a definir"). */
  versaoId: number | null;
  formato: FormatoDaRegra;
  porEntregaCentavos: number | null;
  diariaCentavos: number | null;
  /** por_entrega e por_bairro: a tentativa que saiu e não foi entregue também conta. */
  contaNaoEntregue: boolean | null;
  bairros: BairroDaRegra[];
  /** Quem salvou e quando (vale desde então). */
  por: string | null;
  em: string | null;
};

export const REGRA_A_DEFINIR: RegraDoMotoboy = {
  versaoId: null,
  formato: "a_definir",
  porEntregaCentavos: null,
  diariaCentavos: null,
  contaNaoEntregue: null,
  bairros: [],
  por: null,
  em: null,
};

/** A regra em uma frase, para o caixa e o histórico. */
export function descreverRegra(r: Pick<RegraDoMotoboy, "formato" | "porEntregaCentavos" | "diariaCentavos" | "contaNaoEntregue" | "bairros">): string {
  const naoEntregue = r.contaNaoEntregue ? "a não entregue também conta" : "a não entregue não conta";
  switch (r.formato) {
    case "a_definir":
      return "A definir pelos sócios";
    case "por_entrega":
      return `${reais(r.porEntregaCentavos ?? 0)} por entrega (${naoEntregue})`;
    case "por_bairro":
      return `Valor por bairro, ${r.bairros.length} ${r.bairros.length === 1 ? "bairro" : "bairros"} (${naoEntregue})`;
    case "diaria":
      return `Diária de ${reais(r.diariaCentavos ?? 0)} por dia trabalhado`;
  }
}

export const RESULTADOS_NA_PRESTACAO = ["entregue", "nao_entregue", "cancelada"] as const;
export type ResultadoNaPrestacao = (typeof RESULTADOS_NA_PRESTACAO)[number];
export const NOME_DO_RESULTADO: Readonly<Record<ResultadoNaPrestacao, string>> = {
  entregue: "Entregue",
  nao_entregue: "Não entregue",
  cancelada: "Cancelado com ele na rua",
};

/**
 * O valor de uma entrega pela regra (nulo: "a definir"). A mesma conta da função do banco `entrega_valor_pela_regra`
 * (migração 0105): a_definir, nulo; diária, zero (a diária entra à parte, uma por dia); a não entregue (e o cancelado na rua)
 * só conta se a regra disser; por bairro, o valor do bairro (bairro sem valor: nulo).
 */
export function valorDaEntrega(r: Pick<RegraDoMotoboy, "versaoId" | "formato" | "porEntregaCentavos" | "contaNaoEntregue" | "bairros">, resultado: ResultadoNaPrestacao, bairroId: number | null): number | null {
  if (r.versaoId === null || r.formato === "a_definir") return null;
  if (r.formato === "diaria") return 0;
  if (resultado !== "entregue" && !r.contaNaoEntregue) return 0;
  if (r.formato === "por_entrega") return r.porEntregaCentavos;
  return r.bairros.find((b) => b.bairroId === bairroId)?.valorCentavos ?? null;
}

export type TelaDaRegraDoMotoboy = {
  vigente: RegraDoMotoboy;
  /** As versões, da mais nova para a mais antiga (até 30). */
  historico: (RegraDoMotoboy & { descricao: string })[];
  /** Os bairros da área de entrega da loja (para o formato por bairro). */
  bairros: { bairroId: number; nome: string; ativo: boolean }[];
};

export type ModoDaPrestacao = "saida" | "turno";

export type EntregaNaPrestacao = {
  entregaId: number;
  saidaId: number;
  pedidoId: number;
  /** "Entrega: Ana" (o primeiro nome do cliente). */
  rotulo: string;
  bairro: string;
  resultado: ResultadoNaPrestacao;
  motivo: string | null;
  saiuEm: string;
  fimEm: string | null;
  /** Pela regra (nulo: "a definir"). */
  valorCentavos: number | null;
};

export type DiariaNaPrestacao = { dia: string; valorCentavos: number };

export type PreviaDaPrestacao = {
  motoboyId: number;
  motoboy: string;
  modo: ModoDaPrestacao;
  saidaId: number | null;
  regra: { versaoId: number | null; formato: FormatoDaRegra; descricao: string };
  entregas: EntregaNaPrestacao[];
  diarias: DiariaNaPrestacao[];
  /** A soma das entregas e das diárias pela regra. Nulo: "a definir" (não gera lançamento). */
  pelaRegraCentavos: number | null;
  /** Por que está "a definir" (nulo quando há valor). */
  motivoADefinir: string | null;
  /** Entregas do motoboy ainda na rua (ou atribuídas e não saídas): ficam para a próxima prestação. */
  naRua: number;
  /**
   * O dinheiro com o motoboy (o lugar da parte 5, pagar na entrega). Hoje pagar na entrega está desligado: nada a receber
   * dele, e nenhum pedido é marcado Pago aqui.
   */
  dinheiro: { pagarNaEntrega: false; aReceberCentavos: 0 };
};

export type SaidaParaPrestar = { saidaId: number; criadaEm: string; paraPrestar: number; naRua: number };

export type MotoboyParaPrestar = {
  motoboyId: number;
  nome: string;
  /** Entregas terminadas e ainda não prestadas. */
  paraPrestar: number;
  naRua: number;
  saidas: SaidaParaPrestar[];
};

export type PrestacaoFechada = {
  prestacaoId: number;
  motoboyId: number;
  motoboy: string;
  modo: ModoDaPrestacao;
  saidaId: number | null;
  entregas: number;
  entregues: number;
  regra: string;
  pelaRegraCentavos: number | null;
  diferencaCentavos: number;
  devidoCentavos: number | null;
  justificativa: string | null;
  fechadaPor: string;
  fechadaEm: string;
};

export type TelaDaPrestacao = {
  agora: string;
  regra: { versaoId: number | null; formato: FormatoDaRegra; descricao: string };
  motoboys: MotoboyParaPrestar[];
  /** As prestações fechadas nas últimas 24 horas, da mais nova para a mais antiga. */
  fechadas: PrestacaoFechada[];
};

export type ResultadoDoFechamento = { prestacaoId: number; repetida: boolean; devidoCentavos: number | null };

/** O financeiro (a quem tem financeiro.ver): o que a casa deve aos motoboys pelas prestações fechadas no período. */
export type APagarAosMotoboys = {
  de: string;
  ate: string;
  totalCentavos: number;
  /** Prestações fechadas com o valor "a definir" (regra não definida): não entram no total. */
  aDefinir: number;
  motoboys: { motoboyId: number; nome: string; devidoCentavos: number; prestacoes: number; aDefinir: number; comDiferenca: number }[];
  prestacoes: PrestacaoFechada[];
};
