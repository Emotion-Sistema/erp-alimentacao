// Os tipos da biblioteca (ela não traz): referência direta, porque o worker compila este arquivo sem a pasta inteira.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./web-push.d.ts" />
/**
 * O envio de UM aviso ao celular (Web Push; decisões 0071 a 0073), igual para as três filas do worker: avisos da loja,
 * avisos da equipe e ofertas do Clube. A cifra e a assinatura são da biblioteca `web-push`; o envio é um `fetch` nosso, sem
 * seguir redirecionamento e com tempo máximo. Quem chama confere antes se o endereço é de um servidor de push conhecido
 * (`endpointPermitido`) e decide o que fazer com a resposta: a loja tem a prova da chave no 401/403, as outras duas não, de
 * propósito.
 * Só o WORKER usa: fica fora do `index.ts`, para a loja e a gestão não carregarem a biblioteca nem a chave privada.
 * Nada do endereço, das chaves ou do conteúdo vai para o log.
 */
import { generateRequestDetails } from "web-push";
import type { ChavesDoWebPush } from "./loja-avisos";

/** O worker está encerrando? Então a volta para entre um aviso e outro (o que falta continua pendente e sai depois). */
export type Parar = () => boolean;
/** Quem faz o pedido HTTP (os testes trocam por um servidor de push falso local). */
export type Enviar = (url: string, init: { method: "POST"; headers: Record<string, string>; body: Uint8Array<ArrayBuffer> | null; redirect: "manual"; signal: AbortSignal }) => Promise<{ status: number }>;

/** Por quanto tempo o aviso pego fica com este worker antes de outro poder tentar (se este cair no meio). */
export const PEGO_POR_S = 120;
/** Tempo máximo de cada envio. */
const TEMPO_DO_ENVIO_MS = 10_000;

const enviarDeVerdade: Enviar = async (url, init) => {
  const r = await fetch(url, init);
  // O corpo não interessa (e não vai para o log): só o código.
  await r.body?.cancel().catch(() => undefined);
  return { status: r.status };
};

export type PedidoDePush = ReturnType<typeof generateRequestDetails>;

/**
 * O pedido HTTP de um aviso, cifrado para o aparelho e assinado com a chave do servidor. `validadeS`: quanto o servidor de
 * push guarda para o aparelho desligado. `topico`: o aviso novo troca o ainda não entregue do mesmo tópico.
 */
export function montarPedidoDePush(
  chaves: ChavesDoWebPush,
  aparelho: { endpoint: string; p256dh: string; auth: string },
  conteudo: object,
  opcoes: { validadeS: number; urgencia: "low" | "normal" | "high"; topico?: string },
): PedidoDePush {
  return generateRequestDetails({ endpoint: aparelho.endpoint, keys: { p256dh: aparelho.p256dh, auth: aparelho.auth } }, JSON.stringify(conteudo), {
    vapidDetails: { subject: chaves.contato, publicKey: chaves.publica, privateKey: chaves.privada },
    TTL: opcoes.validadeS,
    urgency: opcoes.urgencia,
    ...(opcoes.topico ? { topic: opcoes.topico } : {}),
    contentEncoding: "aes128gcm",
  });
}

/** Monta e manda. Devolve o código HTTP da resposta; 0: sem resposta (rede, tempo esgotado ou erro ao montar). */
export async function mandarAoCelular(montar: () => PedidoDePush, enviar: Enviar = enviarDeVerdade): Promise<number> {
  try {
    const pedido = montar();
    const headers = Object.fromEntries(Object.entries(pedido.headers).map(([k, v]) => [k, String(v)]));
    return (await enviar(pedido.endpoint, { method: "POST", headers, body: pedido.body ? new Uint8Array(pedido.body) : null, redirect: "manual", signal: AbortSignal.timeout(TEMPO_DO_ENVIO_MS) })).status;
  } catch {
    return 0;
  }
}

/** A espera (em segundos) depois da tentativa número `tentativas`: a da lista; passou do fim, a última. */
export const esperaDepoisDaTentativa = (esperas: readonly [number, ...number[]], tentativas: number): number => esperas[Math.min(tentativas, esperas.length) - 1] ?? esperas[0];
