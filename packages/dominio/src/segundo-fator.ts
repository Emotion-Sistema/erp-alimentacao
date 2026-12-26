/**
 * Segundo fator (código de 6 dígitos de um aplicativo autenticador, padrão TOTP) para os
 * cargos de CARGOS_COM_SEGUNDO_FATOR. Biblioteca mantida (otpauth); o segredo fica
 * cifrado no banco (segredos.ts). Sem o segundo fator confirmado, `exigir` recusa tudo.
 */
import { sql, type Banco } from "@erp/banco";
import { Secret, TOTP } from "otpauth";
import { z } from "zod";
import { auditar } from "./auditoria";
import { auditarSemQuem, auditarUmaVezNaJanela, reservarNaEntrada, zerarChaves } from "./entrada-limite";
import { ErroDeRegra } from "./erros";
import { podeAtribuir, QUEM_TEM_SEGUNDO_FATOR } from "./permissoes";
import { cifrar, decifrar } from "./segredos";
import { cargosVigentes, exigir, type Ator } from "./sessao";
import { avisaAoMexerNoAcesso, avisarBloqueioDoSegundoFator, avisarSociosInvestidores, conferirQuarentenaSobreProtegido, conferirSocioInvestidor, registrarSeRecusa, travarMudancaDeCargo } from "./socio-investidor";

export const SEGUNDO_FATOR_MAX_ERROS = 5;
export const SEGUNDO_FATOR_BLOQUEIO_MIN = 15;
/**
 * Teto acumulado do dia (Portão 3, M5): sem ele, quem tem a senha tenta 5 códigos a cada 15 minutos para sempre (cerca de
 * 480 por dia). Com ele, no máximo 20 erros por dia (o dia do relógio do banco); passou, só no dia seguinte ou depois que
 * um sócio (ou o programador) zerar o segundo fator da pessoa. Os sócios são avisados.
 */
export const SEGUNDO_FATOR_MAX_ERROS_POR_DIA = 20;
/** A chave do teto do dia de uma pessoa (em limite_tentativa). */
export const chaveDoSegundoFatorDoDia = (usuarioId: number) => `2f:dia:${usuarioId}`;
const EMISSOR = "ERP Alimentação";
const MENSAGEM_DO_TETO_DO_DIA = "Muitos códigos errados hoje. Tente de novo amanhã ou peça a um sócio para zerar o seu segundo fator.";

function totp(segredoBase32: string, login: string) {
  return new TOTP({ issuer: EMISSOR, label: login, secret: Secret.fromBase32(segredoBase32), digits: 6, period: 30, algorithm: "SHA1" });
}

/** Começa a configuração: gera o segredo (pendente até a pessoa confirmar um código). */
export async function iniciarSegundoFator(db: Banco, ator: Ator | null): Promise<{ uri: string; segredo: string }> {
  if (!ator?.sessaoId) {
    await auditarSemQuem(db, { usuarioId: null, acao: "segundo_fator.iniciar", resultado: "recusado", detalhes: { motivo: "sem_sessao" } });
    throw new ErroDeRegra("nao_autenticado", "Entre com seu usuário para continuar.");
  }
  if (ator.segundoFatorConfigurado) {
    throw new ErroDeRegra("conflito", "O segundo fator já está configurado. Para trocar de celular, peça a outro administrador para reiniciá-lo.");
  }
  const segredo = new Secret({ size: 20 }).base32;
  await db.updateTable("usuario").set({ totp_pendente: cifrar(segredo) }).where("id", "=", ator.usuarioId).execute();
  await auditar(db, { usuarioId: ator.usuarioId, acao: "segundo_fator.iniciar", resultado: "permitido", ip: ator.ip });
  return { uri: totp(segredo, ator.login).toString(), segredo };
}

/**
 * Confere o código. Se a pessoa estava configurando, o segredo pendente passa a valer.
 * Um código já usado não vale de novo. Os erros contam por PESSOA (todas as sessões): a
 * tentativa é reservada antes da conferência e 5 erros bloqueiam por 15 minutos e
 * encerram a sessão. Assim nem rajada nem entrar de novo com a senha dão mais chances.
 */
export async function confirmarSegundoFator(db: Banco, ator: Ator | null, dados: unknown): Promise<Ator> {
  if (!ator?.sessaoId) {
    await auditarSemQuem(db, { usuarioId: null, acao: "segundo_fator.confirmar", resultado: "recusado", detalhes: { motivo: "sem_sessao" } });
    throw new ErroDeRegra("nao_autenticado", "Entre com seu usuário para continuar.");
  }
  const parse = z.object({ codigo: z.string().trim().regex(/^[0-9]{6}$/) }).safeParse(dados);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", "Digite os 6 números do aplicativo autenticador.");
  if (ator.segundoFator === "ok") return ator;
  const sessaoId = ator.sessaoId;
  const mensagemBloqueio = `Muitos códigos errados. Espere ${SEGUNDO_FATOR_BLOQUEIO_MIN} minutos e entre de novo com sua senha.`;

  // Contagem presa no limite sem bloqueio marcado (pedido que caiu no meio): bloqueia agora.
  await sql`
    UPDATE usuario SET totp_erros = 0, totp_bloqueado_ate = now() + make_interval(mins => ${SEGUNDO_FATOR_BLOQUEIO_MIN})
    WHERE id = ${ator.usuarioId} AND totp_erros >= ${SEGUNDO_FATOR_MAX_ERROS}
      AND (totp_bloqueado_ate IS NULL OR totp_bloqueado_ate <= now())`.execute(db);
  const reserva = await sql<{ totp_segredo: string | null; totp_pendente: string | null; totp_ultimo_passo: string | null }>`
    UPDATE usuario SET totp_erros = totp_erros + 1
    WHERE id = ${ator.usuarioId} AND totp_erros < ${SEGUNDO_FATOR_MAX_ERROS}
      AND (totp_bloqueado_ate IS NULL OR totp_bloqueado_ate <= now())
    RETURNING totp_segredo, totp_pendente, totp_ultimo_passo`.execute(db);
  const u = reserva.rows[0];
  if (!u) {
    await db.updateTable("sessao").set({ revogada_em: new Date() }).where("id", "=", sessaoId).where("revogada_em", "is", null).execute();
    // A recusa repetida (bloqueado) fica uma vez por janela de 10 minutos por pessoa (a auditoria não cresce sem fim).
    await auditarUmaVezNaJanela(db, `2f-recusa:${ator.usuarioId}:bloqueado`, { usuarioId: ator.usuarioId, acao: "segundo_fator.confirmar", resultado: "recusado", detalhes: { motivo: "bloqueado" }, ip: ator.ip });
    throw new ErroDeRegra("bloqueado", mensagemBloqueio);
  }
  const devolverATentativa = () =>
    db.updateTable("usuario").set((eb) => ({ totp_erros: eb("totp_erros", "-", 1) })).where("id", "=", ator.usuarioId).where("totp_erros", ">", 0).execute();
  const guardado = u.totp_segredo ?? u.totp_pendente;
  if (!guardado) {
    await devolverATentativa();
    throw new ErroDeRegra("dados_invalidos", "Configure o segundo fator primeiro.");
  }
  // O teto do dia (M5), reservado também antes de conferir: passou dele, a tentativa não é conferida.
  const doDia = await reservarNaEntrada(db, [{ rotulo: "dia", chave: chaveDoSegundoFatorDoDia(ator.usuarioId), maximo: SEGUNDO_FATOR_MAX_ERROS_POR_DIA, janela: "dia" }]);
  if (doDia.recusada) {
    await devolverATentativa();
    await db.updateTable("sessao").set({ revogada_em: new Date() }).where("id", "=", sessaoId).where("revogada_em", "is", null).execute();
    await auditarUmaVezNaJanela(db, `2f-recusa:${ator.usuarioId}:teto_do_dia`, { usuarioId: ator.usuarioId, acao: "segundo_fator.confirmar", resultado: "recusado", detalhes: { motivo: "teto_do_dia" }, ip: ator.ip });
    throw new ErroDeRegra("bloqueado", MENSAGEM_DO_TETO_DO_DIA);
  }
  const configurando = !u.totp_segredo;

  const t = totp(decifrar(guardado), ator.login);
  const delta = t.validate({ token: parse.data.codigo, window: 1 });
  const passo = delta === null ? null : TOTP.counter() + delta;
  const repetido = passo !== null && u.totp_ultimo_passo !== null && passo <= Number(u.totp_ultimo_passo);

  if (passo === null || repetido) {
    const bloqueio = await sql<{ id: number }>`
      UPDATE usuario SET totp_erros = 0, totp_bloqueado_ate = now() + make_interval(mins => ${SEGUNDO_FATOR_BLOQUEIO_MIN})
      WHERE id = ${ator.usuarioId} AND totp_erros >= ${SEGUNDO_FATOR_MAX_ERROS}
      RETURNING id`.execute(db);
    const bloqueou = bloqueio.rows.length > 0;
    // Encerra só as sessões que ainda não passaram pelo segundo fator: quem só tem a senha
    // não consegue derrubar o administrador que já está dentro.
    // O erro que chegou ao teto do dia também tranca (até amanhã ou até um sócio zerar o segundo fator).
    const tetoDoDia = (doDia.feitas[0]?.contagem ?? 0) >= SEGUNDO_FATOR_MAX_ERROS_POR_DIA;
    if (bloqueou || tetoDoDia) await db.updateTable("sessao").set({ revogada_em: new Date() }).where("usuario_id", "=", ator.usuarioId).where("revogada_em", "is", null).where("segundo_fator_ok", "=", false).execute();
    await auditar(db, {
      usuarioId: ator.usuarioId,
      acao: "segundo_fator.confirmar",
      resultado: "falhou",
      detalhes: { motivo: repetido ? "codigo_repetido" : "codigo_errado", bloqueou, ...(tetoDoDia ? { tetoDoDia } : {}) },
      ip: ator.ip,
    });
    // Quem erra o código já acertou a senha: os sócios ficam sabendo de cada bloqueio (agrupado enquanto não visto).
    if (tetoDoDia) await avisarBloqueioDoSegundoFator(db, ator.usuarioId, "teto_do_dia", { minutos: SEGUNDO_FATOR_BLOQUEIO_MIN, erros: SEGUNDO_FATOR_MAX_ERROS_POR_DIA });
    else if (bloqueou) await avisarBloqueioDoSegundoFator(db, ator.usuarioId, "bloqueio", { minutos: SEGUNDO_FATOR_BLOQUEIO_MIN, erros: SEGUNDO_FATOR_MAX_ERROS });
    if (tetoDoDia) throw new ErroDeRegra("bloqueado", MENSAGEM_DO_TETO_DO_DIA);
    if (bloqueou) throw new ErroDeRegra("bloqueado", mensagemBloqueio);
    throw new ErroDeRegra("dados_invalidos", "Código errado ou já usado. Espere o próximo código e tente de novo.");
  }

  await db.transaction().execute(async (trx) => {
    // O "passo" só avança (dois pedidos com o mesmo código não passam os dois) e nada vale
    // se a pessoa foi bloqueada no meio do caminho.
    const r = await trx
      .updateTable("usuario")
      .set({
        totp_ultimo_passo: passo,
        totp_erros: 0,
        ...(configurando ? { totp_segredo: guardado, totp_pendente: null } : {}),
      })
      .where("id", "=", ator.usuarioId)
      .where((eb) => eb.or([eb("totp_ultimo_passo", "is", null), eb("totp_ultimo_passo", "<", String(passo))]))
      .where((eb) => eb.or([eb("totp_bloqueado_ate", "is", null), eb("totp_bloqueado_ate", "<=", new Date())]))
      .executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new ErroDeRegra("dados_invalidos", "Código já usado. Espere o próximo código.");
    const s = await trx.updateTable("sessao").set({ segundo_fator_ok: true }).where("id", "=", sessaoId).where("revogada_em", "is", null).executeTakeFirst();
    if (s.numUpdatedRows === 0n) throw new ErroDeRegra("nao_autenticado", "Sua sessão foi encerrada. Entre de novo com sua senha.");
    await auditar(trx, {
      usuarioId: ator.usuarioId,
      acao: configurando ? "segundo_fator.configurar" : "segundo_fator.confirmar",
      resultado: "permitido",
      ip: ator.ip,
    });
  });
  // Código certo: esta tentativa não conta no teto do dia (os erros de antes, sim).
  await doDia.devolver();
  return { ...ator, segundoFator: "ok", segundoFatorConfigurado: true };
}

/**
 * Outro gestor apaga o segundo fator de alguém (celular perdido). Encerra as sessões dele: até configurar de novo, a
 * pessoa não entra. Por isso, de quem é sócio investidor, segue a H2 da decisão 0011 (3ª rodada da revisão do PR 357):
 * só outro sócio investidor, fora da quarentena, ou o programador zera; a conta "fantoche" em quarentena, não. O
 * programador voltou a zerar com a resposta do responsável de 19/12/2026 ("Programador pode conseguir excluir qualquer
 * um, inclusive em casos de perda de celular ou senha"), sem quarentena e sempre com o aviso. Dentro da trava única das
 * mudanças de cargo (H4, com H3: quem age ainda vale), com a pessoa travada e os cargos dela relidos; o aviso urgente vai
 * aos sócios investidores na mesma transação (feito) ou depois (recusado, agrupado).
 */
export async function reiniciarSegundoFator(db: Banco, ator: Ator | null, usuarioId: number): Promise<void> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario", id: usuarioId });
  const cargosAlvo = (await cargosVigentes(db, usuarioId)).map((c) => c.cargo);
  if (usuarioId === quem.usuarioId || !podeAtribuir(quem.cargoAtivo, cargosAlvo)) {
    await auditar(db, { usuarioId: quem.usuarioId, acao: "segundo_fator.reiniciar", resultado: "recusado", alvoTipo: "usuario", alvoId: usuarioId, ip: quem.ip });
    throw new ErroDeRegra("sem_permissao", usuarioId === quem.usuarioId ? "Peça a outro administrador." : "Seu cargo não pode mexer nesse usuário.");
  }
  try {
    await db.transaction().execute(async (trx) => {
      await travarMudancaDeCargo(trx, quem, "reiniciar_segundo_fator", usuarioId);
      const existe = await sql`SELECT id FROM usuario WHERE id = ${usuarioId} FOR UPDATE`.execute(trx);
      if (existe.rows.length === 0) throw new ErroDeRegra("nao_encontrado", "Usuário não encontrado.");
      // Os cargos de agora (com a trava): quem ganhou um cargo no meio do caminho, ou virou sócio investidor, é conferido de novo.
      const agora = (await cargosVigentes(trx, usuarioId)).map((c) => c.cargo);
      if (!podeAtribuir(quem.cargoAtivo, agora)) throw new ErroDeRegra("conflito", "Os cargos dessa pessoa mudaram agora há pouco. Atualize a tela e tente de novo.");
      const ehSocio = agora.includes("dono");
      await conferirQuarentenaSobreProtegido(trx, quem, "reiniciar_segundo_fator", usuarioId, agora);
      await conferirSocioInvestidor(trx, quem, "reiniciar_segundo_fator", usuarioId, ehSocio, false);
      await trx
        .updateTable("usuario")
        .set({ totp_segredo: null, totp_pendente: null, totp_ultimo_passo: null, totp_erros: 0, totp_bloqueado_ate: null })
        .where("id", "=", usuarioId)
        .execute();
      // O teto do dia (M5) também volta a zero: um sócio conferiu e zerou.
      await zerarChaves(trx, [chaveDoSegundoFatorDoDia(usuarioId)]);
      await trx.updateTable("sessao").set({ revogada_em: new Date() }).where("usuario_id", "=", usuarioId).where("revogada_em", "is", null).execute();
      await auditar(trx, { usuarioId: quem.usuarioId, acao: "segundo_fator.reiniciar", resultado: "permitido", alvoTipo: "usuario", alvoId: usuarioId, ip: quem.ip });
      // H7 (2ª rodada da revisão do PR 366): zerar o segundo fator de um sócio (investidor ou gerente) ou de um Programador
      // avisa todos os sócios investidores e a pessoa (antes, só o do sócio investidor).
      if (avisaAoMexerNoAcesso(agora)) await avisarSociosInvestidores(trx, quem, { operacao: "reiniciar_segundo_fator", alvoId: usuarioId });
    });
  } catch (e) {
    await registrarSeRecusa(db, quem, e, "segundo_fator.reiniciar");
    throw e;
  }
}

/**
 * Confere o código do aplicativo autenticador de uma pessoa que NÃO está numa sessão dela: quem tem segundo fator e se
 * identifica no aparelho do caixa para o desconto de funcionário (decisão 0062) ou, o financeiro, para a conta de
 * funcionário (decisão 0041, item 9). A senha sozinha nunca basta para quem
 * tem cargo com segundo fator (decisão 0041, item 6): com o código, é o mesmo que ele faz para entrar. As mesmas regras de
 * confirmarSegundoFator: só o segredo já configurado (nunca o pendente); os erros contam por PESSOA, com a tentativa
 * reservada antes da conferência, e 5 erros bloqueiam por 15 minutos; um código já usado (aqui ou ao entrar) não vale de
 * novo. Não mexe em sessão nenhuma. Na auditoria, o resultado (nunca o código).
 */
export async function conferirCodigoDoAutenticador(
  db: Banco,
  usuarioId: number,
  codigo: unknown,
  /** `quem`: quem digita o código ali, para a frase de "falta o código" (sem ele, todos os cargos com segundo fator). */
  registro: { contexto: Record<string, unknown>; ip: string | null; pedidoPor: number; quem?: string },
): Promise<void> {
  const parse = z.string().trim().regex(/^[0-9]{6}$/).safeParse(codigo);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", `Quem entra com o código do celular (${registro.quem ?? QUEM_TEM_SEGUNDO_FATOR}): digite também os 6 números do aplicativo autenticador.`);
  const audit = (resultado: "permitido" | "falhou" | "recusado", detalhes: Record<string, unknown>) =>
    auditar(db, { usuarioId, acao: "segundo_fator.confirmar", resultado, detalhes: { ...registro.contexto, pedidoPor: registro.pedidoPor, ...detalhes }, ip: registro.ip });
  const mensagemBloqueio = `Muitos códigos errados. Espere ${SEGUNDO_FATOR_BLOQUEIO_MIN} minutos e tente de novo.`;

  await sql`
    UPDATE usuario SET totp_erros = 0, totp_bloqueado_ate = now() + make_interval(mins => ${SEGUNDO_FATOR_BLOQUEIO_MIN})
    WHERE id = ${usuarioId} AND totp_erros >= ${SEGUNDO_FATOR_MAX_ERROS}
      AND (totp_bloqueado_ate IS NULL OR totp_bloqueado_ate <= now())`.execute(db);
  const reserva = await sql<{ totp_segredo: string | null; totp_ultimo_passo: string | null; login: string }>`
    UPDATE usuario SET totp_erros = totp_erros + 1
    WHERE id = ${usuarioId} AND totp_erros < ${SEGUNDO_FATOR_MAX_ERROS}
      AND (totp_bloqueado_ate IS NULL OR totp_bloqueado_ate <= now())
    RETURNING totp_segredo, totp_ultimo_passo, login`.execute(db);
  const u = reserva.rows[0];
  if (!u) {
    await audit("recusado", { motivo: "bloqueado" });
    throw new ErroDeRegra("bloqueado", mensagemBloqueio);
  }
  if (!u.totp_segredo) {
    await db.updateTable("usuario").set((eb) => ({ totp_erros: eb("totp_erros", "-", 1) })).where("id", "=", usuarioId).where("totp_erros", ">", 0).execute();
    await audit("recusado", { motivo: "sem_segundo_fator" });
    throw new ErroDeRegra("sem_permissao", "Configure primeiro o segundo fator (entrando na gestão com o seu usuário).");
  }
  // O mesmo teto do dia da entrada (M5): por pessoa, somando os dois caminhos.
  const doDia = await reservarNaEntrada(db, [{ rotulo: "dia", chave: chaveDoSegundoFatorDoDia(usuarioId), maximo: SEGUNDO_FATOR_MAX_ERROS_POR_DIA, janela: "dia" }]);
  if (doDia.recusada) {
    await db.updateTable("usuario").set((eb) => ({ totp_erros: eb("totp_erros", "-", 1) })).where("id", "=", usuarioId).where("totp_erros", ">", 0).execute();
    await auditarUmaVezNaJanela(db, `2f-recusa:${usuarioId}:teto_do_dia`, { usuarioId, acao: "segundo_fator.confirmar", resultado: "recusado", detalhes: { ...registro.contexto, pedidoPor: registro.pedidoPor, motivo: "teto_do_dia" }, ip: registro.ip });
    throw new ErroDeRegra("bloqueado", MENSAGEM_DO_TETO_DO_DIA);
  }
  const delta = totp(decifrar(u.totp_segredo), u.login).validate({ token: parse.data, window: 1 });
  const passo = delta === null ? null : TOTP.counter() + delta;
  const repetido = passo !== null && u.totp_ultimo_passo !== null && passo <= Number(u.totp_ultimo_passo);
  if (passo === null || repetido) {
    const bloqueio = await sql<{ id: number }>`
      UPDATE usuario SET totp_erros = 0, totp_bloqueado_ate = now() + make_interval(mins => ${SEGUNDO_FATOR_BLOQUEIO_MIN})
      WHERE id = ${usuarioId} AND totp_erros >= ${SEGUNDO_FATOR_MAX_ERROS}
      RETURNING id`.execute(db);
    const bloqueou = bloqueio.rows.length > 0;
    const tetoDoDia = (doDia.feitas[0]?.contagem ?? 0) >= SEGUNDO_FATOR_MAX_ERROS_POR_DIA;
    await audit("falhou", { motivo: repetido ? "codigo_repetido" : "codigo_errado", bloqueou, ...(tetoDoDia ? { tetoDoDia } : {}) });
    if (tetoDoDia) await avisarBloqueioDoSegundoFator(db, usuarioId, "teto_do_dia", { minutos: SEGUNDO_FATOR_BLOQUEIO_MIN, erros: SEGUNDO_FATOR_MAX_ERROS_POR_DIA });
    else if (bloqueou) await avisarBloqueioDoSegundoFator(db, usuarioId, "bloqueio", { minutos: SEGUNDO_FATOR_BLOQUEIO_MIN, erros: SEGUNDO_FATOR_MAX_ERROS });
    if (tetoDoDia) throw new ErroDeRegra("bloqueado", MENSAGEM_DO_TETO_DO_DIA);
    if (bloqueou) throw new ErroDeRegra("bloqueado", mensagemBloqueio);
    throw new ErroDeRegra("sem_permissao", "Código do autenticador errado ou já usado. Espere o próximo código e tente de novo.");
  }
  // O "passo" só avança: o mesmo código não serve duas vezes (nem aqui, nem para entrar).
  const r = await db
    .updateTable("usuario")
    .set({ totp_ultimo_passo: passo, totp_erros: 0 })
    .where("id", "=", usuarioId)
    .where((eb) => eb.or([eb("totp_ultimo_passo", "is", null), eb("totp_ultimo_passo", "<", String(passo))]))
    .where((eb) => eb.or([eb("totp_bloqueado_ate", "is", null), eb("totp_bloqueado_ate", "<=", new Date())]))
    .executeTakeFirst();
  if (r.numUpdatedRows === 0n) throw new ErroDeRegra("sem_permissao", "Código do autenticador já usado. Espere o próximo código.");
  await doDia.devolver();
  await audit("permitido", {});
}
