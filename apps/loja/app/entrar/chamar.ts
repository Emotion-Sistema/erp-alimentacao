/** Chamada à API da conta (GET sem corpo; POST com JSON). A mensagem de erro é a do servidor, sem detalhe técnico. */
export type Resposta<T> = { ok: boolean; status: number; dados?: T; mensagem: string };

export async function chamar<T>(url: string, corpo?: unknown): Promise<Resposta<T>> {
  try {
    const r = await fetch(url, corpo === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) });
    const j = (await r.json().catch(() => ({}))) as { mensagem?: string };
    return { ok: r.ok, status: r.status, dados: r.ok ? (j as T) : undefined, mensagem: r.ok ? "" : (j.mensagem ?? "Algo deu errado. Tente de novo.") };
  } catch {
    return { ok: false, status: 0, mensagem: "Sem conexão. Confira a internet e tente de novo." };
  }
}
