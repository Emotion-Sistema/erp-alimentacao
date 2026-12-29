-- Reverte a 0178 (só em desenvolvimento): a loja deixa de executar clube_pontos_algum_vencido. O código de antes da 0178
-- tinha a cópia do SQL no domínio (algumLoteVencido); com o código de depois, a loja falha ao conferir os pontos.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE EXECUTE ON FUNCTION clube_pontos_algum_vencido(integer) FROM erp_loja;
  END IF;
END $$;
