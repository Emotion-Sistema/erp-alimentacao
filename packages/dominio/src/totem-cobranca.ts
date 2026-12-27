/**
 * O totem acha a própria cobrança pela chave do "Pagar" (faxina, defeito 11): a resposta se perdeu (rede, totem reiniciado) e a
 * tela não ficou sabendo o número dela. Com o número, o totem a cancela antes de atender o próximo cliente. Só lê; a chave
 * de outro totem, ou de um pedido da loja online, responde como a que não existe. `forma` (Totem T5-2c, H301): pix ou cartao, para o
 * totem cancelar pela rota certa (o cartão pergunta à maquininha; nunca pelo cancelar do Pix).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { validar } from "./validar";
import { resumoDaChaveDoCarrinho } from "./loja-pagamento";
import type { TotemDoAparelho } from "./totens-comum";

const CHAVE_INVALIDA = "Pedido não encontrado neste totem.";
const esquema = z.object({ chave: z.string({ error: CHAVE_INVALIDA }).min(20, CHAVE_INVALIDA).max(200, CHAVE_INVALIDA) }, { error: CHAVE_INVALIDA }).strict();

/**
 * `modo` e `venceEm` (revisão do PR 660, B1): o aparelho guarda a cobrança achada como a dele quando ela já foi paga ou devolvida,
 * para mostrar o fim (a senha) em vez de esquecer.
 */
export type CobrancaAchadaNoTotem =
  | { cobrancaId: number; forma: "pix" | "cartao"; modo: "aqui" | "levar"; venceEm: string | null }
  | { cobrancaId: null; forma: null; modo: null; venceEm: null };

export async function acharCobrancaDoTotem(db: Banco, totem: TotemDoAparelho, dados: unknown): Promise<CobrancaAchadaNoTotem> {
  const chave = resumoDaChaveDoCarrinho(validar(esquema, dados).chave);
  return db.transaction().execute(async (trx) => {
    // A mesma trava do "Pagar" (totem-pedido.ts): um "Pagar" desta chave ainda gravando termina antes da resposta.
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`loja_pedido:${chave}`}))`.execute(trx);
    const c = (await sql<{ totem_id: number | null; pagamento: number | null }>`SELECT totem_id, pagamento FROM totem_chave_usada(${chave})`.execute(trx)).rows[0];
    if (c?.totem_id !== totem.id || c.pagamento === null) return { cobrancaId: null, forma: null, modo: null, venceEm: null };
    const l = (
      await sql<{ forma: string; tipo: string; expira_em: Date | null }>`SELECT lp.forma, p.tipo, lp.expira_em FROM loja_pagamento lp
        JOIN loja_pedido o ON o.id = lp.loja_pedido_id JOIN pedido p ON p.id = o.pedido_id WHERE lp.id = ${c.pagamento}`.execute(trx)
    ).rows[0];
    return {
      cobrancaId: c.pagamento,
      forma: l?.forma === "pix" ? "pix" : "cartao",
      modo: l?.tipo === "retirada" ? "levar" : "aqui",
      venceEm: l?.expira_em ? new Date(l.expira_em).toISOString() : null,
    };
  });
}
