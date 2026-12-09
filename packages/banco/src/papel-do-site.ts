/**
 * Desenvolvimento e testes: liga o login dos papéis do site com a senha dada e devolve o endereço do
 * banco para o site. São dois papéis (decisão 0040): `erp_site` só lê as visões vitrine_* (migração
 * 0052) e `erp_site_orcamento` só executa registrar_orcamento (migração 0053, formulário Para empresas).
 * Na homologação quem faz isso é o papeis.ts, com as senhas do servidor. Recusado em produção. Precisa
 * de quem possa mudar papéis (no desenvolvimento e no CI o usuário `erp` é superusuário).
 *
 * As senhas locais (desenvolvimento e testes) são sorteadas UMA vez e ficam no arquivo `.env.site` da
 * raiz, fora do Git (.gitignore: `.env.*`). Assim `pnpm dev`, `pnpm teste` e `pnpm teste:tela` usam as
 * mesmas senhas e um não derruba o outro. Se o login já funciona com ela, nada muda no banco.
 */
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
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

const PAPEIS_DO_SITE = { erp_site: "ERP_SENHA_SITE", erp_site_orcamento: "ERP_SENHA_SITE_ORCAMENTO" } as const;
export type PapelDoSite = keyof typeof PAPEIS_DO_SITE;

/**
 * A senha local de um papel do site. Com a variável de ambiente (`ERP_SENHA_SITE`, `ERP_SENHA_SITE_ORCAMENTO`) ligada,
 * vale ela, como nos testes de tela (playwright.config.ts). Os papéis valem para o PostgreSQL inteiro, não por banco:
 * duas cópias do projeto rodando testes ao mesmo tempo, cada uma com o próprio `.env.site`, trocavam a senha uma da outra
 * no meio da rodada (o site da outra passava a dar "password authentication failed"). Com a mesma variável nas duas,
 * a senha é uma só. Sem a variável: lê de `.env.site`; se falta, sorteia e grava (só o dono lê).
 */
function senhaLocal(papel: PapelDoSite): string {
  const arquivo = join(raiz(), ".env.site");
  const variavel = PAPEIS_DO_SITE[papel];
  const doAmbiente = process.env[variavel];
  if (doAmbiente) {
    if (/^[A-Za-z0-9_-]{16,128}$/.test(doAmbiente)) return doAmbiente;
    throw new Error(`${variavel} inválida: de 16 a 128 letras, números, "-" ou "_".`);
  }
  const regra = new RegExp(`^${variavel}=(.*)$`, "m");
  const ler = () => (existsSync(arquivo) ? regra.exec(readFileSync(arquivo, "utf8"))?.[1] : undefined);
  const achada = ler();
  if (achada !== undefined) {
    if (/^[A-Za-z0-9_-]{16,128}$/.test(achada)) return achada;
    throw new Error(`.env.site sem ${variavel} válida: apague o arquivo para sortear outra.`);
  }
  const linha = `${variavel}=${randomBytes(18).toString("hex")}\n`;
  if (!existsSync(arquivo)) {
    try {
      // "wx": se dois processos sortearem juntos, só um grava; o outro lê o que ficou.
      writeFileSync(arquivo, `# Senhas locais dos papéis do site (só desenvolvimento e testes). Fora do Git.\n${linha}`, { flag: "wx", mode: 0o600 });
      return ler()!;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const outra = ler();
      if (outra !== undefined) return outra;
    }
  }
  // Arquivo de antes (só com a senha do erp_site): acrescenta a que falta. Valendo, a primeira linha.
  appendFileSync(arquivo, linha, { mode: 0o600 });
  return ler()!;
}

/** A senha local do erp_site (lê só as visões vitrine_*). */
export function senhaLocalDoSite(): string {
  return senhaLocal("erp_site");
}

/** A senha local do erp_site_orcamento (só registra o pedido de orçamento). */
export function senhaLocalDoOrcamento(): string {
  return senhaLocal("erp_site_orcamento");
}

/** O login do papel já funciona com esta senha? */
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

export async function ligarPapelDoSite(url: string, senha: string, papel: PapelDoSite = "erp_site"): Promise<string> {
  if (process.env.NODE_ENV === "production") throw new Error("Em produção a senha do site é do papeis.ts (segredos do servidor).");
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(senha)) throw new Error("Senha do site: de 16 a 128 letras, números, _ ou -.");
  if (!(papel in PAPEIS_DO_SITE)) throw new Error("Papel do site desconhecido.");
  const u = new URL(url);
  u.username = papel;
  u.password = senha;
  if (await loginFunciona(u.href)) return u.href;
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    // Se der erro, o comando com a senha não vai para o registro do PostgreSQL.
    await c.query("SET log_min_error_statement = panic").catch(() => undefined);
    const { rows } = await c.query<{ cmd: string }>("SELECT format('ALTER ROLE %I LOGIN PASSWORD %L', $1::text, $2::text) AS cmd", [papel, senha]);
    await c.query(rows[0]!.cmd);
  } finally {
    await c.end();
  }
  return u.href;
}
