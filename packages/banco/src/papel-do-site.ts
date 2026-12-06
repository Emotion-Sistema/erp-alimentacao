/**
 * Desenvolvimento e testes: liga o login do papel `erp_site` (o site lê só as visões vitrine_*,
 * migração 0052) com a senha dada, e devolve o endereço do banco para o site. Na homologação quem faz
 * isso é o papeis.ts, com a senha do servidor. A senha vem de variável (ou é sorteada a cada execução);
 * nunca do código. Recusado em produção. Precisa de quem possa mudar papéis (no desenvolvimento e no
 * CI o usuário `erp` é superusuário).
 */
import pg from "pg";

export async function ligarPapelDoSite(url: string, senha: string): Promise<string> {
  if (process.env.NODE_ENV === "production") throw new Error("Em produção a senha do site é do papeis.ts (segredos do servidor).");
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(senha)) throw new Error("Senha do site: de 16 a 128 letras, números, _ ou -.");
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    // Se der erro, o comando com a senha não vai para o registro do PostgreSQL.
    await c.query("SET log_min_error_statement = panic").catch(() => undefined);
    const { rows } = await c.query<{ cmd: string }>("SELECT format('ALTER ROLE erp_site LOGIN PASSWORD %L', $1::text) AS cmd", [senha]);
    await c.query(rows[0]!.cmd);
  } finally {
    await c.end();
  }
  const u = new URL(url);
  u.username = "erp_site";
  u.password = senha;
  return u.href;
}
