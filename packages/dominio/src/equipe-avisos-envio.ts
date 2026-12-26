// Os tipos da biblioteca (ela não traz): referência direta, porque o worker compila este arquivo sem a pasta inteira.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./web-push.d.ts" />
/**
 * O envio do aviso no celular da EQUIPE (E29 parte 4, decisão 0073): só o WORKER usa (fora do `index.ts`, como o da loja).
 * A cifra e a assinatura são da biblioteca `web-push` (o mesmo par de chaves da loja, decisão 0071); o envio é o mesmo
 * `fetch` sem redirecionamento, com tempo máximo, só para os servidores de push conhecidos.
 *
 * Cada volta:
 * 1. encerra as inscrições cuja SESSÃO terminou ("Sair", vencida, revogada) e esvazia os dados do aparelho de toda
 *    inscrição terminada;
 * 2. cria o envio de cada aviso novo da central (só os tipos de `AVISOS_NO_CELULAR_DA_EQUIPE`, para a PRÓPRIA pessoa, ainda
 *    valendo, nascido depois da inscrição): UM por aviso e por inscrição (chave única: duas voltas, reinício e dois
 *    workers não repetem);
 * 3. manda os pendentes (pegos com SKIP LOCKED). 2xx: enviado; 404/410: a inscrição terminou ("servidor_recusou"); outro
 *    erro: nova tentativa (15 s, 1 min, 5 min), até `TENTATIVAS` (depois, "desistiu"); o aviso que passou da validade da
 *    central (o turno acabou) vira "vencido". 401/403 NÃO encerra a inscrição (o par do servidor pode ter sido trocado; o
 *    alerta da operação já vem dos avisos da loja, que usam o mesmo par): só conta como falha.
 * Nada do endereço, das chaves ou do conteúdo vai para o log.
 */
import { generateRequestDetails } from "web-push";
import { sql, type Banco } from "@erp/banco";
import { AVISOS_NO_CELULAR_DA_EQUIPE } from "./equipe-avisos";
import { endpointPermitido, type ChavesDoWebPush } from "./loja-avisos";
import type { Enviar, Parar } from "./loja-avisos-envio";

export const TENTATIVAS_DA_EQUIPE = 4;
const ESPERAS_S = [15, 60, 300] as const;
const PEGO_POR_S = 120;
/** O servidor de push guarda o aviso para o aparelho desligado por 15 min: uma saída nova velha não serve mais. */
export const VALIDADE_DO_AVISO_DA_EQUIPE_S = 900;
const TEMPO_DO_ENVIO_MS = 10_000;
/** O título do aviso no celular da equipe. */
export const TITULO_DO_AVISO_DA_EQUIPE = "E-MOTION Entregas";

/** O que vai dentro do aviso (cifrado para o aparelho): título, texto, etiqueta e o caminho que o toque abre. */
export type ConteudoDoAvisoDaEquipe = { titulo: string; texto: string; etiqueta: string; abrir: string };

const enviarDeVerdade: Enviar = async (url, init) => {
  const r = await fetch(url, init);
  await r.body?.cancel().catch(() => undefined);
  return { status: r.status };
};

/** Encerra as inscrições da sessão que terminou e esvazia os dados do aparelho das terminadas. */
export async function encerrarAvisosDaEquipe(db: Banco): Promise<{ encerradas: number; limpas: number }> {
  const e = await sql`
    UPDATE equipe_aviso_inscricao i SET fim_em = clock_timestamp(), fim_motivo = 'sessao_terminou'
    WHERE i.fim_em IS NULL
      AND NOT EXISTS (SELECT 1 FROM sessao s WHERE s.id = i.sessao_id AND s.revogada_em IS NULL AND s.expira_em > now())`.execute(db);
  await sql`
    UPDATE equipe_aviso_envio x SET situacao = 'sem_inscricao', terminado_em = clock_timestamp()
    WHERE x.situacao = 'pendente' AND EXISTS (SELECT 1 FROM equipe_aviso_inscricao i WHERE i.id = x.inscricao_id AND i.fim_em IS NOT NULL)`.execute(db);
  const l = await sql`
    UPDATE equipe_aviso_inscricao SET endpoint = NULL, p256dh = NULL, auth = NULL, limpa_em = clock_timestamp()
    WHERE fim_em IS NOT NULL AND limpa_em IS NULL`.execute(db);
  return { encerradas: Number(e.numAffectedRows ?? 0), limpas: Number(l.numAffectedRows ?? 0) };
}

/** Cria os envios dos avisos novos (um por aviso e por inscrição). */
export async function prepararAvisosDaEquipe(db: Banco): Promise<{ criados: number }> {
  const r = await sql`
    INSERT INTO equipe_aviso_envio (inscricao_id, aviso_id)
    SELECT i.id, a.id FROM aviso a
    JOIN equipe_aviso_inscricao i ON i.usuario_id = a.para_usuario_id AND i.fim_em IS NULL
    JOIN sessao s ON s.id = i.sessao_id AND s.revogada_em IS NULL AND s.expira_em > now()
    WHERE a.tipo = ANY(${[...AVISOS_NO_CELULAR_DA_EQUIPE]}::text[]) AND a.natureza = 'operacional'
      AND a.criado_em >= i.criada_em AND a.criado_em > now() - make_interval(secs => ${VALIDADE_DO_AVISO_DA_EQUIPE_S})
      AND (a.expira_em IS NULL OR a.expira_em > now())
      -- Só para quem age com um dos cargos do aviso (o motoboy que trocou para outro cargo não recebe).
      AND s.cargo_ativo = ANY(a.para_cargos)
    ON CONFLICT (inscricao_id, aviso_id) DO NOTHING`.execute(db);
  return { criados: Number(r.numAffectedRows ?? 0) };
}

type Pego = { id: number; inscricao_id: number; tentativas: number; endpoint: string; p256dh: string; auth: string; texto: string; aviso_id: string; dados: Record<string, unknown> };

/** O pedido HTTP de um aviso da equipe (cifrado para o aparelho e assinado com a chave do servidor). */
export function montarAvisoDaEquipe(chaves: ChavesDoWebPush, p: { endpoint: string; p256dh: string; auth: string }, conteudo: ConteudoDoAvisoDaEquipe) {
  return generateRequestDetails({ endpoint: p.endpoint, keys: { p256dh: p.p256dh, auth: p.auth } }, JSON.stringify(conteudo), {
    vapidDetails: { subject: chaves.contato, publicKey: chaves.publica, privateKey: chaves.privada },
    TTL: VALIDADE_DO_AVISO_DA_EQUIPE_S,
    urgency: "high",
    contentEncoding: "aes128gcm",
  });
}

/** O conteúdo: o texto do aviso da central (sem nome de cliente nem endereço: ver entregas.ts) e o caminho que o toque abre. */
export function conteudoDoAvisoDaEquipe(p: { aviso_id: string; texto: string; dados: Record<string, unknown> }): ConteudoDoAvisoDaEquipe {
  const saida = typeof p.dados.saidaId === "number" ? p.dados.saidaId : null;
  return { titulo: TITULO_DO_AVISO_DA_EQUIPE, texto: p.texto, etiqueta: saida !== null ? `saida:${saida}` : `aviso:${p.aviso_id}`, abrir: "/entregas" };
}

export type ResultadoDaEquipe = { encerradas: number; limpas: number; criados: number; enviados: number; falhas: number; recusados: number; desistiu: number; vencidos: number };

/** Uma volta do worker do aviso no celular da equipe. Sem chaves: só encerra e limpa. */
export async function rodarAvisosDaEquipe(db: Banco, chaves: ChavesDoWebPush | null, opcoes: { enviar?: Enviar; parar?: Parar } = {}): Promise<ResultadoDaEquipe> {
  const r: ResultadoDaEquipe = { ...(await encerrarAvisosDaEquipe(db)), criados: 0, enviados: 0, falhas: 0, recusados: 0, desistiu: 0, vencidos: 0 };
  if (!chaves) return r;
  r.criados = (await prepararAvisosDaEquipe(db)).criados;
  // O que passou da validade (o turno acabou, ou ficou velho) não sai mais.
  const vencidos = await sql`
    UPDATE equipe_aviso_envio x SET situacao = 'vencido', terminado_em = clock_timestamp()
    FROM aviso a WHERE a.id = x.aviso_id AND x.situacao = 'pendente'
      AND ((a.expira_em IS NOT NULL AND a.expira_em <= now()) OR a.criado_em <= now() - make_interval(secs => ${VALIDADE_DO_AVISO_DA_EQUIPE_S}))`.execute(db);
  r.vencidos = Number(vencidos.numAffectedRows ?? 0);
  const enviar = opcoes.enviar ?? enviarDeVerdade;
  const pegos = (
    await sql<Pego>`
      WITH pegos AS (
        UPDATE equipe_aviso_envio x SET tentativas = x.tentativas + 1, proxima_em = clock_timestamp() + make_interval(secs => ${PEGO_POR_S})
        WHERE x.id IN (
          SELECT y.id FROM equipe_aviso_envio y JOIN equipe_aviso_inscricao i ON i.id = y.inscricao_id
          WHERE y.situacao = 'pendente' AND y.proxima_em <= clock_timestamp() AND y.tentativas < 20 AND i.fim_em IS NULL
          ORDER BY y.proxima_em, y.id LIMIT 50 FOR UPDATE OF y SKIP LOCKED)
        RETURNING x.id, x.inscricao_id, x.tentativas, x.aviso_id)
      SELECT pg.id, pg.inscricao_id, pg.tentativas, i.endpoint, i.p256dh, i.auth, a.texto, a.id::text AS aviso_id, a.dados
      FROM pegos pg JOIN equipe_aviso_inscricao i ON i.id = pg.inscricao_id JOIN aviso a ON a.id = pg.aviso_id
      ORDER BY pg.id`.execute(db)
  ).rows;
  for (const a of pegos) {
    if (opcoes.parar?.()) break;
    const terminar = (situacao: "enviado" | "sem_inscricao" | "desistiu", resposta: number) =>
      sql`UPDATE equipe_aviso_envio SET situacao = ${situacao}, resposta = ${resposta}, terminado_em = clock_timestamp() WHERE id = ${a.id} AND situacao = 'pendente'`.execute(db);
    if (!a.endpoint || !endpointPermitido(a.endpoint)) {
      await sql`UPDATE equipe_aviso_inscricao SET fim_em = clock_timestamp(), fim_motivo = 'servidor_recusou' WHERE id = ${a.inscricao_id} AND fim_em IS NULL`.execute(db);
      await terminar("desistiu", 0);
      r.desistiu++;
      continue;
    }
    let status: number;
    try {
      const pedido = montarAvisoDaEquipe(chaves, a, conteudoDoAvisoDaEquipe(a));
      const headers = Object.fromEntries(Object.entries(pedido.headers).map(([k, v]) => [k, String(v)]));
      status = (await enviar(pedido.endpoint, { method: "POST", headers, body: pedido.body ? new Uint8Array(pedido.body) : null, redirect: "manual", signal: AbortSignal.timeout(TEMPO_DO_ENVIO_MS) })).status;
    } catch {
      status = 0;
    }
    if (status >= 200 && status < 300) {
      await terminar("enviado", status);
      r.enviados++;
    } else if (status === 404 || status === 410) {
      await sql`UPDATE equipe_aviso_inscricao SET fim_em = clock_timestamp(), fim_motivo = 'servidor_recusou' WHERE id = ${a.inscricao_id} AND fim_em IS NULL`.execute(db);
      await terminar("sem_inscricao", status);
      r.recusados++;
    } else if (a.tentativas >= TENTATIVAS_DA_EQUIPE) {
      await terminar("desistiu", status);
      r.desistiu++;
    } else {
      const espera = ESPERAS_S[Math.min(a.tentativas, ESPERAS_S.length) - 1] ?? ESPERAS_S[0];
      await sql`UPDATE equipe_aviso_envio SET resposta = ${status}, proxima_em = clock_timestamp() + make_interval(secs => ${espera}) WHERE id = ${a.id} AND situacao = 'pendente'`.execute(db);
      r.falhas++;
    }
  }
  // As que terminaram nesta volta (404/410) já saem limpas.
  const depois = await encerrarAvisosDaEquipe(db);
  r.encerradas += depois.encerradas;
  r.limpas += depois.limpas;
  return r;
}
