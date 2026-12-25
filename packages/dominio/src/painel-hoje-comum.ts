/**
 * Tela Hoje (decisão 0042, parte 2): o que o servidor devolve e as contas pequenas que a tela faz.
 * Sem banco: serve à tela e ao servidor. Dinheiro sempre em centavos inteiros.
 */
import { pode, type Acao } from "./permissoes";
import type { ResultadoDaSorveteria } from "./sorveteria-comum";

export const PERIODOS_DO_PAINEL = ["hoje", "ontem", "7dias", "mes"] as const;
export type PeriodoDoPainel = (typeof PERIODOS_DO_PAINEL)[number];

export const NOME_DO_PERIODO: Readonly<Record<PeriodoDoPainel, string>> = {
  hoje: "Hoje",
  ontem: "Ontem",
  "7dias": "7 dias",
  mes: "Mês",
};

export function ehPeriodoDoPainel(v: unknown): v is PeriodoDoPainel {
  return typeof v === "string" && (PERIODOS_DO_PAINEL as readonly string[]).includes(v);
}

/**
 * Ação que dá acesso ao dinheiro do período (decisão 0042, parte 2; decisões 0039 e 0041). É a mesma
 * regra de hoje: o movimento do dia (Fechamentos do caixa, Resumo do dia) é de `caixa.fechamentos_ver`,
 * que o gerente tem; o faturamento do mês é de `faturamento.ver`, que só os sócios, o administrador e o
 * financeiro têm. Por isso o "Mês" só aparece para quem vê o faturamento.
 */
export function acaoDoDinheiro(periodo: PeriodoDoPainel): Acao {
  return periodo === "mes" ? "faturamento.ver" : "caixa.fechamentos_ver";
}

/** As origens da tela Hoje: o caixa e as mesas juntos (mesa, balcão e retirada da equipe), o totem e o delivery. */
export const ORIGENS_DO_PAINEL = ["loja", "totem", "delivery"] as const;
export type OrigemDoPainel = (typeof ORIGENS_DO_PAINEL)[number];
export const NOME_DA_ORIGEM_DO_PAINEL: Readonly<Record<OrigemDoPainel, string>> = {
  loja: "Caixa e mesas",
  totem: "Totem",
  delivery: "Delivery",
};
export type LinhaDaOrigem = { origem: OrigemDoPainel; nome: string; pedidos: number | null; valorCentavos: number | null };

/** Um número do período e o do período anterior equivalente. */
export type NumeroComparado = { atual: number; anterior: number };

/** Uma barra do gráfico: hora do dia (0 a 23) ou dia do período (1, 2, ...). `atual` nulo = ainda não chegou. */
export type BarraDoPainel = { rotulo: string; atual: number | null; anterior: number };

export type PendenciaDoPainel = {
  /** Chave estável (para a lista na tela). */
  chave: string;
  situacao: "urgente" | "atencao" | "info";
  /** Palavra do selo (Urgente, Atenção...). */
  selo: string;
  texto: string;
  /** Texto do botão e a tela que faz a ação. */
  botao: string;
  caminho: string;
};

export type AcaoRapida = { texto: string; caminho: string; icone: "pausa" | "megafone" | "recibo" | "dinheiro" };

export type PainelDeHoje = {
  periodo: PeriodoDoPainel;
  /** Os botões de período que o cargo pode usar ("Mês" só com o faturamento). */
  periodos: PeriodoDoPainel[];
  /** Agora, no relógio do servidor (ISO). */
  agora: string;
  /** Fuso da loja (o "hoje" e a hora de cada venda são deste fuso). */
  fuso: string;
  /** Com o que se compara ("sábado passado", "os 7 dias anteriores"...). */
  comparacao: string;
  /** Valores das vendas: nulo para quem não vê o dinheiro do período. */
  vendas: { totalCentavos: NumeroComparado; ticketMedioCentavos: NumeroComparado } | null;
  /** Quantos pedidos (o supervisor conta só os do salão, como no Histórico). Nulo sem a ação. */
  pedidos: (NumeroComparado & { soSalao: boolean }) | null;
  /**
   * O período por origem (decisão 0066, PR T2b): o caixa e as mesas (o que a equipe lança), o totem e o delivery, cada um
   * separado. Só as origens com venda, nessa ordem. `pedidos` nulo sem `pedidos.ver_todos`; `valorCentavos` nulo sem o
   * dinheiro do período. O supervisor (só o salão) não vê o delivery. Nulo sem nenhuma das duas ações.
   */
  origens: LinhaDaOrigem[] | null;
  /** Tempo médio do envio à cozinha até ficar pronto (segundos). Nulo sem a ação; `atual` nulo sem medida. */
  preparo: { atual: number | null; anterior: number | null; medidos: number } | null;
  /**
   * O que está à venda agora na loja (RC-09). `semFicha`: produtos sem ficha técnica (o sistema não sabe
   * quando vão acabar); `foraDoHorario` e `esgotados` (esgotado ou "acabou") explicam o que não está à venda.
   */
  aVenda: { aVenda: number; total: number; acabando: number; semFicha: number; foraDoHorario: number; esgotados: number } | null;
  /** Gráfico: por hora (Hoje e Ontem) ou por dia (7 dias e Mês), em centavos. Nulo sem o dinheiro. */
  grafico: { tipo: "hora" | "dia"; barras: BarraDoPainel[]; ate: string | null } | null;
  precisa: PendenciaDoPainel[];
  cozinha: { tipoId: number; nome: string; area: string; pedidos: number; esperaS: number }[] | null;
  caixas: { sessaoId: number; terminal: string; operador: string; abertaEm: string }[] | null;
  equipe: { usuarioId: number; nome: string; cargo: string; onde: "aparelho" | "estacao" }[] | null;
  acoesRapidas: AcaoRapida[];
  /**
   * A sorveteria 60 Sabores no período, como linha própria (RC-11; decisão 0046): o fechamento do dia copiado do sistema
   * da franquia, com a origem e a data. Nulo para quem não vê o faturamento (sócios, administrador e financeiro veem).
   */
  sorveteria: SorveteriaNoPainel | null;
};

export type SorveteriaNoPainel = {
  totalCentavos: number;
  atendimentos: number;
  ticketMedioCentavos: number;
  /** Quantos dias do período já têm o fechamento lançado. */
  diasLancados: number;
  /** Dias do período (até ontem) ainda sem lançamento. */
  faltam: string[];
  /** O último dia lançado até o fim do período, com a origem ("origem: sistema da franquia (lançado à mão por...)"). */
  ultimo: ResultadoDaSorveteria["ultimo"];
  /** O cargo também lança (o link vai para a tela de lançamento; senão, para o Faturamento). */
  podeLancar: boolean;
};

/**
 * Selo do número "À venda" (decisão 0042, parte 3): sempre um estado coerente, com o motivo.
 * "Nada acabando" só quando há produto à venda e todos têm ficha técnica (sem ficha, o sistema não sabe).
 */
export function seloDoAVenda(a: NonNullable<PainelDeHoje["aVenda"]>): { situacao: "ok" | "atencao" | "urgente" | "info" | "inativo"; texto: string; motivo: string | null } {
  if (a.total === 0) return { situacao: "inativo", texto: "Sem produtos", motivo: "Nenhum produto ativo no cardápio." };
  if (a.aVenda === 0) {
    if (a.foraDoHorario === a.total) return { situacao: "info", texto: "Fora do horário", motivo: "Agora a loja está fora do horário de venda." };
    return {
      situacao: "urgente",
      texto: "Nada à venda",
      motivo: a.esgotados > 0 ? `${a.esgotados === 1 ? "1 produto esgotado" : `${a.esgotados} produtos esgotados`} no estoque; o resto fora do horário.` : "Confira os horários de venda.",
    };
  }
  if (a.acabando > 0) return { situacao: "atencao", texto: a.acabando === 1 ? "1 acabando" : `${a.acabando} acabando`, motivo: null };
  if (a.semFicha > 0)
    return {
      situacao: "info",
      texto: a.semFicha === a.total ? "Sem ficha técnica" : `${a.semFicha} sem ficha técnica`,
      motivo: "Sem a ficha técnica o sistema não sabe quanto do estoque o produto gasta, nem avisa quando vai acabar.",
    };
  return { situacao: "ok", texto: "Nada acabando", motivo: null };
}

/** Variação em porcentagem inteira; nulo quando o anterior é zero (não há base para comparar). */
export function variacaoPorcento(n: NumeroComparado): number | null {
  if (n.anterior === 0) return null;
  return Math.round(((n.atual - n.anterior) * 100) / n.anterior);
}

/** Tíquete médio em centavos inteiros (arredondado); zero sem pedido. */
export function ticketMedio(totalCentavos: number, pedidos: number): number {
  return pedidos > 0 ? Math.round(totalCentavos / pedidos) : 0;
}

/** Ações rápidas do celular: só telas que já existem, cada uma com a ação que a tela de destino pede. */
const ACOES_RAPIDAS: readonly (AcaoRapida & { exige: readonly Acao[] })[] = [
  { texto: "Pausar venda", caminho: "/configuracoes?secao=loja&tela=horarios", icone: "pausa", exige: ["cadastros.ver", "horarios.gerenciar"] },
  { texto: "Mandar comunicado", caminho: "/comunicados", icone: "megafone", exige: ["comunicados.enviar"] },
  { texto: "Novo pedido", caminho: "/atendimento/novo-pedido", icone: "recibo", exige: ["pedidos.lancar"] },
  { texto: "Contar um caixa", caminho: "/fechamentos-do-caixa", icone: "dinheiro", exige: ["caixa.fechamentos_ver", "caixa.conferir"] },
];
const MAX_ACOES_RAPIDAS = 3;

/** As ações rápidas que o cargo pode usar (no máximo 3, na ordem do catálogo). */
export function acoesRapidasDoCargo(cargoAtivo: string | null | undefined): AcaoRapida[] {
  return ACOES_RAPIDAS.filter((a) => a.exige.every((x) => pode(cargoAtivo, x)))
    .slice(0, MAX_ACOES_RAPIDAS)
    .map(({ texto, caminho, icone }) => ({ texto, caminho, icone }));
}

/** Os períodos que o cargo pode pedir ("Mês" só com o faturamento). */
export function periodosDoCargo(cargoAtivo: string | null | undefined): PeriodoDoPainel[] {
  return PERIODOS_DO_PAINEL.filter((p) => p !== "mes" || pode(cargoAtivo, acaoDoDinheiro("mes")));
}
