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

/** Uma campanha enviada a `quantos` aparelhos. Quem recebe e quando pode são de outro teste: aqui, sempre pode. */
export async function campanhaComAparelhos(banco: Banco, quantos: number) {
  await sql.raw(`DO $$ DECLARE f record; BEGIN
      FOR f IN SELECT oid, proname FROM pg_proc WHERE proname IN ('clube_ofertas_inscricao_ativa', 'clube_recebe_ofertas', 'clube_chave_ligada', 'clube_campanha_do_dia', 'unidade_aberta_em') LOOP
        EXECUTE format('CREATE OR REPLACE FUNCTION %I(%s) RETURNS boolean LANGUAGE sql STABLE AS %L', f.proname, pg_get_function_arguments(f.oid),
          CASE f.proname WHEN 'clube_chave_ligada' THEN 'SELECT $1 = ''campanhas''' ELSE 'SELECT true' END);
      END LOOP; END $$;
    CREATE OR REPLACE FUNCTION clube_versao_vigente() RETURNS integer LANGUAGE sql VOLATILE AS 'SELECT max(id) FROM clube_regras_versao';`).execute(banco);
  await banco.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`INSERT INTO clube_regras_versao (ligado, desconto_pb, todas_as_categorias, pontos_por_real, horarios) VALUES (true, 500, true, 0, '[1,2,3,4,5,6,7]')`.execute(trx);
    await sql`INSERT INTO clube_campanha (id, unidade_id, titulo, texto, publico, enviar_em, situacao, enviada_em, destinatarios, criada_por)
      OVERRIDING SYSTEM VALUE VALUES (900001, 1, 'Campanha', 'Texto da campanha.', 'todos', now(), 'enviada', now(), 1, 1)`.execute(trx);
    for (let id = 900001; id <= 900000 + quantos; id++) {
      const { inscricao: a } = aparelhoFalso();
      await sql`INSERT INTO clube_ofertas_inscricao (id, conta_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo)
        OVERRIDING SYSTEM VALUE VALUES (${id}, 1, 1, ${a.endpoint}, ${a.keys.p256dh}, ${a.keys.auth}, sha256(${`x${id}`}::bytea))`.execute(trx);
      await sql`INSERT INTO clube_aviso_envio (tipo, campanha_id, inscricao_id, conta_id, descadastro) VALUES ('campanha', 900001, ${id}, 1, md5(${`a${id}`}) || md5(${`b${id}`}))`.execute(trx);
    }
  });
}
