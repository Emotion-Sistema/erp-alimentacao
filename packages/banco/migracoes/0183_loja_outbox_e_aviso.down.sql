-- Volta da 0183: a loja volta a gravar qualquer evento na fila interna e qualquer aviso, e o gatilho do Pago que pede a
-- nota volta a rodar com o papel de quem grava (o caminho de busca fixo continua, como na 0083).
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE INSERT (unidade_id, para_cargos, tipo, texto, prioridade, natureza, para_usuario_id, expira_em, dados) ON aviso FROM erp_loja;
    REVOKE INSERT (tipo, agregado, agregado_id, dados) ON outbox_evento FROM erp_loja;
    GRANT INSERT ON aviso, outbox_evento TO erp_loja;
  END IF;
END $$;
DROP TRIGGER aviso_a_loja_confere ON aviso;
DROP FUNCTION aviso_confere_loja();
DROP TRIGGER outbox_evento_a_loja_confere ON outbox_evento;
DROP FUNCTION outbox_evento_confere_loja();
ALTER FUNCTION fiscal_pedir_nota_no_pago() SECURITY INVOKER;
