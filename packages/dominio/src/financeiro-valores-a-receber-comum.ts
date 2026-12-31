/**
 * Taxas do cartão e valores a receber (E30 PR 11; decisão 0079, adendo do PR 11; H16 ajustada pela resposta R4: "Ainda não
 * sei"; migração 0229): o que a tela e o servidor dividem. Sem banco.
 *
 * - As taxas vêm SÓ do cadastro manual, em versões: nenhum número de taxa está no código. Sem taxa cadastrada, o valor a
 *   receber aparece como "taxa não cadastrada" (a taxa, o líquido e a data ficam nulos, nunca zero).
 * - Dinheiro em centavos inteiros; a taxa em milésimos de ponto percentual (1,99% = 1990; 100% = 100.000), inteiro.
 * - O arredondamento é um só (`taxaDoValor`, o mesmo do banco, `fin_taxa_centavos`): o valor × a taxa ÷ 100.000, ao centavo
 *   mais próximo, o meio centavo para longe do zero. O líquido é o bruto menos a taxa (bruto = taxa + líquido, sempre).
 */
import type { FormaDePagamento } from "./caixa-comum";
import { BANDEIRAS } from "./caixa-comum";

/** Onde o cartão passou: a maquininha do caixa (avulsa), a loja online (pelo provedor) ou o totem (cartão presencial). */
export const MAQUININHAS = ["caixa", "online", "totem"] as const;
export type Maquininha = (typeof MAQUININHAS)[number];
export const NOME_DA_MAQUININHA: Readonly<Record<Maquininha, string>> = { caixa: "Maquininha do caixa", online: "Loja online", totem: "Totem" };

/** As formas com taxa (cartão e vale). O Pix, o dinheiro, a conta do funcionário e a fatura das empresas ficam de fora. */
export const FORMAS_COM_TAXA = ["debito", "credito", "vale_refeicao", "vale_alimentacao"] as const satisfies readonly FormaDePagamento[];
export type FormaComTaxa = (typeof FORMAS_COM_TAXA)[number];

/** As bandeiras do cadastro: as mesmas da tela do caixa (o caixa grava a bandeira escolhida nessa lista). */
export const BANDEIRAS_DA_TAXA: readonly string[] = BANDEIRAS;

/** 100% em milésimos de ponto percentual. */
export const TAXA_INTEIRA = 100_000;
/** O prazo mais longo (dias corridos depois do dia da venda; o banco confere o mesmo). */
export const PRAZO_MAXIMO_DIAS = 365;

/**
 * A taxa em centavos de um valor (com sinal): `bruto × milésimos ÷ 100.000`, ao centavo mais próximo, o meio centavo para
 * longe do zero. A devolução (negativa) dá a taxa da venda com o sinal trocado. A mesma conta do banco (`fin_taxa_centavos`).
 */
export function taxaDoValor(brutoCentavos: number, milesimos: number): number {
  if (!Number.isSafeInteger(brutoCentavos) || !Number.isInteger(milesimos) || milesimos < 0 || milesimos > TAXA_INTEIRA) throw new Error("Valor ou taxa inválidos.");
  const b = BigInt(brutoCentavos);
  const abs = b < 0n ? -b : b;
  const t = (abs * BigInt(milesimos) + 50_000n) / 100_000n;
  return Number(b < 0n ? -t : t);
}

/** "1,99%" a partir de 1990; "0%" a partir de 0; "12,345%" a partir de 12345. */
export function percentualDaTaxa(milesimos: number): string {
  const inteiro = Math.floor(milesimos / 1000);
  const resto = String(milesimos % 1000).padStart(3, "0").replace(/0+$/, "");
  return `${inteiro}${resto ? `,${resto}` : ""}%`;
}

/** Uma versão do cadastro de uma taxa. */
export type VersaoDaTaxa = {
  versao: number;
  empresa: string;
  taxaMilesimos: number;
  prazoDias: number;
  /** A partir de que dia da loja a versão vale (para as vendas desse dia em diante). */
  vigenteDesde: string;
  motivo: string | null;
  por: string;
  em: string;
};

/** Uma regra do cadastro (loja, maquininha, forma, bandeira; sem bandeira = todas as bandeiras da forma). */
export type TaxaCadastrada = {
  id: number;
  maquininha: Maquininha;
  forma: FormaComTaxa;
  bandeira: string | null;
  /** A versão que vale para as vendas de hoje (nula: só tem versões que começam depois de hoje). */
  valeHoje: VersaoDaTaxa | null;
  /** A última versão gravada (a que a pessoa muda). */
  ultima: VersaoDaTaxa;
  /** Todas as versões, da mais nova para a mais antiga. */
  versoes: VersaoDaTaxa[];
};

export type CadastroDasTaxas = { taxas: TaxaCadastrada[]; podeGerenciar: boolean };

/** O que um valor a receber virou: a venda, a devolução dela, o funcionário pagando a conta no cartão e o estorno disso. */
export const FATOS_DO_RECEBIVEL = ["pagamento", "devolucao", "quitacao", "estorno_quitacao"] as const;
export type FatoDoRecebivel = (typeof FATOS_DO_RECEBIVEL)[number];
export const NOME_DO_FATO_DO_RECEBIVEL: Readonly<Record<FatoDoRecebivel, string>> = {
  pagamento: "Venda",
  devolucao: "Devolução da venda",
  quitacao: "Funcionário pagou a conta",
  estorno_quitacao: "Estorno do pagamento da conta",
};

/** A taxa usada num valor a receber (a versão do cadastro que valia no dia da venda). */
export type TaxaUsada = { taxaId: number; versao: number; empresa: string; taxaMilesimos: number; prazoDias: number; vigenteDesde: string };

/** Um valor a receber, com o previsto que vale agora. Sem taxa: `taxa`, `taxaCentavos`, `liquidoCentavos` e `dataPrevista` nulos. */
export type ValorAReceber = {
  id: number;
  fato: FatoDoRecebivel;
  maquininha: Maquininha;
  forma: FormaComTaxa;
  bandeira: string | null;
  pedidoId: number | null;
  diaDaVenda: string;
  /** O dia da loja em que o fato aconteceu (na devolução, o dia da devolução). */
  diaDoFato: string;
  brutoCentavos: number;
  taxaCentavos: number | null;
  liquidoCentavos: number | null;
  dataPrevista: string | null;
  taxa: TaxaUsada | null;
  /** Quantas vezes o previsto foi calculado (mais de 1: o cadastro da taxa mudou depois). */
  versaoDoPrevisto: number;
};

export type SomaDoPrevisto = { quantidade: number; brutoCentavos: number; taxaCentavos: number; liquidoCentavos: number };
export type DiaDoPrevisto = SomaDoPrevisto & { dia: string };
export type FormaDoPrevisto = SomaDoPrevisto & { maquininha: Maquininha; forma: FormaComTaxa; bandeira: string | null };
/** As vendas sem taxa cadastrada de uma maquininha, forma e bandeira: o que cadastrar. */
export type SemTaxaDaForma = { maquininha: Maquininha; forma: FormaComTaxa; bandeira: string | null; quantidade: number; brutoCentavos: number; primeiraVenda: string; ultimaVenda: string };

/** A fatura fechada de uma empresa conveniada que ainda tem valor em aberto (lida da fatura, H25: sem copiar). */
export type FaturaAReceber = { convenioId: number; empresa: string; mes: string; totalCentavos: number; quitadoCentavos: number; emAbertoCentavos: number };

export type ValoresAReceber = {
  /** O período pela data em que o dinheiro cai (a data prevista). */
  de: string;
  ate: string;
  /** Só o que tem taxa cadastrada e cai no período. */
  totais: SomaDoPrevisto;
  porDia: DiaDoPrevisto[];
  porForma: FormaDoPrevisto[];
  /** Os valores a receber do período (a data prevista, depois o número), até `VALORES_NO_MAXIMO`. */
  itens: ValorAReceber[];
  cortado: boolean;
  /**
   * Os valores a receber SEM taxa cadastrada (de qualquer dia: sem a taxa não há data): o bruto à parte, nunca como zero de
   * taxa. Some sozinho quando a taxa for cadastrada (o worker calcula de novo).
   */
  semTaxa: { quantidade: number; brutoCentavos: number; porForma: SemTaxaDaForma[]; itens: ValorAReceber[]; cortado: boolean };
  /** Vendas no cartão que já entraram no financeiro e ainda estão sendo calculadas (o sistema calcula sozinho, uma vez só). */
  calculando: number;
  /** As faturas das empresas conveniadas fechadas e ainda em aberto, e o que os funcionários devem hoje (lidos da fonte, H25). */
  faturasDasEmpresas: FaturaAReceber[];
  contasDosFuncionarios: { quantidade: number; saldoCentavos: number };
};

/** Até quantos valores a receber a lista traz (os totais vêm sempre inteiros, somados no banco). */
export const VALORES_NO_MAXIMO = 500;
/** O período mais longo da consulta (como o Faturamento). */
export const DIAS_MAXIMOS_DOS_VALORES = 366;
/** Sem período escolhido: de hoje até daqui a tantos dias. */
export const DIAS_PADRAO_DOS_VALORES = 45;

/** "1,375" (o campo da tela, sem o "%") a partir dos milésimos: 1375 → "1,375"; 2000 → "2"; 0 → "0". */
export const taxaNoCampo = (milesimos: number) => percentualDaTaxa(milesimos).replace("%", "");

/**
 * A taxa digitada ("2", "2,5", "2,505"; até 3 casas depois da vírgula) em milésimos de ponto percentual, sem passar por número
 * quebrado (nunca float). Fora do formato, ou acima de 100%: null.
 */
export function milesimosDoTexto(texto: string): number | null {
  const t = texto.trim().replace(/%$/, "").trim();
  const m = /^(\d{1,3})(?:,(\d{1,3}))?$/.exec(t);
  if (!m) return null;
  const milesimos = Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0") || "0");
  return milesimos > TAXA_INTEIRA ? null : milesimos;
}

/** As visões da lista das taxas na tela (E30 PR 12): todas ou uma maquininha. */
export const VISOES_DAS_TAXAS = ["todas", ...MAQUININHAS] as const;
export type VisaoDasTaxas = (typeof VISOES_DAS_TAXAS)[number];
export const NOME_DA_VISAO_DAS_TAXAS: Readonly<Record<VisaoDasTaxas, string>> = { todas: "Todas", ...NOME_DA_MAQUININHA };
export const naVisaoDaTaxa = (t: Pick<TaxaCadastrada, "maquininha">, visao: VisaoDasTaxas) => visao === "todas" || t.maquininha === visao;

/** O nome da forma com taxa, como a tela mostra. */
export const NOME_DA_FORMA_COM_TAXA: Readonly<Record<FormaComTaxa, string>> = { debito: "Débito", credito: "Crédito", vale_refeicao: "Vale-refeição", vale_alimentacao: "Vale-alimentação" };
/** "Maquininha do caixa, crédito, Visa" (sem bandeira: "todas as bandeiras"). Sem o ponto do meio (decisão 0012). */
export const nomeDaRegra = (r: { maquininha: Maquininha; forma: FormaComTaxa; bandeira: string | null }) =>
  `${NOME_DA_MAQUININHA[r.maquininha]}, ${NOME_DA_FORMA_COM_TAXA[r.forma].toLowerCase()}, ${r.bandeira ?? "todas as bandeiras"}`;
