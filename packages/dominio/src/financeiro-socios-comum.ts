/**
 * O movimento dos sócios (E30 PR 9 e 9b; decisão 0079, H19 com as respostas R6 e R9): o que a tela e o servidor dividem (sem
 * nada do servidor). Os tipos, os nomes, a forma do que a rota devolve e as visões da tela (lista padrão, decisão 0042).
 */

export const TIPOS_DE_MOVIMENTO_DO_SOCIO = ["aporte", "retirada", "pro_labore"] as const;
export type TipoDeMovimentoDoSocio = (typeof TIPOS_DE_MOVIMENTO_DO_SOCIO)[number];
export const NOME_DO_MOVIMENTO_DO_SOCIO: Readonly<Record<TipoDeMovimentoDoSocio, string>> = { aporte: "Aporte", retirada: "Retirada", pro_labore: "Pró-labore" };

export type MovimentoDoSocio = {
  id: number;
  socioId: number;
  socio: string;
  tipo: TipoDeMovimentoDoSocio;
  valorCentavos: number;
  dia: string;
  contaFinanceiraId: number | null;
  contaFinanceira: string | null;
  contaPagarId: number | null;
  descricao: string;
  por: string;
  em: string;
  estorno: { motivo: string; por: string; em: string } | null;
};
export type TotaisDoSocio = { socioId: number; socio: string; aporteCentavos: number; retiradaCentavos: number; proLaboreCentavos: number };
export type MovimentoDosSocios = { de: string; ate: string; movimentos: MovimentoDoSocio[]; totais: TotaisDoSocio[]; socios: { id: number; nome: string }[]; cortada: boolean };

/**
 * As visões da tela (E30 PR 9b): todos (em vigor e estornados), um tipo (só os em vigor, como os totais) e os estornados.
 */
export const VISOES_DO_MOVIMENTO_DOS_SOCIOS = ["todos", "aporte", "retirada", "pro_labore", "estornados"] as const;
export type VisaoDoMovimentoDosSocios = (typeof VISOES_DO_MOVIMENTO_DOS_SOCIOS)[number];
export const NOME_DA_VISAO_DO_MOVIMENTO_DOS_SOCIOS: Readonly<Record<VisaoDoMovimentoDosSocios, string>> = {
  todos: "Todos",
  aporte: "Aportes",
  retirada: "Retiradas",
  pro_labore: "Pró-labore",
  estornados: "Estornados",
};
export function naVisaoDoMovimento(m: Pick<MovimentoDoSocio, "tipo" | "estorno">, visao: VisaoDoMovimentoDosSocios): boolean {
  if (visao === "todos") return true;
  if (visao === "estornados") return m.estorno !== null;
  return m.estorno === null && m.tipo === visao;
}

/** Os totais por tipo (a linha "Total" da tabela por sócio): a soma dos totais de cada sócio, que o servidor já fez sem os estornados. */
export function totaisPorTipo(totais: readonly TotaisDoSocio[]): Record<TipoDeMovimentoDoSocio, number> {
  return totais.reduce(
    (t, s) => ({ aporte: t.aporte + s.aporteCentavos, retirada: t.retirada + s.retiradaCentavos, pro_labore: t.pro_labore + s.proLaboreCentavos }),
    { aporte: 0, retirada: 0, pro_labore: 0 },
  );
}
