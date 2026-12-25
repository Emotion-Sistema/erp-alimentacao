/**
 * O presente de desconto em produto do Clube E-MOTION (parte 6a da decisão 0072; migração 0107): o que a loja, a gestão e o
 * servidor usam juntos, sem banco (`@erp/dominio/clube-presentes`). H45 (responsável, 23/12/2026): "nunca prêmio em dinheiro,
 * sempre em pontos ou desconto em produtos"; "Desconto em R$ é proibido para sempre". Por isso o presente só tem PERCENTUAL
 * (pontos-base: 1 = 0,01%; 10000 = 100%) e vale em UMA unidade de um produto (ou de um produto de uma categoria): não existe
 * campo de valor em reais, nem aqui nem no banco. Dinheiro em centavos inteiros, nada de float. Os textos dizem só "num pedido
 * para retirar na loja" e, desde a 0115 (H198 a H206), "pelo QR Code da mesa": no pedido pelo celular da mesa ligado ao Clube,
 * um presente por pessoa na comanda, gravado pelo banco no envio do atendente.
 */
import { textoDoPercentual } from "./clube-comum";

/** De hoje até no máximo 90 dias à frente (a data escolhida vale até o fim do dia, no relógio da loja). H122. */
export const PRAZO_MAXIMO_DO_PRESENTE_DIAS = 90;

export type AlvoDoPresente = "produto" | "categoria";

/** Um presente de desconto como a gestão vê (a tela "Presentes" do Clube). */
export type PresenteDeDesconto = {
  id: number;
  nome: string;
  alvo: AlvoDoPresente;
  produtoId: number | null;
  categoriaId: number | null;
  /** O nome do produto ou da categoria (do cadastro, na hora de ler). */
  nomeDoAlvo: string;
  percentualPb: number;
  /** O último dia em que vale (AAAA-MM-DD, no relógio da loja). */
  valeAteDia: string;
  criadoEm: string;
  criadoPor: string;
  situacao: "valendo" | "encerrado" | "vencido";
  encerradoEm: string | null;
  encerradoPor: string | null;
  motivo: string | null;
  /** Quantos membros já usaram (só o número; o uso desfeito não conta). */
  usos: number;
};

/** O presente como a pessoa vê na conta e no carrinho (nada de autor nem de contagem). */
export type PresenteDeDescontoNaConta = { id: number; nome: string; texto: string; ate: string };

/** "20% em 1 unidade de X-Burger"; "1 X-Burger sem custo"; "20% em 1 produto de Hambúrgueres (o de maior preço)". */
export function textoDoPresenteDeDesconto(p: { alvo: AlvoDoPresente; percentualPb: number }, nomeDoAlvo: string): string {
  // B6 da revisão do PR 411: o de 100% deixa a unidade sem custo, e o pedido online precisa de algum valor (outro item pago).
  if (p.alvo === "produto")
    return p.percentualPb >= 10_000 ? `1 ${nomeDoAlvo} sem custo, junto de pelo menos 1 item pago` : `${textoDoPercentual(p.percentualPb)} em 1 unidade de ${nomeDoAlvo}`;
  return p.percentualPb >= 10_000
    ? `1 produto de ${nomeDoAlvo} sem custo (o de maior preço no pedido), junto de pelo menos 1 item pago`
    : `${textoDoPercentual(p.percentualPb)} em 1 produto de ${nomeDoAlvo} (o de maior preço no pedido)`;
}

/** Um item pago do pedido, para achar a unidade do presente (os itens de prêmio ficam de fora). */
export type ItemParaPresente = { indice: number; produtoId: number; categoriaId: number; unitarioCentavos: number };

/**
 * A unidade em que o presente entra e o desconto (a MESMA regra do banco, `clube_presente_no_pedido`): entre os itens que
 * valem (o produto, ou um produto da categoria), a unidade de maior preço (no empate, a linha que vem antes no carrinho);
 * o desconto é o percentual do preço dessa unidade, arredondado para baixo. Nunca acima do preço, nunca negativo. Nulo: nenhum
 * item vale (ou o desconto daria zero).
 */
export function descontoDoPresente(
  itens: readonly ItemParaPresente[],
  p: { alvo: AlvoDoPresente; produtoId: number | null; categoriaId: number | null; percentualPb: number },
): { indice: number; unitarioCentavos: number; descontoCentavos: number } | null {
  if (!Number.isSafeInteger(p.percentualPb) || p.percentualPb < 1 || p.percentualPb > 10_000) return null;
  const valem = itens.filter(
    (i) => Number.isSafeInteger(i.unitarioCentavos) && i.unitarioCentavos > 0 && (p.alvo === "produto" ? i.produtoId === p.produtoId : i.categoriaId === p.categoriaId),
  );
  const melhor = [...valem].sort((a, b) => b.unitarioCentavos - a.unitarioCentavos || a.indice - b.indice)[0];
  if (!melhor) return null;
  const desconto = Math.floor((melhor.unitarioCentavos * p.percentualPb) / 10_000);
  return desconto > 0 ? { indice: melhor.indice, unitarioCentavos: melhor.unitarioCentavos, descontoCentavos: Math.min(desconto, melhor.unitarioCentavos) } : null;
}

/** Textos para o cliente (o das regras fica com as regras dos prêmios, `TEXTO_DOS_PRESENTES_DE_DESCONTO`, versionado lá). */
export const PRESENTE_SO_NA_LOJA = "Presentes do Clube só num pedido para retirar na loja ou pelo QR Code da mesa, nunca na entrega. Para usar o presente aqui, escolha Retirar na loja.";
export const PRESENTE_NAO_DISPONIVEL = "Este presente do Clube não está mais disponível (já foi usado, venceu ou foi encerrado).";
export const PRESENTE_SO_PARA_MEMBRO = "Para usar um presente do Clube, entre na sua conta do Clube E-MOTION.";
export const presenteSemItem = (nomeDoAlvo: string, alvo: AlvoDoPresente) =>
  alvo === "produto" ? `O presente vale em ${nomeDoAlvo}: coloque um no carrinho para usar.` : `O presente vale num produto de ${nomeDoAlvo}: coloque um no carrinho para usar.`;
/** H125: o presente não soma com outro desconto; vale o maior, e o presente que não entrou fica guardado. */
export const PRESENTE_FICA_GUARDADO = "Neste pedido vale outro desconto, que é maior: o presente não entra e fica guardado para outro pedido.";
/** O banco recusou o presente no "Pagar" (usado em outro pedido agora, venceu ou foi encerrado): nada gravado nem cobrado. */
export const PRESENTE_MUDOU_AGORA = "O presente do Clube mudou agora (já foi usado, venceu ou foi encerrado). Confira o pedido e toque em Pagar de novo.";
/** O que aparece no resumo do pedido. */
export const textoDoDescontoDoPresente = (nome: string, texto: string) => `Presente do Clube: ${nome} (${texto})`;

/** H198 a H206 (responsável, 25/12/2026, "Recomendações ok"): o presente de desconto em produto pelo celular da mesa (QR Code). */
export const PRESENTE_NA_MESA_COMO =
  "Um presente por pessoa na comanda. Ele entra quando o atendente mandar seus itens para a cozinha, na unidade de maior preço em que vale, se for maior que o desconto do Clube nos seus itens: vale o maior, nunca os dois. Se não entrar, fica guardado.";
export const PRESENTE_NA_MESA_JA_USADO = "Você já usou um presente do Clube nesta comanda.";
export const PRESENTE_NA_MESA_SEM_CLUBE = 'Use o seu Clube E-MOTION nesta mesa antes (o botão "Usar meu Clube nesta mesa").';
/** Usado nesta comanda, mas agora vale outro desconto, maior (o do Clube nos seus itens ou um dado pelo caixa). */
export const PRESENTE_NA_MESA_SEM_VALER = "Neste momento vale outro desconto, maior: os dois não somam. O presente já foi usado nesta comanda.";

