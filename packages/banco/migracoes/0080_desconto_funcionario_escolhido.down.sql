-- Reverte a 0080 (só em desenvolvimento). Com alguma mudança da chave gravada pela gerência, ou alguma tentativa de código
-- recusada por causa da chave, a reversão é RECUSADA: apagaria histórico (RC-17). Volta a regra por cargo da 0079 (todo
-- cargo vigente tem o desconto pela loja; no caixa, a regra fica no código da versão anterior).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM funcionario_desconto_chave_mudanca) THEN
    RAISE EXCEPTION 'A 0080 não volta: há mudança da chave do desconto de funcionário gravada (o histórico não se apaga).';
  END IF;
  IF EXISTS (SELECT 1 FROM loja_codigo_tentativa WHERE resultado = 'sem_desconto') THEN
    RAISE EXCEPTION 'A 0080 não volta: há tentativa de código da loja recusada pela chave do desconto (o histórico não se apaga).';
  END IF;
END $$;

DROP TRIGGER pedido_desconto_confere_loja ON pedido_desconto;
DROP FUNCTION pedido_desconto_confere_loja();
DROP TRIGGER loja_pedido_desconto_funcionario ON loja_pedido;
DROP FUNCTION loja_pedido_confere_desconto_funcionario();

-- O uso do código volta ao da 0079.
CREATE OR REPLACE FUNCTION loja_codigo_usar(p_tentativa bigint, p_conta integer) RETURNS TABLE (ligou boolean, vinculo_id integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t loja_codigo_tentativa%ROWTYPE;
  c loja_codigo_funcionario%ROWTYPE;
  v_resultado text;
  v_vinculo integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'O uso do código só roda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO t FROM loja_codigo_tentativa x WHERE x.id = p_tentativa AND x.conta_id = p_conta FOR UPDATE;
  IF NOT FOUND OR t.resultado <> 'pendente' OR t.criada_xid = pg_current_xact_id()
     OR pg_xact_status(t.criada_xid) IS DISTINCT FROM 'committed' THEN
    RETURN QUERY SELECT false, NULL::integer;
    RETURN;
  END IF;
  IF t.codigo_id IS NULL THEN
    v_resultado := 'errado';
  ELSE
    SELECT * INTO c FROM loja_codigo_funcionario x WHERE x.id = t.codigo_id FOR UPDATE;
    IF c.encerrado_em IS NOT NULL THEN
      v_resultado := c.encerramento;
    ELSIF c.expira_em <= now() THEN
      v_resultado := 'vencido';
    ELSIF NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = c.usuario_id AND u.ativo AND u.login <> 'sistema.loja_online'
                        AND EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.removido_em IS NULL)) THEN
      v_resultado := 'sem_cargo';
    ELSE
      v_resultado := 'ligou';
    END IF;
  END IF;
  IF v_resultado = 'ligou' THEN
    -- Revisão: uma conta e um funcionário por vez, sempre nesta ordem (primeiro a conta, depois o funcionário): dois
    -- funcionários ligando a mesma conta ao mesmo tempo não deixam dois vínculos ativos. Em READ COMMITTED, as consultas
    -- seguintes já veem o que o outro gravou.
    PERFORM pg_advisory_xact_lock(hashtext('cliente_funcionario_conta:' || p_conta));
    PERFORM pg_advisory_xact_lock(hashtext('cliente_funcionario:' || c.usuario_id));
    SELECT f.id INTO v_vinculo FROM cliente_funcionario f
    WHERE f.conta_id = p_conta AND f.usuario_id = c.usuario_id AND NOT EXISTS (SELECT 1 FROM cliente_funcionario_fim x WHERE x.vinculo_id = f.id);
    IF v_vinculo IS NULL THEN
      -- O funcionário em outra conta: acaba ali (quem pediu foi ele, com o código gerado na gestão).
      -- Segunda revisão: na troca cruzada (este funcionário liga outra conta enquanto outro liga a conta dele), as duas
      -- ligações encerram o mesmo vínculo antigo; o primeiro fim vale e o outro não faz nada (antes, erro de chave).
      INSERT INTO cliente_funcionario_fim (vinculo_id, motivo, por)
        SELECT f.id, 'gestao', c.usuario_id FROM cliente_funcionario f
        WHERE f.usuario_id = c.usuario_id AND NOT EXISTS (SELECT 1 FROM cliente_funcionario_fim x WHERE x.vinculo_id = f.id)
        ON CONFLICT ON CONSTRAINT cliente_funcionario_fim_pkey DO NOTHING;
      -- Outro funcionário nesta conta: acaba (como quando o cliente desliga).
      INSERT INTO cliente_funcionario_fim (vinculo_id, motivo)
        SELECT f.id, 'cliente' FROM cliente_funcionario f
        WHERE f.conta_id = p_conta AND NOT EXISTS (SELECT 1 FROM cliente_funcionario_fim x WHERE x.vinculo_id = f.id)
        ON CONFLICT ON CONSTRAINT cliente_funcionario_fim_pkey DO NOTHING;
      INSERT INTO cliente_funcionario (conta_id, usuario_id) VALUES (p_conta, c.usuario_id) RETURNING id INTO v_vinculo;
    END IF;
    UPDATE loja_codigo_funcionario SET encerrado_em = now(), encerramento = 'usado', tentativa_id = t.id WHERE id = c.id;
  END IF;
  UPDATE loja_codigo_tentativa SET resultado = v_resultado, avaliada_em = now() WHERE id = t.id;
  -- Na auditoria, sem nada da conta do cliente: o funcionário do código (quando bateu), o código e a tentativa.
  INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id, detalhes)
  VALUES (CASE WHEN t.codigo_id IS NOT NULL THEN c.usuario_id END, 'loja_online.codigo_usado',
          CASE WHEN v_resultado = 'ligou' THEN 'permitido' ELSE 'falhou' END, 'loja_online_codigo',
          CASE WHEN t.codigo_id IS NOT NULL THEN t.codigo_id::text END,
          jsonb_build_object('tentativa', t.id, 'resultado', v_resultado));
  RETURN QUERY SELECT v_resultado = 'ligou', CASE WHEN v_resultado = 'ligou' THEN v_vinculo END;
END $$;

ALTER TABLE loja_codigo_tentativa DROP CONSTRAINT loja_codigo_tentativa_resultado_check;
ALTER TABLE loja_codigo_tentativa ADD CONSTRAINT loja_codigo_tentativa_resultado_check
  CHECK (resultado IN ('pendente', 'bloqueado', 'ligou', 'errado', 'vencido', 'usado', 'substituido', 'sem_cargo'));

DROP FUNCTION loja_funcionario_da_conta(integer);
DROP FUNCTION funcionario_tem_desconto(integer);
DROP TRIGGER usuario_perfil_desconto_padrao ON usuario_perfil;
DROP FUNCTION funcionario_desconto_chave_padrao();
DROP TABLE funcionario_desconto_chave_mudanca;
DROP TABLE funcionario_desconto_chave;
DROP FUNCTION funcionario_desconto_chave_historico();
DROP FUNCTION funcionario_desconto_chave_confere();
