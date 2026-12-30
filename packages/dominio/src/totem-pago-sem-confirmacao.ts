/**
 * O Pix do totem pago e ainda sem confirmação (decisão 0066, "Para o T3a, da faxina", item 2; hipóteses H270 a H274;
 * migração 0167).
 *
 * Enquanto o Pix do totem não é confirmado, o totem fica preso na tela do Pix, de propósito, para não cobrar duas vezes. Quando o
 * provedor JÁ disse que foi pago e a confirmação não terminou (deu erro e vai ser tentada de novo, ou está presa numa trava), o
 * cliente fica esperando na frente do totem. Aqui:
 *   - marcarPagoVistoNoTotem: grava o fato "o provedor disse pago" (uma linha por cobrança, a primeira vez), numa instrução
 *     curta e fora da transação da confirmação, sem travar a cobrança. A conferência do worker grava logo que o provedor
 *     responde "paga", ANTES de confirmar (se a confirmação ficar presa, o fato já está lá); o aviso autenticado do provedor
 *     grava só quando a confirmação dá erro (o caminho que confirma na hora fica igual ao de antes);
 *   - avisarPagoSemConfirmacaoNoTotem (worker, num ciclo próprio, a cada 30 s): a cobrança que o provedor disse paga há mais de
 *     2 minutos (H270) e que ainda não ficou paga nem foi para devolver vira UM aviso urgente para o atendente e o supervisor da
 *     unidade (H271), com o nome do totem e a hora do pagamento, sem valor nem dado pessoal (H272). Uma vez por cobrança, mesmo
 *     com dois workers e a conferência ao mesmo tempo. A confirmação em andamento é esperada um pouco (ESPERA_DA_CONFIRMACAO_MS):
 *     se termina, a vigia confere de novo; se continua presa, o aviso sai. O aviso some sozinho (resolvido pelo sistema, central
 *     de alertas) quando a cobrança fica paga ou vai para devolver (H273).
 * Nada é liberado, confirmado nem cobrado por aqui: é só aviso. Só o Pix: o cartão presencial do totem tem os avisos dele
 * (PR 633) (H274).
 */
import { sql, type Banco } from "@erp/banco";
import { criarAlerta } from "./avisos";
import { PARA_A_GERENCIA } from "./caixa-cego";
import { reais } from "./caixa-comum";
import type { Cargo } from "./permissoes";

/** H270: quanto tempo depois de o provedor dizer "pago" sem a confirmação a equipe é avisada. */
export const MINUTOS_DO_PAGO_SEM_CONFIRMACAO = 2;
/**
 * Revisão do PR 719 (N3, pendência da 0057): o Pix do totem que o banco disse pago continua sem confirmar este tempo depois do
 * fato (o salão já foi avisado aos 2 minutos): a gerência também é avisada, uma vez por cobrança. Hipótese reversível.
 */
export const MINUTOS_DO_PAGO_SEM_CONFIRMACAO_PARA_A_GERENCIA = 30;
export const TIPO_DO_PAGO_SEM_CONFIRMACAO_PARA_A_GERENCIA = "totem.pago_sem_confirmacao_gerencia";
/** H271: quem recebe o aviso: o atendente e o supervisor da unidade (quem fala com o cliente no salão). */
export const PARA_O_PAGO_SEM_CONFIRMACAO: readonly Cargo[] = ["atendente", "supervisor"];
export const TIPO_DO_PAGO_SEM_CONFIRMACAO = "totem.pago_sem_confirmacao";
/** Os estados em que a cobrança já está resolvida: paga, ou com o dinheiro indo de volta. Cancelar ou vencer NÃO resolve. */
export const ESTADOS_QUE_RESOLVEM_O_PAGO_SEM_CONFIRMACAO = ["pago", "estorno_pendente", "estornado"] as const;
/**
 * Quanto a vigia espera uma confirmação em andamento (a trava da cobrança). Terminou nesse tempo: a vigia confere de novo
 * (paga, nada de aviso). Passou: a confirmação está presa, e o aviso sai.
 */
export const ESPERA_DA_CONFIRMACAO_MS = 2_000;
/** O aviso fica até 2 horas na caixa de quem ainda não o recebeu (resolvido antes, some sozinho). */
const AVISO_VALE_MINUTOS = 120;
/** Por volta da vigia, no máximo (as outras ficam para a volta seguinte). */
const POR_VOLTA = 50;

const finais = sql.join(ESTADOS_QUE_RESOLVEM_O_PAGO_SEM_CONFIRMACAO.map((e) => sql.lit(e)));

/**
 * O provedor disse que este pagamento foi pago: se for de uma cobrança Pix do totem ainda aberta, grava o fato (a primeira vez;
 * repetir não muda nada), com a hora do pagamento quando o provedor a deu. Uma instrução, fora da transação da confirmação e sem
 * travar a cobrança. Nunca falha quem chama: um erro aqui vai só para o log.
 */
export async function marcarPagoVistoNoTotem(
  db: Banco,
  provedorNome: string,
  txid: unknown,
  origem: "aviso" | "conferencia",
  pagoEm: unknown = null,
): Promise<void> {
  if (typeof txid !== "string" || !txid) return;
  const quando = pagoEm instanceof Date && !Number.isNaN(pagoEm.getTime()) ? pagoEm : null;
  try {
    await sql`INSERT INTO totem_pago_visto (loja_pagamento_id, pago_em, origem)
      SELECT lp.id, ${quando}::timestamptz, ${origem} FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
      WHERE lp.txid = ${txid} AND lp.provedor = ${provedorNome} AND lp.forma = 'pix' AND o.ponto_de_venda = 'totem' AND lp.estado IN ('criando', 'aguardando')
      ON CONFLICT (loja_pagamento_id) DO NOTHING`.execute(db);
  } catch (e) {
    console.error(JSON.stringify({ nivel: "erro", mensagem: "totem: não gravou o Pix pago visto (a confirmação segue)", erro: (e as Error)?.message }));
  }
}

/** A hora para o texto, no fuso da unidade (ex.: "14:05"). */
const horaNaLoja = (d: Date, fuso: string) => d.toLocaleTimeString("pt-BR", { timeZone: fuso, hour: "2-digit", minute: "2-digit" });

/** O texto do aviso (H272): o nome do totem e a hora do pagamento (ou, sem ela, a hora em que o banco avisou). */
export function textoDoPagoSemConfirmacao(totem: string, pagoEm: Date | null, vistoEm: Date, fuso: string): string {
  const quando = pagoEm ? `o Pix foi pago às ${horaNaLoja(pagoEm, fuso)}` : `o banco avisou às ${horaNaLoja(vistoEm, fuso)} que o Pix foi pago`;
  return `${totem}: ${quando}, mas o sistema ainda não confirmou. O cliente está esperando no totem. Não cobre de novo: chame a gerência para conferir. Se confirmar nos próximos minutos, o pedido vai sozinho para a cozinha; senão, o valor volta ao cliente.`;
}

/** Uma cobrança: trava o fato, espera um pouco a confirmação em andamento e, se a cobrança continua sem resolver, avisa. */
async function avisarUma(db: Banco, id: number, minutos: number): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    // O fato, travado: duas vigias juntas passam uma de cada vez; a segunda vê o aviso já marcado e não repete.
    const v = (
      await sql<{ visto_em: Date; pago_em: Date | null }>`
        SELECT visto_em, pago_em FROM totem_pago_visto
        WHERE loja_pagamento_id = ${id} AND aviso_id IS NULL AND visto_em < now() - make_interval(mins => ${minutos})
        FOR UPDATE`.execute(trx)
    ).rows[0];
    if (!v) return false;
    // A cobrança, em modo compartilhado, com espera curta: a confirmação em andamento (que a trava para mudar) termina e a vigia lê o
    // estado novo; a que está presa passa da espera, e a vigia lê o estado sem travar (continua aberta: o aviso sai).
    let estado: string | undefined;
    const antes = (await sql<{ v: string }>`SELECT current_setting('lock_timeout') AS v`.execute(trx)).rows[0]!.v;
    await sql`SAVEPOINT espera_da_confirmacao`.execute(trx);
    try {
      await sql`SELECT set_config('lock_timeout', ${`${ESPERA_DA_CONFIRMACAO_MS}ms`}, true)`.execute(trx);
      estado = (await sql<{ estado: string }>`SELECT estado FROM loja_pagamento WHERE id = ${id} FOR SHARE`.execute(trx)).rows[0]?.estado;
      await sql`RELEASE SAVEPOINT espera_da_confirmacao`.execute(trx);
    } catch (e) {
      if ((e as { code?: string }).code !== "55P03") throw e;
      await sql`ROLLBACK TO SAVEPOINT espera_da_confirmacao`.execute(trx);
      estado = (await sql<{ estado: string }>`SELECT estado FROM loja_pagamento WHERE id = ${id}`.execute(trx)).rows[0]?.estado;
    }
    await sql`SELECT set_config('lock_timeout', ${antes}, true)`.execute(trx);
    if (!estado || (ESTADOS_QUE_RESOLVEM_O_PAGO_SEM_CONFIRMACAO as readonly string[]).includes(estado)) return false;
    const x = (
      await sql<{ unidade_id: number; fuso: string; totem: string; totem_id: number; pedido_id: number }>`
        SELECT p.unidade_id, u.fuso_horario AS fuso, t.nome AS totem, t.id AS totem_id, o.pedido_id
        FROM loja_pagamento lp
        JOIN loja_pedido o ON o.id = lp.loja_pedido_id
        JOIN pedido p ON p.id = o.pedido_id
        JOIN unidade u ON u.id = p.unidade_id
        JOIN totem t ON t.id = o.totem_id
        WHERE lp.id = ${id}`.execute(trx)
    ).rows[0];
    if (!x) return false;
    const avisoId = await criarAlerta(trx, {
      unidadeId: x.unidade_id,
      paraCargos: PARA_O_PAGO_SEM_CONFIRMACAO,
      tipo: TIPO_DO_PAGO_SEM_CONFIRMACAO,
      prioridade: "urgente",
      validadeMinutos: AVISO_VALE_MINUTOS,
      texto: textoDoPagoSemConfirmacao(x.totem, v.pago_em ? new Date(v.pago_em) : null, new Date(v.visto_em), x.fuso),
      dados: { lojaPagamentoId: id, totemId: x.totem_id, pedidoId: x.pedido_id },
    });
    await sql`UPDATE totem_pago_visto SET aviso_id = ${avisoId}::bigint WHERE loja_pagamento_id = ${id}`.execute(trx);
    return true;
  });
}

/**
 * A vigia (worker, ciclo próprio): um aviso por cobrança Pix do totem que o provedor disse paga há mais de `minutos` e que ainda
 * não ficou paga nem foi para devolver. Cada cobrança na sua transação; o erro de uma não segura as outras (vai para o log e
 * conta em `falhas`). Só o último dia: o fato mais velho sem aviso não chama mais ninguém (e o índice não acumula leitura).
 */
export async function avisarPagoSemConfirmacaoNoTotem(
  db: Banco,
  opcoes: { minutos?: number; minutosParaAGerencia?: number } = {},
): Promise<{ avisos: number; falhas: number; gerencia: number }> {
  const minutos = opcoes.minutos ?? MINUTOS_DO_PAGO_SEM_CONFIRMACAO;
  const candidatas = (
    await sql<{ id: number }>`
      SELECT v.loja_pagamento_id AS id FROM totem_pago_visto v JOIN loja_pagamento lp ON lp.id = v.loja_pagamento_id
      WHERE v.aviso_id IS NULL AND v.visto_em > now() - interval '1 day' AND v.visto_em < now() - make_interval(mins => ${minutos})
        AND lp.estado NOT IN (${finais})
      ORDER BY v.visto_em LIMIT ${POR_VOLTA}`.execute(db)
  ).rows;
  const r = { avisos: 0, falhas: 0, gerencia: 0 };
  for (const c of candidatas) {
    try {
      if (await avisarUma(db, c.id, minutos)) r.avisos++;
    } catch (e) {
      r.falhas++;
      console.error(JSON.stringify({ nivel: "erro", mensagem: "totem: falha no aviso do Pix pago sem confirmação", lojaPagamentoId: c.id, erro: ((e as Error)?.message ?? String(e)).slice(0, 300) }));
    }
  }
  // A gerência (N3): o salão já foi avisado e a cobrança continua sem resolver bem depois do fato. Uma vez por cobrança.
  const daGerencia = opcoes.minutosParaAGerencia ?? MINUTOS_DO_PAGO_SEM_CONFIRMACAO_PARA_A_GERENCIA;
  const paraAGerencia = (
    await sql<{ id: number }>`
      SELECT v.loja_pagamento_id AS id FROM totem_pago_visto v JOIN loja_pagamento lp ON lp.id = v.loja_pagamento_id
      WHERE v.aviso_id IS NOT NULL AND v.visto_em > now() - interval '1 day' AND v.visto_em < now() - make_interval(mins => ${daGerencia})
        AND lp.estado NOT IN (${finais})
        AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = ${TIPO_DO_PAGO_SEM_CONFIRMACAO_PARA_A_GERENCIA} AND a.dados ->> 'lojaPagamentoId' = v.loja_pagamento_id::text)
      ORDER BY v.visto_em LIMIT ${POR_VOLTA}`.execute(db)
  ).rows;
  for (const c of paraAGerencia) {
    try {
      if (await avisarAGerencia(db, c.id, daGerencia)) r.gerencia++;
    } catch (e) {
      r.falhas++;
      console.error(JSON.stringify({ nivel: "erro", mensagem: "totem: falha no aviso à gerência do Pix pago sem confirmação", lojaPagamentoId: c.id, erro: ((e as Error)?.message ?? String(e)).slice(0, 300) }));
    }
  }
  return r;
}

/**
 * O aviso à gerência de UMA cobrança (N3): o fato travado (duas vigias passam uma de cada vez; a segunda já vê o aviso dado), a
 * cobrança ainda sem resolver. Sem dado do cliente: o totem, a hora, o valor e o número do pedido.
 */
async function avisarAGerencia(db: Banco, id: number, minutos: number): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    const v = (
      await sql<{ visto_em: Date; pago_em: Date | null }>`
        SELECT visto_em, pago_em FROM totem_pago_visto
        WHERE loja_pagamento_id = ${id} AND aviso_id IS NOT NULL AND visto_em < now() - make_interval(mins => ${minutos})
        FOR UPDATE`.execute(trx)
    ).rows[0];
    if (!v) return false;
    const ja = (
      await sql`SELECT 1 FROM aviso WHERE tipo = ${TIPO_DO_PAGO_SEM_CONFIRMACAO_PARA_A_GERENCIA} AND dados ->> 'lojaPagamentoId' = ${String(id)} LIMIT 1`.execute(trx)
    ).rows.length;
    if (ja) return false;
    const x = (
      await sql<{ estado: string; valor: number; unidade_id: number; fuso: string; totem: string; totem_id: number; pedido_id: number; cancelado: boolean }>`
        SELECT lp.estado, lp.valor_centavos AS valor, p.unidade_id, u.fuso_horario AS fuso, t.nome AS totem, t.id AS totem_id, o.pedido_id,
          EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id AND f.situacao = 'cancelado') AS cancelado
        FROM loja_pagamento lp
        JOIN loja_pedido o ON o.id = lp.loja_pedido_id
        JOIN pedido p ON p.id = o.pedido_id
        JOIN unidade u ON u.id = p.unidade_id
        JOIN totem t ON t.id = o.totem_id
        WHERE lp.id = ${id}`.execute(trx)
    ).rows[0];
    if (!x || (ESTADOS_QUE_RESOLVEM_O_PAGO_SEM_CONFIRMACAO as readonly string[]).includes(x.estado)) return false;
    const quando = v.pago_em ? `o Pix de ${reais(x.valor)} foi pago às ${horaNaLoja(new Date(v.pago_em), x.fuso)}` : `o banco avisou às ${horaNaLoja(new Date(v.visto_em), x.fuso)} que o Pix de ${reais(x.valor)} foi pago`;
    await criarAlerta(trx, {
      unidadeId: x.unidade_id,
      paraCargos: PARA_A_GERENCIA,
      tipo: TIPO_DO_PAGO_SEM_CONFIRMACAO_PARA_A_GERENCIA,
      prioridade: "urgente",
      texto: `Pix do totem sem confirmação: no ${x.totem}, ${quando} (pedido do totem ${x.pedido_id}), e o sistema ainda não confirmou depois de ${minutos} minutos. O salão já foi avisado para não cobrar de novo, e o pedido não foi para a cozinha. ${
        // A frase pelo estado do pedido (revisão do PR 753, L3): "cancelado" só quando ele já foi cancelado.
        x.cancelado ? "O pedido foi cancelado." : "O pedido não vai mais para a cozinha; se o banco confirmar, o valor volta ao cliente."
      } Confira no banco: se foi pago, veja em Devoluções online se já voltou; se não, devolva pelo banco.`,
      dados: { lojaPagamentoId: id, totemId: x.totem_id, pedidoId: x.pedido_id, valorCentavos: x.valor },
    });
    return true;
  });
}
