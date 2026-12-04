/**
 * Partes do caixa (E17; RC-13; decisão 0038) que a tela também usa: cédulas e moedas, a soma da
 * contagem e o valor em reais. Tudo em centavos inteiros (nunca número com vírgula).
 */

/** Cédulas e moedas do real, em centavos, da maior para a menor. */
export const CEDULAS = [20000, 10000, 5000, 2000, 1000, 500, 200] as const;
export const MOEDAS = [100, 50, 25, 10, 5, 1] as const;
export const DINHEIRO = [...CEDULAS, ...MOEDAS] as const;

/** Quantas de cada cédula ou moeda ({"20000": 1, "500": 4}). */
export type Contagem = Partial<Record<string, number>>;

export const MAX_POR_CEDULA = 9999;

/** Soma da contagem em centavos. Cédula ou moeda que não existe, ou quantidade inválida: erro. */
export function somarContagem(c: Contagem): number {
  let total = 0;
  for (const [k, q] of Object.entries(c)) {
    const valor = Number(k);
    if (!(DINHEIRO as readonly number[]).includes(valor) || String(valor) !== k) throw new Error(`"${k}" não é cédula nem moeda do real.`);
    if (q === undefined) continue;
    if (!Number.isInteger(q) || q < 0 || q > MAX_POR_CEDULA) throw new Error(`Quantidade inválida de ${reais(valor)}.`);
    total += valor * q;
  }
  return total;
}

/** "R$ 1.234,56" a partir de centavos inteiros (negativo com sinal). */
export function reais(centavos: number): string {
  const neg = centavos < 0;
  const c = Math.abs(Math.trunc(centavos));
  const inteiro = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${neg ? "-" : ""}R$ ${inteiro},${String(c % 100).padStart(2, "0")}`;
}

/** Nome da cédula ou moeda: "R$ 200", "R$ 0,25". */
export const nomeDaCedula = (centavos: number): string => (centavos % 100 === 0 ? `R$ ${centavos / 100}` : reais(centavos));

/** Hipóteses da decisão 0038 (a casa muda em Ajustes do caixa). */
export const LIMITE_GAVETA_PADRAO = 50000;
export const CHECKLIST_PADRAO: readonly string[] = [
  "Conferir os horários do dia (loja, delivery e categorias)",
  "Maquininha ligada, com bateria e papel",
  "Troco contado e guardado na gaveta",
];

export type AjustesDoCaixa = {
  limiteGavetaCentavos: number;
  checklist: string[];
  terminais: { id: number; nome: string }[];
  /** Desativados (podem ser reativados). */
  desativados: { id: number; nome: string }[];
};

export type MovimentoDoCaixa = { id: number; tipo: "sangria" | "suprimento"; valorCentavos: number; motivo: string; autorizadoPor: string; em: string };
export type SessaoDoCaixa = {
  id: number;
  terminal: { id: number; nome: string };
  abertaEm: string;
  fundoCentavos: number;
  movimentos: MovimentoDoCaixa[];
  /** A gaveta passou do limite da casa: sugerir sangria (sem dizer quanto há). */
  gavetaCheia: boolean;
};
export type SituacaoDoCaixa = {
  sessao: SessaoDoCaixa | null;
  terminais: { id: number; nome: string; ocupadoPor: string | null }[];
  checklist: string[];
  limiteGavetaCentavos: number;
};

// ---------------------------------------------------------------- conta e recebimento (parte 2)

export const FORMAS_DE_PAGAMENTO = ["dinheiro", "pix", "debito", "credito", "vale_refeicao", "vale_alimentacao"] as const;
export type FormaDePagamento = (typeof FORMAS_DE_PAGAMENTO)[number];
export const NOME_DA_FORMA: Record<FormaDePagamento, string> = {
  dinheiro: "Dinheiro",
  pix: "Pix",
  debito: "Débito",
  credito: "Crédito",
  vale_refeicao: "Vale-refeição",
  vale_alimentacao: "Vale-alimentação",
};
/** Formas passadas na maquininha avulsa: pedem bandeira e número do comprovante. */
export const FORMAS_DA_MAQUININHA: readonly FormaDePagamento[] = ["debito", "credito", "vale_refeicao", "vale_alimentacao"];
/** Bandeiras na tela (lista simples; "Outra" para o que faltar). */
export const BANDEIRAS = ["Visa", "Mastercard", "Elo", "Hipercard", "American Express", "Alelo", "Pluxee (Sodexo)", "Ticket", "VR", "Ben", "Outra"] as const;

export type DescontoDaConta =
  | { tipo: "porcento"; porcento: number; centavos: number; motivo: string; autorizadoPor: string }
  | { tipo: "valor"; centavos: number; motivo: string; autorizadoPor: string }
  | { tipo: "cortesia"; itens: { itemId: number; quantidade: number }[]; centavos: number; motivo: string; autorizadoPor: string };

export type PagamentoDaConta = {
  id: number;
  forma: FormaDePagamento;
  bandeira: string | null;
  comprovante: string | null;
  valorCentavos: number;
  trocoCentavos: number;
  por: string;
  em: string;
  estorno: { motivo: string; autorizadoPor: string; por: string; em: string } | null;
};

export type LinhaDaConta = { itemId: number; produto: string; quantidade: number; unitarioCentavos: number; totalCentavos: number; cliente: string | null };

export type ContaNoCaixa = {
  pedidoId: number;
  rotulo: string;
  linhas: LinhaDaConta[];
  itensCentavos: number;
  desconto: DescontoDaConta | null;
  servicoPorcento: number;
  servicoCentavos: number;
  totalCentavos: number;
  pagoCentavos: number;
  saldoCentavos: number;
  pagamentos: PagamentoDaConta[];
  /** Pago (só o caixa marca): a conta inteira quitada. */
  quitada: boolean;
  /** Todas as partes enviadas já foram entregues (o pedido só fecha com Pago e Entregue). */
  entregue: boolean;
  /** Há itens marcados que ainda não foram para a cozinha (não entram na conta). */
  naoEnviados: number;
  fechado: boolean;
  contaPedidaEm: string | null;
};

export type SituacaoNoPainel = "em_atendimento" | "conta_pedida" | "aguardando_pagamento" | "pago_aguardando_entrega";
export type ContaNoPainel = {
  pedidoId: number;
  rotulo: string;
  tipo: "mesa" | "balcao" | "retirada";
  situacao: SituacaoNoPainel;
  totalCentavos: number;
  saldoCentavos: number;
  abertoEm: string;
  /** Desde quando espera o pagamento (entregue ou conta pedida); nulo se ainda em atendimento. */
  esperandoDesde: string | null;
};

/** Parte de um valor em centavos por porcentagem, arredondada (metade para cima). */
export const parteEmCentavos = (centavos: number, porcento: number): number => Math.floor((centavos * porcento + 50) / 100);
