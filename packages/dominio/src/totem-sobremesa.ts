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
 * Faltou estoque na hora (raro: a reserva segura o saldo): nada vai; a primeira falta fica registrada e o supervisor e a gerência
 * recebem o alerta; o worker tenta de novo uma vez por minuto por 10 minutos e então desiste (registra e avisa de novo). A
 * sobremesa fica esperando a equipe: "Enviar agora" depois de repor, ou "A sobremesa acabou: encerrar" (sem ir para a cozinha; a
 * reserva é solta, o pedido pode fechar e a parte dela é devolvida à mão, porque a devolução parcial automática não existe:
 * 0058, H4). Depois de encerrada, nada a envia.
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
import { CARGOS, pode } from "./permissoes";
import { reais } from "./caixa-comum";
import { fecharPedidoNaTransacao } from "./caixa-conta";
import { entreguePeloAtendente } from "./retiradas";
import { exigir, type Ator } from "./sessao";
import { SOBREMESA_PRAZO_MINUTOS } from "./totem-pedido-comum";
import { validar } from "./validar";

export type MotivoDaSobremesa = "cliente" | "prazo" | "equipe";
/**
 * O que o envio fez: foi agora; já tinha ido; não vai (não pago, cancelado, fechado ou encerrado pela equipe); faltou estoque
 * (continua guardada).
 */
export type EnvioDaSobremesa = { resultado: "enviada" | "ja_enviada" | "fora" | "falta"; pedidoId: number | null; falta: string | null };

/**
 * Quem recebe o alerta da sobremesa que não foi (a falta rara é do supervisor; decisão do responsável de 25/12/2026). Função (e
 * não constante) para não depender da ordem em que os módulos carregam.
 */
const quemResolveAFalta = () => ["supervisor", ...PARA_A_GERENCIA] as const;
/** Quem devolve à mão a parte da sobremesa encerrada (quem cuida das devoluções online). */
const quemDevolve = () => CARGOS.filter((c) => pode(c, "pagamento_online.devolver"));

/** Depois da primeira falta, o worker tenta de novo uma vez por este tempo... */
export const SOBREMESA_TENTA_DE_NOVO_SEGUNDOS = 60;
/** ... por no máximo este tempo; depois desiste (registra e avisa) e a sobremesa fica esperando a equipe. */
export const SOBREMESA_TENTA_POR_MINUTOS = 10;

/**
 * O motivo da falta para a sobremesa guardada (revisão do PR 611, L2): sem o que vale só para a comanda do atendente ("tire o
 * item da rodada", "o supervisor libera com a senha": o pedido do totem nunca vai sem saldo).
 */
export function textoDaFaltaDaSobremesa(mensagem: string): string {
  const t = mensagem
    .replace(/^Não dá para enviar: /, "")
    .replace(/ ?Tire o item da rodada\.?/g, "")
    .replace(/ ?O supervisor ou o gerente pode liberar com a senha\.?/g, "")
    .trim();
  return (t.charAt(0).toUpperCase() + t.slice(1)).slice(0, 400) || "Faltou estoque.";
}

type CobrancaDaSobremesa = { cobranca: string; pedido_id: number; unidade_id: number };

/**
 * Trava a cobrança e depois o pedido (a ordem da confirmação do Pix e do cancelamento: os três nunca se cruzam) e relê a rodada
 * depois das travas: quem esperou vê o envio, o encerramento, o cancelamento ou o fechamento que acabou de ser gravado.
 */
async function travarASobremesa(trx: Banco, rodadaId: number) {
  const x = (
    await sql<CobrancaDaSobremesa>`
      SELECT lp.estado AS cobranca, o.pedido_id, p.unidade_id FROM pedido_rodada r JOIN loja_pedido o ON o.pedido_id = r.pedido_id
        JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id JOIN pedido p ON p.id = r.pedido_id
      WHERE r.id = ${rodadaId} AND r.para_depois AND o.ponto_de_venda = 'totem' FOR UPDATE OF lp`.execute(trx)
  ).rows[0];
  if (!x) return null;
  await sql`SELECT id FROM pedido WHERE id = ${x.pedido_id} FOR UPDATE`.execute(trx);
  const agora = (
    await sql<{ estado: string; fim: boolean; encerrada: boolean; faltou: boolean; desistiu: boolean }>`
      SELECT r.estado, EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = r.pedido_id) AS fim,
        EXISTS (SELECT 1 FROM pedido_rodada_depois_encerrada e WHERE e.rodada_id = r.id) AS encerrada,
        EXISTS (SELECT 1 FROM pedido_rodada_depois_falta f WHERE f.rodada_id = r.id AND f.tipo = 'falta') AS faltou,
        EXISTS (SELECT 1 FROM pedido_rodada_depois_falta f WHERE f.rodada_id = r.id AND f.tipo = 'desistiu') AS desistiu
      FROM pedido_rodada r WHERE r.id = ${rodadaId}`.execute(trx)
  ).rows[0]!;
  return { ...x, ...agora };
}

/** "Pedido 123 (senha 047): 1x Brownie" para os alertas (sem nome do cliente). */
async function quemNoAlerta(trx: Banco, pedidoId: number, rodadaId: number): Promise<{ texto: string; centavos: number }> {
  const r = (
    await sql<{ senha: number | null; itens: string[]; centavos: number }>`
      SELECT (SELECT s.numero FROM pedido_senha s WHERE s.pedido_id = ${pedidoId}) AS senha,
        ARRAY(SELECT i.quantidade || 'x ' || pr.nome FROM pedido_item i JOIN produto pr ON pr.id = i.produto_id
              WHERE i.rodada_id = ${rodadaId} AND i.removido_em IS NULL ORDER BY i.id) AS itens,
        (SELECT coalesce(sum(i.total_centavos), 0)::int FROM pedido_item i WHERE i.rodada_id = ${rodadaId} AND i.removido_em IS NULL) AS centavos`.execute(trx)
  ).rows[0]!;
  return { texto: `pedido ${pedidoId}${r.senha === null ? "" : ` (senha ${textoDaSenha(r.senha)})`}, ${r.itens.join(", ")}`, centavos: r.centavos };
}

/**
 * O alerta da sobremesa que não foi (revisão do PR 611, B1): na primeira falta e quando o worker desiste. Com o resto do pedido já
 * entregue ao cliente o pedido não se cancela por aqui (o dinheiro inteiro não volta): o alerta diz que a sobremesa acabou e que a
 * equipe resolve com o cliente; antes da entrega, cancelar o pedido (devolve tudo) ainda é uma saída.
 */
async function alertarFalta(trx: Banco, x: { pedido_id: number; unidade_id: number }, rodadaId: number, motivo: string, desistiu: boolean) {
  const q = await quemNoAlerta(trx, x.pedido_id, rodadaId);
  const entregue = await entreguePeloAtendente(trx, x.pedido_id);
  const inicio = desistiu
    ? `A sobremesa guardada do ${q.texto} acabou: depois de ${SOBREMESA_TENTA_POR_MINUTOS} minutos o sistema parou de tentar (${motivo}).`
    : `A sobremesa guardada do ${q.texto} não foi para a cozinha: ${motivo} O sistema tenta de novo por ${SOBREMESA_TENTA_POR_MINUTOS} minutos.`;
  const saida = entregue
    ? ` O cliente já recebeu o resto do pedido: fale com ele. Se repor, toque em "Enviar agora" no pedido; se não, toque em "A sobremesa acabou: encerrar" (a parte dela é devolvida à mão).`
    : ` Se repor, toque em "Enviar agora" no pedido; se não, fale com o cliente: "A sobremesa acabou: encerrar" (a parte dela é devolvida à mão) ou cancelar o pedido (devolve o valor inteiro).`;
  await criarAlerta(trx, {
    unidadeId: x.unidade_id,
    paraCargos: quemResolveAFalta(),
    tipo: desistiu ? "totem.sobremesa_desistiu" : "totem.sobremesa_falta",
    texto: inicio + saida,
    dados: { pedidoId: x.pedido_id, rodadaId },
  });
}

/**
 * Manda a sobremesa guardada para a cozinha, DENTRO de uma transação (quem chama abre; o envio, o motivo e a baixa ficam juntos).
 * Repetir não faz nada (a rodada já enviada). Encerrada pela equipe: nunca vai. Faltou estoque: volta ao ponto de retorno (nada da
 * baixa fica) e, só na primeira vez, registra a falta e avisa.
 */
export async function enviarSobremesaNaTrx(trx: Banco, rodadaId: number, motivo: MotivoDaSobremesa, por: number | null): Promise<EnvioDaSobremesa> {
  const x = await travarASobremesa(trx, rodadaId);
  if (!x) return { resultado: "fora", pedidoId: null, falta: null };
  if (x.estado === "enviada") return { resultado: "ja_enviada", pedidoId: x.pedido_id, falta: null };
  if (x.encerrada || x.fim || x.cobranca !== "pago") return { resultado: "fora", pedidoId: x.pedido_id, falta: null };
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
    const texto = textoDaFaltaDaSobremesa(e.message);
    if (!x.faltou) {
      await sql`INSERT INTO pedido_rodada_depois_falta (rodada_id, tipo, motivo) VALUES (${rodadaId}, 'falta', ${texto})`.execute(trx);
      await alertarFalta(trx, x, rodadaId, texto, false);
    }
    return { resultado: "falta", pedidoId: x.pedido_id, falta: texto };
  }
}

/**
 * O worker desiste da sobremesa que falta há mais de 10 minutos: registra (uma vez) e avisa; ela fica esperando a equipe ("Enviar
 * agora" depois de repor, ou "A sobremesa acabou: encerrar"). Nada muda se ela já foi, foi encerrada ou o pedido acabou.
 */
async function desistirDaSobremesaNaTrx(trx: Banco, rodadaId: number): Promise<boolean> {
  const x = await travarASobremesa(trx, rodadaId);
  if (!x || x.estado === "enviada" || x.encerrada || x.fim || x.desistiu || !x.faltou || x.cobranca !== "pago") return false;
  const motivo = (await sql<{ m: string }>`SELECT motivo AS m FROM pedido_rodada_depois_falta WHERE rodada_id = ${rodadaId} AND tipo = 'falta'`.execute(trx)).rows[0]!.m;
  await sql`INSERT INTO pedido_rodada_depois_falta (rodada_id, tipo, motivo) VALUES (${rodadaId}, 'desistiu', ${motivo})`.execute(trx);
  await alertarFalta(trx, x, rodadaId, motivo, true);
  return true;
}

/** A última tentativa do worker de cada sobremesa que faltou (neste processo): a de novo, no máximo uma vez por minuto. */
const ultimaTentativa = new Map<number, number>();

/**
 * O worker (a cada 2 segundos): as sobremesas guardadas que o cliente pediu ou cujo prazo passou, cada uma na sua transação e
 * isolada das outras (o erro de uma é registrado e a volta segue; revisão do PR 611, L1). A que faltou: de novo uma vez por minuto,
 * por no máximo 10 minutos desde a primeira falta; depois, desiste (uma vez) e para. Encerrada pela equipe: nunca. No máximo
 * `porVolta` por volta.
 */
export async function enviarSobremesasDevidas(
  db: Banco,
  opcoes: { porVolta?: number } = {},
): Promise<{ enviadas: number; faltas: number; desistencias: number; erros: number }> {
  const devidas = (
    await sql<{ id: number; motivo: MotivoDaSobremesa; faltou_em: Date | null; desistir: boolean }>`
      SELECT r.id, CASE WHEN EXISTS (SELECT 1 FROM pedido_rodada_depois_pedido x WHERE x.rodada_id = r.id) THEN 'cliente' ELSE 'prazo' END AS motivo,
        f.em AS faltou_em, coalesce(f.em <= clock_timestamp() - make_interval(mins => ${SOBREMESA_TENTA_POR_MINUTOS}), false) AS desistir
      FROM pedido_rodada r JOIN loja_pedido o ON o.pedido_id = r.pedido_id JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
        LEFT JOIN pedido_rodada_depois_falta f ON f.rodada_id = r.id AND f.tipo = 'falta'
      WHERE r.para_depois AND r.estado <> 'enviada' AND lp.estado = 'pago'
        AND NOT EXISTS (SELECT 1 FROM pedido_fim x WHERE x.pedido_id = r.pedido_id)
        AND NOT EXISTS (SELECT 1 FROM pedido_rodada_depois_encerrada x WHERE x.rodada_id = r.id)
        AND NOT EXISTS (SELECT 1 FROM pedido_rodada_depois_falta x WHERE x.rodada_id = r.id AND x.tipo = 'desistiu')
        AND (EXISTS (SELECT 1 FROM pedido_rodada_depois_pedido x WHERE x.rodada_id = r.id)
             OR lp.encerrado_em + make_interval(mins => sobremesa_prazo_minutos()) <= clock_timestamp())
      ORDER BY r.id LIMIT ${opcoes.porVolta ?? 20}`.execute(db)
  ).rows;
  const r = { enviadas: 0, faltas: 0, desistencias: 0, erros: 0 };
  let primeiroErro: unknown = null;
  for (const d of devidas) {
    try {
      if (d.desistir) {
        if (await db.transaction().execute((trx) => desistirDaSobremesaNaTrx(trx, d.id))) r.desistencias++;
        continue;
      }
      const antes = ultimaTentativa.get(d.id);
      if (d.faltou_em && antes !== undefined && Date.now() - antes < SOBREMESA_TENTA_DE_NOVO_SEGUNDOS * 1000) continue;
      const x = await db.transaction().execute((trx) => enviarSobremesaNaTrx(trx, d.id, d.motivo, null));
      if (x.resultado === "falta") {
        ultimaTentativa.set(d.id, Date.now());
        r.faltas++;
      } else ultimaTentativa.delete(d.id);
      if (x.resultado === "enviada") r.enviadas++;
    } catch (e) {
      r.erros++;
      primeiroErro ??= e;
    }
  }
  // Os outros seguiram; o erro vai ao registro do worker como os da volta inteira.
  if (primeiroErro) throw Object.assign(new Error(`${r.erros} sobremesa(s) com erro (as outras seguiram). A primeira: ${(primeiroErro as Error).message}`), { resultado: r });
  return r;
}

/** Só para os testes: esquece as tentativas deste processo (a próxima volta tenta já). */
export function esquecerTentativasDasSobremesas(): void {
  ultimaTentativa.clear();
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
    await sql<{ ref: number; rodada_id: number; unidade_id: number; estado: string; pedida: boolean; acabou: boolean; confirmado_em: Date; itens: string[] }>`
      SELECT o.id AS ref, r.id AS rodada_id, p.unidade_id, r.estado,
        EXISTS (SELECT 1 FROM pedido_rodada_depois_pedido x WHERE x.rodada_id = r.id) AS pedida,
        (EXISTS (SELECT 1 FROM pedido_rodada_depois_falta x WHERE x.rodada_id = r.id)
          OR EXISTS (SELECT 1 FROM pedido_rodada_depois_encerrada x WHERE x.rodada_id = r.id)) AS acabou,
        lp.encerrado_em AS confirmado_em,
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
    // H144 (revisão do PR 611, L3): os 45 minutos contam da confirmação do pagamento.
    const vaiAs = new Date(new Date(x.confirmado_em).getTime() + SOBREMESA_PRAZO_MINUTOS * 60_000).toISOString();
    if (x.estado === "enviada") {
      const e = cenario ? estimarRodadaNoCenario(cenario, x.rodada_id, false) : null;
      saida.set(x.ref, { estado: "enviada", itens: x.itens, vaiAs, previsao: e && !e.pronta ? previsaoParaOCliente(cenario!.agora.getTime(), e.prontoS) : null });
    } else saida.set(x.ref, { estado: x.acabou ? "acabou" : x.pedida ? "pedida" : "guardada", itens: x.itens, vaiAs, previsao: null });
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
      await sql<{ id: number; estado: string; acabou: boolean }>`
        SELECT r.id, r.estado, (EXISTS (SELECT 1 FROM pedido_rodada_depois_falta x WHERE x.rodada_id = r.id)
          OR EXISTS (SELECT 1 FROM pedido_rodada_depois_encerrada x WHERE x.rodada_id = r.id)) AS acabou
        FROM loja_pedido o JOIN pedido_rodada r ON r.pedido_id = o.pedido_id AND r.para_depois
        WHERE o.id = ${ref} AND o.conta_id = ${c.contaId} AND o.ponto_de_venda = 'totem'`.execute(db)
    ).rows[0];
  const r = await lerRodada();
  if (!r) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  // Acabou (faltou ou a equipe encerrou): o app diz que a equipe vai falar com a pessoa; pedir de novo não faz nada.
  if (r.estado !== "enviada" && !r.acabou) {
    try {
      await sql`INSERT INTO pedido_rodada_depois_pedido (rodada_id, conta_id) VALUES (${r.id}, ${c.contaId}) ON CONFLICT (rodada_id) DO NOTHING`.execute(db);
    } catch (e) {
      // O banco recusa (check_violation) o pedido de um pedido que não está pago ou já foi encerrado (cancelado, fechado), e o de
      // uma sobremesa que acabou de ir (o prazo ou a equipe ganharam): esta última é a única que segue.
      if ((e as { code?: string }).code !== "23514") throw e;
      const agora = await lerRodada();
      if (agora?.estado !== "enviada" && !agora?.acabou) throw new ErroDeRegra("conflito", "Este pedido não está mais aberto. Fale com o atendente.");
    }
    // Espera o worker: foi para a cozinha, ou faltou (o app diz que acabou).
    const fim = Date.now() + (opcoes.esperaMs ?? ESPERA_DO_ENVIO_DA_SOBREMESA_MS);
    for (let x = await lerRodada(); x?.estado !== "enviada" && !x?.acabou && Date.now() < fim; x = await lerRodada()) await new Promise((ok) => setTimeout(ok, 200));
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
  if (feito.resultado === "fora") {
    const encerrada = (await sql`SELECT 1 FROM pedido_rodada_depois_encerrada WHERE rodada_id = ${r.id}`.execute(db)).rows.length > 0;
    throw new ErroDeRegra("conflito", encerrada ? SOBREMESA_ENCERRADA : "Este pedido não está pago ou já foi encerrado: a sobremesa não vai para a cozinha.");
  }
  return { pedidoId, repetido: feito.resultado === "ja_enviada" };
}

export const SOBREMESA_ENCERRADA = "A sobremesa deste pedido foi encerrada (acabou): ela não vai mais para a cozinha.";
export const SOBREMESA_JA_FOI = "A sobremesa deste pedido já foi para a cozinha: não dá para encerrar.";

const esquemaEncerrar = z
  .object(
    {
      pedidoId: z.number({ error: "Pedido não encontrado." }).int("Pedido não encontrado.").positive("Pedido não encontrado.").max(2_147_483_647, "Pedido não encontrado."),
      motivo: z
        .string({ error: "Escreva o motivo (ex.: acabou o brownie, cliente avisado)." })
        .trim()
        .min(3, "Escreva o motivo (ex.: acabou o brownie, cliente avisado).")
        .max(200, "Motivo com no máximo 200 letras.")
        .refine((v) => !/\p{Cc}/u.test(v), "Motivo com caractere inválido."),
    },
    { error: "Pedido em formato inválido." },
  )
  .strict();

/**
 * "A sobremesa acabou: encerrar" (gestão, quem lança pedidos; o mesmo de "Enviar agora"): a sobremesa guardada, ainda não enviada,
 * é encerrada sem ir para a cozinha, uma vez, com o motivo e quem (auditoria). Na mesma transação: a reserva dela é solta e, se o
 * resto já foi entregue, o pedido fecha (Pago e Entregue). A conta continua mostrando o que foi pago; quem cuida das devoluções
 * recebe o alerta "devolver R$ X da sobremesa à mão, no painel do provedor" (a devolução parcial automática não existe; 0058, H4):
 * nada aqui mexe em dinheiro nem chama o provedor. Corrida com o worker, o app ou o "Enviar agora": quem travar a cobrança primeiro
 * ganha; o outro recebe a recusa de regra. Depois, nada a envia.
 */
export async function encerrarSobremesa(db: Banco, ator: Ator | null, dados: unknown): Promise<{ pedidoId: number; fechado: boolean; devolverCentavos: number }> {
  const quem = await exigir(db, ator, "pedidos.lancar", { tipo: "pedido" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const d = validar(esquemaEncerrar, dados);
  const r = (
    await sql<{ id: number }>`SELECT r.id FROM pedido_rodada r JOIN pedido p ON p.id = r.pedido_id WHERE r.pedido_id = ${d.pedidoId} AND r.para_depois AND p.unidade_id = ${quem.unidadeId}`.execute(db)
  ).rows[0];
  if (!r) throw new ErroDeRegra("nao_encontrado", "Este pedido não tem sobremesa guardada.");
  return db.transaction().execute(async (trx) => {
    const x = await travarASobremesa(trx, r.id);
    if (!x) throw new ErroDeRegra("nao_encontrado", "Este pedido não tem sobremesa guardada.");
    if (x.estado === "enviada") throw new ErroDeRegra("conflito", SOBREMESA_JA_FOI);
    if (x.encerrada) throw new ErroDeRegra("conflito", SOBREMESA_ENCERRADA);
    if (x.fim || x.cobranca !== "pago") throw new ErroDeRegra("conflito", "Este pedido não está pago ou já foi encerrado.");
    await sql`INSERT INTO pedido_rodada_depois_encerrada (rodada_id, motivo, por) VALUES (${r.id}, ${d.motivo}, ${quem.usuarioId})`.execute(trx);
    await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por)
      SELECT x.id, 'solta', ${quem.usuarioId}::int FROM estoque_reserva x
      WHERE x.rodada_id = ${r.id} AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = x.id) ORDER BY x.id`.execute(trx);
    const q = await quemNoAlerta(trx, x.pedido_id, r.id);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "pedidos.lancar",
      resultado: "permitido",
      alvoTipo: "pedido_rodada",
      alvoId: r.id,
      detalhes: { operacao: "encerrar_sobremesa_guardada", pedidoId: x.pedido_id, motivo: d.motivo, devolverCentavos: q.centavos },
      ip: quem.ip,
    });
    await criarAlerta(trx, {
      unidadeId: x.unidade_id,
      paraCargos: quemDevolve(),
      tipo: "totem.sobremesa_devolver",
      texto: `A sobremesa do ${q.texto} acabou e foi encerrada sem ir para a cozinha (${d.motivo}). Devolva ${reais(q.centavos)} à mão, no painel do provedor do Pix, e registre. O sistema não devolve parte de um pagamento.`,
      dados: { pedidoId: x.pedido_id, rodadaId: r.id, valorCentavos: q.centavos },
    });
    const fechado = await fecharPedidoNaTransacao(trx, x.pedido_id, quem.usuarioId, "pedidos.lancar");
    return { pedidoId: x.pedido_id, fechado, devolverCentavos: q.centavos };
  });
}

/** O que a gestão mostra da sobremesa guardada de um pedido (nulo: sem sobremesa guardada, já enviada ou encerrada). */
export type SobremesaGuardadaNoPedido = { rodadaId: number; vaiAs: string | null; pedida: boolean; faltou: boolean; desistiu: boolean; itens: string[] };

export async function sobremesaGuardadaDoPedido(db: Banco, pedidoId: number): Promise<SobremesaGuardadaNoPedido | null> {
  const x = (
    await sql<{ id: number; pago_em: Date | null; pedida: boolean; faltou: boolean; desistiu: boolean; itens: string[] }>`
      SELECT r.id, (SELECT lp.encerrado_em FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.pedido_id = r.pedido_id AND lp.estado = 'pago') AS pago_em,
        EXISTS (SELECT 1 FROM pedido_rodada_depois_pedido x WHERE x.rodada_id = r.id) AS pedida,
        EXISTS (SELECT 1 FROM pedido_rodada_depois_falta x WHERE x.rodada_id = r.id AND x.tipo = 'falta') AS faltou,
        EXISTS (SELECT 1 FROM pedido_rodada_depois_falta x WHERE x.rodada_id = r.id AND x.tipo = 'desistiu') AS desistiu,
        ARRAY(SELECT i.quantidade || 'x ' || pr.nome FROM pedido_item i JOIN produto pr ON pr.id = i.produto_id
              WHERE i.rodada_id = r.id AND i.removido_em IS NULL ORDER BY i.id) AS itens
      FROM pedido_rodada r WHERE r.pedido_id = ${pedidoId} AND r.para_depois AND r.estado <> 'enviada'
        AND NOT EXISTS (SELECT 1 FROM pedido_rodada_depois_encerrada x WHERE x.rodada_id = r.id)`.execute(db)
  ).rows[0];
  if (!x) return null;
  return {
    rodadaId: x.id,
    vaiAs: x.pago_em ? new Date(new Date(x.pago_em).getTime() + SOBREMESA_PRAZO_MINUTOS * 60_000).toISOString() : null,
    pedida: x.pedida,
    faltou: x.faltou,
    desistiu: x.desistiu,
    itens: x.itens,
  };
}
