/**
 * Prestação de contas do motoboy e a regra de quanto ele recebe (E29 parte 3, decisão 0073; RC-14). O que as telas recebem
 * do servidor e a conta do valor de cada entrega (a mesma do banco, `entrega_valor_pela_regra`). Sem banco: pode ir para o
 * navegador. Dinheiro sempre em centavos inteiros.
 *
 * A regra (H19, respondida em 24/12/2026: os sócios decidem na gestão): Nasce "a definir" e só os sócios cadastram. Os formatos são
 * só opções de cadastro; nenhum valor vem preenchido.
 */
import type { RecebimentoNoCaixa } from "./entregas-na-entrega-comum";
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
/** A diferença (ajustes do financeiro): a SOMA das diferenças de uma prestação vai até R$ 10.000,00 para mais ou para menos. */
export const MAXIMO_DA_DIFERENCA_CENTAVOS = 1_000_000;
/** Justificativa da diferença: ao menos 10 letras (espaços, invisíveis, números e pontuação não contam), até 300 caracteres. */
export const JUSTIFICATIVA_MINIMA = 10;
export const JUSTIFICATIVA_MAXIMA = 300;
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

/** Uma entrega na prestação, como o CAIXA vê: sem valores (RC-12; revisão do PR 409, M1). */
export type EntregaNaPrestacao = {
  entregaId: number;
  saidaId: number;
  pedidoId: number;
  /** "Entrega: Ana" (o primeiro nome do cliente). */
  rotulo: string;
  bairro: string;
  resultado: ResultadoNaPrestacao;
  motivo: string | null;
  /** Horas do servidor: o Saí e o fim (Entregue, Não entregue ou o cancelamento do pedido). */
  saiuEm: string;
  fimEm: string;
};

/** A prévia do caixa: as entregas, sem valores. */
export type PreviaDaPrestacao = {
  motoboyId: number;
  motoboy: string;
  modo: ModoDaPrestacao;
  saidaId: number | null;
  entregas: EntregaNaPrestacao[];
  entregues: number;
  naoEntregues: number;
  canceladas: number;
  /** Entregas do motoboy ainda na rua (ou atribuídas e não saídas): ficam para a próxima prestação. */
  naRua: number;
  /**
   * O que impede fechar (nulo: pode fechar). Hoje: um bairro sem valor na regra por bairro dos sócios (revisão do PR 409, M5):
   * "Falta o valor do bairro X na regra dos motoboys: peça a um sócio."
   */
  impedimento: string | null;
  /**
   * O dinheiro DOS CLIENTES que o motoboy trouxe (pagar na entrega, parte 5, H66): cada pedido entregue destas entregas, com a
   * forma, o valor e o troco, e se o caixa já recebeu e marcou Pago (ou registrou a falta). `aReceberCentavos`: a soma do que
   * ainda não foi marcado Pago. Separado do que a casa deve ao motoboy (só no financeiro; H40). A prestação não fecha com
   * recebimento sem Pago nem falta.
   */
  dinheiro: { pagarNaEntrega: boolean; aReceberCentavos: number; recebimentos: RecebimentoNoCaixa[] };
};

export type SaidaParaPrestar = { saidaId: number; criadaEm: string; paraPrestar: number; naRua: number };

export type MotoboyParaPrestar = {
  motoboyId: number;
  nome: string;
  /** Entregas terminadas e ainda não prestadas (de qualquer data: nada some com o tempo; revisão do PR 409, M4). */
  paraPrestar: number;
  /** Das para prestar, as de saídas com mais de 30 dias (aparecem em destaque). */
  antigas: number;
  naRua: number;
  saidas: SaidaParaPrestar[];
};

/** Uma prestação fechada, como o caixa vê (sem valores). */
export type PrestacaoFechada = {
  prestacaoId: number;
  motoboyId: number;
  motoboy: string;
  modo: ModoDaPrestacao;
  saidaId: number | null;
  entregas: number;
  entregues: number;
  fechadaPor: string;
  fechadaEm: string;
};

export type TelaDaPrestacao = {
  agora: string;
  motoboys: MotoboyParaPrestar[];
  /** As prestações fechadas nas últimas 24 horas, da mais nova para a mais antiga. */
  fechadas: PrestacaoFechada[];
};

export type ResultadoDoFechamento = { prestacaoId: number; repetida: boolean };

/** Por que o valor de uma prestação está "a definir" (nunca mostrado como R$ 0,00; revisão do PR 409, B4). */
export const MOTIVO_A_DEFINIR = {
  sem_regra: "A regra de quanto o motoboy recebe ainda não foi cadastrada pelos sócios.",
  a_definir: "A regra dos sócios estava \"a definir\" quando a entrega terminou.",
} as const;

export type AjusteDaPrestacao = { diferencaCentavos: number; justificativa: string; por: string; em: string };

/** Uma prestação no financeiro: as entregas, o valor pela regra (por entrega e diárias), os ajustes e o devido. */
export type PrestacaoNoFinanceiro = PrestacaoFechada & {
  /** As regras que valeram (no fim de cada entrega), em frase. */
  regras: string[];
  /** Entregas + diárias pela regra. Nulo: "a definir" (com o motivo). */
  pelaRegraCentavos: number | null;
  motivoADefinir: string | null;
  diariasCentavos: number;
  /**
   * Entregas cujo valor veio de uma versão salva DEPOIS do fim delas (a regra por bairro que trouxe o bairro que faltava; M5):
   * a tela marca, para quem confere saber de onde veio o valor.
   */
  entregasPorVersaoPosterior: number;
  ajustes: AjusteDaPrestacao[];
  ajustesCentavos: number;
  /** Pela regra + ajustes. Nulo: "a definir". */
  devidoCentavos: number | null;
  /** A conta a pagar desta prestação (a que vale, E30 PR 8): o número, se já foi paga e se foi cancelada. Nula: ainda sem conta. */
  conta: { id: number; paga: boolean; cancelada: boolean } | null;
  /** Fechada antes do financeiro (migração 0219): foi paga por fora e não vira conta. */
  antesDoFinanceiro: boolean;
  /** Saiu da fila com o aviso das 3 falhas, sem conta em aberto: lance à mão em Contas a pagar (com o devido). */
  naoVirouConta: boolean;
};

/** O financeiro (a quem tem financeiro.ver): o que a casa deve aos motoboys pelas prestações fechadas no período. */
export type APagarAosMotoboys = {
  de: string;
  ate: string;
  /** Os totais vêm da soma no banco, sem limite (revisão do PR 409, M2). */
  totalCentavos: number;
  prestacoes: number;
  /** Prestações com o valor "a definir": não entram no total. */
  aDefinir: number;
  motoboys: { motoboyId: number; nome: string; devidoCentavos: number; prestacoes: number; aDefinir: number; comAjuste: number }[];
  /** A lista das prestações (as mais novas primeiro), até o limite; `cortada` avisa que há mais. */
  lista: PrestacaoNoFinanceiro[];
  cortada: boolean;
  limite: number;
  /** Quem vê pode registrar a diferença (financeiro.gerenciar). */
  podeAjustar: boolean;
};

/**
 * Conta as letras de verdade (sem espaços, invisíveis, números nem pontuação), para a justificativa da diferença. Os
 * preenchimentos coreanos (U+115F, U+1160, U+3164, U+FFA0) contam como letra no Unicode, mas não aparecem: ficam de fora (2ª
 * rodada da revisão do PR 409), como no banco.
 */
export const letrasDe = (t: string) => (t.replace(/[\u115F\u1160\u3164\uFFA0]/g, "").match(/\p{L}/gu) ?? []).length;
