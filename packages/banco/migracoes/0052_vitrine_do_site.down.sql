-- Reverte a 0052 (só desenvolvimento e teste: em produção a reversão é manual, skill migracao-segura).
-- O papel erp_site é do servidor (vale para todos os bancos), não deste banco: fica, sem nenhuma
-- permissão aqui. As mudanças de preço registradas se perdem junto com a tabela.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site') THEN
    EXECUTE format('REVOKE CONNECT ON DATABASE %I FROM erp_site', current_database());
    REVOKE USAGE ON SCHEMA public FROM erp_site;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolcreaterole)) THEN
      ALTER ROLE erp_site CONNECTION LIMIT -1;
      ALTER ROLE erp_site RESET statement_timeout;
      ALTER ROLE erp_site RESET idle_in_transaction_session_timeout;
    END IF;
  END IF;
END $$;
DROP VIEW vitrine_horario_categoria;
DROP VIEW vitrine_horario_unidade;
DROP VIEW vitrine_mais_pedidos;
DROP VIEW vitrine_preco;
DROP VIEW vitrine_preco_pagina;
DROP VIEW vitrine_foto;
DROP VIEW vitrine_produto;
DROP VIEW vitrine_categoria;
DROP VIEW vitrine_unidade;
DROP FUNCTION site_situacao_da_categoria(integer);
DROP VIEW site_produto_publico;
DROP VIEW site_categoria_publica;
DROP VIEW site_unidade;
DROP FUNCTION site_slug(text);
DROP TABLE site_vitrine_calculo;
DROP TABLE site_preco_mudanca;
