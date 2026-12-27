/**
 * "Repetir o último pedido" no totem (decisão 0066, PR T3b parte 2c; plano `cerebro/frentes/totens-plano-t3b2-t2c.md`, item
 * A8; decisão do responsável de 25/12/2026, item 4; hipóteses H230 a H236).
 *
 * - Só com a conta do app conectada E confirmada ("Sou eu", H78) neste totem: o banco confere a conexão pela função estreita
 *   `totem_conta_ultimo_pedido` (migração 0160), pelo resumo do token do aparelho. O totem errado, a conta desligada, a que
 *   ainda espera o "Sou eu" e a sessão da conta que acabou: recusado, sem dizer nada da conta.
 * - O quê: os itens do último pedido PAGO que a pessoa fez com a conta (o app, entrega ou retirada, e o totem; a comanda da
 *   mesa com a conta do Clube não conta, H230). Só o produto, a quantidade e a escolha (tamanho, adicionais, combo). Nunca o
 *   preço de antes, a observação (texto livre), o prêmio do Clube, o número da conta ou do pedido, a data ou o endereço (H15:
 *   o totem só vê o primeiro nome).
 * - Conferido AGORA pela MESMA conferência do carrinho do totem (`conferirItensDoCarrinho`, ponto "totem": RC-09, horário,
 *   "vende no totem"; a regra das 3 também, quando o PR 622 entrar, porque ela fica nessa mesma conferência): o que não está à
 *   venda volta como "não entra", com o motivo; o resto vai para o carrinho da tela e passa pelo "Revisar" normal, que dá o
 *   preço de hoje (a resposta daqui não tem valor nenhum).
 * - O nome: o do cardápio. O produto fora do cardápio (desativado ou de categoria escondida) volta sem o nome do cadastro, com
 *   a mesma frase da conferência do carrinho: quem está no totem não descobre o cadastro.
 * - Só leitura: nada aqui grava pedido, reserva, ticket ou estoque (RC-01).
 */
import { sql, type Banco } from "@erp/banco";
import { conferirItensDoCarrinho } from "./carrinho-itens";
import { ErroDeRegra } from "./erros";
import { QUANTIDADE_POR_LINHA, LINHAS_NO_CARRINHO } from "./loja-online-comum";
import { esquemaItem } from "./loja-online-esquemas";
import type { EscolhaDoItem } from "./produtos-comum";
import type { TotemNoServidor } from "./totem-pedido";

/** Sem a conta conectada e confirmada neste totem (ou ela acabou de sair). */
export const REPETIR_SEM_CONTA = "Para repetir o seu último pedido, conecte a sua conta do app pelo \"Tenho o app\".";
/** A escolha gravada não serve mais (o formato mudou): o item não entra. */
export const ESCOLHA_DE_ANTES_NAO_SERVE = "Esta escolha não existe mais. Escolha de novo no cardápio.";
/** O nome do produto que não está no cardápio (o mesmo da conferência do carrinho, carrinho-itens.ts). */
export const PRODUTO_FORA_DO_CARDAPIO = "Produto fora do cardápio";

/** Um item do último pedido, como a tela recebe: sem valor nenhum (o preço é o de hoje, no "Revisar"). */
export type ItemParaRepetirNoTotem =
  | { situacao: "entra"; produtoId: number; nome: string; quantidade: number; escolha?: EscolhaDoItem; detalhe: string[] }
  | { situacao: "nao_entra"; nome: string; quantidade: number; aviso: string };

/** `itens` vazio: a conta não tem pedido pago ainda. */
export type UltimoPedidoNoTotem = { itens: ItemParaRepetirNoTotem[] };

/** O item do totem, sem observação nem "para quem" (o repetir nunca traz observação). */
const esquemaItemRepetido = esquemaItem.omit({ para: true, observacao: true });

type LinhaDoBanco = { produtoId: number; quantidade: number; escolha: unknown };

/** O nome de cada produto que está no cardápio (ativo, de categoria ativa); o resto fica sem nome. */
async function nomesDoCardapio(db: Banco, ids: number[]): Promise<Map<number, string>> {
  const r = await sql<{ id: number; nome: string }>`
    SELECT p.id, p.nome FROM produto p JOIN categoria c ON c.id = p.categoria_id WHERE p.id = ANY(${ids}::int[]) AND p.ativo AND c.ativo`.execute(db);
  return new Map(r.rows.map((x) => [x.id, x.nome]));
}

/**
 * Os itens do último pedido pago da conta conectada e confirmada neste totem, conferidos agora. Recebe o totem JÁ conferido por
 * `exigirTotem` (a rota começa por ele). Sem a conexão que vale: erro de regra (409), com a frase do que fazer.
 */
export async function ultimoPedidoNoTotem(db: Banco, totem: TotemNoServidor): Promise<UltimoPedidoNoTotem> {
  const linha = (await sql<{ itens: LinhaDoBanco[] | null }>`SELECT totem_conta_ultimo_pedido(${totem.tokenResumo}) AS itens`.execute(db)).rows[0];
  if (!linha || linha.itens === null) throw new ErroDeRegra("conflito", REPETIR_SEM_CONTA);
  const doBanco = linha.itens.slice(0, LINHAS_NO_CARRINHO);
  if (!doBanco.length) return { itens: [] };

  // O formato de hoje: a escolha gravada que não passa mais não entra (nunca vai "consertada" para o carrinho).
  const prontos: { n: number; produtoId: number; quantidade: number; escolha?: EscolhaDoItem }[] = [];
  const tortos: { n: number; produtoId: number; quantidade: number }[] = [];
  const saida: (ItemParaRepetirNoTotem | null)[] = doBanco.map((l, n) => {
    const quantidade = Math.min(Math.max(1, l.quantidade), QUANTIDADE_POR_LINHA);
    const escolha = l.escolha && typeof l.escolha === "object" && Object.keys(l.escolha).length ? l.escolha : undefined;
    const v = esquemaItemRepetido.safeParse({ produtoId: l.produtoId, quantidade, ...(escolha ? { escolha } : {}) });
    if (!v.success) tortos.push({ n, produtoId: l.produtoId, quantidade });
    else prontos.push({ n, produtoId: v.data.produtoId, quantidade: v.data.quantidade, ...(v.data.escolha ? { escolha: v.data.escolha as EscolhaDoItem } : {}) });
    return null;
  });
  if (tortos.length) {
    const nomes = await nomesDoCardapio(db, [...new Set(tortos.map((t) => t.produtoId))]);
    for (const t of tortos) saida[t.n] = { situacao: "nao_entra", nome: nomes.get(t.produtoId) ?? PRODUTO_FORA_DO_CARDAPIO, quantidade: t.quantidade, aviso: ESCOLHA_DE_ANTES_NAO_SERVE };
  }

  if (prontos.length) {
    const fuso = (await sql<{ fuso: string }>`SELECT fuso_horario AS fuso FROM unidade WHERE id = ${totem.unidadeId}`.execute(db)).rows[0]?.fuso ?? "America/Sao_Paulo";
    // A MESMA conferência do carrinho do totem, com os itens repetidos juntos (quando o PR 622 entrar, a regra das 3 soma ali a
    // quantidade do produto).
    const { itens } = await conferirItensDoCarrinho(
      db,
      { ponto: "totem", unidadeId: totem.unidadeId, fuso },
      prontos.map((p) => ({ produtoId: p.produtoId, quantidade: p.quantidade, ...(p.escolha ? { escolha: p.escolha } : {}) })),
    );
    prontos.forEach((p, k) => {
      const r = itens[k]!;
      // O nome da conferência: o do cardápio, ou "Produto fora do cardápio" (sem o nome do cadastro).
      saida[p.n] =
        r.problema || r.unitarioCentavos === null
          ? { situacao: "nao_entra", nome: r.nome, quantidade: p.quantidade, aviso: r.problema ?? ESCOLHA_DE_ANTES_NAO_SERVE }
          : { situacao: "entra", produtoId: p.produtoId, nome: r.nome, quantidade: p.quantidade, ...(p.escolha ? { escolha: p.escolha } : {}), detalhe: r.detalhe };
    });
  }
  return { itens: saida.filter((x): x is ItemParaRepetirNoTotem => x !== null) };
}
