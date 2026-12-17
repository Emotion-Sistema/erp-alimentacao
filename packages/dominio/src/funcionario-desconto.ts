/**
 * Chave "Desconto de funcionário: sim / não" no cadastro de cada pessoa (decisão 0062; ideia 19 do cliente, 15/12/2026).
 *
 * Uma regra só para o caixa e para a loja online, no banco (`funcionario_tem_desconto`, migrações 0080 e 0084): tem o
 * desconto quem está ativo, com algum cargo vigente que não seja o de contador, não é o autor técnico da loja e está com a
 * chave "sim". Só os sócios e o administrador mudam a chave (ação `funcionarios.desconto`, conferida aqui em cada
 * chamada). Ninguém muda a própria.
 * Desligar vale na hora: o caixa e a loja (inclusive o vínculo já ligado na conta da loja, que fica e só é ignorado)
 * passam a recusar o desconto. Cada mudança fica no histórico da chave (gravado pelo próprio banco) e na auditoria.
 *
 * O contador externo nunca tem o desconto (migração 0084; responsável, 15 e 17/12/2026: é terceirizado). Quem tem como
 * cargos vigentes SÓ o de contador: a regra do banco diz "não" seja qual for a chave gravada, e ninguém liga a chave dele
 * (aqui e no gatilho do banco). Quem tem contador e outro cargo segue a chave, como qualquer pessoa.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { exigir, type Ator } from "./sessao";

const ACAO = "funcionarios.desconto" as const;

/** Como a chave está e de onde veio o valor (o valor inicial da migração, o padrão do cadastro ou a gerência). */
export type ChaveDoDesconto = {
  /**
   * O valor que vale: a chave gravada, menos para o contador externo (sempre "não", migração 0084). A chave gravada do
   * contador fica no banco como está (nada se apaga) e volta a valer se a pessoa ganhar outro cargo.
   */
  ligado: boolean;
  origem: "migracao" | "cadastro" | "gerencia" | null;
  /** ISO. Nulo para quem não tem linha (nunca teve cargo: "não"). */
  mudadoEm: string | null;
  /** O nome de quem mudou (só na origem "gerencia" ou no cadastro com autor). */
  mudadoPor: string | null;
  /** Os cargos vigentes da pessoa são SÓ o de contador: sem desconto, e a chave não se liga. */
  contadorExterno: boolean;
};

/**
 * A pessoa tem como cargos vigentes (em qualquer unidade) SÓ o de contador. A mesma condição da regra do banco
 * (`funcionario_tem_desconto` e o gatilho da chave, migração 0084), para a tela e para a recusa aqui.
 */
const SO_CONTADOR = (usuario: unknown) => sql<boolean>`(
  EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = ${usuario} AND p.removido_em IS NULL)
  AND NOT EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = ${usuario} AND p.removido_em IS NULL AND p.perfil_codigo <> 'contador'))`;

/** A chave de várias pessoas de uma vez (para a lista de funcionários). Quem não tem linha: "não". */
export async function chavesDoDesconto(db: Banco, usuarioIds: number[]): Promise<Map<number, ChaveDoDesconto>> {
  if (usuarioIds.length === 0) return new Map();
  const r = await sql<{ usuario_id: number; ligado: boolean | null; origem: ChaveDoDesconto["origem"]; mudado_em: Date | null; por: string | null; so_contador: boolean }>`
    SELECT x.id AS usuario_id, k.ligado, k.origem, k.mudado_em, u.nome AS por, ${SO_CONTADOR(sql.ref("x.id"))} AS so_contador
    FROM unnest(${usuarioIds}::int[]) AS x(id)
    LEFT JOIN funcionario_desconto_chave k ON k.usuario_id = x.id
    LEFT JOIN usuario u ON u.id = k.mudado_por`.execute(db);
  return new Map(
    r.rows.map((l) => [
      l.usuario_id,
      {
        ligado: !!l.ligado && !l.so_contador,
        origem: l.origem,
        mudadoEm: l.mudado_em ? new Date(l.mudado_em).toISOString() : null,
        mudadoPor: l.por,
        contadorExterno: l.so_contador,
      },
    ]),
  );
}

export async function chaveDoDesconto(db: Banco, usuarioId: number): Promise<ChaveDoDesconto> {
  return (await chavesDoDesconto(db, [usuarioId])).get(usuarioId)!;
}

/**
 * A pessoa tem o desconto de funcionário AGORA (a regra única do banco)? Com `travar`, trava a chave para leitura até o
 * fim da transação (FOR SHARE): desligar ao mesmo tempo espera esta transação terminar, e ela usa o valor que leu.
 */
export async function temDescontoDeFuncionario(db: Banco, usuarioId: number, opcoes: { travar?: boolean } = {}): Promise<boolean> {
  if (opcoes.travar) await sql`SELECT 1 FROM funcionario_desconto_chave WHERE usuario_id = ${usuarioId} FOR SHARE`.execute(db);
  return (await sql<{ vale: boolean }>`SELECT funcionario_tem_desconto(${usuarioId}) AS vale`.execute(db)).rows[0]!.vale;
}

/** A recusa de ligar a chave de quem só tem o cargo de contador (a mesma frase do gatilho do banco). */
export const CONTADOR_SEM_DESCONTO = "O contador externo não tem desconto de funcionário.";

const esquemaMudar = z.object({ ligado: z.boolean({ error: "Diga sim ou não." }) }, { error: "Dados inválidos." }).strict();

async function recusar(db: Banco, quem: Ator, usuarioId: number, motivo: string, mensagem: string): Promise<never> {
  await auditar(db, { usuarioId: quem.usuarioId, acao: ACAO, resultado: "recusado", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { motivo }, ip: quem.ip });
  throw new ErroDeRegra("sem_permissao", mensagem);
}

/**
 * Liga ou desliga a chave de uma pessoa. Só os sócios e o administrador (exigir); só gente que tem ou teve cargo na
 * unidade de quem muda (como a lista); nunca a própria chave, nem a de quem foi desligado, nem a do autor técnico da
 * loja; e nunca ligar a de quem só tem o cargo de contador (desligar pode). Pedir o valor que já está não grava nada
 * (devolve como está). Numa transação, com a chave da pessoa travada: o banco grava o histórico (de que valor para que
 * valor, quem e quando) e aqui vai a auditoria.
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
  // Migração 0084: ligar, nunca para quem só tem o cargo de contador (desligar pode). O gatilho do banco confere de novo.
  if (d.data.ligado && (await sql<{ so: boolean }>`SELECT ${SO_CONTADOR(usuarioId)} AS so`.execute(db)).rows[0]!.so)
    await recusar(db, quem, usuarioId, "contador_externo", CONTADOR_SEM_DESCONTO);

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
