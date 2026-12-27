/**
 * O Pix do totem pago e ainda sem confirmação (decisão 0066, "Para o T3a, da faxina", item 2; hipóteses H270 a H274;
 * migração 0167).
 *
 * Enquanto o Pix do totem não é confirmado, o totem fica preso na tela do Pix, de propósito, para não cobrar duas vezes. Quando o
 * provedor JÁ disse que foi pago (o aviso autenticado ou a consulta da conferência) e a confirmação não terminou (a transação
 * falhou e vai ser tentada de novo), o cliente fica esperando na frente do totem. Aqui:
 *   - marcarPagoVistoNoTotem: grava o fato "o provedor disse pago e a confirmação falhou" (uma linha por cobrança, a primeira
 *     vez), FORA da transação desfeita (tratarPagamentoPix chama quando a confirmação dá erro). O caminho normal não grava nada;
 *   - avisarPagoSemConfirmacaoNoTotem (worker, junto da conferência, a cada 30 s): a cobrança que o provedor disse paga há mais
 *     de 2 minutos (H270) e continua aberta vira UM aviso urgente para a equipe da unidade (atendente e supervisor, H271), com
 *     o nome do totem e a hora, sem valor nem dado pessoal (H272). Uma vez por cobrança, mesmo com dois workers e a
 *     conferência ao mesmo tempo (a linha do fato é travada e marcada com o aviso na mesma transação). O aviso some sozinho
 *     (resolvido pelo sistema, central de alertas) quando a cobrança sai de aberta (H273).
 * Nada é liberado, confirmado nem cobrado por aqui: é só aviso. Só o Pix: o cartão presencial do totem tem os avisos dele
 * (PR 633) (H274).
 */
import { sql, type Banco } from "@erp/banco";
import { criarAlerta } from "./avisos";
import type { Cargo } from "./permissoes";

/** H270: quanto tempo depois de o provedor dizer "pago" sem a confirmação a equipe é avisada. */
export const MINUTOS_DO_PAGO_SEM_CONFIRMACAO = 2;
/** H271: quem recebe o aviso: quem está no salão e no caixa da unidade (a equipe que fala com o cliente no totem). */
export const PARA_O_PAGO_SEM_CONFIRMACAO: readonly Cargo[] = ["atendente", "supervisor"];
export const TIPO_DO_PAGO_SEM_CONFIRMACAO = "totem.pago_sem_confirmacao";
/** O aviso fica até 2 horas na caixa de quem ainda não o recebeu (resolvido antes, some sozinho). */
const AVISO_VALE_MINUTOS = 120;
/** Por volta da vigia, no máximo (as outras ficam para a volta seguinte). */
const POR_VOLTA = 50;

/**
 * O provedor disse que este pagamento foi pago: se for de uma cobrança Pix do totem ainda aberta, grava o fato (a primeira vez;
 * repetir não muda nada). Não trava a cobrança (só a chave estrangeira, em modo compartilhado) e nunca falha a confirmação: um
 * erro aqui é registrado no log e a confirmação segue.
 */
export async function marcarPagoVistoNoTotem(db: Banco, provedorNome: string, txid: string | null | undefined, origem: "aviso" | "conferencia"): Promise<void> {
  if (!txid) return;
  try {
    await sql`INSERT INTO totem_pago_visto (loja_pagamento_id, origem)
      SELECT lp.id, ${origem} FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
      WHERE lp.txid = ${txid} AND lp.provedor = ${provedorNome} AND lp.forma = 'pix' AND o.ponto_de_venda = 'totem' 
      ON CONFLICT (loja_pagamento_id) DO NOTHING`.execute(db);
  } catch (e) {
    console.error(JSON.stringify({ nivel: "erro", mensagem: "totem: não gravou o Pix pago visto (a confirmação segue)", erro: (e as Error)?.message }));
  }
}

/** A hora para o texto, no fuso da unidade (ex.: "14:05"). */
const horaNaLoja = (d: Date, fuso: string) => d.toLocaleTimeString("pt-BR", { timeZone: fuso, hour: "2-digit", minute: "2-digit" });

/**
 * A vigia (worker): um aviso por cobrança Pix do totem que o provedor disse paga há mais de `minutos` e que continua aberta.
 * Cada uma na sua transação: trava a linha do fato (e, em modo compartilhado, a cobrança: se a confirmação estiver no meio,
 * espera ela terminar e confere de novo), cria o aviso e marca a linha. Devolve quantos avisos saíram.
 */
export async function avisarPagoSemConfirmacaoNoTotem(db: Banco, opcoes: { minutos?: number } = {}): Promise<{ avisos: number }> {
  const minutos = opcoes.minutos ?? MINUTOS_DO_PAGO_SEM_CONFIRMACAO;
  const candidatas = (
    await sql<{ id: number }>`
      SELECT v.loja_pagamento_id AS id FROM totem_pago_visto v JOIN loja_pagamento lp ON lp.id = v.loja_pagamento_id
      WHERE v.aviso_id IS NULL AND lp.estado IN ('criando', 'aguardando') AND v.visto_em < now() - make_interval(mins => ${minutos})
      ORDER BY v.visto_em LIMIT ${POR_VOLTA}`.execute(db)
  ).rows;
  let avisos = 0;
  for (const c of candidatas) {
    const saiu = await db.transaction().execute(async (trx) => {
      const x = (
        await sql<{ visto_em: Date; unidade_id: number; fuso: string; totem: string; totem_id: number; pedido_id: number }>`
          SELECT v.visto_em, p.unidade_id, u.fuso_horario AS fuso, t.nome AS totem, t.id AS totem_id, o.pedido_id
          FROM totem_pago_visto v
          JOIN loja_pagamento lp ON lp.id = v.loja_pagamento_id
          JOIN loja_pedido o ON o.id = lp.loja_pedido_id
          JOIN pedido p ON p.id = o.pedido_id
          JOIN unidade u ON u.id = p.unidade_id
          JOIN totem t ON t.id = o.totem_id
          WHERE v.loja_pagamento_id = ${c.id} AND v.aviso_id IS NULL AND lp.estado IN ('criando', 'aguardando')
            AND v.visto_em < now() - make_interval(mins => ${minutos})
          FOR UPDATE OF v FOR SHARE OF lp`.execute(trx)
      ).rows[0];
      if (!x) return false;
      const avisoId = await criarAlerta(trx, {
        unidadeId: x.unidade_id,
        paraCargos: PARA_O_PAGO_SEM_CONFIRMACAO,
        tipo: TIPO_DO_PAGO_SEM_CONFIRMACAO,
        prioridade: "urgente",
        validadeMinutos: AVISO_VALE_MINUTOS,
        texto: `${x.totem}: o banco avisou às ${horaNaLoja(new Date(x.visto_em), x.fuso)} que o Pix foi pago, mas o sistema ainda não confirmou. O cliente está esperando no totem. Não cobre de novo: chame a gerência para conferir. Quando confirmar, o pedido vai sozinho para a cozinha.`,
        dados: { lojaPagamentoId: c.id, totemId: x.totem_id, pedidoId: x.pedido_id },
      });
      await sql`UPDATE totem_pago_visto SET aviso_id = ${avisoId}::bigint WHERE loja_pagamento_id = ${c.id}`.execute(trx);
      return true;
    });
    if (saiu) avisos++;
  }
  return { avisos };
}
