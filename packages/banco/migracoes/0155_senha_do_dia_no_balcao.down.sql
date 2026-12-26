-- Volta da 0155: o pedido do balcão deixa de ganhar a senha do dia (o totem e o app continuam, 0123 e 0147) e o alerta do teto
-- volta ao texto da 0123. Nada se apaga: as senhas já dadas a pedidos do balcão ficam (RC-17; a tabela é só de inserção), e o
-- contador do dia continua de onde está.
-- Como na ida: com uma venda parada na frente, desiste em 5 segundos (tirar o gatilho pede a pedido_rodada só para si).
SET LOCAL lock_timeout = '5s';
DROP TRIGGER ultima_trava_senha_do_balcao ON pedido_rodada;
DROP FUNCTION ultima_trava_senha_do_balcao();

-- O miolo da 0123, igual.
CREATE OR REPLACE FUNCTION pedido_senha_dar(p_pedido integer, p_em timestamptz) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_unidade integer;
  v_fuso    text;
  v_rodada  integer;
  v_dia     date;
  v_numero  integer;
BEGIN
  -- O pedido travado (quem confirma já o travou no envio: aqui não espera nada).
  SELECT p.unidade_id, u.fuso_horario INTO v_unidade, v_fuso FROM pedido p JOIN unidade u ON u.id = p.unidade_id WHERE p.id = p_pedido FOR NO KEY UPDATE OF p;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'pedido % não existe', p_pedido USING ERRCODE = 'foreign_key_violation';
  END IF;
  -- Uma vez por pedido: o pedido que já tem senha fica com ela.
  SELECT s.numero INTO v_numero FROM pedido_senha s WHERE s.pedido_id = p_pedido;
  IF FOUND THEN
    RETURN v_numero;
  END IF;
  SELECT r.id INTO v_rodada FROM pedido_rodada r WHERE r.pedido_id = p_pedido AND r.estado = 'enviada' ORDER BY r.numero LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'o pedido % ainda não foi para a cozinha: sem senha do dia', p_pedido USING ERRCODE = 'check_violation';
  END IF;
  -- O dia pelo fuso da unidade (o da sessão não conta: AT TIME ZONE com o nome do fuso).
  v_dia := (p_em AT TIME ZONE v_fuso)::date;
  -- O contador do dia, travado e avançado numa instrução só; desfeita a transação, o avanço também é.
  INSERT INTO pedido_senha_dia AS c (unidade_id, dia, ultima) VALUES (v_unidade, v_dia, 1)
    ON CONFLICT (unidade_id, dia) DO UPDATE SET ultima = c.ultima + 1 WHERE c.ultima < 99999
    RETURNING c.ultima INTO v_numero;
  -- Teto técnico (H62): 99.999 senhas num dia numa unidade (mais de uma por segundo, 24 horas) não acontece num totem. Se
  -- acontecer, o pedido fica SEM senha (a tela do totem, a cozinha e o histórico mostram o número do pedido, como nos pagos
  -- antes da 0123) e a confirmação segue: falhar aqui faria o aviso do provedor falhar inteiro e se repetir para sempre. A
  -- gerência recebe um alerta urgente (um por unidade e dia), além do aviso no log do banco.
  IF v_numero IS NULL THEN
    RAISE WARNING 'a senha do dia da unidade % passou de 99999 em %: o pedido % fica com o número do pedido', v_unidade, v_dia, p_pedido;
    INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em)
    SELECT v_unidade, ARRAY['dono', 'administrador', 'gerente_geral', 'gerente'], 'totem.senha_no_teto',
           'A senha do dia do totem passou de 99.999 hoje. Os pedidos seguem para a cozinha sem senha: o totem, a cozinha e o histórico mostram o número do pedido. Confira se há algo errado com o totem.',
           'urgente', 'alerta', now() + interval '2 days'
    WHERE NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'totem.senha_no_teto' AND a.unidade_id = v_unidade AND a.criado_em > now() - interval '1 day');
    RETURN NULL;
  END IF;
  INSERT INTO pedido_senha (pedido_id, unidade_id, dia, numero, rodada_id) VALUES (p_pedido, v_unidade, v_dia, v_numero, v_rodada);
  RETURN v_numero;
END $$;
REVOKE ALL ON FUNCTION pedido_senha_dar(integer, timestamptz) FROM PUBLIC;
