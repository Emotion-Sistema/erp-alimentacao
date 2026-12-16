/**
 * Chave "Desconto de funcionário: sim / não" no cadastro de cada pessoa (decisão 0062; ideia 19 do cliente, 15/12/2026).
 *
 * Uma regra só para o caixa e para a loja online, no banco (`funcionario_tem_desconto`, migração 0080): tem o desconto
 * quem está ativo, com algum cargo vigente, não é o autor técnico da loja e está com a chave "sim". Só os sócios e o
 * administrador mudam a chave (ação `funcionarios.desconto`, conferida aqui em cada chamada). Ninguém muda a própria.
 * Desligar vale na hora: o caixa e a loja (inclusive o vínculo já ligado na conta da loja, que fica e só é ignorado)
 * passam a recusar o desconto. Cada mudança fica no histórico da chave (gravado pelo próprio banco) e na auditoria.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { exigir, type Ator } from "./sessao";

const ACAO = "funcionarios.desconto" as const;

/** Como a chave está e de onde veio o valor (o valor inicial da migração, o padrão do cadastro ou a gerência). */
export type ChaveDoDesconto = {
  ligado: boolean;
  origem: "migracao" | "cadastro" | "gerencia" | null;
  /** ISO. Nulo para quem não tem linha (nunca teve cargo: "não"). */
  mudadoEm: string | null;
  /** O nome de quem mudou (só na origem "gerencia" ou no cadastro com autor). */
  mudadoPor: string | null;
};

const SEM_CHAVE: ChaveDoDesconto = { ligado: false, origem: null, mudadoEm: null, mudadoPor: null };

/** A chave de várias pessoas de uma vez (para a lista de funcionários). Quem não tem linha: "não". */
export async function chavesDoDesconto(db: Banco, usuarioIds: number[]): Promise<Map<number, ChaveDoDesconto>> {
  if (usuarioIds.length === 0) return new Map();
  const r = await sql<{ usuario_id: number; ligado: boolean; origem: ChaveDoDesconto["origem"]; mudado_em: Date; por: string | null }>`
    SELECT k.usuario_id, k.ligado, k.origem, k.mudado_em, u.nome AS por
    FROM funcionario_desconto_chave k LEFT JOIN usuario u ON u.id = k.mudado_por
    WHERE k.usuario_id = ANY(${usuarioIds}::int[])`.execute(db);
  return new Map(r.rows.map((l) => [l.usuario_id, { ligado: l.ligado, origem: l.origem, mudadoEm: new Date(l.mudado_em).toISOString(), mudadoPor: l.por }]));
}

export async function chaveDoDesconto(db: Banco, usuarioId: number): Promise<ChaveDoDesconto> {
  return (await chavesDoDesconto(db, [usuarioId])).get(usuarioId) ?? SEM_CHAVE;
}

/**
 * A pessoa tem o desconto de funcionário AGORA (a regra única do banco)? Com `travar`, trava a chave para leitura até o
 * fim da transação (FOR SHARE): desligar ao mesmo tempo espera esta transação terminar, e ela usa o valor que leu.
 */
export async function temDescontoDeFuncionario(db: Banco, usuarioId: number, opcoes: { travar?: boolean } = {}): Promise<boolean> {
  if (opcoes.travar) await sql`SELECT 1 FROM funcionario_desconto_chave WHERE usuario_id = ${usuarioId} FOR SHARE`.execute(db);
  return (await sql<{ vale: boolean }>`SELECT funcionario_tem_desconto(${usuarioId}) AS vale`.execute(db)).rows[0]!.vale;
}

const esquemaMudar = z.object({ ligado: z.boolean({ error: "Diga sim ou não." }) }, { error: "Dados inválidos." }).strict();

async function recusar(db: Banco, quem: Ator, usuarioId: number, motivo: string, mensagem: string): Promise<never> {
  await auditar(db, { usuarioId: quem.usuarioId, acao: ACAO, resultado: "recusado", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { motivo }, ip: quem.ip });
  throw new ErroDeRegra("sem_permissao", mensagem);
}

/**
 * Liga ou desliga a chave de uma pessoa. Só os sócios e o administrador (exigir); só gente que tem ou teve cargo na
 * unidade de quem muda (como a lista); nunca a própria chave, nem a de quem foi desligado, nem a do autor técnico da
 * loja. Pedir o valor que já está não grava nada (devolve como está). Numa transação, com a chave da pessoa travada: o
 * banco grava o histórico (de que valor para que valor, quem e quando) e aqui vai a auditoria.
 */
export async function mudarChaveDoDesconto(db: Banco, ator: Ator | null, usuarioId: number, dados: unknown): Promise<ChaveDoDesconto> {
  const quem = await exigir(db, ator, ACAO, { tipo: "usuario", id: usuarioId });
  const d = esquemaMudar.safeParse(dados);
  if (!d.success) throw new ErroDeRegra("dados_invalidos", d.error.issues[0]?.message ?? "Dados inválidos.");
  const alvo = (
    await sql<{ id: number; nome: string; ativo: boolean; login: string }>`
      SELECT u.id, u.nome, u.ativo, u.login FROM usuario u
      WHERE u.id = ${usuarioId} AND EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.unidade_id = ${quem.unidadeId})`.execute(db)
  ).rows[0];
  if (!alvo) throw new ErroDeRegra("nao_encontrado", "Funcionário não encontrado.");
  if (alvo.id === quem.usuarioId) await recusar(db, quem, usuarioId, "propria", "Ninguém muda o próprio desconto de funcionário. Peça a outro sócio ou ao administrador.");
  if (alvo.login === "sistema.loja_online") await recusar(db, quem, usuarioId, "autor_tecnico", "O autor técnico da loja online não tem desconto de funcionário.");
  if (!alvo.ativo) await recusar(db, quem, usuarioId, "desligado", `${alvo.nome} está desligado(a): o desconto não vale e a chave não muda.`);

  await db.transaction().execute(async (trx) => {
    // Uma mudança por pessoa de cada vez (também para quem ainda não tem linha: nunca duas inserções juntas).
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`funcionario_desconto_chave:${usuarioId}`}))`.execute(trx);
    const antes = (await sql<{ ligado: boolean }>`SELECT ligado FROM funcionario_desconto_chave WHERE usuario_id = ${usuarioId} FOR UPDATE`.execute(trx)).rows[0];
    const valor = antes?.ligado ?? false;
    if (valor === d.data.ligado) return;
    // Sem ON CONFLICT: o gatilho de inserção roda antes da conferência do conflito e recusaria o "não" de quem já tem linha.
    if (antes)
      await sql`UPDATE funcionario_desconto_chave SET ligado = ${d.data.ligado}, origem = 'gerencia', mudado_por = ${quem.usuarioId} WHERE usuario_id = ${usuarioId}`.execute(trx);
    else await sql`INSERT INTO funcionario_desconto_chave (usuario_id, ligado, origem, mudado_por) VALUES (${usuarioId}, ${d.data.ligado}, 'gerencia', ${quem.usuarioId})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: ACAO,
      resultado: "permitido",
      alvoTipo: "usuario",
      alvoId: usuarioId,
      detalhes: { antes: valor, depois: d.data.ligado, cargoAtivo: quem.cargoAtivo },
      ip: quem.ip,
    });
  });
  return chaveDoDesconto(db, usuarioId);
}
