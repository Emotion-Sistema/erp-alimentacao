import { sql, type Banco } from "@erp/banco";
import { z } from "zod";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { CARGOS, CARGOS_COM_SEGUNDO_FATOR, pode, podeAtribuir } from "./permissoes";
import { hashSenha, SENHA_MINIMO } from "./senha";
import { ajustarAtivas } from "./estacao";
import { cpfDoCadastro, cpfsVigentes, decifrarCpf, donoDoCpf, gravarCpf, resumoDoCpf } from "./funcionario-cpf";
import { cpfFormatado, cpfMascarado, formatarMatricula } from "./matricula-comum";
import { cargosVigentes, exigir, type Ator } from "./sessao";

/** Unidade do cargo ATIVO de quem age: só mexe em gente dessa unidade. */
function unidadesDe(quem: Ator): Set<number> {
  return new Set(quem.unidadeId === null ? [] : [quem.unidadeId]);
}

export interface UsuarioResumo {
  id: number;
  nome: string;
  login: string;
  /** Matrícula (decisão 0063): para todos os cargos que veem funcionários. */
  matricula: number | null;
  ativo: boolean;
  cargos: string[];
  codigoDefinido: boolean;
  codigoBloqueado: boolean;
  segundoFatorConfigurado: boolean;
  /**
   * Última vez que a pessoa entrou (decisão 0042, parte 9): a entrada mais recente com usuário e senha (`sessao`; para
   * quem exige segundo fator, só a que passou dele) ou com o código no tablet da cozinha (`estacao_presenca`). Só lê o que
   * já é gravado. ISO. `null` = nunca entrou, ou quem consulta não tem `auditoria.ver` (não pode saber).
   */
  ultimoAcesso: string | null;
  /**
   * CPF (decisão 0063): SÓ para quem cadastra funcionários (`usuarios.gerenciar`) e pode mexer nesta pessoa (dá todos os
   * cargos dela). Para os outros o campo nem vai. Nunca inteiro: mascarado (***.456.789-**). "pendente" = cadastrada antes
   * da matrícula, sem CPF ainda; "ilegivel" = guardado com outra chave (banco copiado de outro ambiente).
   */
  cpf?: { situacao: "informado" | "pendente" | "ilegivel"; mascarado: string | null };
  /** Na criação: a pessoa desligada voltou com a mesma matrícula (o CPF é o vínculo). */
  readmitida?: boolean;
}

/** O CPF como a lista mostra (mascarado), a partir do guardado cifrado. */
function cpfDaLista(cifrado: string | undefined): NonNullable<UsuarioResumo["cpf"]> {
  if (!cifrado) return { situacao: "pendente", mascarado: null };
  const d = decifrarCpf(cifrado);
  return d ? { situacao: "informado", mascarado: cpfMascarado(d) } : { situacao: "ilegivel", mascarado: null };
}

export async function listarUsuarios(db: Banco, ator: Ator | null): Promise<UsuarioResumo[]> {
  const quem = await exigir(db, ator, "usuarios.ver", { tipo: "usuario" });
  const unidades = [...unidadesDe(quem)];
  if (unidades.length === 0) return [];
  // Só gente que tem ou teve cargo numa unidade de quem consulta.
  const usuarios = await db
    .selectFrom("usuario")
    .select(["id", "nome", "login", "matricula", "ativo", "codigo_hash", "codigo_bloqueado_em", "totp_segredo"])
    .where("id", "in", db.selectFrom("usuario_perfil").select("usuario_id").where("unidade_id", "in", unidades))
    .orderBy("nome")
    .execute();
  const perfis = await db.selectFrom("usuario_perfil").select(["usuario_id", "perfil_codigo"]).where("removido_em", "is", null).where("unidade_id", "in", unidades).execute();
  // Último acesso é dado de auditoria (quem entrou e quando): só para quem tem `auditoria.ver` (decisão 0042, parte 9).
  // Para os outros (ex.: o supervisor) nem é consultado e vai `null`.
  const acessos = pode(quem.cargoAtivo, "auditoria.ver") ? await ultimosAcessos(db, usuarios.map((u) => u.id)) : new Map<number, string>();
  // CPF (decisão 0063): só quem cadastra funcionários, e só de quem ele pode mexer (dá todos os cargos da pessoa). O
  // supervisor, que só vê, nem recebe o campo.
  const cadastra = pode(quem.cargoAtivo, "usuarios.gerenciar");
  const cpfs = cadastra ? await cpfsVigentes(db, usuarios.map((u) => u.id)) : new Map<number, string>();
  // Nenhum hash ou segredo sai daqui: só se existe ou não.
  return usuarios.map((u) => {
    const cargos = perfis.filter((p) => p.usuario_id === u.id).map((p) => p.perfil_codigo);
    return {
      id: u.id,
      nome: u.nome,
      login: u.login,
      matricula: u.matricula,
      ativo: u.ativo,
      cargos,
      codigoDefinido: !!u.codigo_hash,
      codigoBloqueado: !!u.codigo_bloqueado_em,
      segundoFatorConfigurado: !!u.totp_segredo,
      ultimoAcesso: acessos.get(u.id) ?? null,
      ...(cadastra && podeAtribuir(quem.cargoAtivo, cargos) ? { cpf: cpfDaLista(cpfs.get(u.id)) } : {}),
    };
  });
}

/**
 * A entrada mais recente de cada pessoa (sessão da gestão ou tablet da cozinha). Nada de IP nem aparelho. Quem tem cargo
 * que exige segundo fator só conta a sessão que passou dele (`segundo_fator_ok`): senha certa sem o código não é acesso.
 */
async function ultimosAcessos(db: Banco, ids: number[]): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  const r = await sql<{ usuario_id: number; quando: Date }>`
    SELECT usuario_id, max(quando) AS quando FROM (
      SELECT s.usuario_id, max(s.criada_em) AS quando FROM sessao s
      WHERE s.usuario_id = ANY(${ids}::int[])
        AND (s.segundo_fator_ok OR NOT EXISTS (
          SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = s.usuario_id AND p.removido_em IS NULL
            AND p.perfil_codigo = ANY(${[...CARGOS_COM_SEGUNDO_FATOR]}::text[])))
      GROUP BY s.usuario_id
      UNION ALL
      SELECT usuario_id, max(entrou_em) AS quando FROM estacao_presenca WHERE usuario_id = ANY(${ids}::int[]) GROUP BY usuario_id
    ) x GROUP BY usuario_id`.execute(db);
  return new Map(r.rows.map((l) => [l.usuario_id, new Date(l.quando).toISOString()]));
}

export const dadosNovoUsuario = z.object({
  nome: z.string().trim().min(2).max(120),
  login: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]{3,40}$/, "Use de 3 a 40 letras minúsculas, números, ponto, hífen ou sublinhado.")
    // Só números é matrícula no campo de entrada (decisão 0063): o usuário precisa de uma letra.
    .regex(/[a-z]/, "O usuário precisa ter pelo menos uma letra (só números é a matrícula)."),
  senha: z.string().min(SENHA_MINIMO, `A senha precisa de pelo menos ${SENHA_MINIMO} caracteres.`).max(200),
  cargo: z.enum(CARGOS),
  unidadeId: z.number().int().positive().optional(),
  /** CPF (decisão 0063): obrigatório para quem é cadastrado agora. Só os números contam. */
  cpf: z.string({ error: "Informe o CPF (11 números)." }).max(40),
  /** A gestão confirmou que é a mesma pessoa, desligada, que volta com a matrícula dela. */
  readmitir: z.boolean().optional(),
});

const dataDoDesligamento = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "America/Sao_Paulo" });

/** Recusa registrada na auditoria, com a mesma forma para todas as operações de pessoas. */
async function recusar(db: Banco, quem: Ator, operacao: string, alvoId: number | undefined, motivo: string, mensagem: string): Promise<never> {
  await auditar(db, { usuarioId: quem.usuarioId, acao: "usuarios.gerenciar", resultado: "recusado", alvoTipo: "usuario", alvoId, detalhes: { operacao, motivo }, ip: quem.ip });
  throw new ErroDeRegra("sem_permissao", mensagem);
}

/**
 * Cadastra uma pessoa (decisão 0063: com CPF; o banco dá a matrícula). Se o CPF já é de alguém:
 * - pessoa ATIVA: recusa (uma pessoa, um CPF);
 * - pessoa DESLIGADA: é a mesma pessoa voltando. Sem `readmitir`, recusa com a matrícula e o nome dela (a gestão é avisada
 *   de que a pessoa já existe); com `readmitir`, a MESMA linha volta: mesma matrícula e mesmo histórico, com o nome, o
 *   usuário, a senha e o cargo novos; os cargos antigos ficam no histórico; o código da cozinha, o segundo fator e os
 *   bloqueios recomeçam.
 */
export async function criarUsuario(db: Banco, ator: Ator | null, dados: unknown): Promise<UsuarioResumo> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario" });
  const parse = dadosNovoUsuario.safeParse(dados);
  if (!parse.success) {
    throw new ErroDeRegra("dados_invalidos", parse.error.issues.map((i) => i.message).join(" "));
  }
  const d = parse.data;
  const cpf = cpfDoCadastro(d.cpf);
  // Cada cargo só pode ser dado por quem está na lista QUEM_ATRIBUI (ex.: gerente geral
  // não cria financeiro, dono nem administrador).
  if (!podeAtribuir(quem.cargoAtivo, [d.cargo])) await recusar(db, quem, "criar", undefined, `cargo_${d.cargo}`, "Seu cargo não pode criar um usuário com esse cargo.");
  const unidadeId = d.unidadeId ?? quem.unidadeId;
  if (!unidadeId) throw new ErroDeRegra("dados_invalidos", "Informe a unidade.");
  if (!unidadesDe(quem).has(unidadeId)) await recusar(db, quem, "criar", undefined, "outra_unidade", "Você só cadastra gente da sua unidade.");
  const senhaHash = await hashSenha(d.senha);
  try {
    return await db.transaction().execute(async (trx) => {
      const dono = await donoDoCpf(trx, resumoDoCpf(cpf));
      if (dono) return readmitir(db, trx, quem, dono.usuarioId, { ...d, unidadeId, senhaHash });
      const u = await trx
        .insertInto("usuario")
        .values({ nome: d.nome, login: d.login, senha_hash: senhaHash })
        .returning(["id", "nome", "login", "matricula", "ativo"])
        .executeTakeFirstOrThrow();
      await trx.insertInto("usuario_perfil").values({ usuario_id: u.id, perfil_codigo: d.cargo, unidade_id: unidadeId, criado_por: quem.usuarioId }).execute();
      await gravarCpf(trx, u.id, cpf, quem.usuarioId);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "usuarios.gerenciar",
        resultado: "permitido",
        alvoTipo: "usuario",
        alvoId: u.id,
        // O CPF não vai (nem mascarado): só que foi informado.
        detalhes: { operacao: "criar", login: d.login, cargo: d.cargo, matricula: u.matricula, cpf: "informado" },
        ip: quem.ip,
      });
      return {
        ...u,
        cargos: [d.cargo],
        codigoDefinido: false,
        codigoBloqueado: false,
        segundoFatorConfigurado: false,
        ultimoAcesso: null,
        cpf: { situacao: "informado", mascarado: cpfMascarado(cpf) },
      };
    });
  } catch (e) {
    const codigo = (e as { code?: string }).code;
    const restricao = (e as { constraint?: string }).constraint;
    if (codigo === "23505" && restricao === "usuario_cpf_vigente_unico") throw new ErroDeRegra("conflito", "Este CPF acabou de ser cadastrado para outra pessoa. Atualize a lista e confira.");
    if (codigo === "23505") throw new ErroDeRegra("conflito", "Já existe um usuário com esse login.");
    if (codigo === "23503") throw new ErroDeRegra("dados_invalidos", "Unidade não encontrada.");
    throw e;
  }
}

/** Dentro da transação da criação: o CPF é de alguém que já existe (veja `criarUsuario`). */
async function readmitir(
  db: Banco,
  trx: Banco,
  quem: Ator,
  usuarioId: number,
  d: z.infer<typeof dadosNovoUsuario> & { unidadeId: number; senhaHash: string },
): Promise<UsuarioResumo> {
  const alvo = (
    await sql<{ id: number; nome: string; matricula: number | null; ativo: boolean; desligado_em: Date | null }>`
      SELECT id, nome, matricula, ativo, desligado_em FROM usuario WHERE id = ${usuarioId} FOR UPDATE`.execute(trx)
  ).rows[0]!;
  const matricula = formatarMatricula(alvo.matricula);
  // Os cargos de antes viram histórico: quem traz de volta precisa poder mexer neles (como no desligar) e dar o novo. Quem
  // não pode mexer na dona do CPF também não fica sabendo quem ela é (o CPF não vira consulta de quem é quem).
  const antigos = await cargosVigentes(trx, usuarioId);
  const mexe = podeAtribuir(quem.cargoAtivo, antigos.map((c) => c.cargo));
  if (alvo.ativo)
    throw new ErroDeRegra("conflito", mexe ? `Este CPF já é de ${alvo.nome} (matrícula ${matricula}), que está ativo(a). Cada pessoa tem um CPF só.` : "Este CPF já está no cadastro de outra pessoa ativa. Cada pessoa tem um CPF só.");
  if (!mexe) await recusar(db, quem, "readmitir", usuarioId, "cargo_acima", "Este CPF é de uma pessoa desligada que tinha um cargo que o seu cargo não dá. Peça a um sócio para trazê-la de volta.");
  const desligadoEm = alvo.desligado_em ? dataDoDesligamento.format(alvo.desligado_em) : null;
  if (!d.readmitir) {
    throw new ErroDeRegra(
      "conflito",
      `Esta pessoa já trabalhou aqui: ${alvo.nome}, matrícula ${matricula}${desligadoEm ? `, desligada em ${desligadoEm}` : ""}. Se for a mesma pessoa, confirme a volta: ela volta com a mesma matrícula.`,
      { readmitir: { matricula: alvo.matricula, nome: alvo.nome, desligadoEm } },
    );
  }
  const unidades = unidadesDe(quem);
  if (!antigos.every((c) => unidades.has(c.unidadeId))) await recusar(db, quem, "readmitir", usuarioId, "outra_unidade", "Essa pessoa era de outra unidade.");
  await sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${quem.usuarioId} WHERE usuario_id = ${usuarioId} AND removido_em IS NULL`.execute(trx);
  await trx.insertInto("usuario_perfil").values({ usuario_id: usuarioId, perfil_codigo: d.cargo, unidade_id: d.unidadeId, criado_por: quem.usuarioId }).execute();
  const u = await trx
    .updateTable("usuario")
    .set({
      nome: d.nome,
      login: d.login,
      senha_hash: d.senhaHash,
      ativo: true,
      desligado_em: null,
      senha_erros: 0,
      senha_bloqueada_ate: null,
      codigo_hash: null,
      codigo_erros: 0,
      codigo_bloqueado_em: null,
      totp_segredo: null,
      totp_pendente: null,
      totp_ultimo_passo: null,
      totp_erros: 0,
      totp_bloqueado_ate: null,
    })
    .where("id", "=", usuarioId)
    .returning(["id", "nome", "login", "matricula", "ativo"])
    .executeTakeFirstOrThrow();
  await auditar(trx, {
    usuarioId: quem.usuarioId,
    acao: "usuarios.gerenciar",
    resultado: "permitido",
    alvoTipo: "usuario",
    alvoId: usuarioId,
    detalhes: { operacao: "readmitir", login: d.login, cargo: d.cargo, matricula: alvo.matricula, desligadoEm: alvo.desligado_em?.toISOString() ?? null, cargosAntes: antigos.map((c) => c.cargo) },
    ip: quem.ip,
  });
  const cifrado = (await cpfsVigentes(trx, [usuarioId])).get(usuarioId);
  return { ...u, cargos: [d.cargo], codigoDefinido: false, codigoBloqueado: false, segundoFatorConfigurado: false, ultimoAcesso: null, cpf: cpfDaLista(cifrado), readmitida: true };
}

/**
 * Para mexer em alguém, quem age precisa poder atribuir TODOS os cargos atuais da pessoa
 * (e o cargo mexido). Ninguém mexe nos próprios cargos.
 */
async function conferirAlvo(db: Banco, quem: Ator, usuarioId: number, operacao: string, cargoMexido?: string) {
  if (usuarioId === quem.usuarioId) await recusar(db, quem, operacao, usuarioId, "proprio_usuario", "Você não pode mexer nos seus próprios cargos nem se desligar.");
  const alvo = await db.selectFrom("usuario").select(["id", "ativo"]).where("id", "=", usuarioId).executeTakeFirst();
  if (!alvo) throw new ErroDeRegra("nao_encontrado", "Usuário não encontrado.");
  const vigentes = await cargosVigentes(db, usuarioId);
  const cargosAlvo = vigentes.map((c) => c.cargo);
  if (!podeAtribuir(quem.cargoAtivo, [...cargosAlvo, ...(cargoMexido ? [cargoMexido] : [])])) {
    await recusar(db, quem, operacao, usuarioId, "cargo_acima", "Seu cargo não pode mexer nesse usuário ou nesse cargo.");
  }
  const unidades = unidadesDe(quem);
  if (!vigentes.every((c) => unidades.has(c.unidadeId))) await recusar(db, quem, operacao, usuarioId, "outra_unidade", "Essa pessoa não é da sua unidade.");
  return { ativo: alvo.ativo, cargosAlvo };
}

/**
 * Dentro da transação da escrita: trava a pessoa e confere de novo os cargos, para duas
 * mudanças ao mesmo tempo não furarem a regra (ex.: alguém promovido no mesmo instante,
 * ou duas retiradas deixando a pessoa sem cargo).
 */
async function travarEConferir(trx: Banco, quem: Ator, usuarioId: number, cargosVistos: string[], cargoMexido?: string) {
  await sql`SELECT id FROM usuario WHERE id = ${usuarioId} FOR UPDATE`.execute(trx);
  const agora = (await cargosVigentes(trx, usuarioId)).map((c) => c.cargo);
  const mudou = agora.length !== cargosVistos.length || agora.some((c) => !cargosVistos.includes(c));
  if (mudou || !podeAtribuir(quem.cargoAtivo, [...agora, ...(cargoMexido ? [cargoMexido] : [])])) {
    throw new ErroDeRegra("conflito", "Os cargos dessa pessoa mudaram agora há pouco. Atualize a tela e tente de novo.");
  }
  return agora;
}

const dadosCargo = z.object({ cargo: z.enum(CARGOS), unidadeId: z.number().int().positive().optional() });

/** Dá mais um cargo a alguém (uma pessoa pode ter mais de um). */
export async function darCargo(db: Banco, ator: Ator | null, usuarioId: number, dados: unknown): Promise<void> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario", id: usuarioId });
  const parse = dadosCargo.safeParse(dados);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", "Cargo inválido.");
  const { cargo } = parse.data;
  const unidadeId = parse.data.unidadeId ?? quem.unidadeId;
  if (!unidadeId) throw new ErroDeRegra("dados_invalidos", "Informe a unidade.");
  const alvo = await conferirAlvo(db, quem, usuarioId, "dar_cargo", cargo);
  if (!alvo.ativo) throw new ErroDeRegra("conflito", "Este usuário está desligado.");
  if (!unidadesDe(quem).has(unidadeId)) await recusar(db, quem, "dar_cargo", usuarioId, "outra_unidade", "Você só dá cargo na sua unidade.");
  try {
    await db.transaction().execute(async (trx) => {
      await travarEConferir(trx, quem, usuarioId, alvo.cargosAlvo, cargo);
      await trx.insertInto("usuario_perfil").values({ usuario_id: usuarioId, perfil_codigo: cargo, unidade_id: unidadeId, criado_por: quem.usuarioId }).execute();
      await auditar(trx, { usuarioId: quem.usuarioId, acao: "usuarios.gerenciar", resultado: "permitido", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { operacao: "dar_cargo", cargo }, ip: quem.ip });
    });
  } catch (e) {
    const codigo = (e as { code?: string }).code;
    if (codigo === "23505") throw new ErroDeRegra("conflito", "Essa pessoa já tem esse cargo.");
    if (codigo === "23503") throw new ErroDeRegra("dados_invalidos", "Unidade não encontrada.");
    throw e;
  }
}

/** Tira um cargo (fica no histórico com data e autor). O último cargo não sai: use desligar. */
export async function tirarCargo(db: Banco, ator: Ator | null, usuarioId: number, dados: unknown): Promise<void> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario", id: usuarioId });
  const parse = dadosCargo.safeParse(dados);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", "Cargo inválido.");
  const { cargo } = parse.data;
  const alvo = await conferirAlvo(db, quem, usuarioId, "tirar_cargo", cargo);
  if (!alvo.cargosAlvo.includes(cargo)) throw new ErroDeRegra("conflito", "Essa pessoa não tem esse cargo.");
  if (alvo.cargosAlvo.length === 1) throw new ErroDeRegra("conflito", "Este é o único cargo da pessoa. Para tirar o acesso, desligue o usuário.");
  await db.transaction().execute(async (trx) => {
    const atuais = await travarEConferir(trx, quem, usuarioId, alvo.cargosAlvo, cargo);
    if (atuais.length <= 1) throw new ErroDeRegra("conflito", "Este é o único cargo da pessoa. Para tirar o acesso, desligue o usuário.");
    const agora = new Date();
    await trx
      .updateTable("usuario_perfil")
      .set({ removido_em: agora, removido_por: quem.usuarioId })
      .where("usuario_id", "=", usuarioId)
      .where("perfil_codigo", "=", cargo)
      .where("removido_em", "is", null)
      .execute();
    // Se ela estava na estação com esse cargo, sai na hora.
    const saidas = await trx
      .updateTable("estacao_presenca")
      .set({ saiu_em: agora, motivo_saida: "saiu", ativa_desde: null })
      .where("usuario_id", "=", usuarioId)
      .where("cargo", "=", cargo)
      .where("saiu_em", "is", null)
      .returning("estacao_id")
      .execute();
    await ajustarAtivas(trx, saidas.map((x) => x.estacao_id));
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "usuarios.gerenciar", resultado: "permitido", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { operacao: "tirar_cargo", cargo }, ip: quem.ip });
  });
}

/**
 * Desliga o funcionário: corta o acesso na hora (sessões abertas revogadas e saída de
 * qualquer estação) e registra. Nada é apagado.
 */
export async function desligarUsuario(db: Banco, ator: Ator | null, usuarioId: number): Promise<void> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario", id: usuarioId });
  const alvo = await conferirAlvo(db, quem, usuarioId, "desligar");
  await db.transaction().execute(async (trx) => {
    await travarEConferir(trx, quem, usuarioId, alvo.cargosAlvo);
    const agora = new Date();
    const r = await trx.updateTable("usuario").set({ ativo: false, desligado_em: agora }).where("id", "=", usuarioId).where("ativo", "=", true).executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new ErroDeRegra("conflito", "Este usuário já está desligado.");
    await trx.updateTable("sessao").set({ revogada_em: agora }).where("usuario_id", "=", usuarioId).where("revogada_em", "is", null).execute();
    const saidas = await trx
      .updateTable("estacao_presenca")
      .set({ saiu_em: agora, motivo_saida: "desligado", ativa_desde: null })
      .where("usuario_id", "=", usuarioId)
      .where("saiu_em", "is", null)
      .returning("estacao_id")
      .execute();
    await ajustarAtivas(trx, saidas.map((x) => x.estacao_id));
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "usuarios.gerenciar", resultado: "permitido", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { operacao: "desligar" }, ip: quem.ip });
  });
}

// ---------------------------------------------------------------- CPF da pessoa (decisão 0063)

const dadosCpf = z.object({ cpf: z.string({ error: "Informe o CPF (11 números)." }).max(40) }).strict();

/**
 * Quem pode ver e mudar o CPF de alguém: quem cadastra funcionários e dá TODOS os cargos da pessoa (como para mexer nos
 * cargos). O próprio CPF também, com a mesma regra (o sócio investidor informa o dele; o gerente, que não dá o cargo de
 * gerente, não).
 */
async function conferirAlvoDoCpf(db: Banco, quem: Ator, usuarioId: number, operacao: string) {
  if (usuarioId !== quem.usuarioId) return conferirAlvo(db, quem, usuarioId, operacao);
  const cargosAlvo = (await cargosVigentes(db, usuarioId)).map((c) => c.cargo);
  if (!podeAtribuir(quem.cargoAtivo, cargosAlvo)) await recusar(db, quem, operacao, usuarioId, "cargo_acima", "Seu cargo não mexe no CPF de quem tem o seu cargo. Peça a um sócio.");
  return { ativo: true, cargosAlvo };
}

/**
 * Informa ou corrige o CPF de uma pessoa (quem cadastra funcionários e pode mexer nela, `conferirAlvoDoCpf`; também
 * desligada, para a volta achar a matrícula). A linha anterior fica no histórico, encerrada com quem e quando. A auditoria diz só que mudou.
 */
export async function definirCpfDoUsuario(db: Banco, ator: Ator | null, usuarioId: number, dados: unknown): Promise<{ cpf: NonNullable<UsuarioResumo["cpf"]> }> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario", id: usuarioId });
  const parse = dadosCpf.safeParse(dados);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", "Informe o CPF (11 números).");
  const cpf = cpfDoCadastro(parse.data.cpf);
  const alvo = await conferirAlvoDoCpf(db, quem, usuarioId, "cpf");
  try {
    await db.transaction().execute(async (trx) => {
      await travarEConferir(trx, quem, usuarioId, alvo.cargosAlvo);
      const dono = await donoDoCpf(trx, resumoDoCpf(cpf));
      if (dono && dono.usuarioId !== usuarioId) {
        const outro = await trx.selectFrom("usuario").select(["nome", "matricula", "ativo"]).where("id", "=", dono.usuarioId).executeTakeFirstOrThrow();
        // Só diz quem é para quem pode mexer na dona do CPF (o CPF não vira consulta de quem é quem).
        const mexe = podeAtribuir(quem.cargoAtivo, (await cargosVigentes(trx, dono.usuarioId)).map((c) => c.cargo));
        throw new ErroDeRegra(
          "conflito",
          mexe ? `Este CPF já é de ${outro.nome} (matrícula ${formatarMatricula(outro.matricula)}${outro.ativo ? "" : ", desligada"}). Cada pessoa tem um CPF só.` : "Este CPF já está no cadastro de outra pessoa. Cada pessoa tem um CPF só.",
        );
      }
      const tinha = (await cpfsVigentes(trx, [usuarioId])).has(usuarioId);
      if (!(await gravarCpf(trx, usuarioId, cpf, quem.usuarioId))) return;
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "usuarios.gerenciar",
        resultado: "permitido",
        alvoTipo: "usuario",
        alvoId: usuarioId,
        detalhes: { operacao: "cpf", mudanca: tinha ? "corrigido" : "informado" },
        ip: quem.ip,
      });
    });
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new ErroDeRegra("conflito", "Este CPF acabou de ser cadastrado para outra pessoa. Atualize a lista e confira.");
    throw e;
  }
  return { cpf: { situacao: "informado", mascarado: cpfMascarado(cpf) } };
}

/** O CPF inteiro de uma pessoa, para conferir ("Mostrar CPF"). Fica na auditoria que alguém viu (sem o número). */
export async function verCpfDoUsuario(db: Banco, ator: Ator | null, usuarioId: number): Promise<{ cpf: string }> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario", id: usuarioId });
  await conferirAlvoDoCpf(db, quem, usuarioId, "ver_cpf");
  const cifrado = (await cpfsVigentes(db, [usuarioId])).get(usuarioId);
  if (!cifrado) throw new ErroDeRegra("nao_encontrado", "Esta pessoa ainda não tem CPF no cadastro.");
  const d = decifrarCpf(cifrado);
  if (!d) throw new ErroDeRegra("conflito", "Não deu para ler o CPF guardado (ele foi gravado em outro ambiente). Informe o CPF de novo.");
  await auditar(db, { usuarioId: quem.usuarioId, acao: "usuarios.gerenciar", resultado: "permitido", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { operacao: "ver_cpf" }, ip: quem.ip });
  return { cpf: cpfFormatado(d) };
}
