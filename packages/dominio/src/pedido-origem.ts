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
import { primeiroNome } from "./loja-acompanhar-comum";
import { textoDaSenha } from "./pedidos-comum";

export const ORIGEM_DO_PEDIDO = sql<string>`(CASE
  WHEN p.canal = 'delivery' THEN 'delivery'
  WHEN EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = p.id AND o.ponto_de_venda = 'totem') THEN 'totem'
  ELSE p.tipo END)`;

/**
 * O número da senha do dia do pedido `p` (o totem, o app para retirar e o balcão, migrações 0123, 0147 e 0155; nulo sem
 * senha), pedaço de SQL como a origem. O texto ("047") é do `textoDaSenha` (o `lpad` do PostgreSQL corta o número de 4 algarismos).
 */
export const SENHA_DO_PEDIDO = sql<number | null>`(SELECT s.numero FROM pedido_senha s WHERE s.pedido_id = p.id)`;

/**
 * A senha do dia de um pedido ("047"), para as telas internas (gestão, estação, painel de retirada do T4). Só lê: quem DÁ a
 * senha é o banco, na confirmação do pagamento do totem ou do app para retirar (migrações 0123 e 0147) e no primeiro envio à
 * cozinha do balcão (0155). Nula sem senha (delivery, mesa, balcão aberto antes da 0155, ou ainda não pago nem enviado). SEM
 * conferência de permissão: chame só depois de conferir quem pede e o pedido, com o papel da gestão (os papéis públicos não
 * leem a tabela; o totem lê a do próprio pedido pela função `totem_senha_do_pedido`, depois do `exigirTotem` e da cobrança do
 * aparelho, em `situacaoNoTotem`; a loja, a do pedido do link pela `loja_senha_do_pedido`, em `verPedidoOnline`).
 */
export async function senhaDoPedido(db: Banco, pedidoId: number): Promise<{ numero: number; texto: string; dia: string } | null> {
  const r = (await sql<{ numero: number; dia: string }>`SELECT numero, to_char(dia, 'YYYY-MM-DD') AS dia FROM pedido_senha WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0];
  return r ? { numero: r.numero, texto: textoDaSenha(r.numero), dia: r.dia } : null;
}

/**
 * H96, H130 e H160: de onde veio o pedido da senha na TV ("app": a loja online, site ou aplicativo; a TV mostra o símbolo do
 * app; "balcao": lançado pela equipe no balcão, o atendente ou o caixa, com o símbolo do balcão).
 */
export type OrigemDaSenha = "totem" | "app" | "balcao";

/** Uma senha do dia para o painel de retirada (a TV), sem a etapa: quem entra e com que origem, modo e nome. */
export type SenhaDoDiaNoPainel = {
  pedidoId: number;
  /** A senha pronta para mostrar ("047"). */
  senha: string;
  /** Só o primeiro nome (H4/H15), e só quando a pessoa escolheu mostrar na TV (D7, migração 0156; no balcão, o "sim" do
   * atendente); senão, nulo. */
  primeiroNome: string | null;
  /** "aqui" (`tipo='balcao'`: o Comer aqui do totem e o comer aqui do balcão) ou "levar" (o Levar do totem, a retirada do app e a do balcão). */
  modo: "aqui" | "levar";
  origem: OrigemDaSenha;
};

/**
 * As senhas do dia da unidade que ainda estão em andamento (sem `pedido_fim`), na ordem do número: o que a fonte real da TV
 * (T4) vai mostrar. Entram o totem, o app para retirar e o balcão (H96, H130, H160); o delivery e a mesa nunca têm senha e não
 * entram. A etapa (Preparando ou Pronto), o tempo no Pronto e a mesa do Comer aqui (H94) ficam com a T4 real. O dia é o da unidade, no fuso
 * dela (o mesmo da senha). Só lê, SEM conferência de permissão: para as telas internas (papel da gestão), depois de conferir
 * quem pede; o aparelho da TV vai ter a sua própria porta estreita (T4).
 */
export async function senhasDoDiaNoPainel(db: Banco, unidadeId: number, agora: Date | null = null): Promise<SenhaDoDiaNoPainel[]> {
  // Sem loja_pedido: o pedido da equipe no balcão (só ele ganha senha sem ser do totem nem do app; 0155, H155). O nome só com
  // o "sim" (nome_na_tv, 0156), para todos, o balcão incluído.
  const r = await sql<{ pedido_id: number; numero: number; nome: string | null; tipo: string; ponto: "online" | "totem" | null }>`
    SELECT s.pedido_id, s.numero, CASE WHEN p.nome_na_tv THEN p.nome END AS nome, p.tipo, o.ponto_de_venda AS ponto
    FROM pedido_senha s JOIN unidade u ON u.id = s.unidade_id JOIN pedido p ON p.id = s.pedido_id LEFT JOIN loja_pedido o ON o.pedido_id = s.pedido_id
    WHERE s.unidade_id = ${unidadeId} AND s.dia = (coalesce(${agora}::timestamptz, now()) AT TIME ZONE u.fuso_horario)::date
      AND (o.ponto_de_venda = 'totem' OR o.receber = 'retirada' OR (o.id IS NULL AND p.canal = 'loja' AND p.tipo IN ('balcao', 'retirada')))
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = s.pedido_id)
    ORDER BY s.numero`.execute(db);
  return r.rows.map((x) => ({
    pedidoId: x.pedido_id,
    senha: textoDaSenha(x.numero),
    primeiroNome: primeiroNome(x.nome),
    modo: x.ponto !== "online" && x.tipo === "balcao" ? "aqui" : "levar",
    origem: x.ponto === "totem" ? "totem" : x.ponto === "online" ? "app" : "balcao",
  }));
}
