/**
 * "Chamar atendente" do totem (decisão 0066, H25 e H27; migração 0163; hipóteses H220 a H226). Usa os avisos que já existem
 * (E05, decisão 0013): o aviso vai para os cargos de atendimento da unidade do totem, atendente e supervisor, por cargo
 * ativo, unidade e turno, e aparece no sino.
 *
 * Lado do aparelho (papel `erp_totem`): `chamarAtendenteNoTotem` com o totem já conferido por `exigirTotem`. A função estreita
 * do banco (totem_chamado_abrir) confere o token de novo e decide, sob uma trava por totem:
 *   - nenhum chamado aberto: abre um e manda o aviso ("chamado");
 *   - um chamado aberto há menos de 5 minutos, ou um chamado novo há menos de 1 minuto: nada novo ("ja_chamado");
 *   - um chamado aberto há 5 minutos sem "atendido": fecha como "sem resposta" e abre outro, com um aviso novo.
 * Nenhum dado pessoal: o totem não sabe quem é o cliente. Vai só a tela em que ele está (o "motivo" que a tela tem).
 *
 * Lado da gestão: quem recebe o aviso e toca em "Resolver" no sino (ou na central de alertas) marca o chamado como atendido,
 * com autor e horário do banco (RC-17), se o cargo ativo pode atender (`pedidos.lancar`, a mesma ação do "atendido" da mesa).
 * O aviso do chamado encerrado aparece resolvido para todos que o receberam.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { ErroDeRegra } from "./erros";
import { pode } from "./permissoes";
import type { Ator } from "./sessao";
import { TOTEM_NAO_PAREADO } from "./totens-comum";
import { validar } from "./validar";

/** O tipo do aviso do chamado (catálogo da central de alertas). */
export const TIPO_DO_CHAMADO_DO_TOTEM = "totem.chamado";

/** As telas que a tela do totem pode mandar (as mesmas do CHECK da 0163). Outra coisa vira "sem tela", sem recusar o chamado. */
export const TELAS_DO_CHAMADO = [
  "inicio", "mesa", "cardapio", "produto", "observacao", "pedido", "confirmarMesa", "nome",
  "pagamento", "pix", "pronto", "vencido", "devolucao", "cancelado", "semrede",
] as const;

/** "Resolver" o aviso do chamado depois que ele venceu (o turno em que nasceu acabou). */
export const CHAMADO_DO_TOTEM_VENCIDO = "Este chamado do totem já venceu (o turno acabou). Não dá mais para marcar como atendido.";

/** A ação de quem marca "atendido" (a mesma do chamado da mesa, `cuidarDoCelular`). */
export const ACAO_DE_ATENDER_O_TOTEM = "pedidos.lancar" as const;

export type ChamadoDoTotem = {
  /** "chamado": a equipe acabou de ser avisada. "ja_chamado": já havia um chamado; nada novo. */
  situacao: "chamado" | "ja_chamado";
  /** Quando o chamado que vale foi feito (hora do banco). */
  chamadoEm: string;
};

const esquemaDoChamado = z.object({ tela: z.string({ error: "Tela inválida." }).max(40, "Tela inválida.").optional() }).strict();

const comoTela = (t: unknown): string | null => (typeof t === "string" && (TELAS_DO_CHAMADO as readonly string[]).includes(t) ? t : null);

/**
 * O toque em "Chamar atendente". `totem` é o conferido por `exigirTotem` (com o resumo do token). O corpo é `{ tela? }` (outra
 * chave ou texto longo: recusado); um texto que não é uma tela conhecida vira "sem tela" (o chamado vale do mesmo jeito).
 */
export async function chamarAtendenteNoTotem(db: Banco, totem: { id: number; tokenResumo: string }, dados: unknown): Promise<ChamadoDoTotem> {
  const d = validar(esquemaDoChamado, dados ?? {});
  const r = (
    await sql<{ situacao: "chamado" | "ja_chamado"; chamado_id: string; chamado_em: Date }>`
      SELECT situacao, chamado_id::text AS chamado_id, chamado_em FROM totem_chamado_abrir(${totem.tokenResumo}, ${comoTela(d.tela)})`.execute(db)
  ).rows[0];
  // Revogado entre a conferência e o chamado.
  if (!r) throw new ErroDeRegra("nao_autenticado", TOTEM_NAO_PAREADO);
  return { situacao: r.situacao, chamadoEm: r.chamado_em.toISOString() };
}

/**
 * "Atendido", dentro da transação do "Resolver" do aviso (avisos.ts): o chamado do aviso, da unidade de quem resolve, ainda
 * aberto, passa a atendido por esta pessoa, com a hora do banco. Cargo que não pode atender: nada muda no chamado (a pessoa
 * resolve só o próprio aviso). Chamado já encerrado (outra pessoa atendeu, ou o sistema fechou): nada muda. Devolve se marcou.
 */
export async function atenderChamadoNaTrx(trx: Banco, ator: Ator, dadosDoAviso: Record<string, unknown>): Promise<boolean> {
  if (!ator.unidadeId || !pode(ator.cargoAtivo, ACAO_DE_ATENDER_O_TOTEM)) return false;
  const id = typeof dadosDoAviso.chamado === "string" && /^[1-9][0-9]{0,17}$/.test(dadosDoAviso.chamado) ? dadosDoAviso.chamado : null;
  if (!id) return false;
  const r = await sql`
    UPDATE totem_chamado SET fim = 'atendido', atendido_por = ${ator.usuarioId}
    WHERE id = ${id}::bigint AND unidade_id = ${ator.unidadeId} AND fim_em IS NULL`.execute(trx);
  return Number(r.numAffectedRows ?? 0) > 0;
}

/**
 * Quem encerrou cada chamado (para a central de alertas mostrar "Atendido por Ana às 14h07" em vez de "o sistema"): o nome de
 * quem atendeu, ou nulo quando o sistema fechou como "sem resposta".
 */
export async function encerramentoDosChamados(db: Banco, unidadeId: number, ids: string[]): Promise<Map<string, { por: string | null; em: Date }>> {
  const validos = ids.filter((i) => /^[1-9][0-9]{0,17}$/.test(i));
  if (validos.length === 0) return new Map();
  const r = await sql<{ id: string; fim_em: Date; nome: string | null }>`
    SELECT c.id::text AS id, c.fim_em, u.nome FROM totem_chamado c LEFT JOIN usuario u ON u.id = c.atendido_por
    WHERE c.unidade_id = ${unidadeId} AND c.fim_em IS NOT NULL AND c.id = ANY (${sql.val(validos)}::bigint[])`.execute(db);
  return new Map(r.rows.map((l) => [l.id, { por: l.nome, em: l.fim_em }]));
}
