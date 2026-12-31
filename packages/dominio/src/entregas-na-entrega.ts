/**
 * Pagar na entrega (E29 parte 5, decisão 0073, H60 a H72; RC-14, RC-13): o que o motoboy recebeu e o Pago do caixa.
 *
 * - O motoboy, no Entregue (com o código da parte 2), registra o que recebeu: a forma e, no dinheiro, quanto o cliente deu
 *   (o troco é a diferença). Isso NÃO marca Pago (regra inegociável: só o caixa marca Pago).
 * - Na volta, o CAIXA (`pagamento.marcar_pago`, com o caixa aberto) recebe do motoboy o dinheiro, ou confere o comprovante da
 *   maquininha, e marca Pago cada pedido: um pagamento na sessão dele (o dinheiro entra na gaveta e no fechamento cego), a
 *   conta "quitada" (que pede a nota fiscal, como no caixa, E20) e, com o Entregue, o pedido fecha. Quem entregou não marca
 *   Pago do pedido que entregou (a mesma pessoa com os cargos Motoboy e Caixa): recusado aqui e no banco.
 * - Dinheiro que não veio ou não bate: o caixa (`motoboys.organizar`) registra a falta com justificativa; a gerência, os sócios
 *   e o financeiro são avisados. O pedido continua esperando o Pago (o caixa ainda pode receber depois). Nada se apaga.
 * - O caixa vê o dinheiro DOS CLIENTES que o motoboy trouxe; o que a casa deve ao motoboy continua só no financeiro (P3, H40).
 * - Tudo em centavos inteiros, só de inserção, com quem e quando (RC-17). Nada aqui baixa estoque nem cria ticket (RC-01).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { BANDEIRAS, reais } from "./caixa-comum";
import { calcularConta, fecharPedidoNaTransacao, sessaoDoCaixa } from "./caixa-conta";
import type { OpcoesDoTurno } from "./caixa";
import {
  AVISADOS_DA_FALTA,
  FORMAS_DO_CAIXA_NA_ENTREGA,
  FORMAS_NA_ENTREGA,
  NOME_DA_FORMA_NA_ENTREGA,
  trocoDe,
  TROCO_MAXIMO_CENTAVOS,
  type FormaDoCaixaNaEntrega,
  type FormaNaEntrega,
  type PagarNaEntregaDoPedido,
  type RecebimentoDoMotoboy,
  type RecebimentoNoCaixa,
  type ParaDecidirDoPagarNaEntrega,
  type SuspensaoDoPagarNaEntrega,
} from "./entregas-na-entrega-comum";
import { letrasDe } from "./entregas-prestacao-comum";
import { ErroDeRegra } from "./erros";
import { primeiroNome } from "./loja-acompanhar-comum";
import { pedidoNoTextoGravado } from "./producao-telas";
import { NOME_DO_MOTIVO } from "./entregas-comum";
import { pareceNumeroDeCartao } from "./cartao-provedor";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

export * from "./entregas-na-entrega-comum";

const MAIOR_ID = 2_147_483_647;

async function daUnidade(db: Banco, ator: Ator | null, acao: "pagamento.marcar_pago" | "motoboys.organizar") {
  const quem = await exigir(db, ator, acao, { tipo: "entrega_recebimento" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

/** O impasse (40P01) e as recusas do banco viram aviso claro, sem detalhe técnico (a rede de segurança; a ordem das travas é única). */
async function noBanco<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const codigo = (e as { code?: string }).code;
    const msg = String((e as Error).message);
    if (codigo === "40P01") throw new ErroDeRegra("conflito", "Este pedido mudou agora mesmo. Atualize a tela.");
    if (/nao_o_proprio|nao_a_propria/.test(msg)) throw new ErroDeRegra("sem_permissao", QUEM_ENTREGOU);
    // O caixa foi fechado entre a leitura da sessão e o Pago (o gatilho do recebimento; revisão do PR 414, BAIXO 7).
    if (/Este caixa já foi fechado/.test(msg)) throw new ErroDeRegra("conflito", "Este caixa foi fechado agora. Abra o caixa de novo para receber.");
    if ((codigo === "23505" || codigo === "23514") && /entrega|pedido_pagamento_na_entrega|pedido_conta_quitada_na_entrega/.test(msg))
      throw new ErroDeRegra("conflito", "Este pedido mudou agora mesmo. Atualize a tela.");
    throw e;
  }
}

export const QUEM_ENTREGOU = "Quem entregou não confere o próprio dinheiro: chame outra pessoa do caixa.";

// ---------------------------------------------------------------- leitura

/** Os pedidos para pagar na entrega, pelos ids (os que não são ficam de fora). */
export async function pagarNaEntregaDosPedidos(db: Banco, pedidoIds: number[]): Promise<Map<number, PagarNaEntregaDoPedido>> {
  const saida = new Map<number, PagarNaEntregaDoPedido>();
  if (!pedidoIds.length) return saida;
  const r = await sql<{ pedido_id: number; forma: FormaNaEntrega; valor: number; troco_para: number | null }>`
    SELECT o.pedido_id, n.forma, n.valor_centavos AS valor, n.troco_para_centavos AS troco_para
    FROM loja_pedido o JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id WHERE o.pedido_id = ANY(${pedidoIds}::int[])`.execute(db);
  for (const x of r.rows) saida.set(x.pedido_id, { forma: x.forma, valorCentavos: x.valor, trocoParaCentavos: x.troco_para, trocoCentavos: trocoDe(x.valor, x.troco_para) });
  return saida;
}

/** O que o motoboy registrou em cada entrega (as que têm). */
export async function recebimentosDasEntregas(db: Banco, entregaIds: number[]): Promise<Map<number, RecebimentoDoMotoboy>> {
  const saida = new Map<number, RecebimentoDoMotoboy>();
  if (!entregaIds.length) return saida;
  const r = await sql<{ entrega_id: number; forma: FormaNaEntrega; valor: number; recebido: number | null; em: Date }>`
    SELECT entrega_id, forma, valor_centavos AS valor, recebido_centavos AS recebido, em FROM entrega_recebimento WHERE entrega_id = ANY(${entregaIds}::int[])`.execute(db);
  for (const x of r.rows)
    saida.set(x.entrega_id, { forma: x.forma, valorCentavos: x.valor, recebidoCentavos: x.recebido, trocoCentavos: x.recebido === null ? 0 : x.recebido - x.valor, em: x.em.toISOString() });
  return saida;
}

/**
 * O pedido para pagar na entrega está na rua com o motoboy (saiu e a entrega não terminou)? Nesse caso a gerência não cancela
 * (H70): o motoboy pode já ter recebido sem sinal; ele toca Não entregue (ou Entregue) e o pedido volta à loja antes.
 */
export async function naEntregaNaRua(db: Banco, pedidoId: number): Promise<boolean> {
  return (
    await sql`SELECT 1 FROM loja_pedido o JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id JOIN entrega e ON e.pedido_id = o.pedido_id
      WHERE o.pedido_id = ${pedidoId} AND EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo = 'saiu')
        AND NOT EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo IN ('entregue', 'nao_entregue', 'tirada'))`.execute(db)
  ).rows.length > 0;
}
export const NA_ENTREGA_NA_RUA = "O motoboy está na rua com este pedido para pagar na entrega: peça para ele tocar Não entregue e trazer de volta antes de cancelar.";

// ---------------------------------------------------------------- o motoboy: o que recebeu (junto do Entregue)

export const esquemaRecebimento = z
  .object(
    {
      forma: z.enum(FORMAS_NA_ENTREGA, { error: "Diga como o cliente pagou." }),
      /** Só no dinheiro: quanto o cliente deu (o troco é a diferença). */
      recebidoCentavos: z.number({ error: "Valor recebido inválido." }).int("Valor recebido em centavos inteiros.").min(1, "Valor recebido inválido.").max(200_000, "Valor recebido inválido.").optional(),
    },
    { error: "O que você recebeu está em formato inválido." },
  )
  .strict();
export type RecebimentoDoToque = z.infer<typeof esquemaRecebimento>;

/**
 * Confere o que o motoboy diz ter recebido ANTES do código (um recebimento errado não gasta tentativa do código). Pedido que
 * não é para pagar na entrega: nada a registrar.
 */
export function conferirRecebimento(pne: PagarNaEntregaDoPedido | undefined, r: RecebimentoDoToque | undefined): RecebimentoDoToque | null {
  if (!pne) {
    if (r) throw new ErroDeRegra("dados_invalidos", "Este pedido foi pago online: não há o que receber.");
    return null;
  }
  if (!r) throw new ErroDeRegra("dados_invalidos", `Diga como o cliente pagou os ${reais(pne.valorCentavos)} antes de confirmar a entrega.`);
  if (r.forma === "dinheiro") {
    if (r.recebidoCentavos === undefined) throw new ErroDeRegra("dados_invalidos", "Diga quanto o cliente deu em dinheiro.");
    if (r.recebidoCentavos < pne.valorCentavos) throw new ErroDeRegra("dados_invalidos", `O cliente deu menos que os ${reais(pne.valorCentavos)} do pedido. Confira o dinheiro.`);
    if (r.recebidoCentavos - pne.valorCentavos > TROCO_MAXIMO_CENTAVOS) throw new ErroDeRegra("dados_invalidos", `Troco acima de ${reais(TROCO_MAXIMO_CENTAVOS)}: confira o valor recebido.`);
  } else if (r.recebidoCentavos !== undefined) throw new ErroDeRegra("dados_invalidos", "Valor recebido só no dinheiro.");
  return r;
}

/** Grava o que o motoboy recebeu (na transação do Entregue, com o pedido, a saída e a entrega travados). Repetir não grava de novo. */
export async function gravarRecebimento(trx: Banco, x: { entregaId: number; pedidoId: number; pne: PagarNaEntregaDoPedido; recebimento: RecebimentoDoToque; por: number }): Promise<void> {
  await sql`INSERT INTO entrega_recebimento (entrega_id, pedido_id, forma, valor_centavos, recebido_centavos, por)
    VALUES (${x.entregaId}, ${x.pedidoId}, ${x.recebimento.forma}, ${x.pne.valorCentavos}, ${x.recebimento.forma === "dinheiro" ? x.recebimento.recebidoCentavos! : null}, ${x.por})
    ON CONFLICT (entrega_id) DO NOTHING`.execute(trx);
}

// ---------------------------------------------------------------- o caixa: o dinheiro dos clientes

type LinhaDoRecebimento = {
  entrega_id: number;
  pedido_id: number;
  cliente: string | null;
  motoboy_id: number;
  motoboy: string;
  forma: FormaNaEntrega;
  valor: number;
  recebido: number | null;
  em: Date;
  pago_por: string | null;
  pago_em: Date | null;
  pago_forma: FormaDoCaixaNaEntrega | null;
  falta_justificativa: string | null;
  falta_por: string | null;
  falta_em: Date | null;
};

const LER_RECEBIMENTOS = sql`
  SELECT r.entrega_id, r.pedido_id, p.nome AS cliente, s.motoboy_id, m.nome AS motoboy, r.forma, r.valor_centavos AS valor, r.recebido_centavos AS recebido, r.em,
    pu.nome AS pago_por, pg.em AS pago_em, pg.forma AS pago_forma, f.justificativa AS falta_justificativa, fu.nome AS falta_por, f.em AS falta_em
  FROM entrega_recebimento r
  JOIN entrega e ON e.id = r.entrega_id
  JOIN entrega_saida s ON s.id = e.saida_id
  JOIN usuario m ON m.id = s.motoboy_id
  JOIN pedido p ON p.id = r.pedido_id
  LEFT JOIN LATERAL (SELECT g.* FROM pedido_pagamento g WHERE g.entrega_id = r.entrega_id
                     AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno x WHERE x.pagamento_id = g.id) LIMIT 1) pg ON true
  LEFT JOIN usuario pu ON pu.id = pg.por
  LEFT JOIN entrega_recebimento_falta f ON f.entrega_id = r.entrega_id
  LEFT JOIN usuario fu ON fu.id = f.por`;

const doCaixa = (l: LinhaDoRecebimento): RecebimentoNoCaixa => ({
  entregaId: l.entrega_id,
  pedidoId: l.pedido_id,
  rotulo: `Entrega: ${primeiroNome(l.cliente) ?? l.pedido_id}`,
  motoboyId: l.motoboy_id,
  motoboy: l.motoboy,
  forma: l.forma,
  valorCentavos: l.valor,
  recebidoCentavos: l.recebido,
  trocoCentavos: l.recebido === null ? 0 : l.recebido - l.valor,
  entregueEm: l.em.toISOString(),
  situacao: l.pago_em ? "pago" : l.falta_em ? "falta" : "a_receber",
  pago: l.pago_em ? { por: l.pago_por!, em: l.pago_em.toISOString(), forma: l.pago_forma! } : null,
  falta: l.falta_em ? { justificativa: l.falta_justificativa!, por: l.falta_por!, em: l.falta_em.toISOString() } : null,
});

/**
 * O dinheiro dos clientes ainda com os motoboys da unidade (o recebimento sem Pago), de qualquer data (nada some com o tempo),
 * os mais antigos primeiro. `entregaIds`: só destas entregas, com o que já foi pago (a prévia da prestação).
 */
export async function recebimentosNoCaixa(db: Banco, unidadeId: number, filtro: { entregaIds?: number[] } = {}): Promise<RecebimentoNoCaixa[]> {
  const r = await sql<LinhaDoRecebimento>`
    SELECT q.* FROM (${LER_RECEBIMENTOS} WHERE s.unidade_id = ${unidadeId}
      ${filtro.entregaIds ? sql`AND r.entrega_id = ANY(${filtro.entregaIds}::int[])` : sql`AND NOT EXISTS (SELECT 1 FROM pedido_fim x WHERE x.pedido_id = r.pedido_id)`}) q
    ORDER BY q.em, q.entrega_id`.execute(db);
  return r.rows.map(doCaixa);
}

/** A lista do caixa: o dinheiro dos clientes ainda a receber dos motoboys (com a falta, se registrada). Quem também é motoboy não vê o próprio. */
export async function dinheiroDosClientes(db: Banco, ator: Ator | null): Promise<RecebimentoNoCaixa[]> {
  const quem = await daUnidade(db, ator, "motoboys.organizar");
  return (await recebimentosNoCaixa(db, quem.unidadeId)).filter((x) => x.motoboyId !== quem.usuarioId);
}

const esquemaReceber = z
  .object(
    {
      chave: z.uuid({ error: "Toque inválido. Atualize a tela." }),
      entregaId: z.number({ error: "Entrega inválida." }).int().positive().max(MAIOR_ID),
      forma: z.enum(FORMAS_DO_CAIXA_NA_ENTREGA, { error: "Escolha a forma: dinheiro, Pix, débito ou crédito." }),
      bandeira: z.enum(BANDEIRAS, { error: "Escolha a bandeira do cartão." }).optional(),
      comprovante: z
        .string({ error: "Número do comprovante inválido." })
        .regex(/^[0-9A-Za-z-]{4,40}$/, "Número do comprovante: de 4 a 40 letras ou números.")
        // Nunca o número do cartão do cliente no lugar do comprovante (revisão do PR 414, BAIXO 3; o mesmo teste da loja).
        .refine((c) => !pareceNumeroDeCartao(c), "Isto parece o número do cartão do cliente: digite o número do comprovante (NSU ou autorização).")
        .optional(),
      /** A forma do caixa diferente da que o motoboy registrou: o porquê (ao menos 10 letras; revisão do PR 414, M1). */
      justificativa: z
        .string({ error: "Escreva por que a forma é diferente." })
        .trim()
        .max(300, "No máximo 300 letras.")
        .regex(/^[^\p{Cc}]*$/u, "Texto com caractere inválido.")
        .optional()
        .transform((v) => (v ? v : undefined)),
      /** O valor que o caixa viu na tela (nunca usado para cobrar: diferente do que o motoboy registrou, recusa). */
      valorVistoCentavos: z.number({ error: "Valor inválido." }).int("Valor inválido.").min(1, "Valor inválido.").max(100_000, "Valor inválido."),
      /** O turno que a tela do caixa mostrava (revisão do PR 784, L-a): pela API é obrigatório; outro turno, `turno_outro`. */
      turno: z.number({ error: "Turno inválido." }).int().positive().max(MAIOR_ID).optional(),
    },
    { error: "Recebimento em formato inválido." },
  )
  .strict()
  .superRefine((d, c) => {
    const cartao = d.forma === "debito" || d.forma === "credito";
    if (cartao && (!d.bandeira || !d.comprovante)) c.addIssue({ code: "custom", message: "No cartão, a bandeira e o número do comprovante da maquininha." });
    if (!cartao && d.bandeira) c.addIssue({ code: "custom", message: "Bandeira só no cartão." });
    // O Pix na maquininha também tem comprovante (revisão do PR 414, M1); o dinheiro não.
    if (d.forma === "pix" && !d.comprovante) c.addIssue({ code: "custom", message: "No Pix da maquininha, o número do comprovante." });
    if (d.forma === "dinheiro" && d.comprovante) c.addIssue({ code: "custom", message: "Dinheiro não tem comprovante." });
  });

export type ResultadoDoReceber = { entregaId: number; pedidoId: number; fechado: boolean; repetido: boolean };

/**
 * O caixa recebe do motoboy e marca Pago o pedido para pagar na entrega (H66; só o caixa marca Pago). Com o caixa aberto,
 * pelo valor que o motoboy registrou (o da conta), na forma que o caixa confere (o comprovante da maquininha no cartão). O
 * mesmo toque (a chave) devolve o mesmo resultado; outro toque no mesmo pedido já pago: "já foi marcado Pago por Fulano".
 * Travas: o pedido, a saída e a entrega (a ordem de sempre), depois a sessão do caixa (pelo gatilho do recebimento).
 */
export async function receberDoMotoboy(db: Banco, ator: Ator | null, dados: unknown, opcoes: OpcoesDoTurno = {}): Promise<ResultadoDoReceber> {
  const quem = await daUnidade(db, ator, "pagamento.marcar_pago");
  const d = validar(esquemaReceber, dados);
  const dono = (await sql<{ pedido_id: number; saida_id: number; motoboy_id: number; por: number }>`
    SELECT r.pedido_id, e.saida_id, s.motoboy_id, r.por FROM entrega_recebimento r JOIN entrega e ON e.id = r.entrega_id JOIN entrega_saida s ON s.id = e.saida_id
    WHERE r.entrega_id = ${d.entregaId} AND s.unidade_id = ${quem.unidadeId}`.execute(db)).rows[0];
  if (!dono) throw new ErroDeRegra("nao_encontrado", "Recebimento não encontrado.");
  // Quem entregou não marca Pago do pedido que entregou (a pessoa com os cargos Motoboy e Caixa). O motoboy da saída nunca muda
  // (só de inserção); o banco confere de novo.
  if (dono.motoboy_id === quem.usuarioId || dono.por === quem.usuarioId) {
    await auditar(db, { usuarioId: quem.usuarioId, acao: "pagamento.marcar_pago", resultado: "recusado", alvoTipo: "pedido", alvoId: dono.pedido_id, detalhes: { motivo: "quem_entregou", entregaId: d.entregaId, cargoAtivo: quem.cargoAtivo }, ip: quem.ip });
    throw new ErroDeRegra("sem_permissao", QUEM_ENTREGOU);
  }
  const chave = `na-entrega-${d.chave}`;
  const repetido = async (trx: Banco): Promise<ResultadoDoReceber | null> => {
    const j = (await sql<{ por: number; pedido_id: number; entrega_id: number | null }>`SELECT por, pedido_id, entrega_id FROM pedido_pagamento WHERE chave = ${chave}`.execute(trx)).rows[0];
    if (!j) return null;
    if (j.por !== quem.usuarioId || j.entrega_id !== d.entregaId) throw new ErroDeRegra("conflito", "Toque inválido. Atualize a tela.");
    const fechado = await fecharPedidoNaTransacao(trx, j.pedido_id, quem.usuarioId, "pagamento.marcar_pago");
    return { entregaId: d.entregaId, pedidoId: j.pedido_id, fechado: fechado || (await sql`SELECT 1 FROM pedido_fim WHERE pedido_id = ${j.pedido_id}`.execute(trx)).rows.length > 0, repetido: true };
  };
  const antes = await db.transaction().execute(repetido);
  if (antes) return antes;
  // O turno da tela DEPOIS da repetição, como no receber, na quitação e no fechar (revisão do PR 795, L2): o mesmo toque cuja
  // resposta se perdeu, repetido depois de o turno trocar, devolve o que já entrou; um toque novo de uma aba antiga é recusado
  // (`turno_outro`) e não marca Pago no caixa de outra pessoa.
  const sessaoId = await sessaoDoCaixa(db, quem, d.turno, opcoes.exigirTurno);
  return noBanco(() =>
    db.transaction().execute(async (trx) => {
      await sql`SELECT id FROM pedido WHERE id = ${dono.pedido_id} FOR UPDATE`.execute(trx);
      await sql`SELECT id FROM entrega_saida WHERE id = ${dono.saida_id} FOR UPDATE`.execute(trx);
      await sql`SELECT id FROM entrega WHERE id = ${d.entregaId} FOR UPDATE`.execute(trx);
      const junto = await repetido(trx);
      if (junto) return junto;
      const [r] = await recebimentosNoCaixa(trx, quem.unidadeId, { entregaIds: [d.entregaId] });
      if (!r) throw new ErroDeRegra("nao_encontrado", "Recebimento não encontrado.");
      if (r.pago) throw new ErroDeRegra("conflito", `Este pedido já foi marcado Pago por ${r.pago.por} às ${horaCurta(new Date(r.pago.em))}.`);
      const fim = (await sql<{ situacao: string }>`SELECT situacao FROM pedido_fim WHERE pedido_id = ${r.pedidoId}`.execute(trx)).rows[0];
      if (fim) throw new ErroDeRegra("conflito", fim.situacao === "cancelado" ? "Este pedido foi cancelado: fale com a gerência." : "Este pedido já foi fechado.");
      if (d.valorVistoCentavos !== r.valorCentavos) throw new ErroDeRegra("conflito", `O valor deste pedido é ${reais(r.valorCentavos)}. Atualize a tela e confira de novo.`);
      // A conta do pedido agora (o servidor calcula): o que falta pagar é o que o motoboy registrou (o total do pedido).
      // A forma do caixa diferente da que o motoboy registrou (revisão do PR 414, M1, H73): só com o porquê; fica gravado antes do
      // Pago e a gerência e o financeiro são avisados (a gaveta pode não bater com o que o motoboy disse).
      const diferente = !formaConfere(r.forma, d.forma);
      if (diferente) {
        if (!d.justificativa || letrasDe(d.justificativa) < 10)
          throw new ErroDeRegra(
            "dados_invalidos",
            `O motoboy registrou ${NOME_DA_FORMA_NA_ENTREGA[r.forma].toLocaleLowerCase("pt-BR")}. Para marcar outra forma, escreva o porquê (ao menos 10 letras).`,
          );
      } else if (d.justificativa) throw new ErroDeRegra("dados_invalidos", "A justificativa é só quando a forma é diferente da que o motoboy registrou.");
      const conta = await calcularConta(trx, r.pedidoId);
      if (conta.quitada) throw new ErroDeRegra("conflito", "A conta deste pedido já foi paga.");
      if (conta.saldoCentavos !== r.valorCentavos)
        throw new ErroDeRegra("conflito", `A conta deste pedido mudou (falta ${reais(conta.saldoCentavos)}): chame a gerência antes de marcar Pago.`);
      if (diferente) {
        // A justificativa é uma por recebimento (a primeira fica; RC-17). Se outro caixa já justificou (o Pago dele foi desfeito
        // depois), diz quem: a gerência resolve (revisão do PR 414, 2ª rodada).
        const ja = (await sql<{ por: number; nome: string; forma: string }>`
          SELECT d.por, u.nome, d.forma_caixa AS forma FROM entrega_recebimento_forma_diferente d JOIN usuario u ON u.id = d.por WHERE d.entrega_id = ${d.entregaId}`.execute(trx)).rows[0];
        if (ja && (ja.por !== quem.usuarioId || ja.forma !== d.forma))
          throw new ErroDeRegra("conflito", `Já há justificativa de outro caixa para este recebimento (${ja.nome}). Fale com a gerência.`);
      }
      if (diferente && !(await sql`SELECT 1 FROM entrega_recebimento_forma_diferente WHERE entrega_id = ${d.entregaId}`.execute(trx)).rows.length) {
        await sql`INSERT INTO entrega_recebimento_forma_diferente (entrega_id, forma_caixa, justificativa, por) VALUES (${d.entregaId}, ${d.forma}, ${d.justificativa!}, ${quem.usuarioId})`.execute(trx);
        // O alerta fica gravado: o pedido, nunca o nome de quem pediu online (LGPD; revisão do PR 493, 2ª rodada).
        const pedido = await pedidoNoTextoGravado(trx, r.pedidoId, null);
        await criarAlerta(trx, {
          unidadeId: quem.unidadeId,
          paraCargos: AVISADOS_DA_FALTA,
          tipo: "entrega.forma_diferente",
          prioridade: "urgente",
          texto: `Entrega do ${pedido}: ${r.motoboy} registrou ${NOME_DA_FORMA_NA_ENTREGA[r.forma].toLocaleLowerCase("pt-BR")} e o caixa marcou Pago em ${NOME_DA_FORMA_DO_CAIXA[d.forma].toLocaleLowerCase("pt-BR")} (${reais(r.valorCentavos)}): "${d.justificativa}". Confira a gaveta e a maquininha.`,
          dados: { pedidoId: r.pedidoId, entregaId: d.entregaId },
        });
      }
      const pg = (
        await sql<{ id: number }>`
          INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, bandeira, comprovante, valor_centavos, recebido_centavos, chave, por, entrega_id)
          VALUES (${r.pedidoId}, ${sessaoId}, ${d.forma}, ${d.bandeira ?? null}, ${d.comprovante ?? null}, ${r.valorCentavos},
            ${d.forma === "dinheiro" ? r.valorCentavos : null}, ${chave}, ${quem.usuarioId}, ${d.entregaId})
          RETURNING id`.execute(trx)
      ).rows[0]!.id;
      await sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por) VALUES (${r.pedidoId}, 'quitada', ${conta.totalCentavos}, ${quem.usuarioId})`.execute(trx);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "pagamento.marcar_pago",
        resultado: "permitido",
        alvoTipo: "pedido",
        alvoId: r.pedidoId,
        detalhes: {
          operacao: "receber_do_motoboy",
          pagamentoId: pg,
          entregaId: d.entregaId,
          motoboyId: r.motoboyId,
          forma: d.forma,
          formaDoMotoboy: r.forma,
          ...(diferente ? { formaDiferente: true, justificativa: d.justificativa } : {}),
          valorCentavos: r.valorCentavos,
          quitou: true,
          sessaoId,
        },
        ip: quem.ip,
      });
      // Pago e Entregue: o pedido fecha na mesma transação.
      const fechado = await fecharPedidoNaTransacao(trx, r.pedidoId, quem.usuarioId, "pagamento.marcar_pago");
      return { entregaId: d.entregaId, pedidoId: r.pedidoId, fechado, repetido: false };
    }),
  );
}

/** A forma do caixa é a que o motoboy registrou (o cartão: débito ou crédito)? */
export const formaConfere = (doMotoboy: FormaNaEntrega, doCaixa: FormaDoCaixaNaEntrega) =>
  doMotoboy === "cartao" ? doCaixa === "debito" || doCaixa === "credito" : doMotoboy === doCaixa;
const NOME_DA_FORMA_DO_CAIXA: Record<FormaDoCaixaNaEntrega, string> = { dinheiro: "Dinheiro", pix: "Pix", debito: "Cartão de débito", credito: "Cartão de crédito" };

const horaCurta = (d: Date) => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

const esquemaFalta = z
  .object(
    {
      entregaId: z.number({ error: "Entrega inválida." }).int().positive().max(MAIOR_ID),
      justificativa: z
        .string({ error: "Escreva o que aconteceu." })
        .trim()
        .max(300, "No máximo 300 letras.")
        .regex(/^[^\p{Cc}]*$/u, "Texto com caractere inválido.")
        .refine((t) => letrasDe(t) >= 10, "Escreva o que aconteceu (ao menos 10 letras)."),
    },
    { error: "Falta em formato inválido." },
  )
  .strict();

/**
 * O caixa registra que o dinheiro (ou o comprovante) de um pedido não veio ou não bate (H68), com a justificativa. Avisa a
 * gerência, os sócios e o financeiro. Não marca Pago nem apaga nada; registrar de novo devolve o mesmo. Não pela pessoa que
 * entregou.
 */
export async function registrarFaltaDoMotoboy(db: Banco, ator: Ator | null, dados: unknown): Promise<RecebimentoNoCaixa> {
  const quem = await daUnidade(db, ator, "motoboys.organizar");
  const d = validar(esquemaFalta, dados);
  const dono = (await sql<{ pedido_id: number; saida_id: number; motoboy_id: number; por: number }>`
    SELECT r.pedido_id, e.saida_id, s.motoboy_id, r.por FROM entrega_recebimento r JOIN entrega e ON e.id = r.entrega_id JOIN entrega_saida s ON s.id = e.saida_id
    WHERE r.entrega_id = ${d.entregaId} AND s.unidade_id = ${quem.unidadeId}`.execute(db)).rows[0];
  if (!dono) throw new ErroDeRegra("nao_encontrado", "Recebimento não encontrado.");
  if (dono.motoboy_id === quem.usuarioId || dono.por === quem.usuarioId) throw new ErroDeRegra("sem_permissao", QUEM_ENTREGOU);
  return noBanco(() =>
    db.transaction().execute(async (trx) => {
      await sql`SELECT id FROM pedido WHERE id = ${dono.pedido_id} FOR UPDATE`.execute(trx);
      await sql`SELECT id FROM entrega_saida WHERE id = ${dono.saida_id} FOR UPDATE`.execute(trx);
      await sql`SELECT id FROM entrega WHERE id = ${d.entregaId} FOR UPDATE`.execute(trx);
      const [r] = await recebimentosNoCaixa(trx, quem.unidadeId, { entregaIds: [d.entregaId] });
      if (!r) throw new ErroDeRegra("nao_encontrado", "Recebimento não encontrado.");
      if (r.falta) return r;
      if (r.pago) throw new ErroDeRegra("conflito", `Este pedido já foi marcado Pago por ${r.pago.por}: não há falta a registrar.`);
      await sql`INSERT INTO entrega_recebimento_falta (entrega_id, justificativa, por) VALUES (${d.entregaId}, ${d.justificativa}, ${quem.usuarioId})`.execute(trx);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "motoboys.organizar",
        resultado: "permitido",
        alvoTipo: "entrega_recebimento",
        alvoId: d.entregaId,
        detalhes: { operacao: "falta_do_motoboy", pedidoId: r.pedidoId, motoboyId: r.motoboyId, forma: r.forma, valorCentavos: r.valorCentavos },
        ip: quem.ip,
      });
      // O alerta fica gravado: o pedido, nunca o nome de quem pediu online (LGPD; revisão do PR 493, 2ª rodada).
      const pedido = await pedidoNoTextoGravado(trx, r.pedidoId, null);
      await criarAlerta(trx, {
        unidadeId: quem.unidadeId,
        paraCargos: AVISADOS_DA_FALTA,
        tipo: "entrega.falta_no_recebimento",
        prioridade: "urgente",
        texto: `${r.motoboy} entregou o ${pedido} (${NOME_DA_FORMA_NA_ENTREGA[r.forma].toLocaleLowerCase("pt-BR")}, ${reais(r.valorCentavos)}) e o caixa registrou falta: "${d.justificativa}". O pedido continua esperando o Pago.`,
        dados: { pedidoId: r.pedidoId, entregaId: d.entregaId },
      });
      return (await recebimentosNoCaixa(trx, quem.unidadeId, { entregaIds: [d.entregaId] }))[0]!;
    }),
  );
}

// ---------------------------------------------------------------- os sócios: as contas suspensas (revisão do PR 414, M2)


/** As suspensões ainda sem liberação (só os sócios e o programador: `delivery.pagar_na_entrega`). */
export async function suspensoesDoPagarNaEntrega(db: Banco, ator: Ator | null): Promise<SuspensaoDoPagarNaEntrega[]> {
  const quem = await exigir(db, ator, "delivery.pagar_na_entrega", { tipo: "loja_na_entrega_liberacao" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const r = await sql<{ id: number; pedido_id: number; nome: string | null; bairro: string | null; motivo: string | null; nao_em: Date | null; cancelado_em: Date | null; decidido_em: Date | null }>`
    SELECT o.id, o.pedido_id, p.nome,
      (SELECT v.nome FROM loja_online_bairro_versao v WHERE v.bairro_id = o.bairro_id AND v.em <= o.criado_em ORDER BY v.id DESC LIMIT 1) AS bairro,
      (SELECT x.motivo FROM entrega e JOIN entrega_evento x ON x.entrega_id = e.id AND x.tipo = 'nao_entregue'
         WHERE e.pedido_id = o.pedido_id AND x.motivo IN ('ausente', 'recusou', 'endereco_errado') ORDER BY x.id DESC LIMIT 1) AS motivo,
      (SELECT x.em FROM entrega e JOIN entrega_evento x ON x.entrega_id = e.id AND x.tipo = 'nao_entregue'
         WHERE e.pedido_id = o.pedido_id AND x.motivo IN ('ausente', 'recusou', 'endereco_errado') ORDER BY x.id DESC LIMIT 1) AS nao_em,
      (SELECT c.em FROM loja_na_entrega_cancelamento c WHERE c.loja_pedido_id = o.id AND c.a_pedido_do_cliente) AS cancelado_em,
      (SELECT d.em FROM loja_na_entrega_decisao d WHERE d.loja_pedido_id = o.id AND d.suspende) AS decidido_em
    FROM loja_pedido_na_entrega n JOIN loja_pedido o ON o.id = n.loja_pedido_id JOIN pedido p ON p.id = o.pedido_id
    WHERE p.unidade_id = ${quem.unidadeId} AND loja_na_entrega_incidente(o.id)
      AND NOT EXISTS (SELECT 1 FROM loja_na_entrega_liberacao l WHERE l.loja_pedido_id = o.id)
    ORDER BY o.id DESC LIMIT 200`.execute(db);
  return r.rows.map((x) => ({
    lojaPedidoId: x.id,
    pedidoId: x.pedido_id,
    rotulo: `Entrega: ${primeiroNome(x.nome) ?? x.pedido_id}`,
    bairro: x.bairro,
    porque: x.nao_em
      ? `Não entregue: ${x.motivo ? (NOME_DO_MOTIVO[x.motivo as keyof typeof NOME_DO_MOTIVO] ?? x.motivo) : "sem motivo"}${x.cancelado_em ? ", depois cancelado a pedido do cliente" : ""}`
      : x.cancelado_em
        ? "Cancelado a pedido do cliente"
        : "Não entregue por outro motivo: os sócios decidiram suspender",
    em: (x.cancelado_em ?? x.nao_em ?? x.decidido_em)!.toISOString(),
  }));
}

const esquemaLiberar = z
  .object(
    {
      lojaPedidoId: z.number({ error: "Pedido inválido." }).int().positive().max(MAIOR_ID),
      motivo: z
        .string({ error: "Escreva o motivo da liberação." })
        .trim()
        .max(300, "No máximo 300 letras.")
        .regex(/^[^\p{Cc}]*$/u, "Texto com caractere inválido.")
        .refine((t) => letrasDe(t) >= 10, "Escreva o motivo da liberação (ao menos 10 letras)."),
    },
    { error: "Liberação em formato inválido." },
  )
  .strict();

/**
 * O sócio libera a conta e o telefone de um pedido não entregue ou cancelado (H74), com o motivo, na auditoria. Liberar de novo
 * o mesmo pedido devolve o mesmo. Não apaga nada: a suspensão fica no histórico com a liberação.
 */
export async function liberarPagarNaEntrega(db: Banco, ator: Ator | null, dados: unknown): Promise<{ lojaPedidoId: number; repetido: boolean }> {
  const quem = await exigir(db, ator, "delivery.pagar_na_entrega", { tipo: "loja_na_entrega_liberacao" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const d = validar(esquemaLiberar, dados);
  return db.transaction().execute(async (trx) => {
    const o = (await sql<{ pedido_id: number; incidente: boolean; liberado: boolean }>`
      SELECT o.pedido_id, loja_na_entrega_incidente(o.id) AS incidente, EXISTS (SELECT 1 FROM loja_na_entrega_liberacao l WHERE l.loja_pedido_id = o.id) AS liberado
      FROM loja_pedido o JOIN pedido p ON p.id = o.pedido_id JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id
      WHERE o.id = ${d.lojaPedidoId} AND p.unidade_id = ${quem.unidadeId}`.execute(trx)).rows[0];
    if (!o) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
    await sql`SELECT id FROM pedido WHERE id = ${o.pedido_id} FOR UPDATE`.execute(trx);
    if ((await sql`SELECT 1 FROM loja_na_entrega_liberacao WHERE loja_pedido_id = ${d.lojaPedidoId}`.execute(trx)).rows.length) return { lojaPedidoId: d.lojaPedidoId, repetido: true };
    if (!o.incidente) throw new ErroDeRegra("conflito", "Este pedido não suspendeu o pagar na entrega (foi entregue).");
    await sql`INSERT INTO loja_na_entrega_liberacao (loja_pedido_id, motivo, por) VALUES (${d.lojaPedidoId}, ${d.motivo}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "delivery.pagar_na_entrega",
      resultado: "permitido",
      alvoTipo: "loja_na_entrega_liberacao",
      alvoId: d.lojaPedidoId,
      detalhes: { operacao: "liberar_pagar_na_entrega", pedidoId: o.pedido_id, motivo: d.motivo },
      ip: quem.ip,
    });
    return { lojaPedidoId: d.lojaPedidoId, repetido: false };
  });
}

// ---------------------------------------------------------------- os sócios: o "Outro motivo" para decidir (H79)

/** Os Não entregue com "Outro motivo" de pedidos para pagar na entrega ainda sem a decisão dos sócios (`delivery.pagar_na_entrega`). */
export async function paraDecidirDoPagarNaEntrega(db: Banco, ator: Ator | null): Promise<ParaDecidirDoPagarNaEntrega[]> {
  const quem = await exigir(db, ator, "delivery.pagar_na_entrega", { tipo: "loja_na_entrega_decisao" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const r = await sql<{ id: number; pedido_id: number; nome: string | null; bairro: string | null; observacao: string | null; motoboy: string; em: Date }>`
    SELECT o.id, o.pedido_id, p.nome,
      (SELECT v.nome FROM loja_online_bairro_versao v WHERE v.bairro_id = o.bairro_id AND v.em <= o.criado_em ORDER BY v.id DESC LIMIT 1) AS bairro,
      x.observacao, u.nome AS motoboy, x.em
    FROM loja_pedido_na_entrega n JOIN loja_pedido o ON o.id = n.loja_pedido_id JOIN pedido p ON p.id = o.pedido_id
    JOIN LATERAL (SELECT y.observacao, y.em, y.por FROM entrega e JOIN entrega_evento y ON y.entrega_id = e.id AND y.tipo = 'nao_entregue'
                  WHERE e.pedido_id = o.pedido_id AND y.motivo = 'outro' ORDER BY y.id DESC LIMIT 1) x ON true
    JOIN usuario u ON u.id = x.por
    WHERE p.unidade_id = ${quem.unidadeId} AND loja_na_entrega_para_decidir(o.id)
    ORDER BY o.id DESC LIMIT 200`.execute(db);
  return r.rows.map((x) => ({
    lojaPedidoId: x.id,
    pedidoId: x.pedido_id,
    rotulo: `Entrega: ${primeiroNome(x.nome) ?? x.pedido_id}`,
    bairro: x.bairro,
    observacao: x.observacao,
    motoboy: x.motoboy,
    em: x.em.toISOString(),
  }));
}

const esquemaDecidir = z
  .object(
    {
      lojaPedidoId: z.number({ error: "Pedido inválido." }).int().positive().max(MAIOR_ID),
      suspender: z.boolean({ error: "Diga se suspende ou não." }),
      motivo: z
        .string({ error: "Escreva o motivo da decisão." })
        .trim()
        .max(300, "No máximo 300 letras.")
        .regex(/^[^\p{Cc}]*$/u, "Texto com caractere inválido.")
        .refine((t) => letrasDe(t) >= 10, "Escreva o motivo da decisão (ao menos 10 letras)."),
    },
    { error: "Decisão em formato inválido." },
  )
  .strict();

/**
 * O sócio decide se o Não entregue com "Outro motivo" suspende a conta e o telefone (H79), com o motivo, na auditoria. Uma vez
 * por pedido: decidir de novo devolve a decisão que ficou. "Suspender" vale como os outros incidentes (até um sócio liberar).
 */
export async function decidirPagarNaEntrega(db: Banco, ator: Ator | null, dados: unknown): Promise<{ lojaPedidoId: number; suspende: boolean; repetido: boolean }> {
  const quem = await exigir(db, ator, "delivery.pagar_na_entrega", { tipo: "loja_na_entrega_decisao" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const d = validar(esquemaDecidir, dados);
  return db.transaction().execute(async (trx) => {
    const o = (await sql<{ pedido_id: number }>`
      SELECT o.pedido_id FROM loja_pedido o JOIN pedido p ON p.id = o.pedido_id JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id
      WHERE o.id = ${d.lojaPedidoId} AND p.unidade_id = ${quem.unidadeId}`.execute(trx)).rows[0];
    if (!o) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
    await sql`SELECT id FROM pedido WHERE id = ${o.pedido_id} FOR UPDATE`.execute(trx);
    const ja = (await sql<{ suspende: boolean }>`SELECT suspende FROM loja_na_entrega_decisao WHERE loja_pedido_id = ${d.lojaPedidoId}`.execute(trx)).rows[0];
    if (ja) return { lojaPedidoId: d.lojaPedidoId, suspende: ja.suspende, repetido: true };
    if (!(await sql<{ x: boolean }>`SELECT loja_na_entrega_para_decidir(${d.lojaPedidoId}) AS x`.execute(trx)).rows[0]!.x)
      throw new ErroDeRegra("conflito", "Este pedido não tem um Não entregue por outro motivo para decidir.");
    await sql`INSERT INTO loja_na_entrega_decisao (loja_pedido_id, suspende, motivo, por) VALUES (${d.lojaPedidoId}, ${d.suspender}, ${d.motivo}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "delivery.pagar_na_entrega",
      resultado: "permitido",
      alvoTipo: "loja_na_entrega_decisao",
      alvoId: d.lojaPedidoId,
      detalhes: { operacao: "decidir_outro_motivo", pedidoId: o.pedido_id, suspende: d.suspender, motivo: d.motivo },
      ip: quem.ip,
    });
    return { lojaPedidoId: d.lojaPedidoId, suspende: d.suspender, repetido: false };
  });
}
