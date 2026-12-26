/**
 * Preço de um item no servidor (decisão 0021). É o que o pedido (E11) vai chamar, DENTRO da
 * transação dele, para gravar o preço aplicado: lê o produto e os grupos de adicionais do banco e
 * aplica a regra única `precoDoItem` (produtos-comum). Quem chama já conferiu a permissão.
 * Nunca confia no preço que vem da tela: só nas escolhas (tamanho e adicionais).
 */
import { type Banco } from "@erp/banco";
import { gruposDeAdicionaisPorId } from "./adicionais";
import { ErroDeRegra } from "./erros";
import { type Canal } from "./horarios-comum";
import { precoDoItem, type EscolhaDoItem, type PrecoDoItem } from "./produtos-comum";
import { produtosPorIds } from "./produtos";

export async function calcularPrecoDoItem(
  trx: Banco,
  produtoId: number,
  canal: Canal,
  escolha: EscolhaDoItem,
): Promise<PrecoCalculado> {
  const [r] = await calcularPrecosDosItens(trx, canal, [{ produtoId, escolha }]);
  if (r instanceof ErroDeRegra) throw r;
  return r!;
}

export type PrecoCalculado = Extract<PrecoDoItem, { ok: true }>;

/**
 * O preço de vários itens lendo o banco uma vez só (a comanda do atendente, que relê a cada poucos segundos, e a revisão do
 * carrinho na loja online e no totem). Na ordem dos itens; o item recusado vem com o erro dele (a mesma mensagem de
 * `calcularPrecoDoItem`) e não derruba os outros.
 */
export async function calcularPrecosDosItens(
  trx: Banco,
  canal: Canal,
  itens: readonly { produtoId: number; escolha: EscolhaDoItem }[],
): Promise<(PrecoCalculado | ErroDeRegra)[]> {
  const produtos = new Map((await produtosPorIds(trx, [...new Set(itens.map((i) => i.produtoId))])).map((p) => [p.id, p]));
  const grupos = await gruposDeAdicionaisPorId(trx, [...produtos.values()].flatMap((p) => p.gruposAdicionais));
  // Combo: os produtos das opções, como estão agora (fora de venda = opção indisponível).
  const ids = [...produtos.values()].flatMap((p) => p.combo?.partes.flatMap((x) => x.opcoes.map((o) => o.produtoId)) ?? []);
  const opcoes = await produtosPorIds(trx, [...new Set(ids)]);
  return itens.map((i) => {
    const produto = produtos.get(i.produtoId);
    if (!produto) return new ErroDeRegra("nao_encontrado", "Produto não encontrado.");
    const r = precoDoItem(produto, grupos, canal, i.escolha, opcoes);
    return r.ok ? r : new ErroDeRegra("dados_invalidos", r.motivo);
  });
}
