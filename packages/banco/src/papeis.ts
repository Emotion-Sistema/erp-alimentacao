/**
 * Papéis separados do PostgreSQL (decisão 0014; pendência da decisão 0010). Roda dentro da
 * imagem a cada implantação (infra/homologacao/migrar.sh): (1) cria ou acerta os papéis, como superusuário;
 * (2) aplica as migrações como dono do esquema; (3) dá as permissões. Tudo idempotente.
 *   erp_dono:   dono do esquema; só as migrações usam.
 *   erp_app:    telas e API; lê, grava e altera, NÃO apaga (RC-17) nem muda o esquema.
 *   erp_worker: o mesmo, mais o esquema "fila" (pg-boss), que é dele.
 *   erp_site:   o site público (E25.2, migração 0052): lê SÓ as visões vitrine_*; nenhuma tabela.
 * As senhas vêm do servidor (/opt/erp/segredos/erp.env) por variável; nunca do Git.
 * ERP_SENHA_SITE pode faltar num servidor antigo (o atualizar.sh gera a que falta): aí o papel existe
 * sem login e o site mostra o cardápio como indisponível, sem derrubar a implantação.
 */
import pg from "pg";
import { migrar } from "./migrar";

const exigir = (nome: string): string => {
  const v = process.env[nome];
  if (!v) throw new Error(`${nome} não definida.`);
  return v;
};

const PAPEIS: Record<string, string> = { erp_dono: exigir("ERP_SENHA_DONO"), erp_app: exigir("ERP_SENHA_APP"), erp_worker: exigir("ERP_SENHA_WORKER") };
const SENHA_DO_SITE = process.env.ERP_SENHA_SITE ?? "";
if (SENHA_DO_SITE) PAPEIS.erp_site = SENHA_DO_SITE;

async function comoAdmin(fn: (c: pg.Client) => Promise<void>) {
  const c = new pg.Client({ connectionString: exigir("URL_ADMIN") });
  await c.connect();
  try {
    await fn(c);
  } finally {
    await c.end();
  }
}

await comoAdmin(async (c) => {
  // Se um comando com senha der erro, o PostgreSQL não grava o comando no registro.
  await c.query("SET log_min_error_statement = panic");
  for (const [papel, senha] of Object.entries(PAPEIS)) {
    const existe = await c.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [papel]);
    // format(%I, %L) no próprio banco: nome e senha nunca são colados no texto pelo script.
    const { rows } = await c.query<{ cmd: string }>(
      "SELECT format('%s ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD %L', $1::text, $2::text, $3::text) AS cmd",
      [existe.rowCount ? "ALTER" : "CREATE", papel, senha],
    );
    await c.query(rows[0]!.cmd);
  }
  if (!SENHA_DO_SITE) {
    console.warn("ERP_SENHA_SITE não definida: o papel erp_site fica sem login (o site mostra o cardápio indisponível).");
    await c.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site') THEN
        CREATE ROLE erp_site NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
      ELSE
        ALTER ROLE erp_site NOLOGIN;
      END IF;
    END $$`);
  }
  await c.query(`
    ALTER DATABASE erp OWNER TO erp_dono;
    ALTER SCHEMA public OWNER TO erp_dono;
    REVOKE ALL ON DATABASE erp FROM PUBLIC;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT CONNECT ON DATABASE erp TO erp_app, erp_worker, erp_site;
    CREATE SCHEMA IF NOT EXISTS fila AUTHORIZATION erp_worker;`);
});

const feitas = await migrar(exigir("URL_DONO"), () => undefined);
console.log(feitas.length ? `migrações aplicadas: ${feitas.join(", ")}` : "banco já estava na última versão.");

await comoAdmin(async (c) => {
  await c.query(`
    GRANT USAGE ON SCHEMA public TO erp_app, erp_worker;
    GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO erp_app, erp_worker;
    REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM erp_app, erp_worker;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO erp_app, erp_worker;
    REVOKE ALL ON migracao_aplicada FROM erp_app, erp_worker;
    -- Unidades padrão são fixas (decisão 0015): só migração muda o fator de kg ou litro.
    REVOKE INSERT, UPDATE ON unidade_medida FROM erp_app, erp_worker;
    -- Contador do limite de requisições da página pública (não é histórico): a loja limpa as janelas velhas.
    GRANT DELETE ON limite_publico TO erp_app;
    -- O site (migração 0052): nada de tabela; só as visões vitrine_* e a função da situação de venda.
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM erp_site;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM erp_site;
    GRANT USAGE ON SCHEMA public TO erp_site;
    GRANT EXECUTE ON FUNCTION site_situacao_da_categoria(integer), site_slug(text) TO erp_site;
    GRANT EXECUTE ON FUNCTION site_slug(text) TO erp_app, erp_worker;
    -- Limites do papel do site: consulta para em 3 s, no máximo 10 conexões.
    ALTER ROLE erp_site CONNECTION LIMIT 10;
    ALTER ROLE erp_site SET statement_timeout = '3s';
    ALTER ROLE erp_site SET idle_in_transaction_session_timeout = '10s';`);
  const visoes = await c.query<{ nome: string }>("SELECT viewname AS nome FROM pg_views WHERE schemaname = 'public' AND viewname LIKE 'vitrine\\_%'");
  for (const v of visoes.rows) {
    const { rows } = await c.query<{ cmd: string }>("SELECT format('GRANT SELECT ON %I TO erp_site', $1::text) AS cmd", [v.nome]);
    await c.query(rows[0]!.cmd);
  }
});
console.log("banco pronto: papéis, migrações e permissões conferidos.");
