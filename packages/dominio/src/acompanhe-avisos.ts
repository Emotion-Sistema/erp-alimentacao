/**
 * O aviso no celular "Senha 047 pronta" pelo "Acompanhe" sem conta (plano da senha para todos, PR 10; ideia 28, S6 e D8;
 * decisões 0071, 0076 e 0077; migração 0173). A loja (papel `erp_loja`) liga e para o aviso DESTE aparelho para o pedido do
 * link, só com o toque do cliente em "Avisar no celular".
 *
 * - Só pelo link que vale (o mesmo resumo do segredo da página; errado, vencido ou inexistente: a MESMA resposta 404) e só com
 *   o pedido esperando (na fila ou preparando). No máximo 5 aparelhos; o mesmo aparelho de novo fica com a mesma inscrição.
 * - O banco liga o aparelho ao pedido pela função estreita `acompanhe_aviso_ligar` (pelo resumo do link): a loja não lê nem
 *   grava as tabelas, e não consegue ligar um aparelho a um pedido de que não tem o link.
 * - O envio é do worker (`acompanhe-avisos-envio.ts`): UM aviso, só com a senha, quando ela fica pronta.
 * - RC-01: nada aqui mexe em pedido, estoque, ticket, pagamento, senha ou entrega.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { ErroDeRegra } from "./erros";
import { resumoDoAcompanhe, situacaoNoAcompanhe } from "./acompanhe";
import { ACOMPANHE_NAO_ENCONTRADO, acompanheAindaAvisa, AVISO_DA_SENHA_MUITOS, AVISO_DA_SENHA_TERMINOU } from "./acompanhe-comum";
import { lerInscricao, resumoDoEndpoint } from "./loja-avisos";

/** O maior texto aceito como segredo (o de verdade tem 43; o resto é cortado antes do resumo, como na página). */
const SEGREDO_NO_MAXIMO = 200;
const resumoDoLink = (segredo: unknown) => resumoDoAcompanhe(typeof segredo === "string" ? segredo.slice(0, SEGREDO_NO_MAXIMO) : "");
const naoAchou = () => new ErroDeRegra("nao_encontrado", ACOMPANHE_NAO_ENCONTRADO);

/**
 * "Avisar no celular" no Acompanhe: liga este aparelho ao aviso da senha do pedido do link. Devolve a `ref` da inscrição (o
 * aparelho guarda, junto do link, para o toque no aviso abrir o Acompanhe).
 */
export async function ligarAvisoDaSenha(db: Banco, segredo: unknown, dados: unknown): Promise<{ ref: string }> {
  const link = resumoDoLink(segredo);
  const o = (
    await sql<{ pedido_id: number; unidade_id: number; fim: "fechado" | "cancelado" | null }>`SELECT pedido_id, unidade_id, fim FROM acompanhe_do_link(${link})`.execute(db)
  ).rows[0];
  if (!o) throw naoAchou();
  const insc = lerInscricao(dados);
  const { situacao } = await situacaoNoAcompanhe(db, { pedidoId: o.pedido_id, unidadeId: o.unidade_id, fim: o.fim });
  if (!acompanheAindaAvisa(situacao)) throw new ErroDeRegra("conflito", AVISO_DA_SENHA_TERMINOU);
  const r = (
    await sql<{ ref: string | null; resultado: "ligado" | "nao_encontrado" | "terminou" | "muitos" }>`
      SELECT ref, resultado FROM acompanhe_aviso_ligar(${link}, ${insc.endpoint}, ${insc.p256dh}, ${insc.auth}, ${resumoDoEndpoint(insc.endpoint)})`.execute(db)
  ).rows[0];
  if (r?.resultado === "ligado" && r.ref) return { ref: r.ref };
  if (r?.resultado === "terminou") throw new ErroDeRegra("conflito", AVISO_DA_SENHA_TERMINOU);
  if (r?.resultado === "muitos") throw new ErroDeRegra("conflito", AVISO_DA_SENHA_MUITOS);
  throw naoAchou();
}

const esquemaDoParar = z.object({ endpoint: z.string().max(1024) }).strict();

/**
 * "Parar o aviso" deste aparelho (o aparelho manda o endereço da inscrição dele; só ele sabe). Responde igual se não havia
 * inscrição. Link errado ou vencido: "não encontrado".
 */
export async function pararAvisoDaSenha(db: Banco, segredo: unknown, dados: unknown): Promise<{ ok: true }> {
  const v = esquemaDoParar.safeParse(dados);
  if (!v.success) throw new ErroDeRegra("dados_invalidos", "Não deu para desligar o aviso neste navegador.");
  const r = (await sql<{ ok: boolean }>`SELECT acompanhe_aviso_parar(${resumoDoLink(segredo)}, ${resumoDoEndpoint(v.data.endpoint)}) AS ok`.execute(db)).rows[0];
  if (!r?.ok) throw naoAchou();
  return { ok: true };
}
