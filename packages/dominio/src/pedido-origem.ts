/**
 * A origem do pedido (decisão 0066, PR T2b), uma definição só para o Histórico, o Relatório de vendas e a tela Hoje:
 *  - `delivery`: a loja online (canal `delivery`);
 *  - `totem`: o autoatendimento (canal `loja`, ponto de venda `totem` em `loja_pedido`, migração 0120): fica SEPARADO do
 *    balcão e da retirada feitos pela equipe, mesmo sendo do canal da loja (mesmo preço e horário, H1 e H2);
 *  - senão, o tipo do pedido da loja: `mesa`, `balcao` ou `retirada`.
 *
 * Pedaço de SQL sobre o pedido com o apelido `p` (texto: um dos CANAIS_DO_HISTORICO).
 */
import { sql, type Banco } from "@erp/banco";
import { textoDaSenha } from "./pedidos-comum";

export const ORIGEM_DO_PEDIDO = sql<string>`(CASE
  WHEN p.canal = 'delivery' THEN 'delivery'
  WHEN EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = p.id AND o.ponto_de_venda = 'totem') THEN 'totem'
  ELSE p.tipo END)`;

/**
 * O número da senha do dia do pedido `p` (só o totem, por enquanto; nulo sem senha), pedaço de SQL como a origem. O texto ("047") é
 * do `textoDaSenha` (o `lpad` do PostgreSQL corta o número de 4 algarismos).
 */
export const SENHA_DO_PEDIDO = sql<number | null>`(SELECT s.numero FROM pedido_senha s WHERE s.pedido_id = p.id)`;

/**
 * A senha do dia de um pedido ("047"), para as telas internas (gestão, estação, painel de retirada do T4). Só lê: quem DÁ a
 * senha é o banco, na confirmação do pagamento do totem (migração 0123). Nula sem senha (pedido que não é do totem, ou
 * ainda não pago). SEM conferência de permissão: chame só depois de conferir quem pede e o pedido, com o papel da gestão
 * (os papéis públicos não leem a tabela; o totem lê a do próprio pedido pela função `totem_senha_do_pedido`, depois do
 * `exigirTotem` e da cobrança do aparelho, em `situacaoNoTotem`).
 */
export async function senhaDoPedido(db: Banco, pedidoId: number): Promise<{ numero: number; texto: string; dia: string } | null> {
  const r = (await sql<{ numero: number; dia: string }>`SELECT numero, to_char(dia, 'YYYY-MM-DD') AS dia FROM pedido_senha WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0];
  return r ? { numero: r.numero, texto: textoDaSenha(r.numero), dia: r.dia } : null;
}
