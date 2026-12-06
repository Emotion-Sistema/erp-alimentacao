/**
 * Desenvolvimento e testes: liga o login do papel `erp_site` (o site lê só as visões vitrine_*,
 * migração 0052) com a senha dada, e devolve o endereço do banco para o site. Na homologação quem faz
 * isso é o papeis.ts, com a senha do servidor. Recusado em produção. Precisa de quem possa mudar
 * papéis (no desenvolvimento e no CI o usuário `erp` é superusuário).
 *
 * A senha local (desenvolvimento e testes) é sorteada UMA vez e fica no arquivo `.env.site` da raiz,
 * fora do Git (.gitignore: `.env.*`). Assim `pnpm dev`, `pnpm teste` e `pnpm teste:tela` usam a mesma
 * senha e um não derruba o outro. Se o login já funciona com ela, nada muda no banco.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import pg from "pg";

/** Raiz do repositório (onde está o pnpm-workspace.yaml), a partir da pasta atual. */
function raiz(): string {
  let d = process.cwd();
  while (!existsSync(join(d, "pnpm-workspace.yaml"))) {
    const cima = dirname(d);
    if (cima === d) return process.cwd();
    d = cima;
  }
  return d;
}

/** A senha local do erp_site: lê de `.env.site`; se não existe, sorteia e grava (só o dono lê). */
export function senhaLocalDoSite(): string {
  const arquivo = join(raiz(), ".env.site");
  const ler = () => /^ERP_SENHA_SITE=([A-Za-z0-9_-]{16,128})$/m.exec(readFileSync(arquivo, "utf8"))?.[1];
  if (existsSync(arquivo)) {
    const s = ler();
    if (s) return s;
    throw new Error(".env.site sem ERP_SENHA_SITE válida: apague o arquivo para sortear outra.");
  }
  try {
    // "wx": se dois processos sortearem juntos, só um grava; o outro lê o que ficou.
    writeFileSync(arquivo, `# Senha local do papel erp_site (só desenvolvimento e testes). Fora do Git.\nERP_SENHA_SITE=${randomBytes(18).toString("hex")}\n`, { flag: "wx", mode: 0o600 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  return ler()!;
}

/** O login do erp_site já funciona com esta senha? */
async function loginFunciona(url: string): Promise<boolean> {
  const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 3000 });
  try {
    await c.connect();
    return true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => undefined);
  }
}

export async function ligarPapelDoSite(url: string, senha: string): Promise<string> {
  if (process.env.NODE_ENV === "production") throw new Error("Em produção a senha do site é do papeis.ts (segredos do servidor).");
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(senha)) throw new Error("Senha do site: de 16 a 128 letras, números, _ ou -.");
  const u = new URL(url);
  u.username = "erp_site";
  u.password = senha;
  if (await loginFunciona(u.href)) return u.href;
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
  return u.href;
}
