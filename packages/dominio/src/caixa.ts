/**
 * Sessão de caixa (E17 parte 1; RC-13 §1 e §4; decisão 0038).
 *
 * - Não se recebe sem sessão aberta. Uma sessão por operador e uma por terminal (índices únicos no
 *   banco). Abrir pede a lista de conferência do início do turno toda conferida e o fundo de troco
 *   contado por cédula e moeda; o sistema soma. Se o fundo for diferente do que o último fechamento
 *   deixou na gaveta daquele terminal, exige o motivo.
 * - Sangria e suprimento: valor, motivo e autorização de um supervisor ou gerente geral da loja (login e
 *   senha dele, outra pessoa que não o operador). Nada se apaga.
 * - Gaveta acima do limite da casa: a tela sugere sangria, sem mostrar quanto deveria haver (o
 *   fechamento é às cegas).
 * - Cofre (E18 parte 2): cada sangria e o dinheiro que sai no fechamento vão num envelope numerado; o
 *   gerente reconta depois (caixa-fechamento.ts). Sangria maior do que o esperado não é recusada (a
 *   recusa contaria ao operador quanto há): entra e vira alerta para o gerente.
 * - Fechar: o operador conta o dinheiro sem ver o esperado e diz o que fica de troco. Na mesma
 *   transação o sistema grava a apuração (esperado e diferença, E18). Depois que todos os envelopes do caixa
 *   forem recontados (decisão 0069): dentro da tolerância fica conferido sozinho; acima, espera o gerente e vai
 *   um alerta para gerente, dono e administrador (caixa-fechamento.ts). O operador só vê "fechamento registrado".
 * - Toque duplo e reenvio não duplicam (chave em cada ação).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { conferirAutorizacaoDoCelular, consumirAutorizacao } from "./caixa-autorizacao";
import { vigiarDiferenca } from "./caixa-vigia";
import { CARGOS_AVISADOS_DA_TOLERANCIA, CHECKLIST_PADRAO, CODIGO_ENVELOPE_REPETIDO, CODIGO_OPERADOR_OUTRO, CODIGO_JA_LANCADO, CODIGO_JA_LANCADO_OUTRO_TURNO, CODIGO_TURNO_OUTRO, DINHEIRO, LIMITE_GAVETA_PADRAO, TOLERANCIA_PADRAO, MAX_POR_CEDULA, MSG_OPERADOR_OUTRO, MSG_TURNO_OUTRO, reais, somarContagem, type AjustesDoCaixa, type Contagem, type RespostaDoMovimento, type SessaoDoCaixa, type SituacaoDoCaixa } from "./caixa-comum";
import { ErroDeRegra } from "./erros";
import { CARGOS_QUE_LIBERAM } from "./pedidos";
import { cargosVigentes, conferirLoginESenha, exigir, type Ator } from "./sessao";
import { exigeSegundoFator, QUEM_TEM_SEGUNDO_FATOR } from "./permissoes";
import { caixaCego, PARA_A_GERENCIA, paraQuemNaoVeTudo, paraQuemVeTudo } from "./caixa-cego";
import { validar } from "./validar";

const MAIOR_ID = 2_147_483_647;
const MAX_CENTAVOS = 100_000_000;
const NOME_TERMINAL_PADRAO = "Caixa 1";

const chave = z
  .string({ error: "Chave inválida." })
  .min(8, "Chave inválida.")
  .max(100, "Chave inválida.")
  .regex(/^[\x20-\x7e]+$/, "Chave inválida.");
const texto = (rotulo: string, min: number, max: number) =>
  z
    .string({ error: `${rotulo} inválido.` })
    .transform((s) => s.trim())
    .pipe(
      z
        .string()
        .min(min, `${rotulo}: escreva pelo menos ${min} letras.`)
        .max(max, `${rotulo}: no máximo ${max} letras.`)
        .refine((v) => !/\p{Cc}/u.test(v), `${rotulo} com caractere inválido.`),
    );
const contagem = z
  .record(z.string(), z.number({ error: "Quantidade inválida." }).int("Quantidade inválida.").min(0, "Quantidade inválida.").max(MAX_POR_CEDULA, "Quantidade grande demais."), {
    error: "Contagem inválida.",
  })
  .refine((c) => Object.keys(c).every((k) => (DINHEIRO as readonly number[]).some((v) => String(v) === k)), "Use só cédulas e moedas do real.");
/**
 * O turno (a sessão do caixa) que a tela mostrava quando a pessoa agiu (revisão do PR 784, L2 e L3). Pela API (as rotas da
 * gestão) é obrigatório (`exigirTurno`): uma aba antiga, com o JavaScript de antes em cache, não manda e é recusada. Dentro do
 * servidor (testes de domínio, semente, treino) a função aceita sem ele.
 */
const turno = z.number({ error: "Turno inválido." }).int("Turno inválido.").positive("Turno inválido.").max(MAIOR_ID, "Turno inválido.").optional();
/**
 * A tela mandou o turno e ele não é o turno aberto de quem está logado agora: outra pessoa entrou em outra aba do mesmo
 * navegador (o pedido sai com o login dela), ou o turno fechou. Recusa com `turno_outro`: nada mexe no caixa errado. Com
 * `exigir` (a API), sem o turno também é `turno_outro` quando há caixa aberto: é a aba antiga, de antes desta regra.
 */
export function conferirTurnoDaTela(aberta: { id: number } | null, turnoDaTela: number | undefined, exigir = false): void {
  // Sem turno e sem caixa aberto, segue para a recusa de sempre ("Abra o caixa antes."): nada mexeria em caixa nenhum.
  if (turnoDaTela === undefined ? exigir && aberta !== null : aberta?.id !== turnoDaTela) throw new ErroDeRegra("conflito", MSG_TURNO_OUTRO, { codigo: CODIGO_TURNO_OUTRO });
}
/** `exigirTurno`: pela API, o turno da tela é obrigatório (revisão do PR 784). */
export type OpcoesDoTurno = { exigirTurno?: boolean };
/** `exigirOperador`: pela API, "Abrir o caixa" manda o operador que a tela viu ao abrir a página (revisão do PR 784, L-b). */
export type OpcoesDoOperador = { exigirOperador?: boolean };

const envelope = z
  .string({ error: "Número do envelope inválido." })
  .transform((s) => s.trim())
  .pipe(z.string().regex(/^[0-9A-Za-z-]{1,20}$/, "Número do envelope: só letras, números e traço (até 20)."));
/** Senha de quem está ao lado, ou a autorização aprovada pelo celular do gerente (E18 parte 3). */
export const autorizacaoDoCaixa = z.union(
  [
    z.object({ login: z.string(), senha: z.string() }).strict(),
    z.object({ autorizacaoId: z.number().int().positive().max(MAIOR_ID) }).strict(),
  ],
  { error: "Autorização em formato inválido." },
);
const autorizacao = autorizacaoDoCaixa;

/** Contagem só com o que tem quantidade (o banco guarda assim). */
const limpa = (c: Contagem): Record<string, number> => Object.fromEntries(Object.entries(c).filter(([, q]) => (q ?? 0) > 0)) as Record<string, number>;

const mesmaContagem = (a: Contagem, b: Contagem) => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => (a[k] ?? 0) === (b[k] ?? 0));

async function daUnidade(db: Banco, ator: Ator | null, acao: "caixa.operar" | "caixa.configurar") {
  const quem = await exigir(db, ator, acao, { tipo: "caixa" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

// ---------------------------------------------------------------- ajustes

/** Os ajustes do caixa em vigor na loja (o último salvo; sem nenhum, os padrões). A mesma tolerância no fechamento e na contagem surpresa. */
export async function configDaUnidade(db: Banco, unidadeId: number): Promise<{ limiteGavetaCentavos: number; toleranciaCentavos: number; checklist: string[] }> {
  const r = await sql<{ limite: number; tolerancia: number; checklist: string[] }>`
    SELECT limite_gaveta_centavos AS limite, tolerancia_centavos AS tolerancia, checklist FROM caixa_config
    WHERE unidade_id = ${unidadeId} ORDER BY id DESC LIMIT 1`.execute(db);
  const c = r.rows[0];
  return c
    ? { limiteGavetaCentavos: c.limite, toleranciaCentavos: c.tolerancia, checklist: c.checklist }
    : { limiteGavetaCentavos: LIMITE_GAVETA_PADRAO, toleranciaCentavos: TOLERANCIA_PADRAO, checklist: [...CHECKLIST_PADRAO] };
}

/** Os terminais da loja; o primeiro ("Caixa 1") nasce sozinho, com quem abriu a tela como autor. */
async function terminaisDaUnidade(db: Banco, quem: Ator & { unidadeId: number }): Promise<{ id: number; nome: string }[]> {
  const lista = async () =>
    (
      await sql<{ id: number; nome: string }>`SELECT t.id, t.nome FROM caixa_terminal t WHERE t.unidade_id = ${quem.unidadeId}
        AND coalesce((SELECT NOT e.ativo FROM caixa_terminal_estado e WHERE e.terminal_id = t.id ORDER BY e.id DESC LIMIT 1), false) = false ORDER BY t.id`.execute(db)
    ).rows;
  const r = await lista();
  if (r.length) return r;
  // Só cria o primeiro: se a loja desativou todos, a lista fica vazia até o gerente criar outro. Já há terminal (outra aba
  // pode tê-lo criado agora, entre a leitura acima e esta): lê de novo, não devolve a lista vazia de antes (duas telas do
  // caixa abertas juntas pela primeira vez: uma via "nenhum terminal"; teste de tela clube-comanda, CI do PR 516).
  if ((await sql`SELECT 1 FROM caixa_terminal WHERE unidade_id = ${quem.unidadeId} LIMIT 1`.execute(db)).rows.length) return lista();
  const novo = await sql<{ id: number }>`INSERT INTO caixa_terminal (unidade_id, nome, por) VALUES (${quem.unidadeId}, ${NOME_TERMINAL_PADRAO}, ${quem.usuarioId})
    ON CONFLICT (unidade_id, lower(btrim(nome))) DO NOTHING RETURNING id`.execute(db);
  if (novo.rows[0])
    await auditar(db, { usuarioId: quem.usuarioId, acao: "caixa.configurar", resultado: "permitido", alvoTipo: "caixa_terminal", alvoId: novo.rows[0].id, detalhes: { nome: NOME_TERMINAL_PADRAO, automatico: true }, ip: quem.ip });
  return lista();
}

export async function lerAjustesDoCaixa(db: Banco, ator: Ator | null): Promise<AjustesDoCaixa> {
  const quem = await daUnidade(db, ator, "caixa.configurar");
  const terminais = await terminaisDaUnidade(db, quem);
  const desativados = (
    await sql<{ id: number; nome: string }>`SELECT t.id, t.nome FROM caixa_terminal t WHERE t.unidade_id = ${quem.unidadeId}
      AND (SELECT NOT e.ativo FROM caixa_terminal_estado e WHERE e.terminal_id = t.id ORDER BY e.id DESC LIMIT 1) ORDER BY t.id`.execute(db)
  ).rows;
  const c = await configDaUnidade(db, quem.unidadeId);
  return { limiteGavetaCentavos: c.limiteGavetaCentavos, toleranciaCentavos: c.toleranciaCentavos, checklist: c.checklist, terminais, desativados };
}

const esquemaAjustes = z
  .object({
    limiteGavetaCentavos: z
      .number({ error: "Limite da gaveta inválido." })
      .int("Limite da gaveta inválido.")
      .min(1000, "O limite da gaveta é de pelo menos R$ 10,00.")
      .max(MAX_CENTAVOS, "Limite da gaveta grande demais."),
    toleranciaCentavos: z
      .number({ error: "Tolerância inválida." })
      .int("Tolerância inválida.")
      .min(0, "Tolerância inválida.")
      .max(100_000, "A tolerância é de no máximo R$ 1.000,00.")
      .optional(),
    checklist: z.array(texto("Item da lista", 3, 120), { error: "Lista inválida." }).max(30, "No máximo 30 itens na lista."),
  })
  .strict();

/** Gerente muda o limite da gaveta e a lista do início do turno (histórico: vale a última). */
export async function salvarAjustesDoCaixa(db: Banco, ator: Ator | null, dados: unknown): Promise<AjustesDoCaixa> {
  const quem = await daUnidade(db, ator, "caixa.configurar");
  const d0 = validar(esquemaAjustes, dados);
  const atual = await configDaUnidade(db, quem.unidadeId);
  const d = { ...d0, toleranciaCentavos: d0.toleranciaCentavos ?? atual.toleranciaCentavos };
  if (
    atual.limiteGavetaCentavos !== d.limiteGavetaCentavos ||
    atual.toleranciaCentavos !== d.toleranciaCentavos ||
    JSON.stringify(atual.checklist) !== JSON.stringify(d.checklist)
  ) {
    await sql`INSERT INTO caixa_config (unidade_id, limite_gaveta_centavos, tolerancia_centavos, checklist, por)
      VALUES (${quem.unidadeId}, ${d.limiteGavetaCentavos}, ${d.toleranciaCentavos}, ${JSON.stringify(d.checklist)}::jsonb, ${quem.usuarioId})`.execute(db);
    await auditar(db, { usuarioId: quem.usuarioId, acao: "caixa.configurar", resultado: "permitido", alvoTipo: "caixa_config", detalhes: { ...d }, ip: quem.ip });
    // Mudar a tolerância muda o que chega como alerta: os sócios e o administrador ficam sabendo (decisões 0039 e 0041).
    if (atual.toleranciaCentavos !== d.toleranciaCentavos)
      await criarAlerta(db, {
        unidadeId: quem.unidadeId,
        paraCargos: [...CARGOS_AVISADOS_DA_TOLERANCIA],
        tipo: "caixa.tolerancia",
        prioridade: "normal",
        texto: `${quem.nome} mudou a tolerância do fechamento do caixa de ${reais(atual.toleranciaCentavos)} para ${reais(d.toleranciaCentavos)}.`,
        dados: { de: atual.toleranciaCentavos, para: d.toleranciaCentavos, por: quem.usuarioId },
      });
  }
  return lerAjustesDoCaixa(db, ator);
}

const esquemaTerminal = z.object({ nome: texto("Nome do terminal", 1, 30) }).strict();

export async function criarTerminal(db: Banco, ator: Ator | null, dados: unknown): Promise<{ id: number; nome: string }> {
  const quem = await daUnidade(db, ator, "caixa.configurar");
  const d = validar(esquemaTerminal, dados);
  await terminaisDaUnidade(db, quem);
  const r = await sql<{ id: number; nome: string }>`INSERT INTO caixa_terminal (unidade_id, nome, por) VALUES (${quem.unidadeId}, ${d.nome}, ${quem.usuarioId})
    ON CONFLICT (unidade_id, lower(btrim(nome))) DO NOTHING RETURNING id, nome`.execute(db);
  if (!r.rows[0]) throw new ErroDeRegra("conflito", `Já existe um terminal chamado "${d.nome}".`);
  await auditar(db, { usuarioId: quem.usuarioId, acao: "caixa.configurar", resultado: "permitido", alvoTipo: "caixa_terminal", alvoId: r.rows[0].id, detalhes: { nome: d.nome }, ip: quem.ip });
  return r.rows[0];
}

const esquemaAtivar = z
  .object({ terminalId: z.number({ error: "Terminal inválido." }).int().positive().max(MAIOR_ID), ativo: z.boolean({ error: "Diga se ativa ou desativa." }) })
  .strict();

async function desativado(db: Banco, terminalId: number): Promise<boolean> {
  const r = await sql<{ ativo: boolean }>`SELECT ativo FROM caixa_terminal_estado WHERE terminal_id = ${terminalId} ORDER BY id DESC LIMIT 1`.execute(db);
  return r.rows[0]?.ativo === false;
}

/**
 * Desativa um terminal (some da abertura; o histórico fica) ou o reativa (desfazer). Terminal com caixa
 * aberto não desativa. Vale o último evento.
 */
export async function ativarTerminal(db: Banco, ator: Ator | null, dados: unknown): Promise<AjustesDoCaixa> {
  const quem = await daUnidade(db, ator, "caixa.configurar");
  const d = validar(esquemaAtivar, dados);
  await db.transaction().execute(async (trx) => {
    const t = (await sql<{ unidade_id: number }>`SELECT unidade_id FROM caixa_terminal WHERE id = ${d.terminalId} FOR UPDATE`.execute(trx)).rows[0];
    if (!t || t.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Terminal não encontrado.");
    if (!(await desativado(trx, d.terminalId)) === d.ativo) return;
    if (!d.ativo && (await sql`SELECT 1 FROM caixa_sessao WHERE terminal_id = ${d.terminalId} AND fechada_em IS NULL`.execute(trx)).rows.length)
      throw new ErroDeRegra("conflito", "Este terminal está com o caixa aberto. Feche o caixa antes.");
    await sql`INSERT INTO caixa_terminal_estado (terminal_id, ativo, por) VALUES (${d.terminalId}, ${d.ativo}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "caixa.configurar", resultado: "permitido", alvoTipo: "caixa_terminal", alvoId: d.terminalId, detalhes: { operacao: d.ativo ? "reativar" : "desativar" }, ip: quem.ip });
  });
  return lerAjustesDoCaixa(db, ator);
}

// ---------------------------------------------------------------- situação

/**
 * Dinheiro que deveria estar na gaveta: fundo + suprimentos − sangrias + recebido em dinheiro − estornos
 * em dinheiro + quitações de funcionário em dinheiro − quitações estornadas em dinheiro. Só para o servidor (aviso de gaveta cheia e conferências); nunca vai para a tela do operador.
 */
export async function dinheiroEsperado(db: Banco, sessaoId: number, ate?: Date | string): Promise<number> {
  // `ate`: o esperado naquele instante (contagem surpresa: a hora em que a contagem começou).
  // Texto vindo do banco guarda os microssegundos (Date do JavaScript só tem milissegundos).
  const limite = ate ? sql`${typeof ate === "string" ? ate : ate.toISOString()}::timestamptz` : sql`'infinity'::timestamptz`;
  const r = await sql<{ total: string }>`
    SELECT (s.fundo_centavos
      + coalesce((SELECT sum(CASE m.tipo WHEN 'suprimento' THEN m.valor_centavos ELSE -m.valor_centavos END) FROM caixa_movimento m WHERE m.sessao_id = s.id AND m.em <= ${limite}), 0)
      -- Recebido em dinheiro nesta sessão (o troco já saiu: conta só o valor da conta).
      + coalesce((SELECT sum(p.valor_centavos) FROM pedido_pagamento p WHERE p.sessao_id = s.id AND p.forma = 'dinheiro' AND p.em <= ${limite}), 0)
      -- Dinheiro devolvido por estorno feito nesta sessão.
      - coalesce((SELECT sum(p.valor_centavos) FROM pedido_pagamento_estorno e JOIN pedido_pagamento p ON p.id = e.pagamento_id
                  WHERE e.sessao_id = s.id AND p.forma = 'dinheiro' AND e.em <= ${limite}), 0)
      -- Conta de funcionário quitada em dinheiro nesta sessão.
      + coalesce((SELECT sum(q.valor_centavos) FROM funcionario_conta_quitacao q WHERE q.sessao_id = s.id AND q.forma = 'dinheiro' AND q.em <= ${limite}), 0)
      -- Quitação estornada nesta sessão (E18): o dinheiro volta para o funcionário.
      - coalesce((SELECT sum(q.valor_centavos) FROM funcionario_quitacao_estorno e JOIN funcionario_conta_quitacao q ON q.id = e.quitacao_id
                  WHERE e.sessao_id = s.id AND q.forma = 'dinheiro' AND e.em <= ${limite}), 0)
    )::text AS total
    FROM caixa_sessao s WHERE s.id = ${sessaoId}`.execute(db);
  return Number(r.rows[0]?.total ?? 0);
}

/** A sessão aberta do operador (ou nula). */
export async function sessaoAbertaDe(db: Banco, operadorId: number): Promise<{ id: number; unidade_id: number; terminal_id: number } | null> {
  const r = await sql<{ id: number; unidade_id: number; terminal_id: number }>`
    SELECT id, unidade_id, terminal_id FROM caixa_sessao WHERE operador_id = ${operadorId} AND fechada_em IS NULL`.execute(db);
  return r.rows[0] ?? null;
}

export async function situacaoDoCaixa(db: Banco, ator: Ator | null): Promise<SituacaoDoCaixa> {
  const quem = await daUnidade(db, ator, "caixa.operar");
  const config = await configDaUnidade(db, quem.unidadeId);
  const terminais = await terminaisDaUnidade(db, quem);
  const ocupados = (
    await sql<{ terminal_id: number; nome: string }>`
      SELECT s.terminal_id, u.nome FROM caixa_sessao s JOIN usuario u ON u.id = s.operador_id
      WHERE s.unidade_id = ${quem.unidadeId} AND s.fechada_em IS NULL`.execute(db)
  ).rows;
  const base = {
    terminais: terminais.map((t) => ({ ...t, ocupadoPor: ocupados.find((o) => o.terminal_id === t.id)?.nome ?? null })),
    checklist: config.checklist,
    limiteGavetaCentavos: config.limiteGavetaCentavos,
    operadorId: quem.usuarioId,
  };
  const aberta = await sessaoAbertaDe(db, quem.usuarioId);
  if (!aberta || aberta.unidade_id !== quem.unidadeId) return { sessao: null, ...base };
  return { sessao: await lerSessao(db, aberta.id, config.limiteGavetaCentavos), ...base };
}

async function lerSessao(db: Banco, sessaoId: number, limite: number): Promise<SessaoDoCaixa> {
  const s = (
    await sql<{ id: number; terminal_id: number; terminal: string; aberta_em: Date }>`
      SELECT s.id, s.terminal_id, t.nome AS terminal, s.aberta_em
      FROM caixa_sessao s JOIN caixa_terminal t ON t.id = s.terminal_id WHERE s.id = ${sessaoId}`.execute(db)
  ).rows[0]!;
  const movimentos = (
    await sql<{ id: number; tipo: "sangria" | "suprimento"; motivo: string; autorizou: string; em: Date }>`
      SELECT m.id, m.tipo, m.motivo, u.nome AS autorizou, m.em
      FROM caixa_movimento m JOIN usuario u ON u.id = m.autorizado_por WHERE m.sessao_id = ${sessaoId} ORDER BY m.id`.execute(db)
  ).rows;
  return {
    id: s.id,
    terminal: { id: s.terminal_id, nome: s.terminal },
    abertaEm: s.aberta_em.toISOString(),
    // O fundo e o valor das sangrias não voltam para a tela depois de lançados (E18, decisão 0039).
    movimentos: movimentos.map((m) => ({ id: m.id, tipo: m.tipo, motivo: m.motivo, autorizadoPor: m.autorizou, em: m.em.toISOString() })),
    gavetaCheia: (await dinheiroEsperado(db, sessaoId)) > limite,
    pixAguardando: Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM pix_cobranca WHERE sessao_id = ${sessaoId} AND estado = 'aguardando'`.execute(db)).rows[0]!.n),
  };
}

// ---------------------------------------------------------------- abrir

const esquemaAbrir = z
  .object({
    terminalId: z.number({ error: "Escolha o terminal." }).int().positive().max(MAIOR_ID),
    fundo: contagem,
    checklist: z.array(z.string(), { error: "Confira a lista do início do turno." }).max(30),
    justificativa: texto("Motivo", 3, 300).optional(),
    chave,
    // O operador que a tela viu ao abrir a página (revisão do PR 784, L-b): pela API é obrigatório; outro, `operador_outro`.
    operador: z.number({ error: "Operador inválido." }).int().positive().max(MAIOR_ID).optional(),
  })
  .strict();

/**
 * Abre o caixa. Repetir com a mesma chave devolve a mesma sessão. A lista que vem da tela tem de ser
 * a lista de agora, toda conferida (mudou no meio: confira de novo).
 */
export async function abrirCaixa(db: Banco, ator: Ator | null, dados: unknown, opcoes: OpcoesDoOperador = {}): Promise<SituacaoDoCaixa> {
  const quem = await daUnidade(db, ator, "caixa.operar");
  const d = validar(esquemaAbrir, dados);
  // A aba antiga: o operador que a tela viu não é quem está logado agora (outra pessoa entrou em outra aba); sem o operador
  // (o JavaScript de antes), também. Nada abre no nome de outra pessoa.
  if (d.operador === undefined ? opcoes.exigirOperador : d.operador !== quem.usuarioId)
    throw new ErroDeRegra("conflito", MSG_OPERADOR_OUTRO, { codigo: CODIGO_OPERADOR_OUTRO });
  const fundo = somarContagem(d.fundo);
  if (fundo > MAX_CENTAVOS) throw new ErroDeRegra("dados_invalidos", "Fundo de troco grande demais.");
  const config = await configDaUnidade(db, quem.unidadeId);
  await terminaisDaUnidade(db, quem);
  try {
    await db.transaction().execute(async (trx) => {
      // A trava do terminal põe em fila duas aberturas no mesmo terminal (o índice único é a garantia).
      const t = (await sql<{ unidade_id: number }>`SELECT unidade_id FROM caixa_terminal WHERE id = ${d.terminalId} FOR UPDATE`.execute(trx)).rows[0];
      if (!t || t.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Terminal não encontrado.");
      if (await desativado(trx, d.terminalId))
        throw new ErroDeRegra("conflito", "Este terminal foi desativado. Escolha outro.");
      // Depois da trava: o toque duplo que chegou junto acha a sessão que o primeiro gravou.
      const repetida = (
        await sql<{ operador_id: number; terminal_id: number; fundo: Contagem }>`SELECT operador_id, terminal_id, fundo_detalhe AS fundo FROM caixa_sessao WHERE chave = ${d.chave}`.execute(trx)
      ).rows[0];
      if (repetida) {
        if (repetida.operador_id !== quem.usuarioId) throw new ErroDeRegra("conflito", "Chave já usada.");
        // Mudou o terminal ou a contagem depois de a resposta se perder: não responde "aberto" para o que não foi gravado.
        if (repetida.terminal_id !== d.terminalId || !mesmaContagem(repetida.fundo, d.fundo))
          throw new ErroDeRegra(
            "conflito",
            "O seu caixa já tinha sido aberto na primeira tentativa, com outro terminal ou outra contagem do troco; a mudança de agora não foi gravada. Atualize a tela para ver o caixa aberto e avise o gerente se a contagem certa é a de agora.",
          );
        return;
      }
      if (await sessaoAbertaDe(trx, quem.usuarioId)) throw new ErroDeRegra("conflito", "Você já tem um caixa aberto. Feche-o antes de abrir outro.");
      const ocupado = (await sql<{ nome: string }>`SELECT u.nome FROM caixa_sessao s JOIN usuario u ON u.id = s.operador_id
        WHERE s.terminal_id = ${d.terminalId} AND s.fechada_em IS NULL`.execute(trx)).rows[0];
      if (ocupado) throw new ErroDeRegra("conflito", `Este terminal já está aberto por ${ocupado.nome}.`);
      if (JSON.stringify(d.checklist) !== JSON.stringify(config.checklist))
        throw new ErroDeRegra("conflito", "A lista do início do turno mudou. Confira a lista de novo.");
      const anterior = (
        await sql<{ deixado: number }>`SELECT f.deixado_centavos AS deixado FROM caixa_fechamento f JOIN caixa_sessao s ON s.id = f.sessao_id
          WHERE s.terminal_id = ${d.terminalId} ORDER BY f.em DESC, s.id DESC LIMIT 1`.execute(trx)
      ).rows[0]?.deixado;
      if (anterior !== undefined && anterior !== fundo && !d.justificativa) {
        const dif = fundo - anterior;
        throw new ErroDeRegra(
          "dados_invalidos",
          `O fundo contado (${reais(fundo)}) é diferente do que ficou no último fechamento deste terminal: ${dif > 0 ? "sobram" : "faltam"} ${reais(Math.abs(dif))}. Escreva o motivo.`,
        );
      }
      const s = await sql<{ id: number }>`
        INSERT INTO caixa_sessao (unidade_id, terminal_id, operador_id, fundo_centavos, fundo_detalhe, anterior_centavos, justificativa, checklist, chave)
        VALUES (${quem.unidadeId}, ${d.terminalId}, ${quem.usuarioId}, ${fundo}, ${JSON.stringify(limpa(d.fundo))}::jsonb, ${anterior ?? null},
          ${anterior !== undefined && anterior !== fundo ? d.justificativa! : null}, ${JSON.stringify(config.checklist)}::jsonb, ${d.chave})
        RETURNING id`.execute(trx);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "caixa.operar",
        resultado: "permitido",
        alvoTipo: "caixa_sessao",
        alvoId: s.rows[0]!.id,
        detalhes: { operacao: "abrir", terminalId: d.terminalId, fundoCentavos: fundo, anteriorCentavos: anterior ?? null },
        ip: quem.ip,
      });
    });
  } catch (e) {
    // Duas aberturas ao mesmo tempo: o índice único segura a segunda.
    const pg = e as { code?: string; constraint?: string };
    if (pg.code === "23505" && pg.constraint === "caixa_sessao_chave_key") throw new ErroDeRegra("conflito", "Chave já usada.");
    if (pg.code === "23505") throw new ErroDeRegra("conflito", "Este terminal ou este operador já tem um caixa aberto.");
    throw e;
  }
  return situacaoDoCaixa(db, ator);
}

// ---------------------------------------------------------------- sangria e suprimento

const esquemaMovimento = z
  .object({
    tipo: z.enum(["sangria", "suprimento"], { error: "Escolha: sangria ou suprimento." }),
    valorCentavos: z.number({ error: "Valor inválido." }).int("Valor inválido.").min(1, "Informe o valor.").max(MAX_CENTAVOS, "Valor grande demais."),
    motivo: texto("Motivo", 3, 200),
    envelope: envelope.optional(),
    autorizacao,
    chave,
    turno,
  })
  .strict()
  .refine((d) => d.tipo !== "sangria" || d.envelope, { message: "Diga o número do envelope da sangria." });

/**
 * Quem autoriza: supervisor ou gerência (sócio gerente e gerente) da loja, com login e senha, e não o próprio
 * operador. Ou a autorização pedida pelo sistema e aprovada no celular dele (caixa-autorizacao.ts), para esta
 * operação exata. Quem tem cargo com segundo fator (sócios e administrador, decisão 0041) só autoriza pelo
 * celular: a senha sozinha não basta. A exceção da venda sem saldo (na própria sessão, com o segundo fator
 * confirmado) não cabe aqui, porque o operador do caixa nunca autoriza a si mesmo (separação de funções).
 */
export async function conferirQuemAutoriza(
  db: Banco,
  quem: Ator & { unidadeId: number },
  dados: unknown,
  contexto: Record<string, unknown>,
  alvo: { tipo: string; id: number },
): Promise<{ id: number; nome: string; autorizacaoId?: number }> {
  // Pelo celular: confere aqui; a operação gasta na transação dela (consumirAutorizacao).
  if (dados && typeof dados === "object" && "autorizacaoId" in dados && typeof dados.autorizacaoId === "number")
    return conferirAutorizacaoDoCelular(db, quem, dados.autorizacaoId, contexto, alvo);
  let u: { id: number; nome: string };
  try {
    u = await conferirLoginESenha(db, dados, { ip: quem.ip }, "caixa.autorizar", { pedidoPor: quem.usuarioId, ...contexto }, alvo);
  } catch (e) {
    if (e instanceof ErroDeRegra && e.codigo === "nao_autenticado") throw new ErroDeRegra("sem_permissao", "Login ou senha de quem autoriza incorretos.");
    throw e;
  }
  const recusar = async (motivo: string, mensagem: string) => {
    await auditar(db, { usuarioId: u.id, acao: "caixa.autorizar", resultado: "recusado", alvoTipo: alvo.tipo, alvoId: alvo.id, detalhes: { motivo, pedidoPor: quem.usuarioId, ...contexto }, ip: quem.ip });
    throw new ErroDeRegra("sem_permissao", mensagem);
  };
  if (u.id === quem.usuarioId) await recusar("propria", "Quem autoriza precisa ser outra pessoa, não o operador do caixa.");
  const vigentes = await cargosVigentes(db, u.id);
  const cargo = vigentes.find((c) => c.unidadeId === quem.unidadeId && (CARGOS_QUE_LIBERAM as readonly string[]).includes(c.cargo));
  if (!cargo) await recusar("sem_cargo", "Só o supervisor ou o gerente desta loja autoriza.");
  if (exigeSegundoFator(vigentes.map((c) => c.cargo)))
    await recusar("segundo_fator", `Quem entra com segundo fator, o código do celular (${QUEM_TEM_SEGUNDO_FATOR}), autoriza pelo celular, em Autorizações: a senha sozinha não basta.`);
  return { id: u.id, nome: u.nome };
}

/** O 409 da repetição com outro conteúdo: a tentativa anterior (com esta chave) já entrou. */
const MSG_JA_ENTROU =
  "O lançamento anterior já tinha entrado, com outro valor, motivo ou envelope. Feche esta janela, atualize a tela e confira a lista antes de lançar de novo.";

type LancadoComAChave = { sessao: number; por: number; tipo: string; valor: number; motivo: string; numero: string | null };
/**
 * A chave já lançou um movimento: é a repetição do MESMO lançamento (devolve o que está gravado) ou outro pedido (recusa). Com
 * outro valor ou motivo, a tela diria "lançado" para o que não foi gravado: a resposta anterior se perdeu e a pessoa mudou o que ia lançar.
 */
function conferirRepeticaoDoMovimento(ja: LancadoComAChave, quem: Ator, sessaoId: number, d: z.infer<typeof esquemaMovimento>) {
  // Outra pessoa ou outro tipo com a mesma chave: não é repetição deste lançamento.
  if (ja.por !== quem.usuarioId || ja.tipo !== d.tipo) throw new ErroDeRegra("conflito", "Chave já usada.");
  // De outro turno (ou de outro terminal): a repetição não conta como lançada neste.
  // Com o código próprio: a tela apaga a pendência e troca a chave (senão o operador ficaria preso nesta chave; revisão do PR 784, B1).
  if (ja.sessao !== sessaoId)
    throw new ErroDeRegra("conflito", "A tentativa anterior entrou no turno passado. Confira o valor e lance de novo, se precisar.", { codigo: CODIGO_JA_LANCADO_OUTRO_TURNO });
  // Outro valor, motivo ou envelope (a sangria que trocou de envelope depois da resposta perdida): o anterior JÁ ENTROU
  // (revisão do PR 732; antes, o envelope trocado só dizia "Chave já usada.").
  if (ja.valor !== d.valorCentavos || ja.motivo !== d.motivo || (ja.numero ?? "").toUpperCase() !== (d.envelope ?? "").toUpperCase())
    throw new ErroDeRegra("conflito", MSG_JA_ENTROU, { codigo: CODIGO_JA_LANCADO });
}

/** Sangria (tirar dinheiro) ou suprimento (pôr troco). Repetir com a mesma chave não lança de novo. */
export async function lancarMovimentoDoCaixa(db: Banco, ator: Ator | null, dados: unknown, opcoes: OpcoesDoTurno = {}): Promise<RespostaDoMovimento> {
  const quem = await daUnidade(db, ator, "caixa.operar");
  const d = validar(esquemaMovimento, dados);
  const aberta = await sessaoAbertaDe(db, quem.usuarioId);
  conferirTurnoDaTela(aberta, d.turno, opcoes.exigirTurno);
  if (!aberta || aberta.unidade_id !== quem.unidadeId) throw new ErroDeRegra("conflito", "Abra o caixa antes.");
  const repetido = (
    await sql<LancadoComAChave>`SELECT m.sessao_id AS sessao, m.por, m.tipo, m.valor_centavos AS valor, m.motivo, e.numero FROM caixa_movimento m LEFT JOIN caixa_envelope e ON e.movimento_id = m.id
      WHERE m.chave = ${d.chave}`.execute(db)
  ).rows[0];
  if (repetido) {
    conferirRepeticaoDoMovimento(repetido, quem, aberta.id, d);
    return { ...(await situacaoDoCaixa(db, ator)), repetido: true };
  }
  // Teto que não depende do esperado (não conta ao operador quanto há): 10 vezes o limite da gaveta.
  const teto = (await configDaUnidade(db, quem.unidadeId)).limiteGavetaCentavos * 10;
  if (d.tipo === "sangria" && d.valorCentavos > teto)
    throw new ErroDeRegra("dados_invalidos", `Sangria acima de ${reais(teto)} (10 vezes o limite da gaveta). Confira o valor.`);
  const autorizou = await conferirQuemAutoriza(db, quem, d.autorizacao, { operacao: d.tipo, valorCentavos: d.valorCentavos }, { tipo: "caixa_sessao", id: aberta.id });
  const repetidoAgora = await db.transaction().execute(async (trx) => {
    // Trava a sessão: uma sangria não cruza com outra nem com o fechamento.
    const s = (await sql<{ fechada_em: Date | null }>`SELECT fechada_em FROM caixa_sessao WHERE id = ${aberta.id} FOR UPDATE`.execute(trx)).rows[0]!;
    const junto = (
      await sql<LancadoComAChave>`SELECT m.sessao_id AS sessao, m.por, m.tipo, m.valor_centavos AS valor, m.motivo, e.numero FROM caixa_movimento m LEFT JOIN caixa_envelope e ON e.movimento_id = m.id
        WHERE m.chave = ${d.chave}`.execute(trx)
    ).rows[0];
    if (junto) {
      conferirRepeticaoDoMovimento(junto, quem, aberta.id, d);
      return true;
    }
    if (s.fechada_em) throw new ErroDeRegra("conflito", "Este caixa já foi fechado.");
    if (d.tipo === "sangria") {
      // Número já usado. Mesma sangria (resposta perdida e o operador tentou de novo): já está lançada.
      const usado = (
        await sql<{ sessao_id: number; origem: string; valor: number; por: number }>`
          SELECT sessao_id, origem, valor_centavos AS valor, por FROM caixa_envelope
          WHERE unidade_id = ${quem.unidadeId} AND upper(numero) = upper(${d.envelope!})`.execute(trx)
      ).rows[0];
      if (usado) {
        if (usado.origem === "sangria" && usado.sessao_id === aberta.id && usado.valor === d.valorCentavos && usado.por === quem.usuarioId) return true;
        throw new ErroDeRegra(
          "conflito",
          "Este número de envelope já foi usado em outra sangria ou fechamento. Confira a lista de sangrias antes de lançar de novo; se o dinheiro está noutro envelope, use o número dele.",
          { codigo: CODIGO_ENVELOPE_REPETIDO },
        );
      }
    }
    const alem = d.tipo === "sangria" && d.valorCentavos > (await dinheiroEsperado(trx, aberta.id));
    const m = await sql<{ id: number }>`
      INSERT INTO caixa_movimento (sessao_id, tipo, valor_centavos, motivo, autorizado_por, chave, por)
      VALUES (${aberta.id}, ${d.tipo}, ${d.valorCentavos}, ${d.motivo}, ${autorizou.id}, ${d.chave}, ${quem.usuarioId}) RETURNING id`.execute(trx);
    await consumirAutorizacao(trx, autorizou.autorizacaoId, { tipo: "caixa_movimento", id: m.rows[0]!.id });
    if (d.tipo === "sangria")
      await sql`INSERT INTO caixa_envelope (unidade_id, numero, sessao_id, origem, movimento_id, valor_centavos, por)
        VALUES (${quem.unidadeId}, ${d.envelope!}, ${aberta.id}, 'sangria', ${m.rows[0]!.id}, ${d.valorCentavos}, ${quem.usuarioId})`.execute(trx);
    if (alem) await alertarSangriaAlem(trx, aberta.id, quem.unidadeId, d.envelope!);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "caixa.operar",
      resultado: "permitido",
      alvoTipo: "caixa_movimento",
      alvoId: m.rows[0]!.id,
      detalhes: { operacao: d.tipo, sessaoId: aberta.id, valorCentavos: d.valorCentavos, motivo: d.motivo, autorizadoPor: autorizou.id, autorizacaoId: autorizou.autorizacaoId ?? null, envelope: d.envelope ?? null, alemDoEsperado: alem },
      ip: quem.ip,
    });
    return false;
  }).catch((e: unknown) => {
    throw envelopeRepetido(e);
  });
  const situacao = await situacaoDoCaixa(db, ator);
  return repetidoAgora ? { ...situacao, repetido: true } : situacao;
}

/** Número de envelope já usado na loja vira mensagem para o operador. */
function envelopeRepetido(e: unknown): unknown {
  const pg = e as { code?: string; constraint?: string };
  if (pg.code === "23505" && pg.constraint === "caixa_envelope_numero")
    return new ErroDeRegra(
      "conflito",
      "Este número de envelope já foi usado. Confira a lista de sangrias antes de lançar de novo; se o dinheiro está noutro envelope, use o número dele.",
      { codigo: CODIGO_ENVELOPE_REPETIDO },
    );
  return e;
}

/** Sangria maior do que o esperado: entra (o operador não descobre o esperado) e o gerente é alertado. */
async function alertarSangriaAlem(trx: Banco, sessaoId: number, unidadeId: number, numero: string) {
  const s = (
    await sql<{ terminal: string; operador: string }>`SELECT t.nome AS terminal, u.nome AS operador FROM caixa_sessao s
      JOIN caixa_terminal t ON t.id = s.terminal_id JOIN usuario u ON u.id = s.operador_id WHERE s.id = ${sessaoId}`.execute(trx)
  ).rows[0]!;
  await criarAlerta(trx, {
    unidadeId,
    paraCargos: PARA_A_GERENCIA,
    tipo: "caixa.sangria_alem",
    prioridade: "urgente",
    // Sem o valor: quem vai recontar o envelope não deve saber quanto foi declarado.
    texto: `Sangria (envelope ${numero}) no ${s.terminal} (${s.operador}) maior do que o dinheiro esperado na gaveta. Reconte o envelope no Cofre.`,
    dados: { sessaoId, envelope: numero },
  });
}

// ---------------------------------------------------------------- fechar

const esquemaFechar = z
  .object({
    contado: contagem,
    deixado: contagem,
    envelope: envelope.optional(),
    // Passagem de caixa (E18): todo o dinheiro fica para o próximo operador, que abre contando o mesmo.
    passagem: z.boolean({ error: "Passagem inválida." }).optional(),
    // Contas com pagamento pela metade neste caixa: o que fica pendente e por quê (E18).
    pendencia: texto("Pendência", 3, 300).optional(),
    chave,
    turno,
  })
  .strict();

/** Comandas que receberam pagamento neste caixa e ainda não estão pagas por inteiro (nem fechadas). */
async function contasPelaMetade(db: Banco, sessaoId: number): Promise<number[]> {
  const r = await sql<{ pedido_id: number }>`
    SELECT DISTINCT p.pedido_id FROM pedido_pagamento p
    WHERE p.sessao_id = ${sessaoId}
      AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.pedido_id)
      AND coalesce((SELECT e.tipo FROM pedido_conta_evento e WHERE e.pedido_id = p.pedido_id ORDER BY e.id DESC LIMIT 1), 'reaberta') <> 'quitada'
    ORDER BY p.pedido_id`.execute(db);
  return r.rows.map((x) => x.pedido_id);
}

/**
 * Evento único para o financeiro (E21) quando o fechamento fica conferido (RC-13 critério 6). Devolve se gravou agora.
 * Decisão 0069 (H12): a conferência do sócio com o caixa ainda cego pelo seguinte do terminal não grava o evento na hora
 * (o lançamento no faturamento mostraria a diferença a quem não é sócio); ele sai em `decidirConferencia`, quando o caixa
 * deixa de estar cego.
 */
export async function registrarConferido(trx: Banco, sessaoId: number): Promise<boolean> {
  const r = await sql`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados)
    VALUES ('caixa.fechamento_conferido', 'caixa_sessao', ${String(sessaoId)}, ${JSON.stringify({ sessaoId })}::jsonb)
    ON CONFLICT (tipo, agregado, agregado_id) DO NOTHING RETURNING id`.execute(trx);
  return r.rows.length > 0;
}

/** O texto do alerta da diferença do fechamento (o mesmo para os sócios, na hora, e para a gerência, depois). */
const textoDaDiferenca = (a: { terminal: string; operador: string; diferenca: number }) =>
  `Fechamento do ${a.terminal} (${a.operador}) com diferença de ${a.diferenca > 0 ? "sobra" : "falta"} de ${reais(Math.abs(a.diferenca))}, acima da tolerância. Confira em Gestão, Fechamentos do caixa.`;

/**
 * Apuração do fechamento (E18), na transação do fechar: o esperado na gaveta e a diferença. A conferência vem depois,
 * em `decidirConferencia`.
 */
async function apurarFechamento(trx: Banco, sessaoId: number, unidadeId: number, contado: number): Promise<void> {
  const esperado = await dinheiroEsperado(trx, sessaoId);
  const { toleranciaCentavos } = await configDaUnidade(trx, unidadeId);
  const diferenca = contado - esperado;
  await sql`INSERT INTO caixa_apuracao (sessao_id, esperado_centavos, diferenca_centavos, tolerancia_centavos)
    VALUES (${sessaoId}, ${esperado}, ${diferenca}, ${toleranciaCentavos})`.execute(trx);
  await alertarSociosNaHora(trx, sessaoId);
  await decidirConferencia(trx, sessaoId);
}

/**
 * Decisão 0069, H12 (rodada 4 da revisão): o caixa fechou acima da tolerância e está cego (envelope no cofre, ou o anterior
 * do terminal esperando). Os sócios, que veem tudo, recebem o alerta COM o valor agora, sem esperar a recontagem nem o
 * caixa seguinte do terminal fechar. A gerência e o administrador recebem o alerta (com o valor) só quando o caixa deixa
 * de estar cego, em `decidirConferencia`. Uma vez por fechamento (roda na transação do fechar, com a apuração nova).
 */
async function alertarSociosNaHora(trx: Banco, sessaoId: number): Promise<void> {
  const a = (
    await sql<{ unidade_id: number; diferenca: number; tolerancia: number; terminal: string; operador: string; cego: boolean }>`
      SELECT s.unidade_id, a.diferenca_centavos AS diferenca, a.tolerancia_centavos AS tolerancia, t.nome AS terminal, u.nome AS operador,
        ${caixaCego(sql`s.id`)} AS cego
      FROM caixa_sessao s JOIN caixa_apuracao a ON a.sessao_id = s.id JOIN caixa_terminal t ON t.id = s.terminal_id JOIN usuario u ON u.id = s.operador_id
      WHERE s.id = ${sessaoId}`.execute(trx)
  ).rows[0];
  if (!a || !a.cego || Math.abs(a.diferenca) <= a.tolerancia) return;
  await criarAlerta(trx, {
    unidadeId: a.unidade_id,
    paraCargos: paraQuemVeTudo,
    tipo: "caixa.diferenca",
    prioridade: "urgente",
    texto: `${textoDaDiferenca(a)} A gerência recebe este alerta depois da recontagem dos envelopes.`,
    dados: { sessaoId, paraQuemVeTudo: true },
  });
}

/**
 * A conferência de um caixa fechado: dentro da tolerância gravada na apuração fica conferido sozinho (com o evento do
 * financeiro); acima, alerta urgente para a gerência, o sócio investidor e o administrador (o operador não recebe nada).
 * Decisão 0069: só depois que o caixa deixa de estar cego (todos os envelopes dele e do anterior do terminal
 * recontados, e o seguinte do terminal fechado e com os envelopes recontados). Antes disso nada sai (nem o "conferido",
 * nem o alerta à gerência, nem o evento), porque a diferença deixaria deduzir o valor declarado dos envelopes. Os sócios
 * já receberam o alerta na hora do fechamento (H12, `alertarSociosNaHora`); se um sócio conferiu antes, aqui sai só o
 * evento do financeiro. Chamada no fechamento (deste e do seguinte) e em cada recontagem (dos caixas da cadeia do
 * terminal), com os caixas travados; repetir não faz nada.
 */
export async function decidirConferencia(trx: Banco, sessaoId: number): Promise<void> {
  const a = (
    await sql<{
      unidade_id: number;
      diferenca: number;
      tolerancia: number;
      terminal: string;
      operador: string;
      esperando: boolean;
      conferido: boolean;
      alertou_gerencia: boolean;
      alertou_socios: boolean;
    }>`
      SELECT s.unidade_id, a.diferenca_centavos AS diferenca, a.tolerancia_centavos AS tolerancia, t.nome AS terminal, u.nome AS operador,
        ${caixaCego(sql`s.id`)} AS esperando,
        EXISTS (SELECT 1 FROM caixa_conferencia c WHERE c.sessao_id = s.id) AS conferido,
        -- O alerta sai uma vez só por fechamento (a recontagem pode chamar de novo antes da conferência do gerente). O dos
        -- sócios, na hora do fechamento, é à parte (dados.paraQuemVeTudo).
        EXISTS (SELECT 1 FROM aviso av WHERE av.tipo = 'caixa.diferenca' AND av.dados->>'sessaoId' = s.id::text
          AND NOT coalesce((av.dados->>'paraQuemVeTudo')::boolean, false)) AS alertou_gerencia,
        EXISTS (SELECT 1 FROM aviso av WHERE av.tipo = 'caixa.diferenca' AND av.dados->>'sessaoId' = s.id::text
          AND coalesce((av.dados->>'paraQuemVeTudo')::boolean, false)) AS alertou_socios
      FROM caixa_sessao s JOIN caixa_apuracao a ON a.sessao_id = s.id JOIN caixa_terminal t ON t.id = s.terminal_id JOIN usuario u ON u.id = s.operador_id
      WHERE s.id = ${sessaoId} AND s.fechada_em IS NOT NULL`.execute(trx)
  ).rows[0];
  if (!a || a.esperando) return;
  const acima = Math.abs(a.diferenca) > a.tolerancia;
  if (a.conferido) {
    // Um sócio conferiu com o caixa ainda cego pelo seguinte (H12): o lançamento no faturamento esperou até agora.
    if ((await registrarConferido(trx, sessaoId)) && acima) await vigiarDiferenca(trx, sessaoId);
    return;
  }
  if (a.alertou_gerencia) return;
  if (!acima) {
    await sql`INSERT INTO caixa_conferencia (sessao_id, automatica) VALUES (${sessaoId}, true)`.execute(trx);
    await registrarConferido(trx, sessaoId);
    return;
  }
  await criarAlerta(trx, {
    unidadeId: a.unidade_id,
    // Os sócios já receberam na hora do fechamento (H12): agora, só a gerência e o administrador.
    paraCargos: a.alertou_socios ? paraQuemNaoVeTudo : PARA_A_GERENCIA,
    tipo: "caixa.diferenca",
    prioridade: "urgente",
    texto: textoDaDiferenca(a),
    dados: { sessaoId },
  });
  await vigiarDiferenca(trx, sessaoId);
}

/**
 * Fecha o caixa às cegas: o operador informa o dinheiro contado e o que fica de troco (cédula por
 * cédula, nunca mais do que contou). A resposta não diz o esperado nem a diferença (E18).
 */
/**
 * As comandas abertas da loja que o último caixa a fechar avisa ao gerente: as do salão e do balcão já enviadas e sem fim,
 * dos últimos 2 dias. O pedido do totem (pago antes, pelo provedor; decisão 0066) não é comanda do caixa e não conta.
 */
export async function comandasAbertasNoFechamento(trx: Banco, unidadeId: number): Promise<number> {
  return Number(
    (
      await sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido p WHERE p.unidade_id = ${unidadeId} AND p.canal = 'loja'
        AND p.aberto_em > clock_timestamp() - interval '2 days'
        AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = p.id)
        AND EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = p.id AND r.estado = 'enviada')`.execute(trx)
    ).rows[0]!.n,
  );
}

type FechadoComAChave = { sessao_id: number; por: number; contado: Contagem; deixado: Contagem; envelope: string | null };
const fechadoComAChave = async (db: Banco, chaveDoPedido: string) =>
  (
    await sql<FechadoComAChave>`SELECT f.sessao_id, f.por, f.contado_detalhe AS contado, f.deixado_detalhe AS deixado, e.numero AS envelope
      FROM caixa_fechamento f LEFT JOIN caixa_envelope e ON e.sessao_id = f.sessao_id AND e.origem = 'fechamento' WHERE f.chave = ${chaveDoPedido}`.execute(db)
  ).rows[0];
/**
 * A chave já fechou o caixa: só é a repetição do mesmo fechamento se a contagem, o troco e o envelope forem os mesmos. Se a
 * pessoa recontou depois de a resposta se perder, a tela não pode dizer que a contagem nova ficou registrada. A recusa não
 * mostra nenhum valor (contagem cega, E18).
 */
function conferirRepeticaoDoFechamento(ja: FechadoComAChave, quem: Ator, d: z.infer<typeof esquemaFechar>) {
  if (ja.por !== quem.usuarioId) throw new ErroDeRegra("conflito", "Chave já usada.");
  // Sem dinheiro para o cofre, o número do envelope não é gravado (nem conta aqui).
  const outroEnvelope = ja.envelope !== null && ja.envelope.toUpperCase() !== (d.envelope ?? "").toUpperCase();
  if (outroEnvelope || !mesmaContagem(ja.contado, d.contado) || !mesmaContagem(ja.deixado, d.deixado))
    throw new ErroDeRegra(
      "conflito",
      "O seu caixa já tinha sido fechado na primeira tentativa, com a contagem daquela hora; a mudança de agora não foi gravada. Atualize a tela e avise o gerente, que confere o fechamento.",
    );
}

export async function fecharCaixa(db: Banco, ator: Ator | null, dados: unknown, opcoes: OpcoesDoTurno = {}): Promise<{ sessaoId: number; pixCancelados: number }> {
  const quem = await daUnidade(db, ator, "caixa.operar");
  const d = validar(esquemaFechar, dados);
  for (const [k, q] of Object.entries(d.deixado))
    if ((q ?? 0) > (d.contado[k] ?? 0)) throw new ErroDeRegra("dados_invalidos", "O troco que fica não pode ser maior do que o dinheiro contado.");
  const contado = somarContagem(d.contado);
  const deixado = somarContagem(d.deixado);
  if (contado > MAX_CENTAVOS) throw new ErroDeRegra("dados_invalidos", "Valor contado grande demais.");
  if (d.passagem && !mesmaContagem(d.contado, d.deixado))
    throw new ErroDeRegra("dados_invalidos", "Na passagem de caixa, todo o dinheiro contado fica para o próximo operador.");
  if (contado > deixado && !d.envelope) throw new ErroDeRegra("dados_invalidos", "Diga o número do envelope em que vai o dinheiro para o cofre.");
  const repetido = await fechadoComAChave(db, d.chave);
  if (repetido) {
    conferirRepeticaoDoFechamento(repetido, quem, d);
    return { sessaoId: repetido.sessao_id, pixCancelados: 0 };
  }
  const aberta = await sessaoAbertaDe(db, quem.usuarioId);
  // Depois da repetição (o toque duplo do fechamento que já entrou devolve o mesmo, com o turno já fechado).
  conferirTurnoDaTela(aberta, d.turno, opcoes.exigirTurno);
  if (!aberta || aberta.unidade_id !== quem.unidadeId) throw new ErroDeRegra("conflito", "Não há caixa aberto para fechar.");
  // Não fecha com conta pela metade sem tratamento (RC-13 §5): receber o resto, estornar ou registrar a pendência.
  const metade = await contasPelaMetade(db, aberta.id);
  if (metade.length && !d.pendencia)
    throw new ErroDeRegra(
      "conflito",
      `Há ${metade.length === 1 ? "1 conta" : `${metade.length} contas`} com pagamento pela metade neste caixa (comanda ${metade.slice(0, 5).join(", ")}). Receba o resto, estorne, ou escreva a pendência para fechar assim mesmo.`,
    );
  return db.transaction().execute(async (trx) => {
    // Decisão 0069: os caixas de antes no terminal que têm este na cadeia para frente (o anterior e, pela cadeia, os de
    // antes dos que passaram o dinheiro adiante sem conferência à vista de todos; caixa_esperam_atras) esperam este
    // fechar para serem conferidos. Os que já saíram para o financeiro não esperam nada. Trava os outros e este em ordem
    // de número, a mesma da recontagem (senão a recontagem de um envelope do anterior e este fechamento, juntos, se travam
    // um ao outro), para a conferência de cada um sair uma vez só.
    const anteriores = (
      await sql<{ id: number }>`SELECT a.id FROM caixa_esperam_atras(${aberta.id}) AS a(id)
        WHERE NOT EXISTS (SELECT 1 FROM outbox_evento e WHERE e.tipo = 'caixa.fechamento_conferido' AND e.agregado = 'caixa_sessao' AND e.agregado_id = a.id::text)`.execute(trx)
    ).rows.map((x) => x.id);
    for (const id of [...anteriores, aberta.id].sort((a, b) => a - b)) await sql`SELECT 1 FROM caixa_sessao WHERE id = ${id} FOR UPDATE`.execute(trx);
    const s = (await sql<{ fechada_em: Date | null }>`SELECT fechada_em FROM caixa_sessao WHERE id = ${aberta.id}`.execute(trx)).rows[0]!;
    // Depois da trava: o toque duplo que chegou junto devolve o mesmo fechamento.
    const junto = await fechadoComAChave(trx, d.chave);
    if (junto) {
      conferirRepeticaoDoFechamento(junto, quem, d);
      return { sessaoId: aberta.id, pixCancelados: 0 };
    }
    if (s.fechada_em) throw new ErroDeRegra("conflito", "Este caixa já foi fechado.");
    await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
      VALUES (${aberta.id}, ${contado}, ${JSON.stringify(limpa(d.contado))}::jsonb, ${deixado}, ${JSON.stringify(limpa(d.deixado))}::jsonb, ${d.chave}, ${quem.usuarioId})`.execute(trx);
    if (contado > deixado)
      await sql`INSERT INTO caixa_envelope (unidade_id, numero, sessao_id, origem, valor_centavos, por)
        VALUES (${quem.unidadeId}, ${d.envelope!}, ${aberta.id}, 'fechamento', ${contado - deixado}, ${quem.usuarioId})`.execute(trx);
    // De novo, com o caixa travado: um recebimento pela metade feito em outra aba não escapa.
    const metadeAgora = await contasPelaMetade(trx, aberta.id);
    if (metadeAgora.length && !d.pendencia)
      throw new ErroDeRegra("conflito", `Há conta com pagamento pela metade neste caixa (comanda ${metadeAgora.slice(0, 5).join(", ")}). Receba o resto, estorne, ou escreva a pendência para fechar assim mesmo.`);
    metade.splice(0, metade.length, ...metadeAgora);
    if (metade.length && d.pendencia) {
      await sql`INSERT INTO caixa_fechamento_pendencia (sessao_id, pedidos, motivo) VALUES (${aberta.id}, ${sql.val(metade)}::int[], ${d.pendencia})`.execute(trx);
      await criarAlerta(trx, {
        unidadeId: quem.unidadeId,
        paraCargos: PARA_A_GERENCIA,
        tipo: "caixa.pendencia",
        prioridade: "normal",
        texto: `${quem.nome} fechou o caixa com ${metade.length} conta(s) pela metade (comanda ${metade.slice(0, 5).join(", ")}). Pendência: ${d.pendencia}`,
        dados: { sessaoId: aberta.id, pedidos: metade },
      });
    }
    await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE id = ${aberta.id}`.execute(trx);
    // Pix gerado neste caixa e ainda esperando (E19, decisão 0043): o banco já foi consultado antes de fechar
    // (conferirPixAntesDeFechar); o que não foi pago é cancelado aqui, com o caixa travado. Se o cliente pagar
    // depois, o aviso vira alerta ao gerente.
    const pixCancelados = (
      await sql`UPDATE pix_cobranca SET estado = 'cancelada', motivo_fim = 'caixa_fechado', encerrada_em = clock_timestamp(), encerrada_por = ${quem.usuarioId}
        WHERE sessao_id = ${aberta.id} AND estado = 'aguardando' RETURNING id`.execute(trx)
    ).rows.length;
    await apurarFechamento(trx, aberta.id, quem.unidadeId, contado);
    // Fechado este (sem envelope, ou com todos recontados), os de antes no terminal podem deixar de estar cegos. Na ordem
    // das travas.
    for (const id of [...anteriores].sort((a, b) => a - b)) await decidirConferencia(trx, id);
    // Último caixa da loja fechou com comandas abertas: o gerente fica sabendo (não impede o fechamento).
    const outros = await sql`SELECT 1 FROM caixa_sessao WHERE unidade_id = ${quem.unidadeId} AND fechada_em IS NULL`.execute(trx);
    if (!outros.rows.length) {
      const abertas = await comandasAbertasNoFechamento(trx, quem.unidadeId);
      if (abertas > 0)
        await criarAlerta(trx, {
          unidadeId: quem.unidadeId,
          paraCargos: PARA_A_GERENCIA,
          tipo: "caixa.sem_caixa_aberto",
          prioridade: "normal",
          texto: `A loja ficou sem caixa aberto com ${abertas} comanda(s) aberta(s). Confira em Caixa, Receber, quando abrir o próximo.`,
          dados: { sessaoId: aberta.id, abertas },
        });
    }
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "caixa.operar",
      resultado: "permitido",
      alvoTipo: "caixa_sessao",
      alvoId: aberta.id,
      detalhes: { operacao: d.passagem ? "passagem" : "fechar", contadoCentavos: contado, deixadoCentavos: deixado, envelope: contado > deixado ? d.envelope : null, pendencia: d.pendencia ?? null, pixCancelados },
      ip: quem.ip,
    });
    return { sessaoId: aberta.id, pixCancelados };
  }).catch((e: unknown) => {
    throw envelopeRepetido(e);
  });
}

// ---------------------------------------------------------------- bloqueio por inatividade (E18 parte 4)

/**
 * A tela do caixa bloqueia sozinha depois de alguns minutos parada e volta com a senha do PRÓPRIO operador
 * (RC-13 §6). Mesmo controle de tentativas do login: 5 erros bloqueiam o usuário por 15 minutos.
 */
export async function desbloquearCaixa(db: Banco, ator: Ator | null, dados: unknown): Promise<{ ok: true }> {
  const quem = await daUnidade(db, ator, "caixa.operar");
  const p = z.object({ senha: z.string().min(1).max(200) }).strict().safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", "Digite a sua senha.");
  try {
    await conferirLoginESenha(db, { login: quem.login, senha: p.data.senha }, { ip: quem.ip }, "sessao.entrar", { operacao: "desbloquear_caixa" });
  } catch (e) {
    if (e instanceof ErroDeRegra && e.codigo === "nao_autenticado") throw new ErroDeRegra("sem_permissao", "Senha incorreta.");
    throw e;
  }
  return { ok: true };
}
