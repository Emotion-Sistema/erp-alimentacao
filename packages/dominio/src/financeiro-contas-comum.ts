/**
 * Base do financeiro completo (E30 PR 1; RC-15; decisão 0079): o que a tela e o servidor dividem. Sem banco.
 *
 * - Contas onde o dinheiro fica: banco (Itaú, Unicred, Mercado Pago), cartão de crédito da empresa e o cofre da loja.
 * - Saldo inicial: lançamento manual com data, valor, motivo, autor e hora; vale o último.
 * - Plano de contas gerencial em dois níveis (grupo e categoria); só se desativa.
 */

export const TIPOS_DE_CONTA = ["banco", "cartao_credito", "cofre"] as const;
export type TipoDeConta = (typeof TIPOS_DE_CONTA)[number];

export const NOME_DO_TIPO_DE_CONTA: Readonly<Record<TipoDeConta, string>> = {
  banco: "Conta no banco",
  cartao_credito: "Cartão de crédito da empresa",
  cofre: "Cofre da loja",
};

/** Onde a linha entra no resultado do mês (PR 18). Sócios ficam fora do resultado da operação (H19). */
export const TIPOS_DE_CATEGORIA = ["receita", "custo", "despesa", "investimento", "socios"] as const;
export type TipoDeCategoria = (typeof TIPOS_DE_CATEGORIA)[number];

export const NOME_DO_TIPO_DE_CATEGORIA: Readonly<Record<TipoDeCategoria, string>> = {
  receita: "Receita",
  custo: "Custo das vendas",
  despesa: "Despesa",
  investimento: "Investimento",
  socios: "Sócios (fora do resultado da operação)",
};

/** Limites dos campos (os mesmos do banco, migração 0185). */
export const LIMITES_DO_FINANCEIRO_BASE = {
  nomeMinimo: 2,
  nomeMaximo: 60,
  motivoMinimo: 3,
  motivoMaximo: 300,
  /** R$ 1 bilhão, para mais ou para menos. */
  saldoMaximoCentavos: 100_000_000_000,
  dataMinima: "2020-01-01",
} as const;

export type SaldoInicial = {
  id: number;
  data: string;
  valorCentavos: number;
  motivo: string;
  por: string;
  em: string;
};

export type ContaFinanceira = {
  id: number;
  tipo: TipoDeConta;
  nome: string;
  instituicao: string | null;
  diaFechamento: number | null;
  diaVencimento: number | null;
  ativa: boolean;
  /** O saldo inicial que vale (o último lançado); null = ainda não lançado. */
  saldoInicial: SaldoInicial | null;
  /** Os anteriores, do mais novo para o mais antigo (nada se apaga). */
  saldosAnteriores: SaldoInicial[];
  atualizadoPor: string;
  atualizadoEm: string;
};

export type ContasFinanceiras = { contas: ContaFinanceira[]; podeMudar: boolean };

export type CategoriaDoPlano = {
  id: number;
  nome: string;
  tipo: TipoDeCategoria;
  /** A chave estável das que vieram com o sistema; null nas criadas depois. */
  chave: string | null;
  /** Usada pelo sistema sozinho: não se desativa. */
  fixa: boolean;
  ativa: boolean;
};

export type GrupoDoPlano = CategoriaDoPlano & { categorias: CategoriaDoPlano[] };

export type PlanoDeContas = { grupos: GrupoDoPlano[]; podeMudar: boolean };
