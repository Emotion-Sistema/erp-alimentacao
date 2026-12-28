/**
 * O papel da senha impresso no balcão (ideia 28, plano da senha para todos, PR 9; decisão 0077, adendo do PR 9): a senha do
 * dia, a hora em que ela nasceu, o tipo (comer aqui no balcão ou retirada para levar) e o link do "Acompanhe" (decisão 0076),
 * que a gestão vira QR. Nada de nome, itens ou valores (D8).
 *
 * - Quem pode: quem já vê o pedido na comanda (`pedidos.lancar` ou `pedidos.ver_todos`, a mesma regra de `verPedido`): da
 *   mesma unidade; o pedido fechado, só quem vê todos (o caixa, o supervisor). Outra unidade, mesa, delivery ou pedido que não
 *   existe: a mesma resposta "não encontrado".
 * - Só LÊ: a senha nasce no 1º envio à cozinha (0155) e nada aqui a dá, muda ou envia. Imprimir de novo devolve a MESMA
 *   senha e o MESMO link (`linkDoAcompanhe`: um por pedido, sempre o mesmo); nenhum ticket de cozinha, nenhuma baixa de
 *   estoque, nenhuma rodada (RC-01). A única gravação é a linha da auditoria (quem imprimiu, quando) e, na primeira vez, o
 *   sal do link (pedido_acompanhe).
 * - O segredo do link nunca vai para a auditoria nem para o registro.
 */
import { sql, type Banco } from "@erp/banco";
import { linkDoAcompanhe, chaveDoAcompanhe } from "./acompanhe";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { textoDaSenha } from "./pedidos-comum";
import { exigirUma } from "./pedidos-consulta";
import { pode } from "./permissoes";
import type { Ator } from "./sessao";

export type SenhaParaImprimir = {
  senha: string;
  /** "balcao": comer aqui, pedido no balcão; "retirada": para levar (D2). */
  tipo: "balcao" | "retirada";
  /** O dia (DD/MM/AAAA) e a hora (HH:MM) em que a senha nasceu, no fuso da unidade. */
  dia: string;
  hora: string;
  /** O segredo do link do Acompanhe (a gestão monta `<loja>/acompanhe/<segredo>`). Nulo: vencido ou servidor sem a chave. */
  segredo: string | null;
};

const NAO_ACHEI = "Pedido não encontrado.";

/** A senha do pedido para o papel do balcão. Lança "nao_encontrado" ou, sem senha ainda, "conflito". */
export async function senhaParaImprimir(db: Banco, ator: Ator | null, pedidoId: unknown, chaveDoUso: Buffer | null = chaveDoAcompanhe()): Promise<SenhaParaImprimir> {
  const quem = await exigirUma(db, ator, ["pedidos.lancar", "pedidos.ver_todos"], { tipo: "pedido" });
  const id = typeof pedidoId === "number" && Number.isInteger(pedidoId) && pedidoId > 0 && pedidoId <= 2_147_483_647 ? pedidoId : null;
  if (id === null) throw new ErroDeRegra("nao_encontrado", NAO_ACHEI);
  const p = (
    await sql<{ unidade_id: number; canal: string; tipo: string; fechado: boolean; numero: number | null; dia: string | null; hora: string | null }>`
      SELECT p.unidade_id, p.canal, p.tipo,
             EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id) AS fechado,
             s.numero, to_char(s.em AT TIME ZONE u.fuso_horario, 'DD/MM/YYYY') AS dia, to_char(s.em AT TIME ZONE u.fuso_horario, 'HH24:MI') AS hora
      FROM pedido p JOIN unidade u ON u.id = p.unidade_id LEFT JOIN pedido_senha s ON s.pedido_id = p.id
      WHERE p.id = ${id}`.execute(db)
  ).rows[0];
  if (
    !p ||
    p.unidade_id !== quem.unidadeId ||
    p.canal !== "loja" ||
    (p.tipo !== "balcao" && p.tipo !== "retirada") ||
    (p.fechado && !pode(quem.cargoAtivo, "pedidos.ver_todos"))
  )
    throw new ErroDeRegra("nao_encontrado", NAO_ACHEI);
  if (p.numero === null || p.dia === null || p.hora === null)
    throw new ErroDeRegra("conflito", "Este pedido ainda não tem senha: ela nasce quando o pedido vai para a cozinha.");
  const segredo = await linkDoAcompanhe(db, id, chaveDoUso);
  // Quem imprimiu e quando (RC-17). Sem o segredo do link: só se o papel saiu com QR ou sem.
  await auditar(db, { usuarioId: quem.usuarioId, acao: "pedido.senha_impressa", resultado: "permitido", alvoTipo: "pedido", alvoId: id, detalhes: { comQr: segredo !== null }, ip: quem.ip ?? null });
  return { senha: textoDaSenha(p.numero), tipo: p.tipo, dia: p.dia, hora: p.hora, segredo };
}

/** A senha que o papel do balcão imprime (o mesmo filtro de `senhaParaImprimir`, sem a permissão: quem chama já conferiu). */
export async function senhaQueSeImprime(db: Banco, pedidoId: number): Promise<string | null> {
  const r = (
    await sql<{ numero: number }>`SELECT s.numero FROM pedido_senha s JOIN pedido p ON p.id = s.pedido_id
      WHERE s.pedido_id = ${pedidoId} AND p.canal = 'loja' AND p.tipo IN ('balcao', 'retirada')`.execute(db)
  ).rows[0];
  return r ? textoDaSenha(r.numero) : null;
}
