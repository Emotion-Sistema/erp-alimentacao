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

/**
 * Os sócios (sócio investidor = `dono`, sócio gerente = `gerente_geral`) veem tudo sobre dinheiro, sempre (responsável,
 * 18/12/2026): o valor das sangrias e dos envelopes e os números da gaveta, sem "Ver o valor" e sem registro de quem viu.
 * O administrador não é sócio (hipótese H9 da decisão 0069).
 */
export const CARGOS_QUE_VEEM_TUDO = ["dono", "gerente_geral"] as const;

/** Como esta pessoa lê o caixa desta loja (`unidadeId` nulo: em qualquer loja). */
export type LeitorDoCaixa = { usuarioId: number; socio: boolean; reconta: boolean };

export async function leitorDoCaixa(db: Banco, usuarioId: number, unidadeId: number | null): Promise<LeitorDoCaixa> {
  const cargos = (await cargosVigentes(db, usuarioId)).filter((c) => unidadeId === null || c.unidadeId === unidadeId);
  return {
    usuarioId,
    socio: cargos.some((c) => (CARGOS_QUE_VEEM_TUDO as readonly string[]).includes(c.cargo)),
    reconta: cargos.some((c) => pode(c.cargo, "caixa.conferir")),
  };
}

/**
 * O caixa anterior do mesmo terminal (o troco dele é o fundo deste) ainda espera a recontagem de algum envelope
 * (decisão 0069, H8): o fundo deste caixa diria o troco daquele.
 */
export const anteriorEsperando = (sessao: ReturnType<typeof sql>) =>
  sql`EXISTS (SELECT 1 FROM caixa_sessao s_a WHERE s_a.id = ${sessao} AND s_a.anterior_centavos IS NOT NULL
    AND EXISTS (SELECT 1 FROM caixa_envelope en_a WHERE en_a.sessao_id = (
        SELECT p_a.id FROM caixa_sessao p_a JOIN caixa_fechamento f_a ON f_a.sessao_id = p_a.id
        WHERE p_a.terminal_id = s_a.terminal_id AND f_a.em <= s_a.aberta_em ORDER BY f_a.em DESC, p_a.id DESC LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM caixa_envelope_recontagem r_a WHERE r_a.envelope_id = en_a.id)))`;

/** Os números de dinheiro deste caixa ficam escondidos (H8): algum envelope dele, ou do anterior do terminal, espera. */
export const caixaCego = (sessao: ReturnType<typeof sql>) => sql`(${envelopeEsperando(sessao)} OR ${anteriorEsperando(sessao)})`;

/**
 * Alertas com a diferença de um caixa no texto (os de antes da decisão 0069, ou a contagem surpresa antiga): para quem não é
 * sócio, sem o valor enquanto aquele caixa está cego. Devolve os caixas que ainda estão cegos, entre os pedidos.
 */
export async function caixasCegos(db: Banco, sessoes: number[]): Promise<Set<number>> {
  const ids = [...new Set(sessoes.filter((x) => Number.isInteger(x) && x > 0))];
  if (!ids.length) return new Set();
  const r = await sql<{ id: number }>`SELECT s.id FROM caixa_sessao s WHERE s.id = ANY(${ids}::int[]) AND ${caixaCego(sql`s.id`)}`.execute(db);
  return new Set(r.rows.map((x) => x.id));
}
