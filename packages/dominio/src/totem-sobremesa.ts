/**
 * A sobremesa no fim do pedido do totem (decisão 0066, adendo de 22/12/2026, H17 a H23; PR T2c; migração 0154; hipóteses H140 a
 * H153 do adendo "T2c, 26/12/2026").
 *
 * No "Pagar" do totem (totem-pedido.ts), com a conta do app conectada e confirmada e no Comer aqui, o que a pessoa marcou "depois
 * de comer" vai na rodada PARA DEPOIS: paga junto, com o preço gravado e o estoque reservado. Na confirmação do Pix, a principal
 * vai para a cozinha e a reserva da sobremesa passa a valer 55 minutos (pedidos.ts, `renovarReservaDaSobremesa`). Daqui ela vai
 * para a cozinha UMA vez, pela passagem de sempre (`enviarRodadaNaTrx`: a reserva vira a baixa, os tickets e a outbox; RC-01),
 * por um de três motivos, gravado na mesma transação (a chave primária de `pedido_rodada_depois_envio`):
 *   - `cliente`: a pessoa tocou "Pode preparar a sobremesa" no app (H20). A loja só grava o pedido (a loja não envia pedido do
 *     totem); o worker manda em até 2 segundos e o app mostra a previsão;
 *   - `prazo`: 45 minutos depois do pagamento, sem o toque (H21), pelo worker;
 *   - `equipe`: alguém com "Lançar pedidos" tocou "Enviar agora" na gestão.
 * Ordem das travas (a da confirmação do Pix e a do cancelamento do pedido pago): a cobrança (loja_pagamento) primeiro, depois o
 * pedido, a rodada, a reserva, o estoque e a outbox. O toque duplo, o prazo e a equipe ao mesmo tempo: um manda, os outros
 * encontram a rodada enviada e não fazem nada. Pedido cancelado (devolução do valor inteiro): a sobremesa não vai.
 * Faltou estoque na hora (raro: a reserva segura o saldo): nada vai, a tentativa fica registrada, o supervisor e a gerência
 * recebem o alerta na primeira vez e a sobremesa continua guardada (o worker tenta de novo uma vez por minuto).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { PARA_A_GERENCIA } from "./caixa-cego";
import { contaDaSessao } from "./cliente-conta";
import { ErroDeRegra } from "./erros";
import { estimarRodadaNoCenario, lerCenario } from "./estimativa";
import { previsaoParaOCliente, type SobremesaNaConta } from "./loja-acompanhar-comum";
import { atorDoTotemTecnico } from "./loja-pagamento";
import { enviarRodadaNaTrx } from "./pedidos";
import { textoDaSenha } from "./pedidos-comum";
import { exigir, type Ator } from "./sessao";
import { SOBREMESA_PRAZO_MINUTOS } from "./totem-pedido-comum";
import { validar } from "./validar";

export type MotivoDaSobremesa = "cliente" | "prazo" | "equipe";
/** O que o envio fez: foi agora; já tinha ido; não vai (não pago, cancelado ou fechado); faltou estoque (continua guardada). */
export type EnvioDaSobremesa = { resultado: "enviada" | "ja_enviada" | "fora" | "falta"; pedidoId: number | null; falta: string | null };

/**
 * Quem recebe o alerta da sobremesa que não foi (a falta rara é do supervisor; decisão do responsável de 25/12/2026). Função (e
 * não constante) para não depender da ordem em que os módulos carregam.
 */
const quemResolveAFalta = () => ["supervisor", ...PARA_A_GERENCIA] as const;

/** O worker tenta de novo a sobremesa que faltou no máximo uma vez por este tempo. */
export const SOBREMESA_TENTA_DE_NOVO_SEGUNDOS = 60;

/**
 * Manda a sobremesa guardada para a cozinha, DENTRO de uma transação (quem chama abre; o envio, o motivo e a baixa ficam juntos).
 * Repetir não faz nada (a rodada já enviada). Faltou estoque: volta ao ponto de retorno (nada da baixa fica), grava a tentativa e,
 * na primeira, o alerta.
 */
export async function enviarSobremesaNaTrx(trx: Banco, rodadaId: number, motivo: MotivoDaSobremesa, por: number | null): Promise<EnvioDaSobremesa> {
  // 1. A cobrança primeiro (a mesma ordem da confirmação do Pix e do cancelamento): os três nunca se cruzam.
  const x = (
    await sql<{ estado: string; pedido_id: number; unidade_id: number }>`
      SELECT lp.estado, o.pedido_id, p.unidade_id FROM pedido_rodada r JOIN loja_pedido o ON o.pedido_id = r.pedido_id
        JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id JOIN pedido p ON p.id = r.pedido_id
      WHERE r.id = ${rodadaId} AND r.para_depois AND o.ponto_de_venda = 'totem' FOR UPDATE OF lp`.execute(trx)
  ).rows[0];
  if (!x) return { resultado: "fora", pedidoId: null, falta: null };
  // Relido depois da trava: quem esperou vê o envio, o cancelamento ou o fechamento que acabou de ser gravado.
  const agora = (
    await sql<{ estado: string; fim: boolean }>`SELECT r.estado, EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = r.pedido_id) AS fim
      FROM pedido_rodada r WHERE r.id = ${rodadaId}`.execute(trx)
  ).rows[0]!;
  if (agora.estado === "enviada") return { resultado: "ja_enviada", pedidoId: x.pedido_id, falta: null };
  if (x.estado !== "pago" || agora.fim) return { resultado: "fora", pedidoId: x.pedido_id, falta: null };
  const ator = await atorDoTotemTecnico(trx, x.unidade_id);
  await sql`SAVEPOINT sobremesa_guardada`.execute(trx);
  try {
    await sql`INSERT INTO pedido_rodada_depois_envio (rodada_id, motivo, por) VALUES (${rodadaId}, ${motivo}, ${por}::int)`.execute(trx);
    await enviarRodadaNaTrx(trx, ator, { pedidoId: x.pedido_id, rodadaId }, null, { sobremesaGuardada: true });
    await sql`RELEASE SAVEPOINT sobremesa_guardada`.execute(trx);
    return { resultado: "enviada", pedidoId: x.pedido_id, falta: null };
  } catch (e) {
    if (!(e instanceof ErroDeRegra)) throw e;
    await sql`ROLLBACK TO SAVEPOINT sobremesa_guardada`.execute(trx);
    const primeira = (await sql`SELECT 1 FROM pedido_rodada_depois_falta WHERE rodada_id = ${rodadaId} LIMIT 1`.execute(trx)).rows.length === 0;
    const texto = e.message.slice(0, 500);
    await sql`INSERT INTO pedido_rodada_depois_falta (rodada_id, motivo) VALUES (${rodadaId}, ${texto})`.execute(trx);
    if (primeira) {
      const senha = (await sql<{ n: number | null }>`SELECT (SELECT s.numero FROM pedido_senha s WHERE s.pedido_id = ${x.pedido_id}) AS n`.execute(trx)).rows[0]!.n;
      await criarAlerta(trx, {
        unidadeId: x.unidade_id,
        paraCargos: quemResolveAFalta(),
        tipo: "totem.sobremesa_falta",
        texto: `A sobremesa guardada do pedido ${x.pedido_id}${senha === null ? "" : ` (senha ${textoDaSenha(senha)})`} não foi para a cozinha: ${texto} Confira o estoque e toque em "Enviar agora" no pedido (ou cancele o pedido, que devolve o valor inteiro).`,
        dados: { pedidoId: x.pedido_id, rodadaId },
      });
    }
    return { resultado: "falta", pedidoId: x.pedido_id, falta: texto };
  }
}

/**
 * O worker (a cada 2 segundos): as sobremesas guardadas que o cliente pediu ou cujo prazo passou, cada uma na sua transação. A que
 * faltou há menos de um minuto espera. No máximo `porVolta` por volta.
 */
export async function enviarSobremesasDevidas(db: Banco, opcoes: { porVolta?: number } = {}): Promise<{ enviadas: number; faltas: number }> {
  const devidas = (
    await sql<{ id: number; motivo: MotivoDaSobremesa }>`
      SELECT r.id, CASE WHEN EXISTS (SELECT 1 FROM pedido_rodada_depois_pedido x WHERE x.rodada_id = r.id) THEN 'cliente' ELSE 'prazo' END AS motivo
      FROM pedido_rodada r JOIN loja_pedido o ON o.pedido_id = r.pedido_id JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
      WHERE r.para_depois AND r.estado <> 'enviada' AND lp.estado = 'pago'
        AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = r.pedido_id)
        AND (EXISTS (SELECT 1 FROM pedido_rodada_depois_pedido x WHERE x.rodada_id = r.id)
             OR lp.pago_em + make_interval(mins => sobremesa_prazo_minutos()) <= clock_timestamp())
        AND NOT EXISTS (SELECT 1 FROM pedido_rodada_depois_falta f WHERE f.rodada_id = r.id
                          AND f.em > clock_timestamp() - make_interval(secs => ${SOBREMESA_TENTA_DE_NOVO_SEGUNDOS}))
      ORDER BY r.id LIMIT ${opcoes.porVolta ?? 20}`.execute(db)
  ).rows;
  let enviadas = 0;
  let faltas = 0;
  for (const d of devidas) {
    const r = await db.transaction().execute((trx) => enviarSobremesaNaTrx(trx, d.id, d.motivo, null));
    if (r.resultado === "enviada") enviadas++;
    if (r.resultado === "falta") faltas++;
  }
  return { enviadas, faltas };
}

// ---------------------------------------------------------------- o app (a conta do cliente)

const esquemaDoPedidoDaConta = z
  .object({ ref: z.number({ error: "Pedido inválido." }).int("Pedido inválido.").positive("Pedido inválido.").max(2_147_483_647, "Pedido inválido.") }, { error: "Pedido inválido." })
  .strict();

/** Quanto o app espera o worker mandar a sobremesa (ele olha a cada 2 s) antes de responder "a cozinha já vai começar". */
export const ESPERA_DO_ENVIO_DA_SOBREMESA_MS = 6_000;

/**
 * A sobremesa de cada pedido do totem da conta (na lista "Seus pedidos" do app): guardada (com a hora em que vai sozinha), pedida
 * (o worker está mandando) ou enviada (com a previsão). Pedido sem sobremesa guardada, cancelado ou não pago: fica de fora. Só a
 * própria conta chama (pelo cookie); só nomes de produto, quantidades e horas.
 */
export async function sobremesasDaConta(db: Banco, contaId: number, refs: readonly number[]): Promise<Map<number, SobremesaNaConta>> {
  const saida = new Map<number, SobremesaNaConta>();
  if (!refs.length) return saida;
  const r = (
    await sql<{ ref: number; rodada_id: number; unidade_id: number; estado: string; pedida: boolean; pago_em: Date; itens: string[] }>`
      SELECT o.id AS ref, r.id AS rodada_id, p.unidade_id, r.estado,
        EXISTS (SELECT 1 FROM pedido_rodada_depois_pedido x WHERE x.rodada_id = r.id) AS pedida, lp.pago_em,
        ARRAY(SELECT i.quantidade || 'x ' || pr.nome FROM pedido_item i JOIN produto pr ON pr.id = i.produto_id
              WHERE i.rodada_id = r.id AND i.removido_em IS NULL ORDER BY i.id) AS itens
      FROM loja_pedido o JOIN pedido p ON p.id = o.pedido_id JOIN pedido_rodada r ON r.pedido_id = o.pedido_id AND r.para_depois
        JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id AND lp.estado = 'pago'
      WHERE o.id = ANY(${[...refs]}::int[]) AND o.conta_id = ${contaId} AND o.ponto_de_venda = 'totem'
        AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id AND f.situacao = 'cancelado')`.execute(db)
  ).rows;
  const enviadas = r.filter((x) => x.estado === "enviada");
  const cenario = enviadas.length ? await lerCenario(db, enviadas[0]!.unidade_id) : null;
  for (const x of r) {
    const vaiAs = new Date(new Date(x.pago_em).getTime() + SOBREMESA_PRAZO_MINUTOS * 60_000).toISOString();
    if (x.estado === "enviada") {
      const e = cenario ? estimarRodadaNoCenario(cenario, x.rodada_id, false) : null;
      saida.set(x.ref, { estado: "enviada", itens: x.itens, vaiAs, previsao: e && !e.pronta ? previsaoParaOCliente(cenario!.agora.getTime(), e.prontoS) : null });
    } else saida.set(x.ref, { estado: x.pedida ? "pedida" : "guardada", itens: x.itens, vaiAs, previsao: null });
  }
  return saida;
}

/**
 * "Pode preparar a sobremesa" (H20), na conta do app: grava o pedido (uma vez; o toque repetido não faz nada) e espera o worker
 * mandar para a cozinha, para mostrar a previsão na hora. A loja nunca envia (o banco também não deixa): quem manda é o worker.
 * Pedido de outra conta, sem sobremesa guardada ou que não é do totem: "não encontrado", igual a inexistente.
 */
export async function pedirSobremesaNaConta(db: Banco, segredo: unknown, dados: unknown, opcoes: { esperaMs?: number } = {}): Promise<SobremesaNaConta> {
  const c = await contaDaSessao(db, segredo);
  if (!c) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
  const { ref } = validar(esquemaDoPedidoDaConta, dados);
  const lerRodada = async () =>
    (
      await sql<{ id: number; estado: string }>`
        SELECT r.id, r.estado FROM loja_pedido o JOIN pedido_rodada r ON r.pedido_id = o.pedido_id AND r.para_depois
        WHERE o.id = ${ref} AND o.conta_id = ${c.contaId} AND o.ponto_de_venda = 'totem'`.execute(db)
    ).rows[0];
  const r = await lerRodada();
  if (!r) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  if (r.estado !== "enviada") {
    try {
      await sql`INSERT INTO pedido_rodada_depois_pedido (rodada_id, conta_id) VALUES (${r.id}, ${c.contaId}) ON CONFLICT (rodada_id) DO NOTHING`.execute(db);
    } catch (e) {
      // O banco recusa (check_violation) o pedido de um pedido que não está pago ou já foi encerrado (cancelado, fechado), e o de
      // uma sobremesa que acabou de ir (o prazo ou a equipe ganharam): esta última é a única que segue.
      if ((e as { code?: string }).code !== "23514") throw e;
      if ((await lerRodada())?.estado !== "enviada") throw new ErroDeRegra("conflito", "Este pedido não está mais aberto. Fale com o atendente.");
    }
    const fim = Date.now() + (opcoes.esperaMs ?? ESPERA_DO_ENVIO_DA_SOBREMESA_MS);
    while ((await lerRodada())?.estado !== "enviada" && Date.now() < fim) await new Promise((ok) => setTimeout(ok, 200));
  }
  const s = (await sobremesasDaConta(db, c.contaId, [ref])).get(ref);
  if (!s) throw new ErroDeRegra("conflito", "Este pedido não está mais aberto. Fale com o atendente.");
  return s;
}

// ---------------------------------------------------------------- a equipe (gestão)

const esquemaEnviarAgora = z
  .object({ pedidoId: z.number({ error: "Pedido não encontrado." }).int("Pedido não encontrado.").positive("Pedido não encontrado.").max(2_147_483_647, "Pedido não encontrado.") }, {
    error: "Pedido em formato inválido.",
  })
  .strict();

/**
 * "Enviar agora" (gestão, quem lança pedidos): a sobremesa guardada do pedido do totem vai para a cozinha já (o cliente pediu ao
 * atendente, ou a mesa terminou). O toque repetido devolve "já foi". Faltou estoque: recusa, com o porquê (a sobremesa continua
 * guardada; o alerta sai na primeira falta).
 */
export async function enviarSobremesaAgora(db: Banco, ator: Ator | null, dados: unknown): Promise<{ pedidoId: number; repetido: boolean }> {
  const quem = await exigir(db, ator, "pedidos.lancar", { tipo: "pedido" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const { pedidoId } = validar(esquemaEnviarAgora, dados);
  const r = (
    await sql<{ id: number }>`SELECT r.id FROM pedido_rodada r JOIN pedido p ON p.id = r.pedido_id WHERE r.pedido_id = ${pedidoId} AND r.para_depois AND p.unidade_id = ${quem.unidadeId}`.execute(db)
  ).rows[0];
  if (!r) throw new ErroDeRegra("nao_encontrado", "Este pedido não tem sobremesa guardada.");
  const feito = await db.transaction().execute(async (trx) => {
    const x = await enviarSobremesaNaTrx(trx, r.id, "equipe", quem.usuarioId);
    if (x.resultado === "enviada")
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "pedidos.lancar",
        resultado: "permitido",
        alvoTipo: "pedido_rodada",
        alvoId: r.id,
        detalhes: { operacao: "enviar_sobremesa_guardada", pedidoId },
        ip: quem.ip,
      });
    return x;
  });
  if (feito.resultado === "falta") throw new ErroDeRegra("conflito", `Não deu para enviar a sobremesa: ${feito.falta ?? "faltou estoque."}`);
  if (feito.resultado === "fora") throw new ErroDeRegra("conflito", "Este pedido não está pago ou já foi encerrado: a sobremesa não vai para a cozinha.");
  return { pedidoId, repetido: feito.resultado === "ja_enviada" };
}

/** O que a gestão mostra da sobremesa guardada de um pedido (nulo: sem sobremesa guardada ou já enviada). */
export type SobremesaGuardadaNoPedido = { rodadaId: number; vaiAs: string | null; pedida: boolean; faltou: boolean; itens: string[] };

export async function sobremesaGuardadaDoPedido(db: Banco, pedidoId: number): Promise<SobremesaGuardadaNoPedido | null> {
  const x = (
    await sql<{ id: number; pago_em: Date | null; pedida: boolean; faltou: boolean; itens: string[] }>`
      SELECT r.id, (SELECT lp.pago_em FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.pedido_id = r.pedido_id AND lp.estado = 'pago') AS pago_em,
        EXISTS (SELECT 1 FROM pedido_rodada_depois_pedido x WHERE x.rodada_id = r.id) AS pedida,
        EXISTS (SELECT 1 FROM pedido_rodada_depois_falta x WHERE x.rodada_id = r.id) AS faltou,
        ARRAY(SELECT i.quantidade || 'x ' || pr.nome FROM pedido_item i JOIN produto pr ON pr.id = i.produto_id
              WHERE i.rodada_id = r.id AND i.removido_em IS NULL ORDER BY i.id) AS itens
      FROM pedido_rodada r WHERE r.pedido_id = ${pedidoId} AND r.para_depois AND r.estado <> 'enviada'`.execute(db)
  ).rows[0];
  if (!x) return null;
  return {
    rodadaId: x.id,
    vaiAs: x.pago_em ? new Date(new Date(x.pago_em).getTime() + SOBREMESA_PRAZO_MINUTOS * 60_000).toISOString() : null,
    pedida: x.pedida,
    faltou: x.faltou,
    itens: x.itens,
  };
}
