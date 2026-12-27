/**
 * O provedor do cartão presencial deste servidor do totem (Totem T5-2c): o do AMBIENTE (ERP_CARTAO_PRESENCIAL_PROVEDOR; nunca o
 * que a tela diz), com o banco do papel `erp_totem`. Sem provedor (não configurado, ou o simulador fora do lugar dele), o totem
 * não mostra o cartão (H298). Fica num arquivo à parte porque o cardápio (rotas.ts) e as rotas do cartão (rotas-cartao.ts) usam.
 */
import type { Banco } from "@erp/banco";
import { provedorCartaoPresencialDoAmbiente, type ProvedorCartaoPresencial } from "@erp/dominio";

let obterCartao: (db: Banco) => ProvedorCartaoPresencial | null = (db) => provedorCartaoPresencialDoAmbiente(db).provedor;

/** O provedor do cartão para este banco (nulo: sem cartão). */
export const provedorDoCartao = (db: Banco): ProvedorCartaoPresencial | null => obterCartao(db);

/** Os testes trocam o provedor. */
export function usarCartao(fn: (db: Banco) => ProvedorCartaoPresencial | null) {
  obterCartao = fn;
}
