-- Volta da 0233 (Segurança S10a): tira as funções novas e as tentativas, devolve a função antiga do "Entrar" exatamente como a
-- 0133 a criou e tira as colunas dos erros (os erros contados e as tentativas se perdem; nenhum outro dado muda). Com a volta, a loja volta a entrar na conta pelo
-- número da linha do código: só para desfazer uma implantação (as permissões da loja voltam com o migrar da versão de antes).
SET LOCAL lock_timeout = '5s';

DROP FUNCTION loja_conta_entrar(bigint, text, text, integer, text, text, text);
DROP FUNCTION loja_conta_tentar(text, text, text);
DROP FUNCTION loja_codigos_da_conta_apagada(text);
DROP FUNCTION loja_codigo_do_aparelho(text, text);
DROP FUNCTION loja_codigo_nao_saiu(bigint);
DROP FUNCTION loja_codigo_gravar(text, text, text, integer);
DROP TABLE cliente_codigo_tentativa;
ALTER TABLE cliente_codigo DROP COLUMN erros_de_fora, DROP COLUMN erros_do_aparelho;

CREATE FUNCTION loja_conta_entrar(p_email text, p_codigo_id bigint, p_segredo text, p_dias integer, p_nome text, p_telefone text, p_versao_aceite text)
RETURNS TABLE (situacao text, conta_id integer, expira_em timestamptz, criada boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_conta integer;
  v_criada boolean := false;
  v_expira timestamptz;
BEGIN
  IF p_segredo IS NULL OR p_segredo !~ '^[A-Za-z0-9_-]{43}$' OR p_dias IS NULL OR p_dias NOT BETWEEN 1 AND 90 OR p_email IS NULL THEN
    RAISE EXCEPTION 'Entrada da conta com dados inválidos.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM cliente_codigo c
  WHERE c.id = p_codigo_id AND c.email_resumo = sha256(convert_to('email:' || p_email, 'UTF8')) AND c.usado_em IS NULL AND c.expira_em > now()
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Código de entrada vencido, usado ou de outro e-mail.' USING ERRCODE = 'check_violation', HINT = 'codigo_invalido';
  END IF;
  SELECT d.conta_id INTO v_conta FROM cliente_dados d WHERE d.email = p_email;
  IF v_conta IS NULL THEN
    IF p_nome IS NULL THEN
      RETURN QUERY SELECT 'precisa_cadastro'::text, NULL::integer, NULL::timestamptz, false;
      RETURN;
    END IF;
    INSERT INTO cliente_conta DEFAULT VALUES RETURNING id INTO v_conta;
    INSERT INTO cliente_dados (conta_id, nome, email, telefone) VALUES (v_conta, p_nome, p_email, p_telefone);
    INSERT INTO cliente_aceite (conta_id, tipo, versao) VALUES (v_conta, 'conta', p_versao_aceite);
    INSERT INTO cliente_evento (conta_id, tipo) VALUES (v_conta, 'criada');
    v_criada := true;
  END IF;
  UPDATE cliente_codigo SET usado_em = now() WHERE id = p_codigo_id;
  INSERT INTO cliente_sessao (conta_id, resumo, expira_em)
  VALUES (v_conta, sha256(convert_to(p_segredo, 'UTF8')), now() + make_interval(days => p_dias))
  RETURNING cliente_sessao.expira_em INTO v_expira;
  RETURN QUERY SELECT 'entrou'::text, v_conta, v_expira, v_criada;
END $$;
REVOKE ALL ON FUNCTION loja_conta_entrar(text, bigint, text, integer, text, text, text) FROM PUBLIC;
-- As permissões como eram antes da 0233 (a 0133 tirou da gestão e do worker; a loja recebia pelas regras de permissão).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE EXECUTE ON FUNCTION loja_conta_entrar(text, bigint, text, integer, text, text, text) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE EXECUTE ON FUNCTION loja_conta_entrar(text, bigint, text, integer, text, text, text) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION loja_conta_entrar(text, bigint, text, integer, text, text, text) TO erp_loja;
  END IF;
END $$;
