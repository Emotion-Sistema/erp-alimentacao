/**
 * Registro das falhas do site (antes, o "503 Foto indisponível agora" não deixava rastro nenhum). Uma linha JSON no erro
 * padrão: o que falhou e a mensagem do erro, LIMPA (`mensagemSegura`): sem endereço do banco (postgres://...), sem IP
 * (v4 ou v6, com ou sem porta) e sem nome de máquina das falhas de rede ("ECONNREFUSED 10.0.0.5:5432" vira
 * "ECONNREFUSED …", "getaddrinfo ENOTFOUND banco" vira "getaddrinfo ENOTFOUND …"). Nada de código da foto nem senha.
 * Nas rotas de foto, no máximo uma linha a cada 10 s por rota; as que ficaram de fora nesse tempo são contadas e vão
 * na linha seguinte ("omitidas").
 */

/** A mensagem do erro sem endereço do banco, IP nem nome de máquina (até 300 letras). */
export function mensagemSegura(erro: unknown): string {
  const texto = erro instanceof Error ? erro.message : String(erro);
  return texto
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "postgres://…")
    .replace(/\b(ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|EPIPE)\s+\S+/g, "$1 …")
    .replace(/\[[0-9a-f:.]+\](?::\d+)?/gi, "…")
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, "…")
    // IPv6: 4 grupos ou mais, ou com "::" (um horário "15:06:19" fica).
    .replace(/\b(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}\b|[0-9a-f]{0,4}::[0-9a-f:]*/gi, "…")
    .replace(/\bhost "[^"]*"/gi, 'host "…"')
    .slice(0, 300);
}

/** Uma linha JSON de erro do site, com a mensagem limpa. */
export function registrarErroDoSite(mensagem: string, erro?: unknown, extra: Record<string, unknown> = {}): void {
  console.error(JSON.stringify({ processo: "site", nivel: "erro", mensagem, ...(erro === undefined ? {} : { erro: mensagemSegura(erro) }), ...extra }));
}

const porRota = new Map<string, { em: number; omitidas: number }>();

export function registrarFalhaDaFoto(rota: string, erro: unknown): void {
  const agora = Date.now();
  const r = porRota.get(rota) ?? { em: 0, omitidas: 0 };
  porRota.set(rota, r);
  if (agora - r.em < 10_000) {
    r.omitidas++;
    return;
  }
  const omitidas = r.omitidas;
  r.em = agora;
  r.omitidas = 0;
  registrarErroDoSite(`foto indisponível (${rota})`, erro, omitidas ? { omitidas } : {});
}
