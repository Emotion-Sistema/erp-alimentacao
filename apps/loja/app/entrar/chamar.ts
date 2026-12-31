/**
 * Chamada à API da loja (GET sem corpo; POST com JSON). A mensagem de erro é a do servidor, sem detalhe técnico; `motivo`: o
 * código da recusa, quando o servidor manda (a tela decide por ele, nunca pelo texto).
 */
export type Resposta<T> = { ok: boolean; status: number; dados?: T; mensagem: string; motivo?: string };

/**
 * O tempo limite de uma LEITURA (GET): sem resposta nesse tempo (rede ruim, conexão presa), a tela mostra "Não conseguimos
 * carregar" com o botão de tentar de novo, em vez de "Carregando…" para sempre. 15 segundos: folga para um celular em rede
 * lenta, curto o bastante para a pessoa não desistir olhando para a tela.
 */
export const LIMITE_DA_LEITURA_MS = 15_000;
/** A resposta de uma leitura sem resposta no tempo limite (`motivo` para a tela decidir sem olhar o texto). */
export const SEM_RESPOSTA = { motivo: "sem_resposta", mensagem: "Não conseguimos carregar. Tente de novo." } as const;

/**
 * Uma AÇÃO (POST) não tem tempo limite aqui: ela pode já ter chegado ao servidor (pagar, entrar, apagar), e desistir dela no
 * meio diria "não deu" para o que talvez tenha dado. Quem espera a ação vê o botão ocupado; sem conexão, o navegador desiste.
 */
export async function chamar<T>(url: string, corpo?: unknown): Promise<Resposta<T>> {
  const leitura = corpo === undefined;
  const parar = leitura ? new AbortController() : null;
  const relogio = parar ? setTimeout(() => parar.abort(), LIMITE_DA_LEITURA_MS) : undefined;
  try {
    const r = await fetch(
      url,
      leitura ? { cache: "no-store", signal: parar!.signal } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) },
    );
    // O corpo também conta no tempo limite (a resposta pode começar e parar no meio).
    const j = (await r.json().catch((e: unknown) => {
      if (parar?.signal.aborted) throw e;
      return {};
    })) as { mensagem?: string; motivo?: string };
    return { ok: r.ok, status: r.status, dados: r.ok ? (j as T) : undefined, mensagem: r.ok ? "" : (j.mensagem ?? "Algo deu errado. Tente de novo."), motivo: r.ok ? undefined : j.motivo };
  } catch {
    if (parar?.signal.aborted) return { ok: false, status: 0, ...SEM_RESPOSTA };
    return { ok: false, status: 0, mensagem: "Sem conexão. Confira a internet e tente de novo." };
  } finally {
    clearTimeout(relogio);
  }
}
