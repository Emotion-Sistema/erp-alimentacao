/**
 * Despesas fixas e rateio (E30 PR 7; decisão 0079, H13 ajustada pela resposta R5): o que a tela e o servidor dividem (sem nada
 * do servidor). O rateio vai em centésimos de ponto percentual: 100% = 10000; 33,33% = 3333 (inteiro, nunca número quebrado).
 */

/** As frentes do resultado (H14): cozinha, cafeteria e delivery. Sem rateio, a despesa é "comum". */
export const FRENTES = ["cozinha", "cafeteria", "delivery"] as const;
export type Frente = (typeof FRENTES)[number];
export const NOME_DA_FRENTE: Readonly<Record<Frente, string>> = { cozinha: "Cozinha", cafeteria: "Cafeteria", delivery: "Delivery" };

/** 100% em centésimos de ponto. */
export const RATEIO_INTEIRO = 10_000;

export type LinhaDoRateio = { frente: Frente; centesimos: number };

/** "33,33%" a partir dos centésimos (3333). */
export function percentualDoRateio(centesimos: number): string {
  const inteiro = Math.floor(centesimos / 100);
  const resto = centesimos % 100;
  return resto === 0 ? `${inteiro}%` : `${inteiro},${String(resto).padStart(2, "0")}%`;
}

/** O vencimento no mês ("AAAA-MM"): o dia do modelo ou, no mês sem esse dia, o último dia do mês (a mesma regra do banco). */
export function vencimentoNoMes(mes: string, dia: number): string {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return `${mes}-${String(Math.min(dia, ultimo)).padStart(2, "0")}`;
}

/**
 * O dia em que o "repetir todo mês" gera a conta do mês (H13): o dia 1 ou 10 dias antes do vencimento, o que vier primeiro.
 */
export function diaDeGerar(mes: string, dia: number): string {
  const venc = vencimentoNoMes(mes, dia);
  const antes = new Date(Date.parse(`${venc}T12:00:00Z`) - DIAS_ANTES_DO_VENCIMENTO * 86_400_000).toISOString().slice(0, 10);
  const primeiro = `${mes}-01`;
  return antes < primeiro ? antes : primeiro;
}
export const DIAS_ANTES_DO_VENCIMENTO = 10;

/** O mês ("AAAA-MM") somado de `n` meses. */
export function somarMesesAoMes(m: string, n: number): string {
  const [a, mm] = m.split("-").map(Number) as [number, number];
  const t = a * 12 + (mm - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/**
 * Os meses do "repetir" sem conta: do `desde` (no máximo 12 meses antes do mês de hoje) até o mês de hoje, e o seguinte se
 * `hoje` já chegou ao dia de gerar dele. `comConta`: os meses que já têm conta.
 */
export function mesesSemContaDoRepetir(desde: string | null, dia: number, hoje: string, comConta: ReadonlySet<string>): string[] {
  if (!desde) return [];
  const mesDeHoje = hoje.slice(0, 7);
  const seguinte = somarMesesAoMes(mesDeHoje, 1);
  const fim = hoje >= diaDeGerar(seguinte, dia) ? seguinte : mesDeHoje;
  let m = desde > somarMesesAoMes(mesDeHoje, -12) ? desde : somarMesesAoMes(mesDeHoje, -12);
  const saida: string[] = [];
  for (; m <= fim; m = somarMesesAoMes(m, 1)) if (!comConta.has(m)) saida.push(m);
  return saida;
}

export type VersaoDaDespesaFixa = {
  versao: number;
  fornecedorId: number | null;
  fornecedor: string | null;
  categoriaId: number;
  categoria: string;
  grupo: string;
  descricao: string;
  valorCentavos: number;
  diaVencimento: number;
  repetir: boolean;
  /** O primeiro mês do "repetir" ("AAAA-MM"), ou null com ele desligado. */
  desde: string | null;
  /** Vazio: a despesa é "comum" (sem rateio). */
  rateio: LinhaDoRateio[];
  motivo: string | null;
  por: string;
  em: string;
};

export type DespesaFixaNaLista = {
  id: number;
  atual: VersaoDaDespesaFixa;
  /** A versão que vale está aprovada (por um sócio ou o programador). */
  aprovada: boolean;
  /** O último mês com conta lançada ("AAAA-MM"), ou null. */
  ultimoMes: string | null;
};

export type ContaDaDespesaFixa = {
  mes: string;
  contaId: number;
  /** Gerada pelo "repetir" (verdadeiro) ou lançada à mão. */
  automatica: boolean;
  /** A conta gerada herdou a aprovação do modelo (H3). */
  herdouAprovacao: boolean;
  cancelada: boolean;
};

export type DetalheDaDespesaFixa = {
  id: number;
  atual: VersaoDaDespesaFixa;
  /** Da mais nova para a mais antiga (nada se apaga). */
  anteriores: VersaoDaDespesaFixa[];
  /** A aprovação da versão que vale (null = a aprovar). */
  aprovacao: { versao: number; por: string; em: string } | null;
  aprovacoes: { versao: number; por: string; em: string }[];
  /** As contas de cada mês, do mês mais novo para o mais antigo. */
  contas: ContaDaDespesaFixa[];
  criadoPor: string;
  criadoEm: string;
  podeMudar: boolean;
  podeAprovar: boolean;
  podeLancarMes: boolean;
  /**
   * Os meses do "repetir" que ficaram sem conta (revisão do PR 7b, L1), do mês do "a partir de" (até 12 meses para trás) até
   * o mês de hoje, e o seguinte se já passou o dia de gerar; vazio com o "repetir" desligado. Cada um pode ser lançado pela
   * própria despesa fixa (a chave é o modelo e o mês: nunca em dobro).
   */
  mesesSemConta: string[];
};

/** A ligação da conta a pagar com a despesa fixa (no detalhe da conta). */
export type DespesaFixaDaConta = {
  id: number;
  descricao: string;
  mes: string;
  automatica: boolean;
  herdouAprovacao: boolean;
  /** O rateio da versão do modelo que gerou a conta (vazio = comum). */
  rateio: LinhaDoRateio[];
};

/** As visões da lista das despesas fixas (E30 PR 7b): todas, as que repetem todo mês, as a aprovar e as lançadas à mão. */
export const VISOES_DAS_DESPESAS_FIXAS = ["todas", "repetindo", "a_aprovar", "a_mao"] as const;
export type VisaoDasDespesasFixas = (typeof VISOES_DAS_DESPESAS_FIXAS)[number];
export const NOME_DA_VISAO_DAS_DESPESAS_FIXAS: Readonly<Record<VisaoDasDespesasFixas, string>> = {
  todas: "Todas",
  repetindo: "Repetem todo mês",
  a_aprovar: "A aprovar",
  a_mao: "Lançadas à mão",
};
export function naVisaoDaDespesaFixa(d: Pick<DespesaFixaNaLista, "aprovada" | "atual">, visao: VisaoDasDespesasFixas): boolean {
  if (visao === "repetindo") return d.atual.repetir;
  if (visao === "a_aprovar") return !d.aprovada;
  if (visao === "a_mao") return !d.atual.repetir;
  return true;
}

/**
 * O percentual digitado ("33,33", "50", "12,5", com ou sem "%") em centésimos de ponto (3333, 5000, 1250), sem número
 * quebrado. Vazio: 0. Inválido (letra, mais de 2 casas, acima de 100): null.
 */
export function centesimosDoTexto(texto: string): number | null {
  const t = texto.trim().replace(/%$/, "").trim();
  if (t === "") return 0;
  const m = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(t);
  if (!m) return null;
  const n = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return n > RATEIO_INTEIRO ? null : n;
}

/** Os centésimos no campo ("33,33"; 5000 vira "50"). */
export const centesimosNoCampo = (c: number): string => percentualDoRateio(c).replace(/%$/, "");

/** O rateio em texto ("Cozinha 70% · Delivery 30%"), ou "Comum (sem rateio)". */
export const textoDoRateio = (rateio: readonly LinhaDoRateio[]): string =>
  rateio.length ? rateio.map((r) => `${NOME_DA_FRENTE[r.frente]} ${percentualDoRateio(r.centesimos)}`).join(" · ") : "Comum (sem rateio)";

/**
 * Os códigos do 409 da despesa fixa (revisão do PR 772), em `dados.codigo`: a tela decide por eles, nunca pelo texto.
 * `chave_outra`: a chave do envio já foi usada em outro lançamento (a tela gera uma chave nova); `mes_ja_lancado`: o mês já
 * tem conta desta despesa fixa (nada foi gravado por este envio).
 */
export const CODIGO_CHAVE_OUTRA = "chave_outra";
export const CODIGO_MES_JA_LANCADO = "mes_ja_lancado";

