-- Volta da 0235 (Segurança S11a-2): tira exatamente os 3 gatilhos e as 3 funções do worker e devolve as duas limpezas do Clube
-- como eram (a da 0097 e a da 0102, sem o prazo mínimo), sem tocar em dado. Com a volta, o worker volta a poder apagar
-- qualquer código de entrada, marcar como vencido o código que ainda vale e gravar qualquer evento no celular da mesa: só para
-- desfazer uma implantação.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER mesa_sessao_evento_worker_so_enviado ON mesa_sessao_evento;
DROP FUNCTION worker_mesa_evento_so_enviado();
DROP TRIGGER loja_codigo_funcionario_worker_so_vencido ON loja_codigo_funcionario;
DROP FUNCTION worker_loja_codigo_so_vencido();
DROP TRIGGER cliente_codigo_worker_so_os_velhos ON cliente_codigo;
DROP FUNCTION worker_cliente_codigo_so_os_velhos();

CREATE OR REPLACE FUNCTION clube_entradas_vencer(p_dias integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  x record;
  n integer := 0;
BEGIN
  IF p_dias IS NULL OR p_dias < 1 OR p_dias > 365 THEN
    RAISE EXCEPTION 'Prazo da conferência inválido.' USING ERRCODE = 'check_violation';
  END IF;
  FOR x IN
    SELECT e.id FROM clube_entrada_conferencia e
    WHERE e.pedida_em <= clock_timestamp() - make_interval(days => p_dias)
      AND NOT EXISTS (SELECT 1 FROM clube_entrada_decisao d WHERE d.conferencia_id = e.id)
    ORDER BY e.id LIMIT 500
    FOR UPDATE SKIP LOCKED
  LOOP
    IF EXISTS (SELECT 1 FROM clube_entrada_decisao d WHERE d.conferencia_id = x.id) THEN
      CONTINUE;
    END IF;
    DELETE FROM clube_entrada_conferencia_dados WHERE conferencia_id = x.id;
    INSERT INTO clube_entrada_decisao (conferencia_id, decisao) VALUES (x.id, 'vencida');
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION pedido_item_para_quem_limpar(p_dias integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF p_dias IS NULL OR p_dias < 1 THEN
    RAISE EXCEPTION 'Prazo da limpeza inválido.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM set_config('erp.para_quem_limpeza', 'sim', true);
  DELETE FROM pedido_item_para_quem q USING pedido_item i, pedido_rodada r, pedido_fim f
  WHERE q.pedido_item_id = i.id AND i.rodada_id = r.id AND f.pedido_id = r.pedido_id AND f.em < clock_timestamp() - make_interval(days => p_dias);
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('erp.para_quem_limpeza', '', true);
  IF n > 0 THEN
    INSERT INTO pedido_item_para_quem_limpeza (motivo, linhas) VALUES ('prazo', n);
  END IF;
  RETURN n;
END $$;
