-- Volta da 0175: a loja volta a inserir a conta paga direto (como desde a 0077: TABELAS_DA_LOJA.inserir) e a função estreita
-- sai. Nada se apaga: as contas pagas já gravadas pela função ficam (RC-17; a tabela é só de inserção). A gestão e o worker
-- não mudam (não executavam a função).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT INSERT ON pedido_conta_evento TO erp_loja;
  END IF;
END $$;
DROP FUNCTION loja_conta_quitada_na_fatura(integer);
