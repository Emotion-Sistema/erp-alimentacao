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
 * - 401/403 (revisão do PR 363, rodadas 2 e 3): uma resposta só não encerra nada (uma versão que assine errado, um
 *   relógio desandado ou o servidor restaurado sem o kit encerrariam todas as inscrições). A primeira vira nova tentativa
 *   daqui a `ESPERA_DA_CHAVE_RECUSADA_S` (15 min). A inscrição só termina ("chave_recusada") com a SEGUNDA recusa seguida
 *   do mesmo aviso E a prova de que a chave deste servidor funciona: OUTRA inscrição DO MESMO SERVIÇO DE PUSH (Google,
 *   Apple, Mozilla, Microsoft) recebeu um aviso (2xx) depois da recusa anterior deste aviso e nos últimos
 *   `JANELA_DA_PROVA_S` (30 min). Sem a prova, o problema é do servidor, não da
 *   inscrição: nenhuma termina, o aviso segue tentando a cada 15 min e o worker marca erro no log e alerta a operação
 *   (os sócios, o gerente geral, o administrador e o programador: "Avisos no celular recusados", no máximo a cada 6 h por pessoa). Com
 *   isso a volta deixou de contar (a conta "mais da metade da volta" falhava no dia a dia, com 1 recusa por volta).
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
import { ItensComErro } from "./itens-com-erro";
import { linkVale, type EstadoDoPagamentoOnline } from "./loja-acompanhar";
import { primeiroNome } from "./loja-acompanhar-comum";
import { avisoAindaVale, encerrarELimparAvisos, endpointPermitido, passoDoPedido, prepararAvisos, servicoDePush, type ChavesDoWebPush, type ServicoDePush } from "./loja-avisos";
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
/**
 * A prova de que a chave deste servidor funciona: um aviso de OUTRA inscrição, do MESMO serviço de push, que saiu (2xx)
 * depois da recusa anterior e nesta janela (H11 da decisão 0071). 30 min: o dobro da espera entre as duas recusas. Mais curta, uma loja com pouco
 * movimento quase nunca teria a prova; mais longa, um aviso que saiu antes de uma troca de versão valeria de prova.
 */
export const JANELA_DA_PROVA_S = 1800;
/** O alerta da operação quando o servidor de push recusa a chave sem a prova de que ela funciona. */
export const ALERTA_DA_CHAVE_RECUSADA = "operacao.avisos_chave";

/** O worker está encerrando? Então a volta para entre um aviso e outro (o que falta continua pendente e sai depois). */
export type Parar = () => boolean;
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
  /** A vez que o pedido saiu para a rua (só no "saiu para entrega"; E29 parte 4). */
  saida: number;
  tentativas: number;
  // A resposta da tentativa ANTERIOR e quando chegou (o "pegar" não muda): 401/403 de novo pode encerrar a inscrição.
  resposta_antes: number | null;
  resposta_antes_em: Date | null;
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
export function conteudoDoAviso(p: { ref: string; etapa: EtapaComAviso; nome: string | null; conta: boolean; naFatura: boolean; saida?: number }): ConteudoDoAviso {
  // A 2ª saída em diante (E29 parte 4, nota B4): "saiu de novo para entrega", com etiqueta própria (o aparelho toca de novo).
  const novaSaida = p.etapa === "saiu_para_entrega" && (p.saida ?? 1) > 1;
  return {
    titulo: TITULO_DO_AVISO,
    texto: textoDoAviso(primeiroNome(p.nome), p.etapa, p.naFatura, novaSaida),
    etapa: p.etapa,
    ref: p.ref,
    conta: p.conta,
    etiqueta: novaSaida ? `${p.ref}:${p.etapa}:${p.saida}` : `${p.ref}:${p.etapa}`,
  };
}

/** Manda os avisos pendentes que chegaram na hora (no máximo `limite` por volta). */
export async function enviarAvisosPendentes(
  db: Banco,
  chaves: ChavesDoWebPush,
  opcoes: { enviar?: Enviar; limite?: number; parar?: Parar } = {},
): Promise<ResultadoDoEnvio> {
  const enviar = opcoes.enviar ?? enviarDeVerdade;
  const r: ResultadoDoEnvio = { enviados: 0, falhas: 0, recusados: 0, chaveRecusada: 0, chaveEmEspera: 0, chaveSemProva: 0, voltaram: 0, desistiu: 0, comErro: 0, erro: null };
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
        RETURNING e.id, e.inscricao_id, e.etapa, e.saida, e.tentativas, e.resposta, e.resposta_em)
      SELECT pg.id, pg.inscricao_id, pg.etapa, pg.saida, pg.tentativas, pg.resposta AS resposta_antes, pg.resposta_em AS resposta_antes_em, i.ref, i.endpoint, i.p256dh, i.auth, i.sessao_id IS NOT NULL AS conta,
        p.nome, (lp.id IS NULL) AS na_fatura, o.pedido_id, p.unidade_id, o.receber, lp.estado, lp.motivo, f.situacao AS fim
      FROM pegos pg JOIN loja_aviso_inscricao i ON i.id = pg.inscricao_id JOIN loja_pedido o ON o.id = i.loja_pedido_id
        JOIN pedido p ON p.id = o.pedido_id LEFT JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
        LEFT JOIN pedido_fim f ON f.pedido_id = o.pedido_id
      ORDER BY pg.id`.execute(db)
  ).rows;
  const enviarUm = async (a: Pego): Promise<void> => {
    const terminar = (situacao: "enviado" | "sem_inscricao" | "desistiu", resposta: number) =>
      sql`UPDATE loja_aviso_envio SET situacao = ${situacao}, resposta = ${resposta}, resposta_em = clock_timestamp(), servico = ${servicoDePush(a.endpoint)}, terminado_em = clock_timestamp() WHERE id = ${a.id} AND situacao = 'pendente'`.execute(db);
    // Defesa: um endereço fora da lista (gravado por fora da loja) nunca recebe nada.
    if (!endpointPermitido(a.endpoint)) {
      await sql`INSERT INTO loja_aviso_inscricao_fim (inscricao_id, motivo) VALUES (${a.inscricao_id}, 'servidor_recusou') ON CONFLICT DO NOTHING`.execute(db);
      await terminar("desistiu", 0);
      r.desistiu++;
      return;
    }
    // O pedido voltou (a cozinha desfez a etapa do aviso) ou não anda mais: o aviso não sai (item 2 da revisão do PR 363).
    // E29 parte 4: o "saiu" de uma saída que já voltou (o pedido está na rua de novo, em outra saída) também não sai.
    const passoAgora = await passoDoPedido(db, a);
    if (!avisoAindaVale(passoAgora, a.etapa) || (a.etapa === "saiu_para_entrega" && passoAgora.passo === "saiu_para_entrega" && (passoAgora.saida ?? 1) !== a.saida)) {
      await sql`UPDATE loja_aviso_envio SET situacao = 'superado', terminado_em = clock_timestamp() WHERE id = ${a.id} AND situacao = 'pendente'`.execute(db);
      r.voltaram++;
      return;
    }
    // Sem resposta (rede, tempo esgotado, erro ao montar): 0.
    let status: number;
    try {
      const pedido = montarAviso(chaves, a, conteudoDoAviso({ ref: a.ref, etapa: a.etapa, nome: a.nome, conta: a.conta, naFatura: a.na_fatura, saida: a.saida }));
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
      // A chave deste servidor não é a da inscrição? Só com a segunda recusa e a prova (abaixo, depois da volta: um aviso
      // desta mesma volta que saiu também vale de prova).
      chaveRecusada.push({ a, status });
    } else if (a.tentativas >= TENTATIVAS) {
      await terminar("desistiu", status);
      r.desistiu++;
    } else {
      const espera = ESPERA_ENTRE_TENTATIVAS_S[Math.min(a.tentativas, ESPERA_ENTRE_TENTATIVAS_S.length) - 1] ?? ESPERA_ENTRE_TENTATIVAS_S[0];
      await sql`UPDATE loja_aviso_envio SET resposta = ${status}, resposta_em = clock_timestamp(), proxima_em = clock_timestamp() + make_interval(secs => ${espera}) WHERE id = ${a.id} AND situacao = 'pendente'`.execute(db);
      r.falhas++;
    }
  };
  // O aviso que dá erro (no banco) não segura os outros da volta: continua pendente e sai depois do prazo de quem o pegou.
  const erros = new ItensComErro();
  for (const a of pegos) {
    if (opcoes.parar?.()) break;
    await erros.tentar(`aviso ${a.id}`, () => enviarUm(a));
  }
  if (chaveRecusada.length) await decidirChaveRecusada(db, chaveRecusada, r);
  // No teto do contador (o worker caiu no meio do envio muitas vezes): a consulta acima não pega mais; desiste. Só o que
  // NÃO está em envio agora (revisão do PR 363, rodada 2, item 6): o aviso que outro worker acabou de pegar (de 19 para
  // 20 tentativas) tem a próxima vez no futuro (o prazo de quem pegou) e fica com ele; se esse worker cair, vira
  // "desistiu" numa volta depois do prazo.
  const noTeto = await sql`
    UPDATE loja_aviso_envio SET situacao = 'desistiu', terminado_em = clock_timestamp()
    WHERE situacao = 'pendente' AND tentativas >= ${TETO_DAS_TENTATIVAS} AND proxima_em <= clock_timestamp()`.execute(db);
  r.desistiu += Number(noTeto.numAffectedRows ?? 0);
  r.comErro = erros.total;
  r.erro = erros.primeiro;
  return r;
}

export type ResultadoDoEnvio = {
  enviados: number;
  falhas: number;
  /** 404/410: a inscrição não existe mais no servidor de push. */
  recusados: number;
  /** Inscrições encerradas: 401/403 duas vezes seguidas, com a prova de que a chave deste servidor funciona. */
  chaveRecusada: number;
  /** Primeiro 401/403 de um aviso: nova tentativa daqui a 15 min, a inscrição continua. */
  chaveEmEspera: number;
  /** Segundo 401/403 seguido SEM a prova: nenhuma encerrada, nova tentativa em 15 min e o alerta da operação. */
  chaveSemProva: number;
  voltaram: number;
  desistiu: number;
  /** Quantos deram erro no banco (os outros seguiram) e o primeiro deles, com a mensagem. */
  comErro: number;
  erro: string | null;
};

/**
 * Os 401/403 da volta (rodadas 2 e 3 da revisão do PR 363). A primeira recusa de um aviso espera 15 min. A segunda
 * seguida encerra a inscrição só com a prova (um aviso de OUTRA inscrição do mesmo serviço de push saiu depois da recusa
 * anterior e nos últimos 30 min); sem ela, não encerra, espera de novo (ou desiste, se já fez todas as tentativas) e alerta a operação.
 */
/**
 * A consulta da prova (exportada para o teste do plano: tem de usar o índice `loja_aviso_envio_enviado`). `now()` e não
 * `clock_timestamp()` (revisão do PR 363, rodada 4, item 1): com o relógio que anda a cada linha, o PostgreSQL não usa o
 * índice e lê a tabela inteira, que só cresce; `now()` é a hora da consulta (sem transação aberta, é a mesma coisa).
 */
export const consultaDaProva = (p: { inscricaoId: number; servico: ServicoDePush | null; desde: Date | null }) => sql<{ x: number }>`
  SELECT 1 AS x FROM loja_aviso_envio e
  WHERE e.situacao = 'enviado' AND e.servico = ${p.servico} AND e.inscricao_id <> ${p.inscricaoId}
    AND e.terminado_em > greatest(${p.desde ?? new Date(0)}::timestamptz, now() - make_interval(secs => ${JANELA_DA_PROVA_S}))
  LIMIT 1`;

async function decidirChaveRecusada(db: Banco, lista: { a: Pego; status: number }[], r: ResultadoDoEnvio) {
  for (const { a, status } of lista) {
    const servico = servicoDePush(a.endpoint);
    const terminar = (situacao: "sem_inscricao" | "desistiu") =>
      sql`UPDATE loja_aviso_envio SET situacao = ${situacao}, resposta = ${status}, resposta_em = clock_timestamp(), servico = ${servico}, terminado_em = clock_timestamp() WHERE id = ${a.id} AND situacao = 'pendente'`.execute(db);
    const seguida = a.resposta_antes === 401 || a.resposta_antes === 403;
    const prova = seguida && servico !== null && (await consultaDaProva({ inscricaoId: a.inscricao_id, servico, desde: a.resposta_antes_em }).execute(db)).rows.length > 0;
    if (prova) {
      // Duas seguidas, e a chave deste servidor funciona para outra inscrição do mesmo serviço: a inscrição é que não
      // aceita (feita com a pública antiga). Termina; o aparelho, ao abrir o link, vê que a inscrição acabou e oferece de
      // novo "Avisar no celular".
      await sql`INSERT INTO loja_aviso_inscricao_fim (inscricao_id, motivo) VALUES (${a.inscricao_id}, 'chave_recusada') ON CONFLICT DO NOTHING`.execute(db);
      await terminar("sem_inscricao");
      r.chaveRecusada++;
      continue;
    }
    if (seguida) r.chaveSemProva++;
    else r.chaveEmEspera++;
    if (a.tentativas >= TENTATIVAS) {
      await terminar("desistiu");
      r.desistiu++;
    } else {
      await sql`UPDATE loja_aviso_envio SET resposta = ${status}, resposta_em = clock_timestamp(), servico = ${servico}, proxima_em = clock_timestamp() + make_interval(secs => ${ESPERA_DA_CHAVE_RECUSADA_S}) WHERE id = ${a.id} AND situacao = 'pendente'`.execute(db);
    }
  }
  if (r.chaveSemProva > 0) {
    await alertarOperacaoAvulsa(db, {
      tipo: ALERTA_DA_CHAVE_RECUSADA,
      prioridade: "normal",
      texto:
        "Avisos no celular: o servidor de push recusou duas vezes seguidas a chave deste servidor e, nos últimos 30 minutos, " +
        "depois da primeira recusa, nenhum aviso saiu pelo mesmo serviço (Google, Apple...) para provar que ela funciona. " +
        "Nenhuma inscrição foi " +
        "encerrada, mas os avisos não estão chegando. " +
        "Confira se o erp.env tem o par ERP_WEB_PUSH_CHAVE_* do kit de recuperação (infra/backup/LEIA-ME.md). O link do " +
        "pedido continua atualizando sozinho.",
      dados: { recusadas: r.chaveSemProva },
    });
  }
}

/**
 * Uma volta do worker: encerra e limpa as inscrições que venceram, cria os avisos das etapas novas e manda os pendentes.
 * Sem chaves (avisos desligados), só encerra e limpa (as inscrições que ficaram não guardam dados à toa).
 */
export async function rodarAvisosDaLoja(db: Banco, chaves: ChavesDoWebPush | null, opcoes: { enviar?: Enviar; parar?: Parar } = {}) {
  const limpeza = await encerrarELimparAvisos(db);
  if (!chaves)
    return { ...limpeza, criados: 0, superados: 0, terminadas: 0, enviados: 0, falhas: 0, recusados: 0, chaveRecusada: 0, chaveEmEspera: 0, chaveSemProva: 0, voltaram: 0, desistiu: 0, comErro: 0, erro: null };
  const preparo = await prepararAvisos(db);
  const envio = await enviarAvisosPendentes(db, chaves, opcoes);
  // As que terminaram nesta volta (o servidor recusou, o pedido terminou) já saem limpas.
  const depois = await encerrarELimparAvisos(db);
  return { encerradas: limpeza.encerradas + depois.encerradas, limpas: limpeza.limpas + depois.limpas, ...preparo, ...envio, comErro: preparo.comErro + envio.comErro, erro: preparo.erro ?? envio.erro };
}
