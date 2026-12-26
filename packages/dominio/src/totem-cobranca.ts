/**
 * O totem acha a própria cobrança pela chave do "Pagar" (faxina, defeito 11): a resposta se perdeu (rede, totem reiniciado) e a
 * tela não ficou sabendo o número dela. Com o número, o totem a cancela antes de atender o próximo cliente. Só lê; a chave
 * de outro totem, ou de um pedido da loja online, responde como a que não existe.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { validar } from "./loja-online-esquemas";
import { resumoDaChaveDoCarrinho } from "./loja-pagamento";
import type { TotemDoAparelho } from "./totens-comum";

const CHAVE_INVALIDA = "Pedido não encontrado neste totem.";
const esquema = z.object({ chave: z.string({ error: CHAVE_INVALIDA }).min(20, CHAVE_INVALIDA).max(200, CHAVE_INVALIDA) }, { error: CHAVE_INVALIDA }).strict();

export async function acharCobrancaDoTotem(db: Banco, totem: TotemDoAparelho, dados: unknown): Promise<{ cobrancaId: number | null }> {
  const chave = resumoDaChaveDoCarrinho(validar(esquema, dados).chave);
  return db.transaction().execute(async (trx) => {
    // A mesma trava do "Pagar" (totem-pedido.ts): um "Pagar" desta chave ainda gravando termina antes da resposta.
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`loja_pedido:${chave}`}))`.execute(trx);
    const c = (await sql<{ totem_id: number | null; pagamento: number | null }>`SELECT totem_id, pagamento FROM totem_chave_usada(${chave})`.execute(trx)).rows[0];
    return { cobrancaId: c?.totem_id === totem.id ? c.pagamento : null };
  });
}
