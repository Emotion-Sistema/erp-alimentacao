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
/**
 * Desempenho de cada pessoa da equipe (por atendente; cancelamentos e descontos por pessoa; o filtro de atendente): quem já
 * gerencia a equipe (`usuarios.gerenciar`: sócios, administrador, gerente e programador; decisão 0081, H2, "Sim!" do
 * responsável em 29/12/2026). O supervisor e o financeiro não veem o desempenho dos colegas pelo nome.
 */
export const ACAO_DA_EQUIPE_DOS_PAINEIS: Acao = "usuarios.gerenciar";
/** Ver o motivo do desconto de convênio (como nos Fechamentos do caixa, decisão 0047): o financeiro ou quem cuida dos convênios. */
export const ACOES_DO_MOTIVO_DO_CONVENIO: readonly Acao[] = ["financeiro.ver", "convenios.gerenciar"];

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
  /** O desempenho de cada pessoa da equipe pelo nome (por atendente, cancelamentos e descontos por pessoa, filtro de atendente). */
  equipe: boolean;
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
    equipe: pode(cargoAtivo, ACAO_DA_EQUIPE_DOS_PAINEIS),
    periodos: PERIODOS_DO_RELATORIO.filter((p) => !periodoLivre(p) || pode(cargoAtivo, ACAO_DOS_PERIODOS_LIVRES)),
    canais: CANAIS_DO_RELATORIO.filter((c) => !soSalao || c !== "delivery"),
  };
}

/** Mês e Personalizado pedem o faturamento. */
export const periodoLivre = (p: PeriodoDoRelatorio) => p === "mes" || p === "personalizado";

/**
 * O filtro dos painéis: o período (H8) e, se escolhidos, um canal, um atendente (quem lançou o item; só com `equipe`) e uma
 * categoria de produto (vale para as vendas e os cancelamentos; os descontos são do pedido inteiro e somem com ela).
 */
export type FiltroDosPaineis = { periodo: PeriodoDoRelatorio; de?: string; ate?: string; canal?: CanalDoRelatorio; atendenteId?: number; categoriaId?: number };

/**
 * Os números que abrem a origem:
 * - `vendas`: o valor vendido (R$); `pedidos`: quantos pedidos; `ticket`: vendas ÷ pedidos;
 * - `hora`: o da hora do dia (`hora`, 0 a 23), somado em todos os dias do período (R$ para quem vê dinheiro; senão, pedidos);
 * - `produto`: as unidades vendidas de um produto (`produtoId`);
 * - `diaDaSemana`: o do dia da semana (`diaDaSemana`, 0 = domingo), somado no período (R$ ou pedidos, como a hora);
 * - `cancelamentos`: os cancelamentos feitos no período (de item e de pedido inteiro), com `motivo` e `pessoaId` opcionais;
 * - `descontos`: os descontos lançados no período, com `motivo` (o tipo do desconto) e `pessoaId` (quem autorizou) opcionais.
 * O atendente e o canal de uma linha das tabelas vão como filtro (`atendenteId`, `canal`), com o mesmo alvo do número.
 */
export const ALVOS_DA_ORIGEM = ["vendas", "pedidos", "ticket", "hora", "produto", "diaDaSemana", "cancelamentos", "descontos", "rodadas", "entregas", "preparos", "semVenda", "estoqueItens", "estoqueConsumo", "estoqueSobra", "ocupacoes"] as const;
/** Os alvos do painel de Tempos (PR 3): só com o filtro de período e de canal. */
export const ALVOS_DOS_TEMPOS = ["rodadas", "entregas", "preparos"] as const;
export const ehAlvoDosTempos = (a: AlvoDaOrigem) => (ALVOS_DOS_TEMPOS as readonly string[]).includes(a);
/** As rodadas ou entregas de um número de Tempos: todas, as no prazo, as atrasadas ou (rodadas) as que ainda não ficaram prontas. */
export const SITUACOES_DO_PRAZO = ["todas", "no_prazo", "atrasadas", "pendentes"] as const;
export type SituacaoDoPrazo = (typeof SITUACOES_DO_PRAZO)[number];
export type AlvoDaOrigem = (typeof ALVOS_DA_ORIGEM)[number];
export type SerieDaOrigem = "atual" | "anterior";

/** `instante`: o `agora` do painel (ISO), para a lista ser a do número que está na tela (decisão 0081, B1 da revisão). */
export type PedidoDaOrigem = FiltroDosPaineis & {
  alvo: AlvoDaOrigem;
  serie?: SerieDaOrigem;
  hora?: number;
  produtoId?: number;
  diaDaSemana?: number;
  motivo?: string;
  pessoaId?: number;
  /** Tempos: a situação no prazo (rodadas e entregas) e o recorte do preparo (produto, estação, turno). */
  situacao?: SituacaoDoPrazo;
  estacaoId?: number;
  turnoId?: number;
  /** Venda perdida: os períodos que começaram neste dia da loja (AAAA-MM-DD). */
  dia?: string;
  /** Estoque: a área, o item e (na lista dos itens) só os que acabam logo. */
  area?: AreaDoEstoqueDoPainel;
  itemId?: number;
  acabando?: boolean;
  /** Salão: o código da mesa (a posição no mapa; `mesa_numero.codigo`). */
  mesa?: string;
  /** Salão: só as ocupações já fechadas (as do tempo médio; B1 da revisão do PR 767). */
  fechadas?: boolean;
  pagina?: number;
  instante?: string;
};

/** Os motivos de cancelamento (o tipo gravado no cancelamento do item; o pedido inteiro cancelado é um motivo à parte). */
export const MOTIVOS_DE_CANCELAMENTO = ["lancado_errado", "cliente_trocou", "outro", "sem_tipo", "pedido_cancelado"] as const;
export type MotivoDeCancelamento = (typeof MOTIVOS_DE_CANCELAMENTO)[number];
export const NOME_DO_MOTIVO_DE_CANCELAMENTO: Readonly<Record<MotivoDeCancelamento, string>> = {
  lancado_errado: "Lançado errado",
  cliente_trocou: "Cliente trocou",
  outro: "Outro motivo",
  sem_tipo: "Sem tipo (registro antigo)",
  pedido_cancelado: "Pedido inteiro cancelado",
};
/** Os tipos de desconto lançados no pedido (a mesma lista que os Fechamentos do caixa contam). */
export const TIPOS_DE_DESCONTO_DOS_PAINEIS = ["porcento", "valor", "cortesia", "funcionario", "convenio"] as const;
export type TipoDeDescontoDoPainel = (typeof TIPOS_DE_DESCONTO_DOS_PAINEIS)[number];
export const NOME_DO_TIPO_DE_DESCONTO: Readonly<Record<TipoDeDescontoDoPainel, string>> = {
  porcento: "Desconto em %",
  valor: "Desconto em R$",
  cortesia: "Cortesia",
  funcionario: "Desconto de funcionário",
  convenio: "Convênio de empresa",
};
export const NOME_DO_DIA_DA_SEMANA = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"] as const;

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
    case "diaDaSemana":
      return { todas: [], umaDelas: [ACAO_DO_DINHEIRO_DOS_PAINEIS, ACAO_DOS_PEDIDOS_DOS_PAINEIS] };
    // Cancelamentos e descontos: listas de pedidos (o R$ só com o dinheiro; a pessoa só com a equipe, conferida à parte).
    // Tempos (H19): listas de rodadas, entregas e itens de pedidos, sem R$.
    // Venda perdida (H24): períodos de produto sem venda, sem pedido nem pessoa; o R$ da estimativa só com o dinheiro.
    case "semVenda":
      return { todas: [] };
    // Estoque (H30): itens e movimentos do estoque, sem pedido nem pessoa; a área é conferida à parte (a do cargo).
    case "estoqueItens":
    case "estoqueConsumo":
    case "estoqueSobra":
      return { todas: [] };
    // Salão (H37): as ocupações são pedidos de mesa.
    case "cancelamentos":
    case "descontos":
    case "rodadas":
    case "entregas":
    case "preparos":
    case "ocupacoes":
      return { todas: [ACAO_DOS_PEDIDOS_DOS_PAINEIS] };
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

/** Vendas de um canal (os nulos seguem a vista: R$ sem o dinheiro; pedidos e tíquete sem os pedidos). */
export type CanalDoPainel = { canal: CanalDoRelatorio; nome: string; valorCentavos: number | null; pedidos: number | null; ticketCentavos: number | null; participacaoDecimos: number | null };
/** Um dia da semana somado no período (na medida de `porHoraEm`). */
export type DiaDaSemanaDoPainel = { dia: number; nome: string; atual: number; anterior: number };
/** Desempenho de quem lançou os itens (só com `equipe`): vendas, pedidos, tíquete e o que se cancelou dos itens dele. */
export type AtendenteDoPainel = {
  usuarioId: number;
  nome: string;
  valorCentavos: number;
  pedidos: number;
  ticketCentavos: number;
  /** Cancelamentos de itens que ele lançou, feitos no período (eventos, unidades e R$). */
  cancelamentos: number;
  unidadesCanceladas: number;
  canceladoCentavos: number;
};
/** Uma linha de "por motivo" ou "por pessoa" (cancelamentos e descontos). */
export type GrupoDoPainel = { chave: string; nome: string; eventos: number; unidades: number | null; centavos: number | null; pessoaId?: number | null };
export type CancelamentosDoPainel = {
  /** Os cancelamentos do período e do anterior: quantos (eventos), unidades e R$ (só com o dinheiro). */
  eventos: NumeroComparado;
  unidades: NumeroComparado;
  centavos: NumeroComparado | null;
  porMotivo: GrupoDoPainel[];
  /** Só com `equipe`. */
  porPessoa: GrupoDoPainel[] | null;
};
export type DescontosDoPainel = {
  /** Quantos descontos foram lançados (o valor do desconto depende da conta: não entra aqui, H13 da 0081). */
  eventos: NumeroComparado;
  porTipo: GrupoDoPainel[];
  /** Quem autorizou; só com `equipe`. */
  porPessoa: GrupoDoPainel[] | null;
};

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
  /** Vendas por canal (só os canais com venda, na ordem do catálogo). */
  porCanal: CanalDoPainel[];
  /** Vendas por dia da semana (na medida de `porHoraEm`), só os dias com venda no período ou no anterior. */
  porDiaDaSemana: DiaDaSemanaDoPainel[];
  /** Por atendente (quem lançou os itens), do maior para o menor; nulo sem `equipe`. Totem e loja online não têm atendente. */
  porAtendente: AtendenteDoPainel[] | null;
  /** Cancelamentos (nulo sem os pedidos). */
  cancelamentos: CancelamentosDoPainel | null;
  /** Descontos (nulo sem os pedidos, ou com o filtro de categoria: o desconto é do pedido inteiro). */
  descontos: DescontosDoPainel | null;
  /** As opções dos filtros: as categorias com venda no período e (com `equipe`) os atendentes. */
  opcoes: { categorias: { id: number; nome: string }[]; atendentes: { id: number; nome: string }[] | null };
  /** Os nomes do atendente e da categoria do filtro, para a tela. */
  nomesDoFiltro: { atendente?: string; categoria?: string };
};

/** Uma linha da origem: um pedido (quem vê os pedidos) ou um dia (quem vê só o dinheiro, o financeiro). */
export type LinhaDaListaDeOrigem =
  | {
      tipo: "rodada";
      pedidoId: number;
      canal: CanalDoRelatorio;
      nomeDoCanal: string;
      enviadaEm: string;
      prometidoPara: string;
      /** Nulo: ainda na produção no instante do painel. */
      prontaEm: string | null;
      /** Quanto passou do prometido (0 no prazo; nulo se ainda não ficou pronta). */
      atrasoS: number | null;
    }
  | {
      tipo: "entrega";
      pedidoId: number;
      prometidoPara: string;
      prontoEm: string | null;
      saiuEm: string | null;
      entregueEm: string;
      atrasoS: number;
      /** A parte da cozinha (pronto depois do prometido dela) e a da rua (viagem maior que o tempo do bairro). */
      cozinhaS: number;
      ruaS: number;
    }
  | { tipo: "preparo"; pedidoId: number; produto: string; estacao: string; inicioEm: string; prontoEm: string; segundos: number }
  | (ItemDoGiro & { tipo: "item_do_estoque" })
  | {
      tipo: "ocupacao";
      pedidoId: number;
      /** "Mesa 9 (Mesão)". */
      mesa: string;
      abertaEm: string;
      /** Nulo: a mesa ainda estava aberta no instante (conta nas ocupações, fora do tempo médio). */
      fechadaEm: string | null;
      segundos: number | null;
    }
  | {
      tipo: "movimento_do_estoque";
      movimentoId: number;
      quando: string;
      /** "Venda e uso", "Produção de preparo", "Devolução", "Sobra descartada". */
      oQue: string;
      /** Quanto conta no número (o consumo, ou o produzido e a sobra na lista da sobra), em q4. */
      q4: number;
    }
  | {
      tipo: "sem_venda";
      produtoId: number;
      produto: string;
      /**
       * Os canais que ficaram sem venda nesse horário (B1 da revisão do PR 749): sem o filtro de canal, os períodos do produto
       * que se sobrepõem entre a loja e o delivery vêm juntos numa linha só ("Loja e Delivery"), com a união dos horários.
       */
      canais: CanalDoSemVenda[];
      nomeDoCanal: string;
      motivo: string;
      /** Sem base (produto com menos de 4 semanas de cadastro): fora da estimativa. */
      semBase: boolean;
      /** O começo e o fim dentro do período do painel (o período sem venda pode ter começado antes); fim nulo: ainda sem venda. */
      inicio: string;
      fim: string | null;
      segundos: number;
      /** A estimativa em décimos de unidade (a soma dos canais); nulo sem base ou sem os pedidos (o financeiro, L2). */
      decimos: number | null;
      /** A estimativa em R$ (nulo sem o dinheiro ou sem base). */
      centavos: number | null;
    }
  | { tipo: "pedido"; pedidoId: number; quando: string; canal: CanalDoRelatorio; nomeDoCanal: string; quantidade: number; valorCentavos: number | null }
  | { tipo: "dia"; dia: string; valorCentavos: number }
  | {
      tipo: "cancelamento";
      pedidoId: number;
      quando: string;
      canal: CanalDoRelatorio;
      nomeDoCanal: string;
      motivo: string;
      /** O que quem cancelou escreveu (nulo no pedido inteiro, que não pede texto). */
      texto: string | null;
      /** Quem cancelou; nulo sem `equipe`. */
      pessoa: string | null;
      quantidade: number;
      valorCentavos: number | null;
    }
  | {
      tipo: "desconto";
      pedidoId: number;
      quando: string;
      canal: CanalDoRelatorio;
      nomeDoCanal: string;
      tipoDoDesconto: string;
      motivo: string;
      /** Quem autorizou; nulo sem `equipe`. */
      pessoa: string | null;
    };

export type ListaDeOrigem = {
  alvo: AlvoDaOrigem;
  /** Estoque: o item está em contagem (cega) e a lista vem vazia, sem a soma (L1 da 2ª revisão do PR 761). */
  emContagem?: boolean;
  serie: SerieDaOrigem;
  /** "Vendas", "Pedidos", "11h", o nome do produto. */
  titulo: string;
  /** O instante da lista (o do painel, ISO). */
  instante: string;
  /** Até que hora do último dia a lista vai ("13:05"); nulo quando vai até o fim do dia. */
  ateAs: string | null;
  de: string;
  ate: string;
  forma: "pedidos" | "dias" | "cancelamentos" | "descontos" | "rodadas" | "entregas" | "preparos" | "semVenda" | "estoqueItens" | "estoqueMovimentos" | "ocupacoes";
  /**
   * A soma da lista inteira (todas as páginas): é o número do painel. Nulos quando o cargo não vê. `eventos`: quantos
   * cancelamentos ou descontos (nulo nas vendas).
   */
  /**
   * Tempos: `segundos` é a soma dos atrasos (rodadas, entregas) ou dos preparos; `atrasadas`, quantas da lista atrasaram (o
   * atraso médio é sempre só delas: B1 da revisão do PR 742). Venda perdida: `segundos` sem venda e `decimos` da estimativa.
   */
  soma: {
    centavos: number | null;
    pedidos: number | null;
    quantidade: number | null;
    eventos: number | null;
    segundos?: number | null;
    atrasadas?: number | null;
    /** Salão: das ocupações da lista, quantas já fecharam (os `segundos` são só delas; o tempo médio = segundos ÷ fechadas). */
    fechadas?: number | null;
    decimos?: number | null;
    /** Estoque: a soma em q4 (o consumo do item ou, na sobra, o produzido) e a sobra em q4. */
    q4?: number | null;
    sobraQ4?: number | null;
  };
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
  if (f.atendenteId) p.set("atendente", String(f.atendenteId));
  if (f.categoriaId) p.set("categoria", String(f.categoriaId));
  return p;
}

/** O endereço da tela para um filtro (os botões de período e de canal). */
export function enderecoDosPaineis(f: FiltroDosPaineis): string {
  const q = parametrosDoFiltro(f).toString();
  return q ? `/relatorios/paineis?${q}` : "/relatorios/paineis";
}

/** O endereço da rota que devolve a lista que forma um número (o mesmo filtro do painel). */
export function enderecoDaOrigem(f: FiltroDosPaineis, alvo: Omit<PedidoDaOrigem, keyof FiltroDosPaineis>): string {
  const p = parametrosDoFiltro(f);
  p.set("alvo", alvo.alvo);
  if (alvo.serie === "anterior") p.set("serie", "anterior");
  if (alvo.hora !== undefined) p.set("hora", String(alvo.hora));
  if (alvo.produtoId !== undefined) p.set("produto", String(alvo.produtoId));
  if (alvo.diaDaSemana !== undefined) p.set("dia", String(alvo.diaDaSemana));
  if (alvo.motivo !== undefined) p.set("motivo", alvo.motivo);
  if (alvo.pessoaId !== undefined) p.set("pessoa", String(alvo.pessoaId));
  if (alvo.situacao !== undefined) p.set("situacao", alvo.situacao);
  if (alvo.estacaoId !== undefined) p.set("estacao", String(alvo.estacaoId));
  if (alvo.turnoId !== undefined) p.set("turno", String(alvo.turnoId));
  if (alvo.dia !== undefined) p.set("data", alvo.dia);
  if (alvo.area !== undefined) p.set("area", alvo.area);
  if (alvo.itemId !== undefined) p.set("item", String(alvo.itemId));
  if (alvo.acabando) p.set("acabando", "1");
  if (alvo.mesa !== undefined) p.set("mesa", alvo.mesa);
  if (alvo.fechadas) p.set("fechadas", "1");
  if (alvo.pagina && alvo.pagina > 1) p.set("pagina", String(alvo.pagina));
  if (alvo.instante) p.set("instante", alvo.instante);
  return `/api/paineis/origem?${p.toString()}`;
}

/** Lê os parâmetros do endereço (tela e rota) para o pedido ao domínio, sem validar (o domínio valida). */
export function pedidoDoEndereco(sp: URLSearchParams): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const k of ["periodo", "de", "ate", "canal", "alvo", "serie", "instante", "motivo", "situacao"]) {
    const v = sp.get(k);
    if (v !== null) o[k] = v;
  }
  if (sp.get("data") !== null) o.dia = sp.get("data");
  if (sp.get("area") !== null) o.area = sp.get("area");
  if (sp.get("acabando") !== null) o.acabando = sp.get("acabando") === "1";
  if (sp.get("mesa") !== null) o.mesa = sp.get("mesa");
  if (sp.get("fechadas") !== null) o.fechadas = sp.get("fechadas") === "1";
  for (const [k, campo] of [
    ["hora", "hora"],
    ["produto", "produtoId"],
    ["pagina", "pagina"],
    ["atendente", "atendenteId"],
    ["categoria", "categoriaId"],
    ["dia", "diaDaSemana"],
    ["pessoa", "pessoaId"],
    ["estacao", "estacaoId"],
    ["turno", "turnoId"],
    ["item", "itemId"],
  ] as const) {
    const v = sp.get(k);
    if (v !== null) o[campo] = /^[0-9]{1,10}$/.test(v) ? Number(v) : v;
  }
  return o;
}

/** "11h" a partir de 11. */
export const textoDaHora = (h: number) => `${h}h`;

// ---------------------------------------------------------------- Tempos (PR 3 da E33)

/** Um número de tempo com a comparação: quantos e, deles, quantos no prazo e atrasados; o atraso médio (só das atrasadas). */
export type PrazoDoPainel = {
  total: NumeroComparado;
  noPrazo: NumeroComparado;
  atrasadas: NumeroComparado;
  /** Segundos, arredondados: soma dos atrasos ÷ atrasadas (zero sem atrasada). */
  atrasoMedioS: NumeroComparado;
};
/** O tempo médio de preparo de um grupo (produto, estação ou turno): soma ÷ amostras, em segundos. */
export type PreparoDoPainel = { chave: number | null; nome: string; amostras: number; mediaS: number; cadastroS?: number | null };

export type PaineisDeTempos = {
  filtro: FiltroDosPaineis;
  vista: VistaDosPaineis;
  de: string;
  ate: string;
  anteriorDe: string;
  anteriorAte: string;
  comparacao: string;
  agora: string;
  fuso: string;
  hoje: string;
  /** Prometido x realizado da cozinha, por rodada enviada no período (nulo sem os pedidos). */
  cozinha: (PrazoDoPainel & { pendentes: number }) | null;
  /**
   * Prometido x realizado da entrega (loja online), por pedido entregue no período; o atraso médio da cozinha e da rua.
   * Nulo sem os pedidos, para quem só vê o salão, ou com um canal que não é o delivery. `semPrevisao`: quantas entregas do
   * período ficaram fora da conta por não ter a estimativa do envio gravada.
   */
  entregas: (PrazoDoPainel & { cozinhaMedioS: number; ruaMedioS: number; semPrevisao: number }) | null;
  /** O tempo real de preparo (do "Em preparo" ao "Pronto"), por produto, estação e turno (nulo sem os pedidos). */
  preparo: { amostras: number; mediaS: number; porProduto: PreparoDoPainel[]; porEstacao: PreparoDoPainel[]; porTurno: PreparoDoPainel[] } | null;
};

/** "12 min 30 s", "45 s", "1 h 05 min". */
export function textoDeSegundos(s: number): string {
  const t = Math.max(0, Math.round(s));
  if (t < 60) return `${t} s`;
  if (t < 3600) {
    const m = Math.floor(t / 60);
    const r = t % 60;
    return r ? `${m} min ${String(r).padStart(2, "0")} s` : `${m} min`;
  }
  const h = Math.floor(t / 3600);
  const m = Math.round((t % 3600) / 60);
  return `${h} h ${String(m).padStart(2, "0")} min`;
}

/** O endereço do painel de Tempos (só período e canal). */
export function enderecoDosTempos(f: FiltroDosPaineis): string {
  const p = new URLSearchParams();
  p.set("painel", "tempos");
  if (f.periodo !== "hoje") p.set("periodo", f.periodo);
  if (f.periodo === "personalizado" && f.de && f.ate) {
    p.set("de", f.de);
    p.set("ate", f.ate);
  }
  if (f.canal) p.set("canal", f.canal);
  return `/relatorios/paineis?${p.toString()}`;
}

// ---------------------------------------------------------------- Venda perdida (PR 4 da E33)

/** Os canais do "sem venda" (os da disponibilidade, RC-09): a loja (balcão, mesa, retirada, totem) e o delivery. */
export type CanalDoSemVenda = "loja" | "delivery";
export const NOME_DO_CANAL_DO_SEM_VENDA: Readonly<Record<CanalDoSemVenda, string>> = { loja: "Loja", delivery: "Delivery" };
export const NOME_DO_MOTIVO_DO_SEM_VENDA: Readonly<Record<"esgotado" | "acabou", string>> = { esgotado: "Esgotado (estoque)", acabou: "Acabou (produção)" };
/** Quantas semanas a estimativa olha para trás (H4: as 4 últimas, no mesmo dia da semana e na mesma hora). */
export const SEMANAS_DA_ESTIMATIVA = 4;

/** Um produto que ficou sem venda no período: quanto tempo, quantas vezes e a estimativa (com base). */
export type ProdutoSemVenda = {
  produtoId: number;
  nome: string;
  segundos: number;
  vezes: number;
  /** Quantas das vezes ficaram sem base (fora da estimativa). */
  semBase: number;
  /** Nulo sem os pedidos (o financeiro vê o tempo e o R$, sem unidades; L2 da revisão do PR 749). */
  decimos: number | null;
  centavos: number | null;
};
export type DiaSemVenda = { dia: string; produtos: number; vezes: number; segundos: number };

export type PaineisDeVendaPerdida = {
  filtro: FiltroDosPaineis;
  vista: VistaDosPaineis;
  de: string;
  ate: string;
  anteriorDe: string;
  anteriorAte: string;
  comparacao: string;
  agora: string;
  fuso: string;
  hoje: string;
  /**
   * O tempo sem venda (segundos) e quantas vezes, por produto, juntando os canais (a união dos horários; B1 da revisão do PR
   * 749); quantos produtos; e a estimativa, que soma os canais (décimos de unidade, nulo sem os pedidos; e R$), sem as vezes
   * sem base.
   */
  segundos: NumeroComparado;
  vezes: NumeroComparado;
  produtos: NumeroComparado;
  decimos: NumeroComparado | null;
  /** Nulo sem o dinheiro. */
  centavos: NumeroComparado | null;
  /** Quantas vezes do período atual ficaram sem base. */
  semBase: number;
  porProduto: ProdutoSemVenda[];
  porDia: DiaSemVenda[];
};

/** "12,5" a partir de 125 décimos. */
export const textoDeDecimos = (d: number) => (d / 10).toLocaleString("pt-BR", { minimumFractionDigits: d % 10 === 0 ? 0 : 1, maximumFractionDigits: 1 });

/** O endereço do painel da venda perdida (só período e canal). */
export function enderecoDaVendaPerdida(f: FiltroDosPaineis): string {
  const p = new URLSearchParams();
  p.set("painel", "venda-perdida");
  if (f.periodo !== "hoje") p.set("periodo", f.periodo);
  if (f.periodo === "personalizado" && f.de && f.ate) {
    p.set("de", f.de);
    p.set("ate", f.ate);
  }
  if (f.canal) p.set("canal", f.canal);
  return `/relatorios/paineis?${p.toString()}`;
}

// ---------------------------------------------------------------- Estoque (PR 6 da E33)

/** Um item do estoque numa área: o consumo do período, o estoque médio, o giro, o de agora e para quantos dias dá. */
export type ItemDoGiro = {
  itemId: number;
  area: AreaDoEstoqueDoPainel;
  nomeDaArea: string;
  nome: string;
  /** g, ml ou un. */
  unidade: string;
  /**
   * Contagem aberta do item nesta área e o cargo conta às cegas (sem `estoque.desfazer`): o médio, o livre, o giro e os dias
   * vêm nulos, o item fica no fim da lista e não entra em "acabam logo" (B1 da revisão do PR 761).
   */
  emContagem: boolean;
  /** Quantidades em décimos de milésimo (q4, como o estoque guarda): o consumo é o número que a lista do item soma. */
  consumoQ4: number;
  /** O estoque médio do período (com tudo: em uso, guardado, bloqueado e vencido). */
  medioQ4: number | null;
  /** O livre no instante (em uso e guardado, sem bloqueado e sem vencido); nulo no período anterior (L3). */
  hojeQ4: number | null;
  /** Consumo ÷ estoque médio, com 2 casas (texto); nulo sem estoque médio. */
  giro: string | null;
  /**
   * O livre ÷ o consumo por dia (como a reposição), com 1 casa (texto); nulo sem consumo. O consumo por dia divide pelos
   * dias desde o primeiro consumo do item, até no máximo 28 (`diasDeMovimento`; L2 da 2ª revisão do PR 761).
   */
  dias: string | null;
  /** Por quantos dias o consumo foi dividido (até 28; menos: o item tem menos de 28 dias de movimento). Nulo no anterior. */
  diasDeMovimento: number | null;
};
/** Sobra de produção x produzido (D6), por preparo da casa numa área. */
export type SobraDoPreparo = {
  itemId: number;
  area: AreaDoEstoqueDoPainel;
  nomeDaArea: string;
  nome: string;
  unidade: string;
  /** Contagem aberta do preparo na área e o cargo conta às cegas: as quantidades vêm nulas ("em contagem"; L2 da revisão do PR 766). */
  emContagem: boolean;
  produzidoQ4: number | null;
  sobraQ4: number | null;
  /** Sobra ÷ produzido, em décimos de por cento (texto "12,5"); nulo sem produção. */
  porcento: string | null;
  /** O valor da sobra descartada (custo médio do lançamento); nulo sem `custos.ver` e todas as áreas. */
  sobraCentavos: number | null;
};
export type AreaDoEstoqueDoPainel = "cozinha" | "bebidas_salao" | "cafeteria" | "sorvete";
/** Até quantos dias de estoque o item "acaba logo" (H29). */
export const DIAS_PARA_ACABAR = 3;

export type PaineisDeEstoque = {
  filtro: FiltroDosPaineis & { area?: AreaDoEstoqueDoPainel };
  vista: VistaDosPaineis;
  de: string;
  ate: string;
  /** Com que a lista da gaveta compara (a lista do período anterior; o painel do estoque não tem o número anterior). */
  comparacao: string;
  agora: string;
  fuso: string;
  hoje: string;
  /** As áreas que o cargo vê (vazio: não cuida de nenhuma área do estoque; o painel fica sem números). */
  areas: AreaDoEstoqueDoPainel[];
  /** Quantos dias de consumo os dias de estoque usam (fixo, como a reposição; L2 da revisão do PR 761). */
  diasDoConsumo: number;
  /** Quantos itens tiveram consumo e, deles, quantos acabam em até `DIAS_PARA_ACABAR` dias. */
  itensComConsumo: number;
  acabando: number;
  /** Os itens com consumo (os que acabam primeiro antes). */
  giro: ItemDoGiro[];
  sobra: SobraDoPreparo[];
  /** A soma da sobra de todos os preparos, em R$ (nulo sem o valor). */
  sobraCentavos: number | null;
};

/** "1.234,5" a partir de q4 (décimos de milésimo), até 4 casas, sem zeros à direita. */
export function textoDeQ4(q4: number): string {
  return (q4 / 10_000).toLocaleString("pt-BR", { maximumFractionDigits: 4 });
}

/** O endereço do painel do estoque (só período e área). */
export function enderecoDoEstoque(f: FiltroDosPaineis & { area?: AreaDoEstoqueDoPainel }): string {
  const p = new URLSearchParams();
  p.set("painel", "estoque");
  if (f.periodo !== "hoje") p.set("periodo", f.periodo);
  if (f.periodo === "personalizado" && f.de && f.ate) {
    p.set("de", f.de);
    p.set("ate", f.ate);
  }
  if (f.area) p.set("area", f.area);
  return `/relatorios/paineis?${p.toString()}`;
}

// ---------------------------------------------------------------- Salão (PR 7 da E33)

/** Uma mesa no período: quantas ocupações, o tempo somado e o médio. */
/** `segundos` e `mediaS`: só das ocupações já fechadas (`mediaS` nulo sem nenhuma fechada). */
export type MesaDoPainel = { mesa: string; nome: string; ocupacoes: number; fechadas: number; segundos: number; mediaS: number | null };
/** As ocupações que começaram naquela hora e o giro (ocupações ÷ mesas ÷ dias do período, 2 casas, texto). */
export type HoraDoSalao = { hora: number; ocupacoes: number; giro: string };

export type PaineisDoSalao = {
  filtro: FiltroDosPaineis;
  vista: VistaDosPaineis;
  de: string;
  ate: string;
  anteriorDe: string;
  anteriorAte: string;
  comparacao: string;
  agora: string;
  fuso: string;
  hoje: string;
  /** Quantas mesas a loja tem (o mapa do salão). */
  mesas: number;
  /** Nulos sem os pedidos (o financeiro): o salão são listas de pedidos de mesa. */
  ocupacoes: NumeroComparado | null;
  /**
   * Tempo médio da mesa ocupada (segundos), só das já fechadas: hoje, as fechadas até o instante; no anterior, as fechadas até
   * a mesma hora (B1 da revisão do PR 767).
   */
  mediaS: NumeroComparado | null;
  /** Quantas ocupações já fecharam (as do tempo médio); zero: a tela diz "Ainda sem fechar", não "0 s" (L1 da 2ª revisão do PR 767). */
  fechadas: NumeroComparado | null;
  /** Das ocupações do período, as ainda abertas no instante (contam nas ocupações, fora do tempo médio). */
  emAndamento: number | null;
  porHora: HoraDoSalao[] | null;
  porMesa: MesaDoPainel[] | null;
};

/** O endereço do painel do salão (só período). */
export function enderecoDoSalao(f: FiltroDosPaineis): string {
  const p = new URLSearchParams();
  p.set("painel", "salao");
  if (f.periodo !== "hoje") p.set("periodo", f.periodo);
  if (f.periodo === "personalizado" && f.de && f.ate) {
    p.set("de", f.de);
    p.set("ate", f.ate);
  }
  return `/relatorios/paineis?${p.toString()}`;
}
