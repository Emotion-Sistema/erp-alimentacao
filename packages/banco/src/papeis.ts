/**
 * Papéis separados do PostgreSQL (decisão 0014; pendência da decisão 0010). Roda dentro da
 * imagem a cada implantação (infra/homologacao/migrar.sh): (1) cria ou acerta os papéis, como superusuário;
 * (2) aplica as migrações como dono do esquema; (3) dá as permissões. Tudo idempotente.
 *   erp_dono:   dono do esquema; só as migrações usam.
 *   erp_app:    telas e API; lê, grava e altera, NÃO apaga (RC-17) nem muda o esquema.
 *   erp_worker: o mesmo, mais o esquema "fila" (pg-boss), que é dele.
 *   erp_site:   o site público (E25.2, migração 0052): lê SÓ as visões vitrine_*; nenhuma tabela.
 *   erp_site_orcamento: o papel de gravação do site: o formulário Para empresas (E25.3, migração 0053) e a
 *               medição própria (E25.7, migração 0075). Só executa registrar_orcamento e site_contar; não lê nem
 *               grava nenhuma tabela direto.
 *   erp_loja:   a loja pública (E27 parte 3, decisão 0059): a loja online e a comanda pela mesa. Só as tabelas e as
 *               funções que elas usam (PERMISSOES_DA_LOJA em papeis-regras.ts), sem TRUNCATE e sem função SECURITY
 *               DEFINER; DELETE só nos contadores e na exclusão a pedido da conta do cliente; sem tabela temporária
 *               (2ª rodada da 0083).
 *   erp_totem:  o totem de autoatendimento (decisão 0066, migrações 0118, 0120, 0121 e 0124): as funções do aparelho, do
 *               próprio pedido, da conta do app e da batida (FUNCOES_DO_TOTEM), o cardápio e as tabelas do pedido por coluna,
 *               sem dado de outras pessoas; os gatilhos da 0120 só deixam gravar no próprio pedido (permissoesDoTotem em
 *               papeis-regras.ts). A senha
 *               ERP_SENHA_TOTEM é gerada no servidor (preparar-servidor.sh e atualizar.sh) desde que o app do totem
 *               entrou na homologação.
 * As senhas vêm do servidor (/opt/erp/segredos/erp.env) por variável; nunca do Git.
 * ERP_SENHA_SITE, ERP_SENHA_SITE_ORCAMENTO, ERP_SENHA_LOJA e ERP_SENHA_TOTEM podem faltar num servidor antigo (o
 * atualizar.sh gera as que faltam): aí o papel existe sem login e o site mostra o cardápio (ou o formulário) como indisponível, sem
 * derrubar a implantação.
 */
import pg from "pg";
import { migrar } from "./migrar";
import { LIMITE_DE_CONEXOES_DA_LOJA, nomeDoBancoDosPapeis, PERMISSOES_DAS_TABELAS, permissoesDaLoja, permissoesDoTotem } from "./papeis-regras";

const exigir = (nome: string): string => {
  const v = process.env[nome];
  if (!v) throw new Error(`${nome} não definida.`);
  return v;
};

// Antes de tudo: o banco da URL_ADMIN é o do ERP, nunca "postgres" nem "template*" (E24, decisão 0050).
const BANCO = nomeDoBancoDosPapeis(exigir("URL_ADMIN"));

const PAPEIS: Record<string, string> = { erp_dono: exigir("ERP_SENHA_DONO"), erp_app: exigir("ERP_SENHA_APP"), erp_worker: exigir("ERP_SENHA_WORKER") };
const SENHAS_DO_SITE: Record<string, string> = {
  erp_site: process.env.ERP_SENHA_SITE ?? "",
  erp_site_orcamento: process.env.ERP_SENHA_SITE_ORCAMENTO ?? "",
  // A loja pública (decisão 0059). Num servidor antigo sem a senha, o atualizar.sh gera; sem ela, o papel fica sem login.
  erp_loja: process.env.ERP_SENHA_LOJA ?? "",
  // O totem de autoatendimento (decisão 0066). O mesmo da loja: sem a senha, o papel fica sem login.
  erp_totem: process.env.ERP_SENHA_TOTEM ?? "",
};
for (const [papel, senha] of Object.entries(SENHAS_DO_SITE)) if (senha) PAPEIS[papel] = senha;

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
  for (const [papel, senha] of Object.entries(SENHAS_DO_SITE)) {
    if (senha) continue;
    console.warn(`Senha do papel ${papel} não definida: ele fica sem login (o site, a loja ou o totem mostram essa parte como indisponível).`);
    const { rows } = await c.query<{ cmd: string }>(
      `SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1)
         THEN format('ALTER ROLE %I NOLOGIN', $1::text)
         ELSE format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS', $1::text) END AS cmd`,
      [papel],
    );
    await c.query(rows[0]!.cmd);
  }
  // O banco de URL_ADMIN (erp na homologação; erp_treino no ambiente de treino, decisão 0050): pelo nome atual, sem
  // colar texto no comando. Conferido de novo no banco em que a conexão de fato caiu.
  const { rows: atual } = await c.query<{ nome: string }>("SELECT current_database() AS nome");
  if (atual[0]?.nome !== BANCO) throw new Error(`Recusado: a URL_ADMIN pede o banco ${BANCO}, mas a conexão está em ${atual[0]?.nome}.`);
  await c.query(`
    DO $$ BEGIN
      EXECUTE format('ALTER DATABASE %I OWNER TO erp_dono', current_database());
      EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
      EXECUTE format('GRANT CONNECT ON DATABASE %I TO erp_app, erp_worker, erp_site, erp_site_orcamento, erp_loja, erp_totem', current_database());
    END $$;
    ALTER SCHEMA public OWNER TO erp_dono;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    CREATE SCHEMA IF NOT EXISTS fila AUTHORIZATION erp_worker;`);
});

const feitas = await migrar(exigir("URL_DONO"), () => undefined);
console.log(feitas.length ? `migrações aplicadas: ${feitas.join(", ")}` : "banco já estava na última versão.");

await comoAdmin(async (c) => {
  await c.query(`
    ${PERMISSOES_DAS_TABELAS}
    -- Funções (migração 0053): ninguém executa por ser PUBLIC. O aplicativo e o worker executam todas (as
    -- de hoje, pelo PERMISSOES_DAS_TABELAS acima, e as que as próximas migrações do erp_dono criarem); os papéis do
    -- site, só as suas, abaixo.
    REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA public FROM PUBLIC;
    ALTER DEFAULT PRIVILEGES FOR ROLE erp_dono REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
    ALTER DEFAULT PRIVILEGES FOR ROLE erp_dono IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO erp_app, erp_worker;
    -- O site (migração 0052): nada de tabela; só as visões vitrine_* e a função da situação de venda.
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM erp_site;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM erp_site;
    GRANT USAGE ON SCHEMA public TO erp_site;
    GRANT EXECUTE ON FUNCTION site_situacao_da_categoria(integer), site_slug(text) TO erp_site;
    -- Painel do site (migração 0069): a prévia de um rascunho só pelo link secreto (as funções conferem o link).
    GRANT EXECUTE ON FUNCTION site_ler_previa(text), site_fotos_da_previa(text), site_foto_da_previa(text, text) TO erp_site;
    -- Painel completo (migração 0071): destaques e escondidos do rascunho do Cardápio no site, também só pelo link.
    GRANT EXECUTE ON FUNCTION site_cardapio_da_previa(text) TO erp_site;
    GRANT EXECUTE ON FUNCTION site_slug(text) TO erp_app, erp_worker;
    -- Limites do papel do site: consulta para em 3 s, no máximo 10 conexões.
    ALTER ROLE erp_site CONNECTION LIMIT 10;
    ALTER ROLE erp_site SET statement_timeout = '3s';
    ALTER ROLE erp_site SET idle_in_transaction_session_timeout = '10s';
    -- O formulário Para empresas (migração 0053): nenhuma tabela, só a função que registra o pedido.
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM erp_site_orcamento;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM erp_site_orcamento;
    GRANT USAGE ON SCHEMA public TO erp_site_orcamento;
    GRANT EXECUTE ON FUNCTION registrar_orcamento(text, text, text, date, time, integer, text, text, text, text, text, text, text, text, integer) TO erp_site_orcamento;
    -- Medição própria do site (migração 0075): o mesmo papel de gravação do site soma as contagens do dia (só somas).
    GRANT EXECUTE ON FUNCTION site_contar(jsonb) TO erp_site_orcamento;
    ALTER ROLE erp_site_orcamento CONNECTION LIMIT 5;
    ALTER ROLE erp_site_orcamento SET statement_timeout = '3s';
    ALTER ROLE erp_site_orcamento SET idle_in_transaction_session_timeout = '10s';
    -- Erro dos papéis do site no registro do servidor: só a mensagem, sem DETAIL (que pode ter a linha).
    ALTER ROLE erp_site SET log_error_verbosity = 'terse';
    ALTER ROLE erp_site_orcamento SET log_error_verbosity = 'terse';
    -- A loja pública (E27 parte 3, decisão 0059): só o que a loja online e a mesa usam (as listas de papeis-regras.ts).
    ${permissoesDaLoja()}
    -- Limites da loja: no máximo 20 conexões (LIMITE_DE_CONEXOES_DA_LOJA; a loja confere ao ligar que as filas dela cabem);
    -- consulta para em 15 s; transação parada por 30 s cai. Erro no registro do servidor só com a mensagem (a loja grava
    -- nome, telefone e endereço de quem pede).
    ALTER ROLE erp_loja CONNECTION LIMIT ${LIMITE_DE_CONEXOES_DA_LOJA};
    ALTER ROLE erp_loja SET statement_timeout = '15s';
    ALTER ROLE erp_loja SET idle_in_transaction_session_timeout = '30s';
    ALTER ROLE erp_loja SET log_error_verbosity = 'terse';
    -- Revisão da decisão 0061: os valores das consultas da loja (o código do funcionário digitado pelo cliente, dados
    -- pessoais) nunca vão para o registro do PostgreSQL, mesmo com o registro de consultas ligado.
    ALTER ROLE erp_loja SET log_parameter_max_length = 0;
    -- O totem de autoatendimento (decisão 0066, migração 0118): só o que o aparelho usa (as listas de papeis-regras.ts).
    ${permissoesDoTotem()}
    -- Limites do totem: no máximo 10 conexões; consulta para em 15 s; transação parada por 30 s cai; erro e valores das
    -- consultas fora do registro do servidor (o código de pareamento digitado).
    ALTER ROLE erp_totem CONNECTION LIMIT 10;
    ALTER ROLE erp_totem SET statement_timeout = '15s';
    ALTER ROLE erp_totem SET idle_in_transaction_session_timeout = '30s';
    ALTER ROLE erp_totem SET log_error_verbosity = 'terse';
    ALTER ROLE erp_totem SET log_parameter_max_length = 0;`);
  const visoes = await c.query<{ nome: string }>("SELECT viewname AS nome FROM pg_views WHERE schemaname = 'public' AND viewname LIKE 'vitrine\\_%'");
  for (const v of visoes.rows) {
    const { rows } = await c.query<{ cmd: string }>("SELECT format('GRANT SELECT ON %I TO erp_site', $1::text) AS cmd", [v.nome]);
    await c.query(rows[0]!.cmd);
  }
});
console.log("banco pronto: papéis, migrações e permissões conferidos.");
