/**
 * O dia da sorveteria 60 Sabores (E21 parte 3; RC-11 caminho 5; RC-15; decisão 0046): o que a tela e o servidor dividem.
 * Sem banco. Dinheiro sempre em centavos inteiros; peso em gramas inteiras.
 *
 * A sorveteria é franquia com sistema próprio: este sistema só COPIA o fechamento do dia (somente leitura; nada é escrito
 * no sistema da franquia). A coleta passa por uma interface única (`FonteDaSorveteria`, em sorveteria.ts): hoje o
 * lançamento à mão; depois, exportação, API, e-mail ou XML. O painel lê o que ficou gravado, venha de que fonte vier.
 */
import type { FormaDePagamento } from "./caixa-comum";

/** As formas de pagamento do fechamento da sorveteria (as do caixa da casa, menos a conta do funcionário). */
export const FORMAS_DA_SORVETERIA = ["dinheiro", "pix", "debito", "credito", "vale_refeicao", "vale_alimentacao"] as const satisfies readonly FormaDePagamento[];
export type FormaDaSorveteria = (typeof FORMAS_DA_SORVETERIA)[number];

/** De onde vêm os números (decisão 0046). Hoje só `manual`; as outras já têm lugar no banco. */
export const FONTES_DA_SORVETERIA = ["manual", "exportacao", "api", "email", "xml"] as const;
export type TipoDeFonteDaSorveteria = (typeof FONTES_DA_SORVETERIA)[number];

/** Como a origem aparece no painel: "origem: sistema da franquia (lançado à mão por Ana em 08/12)". */
export const COMO_VEIO: Readonly<Record<TipoDeFonteDaSorveteria, string>> = {
  manual: "lançado à mão",
  exportacao: "importado do relatório",
  api: "lido pela integração",
  email: "lido do relatório por e-mail",
  xml: "lido das notas fiscais",
};

/** Hipótese H3 da decisão 0046: lança (ou corrige) de hoje até 31 dias atrás. */
export const DIAS_PARA_LANCAR = 31;
/** Quantos dias a tela de lançamento mostra na lista dos últimos (hoje e os 7 anteriores). */
export const DIAS_RECENTES = 8;
/** Maior valor aceito num campo (R$ 100 milhões): mais que isso é engano de digitação. */
export const MAIOR_VALOR_DA_SORVETERIA = 10_000_000_000;
export const MAIS_ATENDIMENTOS = 100_000;
export const MAIOR_PESO_EM_GRAMAS = 100_000_000;

/** O fechamento de um dia como a fonte entrega (já em centavos e gramas). */
export type FechamentoColetado = {
  dia: string;
  totalCentavos: number;
  atendimentos: number;
  formas: Record<FormaDaSorveteria, number>;
  /** Peso vendido, se o fechamento mostrar. */
  pesoGramas: number | null;
  /** Nome do arquivo ou número do relatório na fonte (nulo no lançamento à mão). */
  referencia: string | null;
};

export const somaDasFormas = (formas: Readonly<Record<FormaDaSorveteria, number>>) => FORMAS_DA_SORVETERIA.reduce((s, f) => s + (formas[f] ?? 0), 0);

/** "origem: sistema da franquia (lançado à mão por Ana em 08/12)". */
export function textoDaOrigem(fonte: TipoDeFonteDaSorveteria, por: string | null, emDia: string): string {
  const quem = fonte === "manual" && por ? ` por ${por}` : "";
  return `origem: sistema da franquia (${COMO_VEIO[fonte]}${quem} em ${emDia})`;
}

/** "12,345" ou "12.345" kg -> 12345 gramas; "" -> null (sem peso). Inválido: undefined. */
export function gramasDoTexto(texto: string): number | null | undefined {
  const t = texto.trim().replace(/\s+/g, "").replace(/kg$/i, "");
  if (t === "") return null;
  const m = /^(\d{1,6})(?:[.,](\d{1,3}))?$/.exec(t);
  if (!m) return undefined;
  return Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0"));
}

/** 12345 -> "12,345 kg". */
export const textoDoPeso = (gramas: number) => `${Math.floor(gramas / 1000)},${String(gramas % 1000).padStart(3, "0")} kg`;

/** Tíquete médio em centavos inteiros; zero sem atendimento. */
export const ticketMedioDaSorveteria = (totalCentavos: number, atendimentos: number) => (atendimentos > 0 ? Math.round(totalCentavos / atendimentos) : 0);

/** Os números de uma versão (só para quem vê o faturamento). */
export type ValoresDoDiaDaSorveteria = {
  totalCentavos: number;
  atendimentos: number;
  formas: Record<FormaDaSorveteria, number>;
  pesoGramas: number | null;
};

/** Uma versão do fechamento de um dia: a 1 é o original; as outras, correções com motivo. */
export type VersaoDoDiaDaSorveteria = {
  versao: number;
  fonte: TipoDeFonteDaSorveteria;
  referencia: string | null;
  por: string | null;
  /** ISO. */
  em: string;
  /** "08/12 às 22:10", no fuso da loja. */
  emTexto: string;
  motivo: string | null;
  origem: string;
  /** Nulo para quem não vê o faturamento (lançar não é ver o financeiro, decisão 0046 H5). */
  valores: ValoresDoDiaDaSorveteria | null;
};

/** Tela de lançamento: o dia escolhido, a última versão e os últimos dias. */
export type TelaDoDiaDaSorveteria = {
  hoje: string;
  /** O dia mais antigo que ainda se lança (hoje − 31). */
  diaMinimo: string;
  dia: string;
  podeVerValores: boolean;
  /** A última versão do dia (nula: ainda não lançado). */
  atual: VersaoDoDiaDaSorveteria | null;
  /** Todas as versões do dia, da mais nova para a mais antiga. */
  versoes: VersaoDoDiaDaSorveteria[];
  recentes: { dia: string; versao: number | null; por: string | null; emTexto: string | null }[];
};

export type ResultadoDoLancamentoDaSorveteria = {
  dia: string;
  versao: number;
  /** O mesmo fechamento de novo (toque duplo, reenvio, outra fonte com os mesmos números): nada mudou. */
  repetido: boolean;
  /** Se o financeiro ganhou um lançamento (a versão 1, ou a compensação pela diferença). */
  financeiro: { criado: boolean; versao: number | null };
  origem: string;
};

/** Um dia no resultado da sorveteria (Faturamento e Hoje). O dinheiro vem do financeiro (origem `sorveteria_dia`). */
export type DiaDaSorveteria = {
  dia: string;
  totalCentavos: number;
  porForma: { forma: FormaDaSorveteria; centavos: number }[];
  atendimentos: number;
  pesoGramas: number | null;
  /** "origem: sistema da franquia (lançado à mão por Ana em 08/12)". */
  origem: string;
  /** Quantas correções (versões depois da original). */
  correcoes: number;
  /** As versões do dia, da mais nova para a mais antiga (a origem que o número abre). */
  versoes: VersaoDoDiaDaSorveteria[];
};

/** A sorveteria como linha própria: não se mistura com o caixa da casa nem com o estoque. */
export type ResultadoDaSorveteria = {
  de: string;
  ate: string;
  totalCentavos: number;
  atendimentos: number;
  ticketMedioCentavos: number;
  /** Soma do peso dos dias que têm peso; nulo se nenhum tem. */
  pesoGramas: number | null;
  porForma: { forma: FormaDaSorveteria; centavos: number }[];
  dias: DiaDaSorveteria[];
  /**
   * Dias do período, até ontem, ainda sem lançamento e que ainda dá para lançar (dos últimos 31 dias, desde o primeiro
   * lançamento da loja). No máximo 31.
   */
  faltam: string[];
  /** O último dia lançado até o fim do período (pode ser de antes dele): o painel mostra quando o período está vazio. */
  ultimo: { dia: string; totalCentavos: number; atendimentos: number; origem: string } | null;
};
