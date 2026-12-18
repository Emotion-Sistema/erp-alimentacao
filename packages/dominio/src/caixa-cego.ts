/**
 * Sangria cega até a recontagem (decisão 0069): as duas regras comuns, num módulo leve (sem depender de caixa.ts, que
 * a auditoria não pode importar sem criar um ciclo).
 */
import { sql, type Banco } from "@erp/banco";
import { pode } from "./permissoes";
import { cargosVigentes } from "./sessao";

/**
 * Quem pode recontar envelopes nesta loja (decisão 0069): alguém com QUALQUER cargo vigente na loja que tenha
 * `caixa.conferir` (não só o cargo ativo: trocar de cargo não abre o valor). Para esta pessoa, o valor declarado de um
 * envelope e os números da gaveta ficam escondidos até a recontagem. `unidadeId` nulo: em qualquer loja (auditoria).
 */
export async function recontaNaLoja(db: Banco, usuarioId: number, unidadeId: number | null): Promise<boolean> {
  return (await cargosVigentes(db, usuarioId)).some((c) => (unidadeId === null || c.unidadeId === unidadeId) && pode(c.cargo, "caixa.conferir"));
}

/** Envelope deste caixa (sangria ou fechamento) ainda sem a recontagem: os números da gaveta esperam (decisão 0069). */
export const envelopeEsperando = (sessao: ReturnType<typeof sql>) =>
  sql`EXISTS (SELECT 1 FROM caixa_envelope en_e WHERE en_e.sessao_id = ${sessao}
    AND NOT EXISTS (SELECT 1 FROM caixa_envelope_recontagem r_e WHERE r_e.envelope_id = en_e.id))`;
