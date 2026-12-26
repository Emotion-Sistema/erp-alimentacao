-- Reverte a 0133 (só em desenvolvimento). Não apaga dado nenhum: tira as funções estreitas e o gatilho do fim da sessão,
-- devolve clube_membro_ativo ao modo de antes (SECURITY INVOKER) e devolve à loja EXATAMENTE as permissões de tabela de
-- antes (o código anterior lia e gravava as tabelas direto). Atenção: voltar reabre o achado M1 do Portão 3.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE UPDATE (encerrada_em) ON cliente_sessao FROM erp_loja;
    GRANT SELECT, INSERT, UPDATE, DELETE ON cliente_dados, clube_membro_alergia TO erp_loja;
    GRANT SELECT, UPDATE, DELETE ON clube_membro_dados TO erp_loja;
    GRANT SELECT, INSERT, UPDATE ON cliente_sessao TO erp_loja;
    GRANT SELECT, INSERT ON cliente_conta TO erp_loja;
  END IF;
END $$;

ALTER FUNCTION clube_membro_ativo(integer) SECURITY INVOKER;
DROP FUNCTION loja_clube_apagar_cadastro(text);
DROP FUNCTION loja_clube_tirar_alergias(text);
DROP FUNCTION loja_clube_guardar_alergias(text, text[], boolean);
DROP FUNCTION loja_clube_mudar_ofertas(text, boolean);
DROP FUNCTION loja_clube_mudar_endereco(text, text, jsonb);
DROP FUNCTION loja_clube_tem_alergia(text);
DROP FUNCTION loja_clube_cadastro(text);
DROP FUNCTION loja_na_entrega_da_conta(integer);
DROP FUNCTION loja_conta_apagar_dados(text);
DROP FUNCTION loja_conta_guardar_carrinho(text, jsonb);
DROP FUNCTION loja_conta_guardar_endereco(text, jsonb);
DROP FUNCTION loja_conta_mudar_dados(text, text, text);
DROP FUNCTION loja_conta_dados(text);
DROP FUNCTION loja_conta_entrar(text, bigint, text, integer, text, text, text);
DROP TRIGGER cliente_sessao_so_encerra ON cliente_sessao;
DROP FUNCTION cliente_sessao_so_encerra();
DROP FUNCTION loja_sessao_da_conta(text);
