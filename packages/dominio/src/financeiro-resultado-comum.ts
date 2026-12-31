/**
 * Resultado do mês (E30 PR 18; RC-15; decisão 0079, adendo do PR 18; H2, H14, H15 e H19 do plano): o que a tela e o servidor
 * dividem. Sem banco. Um resultado GERENCIAL (não é demonstração contábil nem fiscal): quanto a casa ganhou ou perdeu no mês,
 * por competência ou por caixa, separado por frente (cozinha, cafeteria e delivery), com o que não é de nenhuma frente em
 * "comum". Dinheiro sempre em centavos inteiros, com sinal: o que entra soma (+), o que sai subtrai (−).
 */
import { FRENTES, NOME_DA_FRENTE, type Frente } from "./financeiro-despesas-fixas-comum";

/** H2: competência (o mês do fato) ou caixa (o mês em que o dinheiro entrou ou saiu). A tela abre em competência. */
export const REGIMES_DO_RESULTADO = ["competencia", "caixa"] as const;
export type RegimeDoResultado = (typeof REGIMES_DO_RESULTADO)[number];
export const NOME_DO_REGIME_DO_RESULTADO: Readonly<Record<RegimeDoResultado, string>> = { competencia: "Competência", caixa: "Caixa" };

/** As frentes do resultado (H14) e o "comum": o que não é de uma frente só (sem rateio, D46; a diferença do caixa; o pró-labore). */
export const FRENTES_DO_RESULTADO = [...FRENTES, "comum"] as const satisfies readonly (Frente | "comum")[];
export type FrenteDoResultado = (typeof FRENTES_DO_RESULTADO)[number];
export const NOME_DA_FRENTE_DO_RESULTADO: Readonly<Record<FrenteDoResultado, string>> = { ...NOME_DA_FRENTE, comum: "Comum" };

export type PorFrente = Readonly<Record<FrenteDoResultado, number>>;
export const SEM_VALOR: PorFrente = Object.freeze({ cozinha: 0, cafeteria: 0, delivery: 0, comum: 0 });
export const somarPorFrente = (a: PorFrente, b: PorFrente): PorFrente => ({
  cozinha: a.cozinha + b.cozinha,
  cafeteria: a.cafeteria + b.cafeteria,
  delivery: a.delivery + b.delivery,
  comum: a.comum + b.comum,
});
export const totalDasFrentes = (p: PorFrente) => p.cozinha + p.cafeteria + p.delivery + p.comum;

/**
 * Reparte um valor em centavos entre as frentes, pelos pesos (inteiros, zero ou mais; a soma tem de ser maior que zero), SEM
 * sobrar nem faltar centavo. A regra (D112, a de arredondamento):
 * 1. cada frente recebe a parte inteira, para baixo, de |valor| × peso ÷ soma dos pesos;
 * 2. os centavos que sobram (sempre menos que o número de frentes com peso) vão, um a um, para as frentes de MAIOR resto;
 *    empate no resto, na ordem cozinha, cafeteria, delivery, comum;
 * 3. valor negativo: reparte o valor positivo e troca o sinal de cada parte (a devolução desfaz exatamente a venda).
 * A conta é em inteiros grandes (BigInt): o valor (até R$ 1 bilhão) vezes o peso não perde precisão.
 * Usada no rateio da despesa fixa (pesos em centésimos de ponto, somando 10000) e na venda (pesos = o valor dos itens).
 */
export function repartirEntreFrentes(valorCentavos: number, pesos: Readonly<Partial<Record<FrenteDoResultado, number>>>): PorFrente {
  if (!Number.isSafeInteger(valorCentavos)) throw new Error("Valor a repartir inválido.");
  const w = FRENTES_DO_RESULTADO.map((f) => {
    const p = pesos[f] ?? 0;
    if (!Number.isSafeInteger(p) || p < 0) throw new Error("Peso do rateio inválido.");
    return BigInt(p);
  });
  const soma = w.reduce((a, b) => a + b, 0n);
  if (soma === 0n) throw new Error("Rateio sem peso.");
  const v = BigInt(Math.abs(valorCentavos));
  const partes = w.map((x) => (v * x) / soma);
  const restos = w.map((x) => (v * x) % soma);
  let falta = v - partes.reduce((a, b) => a + b, 0n);
  const ordem = FRENTES_DO_RESULTADO.map((_, i) => i)
    .filter((i) => w[i]! > 0n)
    .sort((a, b) => (restos[b]! > restos[a]! ? 1 : restos[b]! < restos[a]! ? -1 : a - b));
  for (const i of ordem) {
    if (falta === 0n) break;
    partes[i] = partes[i]! + 1n;
    falta -= 1n;
  }
  const s = valorCentavos < 0 ? -1 : 1;
  // `+ 0` tira o "-0" do valor zero negativo.
  const [cozinha, cafeteria, delivery, comum] = partes.map((x) => s * Number(x) + 0) as [number, number, number, number];
  return { cozinha, cafeteria, delivery, comum };
}

/** Onde a linha entra: receitas, custo das vendas, despesas da operação e, abaixo do resultado da operação, o pró-labore e os investimentos (H19). */
export const SECOES_DO_RESULTADO = ["receitas", "custo", "despesas", "abaixo"] as const;
export type SecaoDoResultado = (typeof SECOES_DO_RESULTADO)[number];
export const NOME_DA_SECAO: Readonly<Record<SecaoDoResultado, string>> = {
  receitas: "Receitas",
  custo: "Custo das vendas",
  despesas: "Despesas da operação",
  abaixo: "Abaixo do resultado da operação",
};

/**
 * As linhas fixas (as do plano de contas são `cat.<id da categoria>`). Nem todas existem nos dois regimes: o custo da baixa e as
 * perdas só na competência (não são dinheiro saindo); o recebido da conta dos funcionários e das faturas
 * das empresas só no caixa (na competência, a venda já entrou em Vendas no dia dela).
 */
export const LINHAS_FIXAS = ["vendas", "conta_funcionarios", "faturas_empresas", "diferenca_caixa", "custo_baixa", "perdas", "taxas_cartao", "pro_labore"] as const;
export type LinhaFixa = (typeof LINHAS_FIXAS)[number];
export const NOME_DA_LINHA_FIXA: Readonly<Record<LinhaFixa, string>> = {
  vendas: "Vendas (menos as devoluções)",
  conta_funcionarios: "Recebido da conta dos funcionários",
  faturas_empresas: "Recebido das faturas das empresas",
  diferenca_caixa: "Sobra ou falta dos caixas",
  custo_baixa: "Custo da baixa por ficha técnica",
  perdas: "Perdas do estoque",
  taxas_cartao: "Taxas do cartão (calculadas nas vendas)",
  pro_labore: "Pró-labore",
};
/** A seção de cada linha fixa (as do plano vão pelo tipo da categoria: custo, despesa ou investimento). */
export const SECAO_DA_LINHA_FIXA: Readonly<Record<LinhaFixa, SecaoDoResultado>> = {
  vendas: "receitas",
  conta_funcionarios: "receitas",
  faturas_empresas: "receitas",
  diferenca_caixa: "receitas",
  custo_baixa: "custo",
  perdas: "custo",
  taxas_cartao: "despesas",
  pro_labore: "abaixo",
};
export const LINHAS_DO_REGIME: Readonly<Record<RegimeDoResultado, readonly LinhaFixa[]>> = {
  competencia: ["vendas", "diferenca_caixa", "custo_baixa", "perdas", "taxas_cartao", "pro_labore"],
  caixa: ["vendas", "conta_funcionarios", "faturas_empresas", "diferenca_caixa", "taxas_cartao", "pro_labore"],
};
/** "vendas", "cat.42"... (a linha da origem). */
export const PADRAO_DA_LINHA = new RegExp(`^(${LINHAS_FIXAS.join("|")}|cat\\.[1-9][0-9]{0,8})$`);
export const linhaDaCategoria = (categoriaId: number) => `cat.${categoriaId}`;

/** Uma linha do resultado: o total e cada frente (somam exatamente o total) e quantos registros a formam. */
export type LinhaDoResultadoDoMes = {
  chave: string;
  nome: string;
  secao: SecaoDoResultado;
  /** O grupo do plano de contas onde a linha aparece (Pessoal, Ocupação...); as fixas de receita no grupo Receitas. */
  grupo: string;
  porFrente: PorFrente;
  totalCentavos: number;
  /** Quantos registros de origem formam o número (a origem abre a lista deles). */
  registros: number;
};

export type TotalDoResultado = { porFrente: PorFrente; totalCentavos: number };

/** O pró-labore de cada sócio (só para quem tem `financeiro.socios`; para os outros, só a linha somada, sem nome). */
export type ProLaboreDoSocio = { socioId: number; socio: string; totalCentavos: number };

export type PendenciasDoResultado = {
  /** Fechamentos do mês que ainda não entraram no financeiro (esperam a conferência ou o lançamento). */
  fechamentosEsperando: number;
  /** Vendas no cartão sem taxa cadastrada: a taxa não entrou (e, no caixa, a venda também não, porque não há data). */
  cartaoSemTaxa: { quantidade: number; brutoCentavos: number };
  /** Vendas no cartão que o sistema ainda está calculando em Valores a receber (no caixa, ainda sem data). */
  cartaoCalculando: number;
};

export type ResultadoDoMes = {
  /** AAAA-MM. */
  mes: string;
  regime: RegimeDoResultado;
  de: string;
  ate: string;
  /** O mês ainda não terminou: os números são até agora. */
  mesAberto: boolean;
  linhas: LinhaDoResultadoDoMes[];
  /**
   * O total de cada seção. `abaixo` (o pró-labore e os investimentos) é nulo para quem não tem `financeiro.socios` (R6; revisão do
   * PR 798, B2): as linhas de baixo nem vêm em `linhas`.
   */
  secoes: Readonly<Record<"receitas" | "custo" | "despesas", TotalDoResultado> & { abaixo: TotalDoResultado | null }>;
  /** Receitas + custo das vendas + despesas da operação. */
  operacao: TotalDoResultado;
  /** O resultado da operação menos o pró-labore e os investimentos (H19). Aportes e retiradas ficam fora. Nulo sem `financeiro.socios`. */
  resultado: TotalDoResultado | null;
  /** Há conta lançada à mão na categoria "Taxas de cartão" no mês: ela pode somar com a taxa calculada nas vendas (L7). */
  contaNaTaxaDeCartao: boolean;
  /** Nulo para quem não tem `financeiro.socios`. */
  proLaborePorSocio: ProLaboreDoSocio[] | null;
  /** A sorveteria 60 Sabores À PARTE (RC-11, decisão 0046): fora de todos os números acima. */
  sorveteria: { totalCentavos: number; dias: number };
  /** Só na competência: as contas das compras recebidas no estoque (PR 6), fora da soma (entram pela saída do estoque, D114). */
  comprasDoEstoque: { totalCentavos: number; contas: number } | null;
  pendencias: PendenciasDoResultado;
  /** Quem está vendo tem `financeiro.socios` (vê as linhas de baixo da operação, o resultado do mês e o nome dos sócios). */
  veSocios: boolean;
};

/** O que é cada registro da origem. */
export const TIPOS_DA_ORIGEM = [
  "venda",
  "devolucao",
  "quitacao_funcionario",
  "estorno_quitacao",
  "fatura_empresa",
  "estorno_fatura",
  "diferenca_caixa",
  "taxa",
  "baixa_estoque",
  "volta_estoque",
  "perda",
  "conta",
  "pagamento_conta",
  "juros",
  "multa",
  "desconto",
  "pago_pelo_socio",
  "pro_labore",
  "sorveteria",
] as const;
export type TipoDaOrigem = (typeof TIPOS_DA_ORIGEM)[number];
export const NOME_DO_TIPO_DA_ORIGEM: Readonly<Record<TipoDaOrigem, string>> = {
  venda: "Venda",
  devolucao: "Devolução",
  quitacao_funcionario: "Funcionário pagou a conta",
  estorno_quitacao: "Estorno do pagamento da conta",
  fatura_empresa: "Empresa pagou a fatura",
  estorno_fatura: "Estorno do pagamento da fatura",
  diferenca_caixa: "Diferença do fechamento",
  taxa: "Taxa da venda no cartão",
  baixa_estoque: "Baixa do estoque",
  volta_estoque: "Volta ao estoque (cancelamento)",
  perda: "Perda",
  conta: "Conta a pagar",
  pagamento_conta: "Pagamento da conta",
  juros: "Juros do pagamento",
  multa: "Multa do pagamento",
  desconto: "Desconto do pagamento",
  pago_pelo_socio: "Conta paga pelo sócio",
  pro_labore: "Pró-labore",
  sorveteria: "Dia da sorveteria",
};

/** Como o valor foi repartido entre as frentes: pelos itens do pedido, pelo rateio da despesa fixa ou numa frente só. */
export type ComoReparte = "pedido" | "delivery" | "rateio" | "comum" | "area";
export const TEXTO_DE_COMO_REPARTE: Readonly<Record<ComoReparte, string>> = {
  pedido: "Pelos itens do pedido",
  delivery: "Delivery",
  rateio: "Pelo rateio da despesa fixa",
  comum: "Comum",
  area: "Pela área do estoque",
};

/** Um registro que forma um número do resultado. `porFrente` soma exatamente `valorCentavos`. */
export type ItemDaOrigem = {
  tipo: TipoDaOrigem;
  dia: string;
  descricao: string;
  pedidoId: number | null;
  contaPagarId: number | null;
  sessaoId: number | null;
  valorCentavos: number;
  porFrente: PorFrente;
  reparte: ComoReparte;
};

export type OrigemDoResultado = {
  mes: string;
  regime: RegimeDoResultado;
  linha: string;
  nome: string;
  /** Nulo: a linha inteira; senão, só a parte daquela frente (cada item com a parte dele). */
  frente: FrenteDoResultado | null;
  itens: ItemDaOrigem[];
  /** O total de TODOS os registros (mesmo com a lista cortada): é o número da tela. */
  totalCentavos: number;
  porFrente: PorFrente;
  registros: number;
  cortado: boolean;
};

/** Até quantos itens a origem traz (o total vem sempre inteiro). */
export const ORIGEM_DO_RESULTADO_NO_MAXIMO = 500;

/** "2026-12" -> o primeiro e o último dia do mês. */
export function diasDoMes(mes: string): { de: string; ate: string } {
  const [a, m] = [Number(mes.slice(0, 4)), Number(mes.slice(5, 7))];
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return { de: `${mes}-01`, ate: `${mes}-${String(ultimo).padStart(2, "0")}` };
}

/** O mês anterior e o seguinte ("2026-01" -> "2025-12"). */
export function outroMes(mes: string, k: number): string {
  const [a, m] = [Number(mes.slice(0, 4)), Number(mes.slice(5, 7))];
  const t = a * 12 + (m - 1) + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}
