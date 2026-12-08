/**
 * Potes de sorvete da 60 Sabores (E21 parte 2; RC-11; migração 0061; decisão 0045): as regras puras, sem banco,
 * para a tela e o servidor usarem a MESMA conta. O sorvete fica fora do RC-01: não há baixa por venda; a venda e o
 * peso são do sistema da franquia. Aqui o controle é por pote.
 */

/** Onde o pote está. Só anda para a frente: guardado -> em uso -> consumido; ou perdido; ou baixado na contagem. */
export const LUGARES_DO_POTE = ["guardado", "em_uso", "consumido", "perdido", "baixado"] as const;
export type LugarDoPote = (typeof LUGARES_DO_POTE)[number];
export const NOME_DO_LUGAR_DO_POTE: Readonly<Record<LugarDoPote, string>> = {
  guardado: "Guardado",
  em_uso: "Em uso",
  consumido: "Consumido",
  perdido: "Perdido",
  baixado: "Baixado na contagem",
};

/** Perda (RC-11): descarte por validade, derretimento ou contaminação, com motivo. */
export const MOTIVOS_DE_PERDA_DO_POTE = ["venceu", "derreteu", "contaminou", "caiu", "outro"] as const;
export type MotivoDePerdaDoPote = (typeof MOTIVOS_DE_PERDA_DO_POTE)[number];
export const NOME_DO_MOTIVO_DO_POTE: Readonly<Record<MotivoDePerdaDoPote, string>> = {
  venceu: "Venceu",
  derreteu: "Derreteu",
  contaminou: "Contaminou",
  caiu: "Caiu ou quebrou",
  outro: "Outro (escreva o motivo)",
};

export const TIPOS_DE_MOVIMENTO_DO_POTE = ["recebimento", "abertura", "troca", "fim", "perda", "contagem"] as const;
export type TipoDeMovimentoDoPote = (typeof TIPOS_DE_MOVIMENTO_DO_POTE)[number];
export const NOME_DO_MOVIMENTO_DO_POTE: Readonly<Record<TipoDeMovimentoDoPote, string>> = {
  recebimento: "Recebimento",
  abertura: "Abriu um pote",
  troca: "Troca de pote",
  fim: "Pote acabou",
  perda: "Perda",
  contagem: "Contagem",
};

/** Sobra do pote que sai do buffet, em quartos (0 = vazio). Só registro: o sistema não pesa (RC-11). */
export const SOBRAS = [0, 1, 2, 3] as const;
export const NOME_DA_SOBRA: Readonly<Record<number, string>> = {
  0: "Acabou (vazio)",
  1: "Sobrou um quarto",
  2: "Sobrou metade",
  3: "Sobrou três quartos",
};

/** Limites de um lançamento. */
export const POTES_POR_LANCAMENTO = 50;
export const SABORES_POR_LANCAMENTO = 200;

/**
 * Hipótese (decisão 0045): o pote fica "perto do vencimento" quando vence de hoje até 7 dias (sorvete dura meses;
 * uma semana dá tempo de abrir esse primeiro). No estoque de ingredientes são 2 dias (decisão 0029).
 */
export const DIAS_PERTO_DO_VENCIMENTO_DO_POTE = 7;

/** O recebimento pode ser lançado até 7 dias depois de chegar (hipótese H5 da decisão 0045); mais antigo é engano. */
export const DIAS_DO_RECEBIMENTO_ATRASADO = 7;

/** Teto da validade de um pote (hipótese H5 da decisão 0045): até 2 anos à frente; mais que isso é engano de data. */
export const DIAS_MAXIMOS_DA_VALIDADE = 730;

/** Data AAAA-MM-DD somada de `dias` (sem fuso: conta só com o dia). */
export function somarDiasAoDia(iso: string, dias: number): string {
  return new Date(Date.parse(`${iso}T12:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);
}

export const SITUACOES_DO_SABOR = ["saudavel", "repor", "emergencia", "esgotado"] as const;
export type SituacaoDoSabor = (typeof SITUACOES_DO_SABOR)[number];
const GRAVIDADE: Readonly<Record<SituacaoDoSabor, number>> = { saudavel: 0, repor: 1, emergencia: 2, esgotado: 3 };
export const gravidadeDoSabor = (s: SituacaoDoSabor) => GRAVIDADE[s];

/**
 * Situação pelas linhas (a MESMA regra do RC-09, `situacaoPelasLinhas` da decisão 0029), sobre os potes GUARDADOS
 * dentro da validade: zero = sem pote guardado (esgotado); abaixo da emergência = emergência; abaixo da saudável =
 * repor; em cima da linha ainda não cruzou. O pote em uso não conta: já está sendo vendido (hipótese, decisão 0045).
 */
export function situacaoDoSabor(guardado: number, linhas: { saudavel: number | null; emergencia: number | null }): SituacaoDoSabor {
  if (guardado <= 0) return "esgotado";
  if (linhas.emergencia !== null && guardado < linhas.emergencia) return "emergencia";
  if (linhas.saudavel !== null && guardado < linhas.saudavel) return "repor";
  return "saudavel";
}

/** Quantos potes pedir para voltar à linha saudável (nulo sem linha saudável: a pessoa decide). */
export function potesParaRepor(guardado: number, saudavel: number | null): number | null {
  if (saudavel === null) return null;
  return saudavel > guardado ? saudavel - guardado : 0;
}

export type PoteNoPainel = { id: string; lote: string | null; validade: string; recebidoEm: string; vencido: boolean; perto: boolean };
export type PoteEmUso = PoteNoPainel & { abertoEm: string; abertoPor: string };

export type SaborNoPainel = {
  id: number;
  nome: string;
  ativo: boolean;
  /** O último movimento que mexeu nos potes do sabor: a contagem manda de volta (se mudou, o servidor recusa). */
  versao: string;
  saudavel: number | null;
  emergencia: number | null;
  /** Potes guardados dentro da validade (o que conta para as linhas). */
  guardado: number;
  /** Potes guardados já vencidos (ainda no freezer: registrar a perda). */
  vencidos: number;
  emUso: PoteEmUso | null;
  /** Guardados, o que vence primeiro antes (é a ordem em que a troca abre; o vencido nunca abre). */
  potes: PoteNoPainel[];
  situacao: SituacaoDoSabor;
  /** Em exposição (pote em uso) e nenhum guardado: quando o pote acabar, o sabor sai do buffet. */
  semReposicao: boolean;
  /** Potes (guardados ou em uso) que vencem de hoje até DIAS_PERTO_DO_VENCIMENTO_DO_POTE. */
  pertoDoVencimento: number;
};

export type PainelDosPotes = {
  hoje: string;
  sabores: SaborNoPainel[];
  /** Mostra a aba "Pedido à franquia" (compras.gerenciar). O servidor confere de novo. */
  podePedido: boolean;
};

export type SeloDoSabor = { situacao: "ok" | "atencao" | "urgente" | "info" | "inativo"; texto: string };

/** Selo da situação do sabor na lista, sempre com a palavra (decisão 0042). */
export function seloDoSabor(s: Pick<SaborNoPainel, "ativo" | "situacao" | "semReposicao" | "emUso">): SeloDoSabor {
  if (!s.ativo) return { situacao: "inativo", texto: "Inativo" };
  if (s.semReposicao) return { situacao: "urgente", texto: "Sem reposição" };
  if (s.situacao === "esgotado") return { situacao: "urgente", texto: "Sem pote" };
  if (s.situacao === "emergencia") return { situacao: "urgente", texto: "Emergência" };
  if (s.situacao === "repor") return { situacao: "atencao", texto: "Repor" };
  return { situacao: "ok", texto: "Saudável" };
}

/** Segundo selo, da validade: vencido no freezer (urgente) ou perto do vencimento (atenção). */
export function seloDaValidade(s: Pick<SaborNoPainel, "vencidos" | "pertoDoVencimento">): SeloDoSabor | null {
  if (s.vencidos > 0) return { situacao: "urgente", texto: s.vencidos === 1 ? "1 vencido" : `${s.vencidos} vencidos` };
  if (s.pertoDoVencimento > 0) return { situacao: "atencao", texto: "Vence logo" };
  return null;
}

/** Ordem da lista: o mais grave primeiro (inativo no fim). */
export function ordemDoSabor(s: Pick<SaborNoPainel, "ativo" | "situacao" | "semReposicao">): number {
  if (!s.ativo) return 9;
  if (s.semReposicao) return 0;
  return 4 - gravidadeDoSabor(s.situacao);
}

/** Quartos de pote em texto: 11 -> "2,75"; 8 -> "2"; 2 -> "0,5". */
export function quartosEmPotes(quartos: number): string {
  const inteiro = Math.trunc(quartos / 4);
  const resto = quartos % 4;
  return resto === 0 ? String(inteiro) : `${inteiro},${["", "25", "5", "75"][resto]}`;
}

export type ItemDoPedidoAFranquia = {
  saborId: number;
  nome: string;
  situacao: SituacaoDoSabor;
  semReposicao: boolean;
  guardado: number;
  emUso: boolean;
  saudavel: number | null;
  emergencia: number | null;
  /** Potes para voltar à linha saudável; nulo = sem linha saudável (a pessoa decide quanto). */
  pedir: number | null;
};
export type PedidoAFranquia = { hoje: string; itens: ItemDoPedidoAFranquia[]; totalPotes: number; semLinha: number };

export type PeriodoDoHistorico = "dia" | "semana";
export type HistoricoDeConsumo = {
  periodo: PeriodoDoHistorico;
  /** Início de cada período (AAAA-MM-DD), do mais antigo ao mais novo. */
  periodos: string[];
  /** Os sabores que mais saem primeiro. Quantidades em quartos de pote (exato). */
  sabores: { saborId: number; nome: string; total: number; porPeriodo: number[]; perdas: number }[];
};

export type MovimentoDoSabor = {
  id: string;
  tipo: TipoDeMovimentoDoPote;
  em: string;
  autor: string;
  /** Quantos potes deste sabor o movimento mexeu. */
  potes: number;
  detalhe: string;
};
