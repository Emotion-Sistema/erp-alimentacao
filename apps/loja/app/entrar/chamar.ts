/**
 * Chamada à API da loja (GET sem corpo; POST com JSON). A mensagem de erro é a do servidor, sem detalhe técnico; `motivo`: o
 * código da recusa, quando o servidor manda (a tela decide por ele, nunca pelo texto).
 */
export type Resposta<T> = { ok: boolean; status: number; dados?: T; mensagem: string; motivo?: string };

export async function chamar<T>(url: string, corpo?: unknown): Promise<Resposta<T>> {
  try {
    const r = await fetch(url, corpo === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) });
    const j = (await r.json().catch(() => ({}))) as { mensagem?: string; motivo?: string };
    return { ok: r.ok, status: r.status, dados: r.ok ? (j as T) : undefined, mensagem: r.ok ? "" : (j.mensagem ?? "Algo deu errado. Tente de novo."), motivo: r.ok ? undefined : j.motivo };
  } catch {
    return { ok: false, status: 0, mensagem: "Sem conexão. Confira a internet e tente de novo." };
  }
}
