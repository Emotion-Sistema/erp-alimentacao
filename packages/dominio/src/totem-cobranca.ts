/**
 * O totem acha a própria cobrança pela chave do "Pagar" (faxina, defeito 11): a resposta se perdeu (rede, totem reiniciado) e a
 * tela não ficou sabendo o número dela. Com o número, o totem a cancela antes de atender o próximo cliente. Só lê; a chave
 * de outro totem, ou de um pedido da loja online, responde como a que não existe. `forma` (Totem T5-2c, H300): pix ou cartao, para o
 * totem cancelar pela rota certa (o cartão pergunta à maquininha; nunca pelo cancelar do Pix).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { validar } from "./validar";
import { resumoDaChaveDoCarrinho } from "./loja-pagamento";
import type { TotemDoAparelho } from "./totens-comum";

const CHAVE_INVALIDA = "Pedido não encontrado neste totem.";
const esquema = z.object({ chave: z.string({ error: CHAVE_INVALIDA }).min(20, CHAVE_INVALIDA).max(200, CHAVE_INVALIDA) }, { error: CHAVE_INVALIDA }).strict();

export type CobrancaAchadaNoTotem = { cobrancaId: number; forma: "pix" | "cartao" } | { cobrancaId: null; forma: null };

export async function acharCobrancaDoTotem(db: Banco, totem: TotemDoAparelho, dados: unknown): Promise<CobrancaAchadaNoTotem> {
  const chave = resumoDaChaveDoCarrinho(validar(esquema, dados).chave);
  return db.transaction().execute(async (trx) => {
    // A mesma trava do "Pagar" (totem-pedido.ts): um "Pagar" desta chave ainda gravando termina antes da resposta.
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`loja_pedido:${chave}`}))`.execute(trx);
    const c = (await sql<{ totem_id: number | null; pagamento: number | null }>`SELECT totem_id, pagamento FROM totem_chave_usada(${chave})`.execute(trx)).rows[0];
    if (c?.totem_id !== totem.id || c.pagamento === null) return { cobrancaId: null, forma: null };
    const forma = (await sql<{ forma: string }>`SELECT forma FROM loja_pagamento WHERE id = ${c.pagamento}`.execute(trx)).rows[0]?.forma;
    return { cobrancaId: c.pagamento, forma: forma === "pix" ? "pix" : "cartao" };
  });
}
