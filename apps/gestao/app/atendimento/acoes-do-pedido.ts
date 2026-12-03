"use client";

/**
 * Chamadas do aparelho do atendente que gravam no pedido (E13; decisão 0034).
 *
 * O celular perde a internet no meio do salão. Cada ação leva uma CHAVE criada uma vez só: se a
 * resposta não chegar, o aparelho repete a MESMA chamada (mesma chave) e o servidor devolve o que já
 * gravou, sem gravar de novo. Mudar quantidade manda o valor final (não "mais um"), então repetir também
 * não soma. Enviar para a cozinha é seguro de repetir pela própria rodada.
 */
import { chamar, type Resposta } from "../chamar";

/** Chave única da ação (o servidor aceita de 8 a 100 letras). */
export function novaChave(prefixo: string): string {
  const aleatorio =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
  return `${prefixo}-${aleatorio}`;
}

const ESPERAS_MS = [600, 1500, 3000];

/** Chama e, se a internet falhar (sem resposta), repete a mesma chamada até 3 vezes. */
export async function chamarComRepeticao<T>(url: string, corpo: unknown): Promise<Resposta<T>> {
  let r = await chamar<T>(url, "POST", corpo);
  for (const espera of ESPERAS_MS) {
    if (r.status !== 0) return r;
    await new Promise((ok) => setTimeout(ok, espera));
    r = await chamar<T>(url, "POST", corpo);
  }
  return r;
}
