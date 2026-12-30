/** Consultas de leitura: auditoria (RC-17, base). Avisos ficam em avisos.ts. */
import { sql, type Banco } from "@erp/banco";
import { caixaCego, CARGOS_QUE_VEEM_TUDO } from "./caixa-cego";
import { NOME_DA_FORMA, SANGRIA_SEM_VALOR } from "./caixa-comum";
import { veDinheiroDoClube } from "./clube-premios";
import { z } from "zod";
import { ErroDeRegra } from "./erros";
import { ACOES_FINANCEIRAS, pode } from "./permissoes";
import { cargosVigentes, exigir, type Ator } from "./sessao";

const filtrosAuditoria = z.object({
  usuarioId: z.coerce.number().int().positive().optional(),
  acao: z.string().max(60).optional(),
  resultado: z.enum(["permitido", "recusado", "falhou"]).optional(),
  de: z.coerce.date().optional(),
  ate: z.coerce.date().optional(),
  antesDe: z.coerce.number().int().positive().optional(), // paginação: id do último da página anterior
  limite: z.coerce.number().int().min(1).max(200).default(50),
});

/** Operações que mexem na conta do funcionário (compras na conta, quitações, estornos, desconto e saldo). */
const OPERACOES_DA_CONTA = new Set(["quitar_conta_funcionario", "estornar_quitacao", "estorno_quitacao", "ver_conta_funcionario", "ver_extrato", "desconto_funcionario", "conta_funcionario"]);

/**
 * O registro é da conta do funcionário? Alvo `funcionario_conta`, a ação `funcionarios.consumo`, as operações acima ou
 * um pagamento (receber ou estornar) na forma "conta do funcionário".
 */
export function ehDaContaDoFuncionario(r: { acao: string; alvoTipo: string | null; detalhes: unknown }): boolean {
  const d = (r.detalhes ?? {}) as Record<string, unknown>;
  // Autorização pelo celular de um estorno de quitação: o pedido (contexto) e a resposta (resumo, que antes tinha o nome).
  const pedido = (d.pedirAutorizacao ?? {}) as Record<string, unknown>;
  // A resposta de um estorno de pagamento na conta do funcionário gravada antes de a forma ir junto (decisão 0044, item 10):
  // o resumo traz a forma e o valor ("Estorno de Conta do funcionário R$ 19,87 da comanda 2").
  const resumoDaQuitacao = typeof d.resumo === "string" && (d.resumo.startsWith("Estorno da quitação") || d.resumo.startsWith(RESUMO_DO_ESTORNO_NA_CONTA));
  return (
    r.alvoTipo === "funcionario_conta" ||
    r.acao === "funcionarios.consumo" ||
    OPERACOES_DA_CONTA.has(String(d.operacao)) ||
    d.forma === "conta_funcionario" ||
    pedido.operacao === "estorno_quitacao" ||
    resumoDaQuitacao
  );
}

/** Começo do resumo do pedido de autorização de um estorno na conta do funcionário e na fatura da empresa. */
const RESUMO_DO_ESTORNO_NA_CONTA = `Estorno de ${NOME_DA_FORMA.conta_funcionario} `;
const RESUMO_DO_ESTORNO_NA_FATURA = `Estorno de ${NOME_DA_FORMA.fatura_empresa} `;

/** Operações do convênio de empresas (decisão 0047): desconto no caixa, identificação e fatura. */
const OPERACOES_DO_CONVENIO = new Set(["desconto_convenio", "identificar_convenio"]);

/**
 * O registro é do convênio de empresas (cadastro, lista de pessoas, fatura, desconto, identificação ou pagamento na fatura)?
 * Valores da empresa e dados das pessoas: para quem não tem o financeiro nem o cadastro dos convênios (o gerente que não é
 * sócio), o registro fica na lista sem os detalhes (decisão 0047).
 */
export function ehDoConvenio(r: { acao: string; alvoTipo: string | null; detalhes: unknown }): boolean {
  const d = (r.detalhes ?? {}) as Record<string, unknown>;
  // A resposta de um estorno na fatura da empresa gravada antes de a forma ir junto (decisão 0047, item 7): o resumo traz o valor.
  const resumoDaFatura = typeof d.resumo === "string" && d.resumo.startsWith(RESUMO_DO_ESTORNO_NA_FATURA);
  return (
    r.alvoTipo === "convenio" ||
    r.alvoTipo === "convenio_fatura" ||
    r.acao === "convenios.gerenciar" ||
    OPERACOES_DO_CONVENIO.has(String(d.operacao)) ||
    d.forma === "fatura_empresa" ||
    resumoDaFatura
  );
}

type LinhaDaAuditoria = { acao: string; alvoTipo: string | null; alvoId: string | null; detalhes: unknown };
const objeto = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** Pedido de autorização (ou resposta) de uma operação que mexe no dinheiro da gaveta (decisão 0069). */
const RESUMO_DE_DINHEIRO = /^(Sangria|Suprimento|Estorno de Dinheiro|Estorno da quitação)/;

/**
 * Registro da auditoria que leva um valor de dinheiro em espécie de um caixa (decisão 0069, H8): sangria, suprimento,
 * pedido de autorização de sangria, suprimento ou estorno em dinheiro e a resposta, senha de quem autoriza, abertura
 * (fundo), fechamento (contado e troco), contagem surpresa, pagamento e estorno em dinheiro, quitação e estorno de
 * quitação em dinheiro, a recontagem (contado e diferença) e a tentativa que não bateu. Devolve de que caixa (ou pedido,
 * ou envelope) ele depende para voltar a aparecer.
 */
function dependeDaRecontagem(l: LinhaDaAuditoria): { tipo: "pedido" | "sessao" | "envelope"; id: number } | null {
  const d = objeto(l.detalhes);
  const id = Number(l.alvoId);
  const sessaoDosDetalhes = Number(d.sessaoId);
  const daSessao = Number.isInteger(sessaoDosDetalhes) && sessaoDosDetalhes > 0 ? ({ tipo: "sessao", id: sessaoDosDetalhes } as const) : null;
  // Sangria e suprimento lançados (valor, envelope).
  if (l.alvoTipo === "caixa_movimento" && (d.operacao === "sangria" || d.operacao === "suprimento")) return daSessao;
  // Pagamento, estorno, quitação e estorno de quitação em dinheiro (o detalhe diz o caixa).
  if (d.forma === "dinheiro" && (l.alvoTipo === "pedido" || l.alvoTipo === "funcionario_conta")) return daSessao;
  if (!Number.isInteger(id) || id <= 0) return null;
  // Pedido de autorização (o pedido leva o valor da sangria ou do suprimento; a resposta, o resumo com o valor).
  if (l.alvoTipo === "caixa_autorizacao") {
    const operacao = objeto(d.pedirAutorizacao).operacao;
    if (operacao === "sangria" || operacao === "suprimento" || (typeof d.resumo === "string" && RESUMO_DE_DINHEIRO.test(d.resumo))) return { tipo: "pedido", id };
  }
  if (l.alvoTipo === "caixa_sessao") {
    // A senha de quem autoriza (certa ou errada) e a recusa da autorização pelo celular levam o valor do movimento.
    if (d.operacao === "sangria" || d.operacao === "suprimento") return { tipo: "sessao", id };
    // A abertura (fundo e o troco do anterior), o fechamento (contado e troco) e a contagem surpresa (o esperado).
    if (d.operacao === "abrir" || d.operacao === "fechar" || d.operacao === "passagem" || d.operacao === "contagem_surpresa") return { tipo: "sessao", id };
    // A conferência pela mão (a justificativa pode citar a diferença; a de um sócio com o caixa ainda cego pelo seguinte,
    // H12, nem deve aparecer como feita).
    if (l.acao === "caixa.conferir" && "justificativa" in d) return { tipo: "sessao", id };
  }
  // A recontagem (contado e diferença) e a tentativa que não bateu: com o caixa ainda cego, o resultado de um envelope
  // ajudaria a achar o outro pela conta.
  if (l.alvoTipo === "caixa_envelope" && ("contadoCentavos" in d || "diferencaCentavos" in d)) return { tipo: "envelope", id };
  return null;
}

const CAMPOS_DE_VALOR = ["valorCentavos", "recebidoCentavos", "contadoCentavos", "deixadoCentavos", "esperadoCentavos", "diferencaCentavos", "fundoCentavos", "anteriorCentavos"];
const OCULTO_ATE_RECONTAR = "Valor escondido até a recontagem dos envelopes deste caixa (decisão 0069).";

/** O resumo de um pedido de autorização de dinheiro, sem o valor ("Sangria", "Suprimento", "Estorno em dinheiro"...). */
function resumoSemValor(resumo: string): string {
  if (resumo.startsWith("Sangria")) return SANGRIA_SEM_VALOR;
  if (resumo.startsWith("Suprimento")) return "Suprimento";
  if (resumo.startsWith("Estorno de Dinheiro")) return "Estorno em dinheiro";
  if (resumo.startsWith("Estorno da quitação")) return "Estorno da quitação da conta de um funcionário";
  return resumo;
}

/** Os detalhes sem o valor: o resto (quem, o quê, motivo, envelope) continua. */
function semOValor(detalhes: unknown): Record<string, unknown> {
  const d = { ...objeto(detalhes) };
  for (const c of CAMPOS_DE_VALOR) if (c in d) d[c] = null;
  // Texto livre que pode citar valores (a justificativa da conferência ou da abertura).
  if ("justificativa" in d) d.justificativa = null;
  if (typeof d.resumo === "string") d.resumo = resumoSemValor(d.resumo);
  if (d.pedirAutorizacao) d.pedirAutorizacao = { ...objeto(d.pedirAutorizacao), valorCentavos: null };
  return { ...d, oculto: OCULTO_ATE_RECONTAR };
}

/**
 * Para cada registro: a loja do caixa dele e se ele já pode mostrar o valor (o caixa fechou e não está mais cego: todos os
 * envelopes dele, e dos caixas vizinhos do terminal, recontados).
 */
async function situacaoDosCaixas(db: Banco, deps: { tipo: string; id: number }[]): Promise<Map<string, { unidadeId: number; livre: boolean }>> {
  const ids = (t: string) => [...new Set(deps.filter((x) => x.tipo === t).map((x) => x.id))];
  // A mesma regra do relatório e das Autorizações (caixa aberto também é cego).
  const livre = sql`(NOT ${caixaCego(sql`s.id`)})`;
  const r = await sql<{ chave: string; unidade_id: number; livre: boolean }>`
    SELECT 'sessao:' || s.id AS chave, s.unidade_id, ${livre} AS livre FROM caixa_sessao s WHERE s.id = ANY(${ids("sessao")}::int[])
    UNION ALL
    SELECT 'envelope:' || en.id, s.unidade_id, ${livre} FROM caixa_envelope en JOIN caixa_sessao s ON s.id = en.sessao_id WHERE en.id = ANY(${ids("envelope")}::int[])
    UNION ALL
    SELECT 'pedido:' || p.id, s.unidade_id, ${livre} FROM caixa_autorizacao_pedido p JOIN caixa_sessao s ON s.id = p.sessao_id WHERE p.id = ANY(${ids("pedido")}::int[])`.execute(db);
  return new Map(r.rows.map((x) => [x.chave, { unidadeId: x.unidade_id, livre: x.livre }]));
}

/** Registro do financeiro completo (E30, decisão 0079): o alvo começa com "fin_". Uma regra só para os PRs que vierem. */
export function ehDoFinanceiro(l: { alvoTipo: string | null }): boolean {
  return typeof l.alvoTipo === "string" && l.alvoTipo.startsWith("fin_");
}

/**
 * Registro feito com uma ação do dinheiro da empresa (`ACOES_FINANCEIRAS`: a regra de pagamento do motoboy, o ajuste da
 * prestação, a conta do funcionário, o convênio, o financeiro...), permitido. Os detalhes só para quem tem `financeiro.ver`
 * E a própria ação (a regra do motoboy é só dos sócios e do programador, decisão 0011: o administrador, que tem o
 * financeiro, também não vê). A recusa continua com o cargo e o motivo (quem tentou o quê). Uma regra só para as ações que
 * vierem (decisões 0011 e 0041).
 */
/**
 * Ações financeiras cujo registro quem tem `financeiro.ver` vê inteiro, mesmo sem a ação (revisão do PR 736, L5, decisão do
 * coordenador): a aprovação da conta a pagar, porque quem aprovou, a versão e o valor já aparecem no detalhe da conta; e as
 * despesas fixas (E30 PR 7, hipótese): o financeiro vê o modelo e as contas que ele gera, só não lança nem muda. As outras
 * continuam pedindo a própria ação (a regra do motoboy). O gerente que não é sócio continua sem ver (não tem o financeiro).
 */
export const ACOES_FINANCEIRAS_A_QUEM_VE: readonly string[] = ["financeiro.contas_pagar_aprovar", "financeiro.despesas_fixas"];

export function ehDeAcaoFinanceira(l: { acao: string; resultado?: string }): boolean {
  return l.resultado === "permitido" && (ACOES_FINANCEIRAS as readonly string[]).includes(l.acao);
}

/** O valor de referência do ponto do Clube (H14 da 0072): dinheiro dos pontos, só para quem vê o dinheiro do Clube. */
export function ehDoDinheiroDoClube(l: { alvoTipo: string | null; resultado?: string }): boolean {
  return l.resultado === "permitido" && l.alvoTipo === "clube_ponto_referencia";
}

/**
 * Auditoria (RC-17). Sangria cega (decisão 0069): para quem pode recontar envelopes (qualquer cargo vigente com
 * `caixa.conferir`) e não é sócio, os valores em espécie de um caixa saem sem o valor até a recontagem (H8); o registro continua na
 * lista (quem fez, o quê, quando, o motivo). A conta do funcionário é dado do financeiro (decisão 0044): para quem não tem
 * `funcionarios.consumo` (o gerente que não é sócio), o registro continua na lista (quem fez, o quê e quando), mas sem os
 * detalhes (valores, saldo, forma, funcionário) e sem o alvo quando o alvo é a pessoa.
 */
export async function consultarAuditoria(db: Banco, ator: Ator | null, filtros: unknown) {
  const quem = await exigir(db, ator, "auditoria.ver", { tipo: "auditoria" });
  const parse = filtrosAuditoria.safeParse(filtros);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", "Filtro inválido.");
  const f = parse.data;
  let q = db
    .selectFrom("auditoria")
    .leftJoin("usuario", "usuario.id", "auditoria.usuario_id")
    .select([
      "auditoria.id",
      "auditoria.ocorrido_em as ocorridoEm",
      "auditoria.usuario_id as usuarioId",
      "usuario.nome as usuarioNome",
      // A matrícula de quem fez (decisão 0063): quem vê a auditoria já vê os funcionários.
      "usuario.matricula as usuarioMatricula",
      "auditoria.acao",
      "auditoria.resultado",
      "auditoria.alvo_tipo as alvoTipo",
      "auditoria.alvo_id as alvoId",
      "auditoria.detalhes",
    ]);
  if (f.usuarioId) q = q.where("auditoria.usuario_id", "=", f.usuarioId);
  if (f.acao) q = q.where("auditoria.acao", "=", f.acao);
  if (f.resultado) q = q.where("auditoria.resultado", "=", f.resultado);
  if (f.de) q = q.where("auditoria.ocorrido_em", ">=", f.de);
  if (f.ate) q = q.where("auditoria.ocorrido_em", "<=", f.ate);
  if (f.antesDe) q = q.where("auditoria.id", "<", String(f.antesDe));
  const lidas = await q.orderBy("auditoria.id", "desc").limit(f.limite).execute();
  const deps = lidas.map((l) => dependeDaRecontagem(l));
  // Os sócios veem tudo sobre dinheiro; quem reconta e não é sócio (gerente, administrador) não vê até a recontagem. Por
  // loja (decisão 0069): sócio de outra loja, ou quem não reconta nesta, vale para cada caixa conforme a loja dele.
  let linhas = lidas;
  if (deps.some((x) => x)) {
    const cargos = await cargosVigentes(db, quem.usuarioId);
    const socioEm = new Set(cargos.filter((c) => (CARGOS_QUE_VEEM_TUDO as readonly string[]).includes(c.cargo)).map((c) => c.unidadeId));
    const recontaEm = new Set(cargos.filter((c) => pode(c.cargo, "caixa.conferir")).map((c) => c.unidadeId));
    const caixas = await situacaoDosCaixas(db, deps.filter((x) => x !== null));
    linhas = lidas.map((l, i) => {
      const dep = deps[i];
      const c = dep ? caixas.get(`${dep.tipo}:${dep.id}`) : undefined;
      return c && !c.livre && recontaEm.has(c.unidadeId) && !socioEm.has(c.unidadeId) ? { ...l, detalhes: semOValor(l.detalhes) } : l;
    });
  }
  const veConta = pode(quem.cargoAtivo, "funcionarios.consumo");
  // O fechamento da sorveteria (decisão 0046): o motivo da correção pode ter um valor escrito; só quem vê o faturamento.
  const veFaturamento = pode(quem.cargoAtivo, "faturamento.ver");
  const veConvenio = pode(quem.cargoAtivo, "financeiro.ver") || pode(quem.cargoAtivo, "convenios.gerenciar");
  // O financeiro completo (E30, decisão 0079): todo alvo que começa com "fin_" (contas, saldo inicial, plano de contas e o que
  // vier) é dado do financeiro. Sem financeiro.ver (hoje, pela matriz, só o gerente que não é sócio), o registro continua (quem, o quê,
  // quando), sem os detalhes (valor, motivo, a frase com o valor, o nome e o banco da conta).
  const veFinanceiro = pode(quem.cargoAtivo, "financeiro.ver");
  const veAcaoFinanceira = (acao: string) =>
    veFinanceiro && (ACOES_FINANCEIRAS_A_QUEM_VE.includes(acao) || pode(quem.cargoAtivo, acao as (typeof ACOES_FINANCEIRAS)[number]));
  const veClube = veDinheiroDoClube(quem.cargoAtivo);
  const veTodasAsFinanceiras = ACOES_FINANCEIRAS.every((a) => veAcaoFinanceira(a));
  if (veConta && veFaturamento && veConvenio && veFinanceiro && veTodasAsFinanceiras && veClube) return linhas;
  const operacao = (l: { detalhes: unknown }) => ((l.detalhes ?? {}) as Record<string, unknown>).operacao ?? null;
  return linhas.map((l) => {
    if (!veFinanceiro && ehDoFinanceiro(l))
      return { ...l, detalhes: { operacao: ((l.detalhes ?? {}) as Record<string, unknown>).operacao ?? null, oculto: "Financeiro: só os sócios e o financeiro veem os detalhes." } };
    if (!veConta && ehDaContaDoFuncionario(l))
      return {
        ...l,
        alvoId: l.alvoTipo === "funcionario_conta" ? null : l.alvoId,
        detalhes: { operacao: ((l.detalhes ?? {}) as Record<string, unknown>).operacao ?? null, oculto: "Conta do funcionário: só o financeiro e os sócios veem os detalhes." },
      };
    if (!veConvenio && ehDoConvenio(l))
      return { ...l, detalhes: { operacao: ((l.detalhes ?? {}) as Record<string, unknown>).operacao ?? null, oculto: "Convênio de empresa: só o financeiro e os sócios veem os detalhes." } };
    // Depois da conta do funcionário e do convênio (que têm a frase própria e as regras de quem vê de cada um).
    // Quem tem o financeiro e não a ação (o administrador e a regra do motoboy, 0011): a ação é só dos sócios e do programador.
    if (ehDeAcaoFinanceira(l) && !veAcaoFinanceira(l.acao))
      return {
        ...l,
        detalhes: {
          operacao: operacao(l),
          oculto: veFinanceiro ? "Financeiro: só os sócios e o programador veem os detalhes." : "Financeiro: só os sócios e o financeiro veem os detalhes.",
        },
      };
    if (!veClube && ehDoDinheiroDoClube(l)) return { ...l, detalhes: { operacao: operacao(l), oculto: "Valor do ponto do Clube: só os sócios veem." } };
    if (!veFaturamento && l.acao === "sorveteria.lancar" && l.resultado === "permitido" && l.detalhes && typeof l.detalhes === "object" && "motivo" in l.detalhes) {
      const resto = { ...(l.detalhes as Record<string, unknown>) };
      delete resto.motivo;
      return { ...l, detalhes: { ...resto, motivoOculto: "Motivo da correção da sorveteria: só os sócios e o financeiro veem." } };
    }
    return l;
  });
}
