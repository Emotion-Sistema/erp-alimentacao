/**
 * Cardápio para lançar pedido e as contas da comanda (tela "Novo pedido", protótipo A).
 * Sem banco: serve à tela e ao servidor. Dinheiro sempre em centavos inteiros.
 *
 * Desde a E13 a comanda é gravada no servidor (pedidos.ts); aqui ficam só as contas e as escolhas
 * que a tela mostra. O preço que vale é o que o servidor grava no envio.
 */
import { parteEmCentavos } from "./dinheiro-comum";
import { obrigatoriasMaisBaratas } from "./produtos-comum";

/**
 * Situação de venda do produto agora (E12, decisão 0033), calculada do estoque, do botão "acabou" e do
 * horário. "ultimas" = poucas porções (o número nunca vai para a tela do atendente nem do cliente).
 */
export type SituacaoDoProduto = "disponivel" | "ultimas" | "esgotado" | "acabou" | "fora_do_horario";

/** Pode lançar? Só "disponivel" e "ultimas"; o servidor confere de novo no lançamento e no envio. */
export const vendavel = (s: SituacaoDoProduto) => s === "disponivel" || s === "ultimas";

/** O que a pessoa do atendimento recebe de cada produto: nada de custo nem dado interno. */
export type ItemDoCardapio = {
  id: number;
  nome: string;
  categoria: { id: number; nome: string; ordem: number };
  /** Preço da loja (no salão), em centavos. */
  precoCentavos: number;
  fotoId: number | null;
  tempoPreparoMin: number | null;
  /** Situação de venda na loja agora (E12). */
  situacao: SituacaoDoProduto;
  /** Fora do horário: a hora em que volta ("11:00"), se houver. */
  voltaAs: string | null;
  /** Tamanhos, adicionais e partes do combo (nulo = produto simples, lança com um toque). */
  escolhas: EscolhasDoCardapio | null;
};

/**
 * O item do cardápio na página pública da mesa (Portão 3, parte A, B4): o mesmo que a loja online mostra, sem a foto (a
 * mesa ainda não mostra) e sem o tempo de preparo do cadastro (a previsão vem calculada, E16).
 */
export type ItemDoCardapioNaMesa = Omit<ItemDoCardapio, "fotoId" | "tempoPreparoMin">;

/** O que o atendente escolhe antes de lançar (E13). Preços da loja, em centavos. */
export type EscolhasDoCardapio = {
  tamanhos: { id: number; nome: string; acrescimoCentavos: number; esgotado: boolean }[];
  grupos: {
    id: number;
    nome: string;
    /** 0 = opcional; 1 ou mais = obrigatório. */
    minimo: number;
    maximo: number;
    itens: { id: number; nome: string; precoCentavos: number; maximoPorItem: number; esgotado: boolean }[];
  }[];
  /** Combo: uma opção em cada parte. */
  combo: { id: number; nome: string; opcoes: { id: number; nome: string; acrescimoCentavos: number; vendavel: boolean }[] }[] | null;
};

/** Escolha feita na tela (o mesmo formato que o servidor recebe no lançamento). */
export type EscolhaNaTela = {
  tamanhoId?: number | null;
  adicionais?: { id: number; quantidade: number }[];
  combo?: { parteId: number; opcaoId: number }[];
};

/**
 * Preço de uma unidade com a escolha, só para mostrar (o servidor confere e grava o dele no envio).
 * Devolve também o que falta escolher, na ordem da tela.
 */
export function precoDaEscolha(item: Pick<ItemDoCardapio, "precoCentavos" | "escolhas">, e: EscolhaNaTela): { unitarioCentavos: number; falta: string | null } {
  const x = item.escolhas;
  let total = item.precoCentavos;
  if (!x) return { unitarioCentavos: total, falta: null };
  let falta: string | null = null;
  if (x.tamanhos.length) {
    const t = x.tamanhos.find((t) => t.id === e.tamanhoId);
    if (t) total += t.acrescimoCentavos;
    else falta ??= "Escolha o tamanho.";
  }
  for (const parte of x.combo ?? []) {
    const esc = e.combo?.find((c) => c.parteId === parte.id);
    const o = esc ? parte.opcoes.find((o) => o.id === esc.opcaoId) : undefined;
    if (o) total += o.acrescimoCentavos;
    else falta ??= `${parte.nome}: escolha uma opção.`;
  }
  for (const g of x.grupos) {
    let n = 0;
    for (const a of g.itens) {
      const q = e.adicionais?.find((y) => y.id === a.id)?.quantidade ?? 0;
      n += q;
      total += a.precoCentavos * q;
    }
    if (n < g.minimo) falta ??= g.minimo === 1 ? `${g.nome}: escolha uma opção.` : `${g.nome}: escolha pelo menos ${g.minimo}.`;
    if (n > g.maximo) falta ??= g.maximo === 1 ? `${g.nome}: escolha só uma opção.` : `${g.nome}: escolha no máximo ${g.maximo}.`;
  }
  return { unitarioCentavos: total, falta };
}

/** Taxa de serviço padrão: a casa NÃO cobra (25/11/2026, pendência 42). Desde a E13 a taxa vem da
 * configuração da unidade e fica gravada em cada pedido (decisão 0034); este é só o valor sem pedido. */
export const SERVICO_PORCENTO = 0;

export type LinhaDaComanda = { precoCentavos: number; quantidade: number };

/** Itens, serviço (porcentagem ligada, arredondada ao centavo; 0 = sem serviço) e total, em centavos inteiros. */
export function contasDaComanda(linhas: readonly LinhaDaComanda[], servicoPorcento: number = SERVICO_PORCENTO): {
  itens: number;
  quantidade: number;
  servico: number;
  total: number;
} {
  let itens = 0;
  let quantidade = 0;
  for (const l of linhas) {
    if (!Number.isSafeInteger(l.precoCentavos) || !Number.isSafeInteger(l.quantidade) || l.quantidade < 0 || l.precoCentavos < 0)
      throw new Error("Preço e quantidade da comanda precisam ser inteiros e não negativos.");
    itens += l.precoCentavos * l.quantidade;
    quantidade += l.quantidade;
  }
  if (!Number.isSafeInteger(servicoPorcento) || servicoPorcento < 0 || servicoPorcento > 100)
    throw new Error("A taxa de serviço precisa ser uma porcentagem inteira de 0 a 100.");
  const servico = parteEmCentavos(itens, servicoPorcento);
  return { itens, quantidade, servico, total: itens + servico };
}

/**
 * O menor preço que a loja cobra pelo item agora, e se é "a partir de" (decisão 0080): o tamanho mais barato que não esgotou; no
 * combo, a opção à venda de menor acréscimo em cada parte; e as escolhas OBRIGATÓRIAS mais baratas que não esgotaram (grupo de
 * adicionais com mínimo 1 ou mais; a conta da prévia "Quanto fica", `obrigatoriasMaisBaratas`), cada adicional até o
 * `maximoPorItem` dele (o balcão deixa repetir). "A partir de" quando há escolha obrigatória ou quando o tamanho ou a opção do
 * combo muda o preço. Adicional opcional não muda o preço que aparece. Os preços são os do canal que veio no item. Nulo: não há
 * escolha que dê para vender agora. Usada pelo vídeo do pendrive das TVs (o cardápio do balcão).
 */
export function menorPrecoAVenda(i: Pick<ItemDoCardapio, "precoCentavos" | "escolhas">): { precoCentavos: number; aPartirDe: boolean } | null {
  return menorPreco(i, (x) => x.maximoPorItem);
}

/**
 * A conta do menor preço, com quantas vezes cada adicional obrigatório pode entrar (`vezes`): no balcão, o `maximoPorItem` do
 * cadastro; nas telas do público (loja online, mesa e totem), uma vez só (cada adicional é uma caixa de marcar).
 */
function menorPreco(
  i: Pick<ItemDoCardapio, "precoCentavos" | "escolhas">,
  vezes: (x: EscolhasDoCardapio["grupos"][number]["itens"][number]) => number,
): { precoCentavos: number; aPartirDe: boolean } | null {
  const e = i.escolhas;
  if (!e) return { precoCentavos: i.precoCentavos, aPartirDe: false };
  let preco = i.precoCentavos;
  let aPartirDe = false;
  if (e.tamanhos.length) {
    const valem = e.tamanhos.filter((t) => !t.esgotado).map((t) => t.acrescimoCentavos);
    if (!valem.length) return null;
    preco += Math.min(...valem);
    if (new Set(valem).size > 1) aPartirDe = true;
  }
  for (const parte of e.combo ?? []) {
    const valem = parte.opcoes.filter((o) => o.vendavel).map((o) => o.acrescimoCentavos);
    if (!valem.length) return null;
    preco += Math.min(...valem);
    if (new Set(valem).size > 1) aPartirDe = true;
  }
  const obrigatorios = e.grupos.filter((g) => g.minimo > 0);
  if (obrigatorios.length) {
    const r = obrigatoriasMaisBaratas(
      obrigatorios.map((g) => ({ minimo: g.minimo, itens: g.itens.filter((x) => !x.esgotado).map((x) => ({ ...x, maximoPorItem: vezes(x) })) })),
      (x) => x.precoCentavos,
    );
    if (!r.completo) return null;
    preco += r.totalCentavos;
    aPartirDe = true;
  }
  return { precoCentavos: preco, aPartirDe };
}

/**
 * O preço do CARTÃO do produto nas telas do público (loja online, mesa e totem): o menor preço à venda, com cada adicional
 * obrigatório uma vez só, porque é o que essas telas deixam montar (cada adicional é uma caixa de marcar; B1 da revisão do PR 751,
 * decisão do coordenador). Sem escolha que dê para vender agora (hipótese do coordenador, 30/12/2026, decisão 0021): o preço
 * base do cadastro, com "a partir de" se o produto tem tamanho, combo ou escolha obrigatória. Nesse caso a disponibilidade já põe o
 * produto como esgotado (RC-09: nas telas do público, com cada adicional uma vez, também o grupo com mínimo N e menos de N opções
 * à venda), e o cartão mostra o "Volta logo".
 */
export function precoDoCartao(i: Pick<ItemDoCardapio, "precoCentavos" | "escolhas">): { precoCentavos: number; aPartirDe: boolean } {
  const e = i.escolhas;
  return menorPreco(i, (x) => Math.min(1, x.maximoPorItem)) ?? { precoCentavos: i.precoCentavos, aPartirDe: !!e && (e.tamanhos.length > 0 || (e.combo?.length ?? 0) > 0 || e.grupos.some((g) => g.minimo > 0)) };
}
