/**
 * Painéis (E33, decisão 0081): o que o servidor devolve, quem vê cada parte e o endereço que leva cada número à lista que
 * o forma ("o número abre a origem"). Sem banco: serve à tela e ao servidor. Dinheiro sempre em centavos inteiros.
 *
 * Quem vê (H1 da decisão 0081, RC-12; a única ação nova é `paineis.ver`, que só abre a área):
 * - valores em R$: `caixa.fechamentos_ver` (sócios, administrador, gerente, financeiro e programador). O supervisor NÃO
 *   tem: vê tudo em quantidade (decisão 0042: o supervisor não vê valor de venda);
 * - pedidos (a contagem, a lista dos pedidos e os mais vendidos): `pedidos.ver_todos`. O financeiro NÃO tem: vê o
 *   dinheiro sem os pedidos (como no Relatório de vendas), e o número dele abre a soma por dia;
 * - só o salão (os pedidos do canal da loja, sem o delivery): o supervisor, a mesma regra do Histórico de pedidos (RC-17);
 * - Mês e Personalizado (os filtros livres dos sócios): `faturamento.ver`, como no Relatório de vendas;
 * - margem e lucro (PR 5 da E33): `custos.ver` E `faturamento.ver` (`podeVerLucroBruto`): o gerente (não sócio) fica de fora.
 *
 * O mesmo número e a mesma lista: a origem de cada número pede a MESMA permissão que o número e, no mesmo instante (o
 * `agora` do painel), soma exatamente o que o número mostra (o teste confere cada um contra a lista). A tela ainda confere a
 * soma que chegou com o número e, se diferirem, atualiza o painel e avisa.
 */
import { pode, type Acao } from "./permissoes";
import type { NumeroComparado } from "./painel-hoje-comum";
import {
  CANAIS_DO_RELATORIO,
  NOME_DO_CANAL_DO_RELATORIO,
  PERIODOS_DO_RELATORIO,
  podeVerLucroBruto,
  type CanalDoRelatorio,
  type PeriodoDoRelatorio,
} from "./relatorio-vendas-comum";

/** Abre a área "Painéis" (a página e a rota da origem). */
export const ACAO_DOS_PAINEIS: Acao = "paineis.ver";
/** Valores em R$ nos painéis: o dinheiro do dia, a mesma ação das vendas da tela Hoje e do Relatório de vendas. */
export const ACAO_DO_DINHEIRO_DOS_PAINEIS: Acao = "caixa.fechamentos_ver";
/** Pedidos nos painéis (contagem, lista, mais vendidos): a regra das quantidades da tela Hoje. */
export const ACAO_DOS_PEDIDOS_DOS_PAINEIS: Acao = "pedidos.ver_todos";
/** Mês e Personalizado: faturamento (decisão 0041). */
export const ACAO_DOS_PERIODOS_LIVRES: Acao = "faturamento.ver";

/** Cargos que veem só o salão (os pedidos do canal da loja), como no Histórico de pedidos. */
const SO_SALAO: readonly string[] = ["supervisor"];

export type VistaDosPaineis = {
  /** Valores em R$. */
  dinheiro: boolean;
  /** Contagem e lista dos pedidos, mais vendidos. */
  pedidos: boolean;
  /** Só os pedidos do salão (sem o delivery). */
  soSalao: boolean;
  /** Margem e lucro (PR 5 da E33). */
  margem: boolean;
  /** Os botões de período que o cargo pode usar. */
  periodos: PeriodoDoRelatorio[];
  /** Os canais que o cargo pode escolher no filtro. */
  canais: CanalDoRelatorio[];
};

/** O que o cargo vê nos painéis; nulo para quem não abre a área. */
export function vistaDosPaineis(cargoAtivo: string | null | undefined): VistaDosPaineis | null {
  if (!pode(cargoAtivo, ACAO_DOS_PAINEIS)) return null;
  const soSalao = !!cargoAtivo && SO_SALAO.includes(cargoAtivo);
  return {
    dinheiro: pode(cargoAtivo, ACAO_DO_DINHEIRO_DOS_PAINEIS),
    pedidos: pode(cargoAtivo, ACAO_DOS_PEDIDOS_DOS_PAINEIS),
    soSalao,
    margem: podeVerLucroBruto(cargoAtivo),
    periodos: PERIODOS_DO_RELATORIO.filter((p) => !periodoLivre(p) || pode(cargoAtivo, ACAO_DOS_PERIODOS_LIVRES)),
    canais: CANAIS_DO_RELATORIO.filter((c) => !soSalao || c !== "delivery"),
  };
}

/** Mês e Personalizado pedem o faturamento. */
export const periodoLivre = (p: PeriodoDoRelatorio) => p === "mes" || p === "personalizado";

/** O filtro dos painéis: o período (H8) e, se escolhido, um canal. */
export type FiltroDosPaineis = { periodo: PeriodoDoRelatorio; de?: string; ate?: string; canal?: CanalDoRelatorio };

/**
 * Os números que abrem a origem:
 * - `vendas`: o valor vendido (R$); `pedidos`: quantos pedidos; `ticket`: vendas ÷ pedidos;
 * - `hora`: o da hora do dia (`hora`, 0 a 23), somado em todos os dias do período (R$ para quem vê dinheiro; senão, pedidos);
 * - `produto`: as unidades vendidas de um produto (`produtoId`).
 */
export const ALVOS_DA_ORIGEM = ["vendas", "pedidos", "ticket", "hora", "produto"] as const;
export type AlvoDaOrigem = (typeof ALVOS_DA_ORIGEM)[number];
export type SerieDaOrigem = "atual" | "anterior";

/** `instante`: o `agora` do painel (ISO), para a lista ser a do número que está na tela (decisão 0081, B1 da revisão). */
export type PedidoDaOrigem = FiltroDosPaineis & { alvo: AlvoDaOrigem; serie?: SerieDaOrigem; hora?: number; produtoId?: number; pagina?: number; instante?: string };

/**
 * As permissões de cada número (as mesmas da origem): R$ pede o dinheiro; pedidos, tíquete e mais vendidos pedem os
 * pedidos; a hora abre para quem vê um dos dois (em R$ ou em pedidos).
 */
export function acoesDoAlvo(alvo: AlvoDaOrigem): { todas: readonly Acao[]; umaDelas?: readonly Acao[] } {
  switch (alvo) {
    case "vendas":
      return { todas: [ACAO_DO_DINHEIRO_DOS_PAINEIS] };
    case "pedidos":
    case "produto":
      return { todas: [ACAO_DOS_PEDIDOS_DOS_PAINEIS] };
    case "ticket":
      return { todas: [ACAO_DO_DINHEIRO_DOS_PAINEIS, ACAO_DOS_PEDIDOS_DOS_PAINEIS] };
    case "hora":
      return { todas: [], umaDelas: [ACAO_DO_DINHEIRO_DOS_PAINEIS, ACAO_DOS_PEDIDOS_DOS_PAINEIS] };
  }
}

/** Quantas linhas a origem traz por página. */
export const LINHAS_DA_ORIGEM_POR_PAGINA = 50;
/** Quantos produtos o bloco dos mais vendidos traz. */
export const MAIS_VENDIDOS_DOS_PAINEIS = 10;

export type MaisVendidoDoPainel = { produtoId: number; nome: string; categoria: string; quantidade: number; anterior: number; valorCentavos: number | null };

/**
 * Um ponto de "por hora": a hora do dia e o valor do período e do anterior (centavos ou pedidos, ver `porHoraEm`). `atual`
 * nulo: em Hoje, a hora ainda não chegou.
 */
export type HoraDoPainel = { hora: number; atual: number | null; anterior: number };

export type PaineisDeVendas = {
  filtro: FiltroDosPaineis;
  vista: VistaDosPaineis;
  /** Primeiro e último dia do período e do anterior, no fuso da loja (AAAA-MM-DD). */
  de: string;
  ate: string;
  anteriorDe: string;
  anteriorAte: string;
  /** Com o que se compara ("sábado passado", "7 dias antes"...). */
  comparacao: string;
  /**
   * O instante em que o painel foi calculado (ISO), o fuso da loja e hoje no fuso da loja (o limite do personalizado). A
   * gaveta manda `agora` à origem (`instante`), para a lista ser a deste número.
   */
  agora: string;
  fuso: string;
  hoje: string;
  /** Nulos quando o cargo não vê (R$ sem o dinheiro; pedidos e tíquete sem os pedidos). */
  vendasCentavos: NumeroComparado | null;
  pedidos: NumeroComparado | null;
  ticketCentavos: NumeroComparado | null;
  /** Por hora do dia, somado no período: em centavos para quem vê dinheiro; senão, em pedidos. */
  porHoraEm: "centavos" | "pedidos";
  porHora: HoraDoPainel[];
  /** Os mais vendidos, em unidades (nulo sem os pedidos); o valor só com o dinheiro. */
  maisVendidos: MaisVendidoDoPainel[] | null;
};

/** Uma linha da origem: um pedido (quem vê os pedidos) ou um dia (quem vê só o dinheiro, o financeiro). */
export type LinhaDaListaDeOrigem =
  | { tipo: "pedido"; pedidoId: number; quando: string; canal: CanalDoRelatorio; nomeDoCanal: string; quantidade: number; valorCentavos: number | null }
  | { tipo: "dia"; dia: string; valorCentavos: number };

export type ListaDeOrigem = {
  alvo: AlvoDaOrigem;
  serie: SerieDaOrigem;
  /** "Vendas", "Pedidos", "11h", o nome do produto. */
  titulo: string;
  /** O instante da lista (o do painel, ISO). */
  instante: string;
  /** Até que hora do último dia a lista vai ("13:05"); nulo quando vai até o fim do dia. */
  ateAs: string | null;
  de: string;
  ate: string;
  forma: "pedidos" | "dias";
  /** A soma da lista inteira (todas as páginas): é o número do painel. Nulos quando o cargo não vê. */
  soma: { centavos: number | null; pedidos: number | null; quantidade: number | null };
  pagina: number;
  paginas: number;
  linhas: LinhaDaListaDeOrigem[];
};

export const NOME_DO_CANAL_DOS_PAINEIS = NOME_DO_CANAL_DO_RELATORIO;

export function ehAlvoDaOrigem(v: unknown): v is AlvoDaOrigem {
  return typeof v === "string" && (ALVOS_DA_ORIGEM as readonly string[]).includes(v);
}

/** Os parâmetros do filtro, na ordem de sempre (o mesmo endereço para o mesmo filtro). */
function parametrosDoFiltro(f: FiltroDosPaineis): URLSearchParams {
  const p = new URLSearchParams();
  if (f.periodo !== "hoje") p.set("periodo", f.periodo);
  if (f.periodo === "personalizado" && f.de && f.ate) {
    p.set("de", f.de);
    p.set("ate", f.ate);
  }
  if (f.canal) p.set("canal", f.canal);
  return p;
}

/** O endereço da tela para um filtro (os botões de período e de canal). */
export function enderecoDosPaineis(f: FiltroDosPaineis): string {
  const q = parametrosDoFiltro(f).toString();
  return q ? `/relatorios/paineis?${q}` : "/relatorios/paineis";
}

/** O endereço da rota que devolve a lista que forma um número (o mesmo filtro do painel). */
export function enderecoDaOrigem(f: FiltroDosPaineis, alvo: { alvo: AlvoDaOrigem; serie?: SerieDaOrigem; hora?: number; produtoId?: number; pagina?: number; instante?: string }): string {
  const p = parametrosDoFiltro(f);
  p.set("alvo", alvo.alvo);
  if (alvo.serie === "anterior") p.set("serie", "anterior");
  if (alvo.hora !== undefined) p.set("hora", String(alvo.hora));
  if (alvo.produtoId !== undefined) p.set("produto", String(alvo.produtoId));
  if (alvo.pagina && alvo.pagina > 1) p.set("pagina", String(alvo.pagina));
  if (alvo.instante) p.set("instante", alvo.instante);
  return `/api/paineis/origem?${p.toString()}`;
}

/** Lê os parâmetros do endereço (tela e rota) para o pedido ao domínio, sem validar (o domínio valida). */
export function pedidoDoEndereco(sp: URLSearchParams): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const k of ["periodo", "de", "ate", "canal", "alvo", "serie", "instante"]) {
    const v = sp.get(k);
    if (v !== null) o[k] = v;
  }
  for (const [k, campo] of [["hora", "hora"], ["produto", "produtoId"], ["pagina", "pagina"]] as const) {
    const v = sp.get(k);
    if (v !== null) o[campo] = /^[0-9]{1,10}$/.test(v) ? Number(v) : v;
  }
  return o;
}

/** "11h" a partir de 11. */
export const textoDaHora = (h: number) => `${h}h`;
