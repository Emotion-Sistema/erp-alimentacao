/**
 * Aviso no celular da EQUIPE (E29 parte 4, decisão 0073; RC-18 "aviso no aparelho, mesmo com a tela em outro lugar"): o
 * motoboy liga, no celular dele, o aviso de "saída nova", que chega mesmo com a tela apagada ou o aplicativo fechado (Web
 * Push, o MESMO par de chaves e a mesma lista de servidores de push da loja online, decisão 0071). O envio é do worker
 * (`equipe-avisos-envio.ts`).
 *
 * - Só com o toque em "Avisar neste celular" (a permissão do navegador só é pedida no toque). A inscrição fica ligada à
 *   SESSÃO de quem ligou: "Sair", sessão vencida ou revogada param os avisos (o worker confere a cada envio e encerra).
 * - Um aparelho, uma inscrição ativa: se outra pessoa liga no mesmo aparelho, a anterior termina ("outra_inscricao").
 * - O que vai no aviso: só "Saída nova: N entregas" (aparece na tela bloqueada: nada de nome de cliente nem endereço).
 * - A gestão nunca lê o endereço nem as chaves do aparelho (só o resumo do endereço, para achar a do mesmo aparelho).
 * Permissão: `entregas.proprias` (o motoboy e o programador), a mesma do aplicativo do motoboy.
 */
import { createHash } from "node:crypto";
import { sql, type Banco } from "@erp/banco";
import { ErroDeRegra } from "./erros";
import { chavePublicaDoWebPush, lerInscricao } from "./loja-avisos";
import { exigir, type Ator } from "./sessao";

/** Os tipos de aviso da central (E05) que também vão ao celular de quem ligou (hoje, só a saída nova do motoboy). */
export const AVISOS_NO_CELULAR_DA_EQUIPE = ["entrega.saida_nova"] as const;

export const resumoDoAparelhoDaEquipe = (endpoint: string) => createHash("sha256").update(`equipe-aviso:${endpoint}`, "utf8").digest();

const ENDERECO_INVALIDO = "Não deu para ligar os avisos neste celular.";

async function doMotoboy(db: Banco, ator: Ator | null) {
  const quem = await exigir(db, ator, "entregas.proprias", { tipo: "aviso_no_celular" });
  if (!quem.sessaoId) throw new ErroDeRegra("nao_autenticado", "Entre com seu usuário para continuar.");
  return { ...quem, sessaoId: quem.sessaoId };
}

/**
 * A chave pública do servidor (vai ao navegador) e se ESTE aparelho (pelo endereço da inscrição do navegador, quando ele
 * já tem uma) está ligado para esta sessão. Sem a chave no servidor: `chave` nula (o cartão diz que os avisos no celular
 * estão desligados).
 */
export async function avisosNoCelularDaEquipe(db: Banco, ator: Ator | null, endpoint?: unknown): Promise<{ chave: string | null; ligado: boolean }> {
  const quem = await doMotoboy(db, ator);
  const chave = chavePublicaDoWebPush();
  if (typeof endpoint !== "string" || !endpoint || endpoint.length > 1024) return { chave, ligado: false };
  const r = await sql<{ id: number }>`
    SELECT id FROM equipe_aviso_inscricao
    WHERE endpoint_resumo = ${resumoDoAparelhoDaEquipe(endpoint)} AND fim_em IS NULL AND sessao_id = ${quem.sessaoId} AND usuario_id = ${quem.usuarioId}`.execute(db);
  return { chave, ligado: r.rows.length > 0 };
}

/** "Avisar neste celular": grava a inscrição do navegador ligada à sessão. O mesmo aparelho de novo: a mesma inscrição. */
export async function ligarAvisosNoCelular(db: Banco, ator: Ator | null, dados: unknown): Promise<{ ligado: true }> {
  const quem = await doMotoboy(db, ator);
  if (!chavePublicaDoWebPush()) throw new ErroDeRegra("conflito", "Os avisos no celular estão desligados neste servidor.");
  let inscricao: { endpoint: string; p256dh: string; auth: string };
  try {
    inscricao = lerInscricao(dados);
  } catch {
    throw new ErroDeRegra("dados_invalidos", ENDERECO_INVALIDO);
  }
  const resumo = resumoDoAparelhoDaEquipe(inscricao.endpoint);
  await db.transaction().execute(async (trx) => {
    // O mesmo aparelho ao mesmo tempo (dois toques): um de cada vez.
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`equipe-aviso:${resumo.toString("hex")}`}))`.execute(trx);
    const ativa = (await sql<{ id: number; sessao_id: string }>`SELECT id, sessao_id FROM equipe_aviso_inscricao WHERE endpoint_resumo = ${resumo} AND fim_em IS NULL`.execute(trx)).rows[0];
    if (ativa && ativa.sessao_id === quem.sessaoId) return;
    if (ativa) await sql`UPDATE equipe_aviso_inscricao SET fim_em = clock_timestamp(), fim_motivo = 'outra_inscricao' WHERE id = ${ativa.id} AND fim_em IS NULL`.execute(trx);
    await sql`
      INSERT INTO equipe_aviso_inscricao (usuario_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo)
      VALUES (${quem.usuarioId}, ${quem.sessaoId}, ${inscricao.endpoint}, ${inscricao.p256dh}, ${inscricao.auth}, ${resumo})`.execute(trx);
  });
  return { ligado: true };
}

/** "Parar os avisos": só este aparelho (o endereço da inscrição do navegador), só a da própria pessoa. */
export async function pararAvisosNoCelular(db: Banco, ator: Ator | null, dados: unknown): Promise<{ ligado: false }> {
  const quem = await doMotoboy(db, ator);
  const endpoint = (dados as { endpoint?: unknown } | null)?.endpoint;
  if (typeof endpoint !== "string" || !endpoint || endpoint.length > 1024) throw new ErroDeRegra("dados_invalidos", ENDERECO_INVALIDO);
  await sql`
    UPDATE equipe_aviso_inscricao SET fim_em = clock_timestamp(), fim_motivo = 'parou'
    WHERE endpoint_resumo = ${resumoDoAparelhoDaEquipe(endpoint)} AND fim_em IS NULL AND usuario_id = ${quem.usuarioId}`.execute(db);
  return { ligado: false };
}
