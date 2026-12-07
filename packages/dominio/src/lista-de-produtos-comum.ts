/**
 * Lista de Produtos da gestão (decisão 0042, parte 4: a lista padrão). O que a tela usa sem banco: tipos,
 * visões, contagens, preço "a partir de", margem e os textos da situação. A regra mora aqui e o servidor
 * (`lista-de-produtos.ts`) usa as mesmas funções; o teste do domínio confere as contagens contra o banco.
 *
 * Custo e margem: só existem na resposta para quem tem `custos.ver` (o servidor nem manda o campo).
 */
import type { SituacaoDoProduto } from "./cardapio-comum";
import { vendavel } from "./cardapio-comum";
import { acrescimoNoCanal, precoNoCanal, type Produto } from "./produtos-comum";

/** Quantos produtos uma ação em massa (ou o desfazer dela) aceita por pedido. */
export const LIMITE_EM_MASSA = 100;
/** Por quanto tempo o "Desfazer" de uma ação em massa vale (só a última ação da pessoa). */
export const MINUTOS_PARA_DESFAZER_EM_MASSA = 10;

export const ACOES_EM_MASSA = ["tirar_de_venda", "por_a_venda", "mudar_categoria"] as const;
export type AcaoEmMassa = (typeof ACOES_EM_MASSA)[number];

/** Canais de venda que a lista olha (o filtro "Canal"). */
export type CanalDaLista = "loja" | "delivery";

/**
 * Situação de venda AGORA num canal (RC-09), do jeito que a lista mostra:
 * - as do cardápio (`disponivel`, `ultimas`, `esgotado`, `acabou`, `fora_do_horario`), calculadas pelo estoque,
 *   pela ficha, pelo botão "acabou" da cozinha e pelo horário de venda (nunca digitadas);
 * - `desligado`: o interruptor "Vende" está desligado (produto desativado);
 * - `categoria_desligada`: o produto está ligado, mas a categoria dele foi desativada.
 */
export type SituacaoNaLista = SituacaoDoProduto | "desligado" | "categoria_desligada";

export type VendaNoCanal = {
  situacao: SituacaoNaLista;
  /** Fora do horário: quando volta (ISO), se houver. */
  voltaEm: string | null;
};

export type CustoDaLinha = {
  /** Custo de uma porção pela ficha técnica (do tamanho mais barato, se tiver tamanhos). Nulo sem ficha ou sem custo. */
  custoCentavos: number | null;
  /** Algum ingrediente da ficha está sem preço: o custo de verdade é maior. */
  custoParcial: boolean;
  /** Custo sobre o preço da loja, em pontos-base (3500 = 35%). Nulo sem custo. */
  custoPb: number | null;
};

export type LinhaDaListaDeProdutos = {
  /** O produto inteiro, como `GET /api/cadastros/produtos` (a gaveta edita a partir dele). */
  produto: Produto;
  categoria: { nome: string; ativa: boolean };
  /** Menor preço na loja e no delivery (com tamanhos ou combo variável, "a partir de"). */
  preco: { loja: number; delivery: number; aPartirNaLoja: boolean; aPartirNoDelivery: boolean };
  /** Situação de venda agora em cada canal. Nulo quando quem pergunta não está numa unidade. */
  venda: { loja: VendaNoCanal; delivery: VendaNoCanal } | null;
  /**
   * Ficha técnica: `tem` segue a regra da tela de fichas (ficha ativa do produto, ou em TODOS os tamanhos
   * ativos); combo não tem ficha própria (nulo). `fichaId` abre a ficha na tela de fichas.
   */
  ficha: { tem: boolean | null; fichaId: number | null; completa: boolean; tamanhosComFicha: number };
  /** Só para quem tem `custos.ver`. Para os outros o campo NÃO vem. */
  custo?: CustoDaLinha;
};

export type ListaDeProdutosDaGestao = {
  podeGerenciar: boolean;
  podeVerCusto: boolean;
  /** Limite do custo sobre o preço (o mesmo da tela de fichas). Só para quem vê custo. */
  limiteCustoPb?: number;
  linhas: LinhaDaListaDeProdutos[];
};

// ---------------------------------------------------------------- preço

/**
 * Menor preço do produto no canal: preço base + o menor acréscimo de tamanho + o menor acréscimo de cada
 * parte do combo. "A partir de" quando há tamanhos ou quando alguma parte do combo varia (a mesma conta do
 * cartão antigo; a prévia "Quanto fica" da gaveta mostra cada tamanho).
 */
export function menorPreco(p: Produto, canal: CanalDaLista): { centavos: number; aPartir: boolean } {
  const comTamanhos = p.tamanhos.length > 0;
  const partes = p.combo?.partes.filter((x) => x.opcoes.length > 0) ?? [];
  const acrescimos = partes.map((x) => x.opcoes.map((o) => acrescimoNoCanal(o, canal)));
  const variaNoCombo = acrescimos.some((a) => Math.min(...a) !== Math.max(...a));
  const centavos =
    precoNoCanal(p, canal) +
    (comTamanhos ? Math.min(...p.tamanhos.map((t) => acrescimoNoCanal(t, canal))) : 0) +
    acrescimos.reduce((s, a) => s + Math.min(...a), 0);
  return { centavos, aPartir: comTamanhos || variaNoCombo };
}

/** O tamanho do menor preço na loja (o primeiro, no empate), cuja ficha dá o custo da linha. */
export function tamanhoMaisBarato(p: Produto): number | null {
  if (!p.tamanhos.length) return null;
  let melhor = p.tamanhos[0]!;
  for (const t of p.tamanhos) if (acrescimoNoCanal(t, "loja") < acrescimoNoCanal(melhor, "loja")) melhor = t;
  return melhor.id;
}

// ---------------------------------------------------------------- margem

/** Margem em pontos-base: 10000 menos o custo sobre o preço (custo 35% = margem 65%). */
export const margemPb = (custoPb: number | null): number | null => (custoPb === null ? null : 10_000 - custoPb);

/** "62%" (arredondado ao inteiro, sem float: pontos-base inteiros). */
export function percentualInteiro(pb: number): string {
  const sinal = pb < 0 ? "-" : "";
  const abs = Math.abs(pb);
  return `${sinal}${Math.floor((abs + 50) / 100)}%`;
}

/**
 * Margem baixa: o custo passou do limite da tela de fichas (o mesmo "Limite do alerta" de Fichas › Custos,
 * `ficha_config.limite_custo_pb`). Sem custo, não entra.
 */
export const margemBaixa = (custo: CustoDaLinha | undefined, limiteCustoPb: number | undefined): boolean =>
  !!custo && custo.custoPb !== null && limiteCustoPb !== undefined && custo.custoPb > limiteCustoPb;

/** Selo da margem: palavra e situação (decisão 0042: cor sempre com a palavra). */
export function seloDaMargem(custo: CustoDaLinha, limiteCustoPb: number | undefined): { situacao: "ok" | "atencao" | "inativo"; texto: string } | null {
  const m = margemPb(custo.custoPb);
  if (m === null) return null;
  if (margemBaixa(custo, limiteCustoPb)) return { situacao: "atencao", texto: `${percentualInteiro(m)} · baixa` };
  if (custo.custoParcial) return { situacao: "atencao", texto: `${percentualInteiro(m)} · custo incompleto` };
  return { situacao: "ok", texto: `${percentualInteiro(m)} · boa` };
}

// ---------------------------------------------------------------- situação de venda

export const vendavelNaLista = (s: SituacaoNaLista): boolean => s !== "desligado" && s !== "categoria_desligada" && vendavel(s);

/**
 * Está à venda agora no canal pedido ("todos" = em pelo menos um). Sem unidade (sem situação calculada),
 * vale o interruptor: ligado e com a categoria ativa.
 */
export function estaAVenda(l: LinhaDaListaDeProdutos, canal: CanalDaLista | "todos"): boolean {
  if (!l.venda) return l.produto.ativo && l.categoria.ativa;
  if (canal === "todos") return vendavelNaLista(l.venda.loja.situacao) || vendavelNaLista(l.venda.delivery.situacao);
  return vendavelNaLista(l.venda[canal].situacao);
}

const TEXTO_DA_SITUACAO: Readonly<Record<SituacaoNaLista, { texto: string; situacao: "ok" | "atencao" | "urgente" | "info" | "inativo" }>> = {
  disponivel: { texto: "À venda", situacao: "ok" },
  ultimas: { texto: "Últimas unidades", situacao: "atencao" },
  esgotado: { texto: "Sem estoque", situacao: "atencao" },
  acabou: { texto: "Acabou na cozinha", situacao: "atencao" },
  fora_do_horario: { texto: "Fora do horário", situacao: "info" },
  desligado: { texto: "Não vende", situacao: "inativo" },
  categoria_desligada: { texto: "Categoria desativada", situacao: "inativo" },
};

/** Texto e cor da situação de um canal ("Sem estoque", "Fora do horário"...). */
export const textoDaSituacaoNaLista = (s: SituacaoNaLista) => TEXTO_DA_SITUACAO[s];

/**
 * O motivo de um produto ligado não estar à venda, numa frase (RC-09: o estoque decide; o interruptor não
 * passa por cima). Nulo quando está à venda em algum canal ou quando está desligado.
 */
export function motivoForaDeVenda(l: LinhaDaListaDeProdutos): string | null {
  if (!l.produto.ativo || !l.venda) return null;
  const { loja, delivery } = l.venda;
  if (vendavelNaLista(loja.situacao) && vendavelNaLista(delivery.situacao)) return null;
  const frase = (s: SituacaoNaLista) =>
    ({
      esgotado: "o estoque não dá para mais nenhuma porção",
      acabou: "a cozinha marcou que acabou",
      fora_do_horario: "está fora do horário de venda",
      categoria_desligada: "a categoria foi desativada",
      desligado: "está desligado",
      disponivel: "",
      ultimas: "",
    })[s];
  if (loja.situacao === delivery.situacao) return `Não está à venda: ${frase(loja.situacao)}.`;
  if (!vendavelNaLista(loja.situacao) && !vendavelNaLista(delivery.situacao)) return `Não está à venda. Na loja, ${frase(loja.situacao)}; no delivery, ${frase(delivery.situacao)}.`;
  if (!vendavelNaLista(loja.situacao)) return `Não está à venda na loja: ${frase(loja.situacao)}.`;
  return `Não está à venda no delivery: ${frase(delivery.situacao)}.`;
}

// ---------------------------------------------------------------- visões

export const VISOES_DE_PRODUTOS = ["todos", "a_venda", "fora_de_venda", "sem_ficha", "margem_baixa"] as const;
export type VisaoDeProdutos = (typeof VISOES_DE_PRODUTOS)[number];

export const NOME_DA_VISAO: Readonly<Record<VisaoDeProdutos, string>> = {
  todos: "Todos",
  a_venda: "À venda",
  fora_de_venda: "Fora de venda",
  sem_ficha: "Sem ficha técnica",
  margem_baixa: "Margem baixa",
};

/** As visões que a pessoa pode usar: "Margem baixa" só para quem vê custo. */
export const visoesDisponiveis = (podeVerCusto: boolean): VisaoDeProdutos[] =>
  VISOES_DE_PRODUTOS.filter((v) => podeVerCusto || v !== "margem_baixa");

/**
 * O produto entra na visão?
 * - À venda / Fora de venda: a situação AGORA no canal do filtro (as duas somam Todos).
 * - Sem ficha técnica: ligado, não é combo e sem ficha ativa (a mesma regra da tela de fichas).
 * - Margem baixa: custo acima do limite das fichas (só com custo na resposta).
 */
export function naVisao(
  l: LinhaDaListaDeProdutos,
  visao: VisaoDeProdutos,
  canal: CanalDaLista | "todos",
  limiteCustoPb: number | undefined,
): boolean {
  switch (visao) {
    case "todos":
      return true;
    case "a_venda":
      return estaAVenda(l, canal);
    case "fora_de_venda":
      return !estaAVenda(l, canal);
    case "sem_ficha":
      return l.produto.ativo && l.ficha.tem === false;
    case "margem_baixa":
      return margemBaixa(l.custo, limiteCustoPb);
  }
}

/** Quantos produtos em cada visão (as abas mostram o número). */
export function contarVisoes(
  linhas: readonly LinhaDaListaDeProdutos[],
  canal: CanalDaLista | "todos",
  limiteCustoPb: number | undefined,
  podeVerCusto: boolean,
): Partial<Record<VisaoDeProdutos, number>> {
  const saida: Partial<Record<VisaoDeProdutos, number>> = {};
  for (const v of visoesDisponiveis(podeVerCusto)) saida[v] = linhas.filter((l) => naVisao(l, v, canal, limiteCustoPb)).length;
  return saida;
}

// ---------------------------------------------------------------- ação em massa

export type ResultadoEmMassa = {
  /** Identifica a ação para o "Desfazer". Nulo quando nada mudou. */
  lote: string | null;
  acao: AcaoEmMassa;
  /** Os que mudaram (os que já estavam como pedido ficam de fora). */
  alterados: { id: number; nome: string }[];
  /** Quantos já estavam como pedido. */
  semMudanca: number;
};

export type ResultadoDoDesfazer = { desfeitos: { id: number; nome: string }[] };
