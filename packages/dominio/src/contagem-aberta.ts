/**
 * Contagem cega (decisão 0027): o que é uma contagem ABERTA, num lugar só. Enquanto há uma, quem conta não vê o que o sistema
 * espera daquele item (saldo, etiqueta, nota, aviso).
 *
 * Só isto é comum. ONDE a contagem esconde muda de um lugar para outro, de propósito, e fica escrito em cada consulta: na área
 * exata (painel, reposição, a receber, validade, avisos), em qualquer área da pessoa (entradas e foto da nota) ou na área da
 * pessoa OU na do item (busca pela etiqueta). QUEM não é afetado também: a gestão (`estoque.desfazer`), menos no aviso de
 * validade, que espera a contagem fechar para todos.
 */
import { sql } from "@erp/banco";

/** A contagem de apelido `c` na consulta (`estoque_contagem c`) ainda não terminou: nem fechada, nem cancelada. */
export const CONTAGEM_ABERTA = sql`NOT EXISTS (SELECT 1 FROM estoque_contagem_fim fim WHERE fim.contagem_id = c.id)`;
