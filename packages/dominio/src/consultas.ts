/** Consultas de leitura: auditoria (RC-17, base). Avisos ficam em avisos.ts. */
import { sql, type Banco } from "@erp/banco";
import { recontaNaLoja } from "./caixa-cego";
import { SANGRIA_SEM_VALOR } from "./caixa-comum";
import { z } from "zod";
import { ErroDeRegra } from "./erros";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";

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
  const resumoDaQuitacao = typeof d.resumo === "string" && d.resumo.startsWith("Estorno da quitação");
  return (
    r.alvoTipo === "funcionario_conta" ||
    r.acao === "funcionarios.consumo" ||
    OPERACOES_DA_CONTA.has(String(d.operacao)) ||
    d.forma === "conta_funcionario" ||
    pedido.operacao === "estorno_quitacao" ||
    resumoDaQuitacao
  );
}

/** Operações do convênio de empresas (decisão 0047): desconto no caixa, identificação e fatura. */
const OPERACOES_DO_CONVENIO = new Set(["desconto_convenio", "identificar_convenio"]);

/**
 * O registro é do convênio de empresas (cadastro, lista de pessoas, fatura, desconto, identificação ou pagamento na fatura)?
 * Valores da empresa e dados das pessoas: para quem não tem o financeiro nem o cadastro dos convênios (o gerente que não é
 * sócio), o registro fica na lista sem os detalhes (decisão 0047).
 */
export function ehDoConvenio(r: { acao: string; alvoTipo: string | null; detalhes: unknown }): boolean {
  const d = (r.detalhes ?? {}) as Record<string, unknown>;
  return r.alvoTipo === "convenio" || r.alvoTipo === "convenio_fatura" || r.acao === "convenios.gerenciar" || OPERACOES_DO_CONVENIO.has(String(d.operacao)) || d.forma === "fatura_empresa";
}

type LinhaDaAuditoria = { acao: string; alvoTipo: string | null; alvoId: string | null; detalhes: unknown };
const objeto = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/**
 * Registro da auditoria que leva o valor de uma sangria ou os números da gaveta (decisão 0069), e do que ele depende para
 * voltar a aparecer: o movimento (o envelope dessa sangria recontado), o pedido de autorização (como na lista de
 * Autorizações), a sessão do caixa (fechada e com todos os envelopes recontados) ou o envelope (recontado).
 */
function dependeDaRecontagem(l: LinhaDaAuditoria): { tipo: "movimento" | "pedido" | "sessao" | "envelope"; id: number } | null {
  const d = objeto(l.detalhes);
  const id = Number(l.alvoId);
  if (!Number.isInteger(id) || id <= 0) return null;
  // A sangria lançada (valor, envelope).
  if (l.alvoTipo === "caixa_movimento" && d.operacao === "sangria") return { tipo: "movimento", id };
  // Pedido de autorização da sangria (o pedido leva o valor; a resposta, o resumo "Sangria de R$ X").
  if (l.alvoTipo === "caixa_autorizacao" && (objeto(d.pedirAutorizacao).operacao === "sangria" || (typeof d.resumo === "string" && d.resumo.startsWith("Sangria"))))
    return { tipo: "pedido", id };
  if (l.alvoTipo === "caixa_sessao") {
    // A senha de quem autoriza (certa ou errada) e a recusa da autorização pelo celular levam o valor da sangria.
    if (d.operacao === "sangria") return { tipo: "sessao", id };
    // O fechamento (contado e troco: o envelope do fechamento é a diferença) e a contagem surpresa (o esperado).
    if (d.operacao === "fechar" || d.operacao === "passagem" || d.operacao === "contagem_surpresa") return { tipo: "sessao", id };
  }
  // Tentativa de recontagem que não bateu (o que foi contado diz o que o envelope não tem).
  if (l.alvoTipo === "caixa_envelope" && d.motivo === "nao_bate") return { tipo: "envelope", id };
  return null;
}

const CAMPOS_DE_VALOR = ["valorCentavos", "contadoCentavos", "deixadoCentavos", "esperadoCentavos", "diferencaCentavos"];
const OCULTO_ATE_RECONTAR = "Valor escondido até a recontagem dos envelopes deste caixa (decisão 0069).";

/** Os detalhes sem o valor: o resto (quem, o quê, motivo, envelope) continua. */
function semOValor(detalhes: unknown): Record<string, unknown> {
  const d = { ...objeto(detalhes) };
  for (const c of CAMPOS_DE_VALOR) if (c in d) d[c] = null;
  if (typeof d.resumo === "string" && d.resumo.startsWith("Sangria")) d.resumo = SANGRIA_SEM_VALOR;
  if (d.pedirAutorizacao) d.pedirAutorizacao = { ...objeto(d.pedirAutorizacao), valorCentavos: null };
  return { ...d, oculto: OCULTO_ATE_RECONTAR };
}

/** Quais dos registros já podem mostrar o valor (a recontagem aconteceu). */
async function liberados(db: Banco, deps: { tipo: string; id: number }[]): Promise<Set<string>> {
  const ids = (t: string) => [...new Set(deps.filter((x) => x.tipo === t).map((x) => x.id))];
  const pendente = (sessao: ReturnType<typeof sql>) => sql`EXISTS (SELECT 1 FROM caixa_envelope en WHERE en.sessao_id = ${sessao}
    AND NOT EXISTS (SELECT 1 FROM caixa_envelope_recontagem r WHERE r.envelope_id = en.id))`;
  const r = await sql<{ chave: string }>`
    SELECT 'movimento:' || en.movimento_id AS chave FROM caixa_envelope en JOIN caixa_envelope_recontagem r ON r.envelope_id = en.id
      WHERE en.movimento_id = ANY(${ids("movimento")}::int[])
    UNION ALL
    SELECT 'envelope:' || r.envelope_id FROM caixa_envelope_recontagem r WHERE r.envelope_id = ANY(${ids("envelope")}::int[])
    UNION ALL
    SELECT 'sessao:' || s.id FROM caixa_sessao s WHERE s.id = ANY(${ids("sessao")}::int[]) AND s.fechada_em IS NOT NULL AND NOT ${pendente(sql`s.id`)}
    UNION ALL
    SELECT 'pedido:' || p.id FROM caixa_autorizacao_pedido p JOIN caixa_sessao s ON s.id = p.sessao_id
      WHERE p.id = ANY(${ids("pedido")}::int[]) AND (
        EXISTS (SELECT 1 FROM caixa_autorizacao_uso x JOIN caixa_envelope en ON x.alvo_tipo = 'caixa_movimento' AND en.movimento_id::text = x.alvo_id
                JOIN caixa_envelope_recontagem rc ON rc.envelope_id = en.id WHERE x.pedido_id = p.id)
        OR (NOT EXISTS (SELECT 1 FROM caixa_autorizacao_uso x WHERE x.pedido_id = p.id) AND s.fechada_em IS NOT NULL AND NOT ${pendente(sql`s.id`)}))`.execute(db);
  return new Set(r.rows.map((x) => x.chave));
}

/**
 * Auditoria (RC-17). Sangria cega (decisão 0069): para quem pode recontar envelopes (qualquer cargo vigente com
 * `caixa.conferir`), o valor da sangria e os números da gaveta saem sem o valor até a recontagem; o registro continua na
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
  let linhas = lidas;
  if (deps.some((x) => x) && (await recontaNaLoja(db, quem.usuarioId, null))) {
    const ok = await liberados(db, deps.filter((x) => x !== null));
    linhas = lidas.map((l, i) => {
      const dep = deps[i];
      return dep && !ok.has(`${dep.tipo}:${dep.id}`) ? { ...l, detalhes: semOValor(l.detalhes) } : l;
    });
  }
  const veConta = pode(quem.cargoAtivo, "funcionarios.consumo");
  // O fechamento da sorveteria (decisão 0046): o motivo da correção pode ter um valor escrito; só quem vê o faturamento.
  const veFaturamento = pode(quem.cargoAtivo, "faturamento.ver");
  const veConvenio = pode(quem.cargoAtivo, "financeiro.ver") || pode(quem.cargoAtivo, "convenios.gerenciar");
  if (veConta && veFaturamento && veConvenio) return linhas;
  return linhas.map((l) => {
    if (!veConta && ehDaContaDoFuncionario(l))
      return {
        ...l,
        alvoId: l.alvoTipo === "funcionario_conta" ? null : l.alvoId,
        detalhes: { operacao: ((l.detalhes ?? {}) as Record<string, unknown>).operacao ?? null, oculto: "Conta do funcionário: só o financeiro e os sócios veem os detalhes." },
      };
    if (!veConvenio && ehDoConvenio(l))
      return { ...l, detalhes: { operacao: ((l.detalhes ?? {}) as Record<string, unknown>).operacao ?? null, oculto: "Convênio de empresa: só o financeiro e os sócios veem os detalhes." } };
    if (!veFaturamento && l.acao === "sorveteria.lancar" && l.resultado === "permitido" && l.detalhes && typeof l.detalhes === "object" && "motivo" in l.detalhes) {
      const resto = { ...(l.detalhes as Record<string, unknown>) };
      delete resto.motivo;
      return { ...l, detalhes: { ...resto, motivoOculto: "Motivo da correção da sorveteria: só os sócios e o financeiro veem." } };
    }
    return l;
  });
}
