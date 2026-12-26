/**
 * Gestão → Empresas (E25.3, RC-07 §3.3; migração 0053). Os pedidos de orçamento que chegam pelo site viram
 * oportunidades com situação: Novo, Em conversa, Proposta enviada, Fechado, Perdido (com motivo). Cada troca
 * de situação é uma linha nova com autor e hora (RC-17: nada se altera nem se apaga) e vai para a auditoria.
 * Ver: `empresas.ver`. Trocar a situação: `empresas.gerenciar` (dono, administrador e gerente geral; hipótese
 * do RC-07). O site grava pela função registrar_orcamento (papel erp_site_orcamento), nunca por aqui.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { exigir, type Ator } from "./sessao";
import { pode } from "./permissoes";
import {
  LIMITES_DO_ORCAMENTO,
  SITUACOES_DO_ORCAMENTO,
  type LugarDoEvento,
  type ServicoDeEmpresa,
  type SituacaoDoOrcamento,
  temCaractereDeControle,
} from "./empresas-comum";

export type OrcamentoNaLista = {
  id: number;
  recebidoEm: string;
  servico: ServicoDeEmpresa;
  pacote: string | null;
  dataEvento: string;
  pessoas: number;
  empresa: string;
  situacao: SituacaoDoOrcamento;
  prazoCurto: boolean;
};

export type MudancaDeSituacao = {
  situacao: SituacaoDoOrcamento;
  motivo: string | null;
  /** "site" na primeira (o pedido chegou); senão, o nome de quem trocou. */
  por: string;
  em: string;
};

export type DetalheDoOrcamento = OrcamentoNaLista & {
  horario: string | null;
  onde: LugarDoEvento;
  detalhes: string | null;
  cnpj: string | null;
  nome: string;
  email: string | null;
  whatsapp: string | null;
  antecedenciaDias: number;
  prazoMinimoDias: number;
  consentimento: { texto: string; em: string };
  guardarDadosAte: string;
  historico: MudancaDeSituacao[];
  /** Quem está vendo pode trocar a situação (empresas.gerenciar). */
  podeMudar: boolean;
};

const FILTROS = ["todos", ...SITUACOES_DO_ORCAMENTO] as const;

const esquemaDaLista = z.object({ situacao: z.enum(FILTROS, { error: "Filtro de situação inválido." }).default("todos") });
const esquemaDoId = z.object({ id: z.coerce.number({ error: "Pedido inválido." }).int("Pedido inválido.").positive("Pedido inválido.").max(2_147_483_647, "Pedido inválido.") });
const esquemaDaMudanca = z
  .object({
    id: z.number({ error: "Pedido inválido." }).int().positive().max(2_147_483_647),
    situacao: z.enum(SITUACOES_DO_ORCAMENTO, { error: "Escolha a situação." }),
    motivo: z
      .string()
      .trim()
      .max(LIMITES_DO_ORCAMENTO.motivo, `Motivo: no máximo ${LIMITES_DO_ORCAMENTO.motivo} caracteres.`)
      .refine((v) => !temCaractereDeControle(v), "Tire os caracteres especiais do motivo.")
      .nullish()
      .transform((v) => (v ? v : null)),
  })
  .superRefine((d, ctx) => {
    if (d.situacao === "perdido" && (!d.motivo || d.motivo.length < 3)) ctx.addIssue({ code: "custom", message: "Diga o motivo da perda (pelo menos 3 letras)." });
  });

const invalido = (e: z.ZodError) => new ErroDeRegra("dados_invalidos", [...new Set(e.issues.map((i) => i.message))].join(" "));

type LinhaDaLista = {
  id: number;
  recebido_em: Date;
  servico: ServicoDeEmpresa;
  pacote: string | null;
  data_evento: string;
  pessoas: number;
  empresa: string;
  situacao: SituacaoDoOrcamento;
  prazo_curto: boolean;
};

const naLista = (x: LinhaDaLista): OrcamentoNaLista => ({
  id: x.id,
  recebidoEm: new Date(x.recebido_em).toISOString(),
  servico: x.servico,
  pacote: x.pacote,
  dataEvento: x.data_evento,
  pessoas: x.pessoas,
  empresa: x.empresa,
  situacao: x.situacao,
  prazoCurto: x.prazo_curto,
});

/** Pedidos de orçamento, do mais novo ao mais antigo, com a situação de agora (até 500). */
export async function listarOrcamentos(db: Banco, ator: Ator | null, filtro: unknown = {}): Promise<OrcamentoNaLista[]> {
  await exigir(db, ator, "empresas.ver", { tipo: "empresa_orcamento" });
  const p = esquemaDaLista.safeParse(filtro ?? {});
  if (!p.success) throw invalido(p.error);
  const { situacao } = p.data;
  const r = await sql<LinhaDaLista>`
    SELECT o.id, o.recebido_em, o.servico, o.pacote, to_char(o.data_evento, 'YYYY-MM-DD') AS data_evento, o.pessoas, o.empresa,
      s.situacao, o.prazo_curto
    FROM empresa_orcamento o
    CROSS JOIN LATERAL (SELECT situacao FROM empresa_orcamento_situacao x WHERE x.orcamento_id = o.id ORDER BY x.id DESC LIMIT 1) s
    WHERE ${situacao === "todos" ? sql`true` : sql`s.situacao = ${situacao}`}
    ORDER BY o.recebido_em DESC, o.id DESC
    LIMIT 500`.execute(db);
  return r.rows.map(naLista);
}

async function lerDetalhe(db: Banco, id: number, podeMudar: boolean): Promise<DetalheDoOrcamento | null> {
  const r = await sql<
    LinhaDaLista & {
      horario: string | null;
      onde: LugarDoEvento;
      detalhes: string | null;
      cnpj: string | null;
      nome: string;
      email: string | null;
      whatsapp: string | null;
      antecedencia_dias: number;
      prazo_minimo_dias: number;
      consentimento_texto: string;
      consentimento_em: Date;
      guardar_dados_ate: string;
    }
  >`
    SELECT o.id, o.recebido_em, o.servico, o.pacote, to_char(o.data_evento, 'YYYY-MM-DD') AS data_evento, o.pessoas, o.empresa,
      (SELECT situacao FROM empresa_orcamento_situacao x WHERE x.orcamento_id = o.id ORDER BY x.id DESC LIMIT 1) AS situacao,
      o.prazo_curto, to_char(o.horario, 'HH24:MI') AS horario, o.onde, o.detalhes, o.cnpj, o.nome, o.email, o.whatsapp,
      o.antecedencia_dias, o.prazo_minimo_dias, o.consentimento_texto, o.consentimento_em,
      to_char(o.guardar_dados_ate, 'YYYY-MM-DD') AS guardar_dados_ate
    FROM empresa_orcamento o WHERE o.id = ${id}`.execute(db);
  const x = r.rows[0];
  if (!x) return null;
  const h = await sql<{ situacao: SituacaoDoOrcamento; motivo: string | null; pelo_site: boolean; nome: string | null; em: Date }>`
    SELECT s.situacao, s.motivo, s.pelo_site, u.nome, s.em
    FROM empresa_orcamento_situacao s LEFT JOIN usuario u ON u.id = s.por
    WHERE s.orcamento_id = ${id} ORDER BY s.id`.execute(db);
  return {
    ...naLista(x),
    horario: x.horario,
    onde: x.onde,
    detalhes: x.detalhes,
    cnpj: x.cnpj,
    nome: x.nome,
    email: x.email,
    whatsapp: x.whatsapp,
    antecedenciaDias: x.antecedencia_dias,
    prazoMinimoDias: x.prazo_minimo_dias,
    consentimento: { texto: x.consentimento_texto, em: new Date(x.consentimento_em).toISOString() },
    guardarDadosAte: x.guardar_dados_ate,
    historico: h.rows.map((m) => ({ situacao: m.situacao, motivo: m.motivo, por: m.pelo_site ? "site" : (m.nome ?? "?"), em: new Date(m.em).toISOString() })),
    podeMudar,
  };
}

/**
 * Um pedido com os contatos e o histórico. Abrir o detalhe (dado pessoal) fica na auditoria, com quem e
 * quando (LGPD: quem viu os dados de quem).
 */
export async function verOrcamento(db: Banco, ator: Ator | null, entrada: unknown): Promise<DetalheDoOrcamento> {
  const quem = await exigir(db, ator, "empresas.ver", { tipo: "empresa_orcamento" });
  const p = esquemaDoId.safeParse(entrada ?? {});
  if (!p.success) throw invalido(p.error);
  const d = await lerDetalhe(db, p.data.id, pode(quem.cargoAtivo, "empresas.gerenciar"));
  if (!d) throw new ErroDeRegra("nao_encontrado", "Pedido de orçamento não encontrado.");
  await auditar(db, { usuarioId: quem.usuarioId, acao: "empresas.ver", resultado: "permitido", alvoTipo: "empresa_orcamento", alvoId: d.id, detalhes: { detalhe: true }, ip: quem.ip });
  return d;
}

/** Troca a situação (linha nova no histórico). Mesma situação e mesmo motivo de agora: não grava nada. */
export async function mudarSituacaoDoOrcamento(db: Banco, ator: Ator | null, dados: unknown): Promise<DetalheDoOrcamento> {
  const quem = await exigir(db, ator, "empresas.gerenciar", { tipo: "empresa_orcamento" });
  const p = esquemaDaMudanca.safeParse(dados ?? {});
  if (!p.success) throw invalido(p.error);
  const { id, situacao } = p.data;
  const motivo = situacao === "perdido" ? p.data.motivo : null;
  await db.transaction().execute(async (trx) => {
    const existe = await sql<{ id: number }>`SELECT id FROM empresa_orcamento WHERE id = ${id}`.execute(trx);
    if (!existe.rows[0]) throw new ErroDeRegra("nao_encontrado", "Pedido de orçamento não encontrado.");
    // Duas pessoas trocando ao mesmo tempo: uma espera a outra (a "situação de agora" fica certa).
    await sql`SELECT pg_advisory_xact_lock(hashtext('empresa_orcamento_situacao'), ${id})`.execute(trx);
    const antes = (await sql<{ situacao: SituacaoDoOrcamento; motivo: string | null }>`
      SELECT situacao, motivo FROM empresa_orcamento_situacao WHERE orcamento_id = ${id} ORDER BY id DESC LIMIT 1`.execute(trx)).rows[0]!;
    if (antes.situacao === situacao && antes.motivo === motivo) return;
    await sql`INSERT INTO empresa_orcamento_situacao (orcamento_id, situacao, motivo, por) VALUES (${id}, ${situacao}, ${motivo}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "empresas.gerenciar",
      resultado: "permitido",
      alvoTipo: "empresa_orcamento",
      alvoId: id,
      detalhes: { antes: antes.situacao, depois: situacao, ...(motivo ? { motivo } : {}) },
      ip: quem.ip,
    });
  });
  return (await lerDetalhe(db, id, true))!;
}

/**
 * Limpeza do teto do formulário Para empresas (migração 0134; revisão do PR 469, M1): apaga as contagens por endereço e os
 * sais das horas que já acabaram, com ou sem pedido novo. O worker chama a cada 10 minutos: o apelido de um IP vive no
 * máximo 2 horas. Devolve quantas linhas saíram.
 */
export async function limparTetoDoOrcamento(db: Banco): Promise<number> {
  const r = await sql<{ n: number }>`SELECT empresa_orcamento_limpar() AS n`.execute(db);
  return Number(r.rows[0]?.n ?? 0);
}
