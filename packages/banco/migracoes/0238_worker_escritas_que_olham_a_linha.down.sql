-- Volta da 0238 (Segurança S11b): tira exatamente o gatilho e a função dos contadores de tentativa e devolve a confirmação da
-- devolução online como era (a da 0077), sem tocar em dado. Com a volta, o worker volta a poder zerar qualquer contador e a
-- confirmar a devolução em nome de qualquer pessoa: só para desfazer uma implantação. O gatilho do caixa sai (o UPDATE do worker na
-- coluna id, que é só para travar, vem das permissões).
SET LOCAL lock_timeout = '5s';

DROP TRIGGER caixa_sessao_do_worker_so_trava ON caixa_sessao;
DROP FUNCTION worker_caixa_sessao_so_trava();
DROP TRIGGER limite_tentativa_worker_so_os_velhos ON limite_tentativa;
DROP FUNCTION worker_limite_tentativa_so_os_velhos();

CREATE OR REPLACE FUNCTION loja_estorno_confirmar(p_estorno integer, p_id_devolucao text, p_valor integer, p_rodada integer, p_origem text, p_por integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e record;
DECLARE gravado text;
BEGIN
  IF p_origem NOT IN ('worker', 'aviso', 'pessoa') THEN
    RAISE EXCEPTION 'A devolução só é confirmada pela resposta do provedor (worker, aviso ou o "Tentar de novo").';
  END IF;
  SELECT x.id, x.estado, x.valor_centavos, x.rodada, x.loja_pagamento_id, x.id_devolucao, x.ocupado_ate INTO e FROM loja_estorno x WHERE x.id = p_estorno FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Devolução não encontrada.';
  END IF;
  IF e.estado IN ('estornado', 'resolvido_a_mao') THEN
    RETURN false;
  END IF;
  IF p_valor IS DISTINCT FROM e.valor_centavos THEN
    RAISE EXCEPTION 'A devolução confirmada tem de ser do valor pago.';
  END IF;
  IF p_rodada IS NULL OR p_rodada < 1 OR p_rodada > e.rodada THEN
    RAISE EXCEPTION 'A confirmação não é de uma rodada pedida desta devolução.';
  END IF;
  IF p_id_devolucao IS NULL OR p_id_devolucao !~ '^[A-Za-z0-9]{1,64}$' THEN
    RAISE EXCEPTION 'Identificador da devolução do provedor inválido.';
  END IF;
  -- Revisão (15/12/2026): o identificador tem de ser o que o provedor deu quando a devolução foi pedida nesta rodada. Sem
  -- identificador gravado (o provedor devolveu na hora), só a resposta direta ao pedido confirma: o worker ou o "Tentar de
  -- novo", com a devolução ocupada por eles naquele momento. O aviso precisa do identificador gravado.
  SELECT v.id_devolucao INTO gravado FROM loja_estorno_evento v
    WHERE v.estorno_id = e.id AND v.rodada = p_rodada AND v.tipo = 'em_processamento' AND v.id_devolucao IS NOT NULL ORDER BY v.id DESC LIMIT 1;
  IF gravado IS NULL AND p_rodada = e.rodada THEN
    gravado := e.id_devolucao;
  END IF;
  IF gravado IS NOT NULL THEN
    IF p_id_devolucao <> gravado THEN
      RAISE EXCEPTION 'A confirmação não é da devolução pedida ao provedor nesta rodada.';
    END IF;
  ELSIF NOT (p_origem IN ('worker', 'pessoa') AND e.ocupado_ate IS NOT NULL AND e.ocupado_ate > clock_timestamp()) THEN
    RAISE EXCEPTION 'Sem o identificador gravado no pedido desta rodada, só a resposta direta do provedor ao pedido confirma.';
  END IF;
  INSERT INTO loja_estorno_evento (estorno_id, tipo, origem, rodada, id_devolucao, valor_centavos, por)
  VALUES (e.id, 'devolvido', p_origem, p_rodada, p_id_devolucao, p_valor, p_por);
  UPDATE loja_estorno SET estado = 'estornado', id_devolucao = p_id_devolucao, estornado_em = clock_timestamp(), ocupado_ate = NULL, erro = NULL WHERE id = e.id;
  UPDATE loja_pagamento SET estado = 'estornado' WHERE id = e.loja_pagamento_id AND estado = 'estorno_pendente';
  RETURN true;
END $$;
