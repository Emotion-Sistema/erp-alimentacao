-- Reverte a 0079 (só em desenvolvimento). Com algum código gerado ou alguma tentativa registrada, a reversão é RECUSADA:
-- apagaria histórico (RC-17). Volta a função da 0077 que entregava à loja o resumo da senha de um login (só de quem tinha
-- todos os cargos da lista da H15 de antes) e a inserção direta do vínculo pela loja.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_codigo_funcionario) OR EXISTS (SELECT 1 FROM loja_codigo_tentativa) THEN
    RAISE EXCEPTION 'A 0079 não volta: há código da loja ou tentativa registrada (o histórico não se apaga).';
  END IF;
END $$;

DROP FUNCTION loja_conta_apagar_vinculos(integer);
-- O gatilho dos vínculos volta ao da 0070 (só o parâmetro da exclusão).
CREATE OR REPLACE FUNCTION recusar_alteracao_salvo_exclusao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('erp.exclusao_lgpd', true) = 'sim' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
END $$;
DROP FUNCTION loja_codigo_usar(bigint, integer);
DROP FUNCTION loja_codigo_tentar(integer, text);
ALTER TABLE loja_codigo_funcionario DROP CONSTRAINT loja_codigo_funcionario_tentativa;
DROP TABLE loja_codigo_tentativa;
DROP TABLE loja_codigo_funcionario;
DROP FUNCTION loja_codigo_tentativa_so_avalia();
DROP FUNCTION loja_codigo_funcionario_so_encerra();

CREATE FUNCTION loja_funcionario_para_ligar(p_login text) RETURNS TABLE (id integer, senha_hash text, ativo boolean, elegivel boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.id, CASE WHEN x.elegivel THEN u.senha_hash END, u.ativo, x.elegivel
  FROM usuario u
  CROSS JOIN LATERAL (SELECT u.ativo AND EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.removido_em IS NULL)
                        AND NOT EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.removido_em IS NULL
                                          AND p.perfil_codigo NOT IN ('supervisor', 'atendente', 'caixa', 'cozinheira', 'auxiliar_cozinha', 'motoboy')) AS elegivel) x
  WHERE lower(u.login) = lower(p_login) AND u.login <> 'sistema.loja_online'
$$;
REVOKE ALL ON FUNCTION loja_funcionario_para_ligar(text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT EXECUTE ON FUNCTION loja_funcionario_para_ligar(text) TO erp_app;
    GRANT DELETE ON cliente_funcionario, cliente_funcionario_fim, cliente_convenio_pedido, cliente_convenio_decisao, cliente_convenio_fim TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT EXECUTE ON FUNCTION loja_funcionario_para_ligar(text) TO erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION loja_funcionario_para_ligar(text) TO erp_loja;
    GRANT INSERT ON cliente_funcionario TO erp_loja;
    GRANT DELETE ON cliente_funcionario, cliente_funcionario_fim, cliente_convenio_pedido, cliente_convenio_decisao, cliente_convenio_fim TO erp_loja;
  END IF;
END $$;
