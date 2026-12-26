/** A chave pública dos avisos no celular, agora, no servidor da loja (nula: desligados nele). */
export async function chaveDosAvisos(): Promise<string | null> {
  const r = await fetch("/api/loja/avisos", { cache: "no-store" });
  const j = (await r.json().catch(() => ({}))) as { chave?: unknown };
  return r.ok && typeof j.chave === "string" ? j.chave : null;
}
