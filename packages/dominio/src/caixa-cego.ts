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

/** Algum envelope deste caixa (sangria ou fechamento) ainda sem a recontagem (regra do banco, migração 0085). */
export const envelopeEsperando = (sessao: ReturnType<typeof sql>) => sql`caixa_envelope_esperando(${sessao})`;

/**
 * Os sócios (sócio investidor = `dono`, sócio gerente = `gerente_geral`) veem tudo sobre dinheiro, sempre (responsável,
 * 18/12/2026): o valor das sangrias e dos envelopes e os números da gaveta, sem "Ver o valor" e sem registro de quem viu.
 * O programador também, como os sócios (responsável: "Programador pode fazer tudo"; decisões 0011 e 0069, migração 0092).
 * O administrador não é sócio (hipótese H9 da decisão 0069).
 * A lista ÚNICA do aplicativo; a do banco é a função `caixa_ve_tudo` (migrações 0085 e 0092). Um cargo novo que veja tudo
 * entra nas duas (o teste "quem vê tudo: aplicativo e banco" em sangria-cega.teste.ts confere que batem).
 */
export const CARGOS_QUE_VEEM_TUDO = ["dono", "gerente_geral", "programador"] as const;

/** Alertas de dinheiro do caixa, do Pix e do pagamento online (a gerência inteira); `paraQuemVeTudo` e `paraQuemNaoVeTudo` são as duas metades. */
export const PARA_A_GERENCIA = ["gerente_geral", "gerente", "dono", "administrador"] as const;
export const paraQuemVeTudo = PARA_A_GERENCIA.filter((c) => (CARGOS_QUE_VEEM_TUDO as readonly string[]).includes(c));
export const paraQuemNaoVeTudo = PARA_A_GERENCIA.filter((c) => !(CARGOS_QUE_VEEM_TUDO as readonly string[]).includes(c));

/**
 * Motivos de caixa cego que o sócio pode passar por cima para conferir pela mão (decisão 0069, H12): só o caixa seguinte
 * do terminal segura (aberto ou com envelope no cofre), o que pode levar um turno ou mais. Os envelopes do próprio caixa e
 * do anterior continuam pedindo a recontagem antes (o gerente reconta primeiro, confere depois).
 */
export const CEGO_SO_PELO_SEGUINTE: readonly string[] = ["seguinte_aberto", "seguinte"];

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
 * Os números de dinheiro deste caixa ficam escondidos para quem não é sócio (H8): ele espera a recontagem, ou o caixa
 * seguinte do terminal tem envelope no cofre (o troco deste é o fundo daquele). Regra do banco (migração 0085).
 */
export const caixaCego = (sessao: ReturnType<typeof sql>) => sql`caixa_cego(${sessao})`;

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
