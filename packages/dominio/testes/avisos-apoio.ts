/**
 * Avisos no celular prontos para o worker mandar, com as linhas gravadas direto (sem os gatilhos): só para um banco do
 * próprio teste (`comBancoSoDoTeste`).
 */
import { createECDH } from "node:crypto";
import { sql, type Banco } from "@erp/banco";
import { chavesDoWebPush, type ChavesDoWebPush } from "../src/index";
import { aparelhoFalso } from "./servidor-de-push-falso";

/** Chaves do Web Push geradas na hora (nunca as de um servidor). */
export function chavesNovas(): ChavesDoWebPush {
  const e = createECDH("prime256v1");
  e.generateKeys();
  const r = chavesDoWebPush({ ERP_WEB_PUSH_CHAVE_PRIVADA: e.getPrivateKey().toString("base64url").padStart(43, "A"), ERP_WEB_PUSH_CONTATO: "mailto:avisos@exemplo.com" });
  return r.chaves ?? chavesNovas();
}

/** `quantos` pedidos online pagos, sem nada na cozinha (já "pronto" para entrega), cada um com um aparelho a avisar. */
export async function pedidosPagosComAparelho(banco: Banco, quantos: number) {
  const unidade = (await sql<{ id: number }>`SELECT id FROM unidade ORDER BY id LIMIT 1`.execute(banco)).rows[0]!.id;
  await banco.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    for (let id = 900001; id <= 900000 + quantos; id++) {
      const { inscricao: a } = aparelhoFalso();
      await sql`INSERT INTO pedido (id, unidade_id, tipo, canal, aberto_por) OVERRIDING SYSTEM VALUE VALUES (${id}, ${unidade}, 'retirada', 'delivery', 1)`.execute(trx);
      await sql`INSERT INTO loja_pedido (id, pedido_id, chave, receber, bairro_id, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
        OVERRIDING SYSTEM VALUE VALUES (${id}, ${id}, ${`chave-${id}`}, 'entrega', 1, 1000, 0, 0, 1000)`.execute(trx);
      await sql`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, estado, motivo, encerrado_em, id_pagamento, pago_em, valor_pago_centavos, txid, copia_e_cola, expira_em)
        VALUES (${id}, 'pix', 'simulado', 1000, 'pago', 'pago', now(), ${`E${id}`}, now(), 1000, ${`TX${id}`}, 'copia-e-cola', now())`.execute(trx);
      await sql`INSERT INTO loja_aviso_inscricao (id, loja_pedido_id, endpoint, p256dh, auth, endpoint_resumo, etapa_inicial)
        OVERRIDING SYSTEM VALUE VALUES (${id}, ${id}, ${a.endpoint}, ${a.keys.p256dh}, ${a.keys.auth}, sha256(${`x${id}`}::bytea), 'aguardando')`.execute(trx);
    }
  });
}

/** Uma saída nova para o motoboy (usuário 1), que ligou os avisos em `quantos` celulares. */
export async function saidaNovaComAparelhos(banco: Banco, quantos: number) {
  await banco.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`INSERT INTO sessao (id, usuario_id, cargo_ativo, expira_em) VALUES ('sessao-do-teste', 1, 'motoboy', now() + interval '1 hour')`.execute(trx);
    for (let i = 1; i <= quantos; i++) {
      const { inscricao: a } = aparelhoFalso();
      await sql`INSERT INTO equipe_aviso_inscricao (usuario_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo, criada_em)
        VALUES (1, 'sessao-do-teste', ${a.endpoint}, ${a.keys.p256dh}, ${a.keys.auth}, sha256(${`x${i}`}::bytea), now() - interval '1 minute')`.execute(trx);
    }
    await sql`INSERT INTO aviso (unidade_id, para_cargos, para_usuario_id, tipo, texto, expira_em) VALUES (1, '{motoboy}', 1, 'entrega.saida_nova', 'Saída nova.', now() + interval '1 hour')`.execute(trx);
  });
}
