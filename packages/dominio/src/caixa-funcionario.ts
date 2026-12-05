/**
 * Conta e consumo do funcionário (E17 parte 4; RC-13 §3a; decisão 0038).
 *
 * - O percentual do desconto (hoje 15%) é só de dono e administrador, com histórico; mudar não muda
 *   pedidos antigos (cada desconto grava o percentual aplicado).
 * - "Conta do funcionário": o pedido fica pago para a loja e o valor vai para o saldo devedor dele. A
 *   conta é quitada no caixa (dinheiro, Pix, débito ou crédito), por inteiro ou em partes, nunca mais do
 *   que deve. O dinheiro entra na gaveta de quem recebe.
 * - O funcionário vê o próprio extrato (Minha conta); o gestor e o financeiro veem o de todos e o
 *   relatório do mês (consumo, desconto, conta e quitações).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { sessaoAbertaDe } from "./caixa";
import { reais, type ConsumoDoFuncionario, type ExtratoDoFuncionario, type LancamentoDaContaDoFuncionario } from "./caixa-comum";
import { porcentoDoFuncionario } from "./caixa-conta";
import { ErroDeRegra } from "./erros";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";

const MAIOR_ID = 2_147_483_647;

function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const r = esquema.safeParse(dados);
  if (!r.success) throw new ErroDeRegra("dados_invalidos", [...new Set(r.error.issues.map((i) => i.message))].join(" "));
  return r.data;
}

// ---------------------------------------------------------------- percentual

export async function verDescontoDoFuncionario(db: Banco, ator: Ator | null): Promise<{ porcento: number; podeMudar: boolean }> {
  const quem = await exigir(db, ator, "caixa.configurar", { tipo: "funcionario_desconto" });
  return { porcento: await porcentoDoFuncionario(db), podeMudar: pode(quem.cargoAtivo, "configuracao.gerenciar") };
}

const esquemaPorcento = z.object({ porcento: z.number({ error: "Porcentagem inválida." }).int("Porcentagem inteira, de 1 a 100.").min(1, "De 1 a 100.").max(100, "De 1 a 100.") }).strict();

/** Só dono e administrador (configuração do sistema). Vale para os descontos aplicados depois. */
export async function mudarDescontoDoFuncionario(db: Banco, ator: Ator | null, dados: unknown): Promise<{ porcento: number; podeMudar: boolean }> {
  const quem = await exigir(db, ator, "configuracao.gerenciar", { tipo: "funcionario_desconto" });
  const d = validar(esquemaPorcento, dados);
  const antes = await porcentoDoFuncionario(db);
  if (antes !== d.porcento) {
    await sql`INSERT INTO funcionario_desconto_config (porcento, por) VALUES (${d.porcento}, ${quem.usuarioId})`.execute(db);
    await auditar(db, { usuarioId: quem.usuarioId, acao: "configuracao.gerenciar", resultado: "permitido", alvoTipo: "funcionario_desconto", detalhes: { antes, depois: d.porcento }, ip: quem.ip });
  }
  return { porcento: d.porcento, podeMudar: true };
}

// ---------------------------------------------------------------- saldo e extrato

/** O que o funcionário deve: compras na conta (não estornadas) menos quitações. */
export async function saldoDoFuncionario(db: Banco, funcionarioId: number): Promise<number> {
  const r = await sql<{ saldo: string }>`
    SELECT (coalesce((SELECT sum(p.valor_centavos) FROM pedido_pagamento p WHERE p.funcionario_id = ${funcionarioId}
                       AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)), 0)
          - coalesce((SELECT sum(q.valor_centavos) FROM funcionario_conta_quitacao q WHERE q.funcionario_id = ${funcionarioId}), 0))::text AS saldo`.execute(db);
  return Number(r.rows[0]!.saldo);
}

async function montarExtrato(db: Banco, funcionarioId: number): Promise<ExtratoDoFuncionario> {
  const u = (await sql<{ nome: string }>`SELECT nome FROM usuario WHERE id = ${funcionarioId}`.execute(db)).rows[0];
  if (!u) throw new ErroDeRegra("nao_encontrado", "Funcionário não encontrado.");
  const compras = (
    await sql<{ em: Date; pedido_id: number; tipo: string; nome: string | null; itens: string[]; desconto: number | null; valor: number }>`
      SELECT p.em, p.pedido_id, x.tipo, x.nome,
        (SELECT array_agg((i.quantidade - coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0)) || 'x ' || pr.nome ORDER BY i.id)
           FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id AND r.estado = 'enviada' JOIN produto pr ON pr.id = i.produto_id
           WHERE r.pedido_id = p.pedido_id AND i.unitario_centavos IS NOT NULL) AS itens,
        (SELECT CASE WHEN d.tipo = 'funcionario' THEN d.porcento END FROM pedido_desconto d WHERE d.pedido_id = p.pedido_id ORDER BY d.id DESC LIMIT 1) AS desconto,
        p.valor_centavos AS valor
      FROM pedido_pagamento p JOIN pedido x ON x.id = p.pedido_id
      WHERE p.funcionario_id = ${funcionarioId} AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)
      ORDER BY p.em DESC LIMIT 500`.execute(db)
  ).rows;
  const quitacoes = (
    await sql<{ em: Date; forma: string; valor: number }>`SELECT em, forma, valor_centavos AS valor FROM funcionario_conta_quitacao WHERE funcionario_id = ${funcionarioId} ORDER BY em DESC LIMIT 500`.execute(db)
  ).rows;
  const lancamentos: LancamentoDaContaDoFuncionario[] = [
    ...compras.map((c) => ({
      tipo: "compra" as const,
      em: c.em.toISOString(),
      pedidoId: c.pedido_id,
      rotulo: c.tipo === "mesa" ? "Mesa" : c.nome ? `${c.tipo === "balcao" ? "Balcão" : "Retirada"}: ${c.nome}` : `Pedido ${c.pedido_id}`,
      itens: (c.itens ?? []).filter((t) => !t.startsWith("0x ")),
      descontoPorcento: c.desconto ?? 0,
      valorCentavos: c.valor,
    })),
    ...quitacoes.map((q) => ({ tipo: "pagamento" as const, em: q.em.toISOString(), forma: q.forma, valorCentavos: q.valor })),
  ].sort((a, b) => b.em.localeCompare(a.em));
  return { funcionarioId, nome: u.nome, saldoCentavos: await saldoDoFuncionario(db, funcionarioId), lancamentos };
}

/** O próprio extrato (qualquer pessoa com login, em Minha conta). */
export async function meuExtrato(db: Banco, ator: Ator | null): Promise<ExtratoDoFuncionario> {
  if (!ator) throw new ErroDeRegra("nao_autenticado", "Entre com seu usuário para continuar.");
  if (ator.segundoFator === "pendente") throw new ErroDeRegra("segundo_fator", "Confirme o código do aplicativo autenticador.");
  return montarExtrato(db, ator.usuarioId);
}

const esquemaFuncionario = z.object({ login: z.string().trim().min(1, "Digite o usuário do funcionário.").max(60) }).strict();

/**
 * Conta de um funcionário pelo usuário (login). O caixa, para receber, vê só o nome e quanto ele deve
 * (os itens de cada compra são do funcionário, do gestor e do financeiro); a consulta fica na auditoria.
 */
export async function extratoDoFuncionario(db: Banco, ator: Ator | null, dados: unknown): Promise<ExtratoDoFuncionario> {
  const completo = !!ator && pode(ator.cargoAtivo, "funcionarios.consumo");
  const quem = await exigir(db, ator, completo ? "funcionarios.consumo" : "pagamento.marcar_pago", { tipo: "funcionario_conta" });
  const d = validar(esquemaFuncionario, dados);
  const u = (await sql<{ id: number }>`SELECT id FROM usuario WHERE lower(login) = ${d.login.toLowerCase()}`.execute(db)).rows[0];
  if (!u) throw new ErroDeRegra("nao_encontrado", "Funcionário não encontrado.");
  await auditar(db, { usuarioId: quem.usuarioId, acao: completo ? "funcionarios.consumo" : "pagamento.marcar_pago", resultado: "permitido", alvoTipo: "funcionario_conta", alvoId: u.id, detalhes: { operacao: "ver_conta_funcionario" }, ip: quem.ip });
  const e = await montarExtrato(db, u.id);
  return completo ? e : { ...e, lancamentos: [] };
}

// ---------------------------------------------------------------- quitar no caixa

const esquemaQuitar = z
  .object({
    funcionarioId: z.number({ error: "Funcionário inválido." }).int().positive().max(MAIOR_ID),
    forma: z.enum(["dinheiro", "pix", "debito", "credito"], { error: "Escolha a forma de pagamento." }),
    valorCentavos: z.number({ error: "Valor inválido." }).int().min(1, "Informe o valor.").max(100_000_000),
    recebidoCentavos: z.number().int().min(1).max(100_000_000).optional(),
    bandeira: z.string().trim().min(2).max(30).optional(),
    comprovante: z
      .string()
      .trim()
      .regex(/^[0-9A-Za-z-]{4,40}$/, "Número do comprovante: de 4 a 40 letras ou números.")
      .optional(),
    chave: z.string().min(8).max(100).regex(/^[\x20-\x7e]+$/, "Chave inválida."),
  })
  .strict()
  .superRefine((d, ctx) => {
    if ((d.forma === "dinheiro") !== (d.recebidoCentavos !== undefined)) ctx.addIssue({ code: "custom", message: "Dinheiro: informe quanto foi entregue (troco só no dinheiro)." });
    if (d.recebidoCentavos !== undefined && d.recebidoCentavos < d.valorCentavos) ctx.addIssue({ code: "custom", message: "Entregou menos do que o valor a pagar." });
    const cartao = d.forma === "debito" || d.forma === "credito";
    if (cartao !== (d.bandeira !== undefined && d.comprovante !== undefined)) ctx.addIssue({ code: "custom", message: "Cartão: escolha a bandeira e digite o comprovante (só no cartão)." });
  });

/** Quita a conta do funcionário (inteira ou parte), no caixa aberto. Nunca mais do que ele deve. */
export async function quitarContaDoFuncionario(db: Banco, ator: Ator | null, dados: unknown): Promise<ExtratoDoFuncionario> {
  const quem = await exigir(db, ator, "pagamento.marcar_pago", { tipo: "funcionario_conta" });
  const d = validar(esquemaQuitar, dados);
  const repetido = (await sql<{ por: number; funcionario_id: number }>`SELECT por, funcionario_id FROM funcionario_conta_quitacao WHERE chave = ${d.chave}`.execute(db)).rows[0];
  if (repetido) {
    if (repetido.por !== quem.usuarioId || repetido.funcionario_id !== d.funcionarioId) throw new ErroDeRegra("conflito", "Chave já usada.");
    return montarExtrato(db, d.funcionarioId);
  }
  if (d.funcionarioId === quem.usuarioId) throw new ErroDeRegra("sem_permissao", "A própria conta é quitada com outro caixa.");
  const sessao = await sessaoAbertaDe(db, quem.usuarioId);
  if (!sessao || sessao.unidade_id !== quem.unidadeId) throw new ErroDeRegra("conflito", "Abra o caixa antes de receber (Início do turno).");
  await db.transaction().execute(async (trx) => {
    // Uma quitação por vez para o mesmo funcionário (trava consultiva pelo id dele).
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`conta_funcionario:${d.funcionarioId}`}))`.execute(trx);
    const junto = (await sql<{ por: number; funcionario_id: number }>`SELECT por, funcionario_id FROM funcionario_conta_quitacao WHERE chave = ${d.chave}`.execute(trx)).rows[0];
    if (junto) {
      if (junto.por !== quem.usuarioId || junto.funcionario_id !== d.funcionarioId) throw new ErroDeRegra("conflito", "Chave já usada.");
      return;
    }
    if ((await sql`SELECT 1 FROM caixa_sessao WHERE id = ${sessao.id} AND fechada_em IS NULL FOR SHARE`.execute(trx)).rows.length === 0)
      throw new ErroDeRegra("conflito", "Abra o caixa antes de receber (Início do turno).");
    const saldo = await saldoDoFuncionario(trx, d.funcionarioId);
    if (saldo <= 0) throw new ErroDeRegra("conflito", "Este funcionário não deve nada.");
    if (d.valorCentavos > saldo) throw new ErroDeRegra("conflito", `O valor é maior do que ele deve (${reais(saldo)}).`);
    await sql`INSERT INTO funcionario_conta_quitacao (funcionario_id, sessao_id, forma, bandeira, comprovante, valor_centavos, recebido_centavos, chave, por)
      VALUES (${d.funcionarioId}, ${sessao.id}, ${d.forma}, ${d.bandeira ?? null}, ${d.comprovante ?? null}, ${d.valorCentavos}, ${d.recebidoCentavos ?? null}, ${d.chave}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "pagamento.marcar_pago",
      resultado: "permitido",
      alvoTipo: "funcionario_conta",
      alvoId: d.funcionarioId,
      detalhes: { operacao: "quitar_conta_funcionario", forma: d.forma, valorCentavos: d.valorCentavos, saldoAntes: saldo, sessaoId: sessao.id },
      ip: quem.ip,
    });
  });
  return montarExtrato(db, d.funcionarioId);
}

// ---------------------------------------------------------------- relatório do mês

const esquemaMes = z.object({ mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mês no formato 2026-12.") }).strict();

/**
 * Consumo de cada funcionário no mês (fuso de São Paulo): pedidos com desconto de funcionário (consumo e
 * desconto), o que foi para a conta, o que foi quitado e o saldo de hoje. Gestor e financeiro.
 */
export async function relatorioDeConsumo(db: Banco, ator: Ator | null, dados: unknown): Promise<ConsumoDoFuncionario[]> {
  await exigir(db, ator, "funcionarios.consumo", { tipo: "funcionario_conta" });
  const d = validar(esquemaMes, dados);
  const r = await sql<{ id: number; nome: string; compras: number; consumo: string; desconto: string; conta: string; quitado: string }>`
    WITH periodo AS (
      SELECT (${`${d.mes}-01`}::date)::timestamp AT TIME ZONE 'America/Sao_Paulo' AS ini,
             ((${`${d.mes}-01`}::date + interval '1 month')::timestamp) AT TIME ZONE 'America/Sao_Paulo' AS fim
    ),
    descontos AS (
      SELECT DISTINCT ON (x.pedido_id) x.pedido_id, x.funcionario_id, x.porcento, x.em
      FROM pedido_desconto x ORDER BY x.pedido_id, x.id DESC
    ),
    consumo AS (
      SELECT ds.funcionario_id, ds.pedido_id,
        (SELECT coalesce(sum(i.unitario_centavos * (i.quantidade - coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0))), 0)
           FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id AND r.estado = 'enviada' WHERE r.pedido_id = ds.pedido_id AND i.unitario_centavos IS NOT NULL) AS itens,
        ds.porcento
      FROM descontos ds, periodo pe
      WHERE ds.funcionario_id IS NOT NULL AND ds.em >= pe.ini AND ds.em < pe.fim
    )
    SELECT u.id, u.nome,
      (SELECT count(*)::int FROM consumo c WHERE c.funcionario_id = u.id) AS compras,
      (SELECT coalesce(sum(c.itens), 0)::text FROM consumo c WHERE c.funcionario_id = u.id) AS consumo,
      (SELECT coalesce(sum(least(c.itens, floor((c.itens * c.porcento + 50) / 100))), 0)::text FROM consumo c WHERE c.funcionario_id = u.id) AS desconto,
      (SELECT coalesce(sum(p.valor_centavos), 0)::text FROM pedido_pagamento p, periodo pe WHERE p.funcionario_id = u.id AND p.em >= pe.ini AND p.em < pe.fim
         AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)) AS conta,
      (SELECT coalesce(sum(q.valor_centavos), 0)::text FROM funcionario_conta_quitacao q, periodo pe WHERE q.funcionario_id = u.id AND q.em >= pe.ini AND q.em < pe.fim) AS quitado
    FROM usuario u
    WHERE EXISTS (SELECT 1 FROM consumo c WHERE c.funcionario_id = u.id)
       OR EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.funcionario_id = u.id)
    ORDER BY u.nome`.execute(db);
  const saida: ConsumoDoFuncionario[] = [];
  for (const x of r.rows)
    saida.push({
      funcionarioId: x.id,
      nome: x.nome,
      compras: x.compras,
      consumoCentavos: Number(x.consumo),
      descontoCentavos: Number(x.desconto),
      naContaCentavos: Number(x.conta),
      quitadoCentavos: Number(x.quitado),
      saldoCentavos: await saldoDoFuncionario(db, x.id),
    });
  return saida.filter((x) => x.compras > 0 || x.naContaCentavos > 0 || x.quitadoCentavos > 0 || x.saldoCentavos !== 0);
}
