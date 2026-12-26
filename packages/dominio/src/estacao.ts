/**
 * Estação da cozinha (RC-12, "quem está nesta tela"). O tablet é cadastrado uma vez e
 * guarda um token. A pessoa toca na própria foto e digita o código pessoal de 4 dígitos
 * no início do turno; depois um toque na foto basta para ela assumir a tela. Código
 * errado 3 vezes bloqueia o código e avisa o supervisor.
 *
 * Tela da cafeteria (decisão 0064): além da cozinha, o atendente, o supervisor e os gerentes (gerente e sócio gerente)
 * entram com o código, mas só no tablet cuja tela mostra só tipos da cafeteria, e só operam essa tela
 * (`producao.cafeteria`). "Cafeteria é cafeteria, cozinha é cozinha" (responsável, 16/12/2026).
 */
import { sql, type Banco } from "@erp/banco";
import { z } from "zod";
import { auditar } from "./auditoria";
import { auditarSemQuem } from "./entrada-limite";
import { criarAviso } from "./avisos";
import { ErroDeRegra } from "./erros";
import { CARGOS_COM_CODIGO, CARGOS_DA_CAFETERIA, CARGOS_DA_ESTACAO, pode, podeAtribuir, type Acao, type Cargo } from "./permissoes";
import { conferirSenha, hashParaTempoConstante, hashSenha } from "./senha";
import { cargosVigentes, exigir, hashToken, novoToken, type Ator } from "./sessao";
import { avisaAoMexerNoAcesso, avisarSociosInvestidores, conferirQuarentenaSobreProtegido, conferirSocioInvestidor, registrarSeRecusa, travarMudancaDeCargo } from "./socio-investidor";

export const CODIGO_MAX_ERROS = 3;
/** A cozinha pode estender o turno no próprio tablet: 30 minutos por vez, no máximo 4 vezes. */
export const PRORROGACAO_MIN = 30;
export const PRORROGACOES_MAX = 4;
/** A tela começa a avisar (com som) quando faltam estes minutos para o tablet desligar. */
export const AVISO_FIM_TURNO_MIN = 15;

const ehDaEstacao = (c: string) => (CARGOS_DA_ESTACAO as readonly string[]).includes(c);
const ehDaCafeteria = (c: string) => (CARGOS_DA_CAFETERIA as readonly string[]).includes(c);
const temCodigo = (c: string) => (CARGOS_COM_CODIGO as readonly string[]).includes(c);

/**
 * A tela deste tablet é a da cafeteria: tela "Por tipo" só com tipos da cafeteria (decisão 0035, item 5; decisão 0064).
 * Tela mista (cafeteria e cozinha), Geral, Tudo ou Elevador não é.
 */
export async function ehTelaDaCafeteria(db: Banco, estacaoId: number): Promise<boolean> {
  return ehConfigDaCafeteria(db, await telaAtual(db, estacaoId));
}

/** A tela que vale agora no tablet (a última escolhida; "tudo" se nunca foi escolhida). */
export async function telaAtual(db: Banco, estacaoId: number): Promise<{ tela: string; tipos: number[] }> {
  const t = (await sql<{ tela: string; tipos: number[] }>`SELECT tela, tipos FROM estacao_tela WHERE estacao_id = ${estacaoId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0];
  return t ?? { tela: "tudo", tipos: [] };
}

/** A mesma regra, sobre a configuração já lida (quem opera e o que a tela mostra saem da mesma leitura). */
export async function ehConfigDaCafeteria(db: Banco, cfg: { tela: string; tipos: readonly number[] }): Promise<boolean> {
  if (cfg.tela !== "tipos" || cfg.tipos.length === 0) return false;
  const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM tipo_producao WHERE id = ANY(${[...cfg.tipos]}::int[]) AND area <> 'cafeteria'`.execute(db);
  return r.rows[0]!.n === 0;
}

/** A ação que opera a tela: `producao.cafeteria` na tela da cafeteria; `producao.operar` nas outras. */
export async function acaoDeOperar(db: Banco, cfg: { tela: string; tipos: readonly number[] }): Promise<Acao> {
  return (await ehConfigDaCafeteria(db, cfg)) ? "producao.cafeteria" : "producao.operar";
}

// ---------- código pessoal ----------

/** A regra do código pessoal do tablet (4 números, nem todos iguais, sem sequência). */
export const codigoValido = z
  .string()
  .regex(/^[0-9]{4}$/, "O código tem 4 números.")
  .refine((c) => !/^(\d)\1{3}$/.test(c), "Não use 4 números iguais.")
  .refine((c) => !"0123456789".includes(c) && !"9876543210".includes(c), "Não use sequência (1234, 4321...).");

/**
 * Define o código de 4 dígitos. A própria pessoa pode definir o seu; para outra pessoa,
 * é preciso poder gerenciar usuários e poder atribuir todos os cargos dela.
 */
export async function definirCodigo(db: Banco, ator: Ator | null, usuarioId: number, dados: unknown): Promise<void> {
  if (!ator) throw new ErroDeRegra("nao_autenticado", "Entre com seu usuário para continuar.");
  const proprio = usuarioId === ator.usuarioId && ator.estacaoId === null;
  const quem = proprio ? ator : await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario", id: usuarioId });
  if (proprio && ator.segundoFator === "pendente") throw new ErroDeRegra("segundo_fator", "Confirme o código do aplicativo autenticador.");
  const parse = z.object({ codigo: codigoValido }).safeParse(dados);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", parse.error.issues.map((i) => i.message).join(" "));
  const cargosAlvo = (await cargosVigentes(db, usuarioId)).map((c) => c.cargo);
  if (!proprio && !podeAtribuir(quem.cargoAtivo, cargosAlvo)) {
    await auditar(db, { usuarioId: quem.usuarioId, acao: "codigo.definir", resultado: "recusado", alvoTipo: "usuario", alvoId: usuarioId, ip: quem.ip });
    throw new ErroDeRegra("sem_permissao", "Seu cargo não pode mexer nesse usuário.");
  }
  if (!cargosAlvo.some(temCodigo)) throw new ErroDeRegra("dados_invalidos", "Só quem trabalha na cozinha ou na cafeteria usa código pessoal.");
  const h = await hashSenha(parse.data.codigo);
  if (proprio) {
    // A própria pessoa troca o código, mas não se desbloqueia: isso é do supervisor (0011, item 4).
    const r = await db.updateTable("usuario").set({ codigo_hash: h }).where("id", "=", usuarioId).where("ativo", "=", true).where("codigo_bloqueado_em", "is", null).executeTakeFirst();
    if (r.numUpdatedRows === 0n) {
      await auditar(db, { usuarioId: quem.usuarioId, acao: "codigo.definir", resultado: "recusado", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { motivo: "codigo_bloqueado" }, ip: quem.ip });
      throw new ErroDeRegra("bloqueado", "Seu código está bloqueado. Peça ao supervisor para desbloquear.");
    }
    // O código nunca vai para a auditoria.
    await auditar(db, { usuarioId: quem.usuarioId, acao: "codigo.definir", resultado: "permitido", alvoTipo: "usuario", alvoId: usuarioId, ip: quem.ip });
    return;
  }
  // O código de OUTRA pessoa: quem define passa a saber o código dela e o antigo deixa de valer (ela não entra no tablet
  // até receber o novo; quem definiu entra no tablet como ela). De quem é sócio investidor, segue a H2 da decisão 0011
  // (3ª rodada da revisão do PR 357): só outro sócio investidor, fora da quarentena, ou o programador (19/12/2026); dentro
  // da trava única (H4, com H3), com a pessoa travada e os cargos relidos, e o aviso urgente aos sócios investidores.
  try {
    await db.transaction().execute(async (trx) => {
      await travarMudancaDeCargo(trx, quem, "definir_codigo", usuarioId);
      await sql`SELECT id FROM usuario WHERE id = ${usuarioId} FOR UPDATE`.execute(trx);
      const agora = (await cargosVigentes(trx, usuarioId)).map((c) => c.cargo);
      if (!podeAtribuir(quem.cargoAtivo, agora) || !agora.some(temCodigo))
        throw new ErroDeRegra("conflito", "Os cargos dessa pessoa mudaram agora há pouco. Atualize a tela e tente de novo.");
      const ehSocio = agora.includes("dono");
      await conferirQuarentenaSobreProtegido(trx, quem, "definir_codigo", usuarioId, agora);
      await conferirSocioInvestidor(trx, quem, "definir_codigo", usuarioId, ehSocio, false);
      const r = await trx.updateTable("usuario").set({ codigo_hash: h, codigo_erros: 0, codigo_bloqueado_em: null }).where("id", "=", usuarioId).where("ativo", "=", true).executeTakeFirst();
      if (r.numUpdatedRows === 0n) throw new ErroDeRegra("nao_encontrado", "Usuário não encontrado.");
      // O código nunca vai para a auditoria nem para o aviso.
      await auditar(trx, { usuarioId: quem.usuarioId, acao: "codigo.definir", resultado: "permitido", alvoTipo: "usuario", alvoId: usuarioId, ip: quem.ip });
      // Revisão do PR 366 (rodada 3): trocar o código de um sócio (investidor ou gerente) ou de um Programador avisa todos
      // os sócios investidores e a pessoa (antes, só o do sócio investidor), como zerar o segundo fator e a senha nova.
      if (avisaAoMexerNoAcesso(agora)) await avisarSociosInvestidores(trx, quem, { operacao: "definir_codigo", alvoId: usuarioId });
    });
  } catch (e) {
    await registrarSeRecusa(db, quem, e, "codigo.definir");
    throw e;
  }
}

export async function desbloquearCodigo(db: Banco, ator: Ator | null, usuarioId: number): Promise<void> {
  const quem = await exigir(db, ator, "codigos.desbloquear", { tipo: "usuario", id: usuarioId });
  // Ninguém desbloqueia o próprio código (0011, item 4). Desde a decisão 0064 quem desbloqueia (supervisor e gerentes)
  // também tem código, para a tela da cafeteria: o desbloqueio do próprio fica com outra pessoa (H6 da 0064, aprovada em 16/12/2026).
  if (usuarioId === quem.usuarioId) {
    await auditar(db, { usuarioId: quem.usuarioId, acao: "codigos.desbloquear", resultado: "recusado", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { motivo: "proprio_codigo" }, ip: quem.ip });
    throw new ErroDeRegra("sem_permissao", "Você não pode desbloquear o seu próprio código. Peça a outro supervisor ou ao gerente.");
  }
  if (!(await cargosVigentes(db, usuarioId)).some((c) => c.unidadeId === quem.unidadeId)) {
    await auditar(db, { usuarioId: quem.usuarioId, acao: "codigos.desbloquear", resultado: "recusado", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { motivo: "fora_da_unidade" }, ip: quem.ip });
    throw new ErroDeRegra("nao_encontrado", "Pessoa não encontrada na sua unidade.");
  }
  const r = await db
    .updateTable("usuario")
    .set({ codigo_erros: 0, codigo_bloqueado_em: null })
    .where("id", "=", usuarioId)
    .where("codigo_bloqueado_em", "is not", null)
    .executeTakeFirst();
  if (r.numUpdatedRows === 0n) throw new ErroDeRegra("conflito", "O código desta pessoa não está bloqueado.");
  await auditar(db, { usuarioId: quem.usuarioId, acao: "codigos.desbloquear", resultado: "permitido", alvoTipo: "usuario", alvoId: usuarioId, ip: quem.ip });
}

/**
 * Confere o código. Erro conta de forma atômica; no 3º seguido bloqueia, registra e avisa
 * supervisor e gerente da unidade (uma vez só, mesmo com tentativas simultâneas).
 */
async function conferirCodigo(db: Banco, usuarioId: number, codigo: string, contexto: { estacaoId: number; unidadeId: number; acao: string }): Promise<void> {
  const u = await db
    .selectFrom("usuario")
    .select(["nome", "codigo_hash", "codigo_bloqueado_em", "ativo"])
    .where("id", "=", usuarioId)
    .executeTakeFirst();
  if (!u?.ativo) throw new ErroDeRegra("nao_encontrado", "Pessoa não encontrada nesta estação.");
  if (u.codigo_bloqueado_em) {
    await auditar(db, { usuarioId, acao: contexto.acao, resultado: "recusado", detalhes: { motivo: "codigo_bloqueado", estacaoId: contexto.estacaoId } });
    throw new ErroDeRegra("bloqueado", "Seu código está bloqueado. Chame o supervisor.");
  }
  if (!u.codigo_hash) {
    await hashParaTempoConstante();
    throw new ErroDeRegra("dados_invalidos", "Você ainda não tem código. Peça ao gerente para definir.");
  }
  if (await conferirSenha(u.codigo_hash, codigo)) {
    // Zera os erros, mas só se ninguém bloqueou o código no meio do caminho.
    const r = await db.updateTable("usuario").set({ codigo_erros: 0 }).where("id", "=", usuarioId).where("codigo_bloqueado_em", "is", null).executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new ErroDeRegra("bloqueado", "Seu código está bloqueado. Chame o supervisor.");
    return;
  }
  // Erro, bloqueio, registro e aviso juntos: ou tudo fica gravado, ou nada.
  const r = await db.transaction().execute(async (trx) => {
    const r = await sql<{ bloqueou: boolean; erros: number }>`
      UPDATE usuario SET
        codigo_erros = CASE WHEN codigo_erros + 1 >= ${CODIGO_MAX_ERROS} THEN 0 ELSE codigo_erros + 1 END,
        codigo_bloqueado_em = CASE WHEN codigo_erros + 1 >= ${CODIGO_MAX_ERROS} THEN now() ELSE NULL END
      WHERE id = ${usuarioId} AND codigo_bloqueado_em IS NULL
      RETURNING (codigo_bloqueado_em IS NOT NULL) AS bloqueou, codigo_erros AS erros`.execute(trx);
    const bloqueou = !!r.rows[0]?.bloqueou;
    await auditar(trx, { usuarioId, acao: contexto.acao, resultado: "falhou", detalhes: { motivo: "codigo_errado", estacaoId: contexto.estacaoId, bloqueou } });
    if (bloqueou) {
      await auditar(trx, { usuarioId, acao: "codigo.bloqueado", resultado: "permitido", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { estacaoId: contexto.estacaoId } });
      await criarAviso(trx, {
        unidadeId: contexto.unidadeId,
        paraCargos: ["supervisor", "gerente_geral", "gerente"],
        tipo: "codigo_bloqueado",
        prioridade: "urgente",
        texto: `O código de ${u.nome} foi bloqueado depois de ${CODIGO_MAX_ERROS} erros. Desbloqueie em Funcionários.`,
        dados: { usuarioId, estacaoId: contexto.estacaoId },
      });
    }
    return r;
  });
  if (r.rows[0]?.bloqueou) throw new ErroDeRegra("bloqueado", "Código errado 3 vezes. Seu código foi bloqueado e o supervisor foi avisado.");
  if (r.rows.length === 0) throw new ErroDeRegra("bloqueado", "Seu código está bloqueado. Chame o supervisor.");
  const restam = CODIGO_MAX_ERROS - (r.rows[0]?.erros ?? 0);
  throw new ErroDeRegra("nao_autenticado", `Código errado. Restam ${restam} tentativa${restam === 1 ? "" : "s"}.`);
}

// ---------- cadastro da estação (gestor) ----------

const dadosEstacao = z.object({ nome: z.string().trim().min(2).max(60) });

export async function cadastrarEstacao(db: Banco, ator: Ator | null, dados: unknown): Promise<{ id: number; nome: string; token: string }> {
  const quem = await exigir(db, ator, "estacoes.gerenciar", { tipo: "estacao" });
  const parse = dadosEstacao.safeParse(dados);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", "Dê um nome à estação (ex.: Chapa, Fritura).");
  if (quem.unidadeId === null) throw new ErroDeRegra("dados_invalidos", "Seu usuário não tem unidade.");
  const token = novoToken();
  try {
    const e = await db
      .insertInto("estacao")
      .values({ unidade_id: quem.unidadeId, nome: parse.data.nome, token_hash: hashToken(token), criada_por: quem.usuarioId })
      .returning(["id", "nome"])
      .executeTakeFirstOrThrow();
    await auditar(db, { usuarioId: quem.usuarioId, acao: "estacoes.gerenciar", resultado: "permitido", alvoTipo: "estacao", alvoId: e.id, detalhes: { operacao: "cadastrar", nome: e.nome }, ip: quem.ip });
    return { ...e, token };
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new ErroDeRegra("conflito", "Já existe uma estação com esse nome.");
    throw e;
  }
}

export async function revogarEstacao(db: Banco, ator: Ator | null, estacaoId: number): Promise<void> {
  const quem = await exigir(db, ator, "estacoes.gerenciar", { tipo: "estacao", id: estacaoId });
  await db.transaction().execute(async (trx) => {
    const agora = new Date();
    const r = await trx
      .updateTable("estacao")
      .set({ revogada_em: agora, revogada_por: quem.usuarioId })
      .where("id", "=", estacaoId)
      .where("unidade_id", "=", quem.unidadeId)
      .where("revogada_em", "is", null)
      .executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new ErroDeRegra("nao_encontrado", "Estação não encontrada ou já desligada.");
    await trx.updateTable("estacao_presenca").set({ saiu_em: agora, motivo_saida: "estacao_revogada" }).where("estacao_id", "=", estacaoId).where("saiu_em", "is", null).execute();
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "estacoes.gerenciar", resultado: "permitido", alvoTipo: "estacao", alvoId: estacaoId, detalhes: { operacao: "revogar" }, ip: quem.ip });
  });
}

/** Tela Geral: estações da unidade e quem está em cada uma. */
export async function listarEstacoes(db: Banco, ator: Ator | null) {
  const quem = await exigir(db, ator, "estacoes.ver", { tipo: "estacao" });
  await fecharVencidas(db);
  const estacoes = await db
    .selectFrom("estacao")
    .select(["id", "nome", "criada_em"])
    .where("unidade_id", "=", quem.unidadeId)
    .where("revogada_em", "is", null)
    .orderBy("nome")
    .execute();
  const presencas = await db
    .selectFrom("estacao_presenca")
    .innerJoin("usuario", "usuario.id", "estacao_presenca.usuario_id")
    .select(["estacao_presenca.estacao_id", "usuario.id", "usuario.nome", "estacao_presenca.cargo", "estacao_presenca.entrou_em", "estacao_presenca.ativa_desde"])
    .where("estacao_presenca.saiu_em", "is", null)
    .execute();
  return estacoes.map((e) => ({
    ...e,
    pessoas: presencas.filter((p) => p.estacao_id === e.id).map((p) => ({ id: p.id, nome: p.nome, cargo: p.cargo, entrouEm: p.entrou_em, ativa: !!p.ativa_desde })),
  }));
}

// ---------- uso no tablet (token da estação) ----------

async function estacaoDoToken(db: Banco, token: string | null | undefined) {
  if (!token || token.length > 200) return null;
  return (
    (await db
      .selectFrom("estacao")
      .innerJoin("unidade", "unidade.id", "estacao.unidade_id")
      .select(["estacao.id", "estacao.nome", "estacao.unidade_id", "unidade.fuso_horario"])
      .where("estacao.token_hash", "=", hashToken(token))
      .where("estacao.revogada_em", "is", null)
      .executeTakeFirst()) ?? null
  );
}

/** A estação do token (aparelho cadastrado e não revogado), ou recusa. */
export async function exigirEstacao(db: Banco, token: string | null | undefined) {
  const e = await estacaoDoToken(db, token);
  if (!e) {
    // Até 20 recusas por motivo a cada 10 minutos (Portão 3): sem estação não há autor nem endereço, e cada pedido de um estranho
    // virava uma linha da auditoria. O limite por endereço fica na rota.
    const motivo = token ? "token_invalido" : "sem_token";
    await auditarSemQuem(db, { usuarioId: null, acao: "estacao.acesso", resultado: "recusado", detalhes: { motivo }, ip: null });
    throw new ErroDeRegra("nao_autenticado", "Este aparelho não está cadastrado como estação.");
  }
  return e;
}

/** Fim do turno saiu sozinho: fecha presenças vencidas. */
async function fecharVencidas(db: Banco) {
  await db.transaction().execute((trx) => fecharVencidasNa(trx));
}

/**
 * O mesmo, dentro de uma transação já aberta; com `estacaoId`, só nessa estação. Quem já passou do fim do turno sai com
 * "expirou", na hora em que o turno acabou (decisão 0064: a troca de tela não transforma isso em "tela trocada").
 */
export async function fecharVencidasNa(trx: Banco, estacaoId?: number) {
  const agora = new Date();
  // Trava antes as estações com presença vencida, em ordem de id, e só depois grava as presenças: a mesma ordem da troca
  // de tela, da entrada e da mudança de área do tipo (estação, depois presença). Sem isso, a limpeza feita pelo tablet e
  // uma troca de tela podiam travar uma à outra. Com o mesmo `agora`, o UPDATE abaixo só pega presenças destas estações.
  const comVencidas = await sql<{ estacao_id: number }>`
    SELECT DISTINCT estacao_id FROM estacao_presenca WHERE saiu_em IS NULL AND expira_em <= ${agora}
      ${estacaoId === undefined ? sql`` : sql`AND estacao_id = ${estacaoId}`}
    ORDER BY estacao_id`.execute(trx);
  if (comVencidas.rows.length === 0) return;
  await travarEstacoes(trx, comVencidas.rows.map((r) => r.estacao_id));
  let q = trx
    .updateTable("estacao_presenca")
    .set({ saiu_em: sql`expira_em`, motivo_saida: "expirou" })
    .where("saiu_em", "is", null)
    .where("expira_em", "<=", agora);
  if (estacaoId !== undefined) q = q.where("estacao_id", "=", estacaoId);
  const fechadas = await q.returning("estacao_id").execute();
  await ajustarAtivas(trx, fechadas.map((f) => f.estacao_id));
}

/** Trava a estação (e a pessoa) até o fim da transação: mudanças na mesma tela entram em fila. */
async function travar(db: Banco, estacaoId: number, usuarioId?: number) {
  await sql`SELECT id FROM estacao WHERE id = ${estacaoId} FOR UPDATE`.execute(db);
  if (usuarioId !== undefined) await sql`SELECT id FROM usuario WHERE id = ${usuarioId} FOR UPDATE`.execute(db);
}

/**
 * Trava várias estações (FOR UPDATE), sempre em ordem de id: duas transações que travam estações em comum esperam uma pela
 * outra, sem impasse. Regra de toda a estação: travar as estações primeiro (em ordem de id), depois gravar as presenças.
 */
export async function travarEstacoes(trx: Banco, estacaoIds: readonly number[]) {
  for (const id of [...new Set(estacaoIds)].sort((a, b) => a - b)) await sql`SELECT id FROM estacao WHERE id = ${id} FOR UPDATE`.execute(trx);
}

/** Os tablets (estações) onde a pessoa tem presença aberta, em ordem de id. */
async function tabletsDaPessoa(db: Banco, usuarioId: number): Promise<number[]> {
  const r = await sql<{ estacao_id: number }>`
    SELECT DISTINCT estacao_id FROM estacao_presenca WHERE usuario_id = ${usuarioId} AND saiu_em IS NULL ORDER BY estacao_id`.execute(db);
  return r.rows.map((x) => x.estacao_id);
}

/** Sinal interno: a pessoa entrou em outro tablet entre a leitura e a trava; a transação é desfeita e refeita. */
class EntrouEmOutroTablet extends Error {}
/** Quantas vezes a transação é refeita antes de desistir com 409. */
export const TENTATIVAS_NA_ORDEM = 3;
/** A recusa depois da última tentativa (409): a pessoa mudou de tablet em todas elas. */
export class OutroTabletNoMeio extends ErroDeRegra {
  constructor() {
    super("conflito", "Essa pessoa acabou de entrar em outro tablet. Tente de novo.");
  }
}

/**
 * Transação de quem mexe nas presenças de uma pessoa (entrada, tirar cargo, desligar), na ordem de travas de toda a
 * estação (decisão 0064, item e): primeiro as estações (as de `alemDestes`, como o tablet onde ela entra, e os tablets
 * onde ela está), todas juntas e em ordem de id; depois a linha dela; depois as presenças. É também a ordem do "Sair", da
 * troca de tela e da limpeza das vencidas (estação, depois a presença e a auditoria em nome dela, que segura a linha dela
 * pela chave estrangeira).
 *
 * Os tablets onde ela está são lidos antes da trava. Com a linha dela travada ninguém a põe em outro tablet (quem faz isso
 * também passa por aqui e trava essa linha), então a lista é conferida de novo ali: se ela entrou num tablet que não foi
 * travado, a transação é desfeita e refeita com a lista nova (até `TENTATIVAS_NA_ORDEM` vezes; depois, 409 para tentar de
 * novo). Travar esse tablet ali, com a pessoa já travada, seria fora da ordem: impasse com quem trava o tablet e espera
 * a pessoa (provas L e R do revisor).
 *
 * `antesDaPessoa` roda depois das estações e antes da linha dela: tirar cargo e desligar travam ali a chave do desconto
 * de funcionário (decisão 0062, item 4: estação, chave, pessoa; o caixa e a mudança da chave travam a chave e depois a
 * pessoa, então travar a chave depois da pessoa seria impasse).
 *
 * `primeiro` roda antes de tudo, logo no começo da transação: tirar cargo e desligar tomam ali a trava das mudanças de
 * cargo (decisão 0011, H4), que só quem muda cargo toma, sempre antes de qualquer outra (sem impasse).
 */
export async function naOrdemDosTablets<T>(
  db: Banco,
  usuarioId: number,
  fazer: (trx: Banco) => Promise<T>,
  alemDestes: readonly number[] = [],
  opcoes: { primeiro?: (trx: Banco) => Promise<void>; antesDaPessoa?: (trx: Banco) => Promise<void> } = {},
): Promise<T> {
  for (let tentativa = 1; ; tentativa++) {
    const tablets = [...alemDestes, ...(await tabletsDaPessoa(db, usuarioId))];
    try {
      return await db.transaction().execute(async (trx) => {
        if (opcoes.primeiro) await opcoes.primeiro(trx);
        await travarEstacoes(trx, tablets);
        if (opcoes.antesDaPessoa) await opcoes.antesDaPessoa(trx);
        await sql`SELECT id FROM usuario WHERE id = ${usuarioId} FOR UPDATE`.execute(trx);
        if ((await tabletsDaPessoa(trx, usuarioId)).some((id) => !tablets.includes(id))) throw new EntrouEmOutroTablet();
        return fazer(trx);
      });
    } catch (e) {
      if (!(e instanceof EntrouEmOutroTablet)) throw e;
      if (tentativa >= TENTATIVAS_NA_ORDEM) throw new OutroTabletNoMeio();
    }
  }
}

/**
 * Nas estações indicadas, se só uma pessoa ficou na tela, ela passa a ser a ativa (todo
 * toque sai em nome dela). Chamar, dentro da transação, depois de qualquer saída: sair,
 * trocar de estação, desligar, tirar cargo, fim do turno. Trava as estações (em ordem, para
 * não haver impasse) antes de mexer.
 */
export async function ajustarAtivas(trx: Banco, estacaoIds: readonly number[]) {
  const ids = [...new Set(estacaoIds)].sort((a, b) => a - b);
  await travarEstacoes(trx, ids);
  for (const id of ids) {
    await sql`
      UPDATE estacao_presenca p SET ativa_desde = now()
      WHERE p.estacao_id = ${id} AND p.saiu_em IS NULL AND p.ativa_desde IS NULL
        AND (SELECT count(*) FROM estacao_presenca q WHERE q.estacao_id = ${id} AND q.saiu_em IS NULL) = 1`.execute(trx);
  }
}

/**
 * Quem está no tablet e não opera a tela que vale agora sai dele (decisão 0064, item 4). A mesma regra de cada toque
 * (`acaoDeOperar`), lida aqui, depois da trava. Serve à troca de tela e à mudança de área de um tipo que a tela mostra.
 *
 * Chamar dentro da transação, com a estação JÁ travada (FOR UPDATE): ninguém entra, sai ou toca nela até o fim.
 * Quem já passou do fim do turno sai antes, como "expirou" e na hora do fim do turno (não vira "tela trocada"). Quem sai
 * ganha a hora e o motivo na presença e um `estacao.sair` na auditoria em nome dele, com o motivo e quem causou; nada é
 * apagado. Devolve quem saiu.
 */
export async function tirarQuemNaoOpera(
  trx: Banco,
  estacaoId: number,
  causa: { por: number; motivo: "tela_trocada" | "area_do_tipo"; tipoId?: number },
): Promise<number[]> {
  const acao = await acaoDeOperar(trx, await telaAtual(trx, estacaoId));
  await fecharVencidasNa(trx, estacaoId);
  const dentro = (await sql<{ id: string; usuario_id: number; cargo: Cargo }>`
    SELECT id::text AS id, usuario_id, cargo FROM estacao_presenca WHERE estacao_id = ${estacaoId} AND saiu_em IS NULL ORDER BY id`.execute(trx)).rows;
  const fora = dentro.filter((p) => !pode(p.cargo, acao));
  if (fora.length === 0) return [];
  await trx
    .updateTable("estacao_presenca")
    .set({ saiu_em: new Date(), motivo_saida: "saiu", ativa_desde: null })
    .where("id", "in", fora.map((p) => p.id))
    .where("saiu_em", "is", null)
    .execute();
  // Se só uma pessoa ficou, ela vira a ativa.
  await ajustarAtivas(trx, [estacaoId]);
  for (const p of fora) {
    await auditar(trx, {
      usuarioId: p.usuario_id,
      acao: "estacao.sair",
      resultado: "permitido",
      alvoTipo: "estacao",
      alvoId: estacaoId,
      detalhes: { motivo: causa.motivo, cargo: p.cargo, por: causa.por, ...(causa.tipoId === undefined ? {} : { tipoId: causa.tipoId }) },
    });
  }
  return fora.map((p) => p.usuario_id);
}

/**
 * O que o tablet mostra: a estação e as pessoas da cozinha (fotos), com quem está e quem é a ativa. Na tela da cafeteria
 * (decisão 0064) também o atendente, o supervisor e os gerentes.
 */
export async function telaDaEstacao(db: Banco, token: string | null | undefined) {
  const e = await exigirEstacao(db, token);
  await fecharVencidas(db);
  const cafeteria = await ehTelaDaCafeteria(db, e.id);
  const pessoas = await db
    .selectFrom("usuario")
    .innerJoin("usuario_perfil", "usuario_perfil.usuario_id", "usuario.id")
    .leftJoin("estacao_presenca", (j) => j.onRef("estacao_presenca.usuario_id", "=", "usuario.id").on("estacao_presenca.saiu_em", "is", null))
    .select([
      "usuario.id",
      "usuario.nome",
      "usuario_perfil.perfil_codigo as cargo",
      "usuario.codigo_bloqueado_em",
      "estacao_presenca.estacao_id",
      "estacao_presenca.ativa_desde",
    ])
    .where("usuario.ativo", "=", true)
    .where("usuario_perfil.removido_em", "is", null)
    .where("usuario_perfil.unidade_id", "=", e.unidade_id)
    .where("usuario_perfil.perfil_codigo", "in", cafeteria ? [...CARGOS_COM_CODIGO] : [...CARGOS_DA_ESTACAO])
    .orderBy("usuario.nome")
    .orderBy("usuario.id")
    // A mesma pessoa com dois cargos aparece uma vez: o da cozinha primeiro.
    .orderBy(sql`CASE WHEN usuario_perfil.perfil_codigo IN ('cozinheira', 'auxiliar_cozinha') THEN 0 ELSE 1 END`)
    .execute();
  const turno = await db
    .selectFrom("estacao_presenca")
    .select((eb) => [eb.fn.min("expira_em").as("fim"), eb.fn.max("prorrogacoes").as("usadas")])
    .where("estacao_id", "=", e.id)
    .where("saiu_em", "is", null)
    .executeTakeFirst();
  const vistos = new Set<number>();
  return {
    estacao: { id: e.id, nome: e.nome },
    /** A tela deste tablet é a da cafeteria (decisão 0064): a equipe inclui atendente, supervisor e gerentes. */
    cafeteria,
    // Hora em que o tablet desliga sozinho (null: ninguém na tela) e quantas prorrogações sobram.
    turno: {
      fimEm: turno?.fim ?? null,
      fuso: e.fuso_horario,
      prorrogacoesRestantes: Math.max(0, PRORROGACOES_MAX - Number(turno?.usadas ?? 0)),
      prorrogacaoMin: PRORROGACAO_MIN,
      avisoMin: AVISO_FIM_TURNO_MIN,
    },
    pessoas: pessoas
      .filter((p) => !vistos.has(p.id) && vistos.add(p.id))
      .map((p) => ({
        id: p.id,
        nome: p.nome,
        cargo: p.cargo,
        bloqueado: !!p.codigo_bloqueado_em,
        aqui: p.estacao_id === e.id,
        emOutraEstacao: p.estacao_id !== null && p.estacao_id !== e.id,
        ativa: p.estacao_id === e.id && !!p.ativa_desde,
      })),
  };
}

/**
 * "Estender": a pessoa ativa na tela adia em 30 minutos a saída automática de todos que estão
 * nela. No máximo 4 vezes por turno; cada vez fica registrada.
 */
export async function estenderTurno(db: Banco, token: string | null | undefined): Promise<Date> {
  const e = await exigirEstacao(db, token);
  const ator = await atorDaEstacao(db, token);
  if (!ator) {
    await auditar(db, { usuarioId: null, acao: "estacao.estender", resultado: "recusado", alvoTipo: "estacao", alvoId: e.id, detalhes: { motivo: "ninguem_na_tela" } });
    throw new ErroDeRegra("nao_autenticado", "Entre com seu código primeiro.");
  }
  await exigir(db, ator, (await ehTelaDaCafeteria(db, e.id)) ? "producao.cafeteria" : "producao.operar", { tipo: "estacao", id: e.id });
  const fim = await db.transaction().execute(async (trx) => {
    await travar(trx, e.id);
    // A tela pode ter mudado entre a leitura lá em cima e esta trava (o gerente troca a tela e quem estava ativo sai).
    // Com a estação travada, relê quem está ativo e a tela: o "Estender" só passa em nome de quem ainda está ativo e
    // ainda opera esta tela (decisão 0064).
    const releitura = await aindaOpera(trx, e, ator);
    if (releitura !== "ok") return releitura;
    // O limite vale para a tela inteira (o mesmo número que ela mostra): quem entrou depois
    // herda a contagem de quem já estava.
    const usadas = await trx
      .selectFrom("estacao_presenca")
      .select((eb) => eb.fn.max("prorrogacoes").as("max"))
      .where("estacao_id", "=", e.id)
      .where("saiu_em", "is", null)
      .where("expira_em", ">", new Date())
      .executeTakeFirst();
    const jaUsadas = Number(usadas?.max ?? 0);
    if (jaUsadas >= PRORROGACOES_MAX) return null;
    const r = await trx
      .updateTable("estacao_presenca")
      .set({ expira_em: sql`expira_em + make_interval(mins => ${PRORROGACAO_MIN})`, prorrogacoes: jaUsadas + 1 })
      .where("estacao_id", "=", e.id)
      .where("saiu_em", "is", null)
      .where("expira_em", ">", new Date())
      .returning("expira_em")
      .execute();
    if (r.length === 0) return null;
    const fim = r.map((x) => new Date(x.expira_em)).sort((a, b) => a.getTime() - b.getTime())[0]!;
    await auditar(trx, { usuarioId: ator.usuarioId, acao: "estacao.estender", resultado: "permitido", alvoTipo: "estacao", alvoId: e.id, detalhes: { minutos: PRORROGACAO_MIN, fimEm: fim.toISOString() } });
    return fim;
  });
  if (fim === "ativo_mudou" || fim === "turno_acabou") {
    // Registrado fora da transação, para a recusa não se perder.
    await auditar(db, { usuarioId: ator.usuarioId, acao: "estacao.estender", resultado: "recusado", alvoTipo: "estacao", alvoId: e.id, detalhes: { motivo: fim } });
    throw erroDaReleitura(fim);
  }
  if (!fim) {
    // Registrado fora da transação, para a recusa não se perder.
    await auditar(db, { usuarioId: ator.usuarioId, acao: "estacao.estender", resultado: "recusado", alvoTipo: "estacao", alvoId: e.id, detalhes: { motivo: "limite" } });
    throw new ErroDeRegra("conflito", `O turno já foi estendido ${PRORROGACOES_MAX} vezes. Para continuar, entre de novo com o código.`);
  }
  return fim;
}

const dadosEntrar = z.object({ usuarioId: z.number().int().positive(), codigo: z.string().max(10) });

/** O cargo com que a pessoa entra, pelos cargos dela nesta unidade: o da cozinha primeiro; sem ele, o da cafeteria. */
async function cargoDeEntrada(db: Banco, usuarioId: number, unidadeId: number): Promise<string | undefined> {
  const daUnidade = (await cargosVigentes(db, usuarioId)).filter((c) => c.unidadeId === unidadeId).map((c) => c.cargo);
  return daUnidade.find(ehDaEstacao) ?? daUnidade.find(ehDaCafeteria);
}

/** Recusas da entrada lidas já com a estação e a pessoa travadas: motivo na auditoria e resposta ao tablet. */
const RECUSAS_DA_ENTRADA = {
  // A pessoa foi desligada enquanto digitava o código: para o tablet ela não existe mais.
  desligado: () => new ErroDeRegra("nao_encontrado", "Pessoa não encontrada nesta estação."),
  // Um cargo dela foi tirado (ou dado) enquanto digitava o código: o cargo de entrada já não é o mesmo.
  cargos_mudaram: () => new ErroDeRegra("conflito", "Os cargos dessa pessoa mudaram agora há pouco. Toque na foto e tente de novo."),
  tela_trocada: () => new ErroDeRegra("nao_encontrado", "Pessoa não encontrada nesta estação."),
} as const;

/**
 * Início do turno: toca na foto e digita o código. Sai de outra estação, se estava. Entra com o cargo da cozinha; sem ele,
 * só na tela da cafeteria e com o cargo que a opera (atendente ou gerente; decisão 0064).
 */
export async function entrarNaEstacao(db: Banco, token: string | null | undefined, dados: unknown): Promise<void> {
  const e = await exigirEstacao(db, token);
  const parse = dadosEntrar.safeParse(dados);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", "Toque na sua foto e digite o código.");
  const { usuarioId, codigo } = parse.data;
  const cargo = await cargoDeEntrada(db, usuarioId, e.unidade_id);
  if (!cargo || (!ehDaEstacao(cargo) && !(await ehTelaDaCafeteria(db, e.id)))) throw new ErroDeRegra("nao_encontrado", "Pessoa não encontrada nesta estação.");
  await conferirCodigo(db, usuarioId, codigo, { estacaoId: e.id, unidadeId: e.unidade_id, acao: "estacao.entrar" });

  let entrou: keyof typeof RECUSAS_DA_ENTRADA | "ok";
  try {
    // Esta estação e as de onde a pessoa sai, juntas e em ordem de id; depois a pessoa; com ela travada, os tablets dela
    // são conferidos de novo (se ela entrou em outro no meio, refaz; decisão 0064, itens e e h).
    entrou = await naOrdemDosTablets(
      db,
      usuarioId,
      async (trx) => {
        // Desligar e tirar cargo também travam a pessoa: o que se lê aqui não muda até o fim. A conferência do código e a
        // escolha do cargo, lá em cima, vieram antes dessa trava (provas S e T do revisor).
        const u = await trx.selectFrom("usuario").select("ativo").where("id", "=", usuarioId).executeTakeFirst();
        if (!u?.ativo) return "desligado";
        if ((await cargoDeEntrada(trx, usuarioId, e.unidade_id)) !== cargo) return "cargos_mudaram";
        // A tela pode ter mudado entre a conferência lá em cima e esta trava (o gerente troca a tela enquanto a pessoa
        // digita o código). Com a estação travada, a troca de tela espera esta transação, e a leitura abaixo já vê a tela
        // que vale. Quem não é da cozinha só entra se a tela ainda for a da cafeteria (decisão 0064).
        if (!ehDaEstacao(cargo) && !(await ehTelaDaCafeteria(trx, e.id))) return "tela_trocada";
        await gravarEntrada(trx, e, usuarioId, cargo);
        return "ok";
      },
      [e.id],
    );
  } catch (erro) {
    if (erro instanceof OutroTabletNoMeio) {
      await auditar(db, { usuarioId, acao: "estacao.entrar", resultado: "recusado", alvoTipo: "estacao", alvoId: e.id, detalhes: { cargo, motivo: "outro_tablet" } });
    }
    throw erro;
  }
  if (entrou !== "ok") {
    // Registrado fora da transação, para a recusa não se perder.
    await auditar(db, { usuarioId, acao: "estacao.entrar", resultado: "recusado", alvoTipo: "estacao", alvoId: e.id, detalhes: { cargo, motivo: entrou } });
    throw RECUSAS_DA_ENTRADA[entrou]();
  }
}

/** Grava a entrada (com a estação, a de onde ela sai e a pessoa já travadas). */
async function gravarEntrada(trx: Banco, e: { id: number; unidade_id: number }, usuarioId: number, cargo: string) {
  const agora = new Date();
  const anteriores = await trx
    .updateTable("estacao_presenca")
    .set({ saiu_em: agora, motivo_saida: "outra_estacao", ativa_desde: null })
    .where("usuario_id", "=", usuarioId)
    .where("saiu_em", "is", null)
    .returning("estacao_id")
    .execute();
  await trx.updateTable("estacao_presenca").set({ ativa_desde: null }).where("estacao_id", "=", e.id).where("saiu_em", "is", null).execute();
  await sql`
    INSERT INTO estacao_presenca (estacao_id, usuario_id, cargo, expira_em, ativa_desde)
    SELECT ${e.id}, ${usuarioId}, ${cargo},
      -- Quem entra numa tela já estendida sai junto com os outros e herda a contagem.
      GREATEST(fim_do_turno(${e.unidade_id}, now()), max(p.expira_em)), now()
    FROM (SELECT expira_em FROM estacao_presenca
          WHERE estacao_id = ${e.id} AND saiu_em IS NULL AND expira_em > now()
          UNION ALL SELECT NULL) p`.execute(trx);
  await sql`
    UPDATE estacao_presenca SET prorrogacoes = (SELECT coalesce(max(prorrogacoes), 0) FROM estacao_presenca
                                                WHERE estacao_id = ${e.id} AND saiu_em IS NULL)
    WHERE estacao_id = ${e.id} AND usuario_id = ${usuarioId} AND saiu_em IS NULL`.execute(trx);
  // a estação de onde ela saiu pode ter ficado com uma pessoa só
  await ajustarAtivas(trx, anteriores.map((a) => a.estacao_id).filter((id) => id !== e.id));
  await auditar(trx, { usuarioId, acao: "estacao.entrar", resultado: "permitido", alvoTipo: "estacao", alvoId: e.id, detalhes: { cargo } });
}

const dadosPessoa = z.object({ usuarioId: z.number().int().positive() });

async function presencaAqui(db: Banco, estacaoId: number, usuarioId: number) {
  return db
    .selectFrom("estacao_presenca")
    .select(["id"])
    .where("estacao_id", "=", estacaoId)
    .where("usuario_id", "=", usuarioId)
    .where("saiu_em", "is", null)
    .where("expira_em", ">", new Date())
    .executeTakeFirst();
}

/** Um toque na própria foto: os próximos toques passam a ser dela (sem código). */
export async function ativarNaEstacao(db: Banco, token: string | null | undefined, dados: unknown): Promise<void> {
  const e = await exigirEstacao(db, token);
  const parse = dadosPessoa.safeParse(dados);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", "Toque na sua foto.");
  const p = await presencaAqui(db, e.id, parse.data.usuarioId);
  if (!p) {
    await auditar(db, { usuarioId: parse.data.usuarioId, acao: "estacao.ativar", resultado: "recusado", alvoTipo: "estacao", alvoId: e.id, detalhes: { motivo: "nao_entrou" } });
    throw new ErroDeRegra("nao_autenticado", "Entre com seu código primeiro.");
  }
  await db.transaction().execute(async (trx) => {
    await travar(trx, e.id);
    await trx.updateTable("estacao_presenca").set({ ativa_desde: null }).where("estacao_id", "=", e.id).where("saiu_em", "is", null).execute();
    const r = await trx.updateTable("estacao_presenca").set({ ativa_desde: new Date() }).where("id", "=", p.id).where("saiu_em", "is", null).executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new ErroDeRegra("nao_autenticado", "Entre com seu código primeiro.");
    await auditar(trx, { usuarioId: parse.data.usuarioId, acao: "estacao.ativar", resultado: "permitido", alvoTipo: "estacao", alvoId: e.id });
  });
}

/** Um toque no nome e "Sair" (intervalo, troca de estação). */
export async function sairDaEstacao(db: Banco, token: string | null | undefined, dados: unknown): Promise<void> {
  const e = await exigirEstacao(db, token);
  const parse = dadosPessoa.safeParse(dados);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", "Toque no seu nome.");
  await db.transaction().execute(async (trx) => {
    await travar(trx, e.id);
    const r = await trx
      .updateTable("estacao_presenca")
      .set({ saiu_em: new Date(), motivo_saida: "saiu", ativa_desde: null })
      .where("estacao_id", "=", e.id)
      .where("usuario_id", "=", parse.data.usuarioId)
      .where("saiu_em", "is", null)
      .executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new ErroDeRegra("nao_encontrado", "Esta pessoa não está nesta estação.");
    await ajustarAtivas(trx, [e.id]);
    await auditar(trx, { usuarioId: parse.data.usuarioId, acao: "estacao.sair", resultado: "permitido", alvoTipo: "estacao", alvoId: e.id });
  });
}

/**
 * Quem age pela estação: a pessoa ativa na tela, com o cargo com que entrou.
 * Se a ação for sensível, passe o código digitado; ele é conferido (e conta erro).
 */
export async function atorDaEstacao(db: Banco, token: string | null | undefined, opcoes: { codigo?: string; ip?: string | null } = {}): Promise<Ator | null> {
  const e = await estacaoDoToken(db, token);
  if (!e) return null;
  await fecharVencidas(db);
  const a = await atorAtivoNa(db, e, opcoes.ip ?? null);
  if (!a) return null;
  if (opcoes.codigo !== undefined) {
    await conferirCodigo(db, a.usuarioId, opcoes.codigo, { estacaoId: e.id, unidadeId: e.unidade_id, acao: "estacao.confirmar_codigo" });
    return { ...a, codigoConfirmado: true };
  }
  return a;
}

/** Recusa quando quem estava ativo saiu (ou a tela mudou) entre a leitura e a trava. */
export const MSG_ATIVO_MUDOU = "A tela mudou: quem estava ativo saiu ou não opera mais esta tela. Confira quem está ativo e toque de novo.";
/** Recusa quando o turno de quem tocou acabou entre a leitura e a trava. */
export const MSG_TURNO_ACABOU = "Seu turno acabou. Entre de novo.";

/** Resultado da releitura feita com a estação travada: pode seguir, ou o motivo da recusa. */
export type Releitura = "ok" | "ativo_mudou" | "turno_acabou";

/** O erro da recusa, com a mensagem de cada motivo (o tablet só mostra a mensagem). */
export function erroDaReleitura(motivo: Exclude<Releitura, "ok">): ErroDeRegra {
  return motivo === "turno_acabou" ? new ErroDeRegra("nao_autenticado", MSG_TURNO_ACABOU) : new ErroDeRegra("conflito", MSG_ATIVO_MUDOU);
}

/**
 * Quem leu a tela antes da trava (`antes`) ainda é o ativo, com o mesmo cargo, e ainda opera a tela que vale agora?
 * Chamar dentro da transação, depois de travar a estação (FOR UPDATE ou FOR SHARE): o que se lê aqui já não muda até o
 * fim da transação. Não fecha presenças vencidas (isso trava a estação para gravar; quem chama já fechou antes).
 * Se a pessoa deixou de ser a ativa porque o turno dela acabou nesse meio-tempo (a limpeza das vencidas roda antes da
 * trava), o motivo é `turno_acabou`, e não `ativo_mudou` (decisão 0064, item d).
 */
export async function aindaOpera(trx: Banco, e: { id: number; unidade_id: number }, antes: Ator): Promise<Releitura> {
  const agora = await atorAtivoNa(trx, e, antes.ip);
  if (!agora || agora.usuarioId !== antes.usuarioId || agora.cargoAtivo !== antes.cargoAtivo) {
    return (await turnoAcabou(trx, e.id, antes.usuarioId)) ? "turno_acabou" : "ativo_mudou";
  }
  return pode(agora.cargoAtivo, await acaoDeOperar(trx, await telaAtual(trx, e.id))) ? "ok" : "ativo_mudou";
}

/**
 * A presença mais recente da pessoa neste tablet venceu e ela não saiu antes disso (ainda aberta, ou fechada como
 * vencida por outra leitura do tablet)? Se ela entrou de novo depois, a presença mais recente é a nova.
 */
async function turnoAcabou(trx: Banco, estacaoId: number, usuarioId: number): Promise<boolean> {
  const p = await trx
    .selectFrom("estacao_presenca")
    .select(["expira_em", "saiu_em"])
    .where("estacao_id", "=", estacaoId)
    .where("usuario_id", "=", usuarioId)
    .orderBy("id", "desc")
    .limit(1)
    .executeTakeFirst();
  if (!p) return false;
  const fim = new Date(p.expira_em).getTime();
  return fim <= Date.now() && (p.saiu_em === null || new Date(p.saiu_em).getTime() >= fim);
}

/** A pessoa ativa no tablet, com o cargo com que entrou (sem fechar vencidas e sem conferir código). */
async function atorAtivoNa(db: Banco, e: { id: number; unidade_id: number }, ip: string | null): Promise<Ator | null> {
  const p = await db
    .selectFrom("estacao_presenca")
    .innerJoin("usuario", "usuario.id", "estacao_presenca.usuario_id")
    .select(["usuario.id", "usuario.nome", "usuario.login", "estacao_presenca.cargo"])
    .where("estacao_presenca.estacao_id", "=", e.id)
    .where("estacao_presenca.saiu_em", "is", null)
    .where("estacao_presenca.expira_em", ">", new Date())
    .where("estacao_presenca.ativa_desde", "is not", null)
    .where("usuario.ativo", "=", true)
    .executeTakeFirst();
  if (!p) return null;
  const vigentes = await cargosVigentes(db, p.id);
  // Cargo tirado depois que ela entrou: não age mais pela estação.
  if (!vigentes.some((c) => c.cargo === p.cargo && c.unidadeId === e.unidade_id)) return null;
  return {
    usuarioId: p.id,
    nome: p.nome,
    login: p.login,
    cargos: vigentes.map((c) => c.cargo),
    cargoAtivo: p.cargo,
    unidadeId: e.unidade_id,
    sessaoId: null,
    estacaoId: e.id,
    segundoFator: "nao_exige",
    segundoFatorConfigurado: false,
    codigoConfirmado: false,
    ip,
  };
}
