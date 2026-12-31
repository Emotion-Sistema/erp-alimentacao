/**
 * As campanhas do Clube E-MOTION por notificação (parte 6b da decisão 0072; migração 0108; H129 a H139). Mandar mensagem a
 * clientes pede a confirmação específica do responsável (CLAUDE.md): NADA sai sozinho.
 * - **Chave geral** "Campanhas do Clube" (`clube_chave`, só de inserção): nasce desligada; só `clube.enviar_campanhas`
 *   (sócios e programador) liga ou desliga, com motivo opcional e auditoria. Desligada, o banco recusa o envio e o worker
 *   cancela o que ainda não saiu.
 * - **Envio**: só pelo toque de um sócio em "Enviar agora" (depois da prévia, com o número de clientes que ele viu). O banco
 *   (`clube_campanha_enviar`) confere tudo de novo e grava um aviso por aparelho, o disparo e a campanha como enviada. O
 *   agendamento não envia sozinho (H130).
 * - **Quem recebe**: só membros ativos com as ofertas aceitas e um aparelho em que tocaram "Receber ofertas neste celular"
 *   (a inscrição desta parte, na sessão da conta), no público escolhido (todos, aniversariantes do mês, sem pedir há 30 dias),
 *   sem quem passou do limite por pessoa (H132). Nunca alergias nem outro dado de saúde. A gestão vê só números.
 * - **Descadastro em um toque** (H134): cada aviso leva um código; "Não quero mais ofertas" na notificação desliga as ofertas
 *   da conta e todos os aparelhos dela (`clube_ofertas_descadastrar`).
 * - **O aviso antes de vencer os pontos** (H39): pronto e TRAVADO no banco até a resposta do jurídico (pergunta 15).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { contaDaSessao, sessaoTerminouNoMeio, traduzirSessaoTerminada } from "./cliente-conta";
import {
  AVISO_DE_VENCIMENTO_ESPERA_O_JURIDICO,
  CAMPANHAS_DESLIGADAS,
  JURIDICO_RESPONDEU_A_PERGUNTA_15,
  OFERTAS_SEM_CHAVES,
  OFERTAS_SEM_CHAVES_S,
  PROCESSO_DAS_OFERTAS,
  OFERTAS_APARELHOS_DEMAIS,
  OFERTAS_SO_PARA_QUEM_ACEITOU,
  type ChavesNaGestao,
  type DisparoDaCampanha,
  type PreviaDaCampanha,
} from "./clube-campanhas-comum";
import { ErroDeRegra } from "./erros";
import { lerInscricao, resumoDoEndpoint } from "./loja-avisos";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

export * from "./clube-campanhas-comum";

const id = (mensagem: string) => z.number({ error: mensagem }).int(mensagem).positive(mensagem).max(2_147_483_647, mensagem);

const motivo = z
  .string({ error: "Motivo inválido." })
  .trim()
  .transform((v) => v.replace(/\s+/g, " "))
  .pipe(z.string().max(120, "Motivo: no máximo 120 letras.").refine((v) => !/\p{Cc}/u.test(v), "Motivo: caractere inválido."))
  .optional()
  .transform((v) => (v && v.length >= 2 ? v : undefined));

// ---------------------------------------------------------------- gestão: as chaves

/** A última posição de cada chave (sem linha: desligada), com quem mudou e quando. */
export async function chavesNaGestao(db: Banco): Promise<ChavesNaGestao> {
  const linhas = (
    await sql<{ chave: string; ligada: boolean; por: string; em: Date }>`
      SELECT DISTINCT ON (c.chave) c.chave, c.ligada, u.nome AS por, c.em FROM clube_chave c JOIN usuario u ON u.id = c.por ORDER BY c.chave, c.id DESC`.execute(db)
  ).rows;
  const de = (k: string) => linhas.find((l) => l.chave === k);
  const c = de("campanhas");
  const v = de("aviso_vencimento");
  return {
    campanhas: { ligada: c?.ligada ?? false, por: c?.por ?? null, em: c ? new Date(c.em).toISOString() : null },
    avisoVencimento: { ligada: v?.ligada ?? false, liberada: JURIDICO_RESPONDEU_A_PERGUNTA_15, por: v?.por ?? null, em: v ? new Date(v.em).toISOString() : null },
  };
}

const esquemaChave = z
  .object({ chave: z.enum(["campanhas", "aviso_vencimento"], { error: "Chave desconhecida." }), ligada: z.boolean({ error: "Diga se liga ou desliga." }), motivo }, { error: "Pedido em formato inválido." })
  .strict();

/**
 * Liga ou desliga uma chave do Clube (só `clube.enviar_campanhas`: sócios e programador). Cada mudança é uma linha nova
 * (quem, quando, motivo) e vai para a auditoria; repetir o estado de agora não grava nada. O aviso antes de vencer não liga
 * até a resposta do jurídico (aqui e no banco).
 */
export async function mudarChaveDoClube(db: Banco, ator: Ator | null, dados: unknown): Promise<ChavesNaGestao> {
  const quem = await exigir(db, ator, "clube.enviar_campanhas", { tipo: "clube_chave" });
  const d = validar(esquemaChave, dados);
  if (d.chave === "aviso_vencimento" && d.ligada && !JURIDICO_RESPONDEU_A_PERGUNTA_15) throw new ErroDeRegra("conflito", AVISO_DE_VENCIMENTO_ESPERA_O_JURIDICO);
  await db.transaction().execute(async (trx) => {
    // A mesma trava do envio: desligar no meio de um envio espera ele terminar (o worker cancela o que não saiu).
    await sql`SELECT pg_advisory_xact_lock(hashtext('clube:campanhas'))`.execute(trx);
    const agora = (await sql<{ l: boolean }>`SELECT clube_chave_ligada(${d.chave}) AS l`.execute(trx)).rows[0]!.l;
    if (agora === d.ligada) return;
    await sql`INSERT INTO clube_chave (chave, ligada, por, motivo) VALUES (${d.chave}, ${d.ligada}, ${quem.usuarioId}, ${d.motivo ?? null})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "clube.enviar_campanhas",
      resultado: "permitido",
      alvoTipo: "clube_chave",
      alvoId: d.chave,
      detalhes: { operacao: d.ligada ? "ligar" : "desligar", motivo: d.motivo ?? null },
      ip: quem.ip,
    });
  });
  return chavesNaGestao(db);
}

// ---------------------------------------------------------------- gestão: prévia e envio

const esquemaPrevia = z.object({ id: id("Campanha não encontrada.") }, { error: "Pedido em formato inválido." }).strict();
const esquemaEnviar = z
  .object(
    {
      id: id("Campanha não encontrada."),
      /** Quantos clientes a prévia mostrou: o envio só sai se ainda for esse número (o sócio confirmou para N). */
      confirmo: z.number({ error: "Confirme o envio." }).int("Confirme o envio.").min(0, "Confirme o envio.").max(10_000_000, "Confirme o envio."),
      /** O resumo do conteúdo que a prévia mostrou: o envio só sai se o título, o texto e o público ainda forem os mesmos (B7). */
      resumo: z.string({ error: "Veja a prévia antes de enviar." }).regex(/^[0-9a-f]{64}$/, "Veja a prévia antes de enviar."),
    },
    { error: "Pedido em formato inválido." },
  )
  .strict();

/** A prévia de uma campanha agendada: quantos clientes (e aparelhos) recebem agora, e quantos ficam de fora pelo limite. */
export async function previaDaCampanha(db: Banco, ator: Ator | null, dados: unknown): Promise<PreviaDaCampanha & { chaveLigada: boolean; resumo: string }> {
  await exigir(db, ator, "clube.enviar_campanhas", { tipo: "clube_campanha" });
  const d = validar(esquemaPrevia, dados);
  const c = (await sql<{ situacao: string }>`SELECT situacao FROM clube_campanha WHERE id = ${d.id}`.execute(db)).rows[0];
  if (!c) throw new ErroDeRegra("nao_encontrado", "Campanha não encontrada.");
  const p = (await sql<PreviaDaCampanha & { resumo: string }>`SELECT destinatarios, aparelhos, pulados, resumo FROM clube_campanha_previa(${d.id})`.execute(db)).rows[0]!;
  const chaveLigada = (await sql<{ l: boolean }>`SELECT clube_chave_ligada('campanhas') AS l`.execute(db)).rows[0]!.l;
  return { ...p, chaveLigada };
}

const RECUSAS_DO_ENVIO: Readonly<Record<string, string>> = {
  campanha_nao_encontrada: "Campanha não encontrada.",
  campanha_nao_agendada: "Só a campanha agendada pode ser enviada (esta já foi enviada ou cancelada).",
  campanhas_desligadas: CAMPANHAS_DESLIGADAS,
  clube_desligado: "O Clube está desligado: ligue o Clube antes de enviar campanhas.",
  casa_fechada: "Campanha só sai com a casa aberta. Envie no horário da casa.",
  limite_da_semana: "O limite de campanhas desta semana já foi atingido. Envie na semana que vem ou mude o limite.",
  conteudo_mudou: "A campanha mudou depois da prévia. Veja a prévia de novo e confirme.",
};
const publicoMudou = (n: number) => `O público mudou: agora são ${n} ${n === 1 ? "cliente" : "clientes"}. Confira a prévia e confirme de novo.`;

/**
 * "Enviar agora" (só `clube.enviar_campanhas`): o sócio viu a prévia com N clientes e confirmou para N. Se o público mudou
 * nesse meio tempo, recusa com o número novo (nada enviado). O banco confere a chave geral, o Clube, a casa aberta e o limite
 * da semana, e grava tudo numa transação; o worker manda os avisos logo depois. Vai para a auditoria (só números).
 */
export async function enviarCampanha(db: Banco, ator: Ator | null, dados: unknown): Promise<DisparoDaCampanha> {
  const quem = await exigir(db, ator, "clube.enviar_campanhas", { tipo: "clube_campanha" });
  const d = validar(esquemaEnviar, dados);
  try {
    await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext('clube:campanhas'))`.execute(trx);
      const c = (await sql<{ situacao: string }>`SELECT situacao FROM clube_campanha WHERE id = ${d.id}`.execute(trx)).rows[0];
      if (!c) throw new ErroDeRegra("nao_encontrado", "Campanha não encontrada.");
      if (c.situacao !== "agendada") throw new ErroDeRegra("conflito", RECUSAS_DO_ENVIO.campanha_nao_agendada!);
      // Sem as chaves do Web Push no worker (ou com ele parado), nada é gravado (M1).
      const pronto = (await sql<{ ok: boolean }>`
        SELECT EXISTS (SELECT 1 FROM processo_batimento WHERE processo = ${PROCESSO_DAS_OFERTAS} AND batida_em > clock_timestamp() - make_interval(secs => ${OFERTAS_SEM_CHAVES_S})) AS ok`.execute(trx)).rows[0]!.ok;
      if (!pronto) throw new ErroDeRegra("conflito", OFERTAS_SEM_CHAVES);
      const agora = (await sql<PreviaDaCampanha & { resumo: string }>`SELECT destinatarios, aparelhos, pulados, resumo FROM clube_campanha_previa(${d.id})`.execute(trx)).rows[0]!;
      if (agora.resumo !== d.resumo) throw new ErroDeRegra("conflito", RECUSAS_DO_ENVIO.conteudo_mudou!);
      if (agora.destinatarios !== d.confirmo) throw new ErroDeRegra("conflito", publicoMudou(agora.destinatarios));
      const r = (await sql<PreviaDaCampanha>`SELECT destinatarios, aparelhos, pulados FROM clube_campanha_enviar(${d.id}, ${quem.usuarioId}, ${d.confirmo}, ${d.resumo})`.execute(trx)).rows[0]!;
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "clube.enviar_campanhas",
        resultado: "permitido",
        alvoTipo: "clube_campanha",
        alvoId: d.id,
        detalhes: { operacao: "enviar", destinatarios: r.destinatarios, aparelhos: r.aparelhos, pulados: r.pulados },
        ip: quem.ip,
      });
    });
  } catch (e) {
    const x = e as { code?: string; hint?: string };
    if (x && x.code === "23514" && typeof x.hint === "string" && RECUSAS_DO_ENVIO[x.hint]) throw new ErroDeRegra("conflito", RECUSAS_DO_ENVIO[x.hint]!);
    if (x && x.code === "23514" && x.hint === "publico_mudou") throw new ErroDeRegra("conflito", "O público mudou. Confira a prévia e confirme de novo.");
    if (x && x.code === "42501" && x.hint === "sem_permissao") throw new ErroDeRegra("sem_permissao", "Só os sócios e o programador enviam campanhas.");
    throw e;
  }
  return (await disparosDasCampanhas(db, [d.id])).get(d.id)!;
}

/** Os disparos das campanhas enviadas: quem, quando, quantos, e quantos avisos já saíram ou ainda esperam. */
export async function disparosDasCampanhas(db: Banco, ids?: number[]): Promise<Map<number, DisparoDaCampanha>> {
  const linhas = (
    await sql<{ campanha_id: number; por: string; em: Date; destinatarios: number; aparelhos: number; pulados: number; entregues: number; pendentes: number }>`
      SELECT x.campanha_id, u.nome AS por, x.em, x.destinatarios, x.aparelhos, x.pulados,
        (SELECT count(*)::int FROM clube_aviso_envio e WHERE e.campanha_id = x.campanha_id AND e.situacao = 'enviado') AS entregues,
        (SELECT count(*)::int FROM clube_aviso_envio e WHERE e.campanha_id = x.campanha_id AND e.situacao = 'pendente') AS pendentes
      FROM clube_campanha_disparo x JOIN usuario u ON u.id = x.por
      ${ids ? sql`WHERE x.campanha_id = ANY(${ids}::int[])` : sql``}`.execute(db)
  ).rows;
  return new Map(
    linhas.map((l) => [
      l.campanha_id,
      { por: l.por, em: new Date(l.em).toISOString(), destinatarios: l.destinatarios, aparelhos: l.aparelhos, pulados: l.pulados, entregues: l.entregues, pendentes: l.pendentes },
    ]),
  );
}

// ---------------------------------------------------------------- loja: "Receber ofertas neste celular"

async function contaDoAparelho(db: Banco, segredo: unknown): Promise<{ contaId: number; sessaoId: string }> {
  const c = await contaDaSessao(db, segredo);
  if (!c) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
  return c;
}

/**
 * Liga as ofertas do Clube NESTE aparelho (o toque em "Receber ofertas neste celular"): só membro ativo com as ofertas
 * aceitas, logado (a inscrição leva a sessão: sai com a conta); no máximo 5 aparelhos. O mesmo aparelho de novo recebe a
 * mesma inscrição. Devolve só a `ref`.
 */
export async function ligarOfertasNoAparelho(db: Banco, segredo: unknown, dados: unknown): Promise<{ ref: string }> {
  const c = await contaDoAparelho(db, segredo);
  const insc = lerInscricao(dados);
  const resumo = resumoDoEndpoint(insc.endpoint);
  const recebe = (await sql<{ r: boolean }>`SELECT clube_recebe_ofertas(${c.contaId}) AS r`.execute(db)).rows[0]?.r === true;
  if (!recebe) throw new ErroDeRegra("conflito", OFERTAS_SO_PARA_QUEM_ACEITOU);
  try {
    return await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`clube_ofertas:${c.contaId}`}))`.execute(trx);
      // A inscrição só em nome do cliente desta sessão, com o resumo do próprio endereço (Segurança S8e, B1 da revisão do PR 797).
      await sql`SELECT set_config('erp.loja_sessao', ${segredo as string}, true)`.execute(trx);
      const mesma = (
        await sql<{ ref: string }>`
          SELECT i.ref FROM clube_ofertas_inscricao i
          WHERE i.conta_id = ${c.contaId} AND i.sessao_id = ${c.sessaoId} AND i.endpoint_resumo = ${resumo}
            AND NOT EXISTS (SELECT 1 FROM clube_ofertas_inscricao_fim f WHERE f.inscricao_id = i.id)`.execute(trx)
      ).rows[0];
      if (mesma) return { ref: mesma.ref };
      const r = await sql<{ ref: string }>`
        INSERT INTO clube_ofertas_inscricao (conta_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo)
        VALUES (${c.contaId}, ${c.sessaoId}, ${insc.endpoint}, ${insc.p256dh}, ${insc.auth}, ${resumo}) RETURNING ref`.execute(trx);
      return { ref: r.rows[0]!.ref };
    });
  } catch (e) {
    if (sessaoTerminouNoMeio(e)) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
    const x = e as { code?: string; hint?: string };
    if (x && x.code === "23514" && x.hint === "aparelhos_demais") throw new ErroDeRegra("conflito", OFERTAS_APARELHOS_DEMAIS);
    if (x && x.code === "23514") throw new ErroDeRegra("conflito", OFERTAS_SO_PARA_QUEM_ACEITOU);
    throw e;
  }
}

const esquemaDoAparelho = z.object({ endpoint: z.string({ error: "Inscrição inválida." }).max(1024, "Inscrição inválida.") }, { error: "Inscrição inválida." }).strict();

/** "Parar neste celular": só a inscrição deste aparelho (pelo resumo do endereço) desta conta. Responde igual sem inscrição. */
export async function pararOfertasNoAparelho(db: Banco, segredo: unknown, dados: unknown): Promise<{ ok: true }> {
  const c = await contaDoAparelho(db, segredo);
  const d = validar(esquemaDoAparelho, dados);
  // Com o segredo da sessão nesta transação (Segurança S8e, migração 0227); sessão terminada no meio: "Entre de novo" (L1).
  const parar = async (trx: Banco) => {
    await sql`SELECT set_config('erp.loja_sessao', ${segredo as string}, true)`.execute(trx);
    await sql`
      INSERT INTO clube_ofertas_inscricao_fim (inscricao_id, motivo)
      SELECT i.id, 'cliente' FROM clube_ofertas_inscricao i
      WHERE i.conta_id = ${c.contaId} AND i.endpoint_resumo = ${resumoDoEndpoint(d.endpoint)}
        AND NOT EXISTS (SELECT 1 FROM clube_ofertas_inscricao_fim f WHERE f.inscricao_id = i.id)
      ON CONFLICT DO NOTHING`.execute(trx);
  };
  await db.transaction().execute(parar).catch(traduzirSessaoTerminada);
  return { ok: true };
}

/** As ofertas estão ligadas NESTE aparelho para esta conta? (só sim ou não; compara o resumo do endereço). */
export async function ofertasLigadasNoAparelho(db: Banco, segredo: unknown, dados: unknown): Promise<{ ligadas: boolean }> {
  const c = await contaDoAparelho(db, segredo);
  const d = validar(esquemaDoAparelho, dados);
  const r = await sql<{ x: number }>`
    SELECT 1 AS x FROM clube_ofertas_inscricao i
    WHERE i.conta_id = ${c.contaId} AND i.sessao_id = ${c.sessaoId} AND i.endpoint_resumo = ${resumoDoEndpoint(d.endpoint)}
      AND NOT EXISTS (SELECT 1 FROM clube_ofertas_inscricao_fim f WHERE f.inscricao_id = i.id)
    LIMIT 1`.execute(db);
  return { ligadas: r.rows.length > 0 };
}

const esquemaDescadastro = z.object({ codigo: z.string({ error: "Código inválido." }).max(100, "Código inválido.") }, { error: "Código inválido." }).strict();

/**
 * "Não quero mais ofertas" (o toque na notificação; sem login: o código que veio no aviso é a chave). Desliga as ofertas
 * da conta e todos os aparelhos dela. A resposta é a mesma com código certo, errado ou vencido (não diz nada da conta).
 */
export async function descadastrarOfertas(db: Banco, dados: unknown): Promise<{ ok: true }> {
  const d = validar(esquemaDescadastro, dados);
  await sql`SELECT clube_ofertas_descadastrar(${d.codigo})`.execute(db);
  return { ok: true };
}
