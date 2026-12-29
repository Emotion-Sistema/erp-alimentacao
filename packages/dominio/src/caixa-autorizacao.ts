/**
 * Autorização pelo celular do gerente (E18 parte 3; RC-13 §3 e §4; decisão 0039).
 *
 * Quem fica no caixa é o supervisor: ele não autoriza a própria sangria, desconto ou estorno, e nem sempre
 * há outra pessoa ao lado para digitar a senha. Então o caixa pede pelo sistema: o pedido (a operação exata,
 * com valor) chega como alerta ao gerente geral e ao supervisor da loja, que aprovam ou recusam na tela
 * Autorizações. Aprovada, vale UMA vez, só para aquela operação, por 10 minutos. Quem pede nunca aprova.
 * O caminho antigo (usuário e senha de quem está ao lado) continua valendo.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { sessaoAbertaDe } from "./caixa";
import { leitorDoCaixa, type LeitorDoCaixa } from "./caixa-cego";
import { calcularConta } from "./caixa-conta";
import {
  estornoAReceberSemValor,
  FORMAS_A_RECEBER_DEPOIS,
  NOME_DA_FORMA,
  parteEmCentavos,
  reais,
  SANGRIA_SEM_VALOR,
  type FormaDePagamento,
  type PedidoDeAutorizacao,
} from "./caixa-comum";
import { ErroDeRegra } from "./erros";
import { CARGOS_QUE_LIBERAM } from "./pedidos";
import { pode } from "./permissoes";
import { cargosVigentes, exigir, type Ator } from "./sessao";

const MAIOR_ID = 2_147_483_647;
/** Por quanto tempo o pedido espera a resposta e a aprovação pode ser usada. */
export const MINUTOS_DA_AUTORIZACAO = 10;

/** O mesmo objeto sempre vira o mesmo texto (chaves em ordem; campos vazios fora). */
export function canonico(v: unknown): string {
  const ordenar = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(ordenar);
    if (x && typeof x === "object")
      return Object.fromEntries(
        Object.entries(x as Record<string, unknown>)
          .filter(([, y]) => y !== undefined && y !== null)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, y]) => [k, ordenar(y)]),
      );
    return x;
  };
  return JSON.stringify(ordenar(v));
}

const centavos = z.number().int().min(1).max(100_000_000);
const idPositivo = z.number().int().positive().max(MAIOR_ID);
/** O que cada operação leva (o mesmo que a operação confere ao usar a autorização). */
const esquemaContexto = z.discriminatedUnion("operacao", [
  z.object({ operacao: z.literal("sangria"), valorCentavos: centavos }).strict(),
  z.object({ operacao: z.literal("suprimento"), valorCentavos: centavos }).strict(),
  z.object({ operacao: z.literal("estorno"), pagamentoId: idPositivo }).strict(),
  // Estorno de uma quitação da conta do funcionário (caixa-funcionario.ts), no caixa em que foi lançada.
  z.object({ operacao: z.literal("estorno_quitacao"), quitacaoId: idPositivo }).strict(),
  z.object({ operacao: z.literal("desconto_porcento"), pedidoId: idPositivo, porcento: z.number().int().min(1).max(100) }).strict(),
  z.object({ operacao: z.literal("desconto_valor"), pedidoId: idPositivo, valorCentavos: centavos }).strict(),
  z
    .object({
      operacao: z.literal("desconto_cortesia"),
      pedidoId: idPositivo,
      itens: z.array(z.object({ itemId: idPositivo, quantidade: z.number().int().min(1).max(99) }).strict()).min(1).max(200),
    })
    .strict(),
  z.object({ operacao: z.literal("desconto_nenhum"), pedidoId: idPositivo }).strict(),
]);
type Contexto = z.infer<typeof esquemaContexto>;

async function daUnidade(db: Banco, ator: Ator | null, acao: "caixa.operar" | "caixa.autorizar") {
  const quem = await exigir(db, ator, acao, { tipo: "caixa_autorizacao" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

/** O resumo é escrito pelo servidor (o caixa não escolhe o que o gerente lê). */
async function resumir(db: Banco, unidadeId: number, c: Contexto): Promise<string> {
  const comanda = async (pedidoId: number) => {
    const p = (await sql<{ unidade_id: number }>`SELECT unidade_id FROM pedido WHERE id = ${pedidoId}`.execute(db)).rows[0];
    if (!p || p.unidade_id !== unidadeId) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
    return `comanda ${pedidoId}`;
  };
  switch (c.operacao) {
    case "sangria":
      return `Sangria de ${reais(c.valorCentavos)}`;
    case "suprimento":
      return `Suprimento de ${reais(c.valorCentavos)}`;
    case "estorno": {
      const pg = (
        await sql<{ forma: FormaDePagamento; valor: number; pedido_id: number; unidade_id: number }>`
          SELECT p.forma, p.valor_centavos AS valor, p.pedido_id, s.unidade_id FROM pedido_pagamento p JOIN caixa_sessao s ON s.id = p.sessao_id
          WHERE p.id = ${c.pagamentoId}`.execute(db)
      ).rows[0];
      if (!pg || pg.unidade_id !== unidadeId) throw new ErroDeRegra("nao_encontrado", "Pagamento não encontrado.");
      return `Estorno de ${NOME_DA_FORMA[pg.forma]} ${reais(pg.valor)} da comanda ${pg.pedido_id}`;
    }
    case "estorno_quitacao": {
      const q = (
        await sql<{ forma: FormaDePagamento; valor: number; nome: string; unidade_id: number }>`
          SELECT q.forma, q.valor_centavos AS valor, u.nome, s.unidade_id FROM funcionario_conta_quitacao q
          JOIN caixa_sessao s ON s.id = q.sessao_id JOIN usuario u ON u.id = q.funcionario_id
          WHERE q.id = ${c.quitacaoId}`.execute(db)
      ).rows[0];
      if (!q || q.unidade_id !== unidadeId) throw new ErroDeRegra("nao_encontrado", "Quitação não encontrada.");
      // Gravado e mandado no alerta SEM a pessoa e a forma: a conta do funcionário é dado do financeiro (decisão 0044).
      // Quem aprova vê o valor (é dinheiro saindo da gaveta); quem tem funcionarios.consumo vê o resto na lista.
      return resumoDaQuitacao(null, q.valor);
    }
    case "desconto_porcento": {
      const nome = await comanda(c.pedidoId);
      const conta = await calcularConta(db, c.pedidoId);
      return `Desconto de ${c.porcento}% (cerca de ${reais(parteEmCentavos(conta.itensCentavos, c.porcento))} sobre ${reais(conta.itensCentavos)}) na ${nome}`;
    }
    case "desconto_valor":
      return `Desconto de ${reais(c.valorCentavos)} na ${await comanda(c.pedidoId)}`;
    case "desconto_cortesia": {
      const nome = await comanda(c.pedidoId);
      const linhas = (await calcularConta(db, c.pedidoId)).linhas;
      const partes: string[] = [];
      let total = 0;
      for (const i of c.itens) {
        const l = linhas.find((x) => x.itemId === i.itemId);
        if (!l || i.quantidade > l.quantidade) throw new ErroDeRegra("dados_invalidos", "Item da cortesia não é desta comanda.");
        partes.push(`${i.quantidade}x ${l.produto}`);
        total += l.unitarioCentavos * i.quantidade;
      }
      return `Cortesia de ${partes.join(", ")} (${reais(total)}) na ${nome}`.slice(0, 300);
    }
    case "desconto_nenhum":
      return `Tirar o desconto da ${await comanda(c.pedidoId)}`;
  }
}


const esquemaPedir = z
  .object({
    contexto: z.unknown(),
    chave: z.string().min(8).max(100).regex(/^[\x20-\x7e]+$/),
  })
  .strict();

/** O caixa pede a autorização pelo sistema. Repetir com a mesma chave devolve o mesmo pedido. */
export async function pedirAutorizacao(db: Banco, ator: Ator | null, dados: unknown): Promise<PedidoDeAutorizacao> {
  const quem = await daUnidade(db, ator, "caixa.operar");
  const p = esquemaPedir.safeParse(dados);
  const c = p.success ? esquemaContexto.safeParse(p.data.contexto) : null;
  if (!p.success || !c?.success) throw new ErroDeRegra("dados_invalidos", "Pedido de autorização inválido.");
  const repetido = (
    await sql<{ id: number; pedido_por: number; contexto: unknown }>`SELECT id, pedido_por, contexto FROM caixa_autorizacao_pedido WHERE chave = ${p.data.chave}`.execute(db)
  ).rows[0];
  if (repetido) {
    if (repetido.pedido_por !== quem.usuarioId || canonico(repetido.contexto) !== canonico(c.data)) throw new ErroDeRegra("conflito", "Chave já usada.");
    return lerPedido(db, repetido.id);
  }
  const aberta = await sessaoAbertaDe(db, quem.usuarioId);
  if (!aberta || aberta.unidade_id !== quem.unidadeId) throw new ErroDeRegra("conflito", "Abra o caixa antes.");
  const resumo = await resumir(db, quem.unidadeId, c.data);
  // A forma do pagamento estornado vai junto na auditoria e no alerta: o estorno na conta do funcionário e na fatura da
  // empresa é dado do financeiro (decisões 0044, item 10, e 0047, item 7).
  const forma = c.data.operacao === "estorno" ? await formaDoPagamento(db, c.data.pagamentoId) : null;
  const pedidoDoEstorno = c.data.operacao === "estorno" && forma && aReceberDepois(forma) ? await pedidoDoPagamento(db, c.data.pagamentoId) : null;
  // Decisão 0069: o alerta de uma operação de dinheiro da gaveta sai sem o valor (quem aprova vê em "Ver o valor").
  const deDinheiro =
    c.data.operacao === "sangria" ||
    c.data.operacao === "suprimento" ||
    (c.data.operacao === "estorno" && forma === "dinheiro") ||
    (c.data.operacao === "estorno_quitacao" &&
      (await sql<{ d: boolean }>`SELECT EXISTS (SELECT 1 FROM funcionario_conta_quitacao WHERE id = ${c.data.quitacaoId} AND forma = 'dinheiro') AS d`.execute(db)).rows[0]!.d);
  const id = await db.transaction().execute(async (trx) => {
    const r = await sql<{ id: number }>`
      INSERT INTO caixa_autorizacao_pedido (unidade_id, sessao_id, pedido_por, operacao, contexto, resumo, chave, expira_em)
      VALUES (${quem.unidadeId}, ${aberta.id}, ${quem.usuarioId}, ${c.data.operacao}, ${canonico(c.data)}::jsonb, ${resumo}, ${p.data.chave},
        clock_timestamp() + make_interval(mins => ${MINUTOS_DA_AUTORIZACAO}))
      ON CONFLICT (chave) DO NOTHING RETURNING id`.execute(trx);
    if (!r.rows[0]) throw new ErroDeRegra("conflito", "Chave já usada.");
    const terminal = (await sql<{ nome: string }>`SELECT nome FROM caixa_terminal WHERE id = ${aberta.terminal_id}`.execute(trx)).rows[0]!.nome;
    await criarAlerta(trx, {
      unidadeId: quem.unidadeId,
      paraCargos: [...CARGOS_QUE_LIBERAM],
      tipo: "caixa.autorizacao",
      prioridade: "urgente",
      // Dinheiro da gaveta sem o valor no alerta (decisão 0069): quem aprova vê o valor em Autorizações, em "Ver o valor".
      texto: deDinheiro
        ? `${quem.nome} (${terminal}) pede autorização: ${rotuloSemValor(c.data.operacao).toLocaleLowerCase("pt-BR")}. Abra Atendimento, Autorizações, para ver o valor.`
        : `${quem.nome} (${terminal}) pede autorização: ${resumo}. Abra Atendimento, Autorizações.`,
      // Estorno na conta do funcionário ou na fatura da empresa: o texto sem o valor, para quem não tem financeiro.ver.
      dados: {
        pedidoId: r.rows[0].id,
        ...(forma ? { forma } : {}),
        ...(forma && pedidoDoEstorno !== null && aReceberDepois(forma)
          ? { textoSemValor: `${quem.nome} (${terminal}) pede autorização: ${estornoAReceberSemValor(forma, pedidoDoEstorno)}. Abra Atendimento, Autorizações.` }
          : {}),
      },
      validadeMinutos: MINUTOS_DA_AUTORIZACAO,
    });
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "caixa.operar",
      resultado: "permitido",
      alvoTipo: "caixa_autorizacao",
      alvoId: r.rows[0].id,
      detalhes: { pedirAutorizacao: c.data, ...(forma ? { forma } : {}) },
      ip: quem.ip,
    });
    return r.rows[0].id;
  });
  return lerPedido(db, id);
}

const aReceberDepois = (forma: FormaDePagamento): forma is "conta_funcionario" | "fatura_empresa" => FORMAS_A_RECEBER_DEPOIS.includes(forma);
const formaDoPagamento = async (db: Banco, pagamentoId: number): Promise<FormaDePagamento | null> =>
  (await sql<{ forma: FormaDePagamento }>`SELECT forma FROM pedido_pagamento WHERE id = ${pagamentoId}`.execute(db)).rows[0]?.forma ?? null;
const pedidoDoPagamento = async (db: Banco, pagamentoId: number): Promise<number | null> =>
  (await sql<{ pedido_id: number }>`SELECT pedido_id FROM pedido_pagamento WHERE id = ${pagamentoId}`.execute(db)).rows[0]?.pedido_id ?? null;

/**
 * O resumo do estorno de quitação: com a pessoa e a forma só para quem tem `funcionarios.consumo` (decisão 0044); para
 * os outros (gerente que não é sócio, supervisor, caixa), só o valor.
 */
function resumoDaQuitacao(completo: { nome: string; forma: FormaDePagamento } | null, valor: number): string {
  return completo
    ? `Estorno da quitação de ${completo.nome} (${NOME_DA_FORMA[completo.forma]} ${reais(valor)})`.slice(0, 300)
    : `Estorno da quitação da conta de um funcionário, ${reais(valor)}`;
}

/**
 * Quem lê, para esconder o valor da sangria (decisão 0069): `reconta` diz se a pessoa pode recontar envelopes na loja.
 * Sem leitor (o próprio caixa acompanhando o pedido dele), nada se esconde: foi ele quem digitou o valor.
 */
type Leitor = LeitorDoCaixa;

/**
 * `verConta`: quem lê tem funcionarios.consumo (vê de quem é a quitação no estorno de quitação). `verFinanceiro`: quem lê
 * tem financeiro.ver (vê o valor do estorno na conta do funcionário e na fatura da empresa; decisões 0044 e 0047). Sem
 * leitor (o próprio caixa acompanhando o pedido dele e as leituras internas), nada se esconde.
 */
async function lerPedidos(
  db: Banco,
  filtro: ReturnType<typeof sql>,
  verConta = false,
  leitor: Leitor | null = null,
  verFinanceiro = true,
): Promise<
  (PedidoDeAutorizacao & { pedidoPorId: number; unidadeId: number; operacao: string; sessaoId: number; recebeValorAgora: boolean; forma: FormaDePagamento | null })[]
> {
  const r = await sql<{
    id: number;
    resumo: string;
    q_nome: string | null;
    q_forma: FormaDePagamento | null;
    q_valor: number | null;
    e_forma: FormaDePagamento | null;
    e_pedido: number | null;
    pedido_por: number;
    nome: string;
    terminal: string;
    unidade_id: number;
    criado_em: Date;
    expira_em: Date;
    aprovado: boolean | null;
    respondeu: string | null;
    usado: boolean;
    vencido: boolean;
    operacao: string;
    sessao_id: number;
    dinheiro: boolean;
    liberado: boolean;
    conhece: boolean;
  }>`
    SELECT p.id, p.resumo, fu.nome AS q_nome, q.forma AS q_forma, q.valor_centavos AS q_valor, p.operacao, p.sessao_id, pe.forma AS e_forma, pe.pedido_id AS e_pedido,
      -- Decisão 0069: operação que mexe no dinheiro da gaveta (sangria, suprimento, estorno em dinheiro, estorno de quitação
      -- em dinheiro). O valor dela volta a aparecer quando o caixa fecha e deixa de estar cego (todos os envelopes dele, e
      -- dos vizinhos do terminal, recontados), como na auditoria.
      (p.operacao IN ('sangria', 'suprimento')
        OR (p.operacao = 'estorno' AND pe.forma = 'dinheiro')
        OR (p.operacao = 'estorno_quitacao' AND q.forma = 'dinheiro')) IS TRUE AS dinheiro,
      (NOT caixa_cego(s.id)) AS liberado,
      -- Quem lê já viu o valor (respondeu ou tocou em "Ver o valor"): não reconta esse envelope, então não há o que esconder.
      (r.por = ${leitor?.usuarioId ?? 0} OR EXISTS (SELECT 1 FROM caixa_autorizacao_visto v WHERE v.pedido_id = p.id AND v.usuario_id = ${leitor?.usuarioId ?? 0})) IS TRUE AS conhece,
      p.pedido_por, u.nome, t.nome AS terminal, p.unidade_id, p.criado_em, p.expira_em, r.aprovado, ur.nome AS respondeu,
      EXISTS (SELECT 1 FROM caixa_autorizacao_uso x WHERE x.pedido_id = p.id) AS usado, p.expira_em < clock_timestamp() AS vencido
    FROM caixa_autorizacao_pedido p
    JOIN usuario u ON u.id = p.pedido_por
    JOIN caixa_sessao s ON s.id = p.sessao_id
    JOIN caixa_terminal t ON t.id = s.terminal_id
    LEFT JOIN caixa_autorizacao_resposta r ON r.pedido_id = p.id
    LEFT JOIN usuario ur ON ur.id = r.por
    -- Estorno de quitação: o resumo é montado aqui, conforme quem lê (também os gravados antes, que tinham o nome).
    LEFT JOIN funcionario_conta_quitacao q ON p.operacao = 'estorno_quitacao' AND q.id = (p.contexto ->> 'quitacaoId')::int
    LEFT JOIN usuario fu ON fu.id = q.funcionario_id
    -- Estorno de um pagamento: a forma (o da conta do funcionário e o da fatura da empresa saem sem o valor para quem não tem o financeiro).
    LEFT JOIN pedido_pagamento pe ON p.operacao = 'estorno' AND pe.id = (p.contexto ->> 'pagamentoId')::int
    WHERE ${filtro} ORDER BY p.id DESC LIMIT 50`.execute(db);
  return r.rows.map((x) => {
    // Os sócios veem tudo sobre dinheiro (responsável, 18/12/2026): nada escondido e nada gravado como "viu".
    const escondido = !!leitor?.reconta && !leitor.socio && x.dinheiro && !x.liberado && !x.conhece;
    const aReceberSemValor = !!leitor && !verFinanceiro && x.e_forma !== null && x.e_pedido !== null && aReceberDepois(x.e_forma);
    return {
    id: x.id,
    resumo: escondido
      ? rotuloSemValor(x.operacao)
      : aReceberSemValor
        ? estornoAReceberSemValor(x.e_forma as "conta_funcionario" | "fatura_empresa", x.e_pedido!)
        : x.q_valor !== null
          ? resumoDaQuitacao(verConta && x.q_nome && x.q_forma ? { nome: x.q_nome, forma: x.q_forma } : null, x.q_valor)
          : x.resumo,
    forma: x.e_forma,
    valorEscondido: escondido,
    // O valor vai a quem lê antes da recontagem e não reconta (como o supervisor): fica gravado também.
    recebeValorAgora: !!leitor && !leitor.socio && x.dinheiro && !x.liberado && !x.conhece && !escondido,
    operacao: x.operacao,
    sessaoId: x.sessao_id,
    pedidoPor: x.nome,
    pedidoPorId: x.pedido_por,
    unidadeId: x.unidade_id,
    terminal: x.terminal,
    criadoEm: x.criado_em.toISOString(),
    expiraEm: x.expira_em.toISOString(),
    situacao: x.usado ? "usada" : x.aprovado === false ? "recusada" : x.vencido ? "vencida" : x.aprovado ? "aprovada" : "esperando",
    respondidoPor: x.respondeu,
  };
  });
}
/** O pedido de dinheiro sem o valor (decisão 0069). */
function rotuloSemValor(operacao: string): string {
  if (operacao === "sangria") return SANGRIA_SEM_VALOR;
  if (operacao === "suprimento") return "Suprimento";
  if (operacao === "estorno") return "Estorno em dinheiro";
  return "Estorno da quitação da conta de um funcionário";
}

/** Só o que a tela mostra (sem os números internos). */
const publico = (x: PedidoDeAutorizacao): PedidoDeAutorizacao => ({
  id: x.id,
  resumo: x.resumo,
  pedidoPor: x.pedidoPor,
  terminal: x.terminal,
  criadoEm: x.criadoEm,
  expiraEm: x.expiraEm,
  situacao: x.situacao,
  respondidoPor: x.respondidoPor,
  valorEscondido: x.valorEscondido,
});
const lerPedido = async (db: Banco, id: number, verConta = false, leitor: Leitor | null = null, verFinanceiro = true): Promise<PedidoDeAutorizacao> =>
  publico((await lerPedidos(db, sql`p.id = ${id}`, verConta, leitor, verFinanceiro))[0]!);

/** O caixa acompanha o próprio pedido (a tela pergunta a cada poucos segundos). */
export async function verMinhaAutorizacao(db: Banco, ator: Ator | null, dados: unknown): Promise<PedidoDeAutorizacao> {
  const quem = await daUnidade(db, ator, "caixa.operar");
  const p = z.object({ id: idPositivo }).strict().safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", "Pedido inválido.");
  const x = (await lerPedidos(db, sql`p.id = ${p.data.id}`))[0];
  if (!x || x.pedidoPorId !== quem.usuarioId) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  return publico(x);
}

/** Quem pode aprovar: supervisor, sócio gerente ou gerente desta loja (decisão 0041). */
async function podeLiberar(db: Banco, usuarioId: number, unidadeId: number): Promise<boolean> {
  return (await cargosVigentes(db, usuarioId)).some((c) => c.unidadeId === unidadeId && (CARGOS_QUE_LIBERAM as readonly string[]).includes(c.cargo));
}

/**
 * Pedidos esperando resposta na loja (os do próprio gerente não aparecem para ele). Sangria (decisão 0069): para quem
 * pode recontar envelopes, o valor vem escondido até a recontagem, ou até a pessoa tocar em "Ver o valor".
 */
export async function listarAutorizacoes(db: Banco, ator: Ator | null): Promise<PedidoDeAutorizacao[]> {
  const quem = await daUnidade(db, ator, "caixa.autorizar");
  const lista = await lerPedidos(
    db,
    sql`p.unidade_id = ${quem.unidadeId} AND p.pedido_por <> ${quem.usuarioId} AND p.criado_em > clock_timestamp() - interval '1 day'`,
    pode(quem.cargoAtivo, "funcionarios.consumo"),
    await leitorDoCaixa(db, quem.usuarioId, quem.unidadeId),
    pode(quem.cargoAtivo, "financeiro.ver"),
  );
  // Quem recebeu o valor de uma sangria antes da recontagem fica entre os que viram (se um dia puder recontar, não
  // reconta esse envelope).
  const recebeu = lista.filter((x) => x.recebeValorAgora).map((x) => x.id);
  if (recebeu.length)
    await sql`INSERT INTO caixa_autorizacao_visto (pedido_id, usuario_id) SELECT unnest(${sql.val(recebeu)}::int[]), ${quem.usuarioId} ON CONFLICT DO NOTHING`.execute(db);
  return lista.map(publico);
}

/**
 * "Ver o valor" de um pedido de sangria, para aprovar (decisão 0069). Só quem aprova (supervisor ou gerente da loja, não
 * quem pediu) e só enquanto o pedido espera. Fica gravado quem viu: essa pessoa não reconta o envelope da sangria
 * (código e banco, `caixa_conhece_a_sangria`). Repetir devolve o mesmo. Os sócios já veem o valor (nada é gravado);
 * quem não reconta (o supervisor) também já vê, e fica gravado.
 */
export async function verValorDaAutorizacao(db: Banco, ator: Ator | null, dados: unknown): Promise<PedidoDeAutorizacao> {
  const quem = await daUnidade(db, ator, "caixa.autorizar");
  const p = z.object({ id: idPositivo }).strict().safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", "Pedido inválido.");
  const id = p.data.id;
  const leitor = await leitorDoCaixa(db, quem.usuarioId, quem.unidadeId);
  const verConta = pode(quem.cargoAtivo, "funcionarios.consumo");
  const verFinanceiro = pode(quem.cargoAtivo, "financeiro.ver");
  return db.transaction().execute(async (trx) => {
    await sql`SELECT 1 FROM caixa_autorizacao_pedido WHERE id = ${id} FOR UPDATE`.execute(trx);
    const x = (await lerPedidos(trx, sql`p.id = ${id}`, verConta, leitor, verFinanceiro))[0];
    if (!x || x.unidadeId !== quem.unidadeId || x.pedidoPorId === quem.usuarioId) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
    if (!x.valorEscondido) {
      // Quem não reconta (o supervisor) recebe o valor direto: fica gravado como quem viu (H5). Os sócios, não.
      if (x.recebeValorAgora) {
        await sql`INSERT INTO caixa_autorizacao_visto (pedido_id, usuario_id) VALUES (${id}, ${quem.usuarioId}) ON CONFLICT DO NOTHING`.execute(trx);
        await auditar(trx, { usuarioId: quem.usuarioId, acao: "caixa.autorizar", resultado: "permitido", alvoTipo: "caixa_autorizacao", alvoId: id, detalhes: { operacao: "ver_valor" }, ip: quem.ip });
      }
      return publico(x);
    }
    if (!(await podeLiberar(trx, quem.usuarioId, quem.unidadeId))) {
      await auditar(db, { usuarioId: quem.usuarioId, acao: "caixa.autorizar", resultado: "recusado", alvoTipo: "caixa_autorizacao", alvoId: id, detalhes: { operacao: "ver_valor", motivo: "sem_cargo" }, ip: quem.ip });
      throw new ErroDeRegra("sem_permissao", "Só quem aprova (o supervisor ou o gerente desta loja) vê o valor antes da recontagem.");
    }
    if (x.situacao !== "esperando") throw new ErroDeRegra("conflito", "Este pedido já foi respondido ou venceu. O valor aparece depois da recontagem do envelope.");
    await sql`INSERT INTO caixa_autorizacao_visto (pedido_id, usuario_id) VALUES (${id}, ${quem.usuarioId}) ON CONFLICT DO NOTHING`.execute(trx);
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "caixa.autorizar", resultado: "permitido", alvoTipo: "caixa_autorizacao", alvoId: id, detalhes: { operacao: "ver_valor" }, ip: quem.ip });
    return publico((await lerPedidos(trx, sql`p.id = ${id}`, verConta, leitor, verFinanceiro))[0]!);
  });
}

const esquemaResponder = z.object({ id: idPositivo, aprovado: z.boolean({ error: "Diga se aprova ou recusa." }) }).strict();

/** O gerente ou o supervisor aprova ou recusa. Uma resposta por pedido; quem pede não responde. */
export async function responderAutorizacao(db: Banco, ator: Ator | null, dados: unknown): Promise<PedidoDeAutorizacao> {
  const quem = await daUnidade(db, ator, "caixa.autorizar");
  const p = esquemaResponder.safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", "Resposta inválida.");
  const d = p.data;
  const leitorDeQuemResponde = await leitorDoCaixa(db, quem.usuarioId, quem.unidadeId);
  await db.transaction().execute(async (trx) => {
    await sql`SELECT 1 FROM caixa_autorizacao_pedido WHERE id = ${d.id} FOR UPDATE`.execute(trx);
    const x = (await lerPedidos(trx, sql`p.id = ${d.id}`))[0];
    if (!x || x.unidadeId !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
    const recusar = async (motivo: string, mensagem: string) => {
      await auditar(db, { usuarioId: quem.usuarioId, acao: "caixa.autorizar", resultado: "recusado", alvoTipo: "caixa_autorizacao", alvoId: d.id, detalhes: { motivo }, ip: quem.ip });
      throw new ErroDeRegra("sem_permissao", mensagem);
    };
    if (x.pedidoPorId === quem.usuarioId) await recusar("propria", "Quem pede não autoriza o próprio pedido.");
    if (!(await podeLiberar(trx, quem.usuarioId, quem.unidadeId))) await recusar("sem_cargo", "Só o supervisor ou o gerente desta loja autoriza.");
    if (x.situacao === "vencida") throw new ErroDeRegra("conflito", "Este pedido venceu. O caixa pede de novo.");
    if (x.situacao !== "esperando") throw new ErroDeRegra("conflito", "Este pedido já foi respondido.");
    await sql`INSERT INTO caixa_autorizacao_resposta (pedido_id, aprovado, por) VALUES (${d.id}, ${d.aprovado}, ${quem.usuarioId})`.execute(trx);
    // Quem responde a uma sangria conhece o valor (decisão 0069): também fica entre os que viram.
    if (x.operacao === "sangria" && !leitorDeQuemResponde.socio) await sql`INSERT INTO caixa_autorizacao_visto (pedido_id, usuario_id) VALUES (${d.id}, ${quem.usuarioId}) ON CONFLICT DO NOTHING`.execute(trx);
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "caixa.autorizar", resultado: "permitido", alvoTipo: "caixa_autorizacao", alvoId: d.id, detalhes: { aprovado: d.aprovado, resumo: x.resumo, pedidoPor: x.pedidoPorId, ...(x.forma ? { forma: x.forma } : {}) }, ip: quem.ip });
  });
  return lerPedido(db, d.id, pode(quem.cargoAtivo, "funcionarios.consumo"), leitorDeQuemResponde, pode(quem.cargoAtivo, "financeiro.ver"));
}

/**
 * Confere uma autorização aprovada pelo celular (chamado por conferirQuemAutoriza), SEM gastá-la: é de quem
 * pede, da loja e do caixa aberto agora, da mesma operação (valor, pagamento, pedido), aprovada, não vencida e
 * não usada. Quem gasta é a operação, na própria transação (consumirAutorizacao): se a operação falhar, a
 * aprovação continua valendo.
 */
export async function conferirAutorizacaoDoCelular(
  db: Banco,
  quem: Ator & { unidadeId: number },
  autorizacaoId: number,
  contexto: Record<string, unknown>,
  alvo: { tipo: string; id: number },
): Promise<{ id: number; nome: string; autorizacaoId: number }> {
  const recusar = async (motivo: string, mensagem: string): Promise<never> => {
    await auditar(db, { usuarioId: quem.usuarioId, acao: "caixa.autorizar", resultado: "recusado", alvoTipo: alvo.tipo, alvoId: alvo.id, detalhes: { motivo, autorizacaoId, ...contexto }, ip: quem.ip });
    throw new ErroDeRegra("sem_permissao", mensagem);
  };
  const x = (
    await sql<{ pedido_por: number; unidade_id: number; sessao_id: number; contexto: unknown; aprovado: boolean | null; por: number | null; nome: string | null; vencido: boolean; usado: boolean }>`
      SELECT p.pedido_por, p.unidade_id, p.sessao_id, p.contexto, r.aprovado, r.por, u.nome, p.expira_em < clock_timestamp() AS vencido,
        EXISTS (SELECT 1 FROM caixa_autorizacao_uso x WHERE x.pedido_id = p.id) AS usado
      FROM caixa_autorizacao_pedido p LEFT JOIN caixa_autorizacao_resposta r ON r.pedido_id = p.id LEFT JOIN usuario u ON u.id = r.por
      WHERE p.id = ${autorizacaoId}`.execute(db)
  ).rows[0];
  if (!x || x.pedido_por !== quem.usuarioId || x.unidade_id !== quem.unidadeId) return recusar("autorizacao_de_outro", "Autorização não encontrada.");
  // Presa ao caixa aberto em que foi pedida (o resumo que o gerente leu diz qual).
  const aberta = await sessaoAbertaDe(db, quem.usuarioId);
  if (!aberta || aberta.id !== x.sessao_id) return recusar("outra_sessao", "Esta autorização foi pedida em outro caixa. Peça de novo.");
  if (canonico(x.contexto) !== canonico(contexto)) return recusar("outra_operacao", "Esta autorização foi dada para outra operação ou outro valor. Peça de novo.");
  if (!x.aprovado) return recusar("nao_aprovada", "A autorização ainda não foi aprovada.");
  if (x.usado) return recusar("ja_usada", "Esta autorização já foi usada. Peça de novo.");
  if (x.vencido) return recusar("vencida", "A autorização venceu. Peça de novo.");
  // O aprovador ainda precisa ter o cargo na loja.
  if (!(await podeLiberar(db, x.por!, quem.unidadeId))) return recusar("sem_cargo", "Quem aprovou não é mais supervisor ou gerente desta loja.");
  return { id: x.por!, nome: x.nome!, autorizacaoId };
}

/**
 * Gasta a autorização na transação da operação, ligada ao que ela gravou (o alvo). Usada duas vezes ao mesmo
 * tempo: a segunda desfaz a própria operação. Vencida entre a conferência e agora: também desfaz.
 */
export async function consumirAutorizacao(trx: Banco, autorizacaoId: number | undefined, alvo: { tipo: string; id: number | string }): Promise<void> {
  if (!autorizacaoId) return;
  const p = (await sql<{ vencido: boolean }>`SELECT expira_em < clock_timestamp() AS vencido FROM caixa_autorizacao_pedido WHERE id = ${autorizacaoId} FOR UPDATE`.execute(trx)).rows[0];
  if (!p || p.vencido) throw new ErroDeRegra("sem_permissao", "A autorização venceu. Peça de novo.");
  const r = await sql`INSERT INTO caixa_autorizacao_uso (pedido_id, alvo_tipo, alvo_id) VALUES (${autorizacaoId}, ${alvo.tipo}, ${String(alvo.id)})
    ON CONFLICT DO NOTHING RETURNING pedido_id`.execute(trx);
  if (!r.rows.length) throw new ErroDeRegra("sem_permissao", "Esta autorização já foi usada. Peça de novo.");
}
