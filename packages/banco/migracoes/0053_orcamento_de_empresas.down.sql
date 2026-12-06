-- Reverte a 0053 (só desenvolvimento e teste: em produção a reversão é manual, skill migracao-segura).
-- ATENÇÃO: apaga os pedidos de orçamento e o histórico de situação junto com as tabelas. Os avisos já
-- criados no sino ficam (a tabela aviso é só de inserção). O papel erp_site_orcamento é do servidor
-- (vale para todos os bancos): fica, sem nenhuma permissão neste banco.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site_orcamento') THEN
    EXECUTE format('REVOKE CONNECT ON DATABASE %I FROM erp_site_orcamento', current_database());
    REVOKE USAGE ON SCHEMA public FROM erp_site_orcamento;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolcreaterole)) THEN
      ALTER ROLE erp_site_orcamento CONNECTION LIMIT -1;
      ALTER ROLE erp_site_orcamento RESET statement_timeout;
      ALTER ROLE erp_site_orcamento RESET idle_in_transaction_session_timeout;
    END IF;
  END IF;
END $$;
-- Volta o EXECUTE de PUBLIC como era antes da 0053 (padrão do PostgreSQL), menos nas funções que a 0052
-- já tinha fechado, e tira o que foi dado só por causa disto.
ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO PUBLIC;
GRANT EXECUTE ON ALL ROUTINES IN SCHEMA public TO PUBLIC;
REVOKE ALL ON FUNCTION site_slug(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION site_situacao_da_categoria(integer) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site_orcamento')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND rolsuper) THEN
    ALTER ROLE erp_site_orcamento RESET log_error_verbosity;
  END IF;
END $$;
DROP FUNCTION registrar_orcamento(uuid, text, text, date, time, integer, text, text, text, text, text, text, text, text, integer);
DROP TABLE empresa_orcamento_situacao;
DROP TABLE empresa_orcamento;
DROP TABLE empresa_consentimento;
DROP FUNCTION empresa_email_valido(text);
DROP FUNCTION empresa_texto_limpo(text, boolean);
DROP FUNCTION empresa_cnpj_valido(text);
