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
DROP FUNCTION registrar_orcamento(uuid, text, text, date, time, integer, text, text, text, text, text, text, text, text, integer);
DROP TABLE empresa_orcamento_situacao;
DROP TABLE empresa_orcamento;
DROP FUNCTION empresa_cnpj_valido(text);
