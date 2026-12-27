/**
 * O link do "Acompanhe" na tela final do totem (ideia 28, plano da senha para todos, PR 8; decisão 0076, adendo do totem, H1 a
 * H7; migração 0170). O mesmo link da gestão (`linkDoAcompanhe`): um por pedido, sempre o mesmo, só com a senha do dia e só
 * enquanto vale (D8). A página que ele abre é a da loja (`/acompanhe/<segredo>`): só a senha, a situação e a fila, nunca
 * nome, itens ou valores.
 *
 * - A chave: a PRÓPRIA do Acompanhe (ERP_CHAVE_ACOMPANHE, só no cofre), que o servidor do totem passa a ter (H1). Sozinha ela não
 *   abre link nenhum: o segredo sai também do SAL do pedido, que o papel do totem só consegue para a cobrança PAGA do próprio
 *   totem, pela função estreita `totem_acompanhe_link` (pelo resumo do token do aparelho).
 * - A primeira vez grava o sal e o resumo (o banco não tem a chave e não confere o segredo, H2); as outras refazem o MESMO segredo
 *   a partir do sal guardado. A tela perguntando de novo, o totem que reiniciou: o mesmo link.
 * - Só leitura do pedido: nada aqui mexe em estoque, ticket, pagamento ou senha (RC-01).
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { sql, type Banco } from "@erp/banco";
import { chaveDoAcompanhe, resumoDoAcompanhe, segredoDoAcompanhe } from "./acompanhe";
import type { TotemNoServidor } from "./totem-pedido";

type Linha = { pedido_id: number; sal: Buffer | null; resumo: Buffer | null };

/** O aviso de chave trocada sai uma vez por processo (nunca o valor da chave). */
let avisou = false;

const linhaDoBanco = async (db: Banco, tokenResumo: string, cobrancaId: number, sal: Buffer | null, resumo: Buffer | null) =>
  (await sql<Linha>`SELECT pedido_id, sal, resumo FROM totem_acompanhe_link(${tokenResumo}, ${cobrancaId}, ${sal}, ${resumo})`.execute(db)).rows[0] ?? null;

/**
 * O segredo do link do "Acompanhe" do pedido desta cobrança, pelo totem que a fez (já conferido por `exigirTotem`). Nulo: a
 * cobrança não é deste totem, não foi paga, o pedido não tem senha do dia, o link já venceu, ou o servidor está sem a chave (ou
 * com outra chave, depois de um link dado). Chame fora de transação (ou em READ COMMITTED): dois ao mesmo tempo ficam com o
 * mesmo link.
 */
export async function linkDoAcompanheNoTotem(db: Banco, totem: TotemNoServidor, cobrancaId: unknown, chaveDoUso: Buffer | null = chaveDoAcompanhe()): Promise<string | null> {
  if (typeof cobrancaId !== "number" || !Number.isInteger(cobrancaId) || cobrancaId <= 0 || cobrancaId > 2_147_483_647) return null;
  if (!chaveDoUso) return null;
  let r = await linhaDoBanco(db, totem.tokenResumo, cobrancaId, null, null);
  if (!r) return null;
  if (!r.sal) {
    // O link ainda não nasceu: o segredo sai do pedido e de um sal novo; o banco grava (a primeira vez vence).
    const sal = randomBytes(16);
    r = await linhaDoBanco(db, totem.tokenResumo, cobrancaId, sal, resumoDoAcompanhe(segredoDoAcompanhe(chaveDoUso, r.pedido_id, sal)));
    if (!r?.sal || !r.resumo) return null;
  }
  const segredo = segredoDoAcompanhe(chaveDoUso, r.pedido_id, r.sal);
  // A chave do cofre foi trocada depois do link dado (ou o link nasceu com outra): o segredo refeito não abre; nenhum link.
  if (!r.resumo || !timingSafeEqual(resumoDoAcompanhe(segredo), r.resumo)) {
    if (!avisou) {
      avisou = true;
      console.error(JSON.stringify({ nivel: "erro", mensagem: "Acompanhe no totem: a ERP_CHAVE_ACOMPANHE não confere com o link já dado; a tela final sai sem o QR." }));
    }
    return null;
  }
  return segredo;
}
