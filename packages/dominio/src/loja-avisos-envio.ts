// Os tipos da biblioteca (ela não traz): referência direta, porque o worker compila este arquivo sem a pasta inteira.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./web-push.d.ts" />
/**
 * O envio dos avisos no celular (Web Push; E28 parte 3, decisão 0071). Só o WORKER usa (fica fora do `index.ts`: a loja e a
 * gestão não carregam a biblioteca nem recebem a chave privada).
 *
 * - A cifra do conteúdo (RFC 8291, aes128gcm) e a assinatura VAPID (RFC 8292, ES256) são da biblioteca `web-push`
 *   (`generateRequestDetails`); nada de criptografia escrita à mão (decisão 0010). O envio é nosso: `fetch`, sem seguir
 *   redirecionamento, com tempo máximo, só para os servidores de push conhecidos (`endpointPermitido`).
 * - Cada aviso pendente é "pego" antes de sair (mais uma tentativa e a próxima vez marcada), numa consulta que pula o que
 *   outro worker já pegou. A situação final é gravada depois da resposta. Se o worker cair entre o envio e a gravação, o
 *   mesmo aviso pode sair de novo depois de alguns minutos: no aparelho ele SUBSTITUI o anterior, sem tocar de novo (a
 *   mesma etiqueta), e o servidor de push troca o que ainda não entregou pelo mais novo (cabeçalho Topic, RFC 8030 §5.4).
 * - Respostas: 2xx, enviado; 404 ou 410, a inscrição não existe mais (o navegador desinstalou, o cliente bloqueou): termina
 *   e os dados do aparelho saem; 401 ou 403, o servidor de push não aceita a CHAVE deste servidor (o par foi trocado, ex.:
 *   servidor restaurado sem o kit de recuperação; a inscrição do aparelho foi feita com a pública antiga): ver abaixo; o
 *   resto (429, 5xx, sem resposta, tempo esgotado, outro 4xx), nova tentativa com espera crescente, até `TENTATIVAS`
 *   (depois, "desistiu").
 * - 401/403 (revisão do PR 363, rodada 2, item 4): uma resposta só não encerra nada (uma versão que assine errado ou um
 *   relógio desandado encerraria todas as inscrições numa volta). A primeira vira nova tentativa daqui a
 *   `ESPERA_DA_CHAVE_RECUSADA_S` (15 min: outra volta, com intervalo); a inscrição só termina ("chave_recusada") se a
 *   resposta SEGUINTE do mesmo aviso for 401/403 de novo. E se, numa volta, mais da metade das inscrições ativas recebeu
 *   401/403, NENHUMA termina: é o servidor que está errado, não as inscrições. O worker marca erro no log e alerta os
 *   sócios e o administrador (alerta da operação "Avisos no celular recusados", no máximo a cada 6 h por pessoa).
 * - Na hora de enviar, a etapa do aviso é conferida de novo com a do pedido: se o pedido VOLTOU (a cozinha desfez o
 *   "pronto" enquanto o aviso esperava nova tentativa), o aviso não sai e vira "superado"; quando o pedido chega de novo à
 *   etapa, nasce outro aviso dela (revisão do PR 363, item 2).
 * - O contador de tentativas tem teto no banco (20, migração 0087): o aviso que chegou nele (só se o worker caiu muitas
 *   vezes no meio do envio) não é mais pego e vira "desistiu" (revisão do PR 363, item 4). Sem o filtro, pegar o aviso
 *   passaria do teto e a consulta inteira falharia: nenhum aviso sairia mais.
 * - Nada do endereço, das chaves ou do conteúdo vai para o log.
 */
import { generateRequestDetails } from "web-push";
import { sql, type Banco } from "@erp/banco";
import { linkVale, type EstadoDoPagamentoOnline } from "./loja-acompanhar";
import { primeiroNome } from "./loja-acompanhar-comum";
import { avisoAindaVale, encerrarELimparAvisos, endpointPermitido, passoDoPedido, prepararAvisos, type ChavesDoWebPush } from "./loja-avisos";
import { textoDoAviso, TITULO_DO_AVISO, type ConteudoDoAviso, type EtapaComAviso } from "./loja-avisos-comum";
import { alertarOperacaoAvulsa } from "./operacao";

/** Quantas vezes cada aviso tenta sair. */
export const TENTATIVAS = 5;
/** O teto do contador de tentativas no banco (CHECK da migração 0087): daí para cima o aviso não é mais pego. */
export const TETO_DAS_TENTATIVAS = 20;
/** A espera depois de cada tentativa que falhou (segundos): 15 s, 1 min, 5 min, 15 min. */
export const ESPERA_ENTRE_TENTATIVAS_S = [15, 60, 300, 900] as const;
/** Por quanto tempo o aviso pego fica com este worker antes de outro poder tentar (se este cair no meio). */
export const PEGO_POR_S = 120;
/** Quanto o servidor de push guarda o aviso para o aparelho desligado (RFC 8030 §5.2): depois de 1 hora, perdeu a graça. */
export const VALIDADE_DO_AVISO_S = 3600;
/** Tempo máximo de cada envio. */
export const TEMPO_DO_ENVIO_MS = 10_000;
/** Depois do primeiro 401/403 de um aviso, a espera até a segunda tentativa (que, se der 401/403 de novo, encerra). */
export const ESPERA_DA_CHAVE_RECUSADA_S = 900;
/** O alerta da operação quando o servidor de push recusa a chave em mais da metade das inscrições ativas. */
export const ALERTA_DA_CHAVE_RECUSADA = "operacao.avisos_chave";

/** Quem faz o pedido HTTP (os testes trocam por um servidor de push falso local). */
export type Enviar = (url: string, init: { method: "POST"; headers: Record<string, string>; body: Uint8Array<ArrayBuffer> | null; redirect: "manual"; signal: AbortSignal }) => Promise<{ status: number }>;
const enviarDeVerdade: Enviar = async (url, init) => {
  const r = await fetch(url, init);
  // O corpo não interessa (e não vai para o log): só o código.
  await r.body?.cancel().catch(() => undefined);
  return { status: r.status };
};

type Pego = {
  id: number;
  inscricao_id: number;
  etapa: EtapaComAviso;
  tentativas: number;
  // A resposta da tentativa ANTERIOR (o "pegar" não muda): 401/403 de novo encerra a inscrição.
  resposta_antes: number | null;
  ref: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  conta: boolean;
  nome: string | null;
  na_fatura: boolean;
  // A etapa do pedido de agora (conferida na hora de enviar).
  pedido_id: number;
  unidade_id: number;
  receber: "entrega" | "retirada";
  estado: EstadoDoPagamentoOnline | null;
  motivo: string | null;
  fim: "fechado" | "cancelado" | null;
};

/** O pedido HTTP de um aviso (cifrado para o aparelho e assinado com a chave do servidor). */
export function montarAviso(chaves: ChavesDoWebPush, p: { endpoint: string; p256dh: string; auth: string }, conteudo: ConteudoDoAviso) {
  const urgente = conteudo.etapa === "pronto" || conteudo.etapa === "pronto_para_retirada" || conteudo.etapa === "saiu_para_entrega";
  return generateRequestDetails({ endpoint: p.endpoint, keys: { p256dh: p.p256dh, auth: p.auth } }, JSON.stringify(conteudo), {
    vapidDetails: { subject: chaves.contato, publicKey: chaves.publica, privateKey: chaves.privada },
    TTL: VALIDADE_DO_AVISO_S,
    urgency: urgente ? "high" : "normal",
    // Um tópico por inscrição: o servidor de push troca o aviso ainda não entregue pelo mais novo.
    topic: conteudo.ref.replace(/-/g, ""),
    contentEncoding: "aes128gcm",
  });
}

/** O conteúdo de um aviso: o primeiro nome e a etapa (nada de endereço, telefone, valores ou itens). */
export function conteudoDoAviso(p: { ref: string; etapa: EtapaComAviso; nome: string | null; conta: boolean; naFatura: boolean }): ConteudoDoAviso {
  return {
    titulo: TITULO_DO_AVISO,
    texto: textoDoAviso(primeiroNome(p.nome), p.etapa, p.naFatura),
    etapa: p.etapa,
    ref: p.ref,
    conta: p.conta,
    etiqueta: `${p.ref}:${p.etapa}`,
  };
}

/** Manda os avisos pendentes que chegaram na hora (no máximo `limite` por volta). */
export async function enviarAvisosPendentes(
  db: Banco,
  chaves: ChavesDoWebPush,
  opcoes: { enviar?: Enviar; limite?: number } = {},
): Promise<ResultadoDoEnvio> {
  const enviar = opcoes.enviar ?? enviarDeVerdade;
  const r: ResultadoDoEnvio = { enviados: 0, falhas: 0, recusados: 0, chaveRecusada: 0, chaveEmEspera: 0, chaveRecusadaEmMassa: null, voltaram: 0, desistiu: 0 };
  const chaveRecusada: { a: Pego; status: number }[] = [];
  // Pega: mais uma tentativa, e a próxima vez daqui a PEGO_POR_S (se este worker cair, outro tenta depois). Só o que tem
  // inscrição ativa, com o link valendo e, no pedido da conta, a sessão valendo (sai com a conta).
  const pegos = (
    await sql<Pego>`
      WITH pegos AS (
        UPDATE loja_aviso_envio e SET tentativas = e.tentativas + 1, proxima_em = clock_timestamp() + make_interval(secs => ${PEGO_POR_S})
        WHERE e.id IN (
          SELECT x.id FROM loja_aviso_envio x
            JOIN loja_aviso_inscricao i ON i.id = x.inscricao_id
            JOIN loja_pedido o ON o.id = i.loja_pedido_id
          WHERE x.situacao = 'pendente' AND x.proxima_em <= clock_timestamp() AND x.tentativas < ${TETO_DAS_TENTATIVAS} AND i.limpa_em IS NULL
            AND NOT EXISTS (SELECT 1 FROM loja_aviso_inscricao_fim f WHERE f.inscricao_id = i.id)
            AND (i.sessao_id IS NULL OR EXISTS (SELECT 1 FROM cliente_sessao s WHERE s.id = i.sessao_id AND s.encerrada_em IS NULL AND s.expira_em > now()))
            AND ${linkVale()}
          ORDER BY x.proxima_em, x.id LIMIT ${opcoes.limite ?? 50}
          FOR UPDATE OF x SKIP LOCKED)
        RETURNING e.id, e.inscricao_id, e.etapa, e.tentativas, e.resposta)
      SELECT pg.id, pg.inscricao_id, pg.etapa, pg.tentativas, pg.resposta AS resposta_antes, i.ref, i.endpoint, i.p256dh, i.auth, i.sessao_id IS NOT NULL AS conta,
        p.nome, (lp.id IS NULL) AS na_fatura, o.pedido_id, p.unidade_id, o.receber, lp.estado, lp.motivo, f.situacao AS fim
      FROM pegos pg JOIN loja_aviso_inscricao i ON i.id = pg.inscricao_id JOIN loja_pedido o ON o.id = i.loja_pedido_id
        JOIN pedido p ON p.id = o.pedido_id LEFT JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
        LEFT JOIN pedido_fim f ON f.pedido_id = o.pedido_id
      ORDER BY pg.id`.execute(db)
  ).rows;
  for (const a of pegos) {
    const terminar = (situacao: "enviado" | "sem_inscricao" | "desistiu", resposta: number) =>
      sql`UPDATE loja_aviso_envio SET situacao = ${situacao}, resposta = ${resposta}, terminado_em = clock_timestamp() WHERE id = ${a.id} AND situacao = 'pendente'`.execute(db);
    // Defesa: um endereço fora da lista (gravado por fora da loja) nunca recebe nada.
    if (!endpointPermitido(a.endpoint)) {
      await sql`INSERT INTO loja_aviso_inscricao_fim (inscricao_id, motivo) VALUES (${a.inscricao_id}, 'servidor_recusou') ON CONFLICT DO NOTHING`.execute(db);
      await terminar("desistiu", 0);
      r.desistiu++;
      continue;
    }
    // O pedido voltou (a cozinha desfez a etapa do aviso) ou não anda mais: o aviso não sai (item 2 da revisão do PR 363).
    if (!avisoAindaVale(await passoDoPedido(db, a), a.etapa)) {
      await sql`UPDATE loja_aviso_envio SET situacao = 'superado', terminado_em = clock_timestamp() WHERE id = ${a.id} AND situacao = 'pendente'`.execute(db);
      r.voltaram++;
      continue;
    }
    // Sem resposta (rede, tempo esgotado, erro ao montar): 0.
    let status: number;
    try {
      const pedido = montarAviso(chaves, a, conteudoDoAviso({ ref: a.ref, etapa: a.etapa, nome: a.nome, conta: a.conta, naFatura: a.na_fatura }));
      const headers = Object.fromEntries(Object.entries(pedido.headers).map(([k, v]) => [k, String(v)]));
      status = (await enviar(pedido.endpoint, { method: "POST", headers, body: pedido.body ? new Uint8Array(pedido.body) : null, redirect: "manual", signal: AbortSignal.timeout(TEMPO_DO_ENVIO_MS) })).status;
    } catch {
      status = 0;
    }
    if (status >= 200 && status < 300) {
      await terminar("enviado", status);
      r.enviados++;
    } else if (status === 404 || status === 410) {
      // A inscrição não existe mais no servidor de push: termina (os dados do aparelho saem na limpeza).
      await sql`INSERT INTO loja_aviso_inscricao_fim (inscricao_id, motivo) VALUES (${a.inscricao_id}, 'servidor_recusou') ON CONFLICT DO NOTHING`.execute(db);
      await terminar("sem_inscricao", status);
      r.recusados++;
    } else if (status === 401 || status === 403) {
      // A chave deste servidor não é a da inscrição? Só se decide depois de ver a volta inteira (abaixo).
      chaveRecusada.push({ a, status });
    } else if (a.tentativas >= TENTATIVAS) {
      await terminar("desistiu", status);
      r.desistiu++;
    } else {
      const espera = ESPERA_ENTRE_TENTATIVAS_S[Math.min(a.tentativas, ESPERA_ENTRE_TENTATIVAS_S.length) - 1] ?? ESPERA_ENTRE_TENTATIVAS_S[0];
      await sql`UPDATE loja_aviso_envio SET resposta = ${status}, proxima_em = clock_timestamp() + make_interval(secs => ${espera}) WHERE id = ${a.id} AND situacao = 'pendente'`.execute(db);
      r.falhas++;
    }
  }
  if (chaveRecusada.length) {
    // A volta cheia (pegou o limite) não vê todas as inscrições: a conta é sobre as que ela tentou (com 200 ativas e 50 por
    // volta, 50 de 50 recusadas também é "em massa").
    const tentadas = pegos.length >= (opcoes.limite ?? 50) ? new Set(pegos.map((x) => x.inscricao_id)).size : null;
    await decidirChaveRecusada(db, chaveRecusada, tentadas, r);
  }
  // No teto do contador (o worker caiu no meio do envio muitas vezes): a consulta acima não pega mais; desiste. Só o que
  // NÃO está em envio agora (revisão do PR 363, rodada 2, item 6): o aviso que outro worker acabou de pegar (de 19 para
  // 20 tentativas) tem a próxima vez no futuro (o prazo de quem pegou) e fica com ele; se esse worker cair, vira
  // "desistiu" numa volta depois do prazo.
  const noTeto = await sql`
    UPDATE loja_aviso_envio SET situacao = 'desistiu', terminado_em = clock_timestamp()
    WHERE situacao = 'pendente' AND tentativas >= ${TETO_DAS_TENTATIVAS} AND proxima_em <= clock_timestamp()`.execute(db);
  r.desistiu += Number(noTeto.numAffectedRows ?? 0);
  return r;
}

export type ResultadoDoEnvio = {
  enviados: number;
  falhas: number;
  /** 404/410: a inscrição não existe mais no servidor de push. */
  recusados: number;
  /** Inscrições encerradas por 401/403 duas vezes seguidas. */
  chaveRecusada: number;
  /** Primeiro 401/403 de um aviso (ou em massa): nova tentativa daqui a 15 min, a inscrição continua. */
  chaveEmEspera: number;
  /** Mais da metade das inscrições ativas com 401/403 nesta volta: nenhuma encerrada (o alerta foi criado). */
  chaveRecusadaEmMassa: { recusadas: number; ativas: number } | null;
  voltaram: number;
  desistiu: number;
};

/**
 * Os 401/403 da volta (item 4 da rodada 2 da revisão do PR 363). Em massa (mais da metade das inscrições ativas; na volta
 * que pegou o limite, mais da metade das que ela tentou): nenhuma
 * termina, cada aviso espera 15 min (ou desiste, se já fez todas as tentativas) e os sócios são alertados. Senão, a
 * inscrição só termina se a tentativa anterior DESTE aviso também foi 401/403 (15 min antes, noutra volta).
 */
async function decidirChaveRecusada(db: Banco, lista: { a: Pego; status: number }[], tentadas: number | null, r: ResultadoDoEnvio) {
  const ativas = Number(
    (
      await sql<{ n: string }>`
        SELECT count(*) AS n FROM loja_aviso_inscricao i
        WHERE i.limpa_em IS NULL AND NOT EXISTS (SELECT 1 FROM loja_aviso_inscricao_fim f WHERE f.inscricao_id = i.id)`.execute(db)
    ).rows[0]!.n,
  );
  const recusadas = new Set(lista.map((x) => x.a.inscricao_id)).size;
  const emMassa = recusadas * 2 > (tentadas === null ? ativas : Math.min(ativas, tentadas));
  for (const { a, status } of lista) {
    const terminar = (situacao: "sem_inscricao" | "desistiu") =>
      sql`UPDATE loja_aviso_envio SET situacao = ${situacao}, resposta = ${status}, terminado_em = clock_timestamp() WHERE id = ${a.id} AND situacao = 'pendente'`.execute(db);
    if (!emMassa && (a.resposta_antes === 401 || a.resposta_antes === 403)) {
      // Duas seguidas, com 15 min entre elas: a chave deste servidor não é a da inscrição (o par foi trocado). A inscrição
      // termina; o aparelho, ao abrir o link, vê que a inscrição acabou e oferece de novo "Avisar no celular".
      await sql`INSERT INTO loja_aviso_inscricao_fim (inscricao_id, motivo) VALUES (${a.inscricao_id}, 'chave_recusada') ON CONFLICT DO NOTHING`.execute(db);
      await terminar("sem_inscricao");
      r.chaveRecusada++;
    } else if (a.tentativas >= TENTATIVAS) {
      await terminar("desistiu");
      r.desistiu++;
    } else {
      await sql`UPDATE loja_aviso_envio SET resposta = ${status}, proxima_em = clock_timestamp() + make_interval(secs => ${ESPERA_DA_CHAVE_RECUSADA_S}) WHERE id = ${a.id} AND situacao = 'pendente'`.execute(db);
      r.chaveEmEspera++;
    }
  }
  if (emMassa) {
    r.chaveRecusadaEmMassa = { recusadas, ativas };
    await alertarOperacaoAvulsa(db, {
      tipo: ALERTA_DA_CHAVE_RECUSADA,
      prioridade: "normal",
      texto:
        `Avisos no celular: o servidor de push recusou a chave deste servidor em ${recusadas} de ${ativas} inscrições ativas. ` +
        "Nenhuma foi encerrada, mas os avisos não estão chegando. Confira se o erp.env tem o par ERP_WEB_PUSH_CHAVE_* do kit " +
        "de recuperação (infra/backup/LEIA-ME.md). O link do pedido continua atualizando sozinho.",
      dados: { recusadas, ativas },
    });
  }
}

/**
 * Uma volta do worker: encerra e limpa as inscrições que venceram, cria os avisos das etapas novas e manda os pendentes.
 * Sem chaves (avisos desligados), só encerra e limpa (as inscrições que ficaram não guardam dados à toa).
 */
export async function rodarAvisosDaLoja(db: Banco, chaves: ChavesDoWebPush | null, opcoes: { enviar?: Enviar } = {}) {
  const limpeza = await encerrarELimparAvisos(db);
  if (!chaves)
    return { ...limpeza, criados: 0, superados: 0, terminadas: 0, enviados: 0, falhas: 0, recusados: 0, chaveRecusada: 0, chaveEmEspera: 0, chaveRecusadaEmMassa: null, voltaram: 0, desistiu: 0 };
  const preparo = await prepararAvisos(db);
  const envio = await enviarAvisosPendentes(db, chaves, opcoes);
  // As que terminaram nesta volta (o servidor recusou, o pedido terminou) já saem limpas.
  const depois = await encerrarELimparAvisos(db);
  return { encerradas: limpeza.encerradas + depois.encerradas, limpas: limpeza.limpas + depois.limpas, ...preparo, ...envio };
}
