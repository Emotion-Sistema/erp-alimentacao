/**
 * A conferência dos itens do carrinho onde o cliente pede sozinho: a loja online e o totem. A regra "o que impede vender este
 * item" (fora do cardápio, fora do totem, escolha inválida, acabou, tamanho, adicional ou parte do combo) existe só aqui, e o
 * que muda entre os dois é o ponto de venda. Nada confiado à tela e nada gravado; quem chama decide os impedimentos do
 * pedido (a ordem deles escolhe a mensagem do "Pagar") e as palavras de cada canal.
 *
 * A QUANTIDADE não é conferida contra o estoque aqui (H9, revisão da E26): só se o produto está à venda agora (pelo menos uma
 * porção, como no cardápio). Conferir a quantidade exata deixaria o cliente descobrir o número de porções em poucas chamadas.
 * A conferência exata é da transação do pedido (a reserva), com uma mensagem sem número.
 */
import { sql, type Banco } from "@erp/banco";
import { vendavel, type SituacaoDoProduto } from "./cardapio-comum";
import { calcularDisponibilidade, type DisponibilidadeDoProduto } from "./disponibilidade";
import { ErroDeRegra } from "./erros";
import type { Canal } from "./horarios-comum";
import type { ItemRevisado } from "./loja-online-comum";
import { detalheDoPreco } from "./pedidos-consulta";
import { calcularPrecosDosItens, type PrecoCalculado } from "./preco-do-item";
import type { EscolhaDoItem } from "./produtos-comum";

/** Produto que não está no cardápio (desativado, de categoria desativada ou que não existe): uma frase só. */
export const FORA_DO_CARDAPIO = "Este produto não está mais no cardápio.";
const NAO_VENDE_NO_TOTEM = "Este produto não está à venda no totem. Peça no caixa.";

/**
 * O canal de cada ponto de venda: o preço, o horário e a disponibilidade são os dele. O `delivery` desconta a margem de
 * segurança do estoque (RC-09); o totem é um ponto do canal `loja` (H1, H2) e só vende o que está marcado "vende no totem" (H7).
 */
const CANAL_DO_PONTO = { online: "delivery", totem: "loja" } as const satisfies Record<string, Canal>;

type ItemDoCarrinho = { produtoId: number; quantidade: number; escolha?: unknown; observacao?: string | null };

type ItensConferidos = {
  /** Um por linha do carrinho, na mesma ordem. Com problema: sem preço e fora do total. */
  itens: ItemRevisado[];
  /** A categoria de cada produto do cardápio (para os descontos). */
  categoriaDe: Map<number, number>;
  /** O que entra na previsão: só o que pode ser vendido, e o combo pelas partes. */
  paraEstimar: { produtoId: number; quantidade: number }[];
  /** O mesmo, separado por linha do carrinho (a sobremesa guardada para depois, PR T2c, fica fora da previsão de agora). */
  paraEstimarPorItem: { produtoId: number; quantidade: number }[][];
  /** As categorias marcadas "pode ficar para depois" (PR T2c, H18), entre as do carrinho: lidas na mesma consulta. */
  categoriasParaDepois: Set<number>;
};

export const horaLocal = (d: Date, fuso: string) => new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: fuso }).format(d);

export async function conferirItensDoCarrinho(db: Banco, onde: { ponto: keyof typeof CANAL_DO_PONTO; unidadeId: number; fuso: string }, carrinho: readonly ItemDoCarrinho[]): Promise<ItensConferidos> {
  const canal = CANAL_DO_PONTO[onde.ponto];
  // Só o que está no cardápio (produto ativo de categoria ativa) é conferido e tem nome na resposta. O resto volta com uma
  // mensagem única, sem nome: o cliente não descobre o cadastro (produto desativado, categoria escondida) passando ids.
  const ids = [...new Set(carrinho.map((i) => i.produtoId))];
  const doCardapio = (
    await sql<{ id: number; nome: string; categoria_id: number; no_totem: boolean; depois: boolean }>`
      SELECT p.id, p.nome, p.categoria_id, p.vende_no_totem AS no_totem, c.pode_ficar_para_depois AS depois FROM produto p JOIN categoria c ON c.id = p.categoria_id
      WHERE p.id = ANY(${ids}::int[]) AND p.ativo AND c.ativo`.execute(db)
  ).rows;
  const noCardapio = new Map(doCardapio.map((x) => [x.id, x]));
  // O preço do canal, lendo o banco uma vez para o carrinho todo. O que não vende no totem é dito ANTES do preço (nunca "escolha
  // o tamanho" do que não se vende ali) e nem entra na leitura.
  const recusas = carrinho.map((i) => {
    const p = noCardapio.get(i.produtoId);
    if (!p) return FORA_DO_CARDAPIO;
    return onde.ponto === "totem" && !p.no_totem ? NAO_VENDE_NO_TOTEM : null;
  });
  const calculados = await calcularPrecosDosItens(
    db,
    canal,
    carrinho.filter((_, n) => recusas[n] === null).map((i) => ({ produtoId: i.produtoId, escolha: (i.escolha ?? {}) as EscolhaDoItem })),
  );
  // Os calculados vêm na ordem dos itens: cada linha sem recusa pega o próximo.
  let proximo = 0;
  const precos = recusas.map((motivo): { ok: true; preco: PrecoCalculado } | { ok: false; motivo: string } => {
    if (motivo !== null) return { ok: false, motivo };
    const r = calculados[proximo++]!;
    return r instanceof ErroDeRegra ? { ok: false, motivo: r.message } : { ok: true, preco: r };
  });
  const partes = precos.flatMap((p) => (p.ok ? p.preco.combo.map((c) => c.produtoId) : []));
  const disp = await calcularDisponibilidade(db, { unidadeId: onde.unidadeId, canal, produtoIds: [...new Set([...noCardapio.keys(), ...partes])], publico: true });

  const paraEstimarPorItem: ItensConferidos["paraEstimarPorItem"] = carrinho.map(() => []);
  // A regra das 3 (migração 0154): do produto que guarda as últimas porções para o balcão e a mesa, o app e o totem vendem só o que
  // passa delas, somado no carrinho todo. Sem garantia sob concorrência (dois carrinhos ao mesmo tempo): a garantia de não vender o
  // que não há é a reserva; esta é a folga do balcão.
  const pedidas = new Map<number, number>();
  for (const i of carrinho) pedidas.set(i.produtoId, (pedidas.get(i.produtoId) ?? 0) + i.quantidade);
  const passaDoQueSobra = (produtoId: number): string | null => {
    const d = disp.get(produtoId);
    if (!d || d.guardadasParaOBalcao === undefined || d.porcoes === null || !vendavel(d.situacao) || (pedidas.get(produtoId) ?? 0) <= d.porcoes) return null;
    return `Restam poucas: peça no máximo ${d.porcoes}.`;
  };
  const itens = carrinho.map((i, indice): ItemRevisado => {
    const p = precos[indice]!;
    const base = { indice, produtoId: i.produtoId, nome: noCardapio.get(i.produtoId)?.nome ?? "Produto fora do cardápio", quantidade: i.quantidade, observacao: i.observacao ?? null };
    const problema = p.ok ? (oQueImpede(i.produtoId, p.preco, disp, onde.fuso) ?? passaDoQueSobra(i.produtoId)) : p.motivo;
    if (!p.ok || problema) return { ...base, detalhe: p.ok ? detalheDoPreco(p.preco) : [], unitarioCentavos: null, totalCentavos: 0, problema };
    if (p.preco.combo.length) paraEstimarPorItem[indice]!.push(...p.preco.combo.map((c) => ({ produtoId: c.produtoId, quantidade: i.quantidade })));
    else paraEstimarPorItem[indice]!.push({ produtoId: i.produtoId, quantidade: i.quantidade });
    return { ...base, detalhe: detalheDoPreco(p.preco), unitarioCentavos: p.preco.unitarioCentavos, totalCentavos: p.preco.unitarioCentavos * i.quantidade, problema: null };
  });
  return {
    itens,
    categoriaDe: new Map(doCardapio.map((x) => [x.id, x.categoria_id])),
    paraEstimar: paraEstimarPorItem.flat(),
    paraEstimarPorItem,
    categoriasParaDepois: new Set(doCardapio.filter((x) => x.depois).map((x) => x.categoria_id)),
  };
}

/** O que impede vender o item agora, na ordem em que é dito: o produto, o tamanho, os adicionais, a parte do combo. */
function oQueImpede(produtoId: number, preco: PrecoCalculado, disp: ReadonlyMap<number, DisponibilidadeDoProduto>, fuso: string): string | null {
  const d = disp.get(produtoId);
  if (d && !vendavel(d.situacao)) return problemaDaSituacao(d.situacao, d.horario?.abreAs ? horaLocal(new Date(d.horario.abreAs), fuso) : null);
  if (d && preco.tamanho && d.tamanhosEsgotados.includes(preco.tamanho.id)) return `O tamanho ${preco.tamanho.nome} acabou por hoje.`;
  const adicionais = preco.adicionais.filter((a) => d?.adicionaisEsgotados.includes(a.id));
  if (adicionais.length) return `Acabou: ${adicionais.map((a) => a.nome).join(", ")}.`;
  const parte = preco.combo.find((c) => {
    const x = disp.get(c.produtoId);
    return !x || !vendavel(x.situacao) || (c.tamanhoId !== null && x.tamanhosEsgotados.includes(c.tamanhoId));
  });
  return parte ? `${parte.parte}: ${parte.produto} acabou. Escolha outra opção.` : null;
}

/** Mensagem curta do que impede um produto (sem número de estoque). */
function problemaDaSituacao(s: SituacaoDoProduto, voltaAs: string | null): string {
  if (s === "fora_do_horario") return voltaAs ? `Fora do horário agora. Volta às ${voltaAs}.` : "Fora do horário agora.";
  return "Acabou por hoje.";
}
