/**
 * Só nos testes (o vitest e os testes de tela): o worker entra com o LOGIN dele (`erp_worker`), como na homologação, e não com o
 * superusuário trocando de papel (`role=`), que podia voltar a ser superusuário e escondia o que só o login recusa (Segurança
 * S11a-2 e S11c). As permissões do banco são as da implantação (quem chama aplica PERMISSOES_DAS_TABELAS).
 * A senha: o papel vale para o servidor inteiro e vários processos ligam o mesmo login ao mesmo tempo; por isso ela sai do
 * endereço do superusuário dos testes (o usuário, a senha e o servidor; não do banco), igual para todos. Quem a calcula já tem o
 * superusuário: não dá nada a mais. Recusado em produção e fora de banco terminado em _teste.
 */
import { createHash } from "node:crypto";
import pg from "pg";
import { nomeDoBancoNaUrl } from "./banco-de-teste";

/** O endereço do login do worker no mesmo servidor e banco de `url` (o superusuário dos testes), com opções extras. */
export function urlDoLoginDoWorker(url: string, opcoes = ""): string {
  const u = new URL(url);
  const senha = createHash("sha256").update(`erp_worker-teste:${u.username}:${u.password}@${u.host}`).digest("hex");
  u.username = "erp_worker";
  u.password = senha;
  // O plano genérico sempre (a permissão de toda tabela da consulta do gatilho aparece no primeiro teste).
  u.search = "";
  u.searchParams.set("options", `-c plan_cache_mode=force_generic_plan${opcoes ? ` ${opcoes}` : ""}`);
  return u.href;
}

/** Liga o login do worker (CONNECT no banco e a senha, se ainda não entra) e devolve o endereço dele. */
export async function ligarLoginDoWorker(url: string, opcoes = ""): Promise<string> {
  if (process.env.NODE_ENV === "production") throw new Error("O login do worker nos testes é recusado em produção.");
  if (!/_teste$/.test(nomeDoBancoNaUrl(url))) throw new Error("O login do worker só no banco de teste (terminado em _teste).");
  const doWorker = urlDoLoginDoWorker(url, opcoes);
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  try {
    await admin.query(`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
        EXECUTE format('GRANT CONNECT ON DATABASE %I TO erp_worker', current_database());
      END $$`);
    const tentar = new pg.Client({ connectionString: doWorker, connectionTimeoutMillis: 3000 });
    const entra = await tentar.connect().then(
      () => true,
      () => false,
    );
    await tentar.end().catch(() => undefined);
    if (!entra) {
      // O comando com a senha não vai para o registro do PostgreSQL se der erro.
      await admin.query("SET log_min_error_statement = panic");
      const senha = decodeURIComponent(new URL(doWorker).password);
      const { rows } = await admin.query<{ cmd: string }>("SELECT format('ALTER ROLE erp_worker LOGIN PASSWORD %L', $1::text) AS cmd", [senha]);
      await admin.query(rows[0]!.cmd);
    }
  } finally {
    await admin.end();
  }
  return doWorker;
}
