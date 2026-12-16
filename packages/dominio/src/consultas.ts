/** Consultas de leitura: auditoria (RC-17, base). Avisos ficam em avisos.ts. */
import type { Banco } from "@erp/banco";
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

/**
 * Auditoria (RC-17). A conta do funcionário é dado do financeiro (decisão 0044): para quem não tem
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
  const linhas = await q.orderBy("auditoria.id", "desc").limit(f.limite).execute();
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
